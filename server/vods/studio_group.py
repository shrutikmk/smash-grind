"""Group an Ultimate VOD Studio matches.json into set windows.

Run with the studio's interpreter (``uv run --project <studio> python``).
Writes a JSON list to the path given as the second argument.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

from vodparse.grouping import group_into_sets


def _present(values) -> list[str]:
    return [str(value) for value in values or [] if value]


def windows(matches: list[dict]) -> list[dict]:
    grouped = group_into_sets(matches)
    rows = []
    for row in grouped:
        tags = _present(row.get("grouping_tags")) or _present(row.get("tournament_tags"))
        ingame = _present(row.get("ingame_tags"))
        round_name = ""
        for match in row.get("matches") or []:
            if match.get("round"):
                round_name = str(match["round"])
                break
        rows.append(
            {
                "start": row.get("start_timestamp"),
                "end": row.get("end_timestamp"),
                "tags": tags,
                "ingame": ingame,
                "characters": _present(row.get("characters")),
                "round": round_name,
            }
        )
    return rows


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: studio_group.py MATCHES.json SETS.json")
    matches = json.loads(Path(sys.argv[1]).read_text())
    if not isinstance(matches, list):
        raise SystemExit("matches.json is not a list")
    Path(sys.argv[2]).write_text(json.dumps(windows(matches)))


if __name__ == "__main__":
    main()
