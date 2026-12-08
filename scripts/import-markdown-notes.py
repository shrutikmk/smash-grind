#!/usr/bin/env python3
"""Import fighter notes from a markdown dump into data/notes/.

Default file: tmp/discord-notes.md (one # heading per Discord channel).
Empty headings are ignored. Echo names (daisy, simon, …) merge onto the
canonical Smash Grind page.

  python3 scripts/import-markdown-notes.py --init      # rewrite the empty template
  python3 scripts/import-markdown-notes.py --dry-run
  python3 scripts/import-markdown-notes.py
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server.notesimport import (  # noqa: E402
    DEFAULT_MAIN,
    MAINS,
    apply_imported_notes,
    dump_template,
    parse_markdown_sections,
    self_check,
    store_id_for,
)

DEFAULT_DUMP = ROOT / "tmp" / "discord-notes.md"


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("path", nargs="?", default=str(DEFAULT_DUMP), help="Markdown dump (default: tmp/discord-notes.md)")
    parser.add_argument("--dry-run", action="store_true", help="Show which fighters would be written")
    parser.add_argument("--replace", action="store_true", help="Overwrite each matched fighter’s main note")
    parser.add_argument("--main", choices=MAINS, default=DEFAULT_MAIN)
    parser.add_argument("--no-fetch", action="store_true", help="Leave Discord/image URLs as links")
    parser.add_argument("--init", action="store_true", help="Write an empty headed template to path")
    parser.add_argument("--self-check", action="store_true")
    return parser.parse_args()


def main() -> int:
    args = parse_args()
    if args.self_check:
        return self_check()
    path = Path(args.path)
    if args.init:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(dump_template(), encoding="utf-8")
        print(f"Wrote empty template: {path}")
        return 0
    if not path.is_file():
        print(f"Missing {path}. Run --init or paste notes there.", file=sys.stderr)
        return 1
    bodies, leftover = parse_markdown_sections(path.read_text(encoding="utf-8"))
    if leftover and leftover.splitlines()[0].startswith("# Smash Grind"):
        leftover = ""
    if not bodies:
        print(f"No fighter sections with text in {path}. Paste under a heading like `# mario`.")
        return 1
    print(f"{len(bodies)} fighters with notes:")
    for slug, raw in sorted(bodies.items()):
        dest = store_id_for(args.main, slug)
        preview = " ".join(raw.split())[:80]
        print(f"  {dest}.json  ({len(raw)} chars)  {preview}")
    if leftover.strip():
        print(f"Unmatched text before the first fighter heading ({len(leftover)} chars) — ignored")
    if args.dry_run:
        return 0
    stats = apply_imported_notes(
        bodies,
        main=args.main,
        replace=args.replace,
        fetch_media=not args.no_fetch,
        organize=True,
    )
    if stats["fighters"]:
        from server.coach.index import refresh_coach_index

        counts = refresh_coach_index()
        print(f"Coach index rebuilt: {counts.get('note', 0)} note chunks.")
    print(
        f"Done. {stats['fighters']} notes updated.\n"
        "Close the Smash Grind tab and reopen so the browser loads data/notes/."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
