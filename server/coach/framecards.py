"""Build /framedata note cards from UFD for the notes organizer."""

from __future__ import annotations

import html
import json
import re
from dataclasses import dataclass
from typing import Any

from server.coach.index import slugify_move
from server.coach.retrieve import parse_query
from server.framedata.db import connect as ufd_connect
from server.framedata.db import init_schema as ufd_init
from server.framedata.query import page_slugs_for, search_moves
from server.framedata.search import MOVE_ALIASES, expand_move_query

MAX_CARDS = 6

FRAME_MOVE_FIELDS = (
    ("startup", "Startup"),
    ("active_frames", "Active"),
    ("total_frames", "Total"),
    ("end_lag", "End lag"),
    ("landing_lag", "Landing"),
    ("advantage", "On shield"),
    ("base_damage", "Damage"),
    ("shield_lag", "Shield lag"),
    ("shield_stun", "Shield stun"),
    ("which_hitbox", "Hitbox"),
    ("hops_autocancel", "AC hops"),
    ("hops_actionable", "Act hops"),
)

_FRAME_TOKEN_RE = re.compile(
    r"(?:<p>\s*)?<<<FRAME:([a-z0-9-]+):([a-z0-9-]+)>>>(?:\s*</p>)?",
    re.I,
)
_ESCAPED_TOKEN_RE = re.compile(
    r"&lt;&lt;&lt;FRAME:([a-z0-9-]+):([a-z0-9-]+)&gt;&gt;&gt;",
    re.I,
)
_EXISTING_BLOCK_RE = re.compile(
    r"<div\b[^>]*\bdata-framedata-block\b[^>]*>\s*</div>",
    re.I,
)
_BLOCK_RE = re.compile(r"<(p|li|h2|h3)\b[^>]*>[\s\S]*?</\1>", re.I)


@dataclass(frozen=True)
class FrameCard:
    token: str
    fighter_slug: str
    move_id: int
    move_name: str
    aliases: tuple[str, ...]
    html: str
    summary: str


def to_frame_move_embed(move: dict[str, Any]) -> dict[str, Any]:
    fields = []
    for key, label in FRAME_MOVE_FIELDS:
        value = move.get(key)
        if isinstance(value, str) and value.strip():
            fields.append({"key": key, "label": label, "value": value})
    assets = move.get("assets") or []
    gifs = [
        a
        for a in assets
        if a.get("kind") in ("gif", "png") and a.get("variant") != "id"
    ]
    if not gifs:
        gifs = [a for a in assets if a.get("variant") != "id"]
    return {
        "moveId": int(move.get("id") or 0),
        "fighterSlug": str(move.get("fighter_slug") or ""),
        "characterName": str(move.get("character_name") or ""),
        "moveName": str(move.get("name") or ""),
        "categoryLabel": str(move.get("category_label") or move.get("category") or ""),
        "form": move.get("form"),
        "notes": move.get("notes"),
        "fields": fields,
        "gifs": [{"url": a.get("url") or "", "label": a.get("label")} for a in gifs if a.get("url")],
    }


def frame_card_html(embed: dict[str, Any]) -> str:
    payload = html.escape(json.dumps(embed, ensure_ascii=False), quote=True)
    return (
        f'<div data-framedata-block="" data-payload="{payload}" '
        f'data-width="100" class="note-frames"></div>'
    )


