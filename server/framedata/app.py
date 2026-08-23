"""FastAPI: query the local Ultimate Frame Data archive."""

from __future__ import annotations

import json
import os
import re

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse

from .db import connect, get_meta, init_schema
from .paths import ASSETS_DIR, DB_PATH, SOURCE_ORIGIN
from .query import (
    as_dict,
    list_characters,
    match_characters,
    moves_for_character,
    page_slugs_for,
    search_moves,
)

HOST = os.environ.get("SMASH_GRIND_FRAMEDATA_HOST", "127.0.0.1")
PORT = int(os.environ.get("SMASH_GRIND_FRAMEDATA_PORT", "5193"))

app = FastAPI(title="Smash Grind Frame Data")

SAFE_REL = re.compile(r"^(hitboxes|hitboxes-id|ledgegrabs|ledgehangs|ledgerolls)/[A-Za-z0-9._ ()/-]+$")


def _conn():
    conn = connect()
    init_schema(conn)
    return conn


@app.get("/api/framedata/health")
def health():
    conn = _conn()
    try:
        count = conn.execute("SELECT COUNT(*) AS n FROM characters").fetchone()["n"]
        return {
            "ok": True,
            "db": str(DB_PATH),
            "assets": str(ASSETS_DIR),
            "characters": count,
            "scraped_at": get_meta(conn, "scraped_at"),
            "source": SOURCE_ORIGIN,
        }
    finally:
        conn.close()


@app.get("/api/framedata/characters")
def characters():
    conn = _conn()
    try:
        return {"characters": list_characters(conn)}
    finally:
        conn.close()


@app.get("/api/framedata/characters/{fighter_slug}")
def character(fighter_slug: str):
    conn = _conn()
    try:
        slugs = page_slugs_for(fighter_slug)
        marks = ",".join("?" * len(slugs))
        pages = conn.execute(
            f"SELECT * FROM characters WHERE fighter_slug IN ({marks}) OR ufd_slug IN ({marks}) ORDER BY form, name",
            (*slugs, *(item.replace("-", "_") for item in slugs)),
        ).fetchall()
        if not pages:
            raise HTTPException(404, f"no framedata for {fighter_slug}")
        out = []
        for page in pages:
            stats = conn.execute(
                "SELECT key, value FROM character_stats WHERE character_id = ? ORDER BY sort_index",
                (page["id"],),
            ).fetchall()
            out.append(
                {
                    **as_dict(page),
                    "stats": [as_dict(s) for s in stats],
                    "moves": moves_for_character(conn, page["id"]),
                }
            )
        return {"fighter_slug": fighter_slug, "pages": out}
    finally:
        conn.close()


@app.get("/api/framedata/search")
def search(q: str = Query(min_length=1, max_length=120)):
    conn = _conn()
    try:
        raw = q.strip()
        tokens = raw.split()
        chars = list_characters(conn)
        name_keys: list[tuple[str, int]] = []
        for ch in chars:
            for key in filter(None, [ch["name"], ch["ufd_slug"], ch["fighter_slug"], ch.get("form")]):
                name_keys.append((str(key).lower(), ch["id"]))
        name_keys.sort(key=lambda item: len(item[0]), reverse=True)
        lowered = raw.lower()
        matched_ids: list[int] = []
        rest = raw
        for key, cid in name_keys:
            if lowered == key or lowered.startswith(key + " "):
                matched_ids.append(cid)
                rest = raw[len(key) :].strip()
                break
        if not matched_ids and tokens:
            hits = match_characters(conn, tokens[0])
            if hits:
                matched_ids = [h["id"] for h in hits]
                rest = " ".join(tokens[1:])
        if matched_ids and rest:
            return {"query": raw, "moves": search_moves(conn, matched_ids, rest)}
        if matched_ids and not rest:
            moves = []
            for cid in matched_ids:
                moves.extend(moves_for_character(conn, cid))
            return {"query": raw, "moves": moves}
        return {"query": raw, "moves": search_moves(conn, None, raw)}
    finally:
        conn.close()


@app.get("/api/framedata/stats")
def stats():
    conn = _conn()
    try:
        tables = conn.execute("SELECT * FROM stat_tables ORDER BY sort_index").fetchall()
        out = []
        for table in tables:
            rows = conn.execute(
                "SELECT character_name, fighter_slug, cells_json FROM stat_rows WHERE table_id = ? ORDER BY sort_index",
                (table["id"],),
            ).fetchall()
            out.append(
                {
                    **as_dict(table),
                    "rows": [
                        {
                            "character_name": r["character_name"],
                            "fighter_slug": r["fighter_slug"],
                            "cells": json.loads(r["cells_json"]),
                        }
                        for r in rows
                    ],
                }
            )
        return {"tables": out}
    finally:
        conn.close()


@app.get("/api/framedata/assets/{rel_path:path}")
def asset(rel_path: str):
    rel = rel_path.lstrip("/")
    if not SAFE_REL.match(rel):
        raise HTTPException(400, "invalid asset path")
    path = (ASSETS_DIR / rel).resolve()
    try:
        path.relative_to(ASSETS_DIR.resolve())
    except ValueError as exc:
        raise HTTPException(400, "invalid asset path") from exc
    if not path.is_file():
        raise HTTPException(404, "asset not on disk — re-run scripts/pull-ufd-framedata.py")
    suffix = path.suffix.lower()
    mime = {
        ".gif": "image/gif",
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".jpeg": "image/jpeg",
        ".webp": "image/webp",
    }.get(suffix, "application/octet-stream")
    return FileResponse(path, media_type=mime)


def main() -> None:
    import uvicorn

    uvicorn.run("server.framedata.app:app", host=HOST, port=PORT, reload=False)


if __name__ == "__main__":
    main()
