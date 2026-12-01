"""Version-controlled race collections and race location corrections."""

import json
import os
import re
import tempfile
from pathlib import Path

ROOT = Path(__file__).parent.parent
COLLECTIONS_PATH = ROOT / "collections-metadata.json"
RACES_PATH = ROOT / "race-location-overrides.json"


def load_metadata(path: Path) -> dict:
    try:
        with path.open(encoding="utf-8") as file:
            data = json.load(file)
    except FileNotFoundError:
        return {}
    if not isinstance(data, dict) or not all(isinstance(value, dict) for value in data.values()):
        raise ValueError(f"Invalid metadata in {path}: expected an object of objects")
    return data


def validate_collection(slug: str, entry: dict) -> None:
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug) or slug == "new":
        raise ValueError(
            "Collection slug must contain lowercase words or numbers separated by hyphens"
        )
    if not isinstance(entry.get("name"), str) or not entry["name"].strip():
        raise ValueError("Collection name is required")
    systems = entry.get("systems")
    if (
        not isinstance(systems, list)
        or not systems
        or any(not isinstance(name, str) or not name.strip() for name in systems)
    ):
        raise ValueError("At least one system name is required")
    if len({name.strip().casefold() for name in systems}) != len(systems):
        raise ValueError("Collection systems must be unique")


def load_collections() -> dict:
    collections = load_metadata(COLLECTIONS_PATH)
    for slug, entry in collections.items():
        validate_collection(slug, entry)
    return collections


def save_metadata(path: Path, data: dict) -> None:
    temporary_path = None
    try:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", dir=path.parent, delete=False
        ) as file:
            temporary_path = Path(file.name)
            json.dump(data, file, indent=2, ensure_ascii=False)
            file.write("\n")
        if path.exists():
            temporary_path.chmod(path.stat().st_mode & 0o777)
        else:
            temporary_path.chmod(0o644)
        os.replace(temporary_path, path)
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def normalise_body(system_name: str, address: str) -> str:
    system_name = (system_name or "").strip()
    address = (address or "").strip()
    prefix = f"{system_name} "
    if system_name and address.casefold().startswith(prefix.casefold()):
        return address[len(prefix) :].strip()
    return address
