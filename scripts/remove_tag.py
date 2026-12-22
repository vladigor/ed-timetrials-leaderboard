#!/usr/bin/env python3
"""Remove tags from races in leaderboard.sqlite3 (counterpart of set_tag.py).

Usage examples:
  scripts/remove_tag.py --tag Circuit --all
  scripts/remove_tag.py --tag Remote --key "ALICE KNIGHT-BEAGLE01"
  scripts/remove_tag.py --tag Rallycross --name "Moriosong Rally Course" --dry-run
  scripts/remove_tag.py --tag DW3 --name-like "DW3%"
"""

from __future__ import annotations

import argparse
import sqlite3
import sys
from pathlib import Path
from urllib.parse import unquote


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Remove a tag from matching races.")
    parser.add_argument("--db", default="leaderboard.sqlite3", help="Path to SQLite database")
    parser.add_argument(
        "--tag",
        action="append",
        required=True,
        help="Tag to remove, matched case-insensitively. Repeatable; comma-separated allowed.",
    )
    parser.add_argument(
        "--dry-run", action="store_true", help="Show what would change, but do not update"
    )
    parser.add_argument("--all", action="store_true", help="Remove the tag from every race")
    parser.add_argument("--key", action="append", default=[], help="Race key (exact)")
    parser.add_argument(
        "--name", action="append", default=[], help="Race name (exact, case-insensitive)"
    )
    parser.add_argument(
        "--name-like", action="append", default=[], help="SQL LIKE pattern for race names"
    )
    parser.add_argument("--keys-file", help="Text file with one race key per line")
    parser.add_argument("--names-file", help="Text file with one race name per line")

    args = parser.parse_args()

    if not (
        args.all or any([args.key, args.name, args.name_like, args.keys_file, args.names_file])
    ):
        parser.error(
            "Provide --all or a selector: --key/--name/--name-like/--keys-file/--names-file"
        )

    tags = {t.strip().casefold() for raw in args.tag for t in (raw or "").split(",") if t.strip()}
    if not tags:
        parser.error("--tag cannot be empty")
    args.tag = tags
    return args


def read_lines(path: str | None) -> list[str]:
    if not path:
        return []
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(f"File not found: {p}")
    return [line.strip() for line in p.read_text(encoding="utf-8").splitlines() if line.strip()]


def parse_tags(raw: str | None) -> list[str]:
    return [part.strip() for part in (raw or "").split(",") if part.strip()]


def main() -> int:
    args = parse_args()

    keys = [unquote(k) for k in [*args.key, *read_lines(args.keys_file)]]
    names = [unquote(n) for n in [*args.name, *read_lines(args.names_file)]]
    patterns = [unquote(p) for p in args.name_like]

    con = sqlite3.connect(args.db)
    cur = con.cursor()
    matches: dict[str, tuple[str, str | None]] = {}

    def collect(sql: str, params: tuple = ()) -> None:
        for key, name, tags in cur.execute(sql, params).fetchall():
            matches[key] = (name, tags)

    if args.all:
        collect("SELECT key, name, tags FROM locations")
    for key in keys:
        collect("SELECT key, name, tags FROM locations WHERE key = ?", (key,))
    for name in names:
        collect("SELECT key, name, tags FROM locations WHERE name = ? COLLATE NOCASE", (name,))
    for pattern in patterns:
        collect(
            "SELECT key, name, tags FROM locations WHERE name LIKE ? COLLATE NOCASE", (pattern,)
        )

    updated = tags_removed = not_tagged = 0
    for key, (name, raw_tags) in matches.items():
        parts = parse_tags(raw_tags)
        kept = [t for t in parts if t.casefold() not in args.tag]
        if len(kept) == len(parts):
            not_tagged += 1
            continue
        tags_removed += len(parts) - len(kept)
        updated += 1
        print(
            f"{'would update' if args.dry_run else 'updated'}: {name}: {raw_tags!r} -> {', '.join(kept)!r}"
        )
        if not args.dry_run:
            cur.execute("UPDATE locations SET tags = ? WHERE key = ?", (", ".join(kept), key))

    if not args.dry_run:
        con.commit()

    print(
        f"matched={len(matches)} updated={updated} tags_removed={tags_removed} "
        f"not_tagged={not_tagged} dry_run={int(args.dry_run)}"
    )
    con.close()
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except FileNotFoundError as exc:
        print(str(exc), file=sys.stderr)
        raise SystemExit(2) from exc
