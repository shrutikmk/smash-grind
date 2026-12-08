"""Notes organizer framedata cards: tokens → /framedata embeds."""

from __future__ import annotations

import html
import json

from server.coach.framecards import (
    FrameCard,
    apply_frame_cards,
    card_prompt_block,
    frame_card_html,
    to_frame_move_embed,
)
from server.coach.organize import build_organize_messages, extract_note_html, finalize_organize_html
from server.coach.retrieve import RetrievedChunk


def _card(**kwargs: object) -> FrameCard:
    embed = {
        "moveId": kwargs.get("move_id", 64),
        "fighterSlug": kwargs.get("fighter_slug", "falco"),
        "characterName": "Falco",
        "moveName": kwargs.get("move_name", "Neutral Air"),
        "categoryLabel": "Aerials",
        "form": None,
        "notes": None,
        "fields": [{"key": "startup", "label": "Startup", "value": "7"}],
        "gifs": [{"url": "/api/framedata/assets/falco/nair.gif", "label": "hitbox"}],
    }
    return FrameCard(
        token=str(kwargs.get("token", "FRAME:falco:nair")),
        fighter_slug=str(kwargs.get("fighter_slug", "falco")),
        move_id=int(kwargs.get("move_id", 64)),
        move_name=str(kwargs.get("move_name", "Neutral Air")),
        aliases=tuple(kwargs.get("aliases", ("nair", "neutral air"))),
        html=frame_card_html(embed),
        summary="Falco · Neutral Air · startup 7",
    )


def test_embed_matches_editor_shape():
    move = {
        "id": 12,
        "fighter_slug": "falco",
        "character_name": "Falco",
        "name": "Neutral Air",
        "category_label": "Aerials",
        "form": None,
        "notes": "auto-cancels",
        "startup": "7",
        "advantage": "-3",
        "landing_lag": "8",
        "assets": [
            {
                "kind": "gif",
                "variant": "standard",
                "url": "/api/framedata/assets/falco/nair.gif",
                "label": "hitbox",
            }
        ],
    }
    embed = to_frame_move_embed(move)
    assert embed["moveId"] == 12
    assert embed["fighterSlug"] == "falco"
    assert embed["moveName"] == "Neutral Air"
    assert embed["fields"][0] == {"key": "startup", "label": "Startup", "value": "7"}
    assert embed["gifs"] == [{"url": "/api/framedata/assets/falco/nair.gif", "label": "hitbox"}]
    markup = frame_card_html(embed)
    assert 'data-framedata-block=""' in markup
    assert 'class="note-frames"' in markup
    payload = html.unescape(markup.split('data-payload="', 1)[1].split('"', 1)[0])
    parsed = json.loads(payload)
    assert parsed["moveName"] == "Neutral Air"
    assert parsed["gifs"][0]["url"].startswith("/api/framedata/assets/")


def test_apply_replaces_token_with_card():
    card = _card()
    out = apply_frame_cards("<h2>Vs Falco</h2><p><<<FRAME:falco:nair>>></p>", [card])
    assert "<<<FRAME" not in out
    assert "data-framedata-block" in out
    assert "&quot;moveName&quot;: &quot;Neutral Air&quot;" in out
    assert "/api/framedata/assets/falco/nair.gif" in out


def test_apply_replaces_escaped_plain_text_token():
    card = _card()
    raw = extract_note_html("<<<FRAME:falco:nair>>>")
    out = apply_frame_cards(raw, [card])
    assert "data-framedata-block" in out
    assert "&lt;&lt;&lt;FRAME" not in out


def test_apply_inserts_card_when_move_is_mentioned():
    card = _card()
    out = apply_frame_cards("<p>Falling nair is up-smashable.</p>", [card])
    assert "data-framedata-block" in out
    assert out.index("Falling nair") < out.index("data-framedata-block")


def test_apply_embeds_card_in_mentioning_section_not_after_all_text():
    card = _card(
        move_id=12,
        fighter_slug="mario",
        move_name="Up Air",
        aliases=("up air", "uair", "upair", "up-air"),
        token="FRAME:mario:up-air",
    )
    html = (
        "<h2>Ledge Trap</h2>"
        "<ul><li>Watch for Mario dropping down and jumping up-air reversal.</li></ul>"
        "<h2>Stage Selection</h2>"
        "<ul><li>Ban Battlefield, PS2, and Bastion.</li></ul>"
        "<p><<<FRAME:mario:up-air>>></p>"
    )
    out = apply_frame_cards(html, [card])
    assert out.count("data-framedata-block") == 1
    assert "<<<FRAME" not in out
    assert out.index("Ledge Trap") < out.index("data-framedata-block") < out.index("Stage Selection")


