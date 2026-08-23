"""Read helpers for the local Ultimate Frame Data SQLite archive."""

from __future__ import annotations

import sqlite3

from .search import expand_move_query

# Combined roster pages still stored under the old UFD / echo slugs.
FIGHTER_SLUG_PAGES = {
    "samus": ("samus", "dark-samus"),
    "pit": ("pit", "dark-pit"),
    "peach": ("peach", "daisy"),
    "belmonts": ("belmonts", "simon", "richter"),
}


def page_slugs_for(fighter_slug: str) -> tuple[str, ...]:
    return FIGHTER_SLUG_PAGES.get(fighter_slug, (fighter_slug,))


def as_dict(row: sqlite3.Row | None) -> dict:
    return dict(row) if row else {}


def list_characters(conn: sqlite3.Connection) -> list[dict]:
    rows = conn.execute(
        """
        SELECT c.*,
               (SELECT COUNT(*) FROM moves m WHERE m.character_id = c.id) AS move_count,
               (SELECT COUNT(*) FROM move_assets a JOIN moves m ON m.id = a.move_id WHERE m.character_id = c.id) AS asset_count
        FROM characters c
        ORDER BY c.fighter_slug, c.form, c.name
        """
    ).fetchall()
    return [as_dict(r) for r in rows]


def match_characters(conn: sqlite3.Connection, token: str) -> list[sqlite3.Row]:
    token = token.strip().lower()
    compact = token.replace(" ", "-").replace("_", "-")
    slugs = page_slugs_for(compact)
    marks = ",".join("?" * len(slugs))
    return conn.execute(
        f"""
        SELECT * FROM characters
        WHERE lower(ufd_slug) IN ({marks})
           OR lower(fighter_slug) IN ({marks})
           OR lower(form) = ?
           OR lower(name) = ?
           OR lower(replace(name, ' ', '-')) = ?
           OR lower(name) LIKE ?
        ORDER BY name
        """,
        (
            *(item.replace("-", "_") for item in slugs),
            *slugs,
            token,
            token,
            compact,
            f"%{token}%",
        ),
    ).fetchall()


def move_payload(conn: sqlite3.Connection, move_id: int, include_assets: bool = True) -> dict | None:
    move = conn.execute(
        """
        SELECT m.*, c.ufd_slug, c.fighter_slug, c.form, c.name AS character_name, c.source_url
        FROM moves m
        JOIN characters c ON c.id = m.character_id
        WHERE m.id = ?
        """,
        (move_id,),
    ).fetchone()
    if not move:
        return None
    payload = as_dict(move)
    if include_assets:
        assets = conn.execute(
            """
            SELECT id, sort_index, label, variant, source_url, rel_path, kind, bytes
            FROM move_assets WHERE move_id = ? ORDER BY variant, sort_index
            """,
            (move_id,),
        ).fetchall()
        payload["assets"] = [
            {**as_dict(asset), "url": f"/api/framedata/assets/{asset['rel_path']}"}
            for asset in assets
        ]
    return payload


def search_moves(conn: sqlite3.Connection, character_ids: list[int] | None, move_q: str) -> list[dict]:
    terms = [t.lower() for t in (expand_move_query(move_q) or [move_q]) if t]
    char_sql = ""
    char_params: list = []
    if character_ids:
        placeholders = ",".join("?" * len(character_ids))
        char_sql = f"m.character_id IN ({placeholders}) AND "
        char_params = list(character_ids)

    def run(where: str, extra: list) -> list[sqlite3.Row]:
        return conn.execute(
            f"""
            SELECT m.id
            FROM moves m
            WHERE {char_sql}{where}
            ORDER BY m.character_id, m.category, m.sort_index
            LIMIT 80
            """,
            [*char_params, *extra],
        ).fetchall()

    exact_clauses = []
    exact_params: list = []
    for term in terms:
        exact_clauses.append("lower(m.name) = ?")
        exact_params.append(term)
        exact_clauses.append("lower(m.name) LIKE ?")
        exact_params.append(f"{term} (%")
    rows = run("(" + " OR ".join(exact_clauses) + ")", exact_params)
    if not rows:
        like_clauses = []
        like_params: list = []
        for term in terms:
            like_clauses.append("lower(m.name) LIKE ?")
            like_params.append(f"%{term}%")
        rows = run("(" + " OR ".join(like_clauses) + ")", like_params)
    out = []
    for row in rows:
        payload = move_payload(conn, row["id"])
        if payload:
            out.append(payload)
    return out


def moves_for_character(conn: sqlite3.Connection, character_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT id FROM moves WHERE character_id = ? ORDER BY category, sort_index",
        (character_id,),
    ).fetchall()
    out = []
    for row in rows:
        payload = move_payload(conn, row["id"])
        if payload:
            out.append(payload)
    return out
