#!/usr/bin/env python3
"""Build data/coach/index.sqlite from notes + UFD + SmashWiki SSBU pages."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.coach.index import rebuild_index  # noqa: E402
from server.coach.embed import embed_status  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--json", action="store_true", help="Print counts as JSON")
    args = parser.parse_args()
    counts = rebuild_index()
    emb = embed_status()
    if args.json:
        print(json.dumps({"counts": counts, "embed": emb}, indent=2))
    else:
        print("Coach index rebuilt:")
        for k, v in counts.items():
            print(f"  {k}: {v}")
        if not emb.get("ok"):
            print(f"  embed: off — {emb.get('hint')}")
        else:
            print(f"  embed: {emb.get('backend')} @ {emb.get('model_dir')}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
