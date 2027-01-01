"""Checks for the Best Races ranking."""

import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from app.database import get_db
from app.main import app
from app.queries import get_best_races, score_best_race


class BestRacesTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.db_patch = patch("app.database.DB_PATH", Path(self.temp.name) / "test.sqlite3")
        self.db_patch.start()
        # TOP is a top racer (3 wins); ME and the fillers are not.
        results = []
        for race in ("r1", "r2", "r3"):
            results += [(race, "TOP", 100), (race, "ME", 110)]
            results += [(race, f"F{i}", 200 + i) for i in range(3)]
        # r4: ME beats TOP, but the field is too small to count by default.
        results += [("r4", "ME", 90), ("r4", "TOP", 100)]
        # r5: no top racer entered and ME is last.
        results += [("r5", f"G{i}", 100 + i) for i in range(5)] + [("r5", "me", 500)]
        db = await get_db()
        try:
            await db.executescript("""
                CREATE TABLE locations (
                    key TEXT PRIMARY KEY, name TEXT DEFAULT '', type TEXT DEFAULT 'SHIP',
                    tags TEXT DEFAULT ''
                );
                CREATE TABLE results (
                    id INTEGER PRIMARY KEY, location TEXT, name TEXT, time INTEGER,
                    updated TEXT DEFAULT ''
                );
                INSERT INTO locations (key, name) VALUES
                    ('r1', 'R1'), ('r2', 'R2'), ('r3', 'R3'), ('r4', 'R4'), ('r5', 'R5');
                UPDATE locations SET tags = 'DW3, Circuit' WHERE key = 'r1';
            """)
            await db.executemany(
                "INSERT INTO results (location, name, time) VALUES (?, ?, ?)", results
            )
            await db.commit()
        finally:
            await db.close()
        self.patches = [
            patch("app.queries.TOP_RACER_MIN_MEDALS", 100),
            patch("app.queries.TOP_RACER_MIN_GOLD", 3),
        ]
        for p in self.patches:
            p.start()

    async def asyncTearDown(self):
        for p in self.patches:
            p.stop()
        self.db_patch.stop()
        self.temp.cleanup()

    async def test_ranks_against_field_and_top_racers(self):
        result = await get_best_races("me", min_entries=5)
        self.assertEqual(result["top_racers"], ["TOP"])
        self.assertEqual([r["key"] for r in result["races"]], ["r1", "r2", "r3", "r5"])
        first = result["races"][0]
        self.assertEqual((first["position"], first["total_entries"]), (2, 5))
        self.assertEqual(first["pilots_beaten"], 3)
        self.assertEqual(first["top_beaten"], 0)
        self.assertEqual(
            first["top_racers"], [{"commander": "TOP", "ahead": False, "pct_diff": 9.1}]
        )
        self.assertEqual(result["races"][-1]["top_racers"], [])
        self.assertEqual([r["tags"] for r in result["races"]], ["DW3, Circuit", "", "", ""])

    async def test_top_racers_listed_in_finishing_order(self):
        with patch("app.queries.TOP_RACER_MIN_MEDALS", 1):
            result = await get_best_races("ME", min_entries=5)
        r1 = next(r for r in result["races"] if r["key"] == "r1")
        self.assertEqual([t["commander"] for t in r1["top_racers"]], ["TOP", "F0"])

    async def test_year_filter_accepts_real_and_game_years(self):
        db = await get_db()
        try:
            await db.executescript("""
                CREATE TABLE results_history (
                    id INTEGER PRIMARY KEY, location TEXT, name TEXT, time INTEGER, updated TEXT
                );
                INSERT INTO results_history (location, name, time, updated) VALUES
                    ('r5', 'ME', 500, '2025-06-01 10:00:00.000000'),
                    ('r5', 'ME', 90, '2026-03-01 10:00:00.000000'),
                    ('r5', 'G0', 100, '2026-02-01 10:00:00.000000'),
                    ('r5', 'G1', 80, '2025-02-01 10:00:00.000000');
            """)
            await db.commit()
        finally:
            await db.close()
        by_real = await get_best_races("ME", min_entries=2, year=2026)
        by_game = await get_best_races("ME", min_entries=2, year=3312)
        self.assertEqual(by_real, by_game)
        self.assertEqual((by_real["year"], by_real["game_year"]), (2026, 3312))
        race = by_real["races"][0]
        self.assertEqual((race["key"], race["position"], race["total_entries"]), ("r5", 1, 2))
        older = await get_best_races("ME", min_entries=2, year=2025)
        self.assertEqual(older["races"][0]["position"], 2)

    async def test_top_racers_capped_ranked_and_exclude_vladigor(self):
        db = await get_db()
        try:
            await db.execute("DELETE FROM results")
            rows = []
            # Each racer wins a different number of races; VLADIGOR wins the most.
            for n, name in enumerate(["VLADIGOR", "A", "B", "C", "D", "E", "F"]):
                for w in range(7 - n):
                    race = f"w_{name}_{w}"
                    await db.execute(
                        "INSERT INTO locations (key, name) VALUES (?, ?)", (race, race)
                    )
                    rows += [(race, name, 100)] + [(race, f"X{i}", 200 + i) for i in range(3)]
            await db.execute("INSERT INTO locations (key, name) VALUES ('me', 'Me')")
            rows += [("me", "ME", 150)] + [("me", name, 100) for name in "ABCDEF"]
            await db.executemany(
                "INSERT INTO results (location, name, time) VALUES (?, ?, ?)", rows
            )
            await db.commit()
        finally:
            await db.close()
        with patch("app.queries.TOP_RACER_MIN_GOLD", 1):
            result = await get_best_races("ME", min_entries=2)
        self.assertEqual(result["top_racers"], ["A", "B", "C", "D", "E"])
        me_race = next(r for r in result["races"] if r["key"] == "me")
        self.assertEqual(len(me_race["top_racers"]), 5)

    async def test_small_races_excluded_until_min_entries_lowered(self):
        keys = lambda r: {race["key"] for race in r["races"]}  # noqa: E731
        self.assertNotIn("r4", keys(await get_best_races("ME", min_entries=5)))
        result = await get_best_races("ME", min_entries=2)
        self.assertEqual(result["races"][0]["key"], "r4")
        self.assertEqual(result["races"][0]["top_beaten"], 1)

    async def test_unknown_commander_has_no_races(self):
        self.assertEqual((await get_best_races("NOBODY"))["races"], [])

    async def test_api_and_page(self):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            api = await client.get("/api/best-races", params={"commander": "ME", "min_entries": 5})
            self.assertEqual(api.status_code, 200)
            self.assertEqual(len(api.json()["races"]), 4)
            self.assertEqual((await client.get("/best-races")).status_code, 200)

    async def test_margin_over_second_place(self):
        result = await get_best_races("ME", min_entries=2)
        r4 = next(r for r in result["races"] if r["key"] == "r4")
        self.assertEqual(r4["lead_pct"], 11.1)
        r1 = next(r for r in result["races"] if r["key"] == "r1")
        self.assertIsNone(r1["lead_pct"])

    def test_bigger_margin_scores_higher(self):
        self.assertGreater(
            score_best_race(30, 29, 2, 2, margin_pct=15),
            score_best_race(30, 29, 2, 2, margin_pct=0.5),
        )
        self.assertGreater(
            score_best_race(30, 20, 2, 1, margin_pct=-1),
            score_best_race(30, 20, 2, 1, margin_pct=-30),
        )

    def test_beating_top_racers_scores_higher(self):
        self.assertGreater(score_best_race(20, 15, 3, 3), score_best_race(20, 15, 3, 0))
        self.assertGreater(score_best_race(50, 47, 0, 0), score_best_race(10, 9, 0, 0))


if __name__ == "__main__":
    unittest.main()
