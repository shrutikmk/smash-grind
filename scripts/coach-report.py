#!/usr/bin/env python3
"""Tail or summarize coach traces.jsonl."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.coach.paths import TRACES_PATH  # noqa: E402
from server.coach.traces import read_traces  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("-n", type=int, default=20)
    parser.add_argument("--path", type=Path, default=TRACES_PATH)
    parser.add_argument("--follow", action="store_true")
    args = parser.parse_args()

    if not args.path.is_file():
        print(f"no traces yet at {args.path}")
        return 0

    if args.follow:
        import time

        with args.path.open("r", encoding="utf-8") as f:
            f.seek(0, 2)
            print(f"following {args.path} (Ctrl+C to stop)")
            while True:
                line = f.readline()
                if not line:
                    time.sleep(0.4)
                    continue
                print(line.rstrip())
        return 0

    for row in read_traces(args.n, path=args.path):
        print(
            f"{row.get('ts')}  {row.get('trace_id')}  "
            f"{row.get('main')}vs{row.get('opponent')}  "
            f"{row.get('total_ms')}ms  ids={len(row.get('retrieved_ids') or [])}  "
            f"q={row.get('query')!r}"
        )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
