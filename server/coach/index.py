"""Build data/coach/index.sqlite from notes HTML + UFD moves."""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from html import unescape
from pathlib import Path
from typing import Any
from urllib.parse import unquote

from bs4 import BeautifulSoup, NavigableString, Tag

from .embed import embed_available, embed_texts
from .paths import (
    INDEX_DB,
    NOTES_DIR,
    SCHEMA_VERSION,
    UFD_DB,
    ensure_coach_dirs,
)

MAINS = ("inkling", "terry", "hero")
DEFAULT_MAIN = "inkling"
MIN_NOTE_CHARS = 40

_MEDIA_ID_RE = re.compile(r"/api/media/([a-f0-9]+)", re.I)
_SLUGIFY = re.compile(r"[^a-z0-9]+")


@dataclass
class Chunk:
    id: str
    kind: str  # note | framedata | clip | wiki
    store_id: str | None = None
    main: str | None = None
    opponent: str | None = None
    vod_id: str | None = None
    media_id: str | None = None
    fighter_slug: str | None = None
    move_name: str | None = None
    heading_path: str | None = None
    text: str = ""
    payload_json: str = "{}"
    updated_at: str = ""


def parse_store_id(store_id: str) -> tuple[str, str]:
    """Mirror web/src/data/mains.ts parseStoreId."""
    for main in MAINS:
        if main == DEFAULT_MAIN:
            continue
        prefix = f"{main}--"
        if store_id.startswith(prefix):
            fighter = store_id[len(prefix) :]
            if fighter:
                return main, fighter
    return DEFAULT_MAIN, store_id


def slugify_move(name: str) -> str:
    s = name.strip().lower()
    s = _SLUGIFY.sub("-", s).strip("-")
    return s or "move"


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _plain(el: Tag | NavigableString | None) -> str:
    if el is None:
        return ""
    if isinstance(el, NavigableString):
        return unescape(str(el)).strip()
    text = el.get_text(" ", strip=True)
    return unescape(re.sub(r"\s+", " ", text)).strip()


def _split_breaks(el: Tag) -> list[str]:
    """Discord/TipTap notes often stash one idea per <br> inside a single <p>."""
    lines: list[str] = []
    buf: list[str] = []

    def flush() -> None:
        text = unescape(re.sub(r"\s+", " ", " ".join(buf))).strip()
        buf.clear()
        if text:
            lines.append(text)

    for child in el.children:
        if isinstance(child, Tag) and child.name == "br":
            flush()
            continue
        piece = _plain(child)
        if piece:
            buf.append(piece)
    flush()
    if lines:
        return lines
    whole = _plain(el)
    return [whole] if whole else []


def _heading_path(el: Tag) -> str | None:
    parts: list[str] = []
    for level in range(1, 7):
        prev = el.find_previous(f"h{level}")
        if prev:
            t = _plain(prev)
            if t:
                parts.append(t)
    return " > ".join(parts) if parts else None


def _framedata_mentions(el: Tag) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    blocks: list[Tag] = []
    if el.has_attr("data-framedata-block"):
        blocks.append(el)
    blocks.extend(el.find_all(attrs={"data-framedata-block": True}))
    for block in blocks:
        raw = block.get("data-payload") or "{}"
        try:
            payload = json.loads(unescape(raw))
        except json.JSONDecodeError:
            continue
        fields = {f.get("key"): f.get("value") for f in (payload.get("fields") or []) if isinstance(f, dict)}
        out.append(
            {
                "fighter_slug": payload.get("fighterSlug"),
                "move_name": payload.get("moveName"),
                "on_shield": fields.get("advantage"),
                "startup": fields.get("startup"),
            }
        )
    return out


