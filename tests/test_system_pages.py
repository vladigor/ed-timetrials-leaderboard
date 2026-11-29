import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from app.database import get_db, init_db
from app.editorial_metadata import normalise_body
from app.main import app, youtube_embed_url


class SystemPageTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.db_patch = patch("app.database.DB_PATH", Path(self.temp.name) / "test.sqlite3")
        self.db_patch.start()
        self.addCleanup(self.db_patch.stop)
        self.systems_path = Path(self.temp.name) / "systems-metadata.json"
        self.races_path = Path(self.temp.name) / "race-location-overrides.json"
        for name, path in (("SYSTEMS_PATH", self.systems_path), ("RACES_PATH", self.races_path)):
            metadata_patch = patch(f"app.editorial_metadata.{name}", path)
            metadata_patch.start()
            self.addCleanup(metadata_patch.stop)
        await init_db()

    async def _seed_published_system(self):
        db = await get_db()
        try:
            await db.execute(
                """
                INSERT INTO locations (
                    key, name, type, version, system, station, address,
                    sort, created_at, creator, tags
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    "TEST-Race",
                    "Test Race",
                    "SHIP",
                    "ODYSSEY",
                    "Test System",
                    "Test Station",
                    "Test System A 9 a",
                    "SHIP_Test Race",
                    "2026-11-20 12:00:00.000000",
                    "TEST",
                    "",
                ),
            )
            await db.commit()
        finally:
            await db.close()
        self.systems_path.write_text(
            json.dumps(
                {
                    "Test System": {
                        "slug": "test-system",
                        "published": True,
                        "blurb": "A test blurb",
                        "poster_path": "",
                        "thumbnail_path": "",
                        "video_url": "",
                        "updated_at": "",
                    }
                }
            ),
            encoding="utf-8",
        )

    def test_normalise_body_strips_matching_system_prefix(self):
        self.assertEqual(
            normalise_body("Wregoe FK-T b44-8", "Wregoe FK-T b44-8 A 9 a"),
            "A 9 a",
        )
        self.assertEqual(normalise_body("Sol", "Mars"), "Mars")
        self.assertEqual(normalise_body("Sol", "Solitude"), "Solitude")

    def test_youtube_embed_url_accepts_watch_and_short_urls(self):
        self.assertEqual(
            youtube_embed_url("https://www.youtube.com/watch?v=abcdefghijk"),
            "https://www.youtube-nocookie.com/embed/abcdefghijk",
        )
        self.assertEqual(
            youtube_embed_url("https://youtu.be/abcdefghijk"),
            "https://www.youtube-nocookie.com/embed/abcdefghijk",
        )

    async def test_published_system_page_and_api_return_starting_races(self):
        await self._seed_published_system()
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            page = await client.get("/system/Test%20System")
            api = await client.get("/api/system/Test%20System")

        self.assertEqual(page.status_code, 200)
        self.assertIn("Test System", page.text)
        self.assertEqual(api.status_code, 200)
        payload = api.json()
        self.assertEqual(payload["system"]["system_name"], "Test System")
        self.assertEqual(payload["races"][0]["body"], "A 9 a")
        self.assertEqual(payload["races"][0]["entry_count"], 0)

    async def test_system_daylight_fallback_ignores_expired_bulk_state(self):
        await self._seed_published_system()
        db = await get_db()
        try:
            await db.execute(
                """INSERT INTO daynight_bulk_cache
                   (race_key, state, until_utc, upcoming_intervals, fetched_at)
                   VALUES ('TEST-Race', 'night', '2000-01-01T00:00:00Z', '[]',
                           '2000-01-01T00:00:00Z')"""
            )
            await db.execute(
                """INSERT INTO daylight_cache (race_key, state, until_utc, updated_at)
                   VALUES ('TEST-Race', 'day', '9999-01-01T00:00:00Z',
                           '2000-01-01T00:00:00Z')"""
            )
            await db.commit()
        finally:
            await db.close()

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        ) as client:
            system = await client.get("/api/system/Test%20System")
            index = await client.get("/api/races")
            self.assertEqual(system.json()["races"][0]["daylight_state"], "day")
            self.assertEqual(index.json()[0]["daylight_state"], "day")

            db = await get_db()
            try:
                await db.execute("UPDATE daylight_cache SET until_utc = '2000-01-01T00:00:00Z'")
                await db.commit()
            finally:
                await db.close()
            system = await client.get("/api/system/Test%20System")
            self.assertIsNone(system.json()["races"][0]["daylight_state"])

    async def test_unpublished_system_returns_404(self):
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            page = await client.get("/system/Unknown")
            api = await client.get("/api/system/Unknown")

        self.assertEqual(page.status_code, 404)
        self.assertEqual(api.status_code, 404)

    async def test_system_page_exposes_alpha_feature_flags(self):
        await self._seed_published_system()
        with (
            patch("app.main.ALPHA_TIME_TRIALS_ENABLED", False),
            patch("app.main.ALPHA_TIME_TRIALS_ENABLED_FOR", {"pilot"}),
        ):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client:
                page = await client.get("/system/Test%20System")
        self.assertIn("alpha_time_trials: false", page.text)
        self.assertIn('alpha_time_trials_for: ["pilot"]', page.text)

    async def test_metadata_editor_is_dev_only_and_renders_for_known_system(self):
        await self._seed_published_system()
        with patch("app.main.ENV", "dev"):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app),
                base_url="http://test",
            ) as client:
                page = await client.get("/system/Test%20System/add-metadata")

        self.assertEqual(page.status_code, 200)
        self.assertIn("Edit System Metadata", page.text)

    async def test_systems_index_lists_published_systems(self):
        await self._seed_published_system()
        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            page = await client.get("/systems")
            api = await client.get("/api/systems")

        self.assertEqual(page.status_code, 200)
        self.assertIn("Popular Racing Systems", page.text)
        self.assertIn("Test System", page.text)
        self.assertEqual(api.status_code, 200)
        self.assertEqual(api.json()[0]["system_name"], "Test System")

    async def test_race_metadata_override_is_applied_to_system_api(self):
        await self._seed_published_system()
        self.races_path.write_text(
            json.dumps({"TEST-Race": {"station": "Correct Station", "body": "Correct Body"}}),
            encoding="utf-8",
        )

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            api = await client.get("/api/system/Test%20System")

        race = api.json()["races"][0]
        self.assertEqual(race["station"], "Correct Station")
        self.assertEqual(race["body"], "Correct Body")

    async def test_system_api_returns_selected_commander_position(self):
        await self._seed_published_system()
        db = await get_db()
        try:
            await db.execute(
                """
                INSERT INTO results (name, ship, shipname, location, time, updated)
                VALUES ('Test Pilot', 'Ship', '', 'TEST-Race', 60000, '2026-11-20')
                """
            )
            await db.commit()
        finally:
            await db.close()

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            api = await client.get(
                "/api/system/Test%20System",
                params={"commander_pos": "Test Pilot"},
            )

        self.assertEqual(api.status_code, 200)
        self.assertEqual(api.json()["races"][0]["cmdr_position"], 1)

    async def test_editors_write_json_and_preserve_existing_race_metadata(self):
        await self._seed_published_system()
        self.races_path.write_text(
            json.dumps({"TEST-Race": {"notes": "Keep these notes", "station": "Old"}}),
            encoding="utf-8",
        )
        with patch("app.main.ENV", "dev"):
            async with httpx.AsyncClient(
                transport=httpx.ASGITransport(app=app), base_url="http://test"
            ) as client:
                race_response = await client.post(
                    "/race/TEST-Race/edit-metadata",
                    data={"station": "New station", "body": ""},
                )
                system_response = await client.post(
                    "/system/Test%20System/add-metadata",
                    data={"blurb": "New blurb", "video_url": ""},
                )
                unpublished = await client.get("/api/system/Test%20System")
                race_response2 = await client.post(
                    "/race/TEST-Race/edit-metadata",
                    data={"station": "", "body": ""},
                )

        self.assertEqual(race_response.status_code, 303)
        self.assertEqual(system_response.status_code, 303)
        self.assertEqual(unpublished.status_code, 404)
        self.assertEqual(race_response2.status_code, 303)
        self.assertEqual(
            json.loads(self.races_path.read_text())["TEST-Race"], {"notes": "Keep these notes"}
        )
        self.assertFalse(json.loads(self.systems_path.read_text())["Test System"]["published"])

    async def test_fresh_database_does_not_create_session_schema(self):
        db = await get_db()
        try:
            async with db.execute("PRAGMA table_info(locations)") as cursor:
                columns = [row["name"] for row in await cursor.fetchall()]
            async with db.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN "
                "('system_pages', 'race_metadata_overrides')"
            ) as cursor:
                tables = await cursor.fetchall()
        finally:
            await db.close()
        self.assertNotIn("body", columns)
        self.assertEqual(tables, [])

    async def test_inactive_race_is_hidden_from_system_api(self):
        await self._seed_published_system()
        db = await get_db()
        try:
            await db.execute("UPDATE locations SET tags = 'Inactive' WHERE key = 'TEST-Race'")
            await db.commit()
        finally:
            await db.close()

        async with httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app),
            base_url="http://test",
        ) as client:
            api = await client.get("/api/system/Test%20System")

        self.assertEqual(api.status_code, 200)
        self.assertEqual(api.json()["races"], [])
