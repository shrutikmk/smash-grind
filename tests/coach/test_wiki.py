"""SmashWiki SSBU page HTML → coach chunks (no network)."""

from __future__ import annotations

import json
from pathlib import Path

from server.coach.index import _insert_chunks, init_schema
from server.coach.retrieve import retrieve
from server.coach.wiki import chunk_wiki_doc, html_to_blocks, roster_fighters, wiki_titles


def test_roster_includes_donkey_kong():
    slugs = {s for s, _ in roster_fighters()}
    assert "donkey-kong" in slugs
    assert "inkling" in slugs
    assert wiki_titles("donkey-kong", "Donkey Kong") == ["Donkey Kong (SSBU)"]
    assert wiki_titles("belmonts", "Belmonts") == ["Simon (SSBU)", "Richter (SSBU)"]
    assert wiki_titles("pyra-mythra", "Pyra/Mythra") == ["Pyra (SSBU)", "Mythra (SSBU)"]


def test_html_to_blocks_keeps_up_tilt_prose():
    html = """
    <div class="mw-parser-output">
      <h2>Moveset</h2>
      <table>
        <tr><th>Name</th><th>Damage</th><th>Description</th></tr>
        <tr><td>Up tilt</td><td>10%</td><td>An overhead arcing swipe. One of the strongest up tilts.</td></tr>
        <tr><td>Up aerial</td><td>13%</td><td>An upwards arcing headbutt. Good for juggling.</td></tr>
      </table>
    </div>
    """
    blocks = html_to_blocks(html, default_heading="Moveset")
    blob = " ".join(t for _, t in blocks).lower()
    assert "overhead arcing swipe" in blob
    assert "juggling" in blob
    assert "l-cancel" not in blob


def test_retrieve_wiki_up_air(tmp_path: Path):
    doc = {
        "slug": "donkey-kong",
        "url": "https://www.ssbwiki.com/Donkey_Kong_(SSBU)",
        "sections": [
            {
                "heading": "Moveset > Up aerial",
                "title": "Donkey Kong (SSBU)",
                "text": (
                    "Up aerial | Air Headbutt | 13% | An upwards arcing headbutt. "
                    "Those features make it a good move for juggling."
                ),
            },
            {
                "heading": "Attributes",
                "title": "Donkey Kong (SSBU)",
                "text": (
                    "Donkey Kong is a large super-heavyweight. His up tilt is an overhead swipe "
                    "that punishes people above him."
                ),
            },
        ],
    }
    path = tmp_path / "donkey-kong.json"
    path.write_text(json.dumps(doc), encoding="utf-8")
    chunks = chunk_wiki_doc(path)
    assert any("juggling" in c.text for c in chunks)

    import sqlite3

    db = tmp_path / "index.sqlite"
    conn = sqlite3.connect(str(db))
    try:
        init_schema(conn)
        _insert_chunks(conn, chunks)
        conn.commit()
    finally:
        conn.close()

    hits = retrieve(
        "Is it a good idea to be above DK?",
        main="inkling",
        opponent="donkey-kong",
        k=8,
        db_path=db,
        use_vectors=False,
    )
    blob = " ".join(c.text.lower() for c in hits)
    assert hits
    assert any(c.kind == "wiki" for c in hits)
    assert "jugg" in blob or "overhead" in blob