def _media_ids_nearby(el: Tag) -> list[str]:
    ids: list[str] = []
    for node in [el, *el.find_all(["div", "img", "video"])]:
        if not isinstance(node, Tag):
            continue
        for attr in ("data-src", "src", "data-media-id"):
            val = node.get(attr) or ""
            m = _MEDIA_ID_RE.search(val)
            if m:
                ids.append(m.group(1))
            elif attr == "data-media-id" and re.fullmatch(r"[a-f0-9]+", val or ""):
                ids.append(val)
        if node.get("data-video-block") is not None:
            src = node.get("data-src") or ""
            m = _MEDIA_ID_RE.search(src)
            if m:
                ids.append(m.group(1))
    # unique preserve order
    seen: set[str] = set()
    uniq: list[str] = []
    for i in ids:
        if i not in seen:
            seen.add(i)
            uniq.append(i)
    return uniq


def _chunk_units(soup: BeautifulSoup) -> list[Tag]:
    units: list[Tag] = []
    for el in soup.find_all(["h1", "h2", "h3", "h4", "p", "li"]):
        if el.name == "li":
            # Prefer the li; skip nested p that would duplicate.
            units.append(el)
            continue
        if el.name == "p" and el.find_parent("li"):
            continue
        units.append(el)
    return units


def chunk_html(
    html: str,
    *,
    store_id: str,
    main: str,
    opponent: str,
    vod_id: str | None = None,
    section: str = "general",
) -> list[Chunk]:
    if not html or not html.strip():
        return []
    soup = BeautifulSoup(html, "html.parser")
    chunks: list[Chunk] = []
    updated = now_iso()
    units = _chunk_units(soup)
    for i, el in enumerate(units):
        text = _plain(el)
        mentions = _framedata_mentions(el)
        # Also peek next sibling framedata blocks attached visually after a paragraph.
        nxt = el.next_sibling
        while nxt is not None:
            if isinstance(nxt, NavigableString):
                if str(nxt).strip():
                    break
                nxt = nxt.next_sibling
                continue
            if not isinstance(nxt, Tag):
                break
            if (
                nxt.get("data-framedata-block") is not None
                or nxt.get("data-video-block") is not None
                or nxt.name == "img"
            ):
                mentions.extend(_framedata_mentions(nxt))
                nxt = nxt.next_sibling
                continue
            break

        is_heading = el.name in ("h1", "h2", "h3", "h4")
        heading = _plain(el) if is_heading else _heading_path(el)
        # Headings are metadata for the following units, not their own notes.
        line_texts = [] if is_heading else _split_breaks(el)

        for line_i, line in enumerate(line_texts):
            if not line or len(line) < 8:
                continue
            payload = {
                "section": section,
                "mentions": mentions,
            }
            suffix = f"p{i}" if len(line_texts) == 1 else f"p{i}:l{line_i}"
            cid = f"note:{store_id}:{section}:{vod_id or 'doc'}:{suffix}"
            chunks.append(
                Chunk(
                    id=cid,
                    kind="note",
                    store_id=store_id,
                    main=main,
                    opponent=opponent,
                    vod_id=vod_id,
                    heading_path=heading,
                    text=line,
                    payload_json=json.dumps(payload, ensure_ascii=False),
                    updated_at=updated,
                )
            )

        # Clip chunks from video blocks / images at this unit or immediate next siblings.
        scan: list[Tag] = [el]
        sib = el.next_sibling
        while sib is not None:
            if isinstance(sib, NavigableString):
                if str(sib).strip():
                    break
                sib = sib.next_sibling
                continue
            if not isinstance(sib, Tag):
                break
            if sib.get("data-video-block") is not None or sib.name == "img":
                scan.append(sib)
                sib = sib.next_sibling
                continue
            break
        for j, node in enumerate(scan):
            if not isinstance(node, Tag):
                continue
            media_ids = _media_ids_nearby(node)
            if not media_ids:
                continue
            # Surrounding text: this unit + previous unit.
            surround_parts = [text]
            if i > 0:
                surround_parts.insert(0, _plain(units[i - 1]))
            surround = " ".join(p for p in surround_parts if p)[:500]
            for mid in media_ids:
                cid = f"clip:{store_id}:{mid}:{i}:{j}"
                chunks.append(
                    Chunk(
                        id=cid,
                        kind="clip",
                        store_id=store_id,
                        main=main,
                        opponent=opponent,
                        vod_id=vod_id,
                        media_id=mid,
                        heading_path=heading,
                        text=surround or f"clip {mid}",
                        payload_json=json.dumps({"section": section}, ensure_ascii=False),
                        updated_at=updated,
                    )
                )
    return chunks


