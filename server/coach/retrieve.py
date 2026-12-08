"""Hybrid retrieval: query parse + hard filters + FTS5 + optional vectors."""

from __future__ import annotations

import json
import re
import sqlite3
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from server.framedata.search import MOVE_ALIASES, expand_move_query

from .embed import cosine_blob, embed_one
from .index import DEFAULT_MAIN, MAINS
from .paths import INDEX_DB

# Extra smash shorthand not always in UFD aliases
EXTRA_ALIASES = {
    "cs": ("crack shoot", "back b"),
    "bk": ("burn knuckle", "side b"),
    "pd": ("power dunk",),
    "crt": ("crack shoot",),
    "bw": ("buster wolf",),
    "sda": ("spot dodge attack",),
}

# Spoken nicknames → roster slugs (query parse + FTS expansion).
FIGHTER_NICKNAMES = {
    "dk": "donkey-kong",
    "donkeykong": "donkey-kong",
    "ic": "ice-climbers",
    "ics": "ice-climbers",
    "iceclimbers": "ice-climbers",
    "gnw": "mr-game-and-watch",
    "zss": "zero-suit-samus",
    "pt": "pokemon-trainer",
    "ddd": "king-dedede",
    "krool": "king-k-rool",
    "banjo": "banjo-and-kazooie",
}

# Spoken positioning → wiki phrasing (SSBU pages say "overhead" / "juggle", not "above DK").
_QUERY_EXPAND = {
    "above": ("overhead", "juggle", "juggling", "utilt", "uair"),
    "overhead": ("above", "juggle"),
    "juggle": ("overhead", "above", "uair"),
}
_FTS_STOP = {
    "a", "an", "the", "is", "it", "to", "be", "of", "and", "or", "as", "for",
    "how", "do", "i", "my", "me", "we", "you", "your", "what", "why", "when",
    "where", "which", "should", "can", "does", "did", "are", "was", "were",
    "good", "idea", "bad", "vs", "versus", "this", "that", "with", "from",
    "in", "on", "at", "if", "not", "no", "yes", "any", "about", "into", "so",
    "too", "very", "just", "than", "then", "them", "they", "there", "here",
    "have", "has", "had", "will", "would", "could", "been", "being",
}


@dataclass
class RetrievedChunk:
    id: str
    kind: str
    text: str
    citation: str
    score: float
    store_id: str | None = None
    main: str | None = None
    opponent: str | None = None
    vod_id: str | None = None
    media_id: str | None = None
    fighter_slug: str | None = None
    move_name: str | None = None
    heading_path: str | None = None
    payload: dict[str, Any] | None = None

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "kind": self.kind,
            "text": self.text,
            "citation": self.citation,
            "score": round(self.score, 4),
            "store_id": self.store_id,
            "main": self.main,
            "opponent": self.opponent,
            "vod_id": self.vod_id,
            "media_id": self.media_id,
            "fighter_slug": self.fighter_slug,
            "move_name": self.move_name,
            "heading_path": self.heading_path,
            "payload": self.payload or {},
        }


def _fighter_tokens() -> set[str]:
    # Lightweight roster tokens from common slugs; extended at runtime from index if available.
    base = {
        "mario", "donkey-kong", "link", "samus", "dark-samus", "yoshi", "kirby", "fox",
        "pikachu", "luigi", "ness", "captain-falcon", "jigglypuff", "peach", "daisy",
        "bowser", "ice-climbers", "sheik", "zelda", "dr-mario", "pichu", "falco",
        "marth", "lucina", "young-link", "ganondorf", "mewtwo", "roy", "chrom",
        "mr-game-and-watch", "meta-knight", "pit", "dark-pit", "zero-suit-samus",
        "wario", "snake", "ike", "pokemon-trainer", "diddy-kong", "lucas", "sonic",
        "king-dedede", "olimar", "lucario", "rob", "toon-link", "wolf", "villager",
        "mega-man", "wii-fit-trainer", "rosalina-and-luma", "little-mac", "greninja",
        "mii-brawler", "mii-swordfighter", "mii-gunner", "palutena", "pac-man",
        "robin", "shulk", "bowser-jr", "duck-hunt", "ryu", "ken", "cloud", "corrin",
        "bayonetta", "inkling", "ridley", "simon", "richter", "king-k-rool",
        "isabelle", "incineroar", "piranha-plant", "joker", "hero", "banjo-and-kazooie",
        "terry", "byleth", "min-min", "steve", "sephiroth", "pyra-mythra", "mythra",
        "pyra", "kazuya", "sora",
    }
    # Also include display-ish tokens without hyphens
    extra = set()
    for s in list(base):
        extra.add(s.replace("-", " "))
        extra.add(s.replace("-", ""))
    return base | extra


