#!/usr/bin/env python3
"""One-shot matchup coach ask (prints answer, retrieved ids, trace)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.coach.ask import ask  # noqa: E402
from server.coach.paths import TRACES_PATH  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("query")
    parser.add_argument("--main", default=None)
    parser.add_argument("--opponent", default=None)
    parser.add_argument("--no-tools", action="store_true")
    parser.add_argument("--json", action="store_true")
    args = parser.parse_args()

    result = ask(
        args.query,
        main=args.main,
        opponent=args.opponent,
        use_tools=not args.no_tools,
    )
    if args.json:
        print(json.dumps(result, indent=2, ensure_ascii=False))
    else:
        print("=== answer ===")
        print(result.get("answer") or "")
        print("\n=== retrieved ===")
        for cid in result.get("retrieved_ids") or []:
            print(f"  {cid}")
        print("\n=== citations ===")
        for c in result.get("citations") or []:
            print(f"  {c.get('citation')}")
        if result.get("tool_calls"):
            print("\n=== tools ===")
            for t in result["tool_calls"]:
                print(f"  {t.get('name')} ok={t.get('ok')} {t.get('ms')}ms")
        print(f"\ntrace_id={result.get('trace_id')}  traces={TRACES_PATH}")
        if result.get("error"):
            print(f"error={result['error']}", file=sys.stderr)
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