def chunk_note_doc(path: Path) -> list[Chunk]:
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    store_id = str(doc.get("id") or path.stem)
    main, opponent = parse_store_id(store_id)
    if main not in MAINS:
        return []
    chunks: list[Chunk] = []
    general = doc.get("general") or ""
    if isinstance(general, str):
        chunks.extend(chunk_html(general, store_id=store_id, main=main, opponent=opponent, section="general"))
    matchups = doc.get("matchups") or {}
    if isinstance(matchups, dict):
        for opp, html in matchups.items():
            if isinstance(html, str):
                chunks.extend(
                    chunk_html(
                        html,
                        store_id=store_id,
                        main=main,
                        opponent=str(opp),
                        section=f"vs.{opp}",
                    )
                )
    vod_notes = doc.get("vodNotes") or {}
    if isinstance(vod_notes, dict):
        for vod_id, html in vod_notes.items():
            if isinstance(html, str):
                chunks.extend(
                    chunk_html(
                        html,
                        store_id=store_id,
                        main=main,
                        opponent=opponent,
                        vod_id=str(vod_id),
                        section=f"vod.{vod_id}",
                    )
                )
    # Skip near-empty stubs
    note_text = " ".join(c.text for c in chunks if c.kind == "note")
    if len(note_text.strip()) < MIN_NOTE_CHARS:
        return []
    return chunks


def chunk_ufd_moves() -> list[Chunk]:
    if not UFD_DB.is_file():
        return []
    conn = sqlite3.connect(f"file:{UFD_DB}?mode=ro", uri=True)
    conn.row_factory = sqlite3.Row
    try:
        rows = conn.execute(
            """
            SELECT m.id, m.name, m.category, m.startup, m.active_frames, m.total_frames,
                   m.end_lag, m.landing_lag, m.advantage, m.base_damage, m.shield_lag,
                   m.shield_stun, m.notes, c.fighter_slug, c.name AS character_name
            FROM moves m
            JOIN characters c ON c.id = m.character_id
            ORDER BY c.fighter_slug, m.category, m.sort_index
            """
        ).fetchall()
    finally:
        conn.close()
    updated = now_iso()
    chunks: list[Chunk] = []
    for row in rows:
        fighter = row["fighter_slug"]
        move = row["name"]
        move_slug = slugify_move(move)
        parts = [
            f"{row['character_name']} {move}",
            f"category {row['category']}" if row["category"] else "",
            f"startup {row['startup']}" if row["startup"] else "",
            f"active {row['active_frames']}" if row["active_frames"] else "",
            f"on-shield {row['advantage']}" if row["advantage"] else "",
            f"damage {row['base_damage']}" if row["base_damage"] else "",
            f"landing lag {row['landing_lag']}" if row["landing_lag"] else "",
            f"end lag {row['end_lag']}" if row["end_lag"] else "",
            row["notes"] or "",
        ]
        text = " | ".join(p for p in parts if p)
        payload = {
            "move_id": row["id"],
            "startup": row["startup"],
            "active_frames": row["active_frames"],
            "advantage": row["advantage"],
            "base_damage": row["base_damage"],
            "landing_lag": row["landing_lag"],
            "end_lag": row["end_lag"],
            "total_frames": row["total_frames"],
            "notes": row["notes"],
        }
        chunks.append(
            Chunk(
                id=f"ufd:{fighter}:{move_slug}",
                kind="framedata",
                fighter_slug=fighter,
                move_name=move,
                text=text,
                payload_json=json.dumps(payload, ensure_ascii=False),
                updated_at=updated,
            )
        )
    return chunks