def _compact_alias(name: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", (name or "").lower())


def _aliases_for(token: str, move_name: str) -> tuple[str, ...]:
    names = [token, move_name, slugify_move(token), slugify_move(move_name)]
    names.extend(expand_move_query(token))
    names.extend(expand_move_query(move_name))
    compact = _compact_alias(token) or _compact_alias(move_name)
    spaced = re.sub(r"[-_]+", " ", (token or move_name or "").lower()).strip()
    names.extend(expand_move_query(compact))
    names.extend(expand_move_query(spaced))
    for key, vals in MOVE_ALIASES.items():
        key_c = _compact_alias(key)
        val_c = {_compact_alias(v) for v in vals}
        if compact and (compact == key_c or compact in val_c):
            names.append(key)
            names.extend(vals)
    out: list[str] = []
    seen: set[str] = set()
    for name in names:
        low = (name or "").strip().lower()
        if len(low) < 3 or low in seen:
            continue
        seen.add(low)
        out.append(low)
        for extra in (low.replace(" ", "-"), low.replace("-", " "), _compact_alias(low)):
            extra = extra.strip()
            if len(extra) >= 3 and extra not in seen:
                seen.add(extra)
                out.append(extra)
    return tuple(out)


def _summary(move: dict[str, Any]) -> str:
    bits = [str(move.get("character_name") or ""), str(move.get("name") or "")]
    if move.get("startup"):
        bits.append(f"startup {move['startup']}")
    if move.get("advantage"):
        bits.append(f"on-shield {move['advantage']}")
    if move.get("landing_lag"):
        bits.append(f"landing {move['landing_lag']}")
    return " · ".join(b for b in bits if b)


def _character_ids_for(conn: Any, fighter: str) -> list[int]:
    """Exact slug/name match — never LIKE, so 'falco' does not hit Captain Falcon."""
    token = fighter.strip().lower()
    compact = token.replace(" ", "-").replace("_", "-")
    slugs = page_slugs_for(compact)
    marks = ",".join("?" * len(slugs))
    rows = conn.execute(
        f"""
        SELECT id FROM characters
        WHERE lower(ufd_slug) IN ({marks})
           OR lower(fighter_slug) IN ({marks})
           OR lower(form) = ?
           OR lower(name) = ?
           OR lower(replace(name, ' ', '-')) = ?
        """,
        (
            *(item.replace("-", "_") for item in slugs),
            *slugs,
            token,
            token,
            compact,
        ),
    ).fetchall()
    return [int(r["id"]) for r in rows]


def resolve_frame_cards(
    selection_text: str,
    *,
    main: str | None,
    opponent: str | None,
) -> list[FrameCard]:
    parsed = parse_query(selection_text, main=main, opponent=opponent)
    moves = list(parsed.get("moves") or [])
    if parsed.get("move") and parsed["move"] not in moves:
        moves.insert(0, parsed["move"])
    if not moves:
        return []

    fighters = [f for f in (opponent, main) if f]
    if not fighters:
        return []

    conn = ufd_connect()
    cards: list[FrameCard] = []
    seen: set[tuple[str, int]] = set()
    try:
        ufd_init(conn)
        for fighter in fighters:
            ids = _character_ids_for(conn, fighter)
            if not ids:
                continue
            for move in moves:
                rows = search_moves(conn, ids, move)
                if not rows:
                    continue
                row = rows[0]
                key = (str(row.get("fighter_slug") or fighter), int(row["id"]))
                if key in seen:
                    continue
                seen.add(key)
                embed = to_frame_move_embed(row)
                slug = str(row.get("fighter_slug") or fighter)
                token_move = slugify_move(move)
                token = f"FRAME:{slug}:{token_move}"
                cards.append(
                    FrameCard(
                        token=token,
                        fighter_slug=slug,
                        move_id=int(row["id"]),
                        move_name=str(row.get("name") or move),
                        aliases=_aliases_for(move, str(row.get("name") or "")),
                        html=frame_card_html(embed),
                        summary=_summary(row),
                    )
                )
                if len(cards) >= MAX_CARDS:
                    return cards
    finally:
        conn.close()
    return cards


def _lookup_card(cards: list[FrameCard], fighter: str, move: str) -> FrameCard | None:
    fighter = fighter.lower()
    move = move.lower()
    for card in cards:
        if card.fighter_slug.lower() != fighter:
            continue
        if slugify_move(card.token.split(":")[-1]) == move:
            return card
        if move in card.aliases or slugify_move(card.move_name) == move:
            return card
    for card in cards:
        if move in card.aliases or slugify_move(card.move_name) == move:
            return card
    return None


def _card_already_present(html_out: str, card: FrameCard) -> bool:
    return _move_id_present(html_out, card.move_id)


def _move_id_from_block(block: str) -> int:
    match = re.search(r'"moveId":\s*(\d+)|&quot;moveId&quot;:\s*(\d+)', block)
    if not match:
        return 0
    return int(match.group(1) or match.group(2) or 0)


def _move_id_present(html_out: str, move_id: int) -> bool:
    if move_id <= 0:
        return False
    needle = f'"moveId": {move_id}'
    escaped = f"&quot;moveId&quot;: {move_id}"
    return needle in html_out or escaped in html_out


def _strip_cards(html_out: str, cards: list[FrameCard]) -> str:
    """Remove framedata divs for these moves even if attribute order differs."""
    wanted = {card.move_id for card in cards if card.move_id > 0}
    exact = {card.html for card in cards if card.html}

    def repl(match: re.Match[str]) -> str:
        block = match.group(0)
        move_id = _move_id_from_block(block)
        if move_id in wanted or block in exact:
            return ""
        return block

    out = _EXISTING_BLOCK_RE.sub(repl, html_out)
    for card in cards:
        if card.html:
            out = out.replace(card.html, "")
    return out


def _block_mentions(html_block: str, card: FrameCard) -> bool:
    plain = html.unescape(re.sub(r"<[^>]+>", " ", html_block))
    words = re.findall(r"[a-z0-9]+", plain.lower())
    if not words:
        return False
    hay = set(words)
    for n in (2, 3):
        hay.update("".join(words[i : i + n]) for i in range(len(words) - n + 1))
    for alias in card.aliases:
        parts = re.findall(r"[a-z0-9]+", alias.lower())
        if not parts:
            continue
        compact = "".join(parts)
        if len(compact) >= 3 and compact in hay:
            return True
    return False


_BLOCK_RANK = {"li": 0, "p": 1, "h3": 2, "h2": 3}


def _mention_insert_at(html_out: str, card: FrameCard) -> int | None:
    """End of the tightest block that names this move — prefer the <li> over an inner <p>."""
    best: re.Match[str] | None = None
    best_rank = 99
    best_span = 10**9
    for block in _BLOCK_RE.finditer(html_out):
        if not _block_mentions(block.group(0), card):
            continue
        tag = block.group(1).lower()
        rank = _BLOCK_RANK.get(tag, 4)
        span = block.end() - block.start()
        if rank < best_rank or (rank == best_rank and span < best_span):
            best = block
            best_rank = rank
            best_span = span
    return best.end() if best else None


def _innermost_list(html_out: str, pos: int) -> tuple[int, int, str] | None:
    stack: list[tuple[str, int]] = []
    inner: tuple[int, int, str] | None = None
    for match in re.finditer(r"</?(ul|ol)\b[^>]*>", html_out, re.I):
        name = match.group(1).lower()
        if match.group(0).lstrip().startswith("</"):
            if not stack:
                continue
            open_name, start = stack.pop()
            end = match.end()
            if start < pos <= end and (inner is None or (start >= inner[0] and end <= inner[1])):
                inner = (start, end, open_name)
            continue
        stack.append((name, match.start()))
    return inner


def _insert_payload(html_out: str, after: int, payload: str) -> str:
    """Insert a block card after `after`, splitting a list so the card is never trapped inside <ul>."""
    bounds = _innermost_list(html_out, after)
    if not bounds:
        return html_out[:after] + payload + html_out[after:]
    _start, end, name = bounds
    rest = html_out[after:end]
    if re.fullmatch(rf"\s*</{name}\s*>", rest, re.I):
        return html_out[:end] + payload + html_out[end:]
    return html_out[:after] + f"</{name}>" + payload + f"<{name}>" + html_out[after:]


def existing_frame_blocks(html_in: str) -> list[str]:
    return _EXISTING_BLOCK_RE.findall(html_in or "")


def _place_cards_inline(
    html_out: str,
    cards: list[FrameCard],
    *,
    keep_unmentioned: bool = False,
) -> str:
    """Put each card right after the bullet/paragraph that names that move."""
    had_html = {
        card.move_id
        for card in cards
        if card.html and (card.html in html_out or _move_id_present(html_out, card.move_id))
    }
    out = _strip_cards(html_out, cards)
    placements: list[tuple[int, int, FrameCard]] = []
    placed_ids: set[int] = set()
    leftovers: list[FrameCard] = []
    for index, card in enumerate(cards):
        if card.move_id in placed_ids or _card_already_present(out, card):
            continue
        after = _mention_insert_at(out, card)
        if after is None:
            if keep_unmentioned or card.move_id in had_html:
                leftovers.append(card)
            continue
        placements.append((after, index, card))
        placed_ids.add(card.move_id)
        if len(placements) >= MAX_CARDS:
            break
    placements.sort(key=lambda item: (item[0], item[1]))
    for after, _index, card in reversed(placements):
        out = _insert_payload(out, after, card.html)
    if leftovers:
        out += "".join(card.html for card in leftovers)
    return out


def _preserve_existing_cards(html_out: str, selection_html: str) -> str:
    extras: list[FrameCard] = []
    for i, block in enumerate(existing_frame_blocks(selection_html)):
        if block in html_out:
            continue
        move_id = 0
        move_name = ""
        m = re.search(r'"moveId":\s*(\d+)|&quot;moveId&quot;:\s*(\d+)', block)
        if m:
            move_id = int(m.group(1) or m.group(2) or 0)
        name_m = re.search(
            r'"moveName":\s*"([^"]+)"|&quot;moveName&quot;:\s*&quot;([^&]+)&quot;',
            block,
        )
        if name_m:
            move_name = html.unescape(name_m.group(1) or name_m.group(2) or "")
        if _move_id_present(html_out, move_id):
            continue
        extras.append(
            FrameCard(
                token=f"kept:{i}",
                fighter_slug="",
                move_id=move_id or -(i + 1),
                move_name=move_name or "move",
                aliases=_aliases_for(move_name, move_name) if move_name else (),
                html=block,
                summary=move_name,
            )
        )
    if extras:
        return _place_cards_inline(html_out, extras, keep_unmentioned=True)
    return html_out


def apply_frame_cards(
    html_out: str,
    cards: list[FrameCard],
    *,
    selection_html: str = "",
) -> str:
    out = _ESCAPED_TOKEN_RE.sub(r"<<<FRAME:\1:\2>>>", html_out or "")

    def repl(match: re.Match[str]) -> str:
        fighter, move = match.group(1), match.group(2)
        card = _lookup_card(cards, fighter, move)
        return card.html if card else ""

    out = _FRAME_TOKEN_RE.sub(repl, out)
    if cards:
        out = _place_cards_inline(out, cards)
    if selection_html:
        out = _preserve_existing_cards(out, selection_html)
    return out


def card_prompt_block(cards: list[FrameCard]) -> str:
    if not cards:
        return ""
    lines = [
        "Available framedata cards — when a mentioned move needs punish / safety / startup / landing-lag context, "
        "insert the token immediately after the bullet or paragraph about that move, still inside that section — never dump cards at the bottom of the draft. "
        "Do not invent a data-framedata-block yourself. "
        "Keep any existing framedata <div data-framedata-block> from the selection in the section it belongs to. "
        "Prefer a card over restating every number in prose."
    ]
    for card in cards:
        lines.append(f"- <<<{card.token}>>> — {card.summary}")
    return "\n".join(lines)
