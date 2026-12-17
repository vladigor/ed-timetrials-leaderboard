import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import httpx

from app.database import get_db, init_db
from app.editorial_metadata import load_hubs, normalise_body
from app.main import app, youtube_embed_url


class HubTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.hubs_path = Path(self.temp.name) / "hubs-metadata.json"
        self.races_path = Path(self.temp.name) / "race-location-overrides.json"
        for target, value in (
            ("app.database.DB_PATH", Path(self.temp.name) / "test.sqlite3"),
            ("app.editorial_metadata.HUBS_PATH", self.hubs_path),
            ("app.editorial_metadata.RACES_PATH", self.races_path),
        ):
            mock = patch(target, value)
            mock.start()
            self.addCleanup(mock.stop)
        await init_db()
        self.metadata = {
            "test-tour": {
                "name": "Test Tour",
                "systems": ["Sol", "Achenar", "Alpha Only"],
                "published": True,
                "blurb": "A test blurb",
                "poster_path": "",
                "thumbnail_path": "",
                "video_url": "",
                "updated_at": "",
            }
        }
        self.save_metadata()
        db = await get_db()
        try:
            await db.executemany(
                """INSERT INTO locations (key, name, type, system, address, sort, tags)
                   VALUES (?, ?, 'SHIP', ?, ?, ?, ?)""",
                [
                    ("one", "First", "Sol", "Mars", "SHIP_First", ""),
                    ("two", "Second", "Achenar", "Achenar A 1", "SHIP_Second", ""),
                    ("inactive", "Old", "Sol", "", "SHIP_Old", "Inactive"),
                    ("elsewhere", "Elsewhere", "Elsewhere", "Sol", "SHIP_Elsewhere", ""),
                ],
            )
            await db.commit()
        finally:
            await db.close()
        self.client = httpx.AsyncClient(
            transport=httpx.ASGITransport(app=app), base_url="http://test"
        )
        self.addAsyncCleanup(self.client.aclose)

    def save_metadata(self):
        self.hubs_path.write_text(json.dumps(self.metadata), encoding="utf-8")

    async def test_grouped_races_follow_system_order_and_include_empty_systems(self):
        page = await self.client.get("/hub/test-tour")
        response = await self.client.get("/api/hubs/test-tour")
        self.assertEqual(page.status_code, 200)
        self.assertIn("Test Tour", page.text)
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["hub"]["name"], "Test Tour")
        self.assertEqual(
            [group["name"] for group in payload["systems"]], ["Sol", "Achenar", "Alpha Only"]
        )
        self.assertEqual(
            [[r["key"] for r in group["races"]] for group in payload["systems"]],
            [["one"], ["two"], []],
        )
        self.assertEqual(payload["systems"][0]["races"][0]["body"], "Mars")
        self.assertEqual(payload["systems"][1]["races"][0]["body"], "A 1")
        for url in (
            "/systems",
            "/system/Sol",
            "/api/systems",
            "/api/system/Sol",
            "/collections",
            "/collections/test-tour",
            "/collections/test-tour/edit",
            "/api/collections",
            "/api/collections/test-tour",
        ):
            self.assertEqual((await self.client.get(url)).status_code, 404)

    async def test_index_counts_published_races_and_allows_overlapping_membership(self):
        self.metadata["another"] = {
            **self.metadata["test-tour"],
            "name": "Another",
            "systems": ["Sol"],
        }
        self.metadata["draft"] = {**self.metadata["test-tour"], "published": False}
        self.save_metadata()
        index = await self.client.get("/hubs")
        api = await self.client.get("/api/hubs")
        self.assertEqual(index.status_code, 200)
        self.assertIn("Racing Hubs", index.text)
        self.assertIn("/hub/test-tour", index.text)
        self.assertEqual(
            [(p["slug"], p["race_count"]) for p in api.json()], [("test-tour", 2), ("another", 1)]
        )

    async def test_index_uses_placeholder_only_without_hub_images(self):
        for thumbnail, poster, expected in (
            ("", "", "/static/elite_racers_logo_thumbnail.png?v="),
            ("", "system-assets/sol/poster.png", "/system-assets/sol/poster.png"),
            (
                "system-assets/sol/thumb.png",
                "system-assets/sol/poster.png",
                "/system-assets/sol/thumb.png",
            ),
        ):
            with self.subTest(thumbnail=thumbnail, poster=poster):
                self.metadata["test-tour"].update(thumbnail_path=thumbnail, poster_path=poster)
                self.save_metadata()
                response = await self.client.get("/hubs")
                self.assertEqual(response.status_code, 200)
                self.assertIn(f'src="{expected}', response.text)
                if thumbnail or poster:
                    self.assertNotIn("/static/elite_racers_logo_thumbnail.png", response.text)

    async def test_member_matching_ignores_case_and_surrounding_whitespace(self):
        self.metadata["test-tour"]["systems"] = [" aCHenar ", "sOl"]
        self.save_metadata()
        response = await self.client.get("/api/hubs/test-tour")
        self.assertEqual(
            [[r["key"] for r in group["races"]] for group in response.json()["systems"]],
            [["two"], ["one"]],
        )
        index = await self.client.get("/api/hubs")
        self.assertEqual(index.json()[0]["race_count"], 2)

    async def test_unpublished_hub_is_hidden_but_editable_in_dev(self):
        self.metadata["test-tour"]["published"] = False
        self.save_metadata()
        for url in ("/hub/test-tour", "/api/hubs/test-tour", "/hub/unknown"):
            self.assertEqual((await self.client.get(url)).status_code, 404)
        with patch("app.main.ENV", "dev"):
            page = await self.client.get("/hub/test-tour/edit")
        self.assertEqual(page.status_code, 200)
        self.assertIn("Edit Racing Hub", page.text)
        self.assertIn("Sol\nAchenar\nAlpha Only", page.text)

    async def test_hub_editor_creates_alpha_only_members_and_keeps_stable_slug(self):
        with patch("app.main.ENV", "dev"):
            create_page = await self.client.get("/hub/new")
            self.assertEqual(create_page.status_code, 200)
            self.assertIn("Create Racing Hub", create_page.text)
            self.assertIn('href="/hubs"', create_page.text)
            created = await self.client.post(
                "/hub/new",
                data={
                    "name": "New Hub",
                    "url_slug": "my-tour",
                    "systems": " Alpha Only \r\nSol",
                    "published": "1",
                    "video_url": "https://youtu.be/abcdefghijk",
                },
            )
            self.assertEqual(created.status_code, 303)
            self.assertEqual(created.headers["location"], "/hub/my-tour")
            edited = await self.client.post(
                "/hub/my-tour/edit",
                data={
                    "name": "Renamed",
                    "url_slug": "ignored-new-slug",
                    "systems": "Sol\nAlpha Only",
                    "blurb": "Updated",
                    "published": "1",
                },
            )
        self.assertEqual(edited.headers["location"], "/hub/my-tour")
        saved = load_hubs()["my-tour"]
        self.assertEqual(saved["name"], "Renamed")
        self.assertEqual(saved["systems"], ["Sol", "Alpha Only"])
        self.assertEqual((await self.client.get("/api/hubs/my-tour")).status_code, 200)

    async def test_editor_generates_slug_and_accepts_minimal_json_entries(self):
        self.metadata["minimal"] = {"name": "Minimal", "systems": ["Sol"], "published": True}
        self.save_metadata()
        with patch("app.main.ENV", "dev"):
            created = await self.client.post(
                "/hub/new",
                data={
                    "name": "A Tour of Sol!",
                    "systems": "Sol",
                    "published": "1",
                },
            )
            self.assertEqual(created.headers["location"], "/hub/a-tour-of-sol")
            edited = await self.client.post(
                "/hub/minimal/edit",
                data={
                    "name": "Minimal",
                    "systems": "Sol",
                    "published": "1",
                },
            )
        self.assertEqual(edited.status_code, 303)

    async def test_editor_rejects_bad_names_slugs_and_duplicate_systems_without_saving(self):
        before = self.hubs_path.read_text()
        with patch("app.main.ENV", "dev"):
            for fields in (
                {"name": "", "url_slug": "bad", "systems": "Sol"},
                {"name": "Bad", "url_slug": "../bad", "systems": "Sol"},
                {"name": "Bad", "url_slug": "new", "systems": "Sol"},
                {"name": "Bad", "url_slug": "bad", "systems": ""},
                {"name": "Bad", "url_slug": "bad", "systems": "Sol\n sol"},
            ):
                with self.subTest(fields=fields):
                    self.assertEqual(
                        (await self.client.post("/hub/new", data=fields)).status_code, 422
                    )
            duplicate = await self.client.post(
                "/hub/new",
                data={
                    "name": "Other",
                    "url_slug": "test-tour",
                    "systems": "Sol",
                },
            )
            self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(self.hubs_path.read_text(), before)

    async def test_editor_is_dev_only_and_preserves_existing_media(self):
        with patch("app.main.ENV", "prod"):
            self.assertEqual((await self.client.get("/hub/new")).status_code, 403)
            self.assertEqual((await self.client.get("/hub/test-tour/edit")).status_code, 403)
            self.assertEqual((await self.client.post("/hub/new")).status_code, 403)
        self.metadata["test-tour"]["poster_path"] = "system-assets/sol/poster.png"
        self.metadata["test-tour"]["thumbnail_path"] = "system-assets/sol/thumbnails/poster.png"
        self.save_metadata()
        with patch("app.main.ENV", "dev"):
            response = await self.client.post(
                "/hub/test-tour/edit",
                data={
                    "name": "Test Tour",
                    "systems": "Sol",
                },
            )
        self.assertEqual(response.headers["location"], "/hub/test-tour/edit")
        saved = load_hubs()["test-tour"]
        self.assertFalse(saved["published"])
        self.assertEqual(saved["poster_path"], "system-assets/sol/poster.png")
        self.assertEqual(saved["thumbnail_path"], "system-assets/sol/thumbnails/poster.png")

    async def test_existing_poster_is_served_from_hubs_directory(self):
        image = Path("hubs/achenar-imperial-throne/Imperial_Throne.png").read_bytes()
        response = await self.client.get(
            "/system-assets/achenar-imperial-throne/Imperial_Throne.png"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, image)

    async def test_editor_saves_uploaded_poster_to_hubs_directory(self):
        image = Path("hubs/achenar-imperial-throne/Imperial_Throne.png").read_bytes()
        assets_dir = Path(self.temp.name) / "hubs"
        with patch("app.main.ENV", "dev"), patch("app.main.HUB_ASSETS_DIR", assets_dir):
            response = await self.client.post(
                "/hub/test-tour/edit",
                data={"name": "Test Tour", "systems": "Sol", "published": "1"},
                files={"poster_image": ("poster.png", image, "image/png")},
            )
        self.assertEqual(response.status_code, 303)
        self.assertEqual((assets_dir / "test-tour" / "poster.png").read_bytes(), image)
        self.assertTrue((assets_dir / "test-tour" / "thumbnails" / "poster.png").is_file())
        saved = load_hubs()["test-tour"]
        self.assertEqual(saved["poster_path"], "system-assets/test-tour/poster.png")
        self.assertEqual(saved["thumbnail_path"], "system-assets/test-tour/thumbnails/poster.png")

    async def test_editor_rejects_hub_asset_directory_symlink_outside_assets(self):
        assets_dir = Path(self.temp.name) / "hubs"
        assets_dir.mkdir()
        outside = Path(self.temp.name) / "hubs-other"
        outside.mkdir()
        (assets_dir / "test-tour").symlink_to(outside, target_is_directory=True)
        with patch("app.main.ENV", "dev"), patch("app.main.HUB_ASSETS_DIR", assets_dir):
            response = await self.client.post(
                "/hub/test-tour/edit",
                data={"name": "Test Tour", "systems": "Sol"},
                files={"poster_image": ("poster.png", b"image", "image/png")},
            )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(list(outside.iterdir()), [])

    async def test_daylight_fallback_does_not_use_expired_bulk_state(self):
        db = await get_db()
        try:
            await db.execute("""INSERT INTO daynight_bulk_cache
                VALUES ('one', 'night', '2000-01-01T00:00:00Z', '[]', '2000-01-01T00:00:00Z')""")
            await db.execute("""INSERT INTO daylight_cache
                VALUES ('one', 'day', '9999-01-01T00:00:00Z', '2000-01-01T00:00:00Z')""")
            await db.commit()
        finally:
            await db.close()
        response = await self.client.get("/api/hubs/test-tour")
        self.assertEqual(response.json()["systems"][0]["races"][0]["daylight_state"], "day")

    async def test_race_overrides_and_commander_position_are_preserved(self):
        self.races_path.write_text(
            json.dumps({"one": {"station": "Correct Station", "body": "Correct Body"}})
        )
        db = await get_db()
        try:
            await db.execute("""INSERT INTO results (name, location, time, updated)
                VALUES ('Pilot', 'one', 60000, '2026-11-20')""")
            await db.commit()
        finally:
            await db.close()
        response = await self.client.get("/api/hubs/test-tour?commander_pos=Pilot")
        race = response.json()["systems"][0]["races"][0]
        self.assertEqual(
            (race["station"], race["body"], race["cmdr_position"]),
            ("Correct Station", "Correct Body", 1),
        )

    async def test_race_metadata_editor_still_preserves_other_fields(self):
        self.races_path.write_text(json.dumps({"one": {"notes": "Keep", "station": "Old"}}))
        with patch("app.main.ENV", "dev"):
            response = await self.client.post("/race/one/edit-metadata", data={"station": "New"})
        self.assertEqual(response.status_code, 303)
        self.assertEqual(
            json.loads(self.races_path.read_text())["one"], {"notes": "Keep", "station": "New"}
        )

    async def test_race_metadata_editor_updates_tags(self):
        with patch("app.main.ENV", "dev"):
            page = await self.client.get("/race/inactive/edit-metadata")
            self.assertIn('value="Inactive"', page.text)
            response = await self.client.post(
                "/race/inactive/edit-metadata", data={"tags": " Parkour, Inactive ,parkour,, DW3"}
            )
            self.assertEqual(response.status_code, 303)
            await self.client.post("/race/one/edit-metadata", data={"station": "X"})
        db = await get_db()
        try:
            async with db.execute(
                "SELECT key, tags FROM locations WHERE key IN ('inactive','one')"
            ) as c:
                tags = {row["key"]: row["tags"] for row in await c.fetchall()}
        finally:
            await db.close()
        self.assertEqual(tags, {"inactive": "Parkour, Inactive, DW3", "one": ""})

    async def test_hub_page_exposes_alpha_flags(self):
        with (
            patch("app.main.ALPHA_TIME_TRIALS_ENABLED", False),
            patch("app.main.ALPHA_TIME_TRIALS_ENABLED_FOR", {"pilot"}),
        ):
            page = await self.client.get("/hub/test-tour")
        self.assertIn("alpha_time_trials: false", page.text)
        self.assertIn('alpha_time_trials_for: ["pilot"]', page.text)

    def test_existing_body_and_video_normalisation(self):
        self.assertEqual(normalise_body("Sol", "Sol A 9 a"), "A 9 a")
        self.assertEqual(normalise_body("Sol", "Mars"), "Mars")
        self.assertEqual(normalise_body("Sol", "Solitude"), "Solitude")
        self.assertEqual(
            youtube_embed_url("https://youtu.be/abcdefghijk"),
            "https://www.youtube-nocookie.com/embed/abcdefghijk",
        )
