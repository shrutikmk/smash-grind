"""Notes organizer: HTML extraction and prompt assembly."""

from __future__ import annotations

from server.coach.organize import build_organize_messages, extract_note_html
from server.coach.retrieve import RetrievedChunk


def test_extract_strips_fences_and_preamble():
    raw = (
        "Here is a cleaned draft:\n"
        "```html\n"
        "<h2>Vs Falco</h2><ul><li>Laser is real chip</li></ul>\n"
        "```\n"
    )
    html = extract_note_html(raw)
    assert html.startswith("<h2>")
    assert "Laser is real chip" in html
    assert "```" not in html
    assert "Here is" not in html


def test_extract_strips_think_and_plain_text():
    raw = "<think>planning</think>\n# Pressure\n- nair is minus\n- jab into ftilt"
    html = extract_note_html(raw)
    assert "<think>" not in html
    assert "<h2>Pressure</h2>" in html
    assert "<li>nair is minus</li>" in html
    assert "<li>jab into ftilt</li>" in html


def test_extract_strips_script_tags():
    html = extract_note_html("<p>ok</p><script>alert(1)</script>")
    assert "<script>" not in html
    assert "<p>ok</p>" in html


def test_extract_think_only_is_empty():
    assert extract_note_html("<think>planning framedata</think>") == ""
    assert extract_note_html("   ") == ""
    assert extract_note_html("<p></p>") == ""
    assert extract_note_html("<p><br></p>") == ""


def test_build_organize_messages_includes_matchup_and_ufd():
    chunks = [
        RetrievedChunk(
            id="ufd:falco:nair",
            kind="framedata",
            text="Falco Nair startup=7 on-shield=-3",
            citation="UFD Falco Nair",
            score=1.0,
            fighter_slug="falco",
            move_name="Nair",
        )
    ]
    messages = build_organize_messages(
        selection_html="<p>nair is unsafe? punish it</p>",
        selection_text="nair is unsafe? punish it",
        chunks=chunks,
        main="terry",
        opponent="falco",
    )
    assert messages[0]["role"] == "system"
    user = messages[1]["content"]
    assert "Playing as terry vs falco" in user
    assert "nair is unsafe" in user
    assert "startup=7" in user
    assert "<<<UFD>>>" in user
    assert "<<<FRAME:" not in user