def _connect(db_path: Path | None = None) -> sqlite3.Connection:
    ensure_coach_dirs()
    path = db_path or INDEX_DB
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL")
    return conn


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(
        """
        CREATE TABLE IF NOT EXISTS meta (
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS chunks (
          id TEXT PRIMARY KEY,
          kind TEXT NOT NULL,
          store_id TEXT,
          main TEXT,
          opponent TEXT,
          vod_id TEXT,
          media_id TEXT,
          fighter_slug TEXT,
          move_name TEXT,
          heading_path TEXT,
          text TEXT NOT NULL,
          payload_json TEXT NOT NULL DEFAULT '{}',
          updated_at TEXT,
          embedding BLOB
        );
        CREATE INDEX IF NOT EXISTS idx_chunks_kind ON chunks(kind);
        CREATE INDEX IF NOT EXISTS idx_chunks_store ON chunks(store_id);
        CREATE INDEX IF NOT EXISTS idx_chunks_main_opp ON chunks(main, opponent);
        CREATE INDEX IF NOT EXISTS idx_chunks_fighter ON chunks(fighter_slug);
        """
    )
    # FTS5 — recreate if missing
    row = conn.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name='chunks_fts'"
    ).fetchone()
    if not row:
        conn.execute(
            """
            CREATE VIRTUAL TABLE chunks_fts USING fts5(
              id UNINDEXED,
              text
            )
            """
        )
    conn.execute(
        "INSERT INTO meta(key, value) VALUES('schema_version', ?) "
        "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        (str(SCHEMA_VERSION),),
    )
    conn.commit()


def _replace_all(conn: sqlite3.Connection, chunks: list[Chunk]) -> None:
    conn.execute("DELETE FROM chunks_fts")
    conn.execute("DELETE FROM chunks")
    _insert_chunks(conn, chunks)


def _insert_chunks(conn: sqlite3.Connection, chunks: list[Chunk]) -> None:
    if not chunks:
        return
    texts = [c.text for c in chunks]
    embeddings: list[bytes | None]
    if embed_available():
        # Batch in groups to limit memory
        embeddings = []
        batch = 64
        for i in range(0, len(texts), batch):
            embeddings.extend(embed_texts(texts[i : i + batch]))
    else:
        embeddings = [None] * len(chunks)

    for chunk, emb in zip(chunks, embeddings):
        conn.execute(
            """
            INSERT OR REPLACE INTO chunks(
              id, kind, store_id, main, opponent, vod_id, media_id,
              fighter_slug, move_name, heading_path, text, payload_json,
              updated_at, embedding
            ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)
            """,
            (
                chunk.id,
                chunk.kind,
                chunk.store_id,
                chunk.main,
                chunk.opponent,
                chunk.vod_id,
                chunk.media_id,
                chunk.fighter_slug,
                chunk.move_name,
                chunk.heading_path,
                chunk.text,
                chunk.payload_json,
                chunk.updated_at or now_iso(),
                emb,
            ),
        )
        conn.execute(
            "INSERT INTO chunks_fts(id, text) VALUES (?, ?)",
            (chunk.id, chunk.text),
        )