_FIGHTERS = _fighter_tokens()


def _normalize_fighter(token: str) -> str | None:
    t = token.strip().lower().replace("_", "-")
    compact = t.replace(" ", "-")
    nick = (
        FIGHTER_NICKNAMES.get(t)
        or FIGHTER_NICKNAMES.get(compact)
        or FIGHTER_NICKNAMES.get(t.replace("-", ""))
    )
    if nick:
        return nick
    if compact in _FIGHTERS or t in _FIGHTERS:
        # Prefer hyphenated slug form
        if " " in t:
            return t.replace(" ", "-")
        return compact
    # Multiword ice climbers etc.
    return None


def parse_query(
    query: str,
    *,
    main: str | None = None,
    opponent: str | None = None,
) -> dict[str, Any]:
    q = (query or "").strip()
    lower = q.lower()
    parsed_main = main
    parsed_opp = opponent
    move: str | None = None

    # "as X" / "vs Y"
    m_as = re.search(r"\bas\s+([a-z0-9][a-z0-9\- ]{1,30})", lower)
    if m_as and not parsed_main:
        cand = _normalize_fighter(m_as.group(1).strip())
        if cand and cand in MAINS:
            parsed_main = cand
        elif cand:
            parsed_main = cand if cand in MAINS else parsed_main

    m_vs = re.search(r"\b(?:vs\.?|versus)\s+([a-z0-9][a-z0-9\- ]{1,40})", lower)
    if m_vs and not parsed_opp:
        cand = _normalize_fighter(m_vs.group(1).strip())
        if cand:
            parsed_opp = cand

    # Detect mains / opponents named in free text
    for m in MAINS:
        if re.search(rf"\b{re.escape(m)}\b", lower) and not parsed_main:
            # Heuristic: "as terry" already handled; if "terry" alone and page didn't set main
            pass

    # Move aliases: collect all known tokens (not just the first)
    tokens = re.findall(r"[a-z0-9\-]+", lower)
    moves: list[str] = []
    for tok in tokens:
        if tok in EXTRA_ALIASES or tok in MOVE_ALIASES:
            if tok not in moves:
                moves.append(tok)
            continue
        for alias, expansions in {**MOVE_ALIASES, **EXTRA_ALIASES}.items():
            if tok == alias or tok in expansions:
                if alias not in moves:
                    moves.append(alias)
                break

    # Multi-word moves like "up tilt"
    for alias in ("up tilt", "forward tilt", "down tilt", "neutral air", "forward air",
                  "back air", "up air", "down air", "up smash", "forward smash", "down smash",
                  "spot dodge", "burn knuckle", "crack shoot", "buster wolf", "power dunk"):
        if alias in lower and alias not in moves:
            moves.append(alias)

    move = moves[-1] if moves else None  # prefer last mentioned (often the punish target)

    # Fighter names as opponent when query mentions them and we have a main
    for tok in tokens:
        slug = _normalize_fighter(tok)
        if not slug:
            continue
        if slug in MAINS:
            if not parsed_main:
                parsed_main = slug
            continue
        if slug != parsed_main and not parsed_opp:
            if any(w in lower for w in ("punish", "vs", "versus", "against", "oos")):
                parsed_opp = slug
            elif not parsed_opp:
                parsed_opp = slug

    all_terms: list[str] = []
    for m in moves:
        all_terms.extend(expand_move_query(m) or [m])
    # unique
    seen: set[str] = set()
    move_terms = []
    for t in all_terms:
        if t not in seen:
            seen.add(t)
            move_terms.append(t)

    return {
        "query": q,
        "main": parsed_main,
        "opponent": parsed_opp,
        "move": move,
        "moves": moves,
        "move_terms": move_terms,
        "want_clip": any(w in lower for w in ("clip", "vod", "footage", "buster wolf", "dashback")),
    }


