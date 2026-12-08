"""Deterministic HTML → coach chunk tests (no UFD / GPU)."""

from __future__ import annotations

from server.coach.index import chunk_html, parse_store_id, slugify_move


def test_parse_store_id_namespaced():
    assert parse_store_id("terry--falco") == ("terry", "falco")
    assert parse_store_id("hero--ice-climbers") == ("hero", "ice-climbers")


def test_parse_store_id_inkling_default():
    assert parse_store_id("peach") == ("inkling", "peach")
    assert parse_store_id("falco") == ("inkling", "falco")


def test_slugify_move():
    assert slugify_move("Neutral Air") == "neutral-air"
    assert slugify_move("Up Tilt") == "up-tilt"
    assert slugify_move("Jab 1") == "jab-1"


def test_chunk_html_splits_br_lines_and_skips_heading():
    html = """
    <h2>Gameplan</h2>
    <p>tilts are absurdly good<br>don't be above DK his juggles are absurdly good<br>being above dk is a death sentence</p>
    """
    chunks = chunk_html(html, store_id="donkey-kong", main="inkling", opponent="donkey-kong")
    notes = [c for c in chunks if c.kind == "note"]
    texts = [c.text for c in notes]
    assert "Gameplan" not in texts
    assert any("don't be above DK" in t for t in texts)
    assert any("death sentence" in t for t in texts)
    assert all(c.heading_path == "Gameplan" for c in notes)


def test_chunk_html_paragraph_and_clip():
    html = """
    <h2>Flowchart</h2>
    <p>Remember that lasers are fake conditioning by Falco.</p>
    <div data-video-block="" data-src="/api/media/d921cc3bd9f4418aa03deabeb23d82f1" data-kind="file"></div>
    <p>dashback busterwolf. what a whiff punish.</p>
    """
    chunks = chunk_html(html, store_id="terry--falco", main="terry", opponent="falco", section="vod.x")
    kinds = {c.kind for c in chunks}
    assert "note" in kinds
    assert "clip" in kinds
    notes = [c for c in chunks if c.kind == "note"]
    assert any("lasers are fake" in c.text for c in notes)
    clips = [c for c in chunks if c.kind == "clip"]
    assert any(c.media_id == "d921cc3bd9f4418aa03deabeb23d82f1" for c in clips)


def test_chunk_html_framedata_mention_on_note():
    html = """
    <p>Jab oos on utilt</p>
    <div data-framedata-block="" data-payload="{&quot;fighterSlug&quot;:&quot;falco&quot;,&quot;moveName&quot;:&quot;Up Tilt&quot;,&quot;fields&quot;:[{&quot;key&quot;:&quot;advantage&quot;,&quot;value&quot;:&quot;-12&quot;}]}"></div>
    """
    chunks = chunk_html(html, store_id="terry--falco", main="terry", opponent="falco")
    notes = [c for c in chunks if c.kind == "note"]
    assert notes
    assert "Up Tilt" in notes[0].payload_json or "falco" in notes[0].payload_json
