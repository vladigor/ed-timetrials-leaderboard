import io
import tempfile
import unittest
from pathlib import Path

from fastapi import UploadFile

from app.media_utils import generate_thumbnail, save_uploaded_image


class MediaUtilsTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.images = self.root / "images"
        self.images.mkdir()

    async def test_upload_uses_basename_and_avoids_existing_files(self):
        (self.images / "map.png").write_bytes(b"original")
        upload = UploadFile(file=io.BytesIO(b"new image"), filename="../map.png")

        saved = await save_uploaded_image(upload, self.images)

        self.assertEqual(saved, self.images / "map_1.png")
        self.assertEqual(saved.read_bytes(), b"new image")
        self.assertEqual((self.images / "map.png").read_bytes(), b"original")

    async def test_upload_rejects_dangling_symlink_outside_image_directory(self):
        outside = self.root / "outside.png"
        (self.images / "map.png").symlink_to(outside)
        upload = UploadFile(file=io.BytesIO(b"new image"), filename="map.png")

        with self.assertRaises(ValueError):
            await save_uploaded_image(upload, self.images)
        self.assertFalse(outside.exists())

    async def test_upload_checks_collision_candidates_for_symlinks(self):
        (self.images / "map.png").write_bytes(b"original")
        outside = self.root / "outside.png"
        (self.images / "map_1.png").symlink_to(outside)
        upload = UploadFile(file=io.BytesIO(b"new image"), filename="map.png")

        with self.assertRaises(ValueError):
            await save_uploaded_image(upload, self.images)
        self.assertEqual((self.images / "map.png").read_bytes(), b"original")
        self.assertFalse(outside.exists())

    async def test_thumbnail_rejects_directory_or_target_outside_image_directory(self):
        image = self.images / "map.png"
        image.write_bytes(b"image")
        outside = self.root / "outside"
        outside.mkdir()
        with self.assertRaisesRegex(RuntimeError, "Invalid thumbnail directory"):
            await generate_thumbnail(image, outside)

        thumbnails = self.images / "thumbnails"
        thumbnails.mkdir()
        (thumbnails / "map.png").symlink_to(outside / "map.png")
        with self.assertRaisesRegex(RuntimeError, "Invalid thumbnail path"):
            await generate_thumbnail(image, thumbnails)
        self.assertFalse((outside / "map.png").exists())