def citation_for(row: sqlite3.Row | dict) -> str:
    kind = row["kind"]
    if kind == "note":
        store = row["store_id"] or "?"
        heading = row["heading_path"] or ""
        vod = row["vod_id"]
        label = heading or (f"vod {vod[:8]}" if vod else "note")
        return f"[note {store} / {label}]"
    if kind == "framedata":
        adv = ""
        try:
            payload = json.loads(row["payload_json"] or "{}")
            if payload.get("advantage"):
                adv = f" on-shield {payload['advantage']}"
        except json.JSONDecodeError:
            pass
        return f"[ufd {row['fighter_slug']} {row['move_name']}{adv}]"
    if kind == "clip":
        return f"[clip {row['media_id']}]"
    if kind == "wiki":
        heading = row["heading_path"] or "overview"
        return f"[wiki {row['fighter_slug']} / {heading}]"
    return f"[{kind} {row['id']}]"


def _row_to_chunk(row: sqlite3.Row, score: float) -> RetrievedChunk:
    try:
        payload = json.loads(row["payload_json"] or "{}")
    except json.JSONDecodeError:
        payload = {}
    return RetrievedChunk(
        id=row["id"],
        kind=row["kind"],
        text=row["text"],
        citation=citation_for(row),
        score=score,
        store_id=row["store_id"],
        main=row["main"],
        opponent=row["opponent"],
        vod_id=row["vod_id"],
        media_id=row["media_id"],
        fighter_slug=row["fighter_slug"],
        move_name=row["move_name"],
        heading_path=row["heading_path"],
        payload=payload,
    )


def _content_tokens(raw: str) -> list[str]:
    tokens = re.findall(r"[a-zA-Z0-9][a-zA-Z0-9\-']{1,}", raw)
    out: list[str] = []
    seen: set[str] = set()
    for t in tokens:
        low = t.lower()
        if len(low) < 2 or low in _FTS_STOP:
            continue
        nick = _normalize_fighter(low)
        expanded = [low]
        if nick and nick != low:
            expanded.append(nick)
        expanded.extend(_QUERY_EXPAND.get(low, ()))
        for item in expanded:
            if item not in seen:
                seen.add(item)
                out.append(item)
    return out


def _fts_query(raw: str) -> str:
    """OR of content tokens. FTS5 AND (bare spaces) fails on full questions."""
    parts = []
    for t in _content_tokens(raw):
        safe = t.replace('"', "")
        if safe:
            parts.append(f'"{safe}"')
    return " OR ".join(parts[:32])


