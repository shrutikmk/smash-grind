#!/usr/bin/env python3
"""Download SmashWiki SSBU character pages into data/wiki/ and reindex the coach.

Source (CC BY-SA): https://www.ssbwiki.com/Donkey_Kong_(SSBU) (and the rest of the roster).

  python3 scripts/pull-ssbu-wiki.py --fighter donkey-kong
  python3 scripts/pull-ssbu-wiki.py
"""

from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.coach.index import rebuild_index  # noqa: E402
from server.coach.wiki import fetch_fighter, roster_fighters, save_fighter_doc  # noqa: E402


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--fighter", action="append", dest="fighters", help="Roster slug (repeatable). Default: all.")
    parser.add_argument("--no-index", action="store_true", help="Skip rebuilding data/coach/index.sqlite")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    roster = roster_fighters()
    by_slug = dict(roster)
    wanted = [s.lower() for s in (args.fighters or [])]
    if wanted:
        missing = [s for s in wanted if s not in by_slug]
        if missing:
            print(f"Unknown slug(s): {', '.join(missing)}", file=sys.stderr)
            return 1
        targets = [(s, by_slug[s]) for s in wanted]
    else:
        targets = roster

    ok = 0
    failed: list[str] = []
    for i, (slug, name) in enumerate(targets, 1):
        print(f"[{i}/{len(targets)}] {slug} ← SmashWiki {name} (SSBU) …", flush=True)
        try:
            doc = fetch_fighter(slug, name)
            path = save_fighter_doc(doc)
            n = len(doc.get("sections") or [])
            print(f"  wrote {path.name} ({n} sections)", flush=True)
            ok += 1
        except Exception as exc:  # noqa: BLE001 — per-fighter boundary
            print(f"  fail {slug}: {exc}", file=sys.stderr, flush=True)
            failed.append(slug)
        if i < len(targets):
            time.sleep(0.15)

    print(f"{ok}/{len(targets)} character pages in data/wiki/", flush=True)
    if failed:
        print(f"failed: {', '.join(failed)}", file=sys.stderr)

    if not args.no_index and ok:
        counts = rebuild_index()
        print("Coach index rebuilt:")
        for k, v in counts.items():
            print(f"  {k}: {v}")
    return 1 if failed and not ok else 0


if __name__ == "__main__":
    raise SystemExit(main())
