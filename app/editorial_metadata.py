"""Version-controlled metadata for system pages and race location corrections."""

import json
import os
import tempfile
from pathlib import Path

ROOT = Path(__file__).parent.parent
SYSTEMS_PATH = ROOT / "systems-metadata.json"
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