def test_apply_relocates_dumped_card_with_different_markup():
    card = _card(
        move_id=12,
        fighter_slug="mario",
        move_name="Up Air",
        aliases=("up air", "uair", "upair", "up-air"),
        token="FRAME:mario:up-air",
    )
    dumped = card.html.replace('data-width="100"', 'data-width="90"')
    html = (
        "<h2>Ledge Trap</h2>"
        "<ul><li>Watch for Mario dropping down and jumping up-air reversal.</li></ul>"
        "<h2>Stage Selection</h2>"
        "<ul><li>Ban Battlefield, PS2, and Bastion.</li></ul>"
        f"{dumped}"
    )
    out = apply_frame_cards(html, [card])
    assert out.count("data-framedata-block") == 1
    assert out.index("Ledge Trap") < out.index("data-framedata-block") < out.index("Stage Selection")


def test_apply_places_card_before_strong_stage_selection_heading():
    card = _card(
        move_id=12,
        fighter_slug="mario",
        move_name="Up Air",
        aliases=("up air", "uair", "upair", "up-air"),
        token="FRAME:mario:up-air",
    )
    html = (
        "<ul>"
        "<li><strong>Ledge Trap:</strong> Watch for Mario dropping down and jumping up-air "
        "reversal if you get too close to the ledge.</li>"
        "</ul>"
        "<p><strong>Stage Selection</strong></p>"
        "<ul><li>Ban Battlefield, PS2, and Bastion.</li></ul>"
        "<p><<<FRAME:mario:up-air>>></p>"
    )
    out = apply_frame_cards(html, [card])
    assert out.count("data-framedata-block") == 1
    assert out.index("Ledge Trap") < out.index("data-framedata-block") < out.index("Stage Selection")


def test_apply_splits_list_so_card_stays_with_mention():
    card = _card(
        move_id=12,
        fighter_slug="mario",
        move_name="Up Air",
        aliases=("up air", "uair", "upair", "up-air"),
        token="FRAME:mario:up-air",
    )
    html = (
        "<ul>"
        "<li>Watch for Mario dropping down and jumping up-air reversal if you get too close to the ledge.</li>"
        "<li>Ban Battlefield, PS2, and Bastion.</li>"
        "</ul>"
        "<p><<<FRAME:mario:up-air>>></p>"
    )
    out = apply_frame_cards(html, [card])
    assert out.count("data-framedata-block") == 1
    assert "<<<FRAME" not in out
    assert out.index("up-air reversal") < out.index("data-framedata-block") < out.index("Ban Battlefield")
    assert "</ul>" in out[out.index("up-air") : out.index("data-framedata-block") + 10] or "<ul>" in out


def test_apply_relocates_end_dumped_cards_into_each_section():
    nair = _card()
    usmash = _card(
        move_id=71,
        move_name="Up Smash",
        aliases=("up smash", "usmash"),
        token="FRAME:falco:usmash",
    )
    html = (
        "<h2>Neutral</h2><p>Falling nair is minus on shield.</p>"
        "<h2>Kill confirms</h2><p>Up smash kills off the top.</p>"
        f"{nair.html}{usmash.html}"
    )
    out = apply_frame_cards(html, [nair, usmash])
    assert out.count("data-framedata-block") == 2
    assert out.index(nair.html) < out.index("Kill confirms") < out.index(usmash.html)


def test_resolve_falco_is_not_captain_falcon():
    from server.coach.framecards import resolve_frame_cards

    cards = resolve_frame_cards(
        "falling nair is minus, punish with usmash",
        main="inkling",
        opponent="falco",
    )
    slugs = {c.fighter_slug for c in cards}
    assert "falco" in slugs
    assert "captain-falcon" not in slugs
    assert any(c.token == "FRAME:falco:nair" for c in cards)


def test_apply_skips_insert_when_card_already_present():
    card = _card()
    existing = f"<p>nair is minus</p>{card.html}"
    out = apply_frame_cards(existing, [card])
    assert out.count("data-framedata-block") == 1


def test_apply_keeps_selection_card_if_model_dropped_it():
    card = _card()
    selection = f"<p>old nair clip</p>{card.html}"
    out = apply_frame_cards("<h2>Pressure</h2><p>stay grounded</p>", [], selection_html=selection)
    assert "data-framedata-block" in out


def test_finalize_empty_model_still_inserts_cards():
    card = _card()
    html = finalize_organize_html(
        "",
        selection_html="<p>Falling nair is up smashable.</p>",
        selection_text="Falling nair is up smashable.",
        cards=[card],
    )
    assert "Falling nair" in html
    assert "data-framedata-block" in html
    assert "Neutral Air" in html


def test_prompt_lists_tokens():
    block = card_prompt_block([_card()])
    assert "<<<FRAME:falco:nair>>>" in block
    assert "Do not invent a data-framedata-block" in block
    assert "never dump cards at the bottom" in block


def test_build_organize_messages_includes_card_tokens():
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
        cards=[_card()],
    )
    user = messages[1]["content"]
    assert "<<<FRAME:falco:nair>>>" in user
    assert "startup=7" in user
