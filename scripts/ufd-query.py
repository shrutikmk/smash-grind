#!/usr/bin/env python3
"""Look up local Ultimate Frame Data from the command line.

Examples:
  python3 scripts/ufd-query.py fox nair
  python3 scripts/ufd-query.py "captain falcon" usmash
  python3 scripts/ufd-query.py fox
  python3 scripts/ufd-query.py --list
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server.framedata.db import connect, init_schema  # noqa: E402
from server.framedata.query import (  # noqa: E402
    list_characters,
    match_characters,
    move_payload,
    moves_for_character,
    search_moves,
)


def print_move(move: dict) -> None:
    who = move["character_name"]
    if move.get("form"):
        who = f"{who} ({move['form']})"
    print(f"{who} — {move['name']}  [{move['category_label']}]")
    pairs = [
        ("Startup", move.get("startup")),
        ("Active", move.get("active_frames")),
        ("Total", move.get("total_frames")),
        ("End lag", move.get("end_lag")),
        ("Landing lag", move.get("landing_lag")),
        ("On shield", move.get("advantage")),
        ("Damage", move.get("base_damage")),
        ("Shield lag", move.get("shield_lag")),
        ("Shield stun", move.get("shield_stun")),
        ("Hitbox", move.get("which_hitbox")),
        ("Autocancel hops", move.get("hops_autocancel")),
        ("Actionable hops", move.get("hops_actionable")),
    ]
    for label, value in pairs:
        if value:
            print(f"  {label:16} {value}")
    if move.get("notes"):
        print(f"  {'Notes':16} {move['notes']}")
    gifs = [a for a in move.get("assets") or [] if a.get("variant") == "standard"]
    if gifs:
        print("  GIFs")
        for asset in gifs:
            tag = f" ({asset['label']})" if asset.get("label") else ""
            print(f"    {asset['rel_path']}{tag}")
    print()


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("query", nargs="*", help="character and/or move (fox nair)")
    parser.add_argument("--list", action="store_true", help="list archived characters")
    args = parser.parse_args()

    conn = connect()
    init_schema(conn)
    try:
        if args.list or not args.query:
            chars = list_characters(conn)
            if not chars:
                print("No framedata yet. Run: python3 scripts/pull-ufd-framedata.py")
                return 1
            for ch in chars:
                form = f" ({ch['form']})" if ch.get("form") else ""
                print(f"{ch['fighter_slug']:22} {ch['name']}{form}  {ch['move_count']} moves")
            if not args.query:
                return 0

        raw = " ".join(args.query).strip()
        tokens = raw.split()
        chars = match_characters(conn, tokens[0]) if tokens else []
        if len(tokens) >= 2 and chars:
            rest = " ".join(tokens[1:])
            exact = [
                c
                for c in chars
                if tokens[0].lower()
                in {
                    (c["ufd_slug"] or "").lower(),
                    (c["fighter_slug"] or "").lower(),
                    (c["form"] or "").lower(),
                    (c["name"] or "").lower(),
                }
            ]
            ids = [c["id"] for c in (exact or chars)]
            moves = search_moves(conn, ids, rest)
        elif chars and len(tokens) == 1:
            moves = []
            for ch in chars:
                moves.extend(moves_for_character(conn, ch["id"]))
        else:
            moves = search_moves(conn, None, raw)

        if not moves:
            print(f"No moves matched {raw!r}")
            return 1
        for move in moves:
            print_move(move)
        return 0
    finally:
        conn.close()


if __name__ == "__main__":
    raise SystemExit(main())