def retrieve(
    query: str,
    *,
    main: str | None = None,
    opponent: str | None = None,
    k: int = 10,
    db_path: Path | None = None,
    kinds: list[str] | None = None,
    use_fts: bool = True,
    use_vectors: bool = True,
) -> list[RetrievedChunk]:
    path = db_path or INDEX_DB
    if not path.is_file():
        return []

    parsed = parse_query(query, main=main, opponent=opponent)
    main = parsed["main"]
    opponent = parsed["opponent"]
    move = parsed["move"]
    moves = parsed.get("moves") or ([move] if move else [])
    move_terms = parsed["move_terms"] or []
    want_clip = bool(parsed.get("want_clip"))

    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    try:
        scores: dict[str, float] = {}
        rows_by_id: dict[str, sqlite3.Row] = {}

        def consider(row: sqlite3.Row, score: float) -> None:
            cid = row["id"]
            rows_by_id[cid] = row
            kind = row["kind"]
            if kind == "note":
                score += 0.5
            elif kind == "clip":
                score += 0.3
            elif kind == "wiki":
                score += 0.12
            scores[cid] = max(scores.get(cid, 0.0), score)

        filters: list[str] = []
        params: list[Any] = []
        if kinds:
            filters.append(f"kind IN ({','.join('?' * len(kinds))})")
            params.extend(kinds)

        # Soft preference: hard filter notes to matchup when both known
        if main and opponent:
            filters.append("((kind != 'note' AND kind != 'clip') OR (main = ? AND opponent = ?))")
            params.extend([main, opponent])
        elif main:
            filters.append("((kind != 'note' AND kind != 'clip') OR main = ?)")
            params.append(main)
        elif opponent:
            filters.append("((kind != 'note' AND kind != 'clip') OR opponent = ?)")
            params.append(opponent)

        wiki_fighters = [f for f in (main, opponent) if f]
        if wiki_fighters:
            filters.append(
                f"(kind != 'wiki' OR fighter_slug IN ({','.join('?' * len(wiki_fighters))}))"
            )
            params.extend(wiki_fighters)

        base_where = " AND ".join(filters) if filters else "1=1"
        base_params = params

        content_tokens = _content_tokens(query)
        if use_fts:
            fts_q = _fts_query(query)
            if fts_q:
                try:
                    fts_rows = conn.execute(
                        f"""
                        SELECT c.*, bm25(chunks_fts) AS rank
                        FROM chunks_fts
                        JOIN chunks c ON c.id = chunks_fts.id
                        WHERE chunks_fts MATCH ?
                          AND ({base_where})
                        ORDER BY rank
                        LIMIT 40
                        """,
                        [fts_q, *base_params],
                    ).fetchall()
                    for i, row in enumerate(fts_rows):
                        # bm25 is lower-is-better; invert
                        rank = float(row["rank"]) if row["rank"] is not None else i
                        score = 1.0 / (1.0 + max(0.0, rank)) + (0.02 * (40 - i))
                        consider(row, score)
                except sqlite3.OperationalError:
                    fts_q = ""
            if not fts_q:
                # Empty / bad FTS — LIKE on content tokens
                for tok in content_tokens[:6]:
                    like = f"%{tok}%"
                    for row in conn.execute(
                        f"SELECT * FROM chunks WHERE text LIKE ? AND ({base_where}) LIMIT 20",
                        [like, *base_params],
                    ):
                        consider(row, 0.3)

        # Notes often miss FTS when the question is conversational; keyword-scan the matchup.
        if content_tokens and (main or opponent):
            note_hits = sum(1 for cid in scores if rows_by_id[cid]["kind"] == "note")
            if note_hits < 2:
                for tok in content_tokens[:8]:
                    like = f"%{tok}%"
                    for row in conn.execute(
                        f"SELECT * FROM chunks WHERE kind='note' AND ({base_where}) "
                        "AND lower(text) LIKE lower(?) LIMIT 20",
                        [*base_params, like],
                    ):
                        consider(row, 0.5)

        if use_vectors:
            q_emb = embed_one(query)
            if q_emb:
                for row in conn.execute(
                    f"SELECT * FROM chunks WHERE embedding IS NOT NULL AND ({base_where}) LIMIT 2000",
                    base_params,
                ):
                    sim = cosine_blob(q_emb, row["embedding"])
                    if sim > 0.25:
                        consider(row, sim * 0.9)

        # Boost framedata moves matching parsed moves + opponent/main only (not whole roster)
        if move_terms:
            for fighter, boost in ((opponent, 1.5), (main, 1.1)):
                if not fighter:
                    continue
                for term in move_terms:
                    like = f"%{term}%"
                    for row in conn.execute(
                        "SELECT * FROM chunks WHERE kind='framedata' AND fighter_slug = ? "
                        "AND lower(move_name) LIKE ? LIMIT 8",
                        [fighter, like],
                    ):
                        consider(row, scores.get(row["id"], 0) + boost)

        if want_clip:
            for row in conn.execute(
                f"SELECT * FROM chunks WHERE kind='clip' AND ({base_where}) LIMIT 20",
                base_params,
            ):
                consider(row, scores.get(row["id"], 0) + 1.0)
            clip_q = _fts_query(query)
            if clip_q:
                try:
                    for row in conn.execute(
                        """
                        SELECT c.*, bm25(chunks_fts) AS rank
                        FROM chunks_fts
                        JOIN chunks c ON c.id = chunks_fts.id
                        WHERE c.kind = 'clip' AND chunks_fts MATCH ?
                        ORDER BY rank LIMIT 10
                        """,
                        [clip_q],
                    ):
                        consider(row, scores.get(row["id"], 0) + 1.5)
                except sqlite3.OperationalError:
                    pass

        def pin_move(fighter: str | None, terms: list[str], bonus: float = 5.0) -> None:
            if not fighter or not terms:
                return
            for term in terms:
                like = f"%{term}%"
                row = conn.execute(
                    "SELECT * FROM chunks WHERE kind='framedata' AND fighter_slug = ? "
                    "AND lower(move_name) LIKE ? "
                    "ORDER BY CASE WHEN lower(move_name) = ? THEN 0 ELSE 1 END LIMIT 1",
                    [fighter, like, term],
                ).fetchone()
                if row:
                    consider(row, scores.get(row["id"], 0) + bonus)
                    return

        # Pin opponent's last-mentioned move (often the punish target) and main's first (often the answer)
        if moves:
            from server.framedata.search import expand_move_query as _exp

            last_terms = list(_exp(moves[-1]) or [moves[-1]])
            first_terms = list(_exp(moves[0]) or [moves[0]])
            pin_move(opponent, last_terms, 6.0)
            if main and (
                any(w in query.lower() for w in ("punish", "oos", "gap", "into"))
                or moves[0] in ("jab", "ftilt", "fair", "nair")
            ):
                pin_move(main, first_terms, 5.5)
                if len(moves) > 1:
                    pin_move(main, list(_exp(moves[-1]) or [moves[-1]]), 5.0)
            # Punish questions: also pin a fast OOS option (jab) for the main
            if main and "punish" in query.lower():
                pin_move(main, ["jab 1", "jab"], 5.2)

        ordered = sorted(scores.items(), key=lambda x: x[1], reverse=True)
        results: list[RetrievedChunk] = []
        for cid, score in ordered:
            results.append(_row_to_chunk(rows_by_id[cid], score))

        def ensure_kind(kind: str, predicate, *, front: bool = True) -> None:
            if any(r.kind == kind and predicate(r) for r in results[:k]):
                return
            def place(chunk: RetrievedChunk) -> None:
                if front:
                    results.insert(0, chunk)
                else:
                    results.insert(min(len(results), max(0, k - 1)), chunk)

            for r in results[k:]:
                if r.kind == kind and predicate(r):
                    place(r)
                    return
            extra_sql = "1=1"
            extra_params: list[Any] = []
            if kind in ("note", "clip") and main and opponent:
                extra_sql = "main = ? AND opponent = ?"
                extra_params = [main, opponent]
            elif kind == "wiki":
                fighters = [f for f in (main, opponent) if f]
                if fighters:
                    extra_sql = f"fighter_slug IN ({','.join('?' * len(fighters))})"
                    extra_params = fighters
            for row in conn.execute(
                f"SELECT * FROM chunks WHERE kind = ? AND ({extra_sql}) LIMIT 80",
                [kind, *extra_params],
            ):
                chunk = _row_to_chunk(row, 0.15)
                if predicate(chunk):
                    place(chunk)
                    return

        allowed = set(kinds) if kinds else None

        def allow(kind: str) -> bool:
            return allowed is None or kind in allowed

        if want_clip and allow("clip"):
            ensure_kind("clip", lambda c: bool(c.media_id))
        if main and opponent and allow("note"):
            expect = opponent if main == DEFAULT_MAIN else f"{main}--{opponent}"
            ensure_kind(
                "note",
                lambda c: c.store_id == expect and len((c.text or "").strip()) >= 24,
            )
        if allow("wiki"):
            for fighter in (opponent, main):
                if not fighter:
                    continue
                ensure_kind(
                    "wiki",
                    lambda c, slug=fighter: c.fighter_slug == slug
                    and "attribute" in (c.heading_path or "").lower()
                    and len((c.text or "").strip()) >= 40,
                    front=False,
                )
                ensure_kind(
                    "wiki",
                    lambda c, slug=fighter: c.fighter_slug == slug
                    and len((c.text or "").strip()) >= 40,
                    front=False,
                )

        return results[:k]
    finally:
        conn.close()


def matches_golden_id(chunk_id: str, matcher: str) -> bool:
    """Stable golden matchers: note:terry--falco, ufd:falco:neutral-air, or exact id."""
    if chunk_id == matcher:
        return True
    if matcher.startswith("note:") and chunk_id.startswith(matcher):
        return True
    if matcher.startswith("ufd:"):
        # ufd:falco:neutral-air matches ufd:falco:neutral-air or with extra suffix
        return chunk_id == matcher or chunk_id.startswith(matcher + ":") or chunk_id.startswith(matcher)
    if matcher.startswith("clip:") and matcher in chunk_id:
        return True
    return False