def rebuild_index(*, db_path: Path | None = None, include_ufd: bool = True) -> dict[str, Any]:
    ensure_coach_dirs()
    chunks: list[Chunk] = []
    notes_dir = NOTES_DIR
    if notes_dir.is_dir():
        for path in sorted(notes_dir.glob("*.json")):
            chunks.extend(chunk_note_doc(path))
    if include_ufd:
        chunks.extend(chunk_ufd_moves())
    from .wiki import chunk_all_wiki

    chunks.extend(chunk_all_wiki())

    # Deduplicate by id (last wins)
    by_id: dict[str, Chunk] = {}
    for c in chunks:
        by_id[c.id] = c
    chunks = list(by_id.values())

    conn = _connect(db_path)
    try:
        init_schema(conn)
        _replace_all(conn, chunks)
        conn.execute(
            "INSERT INTO meta(key, value) VALUES('built_at', ?) "
            "ON CONFLICT(key) DO UPDATE SET value=excluded.value",
            (now_iso(),),
        )
        conn.commit()
        counts = {
            "note": sum(1 for c in chunks if c.kind == "note"),
            "framedata": sum(1 for c in chunks if c.kind == "framedata"),
            "clip": sum(1 for c in chunks if c.kind == "clip"),
            "wiki": sum(1 for c in chunks if c.kind == "wiki"),
            "total": len(chunks),
            "embed_ok": embed_available(),
        }
        return counts
    finally:
        conn.close()


def reindex_store(store_id: str, *, db_path: Path | None = None) -> dict[str, Any]:
    """Replace note/clip chunks for one store; leave UFD alone."""
    path = NOTES_DIR / f"{store_id}.json"
    new_chunks = chunk_note_doc(path) if path.is_file() else []
    conn = _connect(db_path)
    try:
        init_schema(conn)
        old_ids = [
            r["id"]
            for r in conn.execute(
                "SELECT id FROM chunks WHERE store_id = ? AND kind IN ('note','clip')",
                (store_id,),
            ).fetchall()
        ]
        for oid in old_ids:
            conn.execute("DELETE FROM chunks_fts WHERE id = ?", (oid,))
            conn.execute("DELETE FROM chunks WHERE id = ?", (oid,))
        _insert_chunks(conn, new_chunks)
        conn.commit()
        return {"store_id": store_id, "chunks": len(new_chunks)}
    finally:
        conn.close()


def notes_newer_than_index(db_path: Path | None = None) -> bool:
    """True when data/notes has files written after the last full rebuild."""
    stats = index_stats(db_path)
    built = stats.get("built_at")
    notes_dir = NOTES_DIR
    if not notes_dir.is_dir():
        return False
    note_files = list(notes_dir.glob("*.json"))
    if not note_files:
        return False
    if not stats.get("ok") or not built:
        return True
    try:
        built_ts = datetime.fromisoformat(str(built).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return True
    return any(path.stat().st_mtime > built_ts + 1.0 for path in note_files)


def rebuild_if_stale(*, db_path: Path | None = None) -> dict[str, Any] | None:
    if not notes_newer_than_index(db_path):
        return None
    print("Coach index is older than data/notes; rebuilding…")
    return rebuild_index(db_path=db_path)


def refresh_coach_index(*, db_path: Path | None = None) -> dict[str, Any]:
    """Full rebuild after bulk note imports that bypass the media-API debounce."""
    return rebuild_index(db_path=db_path)


def index_stats(db_path: Path | None = None) -> dict[str, Any]:
    path = db_path or INDEX_DB
    if not path.is_file():
        return {"ok": False, "chunk_count": 0, "by_kind": {}}
    conn = _connect(path)
    try:
        init_schema(conn)
        total = conn.execute("SELECT COUNT(*) AS n FROM chunks").fetchone()["n"]
        by_kind = {
            r["kind"]: r["n"]
            for r in conn.execute("SELECT kind, COUNT(*) AS n FROM chunks GROUP BY kind")
        }
        built = conn.execute("SELECT value FROM meta WHERE key='built_at'").fetchone()
        ver = conn.execute("SELECT value FROM meta WHERE key='schema_version'").fetchone()
        return {
            "ok": total > 0,
            "chunk_count": total,
            "by_kind": by_kind,
            "built_at": built["value"] if built else None,
            "schema_version": int(ver["value"]) if ver else None,
        }
    finally:
        conn.close()
