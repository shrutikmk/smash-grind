"""Read-only coach tools for the agent loop."""

from __future__ import annotations

import json
import sqlite3
import time
from typing import Any

from server.framedata.db import connect as ufd_connect
from server.framedata.db import init_schema as ufd_init
from server.framedata.query import match_characters, search_moves

from .paths import STATS_DB
from .retrieve import retrieve

TOOL_SPECS: list[dict[str, Any]] = [
    {
        "type": "function",
        "function": {
            "name": "lookup_move",
            "description": "Look up Ultimate Frame Data for a fighter move (startup, on-shield, etc.).",
            "parameters": {
                "type": "object",
                "properties": {
                    "fighter": {"type": "string", "description": "Fighter slug or name, e.g. falco"},
                    "move": {"type": "string", "description": "Move name or alias, e.g. nair"},
                },
                "required": ["fighter", "move"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_notes",
            "description": "Search your personal matchup notes.",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "main": {"type": "string"},
                    "opponent": {"type": "string"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_wiki",
            "description": "Search SmashWiki Super Smash Bros. Ultimate character pages (how the kit works).",
            "parameters": {
                "type": "object",
                "properties": {
                    "query": {"type": "string"},
                    "fighter": {"type": "string", "description": "Fighter slug, e.g. donkey-kong"},
                },
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "search_clips",
            "description": "Search clip/image citations from your notes by surrounding text.",
            "parameters": {
                "type": "object",
                "properties": {"query": {"type": "string"}},
                "required": ["query"],
            },
        },
    },
    {
        "type": "function",
        "function": {
            "name": "get_matchup_record",
            "description": "Your start.gg win/loss record versus an opponent character.",
            "parameters": {
                "type": "object",
                "properties": {
                    "opponent": {"type": "string", "description": "Opponent character slug"},
                },
                "required": ["opponent"],
            },
        },
    },
]

ALLOWED_TOOLS = {t["function"]["name"] for t in TOOL_SPECS}


def spotlight(kind: str, body: str) -> str:
    return f"<<<{kind.upper()}>>>\n{body}\n<<<END>>>"


def run_tool(name: str, args: dict[str, Any]) -> tuple[str, bool]:
    """Returns (result_text, ok)."""
    if name not in ALLOWED_TOOLS:
        return f"unknown tool: {name}", False
    try:
        if name == "lookup_move":
            return _lookup_move(args), True
        if name == "search_notes":
            return _search_notes(args), True
        if name == "search_wiki":
            return _search_wiki(args), True
        if name == "search_clips":
            return _search_clips(args), True
        if name == "get_matchup_record":
            return _matchup_record(args), True
    except Exception as exc:  # noqa: BLE001 — tool boundary
        return f"tool error: {exc}", False
    return "unhandled tool", False


def _lookup_move(args: dict[str, Any]) -> str:
    fighter = str(args.get("fighter") or "").strip()
    move = str(args.get("move") or "").strip()
    if not fighter or not move:
        return "lookup_move requires fighter and move"
    conn = ufd_connect()
    try:
        ufd_init(conn)
        chars = match_characters(conn, fighter)
        if not chars:
            return spotlight("ufd", f"No character matching {fighter!r}")
        ids = [c["id"] for c in chars]
        rows = search_moves(conn, ids, move)
        if not rows:
            return spotlight("ufd", f"No move matching {move!r} for {fighter}")
        lines = []
        for row in rows[:5]:
            lines.append(
                f"{row.get('character_name')} {row.get('name')}: "
                f"startup={row.get('startup')} on-shield={row.get('advantage')} "
                f"damage={row.get('base_damage')} landing={row.get('landing_lag')} "
                f"notes={row.get('notes') or ''}"
            )
        return spotlight("ufd", "\n".join(lines))
    finally:
        conn.close()


def _search_notes(args: dict[str, Any]) -> str:
    query = str(args.get("query") or "").strip()
    if not query:
        return "search_notes requires query"
    main = args.get("main")
    opponent = args.get("opponent")
    chunks = retrieve(
        query,
        main=str(main) if main else None,
        opponent=str(opponent) if opponent else None,
        k=6,
        kinds=["note"],
    )
    if not chunks:
        return spotlight("note", "(no note hits)")
    body = "\n\n".join(f"{c.citation}\n{c.text}" for c in chunks)
    return spotlight("note", body)


def _search_wiki(args: dict[str, Any]) -> str:
    query = str(args.get("query") or "").strip()
    if not query:
        return "search_wiki requires query"
    fighter = str(args.get("fighter") or "").strip().lower().replace("_", "-") or None
    chunks = retrieve(
        query,
        opponent=fighter,
        k=6,
        kinds=["wiki"],
    )
    if not chunks:
        return spotlight("wiki", "(no wiki hits)")
    body = "\n\n".join(f"{c.citation}\n{c.text}" for c in chunks)
    return spotlight("wiki", body)


def _search_clips(args: dict[str, Any]) -> str:
    query = str(args.get("query") or "").strip()
    if not query:
        return "search_clips requires query"
    chunks = retrieve(query, k=6, kinds=["clip"])
    if not chunks:
        return spotlight("clip", "(no clip hits)")
    lines = [f"media_id={c.media_id} {c.citation}\n{c.text}" for c in chunks]
    return spotlight("clip", "\n\n".join(lines))


def _matchup_record(args: dict[str, Any]) -> str:
    opponent = str(args.get("opponent") or "").strip().lower().replace(" ", "-")
    if not opponent:
        return "get_matchup_record requires opponent"
    if not STATS_DB.is_file():
        return spotlight("stats", "No stats.sqlite yet — sync start.gg from /practice")
    conn = sqlite3.connect(f"file:{STATS_DB}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            """
            SELECT me_won, COUNT(*) AS n
            FROM sets
            WHERE dq = 0 AND lower(opp_character_slug) = ?
            GROUP BY me_won
            """,
            (opponent,),
        ).fetchall()
        wins = losses = 0
        for r in rows:
            if int(r["me_won"]):
                wins = int(r["n"])
            else:
                losses = int(r["n"])
        total = wins + losses
        if total == 0:
            return spotlight("stats", f"No sets recorded vs {opponent}")
        rate = wins / total
        return spotlight(
            "stats",
            f"vs {opponent}: {wins}-{losses} ({rate:.0%} winrate) over {total} sets",
        )
    finally:
        conn.close()


def execute_logged(name: str, args: dict[str, Any]) -> dict[str, Any]:
    t0 = time.perf_counter()
    # Schema-ish validation
    if name not in ALLOWED_TOOLS:
        return {
            "name": name,
            "args": args,
            "ok": False,
            "ms": 0,
            "result": f"unknown tool: {name}",
        }
    required = {
        "lookup_move": ("fighter", "move"),
        "search_notes": ("query",),
        "search_wiki": ("query",),
        "search_clips": ("query",),
        "get_matchup_record": ("opponent",),
    }.get(name, ())
    missing = [k for k in required if not str(args.get(k) or "").strip()]
    if missing:
        return {
            "name": name,
            "args": args,
            "ok": False,
            "ms": 0,
            "result": f"missing required args: {', '.join(missing)}",
        }
    result, ok = run_tool(name, args)
    return {
        "name": name,
        "args": args,
        "ok": ok,
        "ms": int((time.perf_counter() - t0) * 1000),
        "result": result,
    }
