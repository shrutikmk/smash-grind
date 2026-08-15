"""Move-name aliases so `fox nair` / `fox usmash` resolve to UFD labels."""

from __future__ import annotations

import re

MOVE_ALIASES: dict[str, tuple[str, ...]] = {
    "jab": ("jab", "jab 1", "jab 2", "jab 3", "rapid jab"),
    "nair": ("neutral air",),
    "fair": ("forward air",),
    "bair": ("back air", "backward air"),
    "uair": ("up air",),
    "dair": ("down air",),
    "ftilt": ("forward tilt",),
    "utilt": ("up tilt",),
    "dtilt": ("down tilt",),
    "fsmash": ("forward smash",),
    "usmash": ("up smash",),
    "dsmash": ("down smash",),
    "dash attack": ("dash attack",),
    "da": ("dash attack",),
    "nb": ("neutral b", "neutral special"),
    "n-b": ("neutral b", "neutral special"),
    "sideb": ("side b", "side special"),
    "side-b": ("side b", "side special"),
    "upb": ("up b", "up special"),
    "up-b": ("up b", "up special"),
    "downb": ("down b", "down special"),
    "down-b": ("down b", "down special"),
    "grab": ("grab", "dash grab", "pivot grab"),
    "fthrow": ("forward throw",),
    "bthrow": ("backward throw", "back throw"),
    "uthrow": ("up throw",),
    "dthrow": ("down throw",),
    "pummel": ("pummel",),
    "spotdodge": ("spot dodge",),
    "spot dodge": ("spot dodge",),
    "roll": ("forward roll", "backward roll"),
    "airdodge": ("neutral air dodge", "air dodge"),
    "air dodge": ("neutral air dodge", "air dodge"),
}

TOKEN_SPLIT = re.compile(r"[\s/_]+")


def expand_move_query(raw: str) -> list[str]:
    q = (raw or "").strip().lower()
    if not q:
        return []
    terms = [q]
    compact = q.replace(" ", "")
    if compact in MOVE_ALIASES:
        terms.extend(MOVE_ALIASES[compact])
    if q in MOVE_ALIASES:
        terms.extend(MOVE_ALIASES[q])
    return list(dict.fromkeys(terms))


def split_character_and_move(query: str) -> tuple[str | None, str]:
    """Best-effort `fox nair` / `captain falcon usmash` split.

    Character matching is applied by the caller against known names/slugs.
    """
    return None, query.strip()
