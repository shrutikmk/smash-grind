"""Retrieval: conversational questions should still hit matchup notes."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from server.coach.index import Chunk, _insert_chunks, chunk_html, init_schema
from server.coach.retrieve import _fts_query, parse_query, retrieve


def test_fts_query_drops_stopwords_and_ors():
    q = _fts_query("Is it a good idea to be above DK?")
    assert "above" in q.lower()
    assert "dk" in q.lower()
    assert " OR " in q
    assert '"is"' not in q.lower()
    assert '"idea"' not in q.lower()


def test_parse_query_dk_nickname():
    parsed = parse_query("Is it a good idea to be above DK?", main="inkling")
    assert parsed["opponent"] == "donkey-kong"


def _index_chunks(path: Path, chunks) -> None:
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    try:
        init_schema(conn)
        _insert_chunks(conn, chunks)
        conn.commit()
    finally:
        conn.close()


def test_retrieve_above_dk_from_gameplan(tmp_path: Path):
    html = (
        "<h2>Gameplan</h2>"
        "<p>tilts are absurdly good when spaced<br>"
        "don't be above DK his juggles are absurdly good and he has auto frame traps<br>"
        "being above dk is a death sentence<br>"
        "watch the spacing heavily</p>"
    )
    chunks = chunk_html(html, store_id="donkey-kong", main="inkling", opponent="donkey-kong")
    db = tmp_path / "index.sqlite"
    _index_chunks(db, chunks)
    hits = retrieve(
        "Is it a good idea to be above DK?",
        main="inkling",
        opponent="donkey-kong",
        k=8,
        db_path=db,
        use_vectors=False,
    )
    blob = " ".join(c.text.lower() for c in hits)
    assert hits, "expected note chunks back"
    assert "above" in blob
    assert "death sentence" in blob or "juggles" in blob


def test_retrieve_kinds_skips_note_pinning(tmp_path: Path):
    secret = "secret lab note about nair that must not leak into organizer context"
    chunks = [
        Chunk(
            id="note:terry--falco:secret",
            kind="note",
            store_id="terry--falco",
            main="terry",
            opponent="falco",
            text=secret,
        ),
        Chunk(
            id="ufd:falco:nair",
            kind="framedata",
            fighter_slug="falco",
            move_name="Nair",
            text="Falco Nair startup=7 on-shield=-3 landing=8",
        ),
        Chunk(
            id="wiki:falco:attributes",
            kind="wiki",
            fighter_slug="falco",
            heading_path="Attributes",
            text="Falco is a fast-faller whose laser forces approaches and nair is a combo tool.",
        ),
        Chunk(
            id="wiki:terry:attributes",
            kind="wiki",
            fighter_slug="terry",
            heading_path="Attributes",
            text="Terry is a rushdown character whose jab and command grabs control space.",
        ),
    ]
    db = tmp_path / "index.sqlite"
    _index_chunks(db, chunks)
    hits = retrieve(
        "nair is unsafe punish it",
        main="terry",
        opponent="falco",
        k=8,
        db_path=db,
        kinds=["framedata", "wiki"],
        use_vectors=False,
    )
    kinds = {c.kind for c in hits}
    texts = " ".join(c.text for c in hits)
    assert "framedata" in kinds
    assert "wiki" in kinds
    assert "note" not in kinds
    assert secret not in texts
    slugs = {c.fighter_slug for c in hits if c.kind == "wiki"}
    assert "falco" in slugs
    assert "terry" in slugs
