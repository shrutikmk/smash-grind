"""Parse Ultimate Frame Data HTML into structured records."""

from __future__ import annotations

import json
import re
from dataclasses import dataclass, field
from typing import Any
from urllib.parse import urljoin

from bs4 import BeautifulSoup, NavigableString, Tag

from .paths import SOURCE_ORIGIN

BLANK = re.compile(r"^[\s.\-–—]*$")
WS = re.compile(r"\s+")

KNOWN_FIELDS = (
    "startup",
    "totalframes",
    "landinglag",
    "notes",
    "basedamage",
    "shieldlag",
    "shieldstun",
    "whichhitbox",
    "advantage",
    "activeframes",
    "endlag",
    "hopsautocancel",
    "hopsactionable",
)

FIELD_TO_COLUMN = {
    "startup": "startup",
    "totalframes": "total_frames",
    "landinglag": "landing_lag",
    "notes": "notes",
    "basedamage": "base_damage",
    "shieldlag": "shield_lag",
    "shieldstun": "shield_stun",
    "whichhitbox": "which_hitbox",
    "advantage": "advantage",
    "activeframes": "active_frames",
    "endlag": "end_lag",
    "hopsautocancel": "hops_autocancel",
    "hopsactionable": "hops_actionable",
}

# UFD roster jokes / search bait stripped from display names.
ROSTER_NOISE = re.compile(
    r"\b(stupid|waifu|poyo|gordo|krool|groar|fire ?meow|sans|minecraft|"
    r"belmont|robot|big jars|minmin)\b",
    re.I,
)

# UFD page slug -> Smash Grind fighter slug (hyphenated CSS order).
UFD_TO_FIGHTER = {
    "pt_squirtle": "pokemon-trainer",
    "pt_ivysaur": "pokemon-trainer",
    "pt_charizard": "pokemon-trainer",
    "pyra": "pyra-mythra",
    "mythra": "pyra-mythra",
    "minmin": "min-min",
    "daisy": "peach",
    "dark_samus": "samus",
    "dark_pit": "pit",
    "simon": "belmonts",
    "richter": "belmonts",
}

UFD_FORM = {
    "pt_squirtle": "squirtle",
    "pt_ivysaur": "ivysaur",
    "pt_charizard": "charizard",
    "pyra": "pyra",
    "mythra": "mythra",
    "daisy": "daisy",
    "dark_samus": "dark-samus",
    "dark_pit": "dark-pit",
    "simon": "simon",
    "richter": "richter",
}

SKIP_ROSTER_HREFS = {
    "/",
    "/smash",
    "/stats",
    "/sf6",
    "/sf6/",
    "#popup1",
    "#0",
}


@dataclass
class AssetRef:
    label: str
    rel_path: str
    variant: str = "standard"
    # True when the path was derived from a sibling rather than read off the page,
    # so the file may not exist upstream.
    synthesized: bool = False


@dataclass
class MoveRecord:
    category: str
    category_label: str
    sort_index: int
    name: str
    fields: dict[str, str | None] = field(default_factory=dict)
    extra: dict[str, Any] = field(default_factory=dict)
    assets: list[AssetRef] = field(default_factory=list)
    stat_lines: list[tuple[str, str]] = field(default_factory=list)


@dataclass
class CharacterPage:
    ufd_slug: str
    fighter_slug: str
    form: str | None
    name: str
    source_url: str
    moves: list[MoveRecord]
    stats: list[tuple[str, str]]


@dataclass
class RosterEntry:
    ufd_slug: str
    href: str
    name: str
    fighter_slug: str
    form: str | None


@dataclass
class StatTable:
    table_key: str
    title: str
    notes: str
    headers: list[str]
    rows: list[dict[str, str]]


def clean_text(value: str | None) -> str:
    text = WS.sub(" ", (value or "").replace("\xa0", " ")).strip()
    return text


def blank_to_none(value: str | None) -> str | None:
    text = clean_text(value)
    if not text or BLANK.match(text) or text == "--":
        return None
    return text


def fighter_slug_for(ufd_slug: str) -> str:
    if ufd_slug in UFD_TO_FIGHTER:
        return UFD_TO_FIGHTER[ufd_slug]
    return ufd_slug.replace("_", "-")


def form_for(ufd_slug: str) -> str | None:
    return UFD_FORM.get(ufd_slug)


def normalize_ufd_href(href: str) -> str | None:
    raw = (href or "").strip()
    if not raw or raw in SKIP_ROSTER_HREFS:
        return None
    if raw.startswith("#") or raw.startswith("mailto:") or raw.startswith("http"):
        return None
    if raw.startswith("/sf6"):
        return None
    if "." in raw.split("/")[-1] and raw.startswith("/"):
        # icons, manifest, etc.
        return None
    if not raw.startswith("/"):
        raw = "/" + raw.lstrip("/")
    slug = raw.strip("/").split("/")[0]
    if slug in {"smash", "stats", "sf6"}:
        return None
    return raw


def tidy_roster_name(text: str, ufd_slug: str) -> str:
    name = ROSTER_NOISE.sub("", clean_text(text))
    name = WS.sub(" ", name).strip(" -")
    if not name:
        name = ufd_slug.replace("_", " ").title()
    return name


def name_from_title(soup: BeautifulSoup, ufd_slug: str) -> str:
    title = clean_text(soup.title.string if soup.title else "")
    if title:
        title = re.sub(r"\s*[—\-]\s*Ultimate Frame Data.*$", "", title, flags=re.I).strip()
        if title and title.lower() != "ultimate frame data":
            return title
    h1 = soup.select_one("h1.charactername, h1")
    heading = clean_text(h1.get_text(" ", strip=True) if h1 else "")
    if heading:
        return heading.title() if heading.islower() else heading
    return ufd_slug.replace("_", " ").title()


def parse_roster(html: str) -> list[RosterEntry]:
    soup = BeautifulSoup(html, "html.parser")
    seen: set[str] = set()
    out: list[RosterEntry] = []
    for link in soup.select("a[href]"):
        href = normalize_ufd_href(link.get("href") or "")
        if not href:
            continue
        ufd_slug = href.strip("/").split("/")[0]
        if ufd_slug in seen:
            continue
        seen.add(ufd_slug)
        out.append(
            RosterEntry(
                ufd_slug=ufd_slug,
                href=href,
                name=tidy_roster_name(link.get_text(" ", strip=True), ufd_slug),
                fighter_slug=fighter_slug_for(ufd_slug),
                form=form_for(ufd_slug),
            )
        )
    return out


def _asset_variant(rel_path: str) -> str:
    if rel_path.startswith("hitboxes-id/"):
        return "id"
    if rel_path.startswith("hitboxes/"):
        return "standard"
    if rel_path.startswith("ledgegrabs/"):
        return "ledgegrab"
    if rel_path.startswith("ledgehangs/"):
        return "ledgehang"
    if rel_path.startswith("ledgerolls/"):
        return "ledgeroll"
    return "other"


def _id_variant_path(rel_path: str) -> str | None:
    if rel_path.startswith("hitboxes/") and not rel_path.startswith("hitboxes-id/"):
        return "hitboxes-id/" + rel_path[len("hitboxes/") :]
    return None


def parse_assets(hitbox: Tag | None) -> list[AssetRef]:
    if hitbox is None:
        return []
    assets: list[AssetRef] = []
    label = ""
    for child in hitbox.children:
        if isinstance(child, NavigableString):
            piece = clean_text(str(child))
            if piece:
                label = piece
            continue
        if not isinstance(child, Tag):
            continue
        href = child.get("data-featherlight") or ""
        img = child.find("img") if child.name != "img" else child
        if not href and img is not None:
            href = img.get("data-src") or img.get("src") or ""
        if not href:
            inner_text = clean_text(child.get_text(" ", strip=True))
            if inner_text:
                label = inner_text
            continue
        rel = href.split("?", 1)[0].lstrip("/")
        assets.append(AssetRef(label=label, rel_path=rel, variant=_asset_variant(rel)))
        id_path = _id_variant_path(rel)
        if id_path:
            assets.append(AssetRef(label=label, rel_path=id_path, variant="id", synthesized=True))
        label = ""
    return assets


def parse_stat_lines(container: Tag) -> list[tuple[str, str]]:
    lines: list[tuple[str, str]] = []
    for div in container.find_all("div"):
        classes = div.get("class") or []
        if "movename" in classes or "hitbox" in classes:
            continue
        if any(cls in KNOWN_FIELDS for cls in classes):
            continue
        text = clean_text(div.get_text(" ", strip=True))
        if not text:
            continue
        if " — " in text:
            key, value = text.split(" — ", 1)
        elif " - " in text:
            key, value = text.split(" - ", 1)
        else:
            key, value = text, ""
        lines.append((clean_text(key), clean_text(value)))
    return lines


def parse_move(container: Tag, category: str, category_label: str, sort_index: int) -> MoveRecord:
    name_el = container.select_one(".movename")
    name = clean_text(name_el.get_text(" ", strip=True) if name_el else "") or f"move-{sort_index}"
    fields: dict[str, str | None] = {}
    extra: dict[str, Any] = {}
    for cls in KNOWN_FIELDS:
        el = container.select_one(f".{cls}")
        fields[FIELD_TO_COLUMN[cls]] = blank_to_none(el.get_text(" ", strip=True) if el else None)

    for div in container.find_all("div"):
        classes = [c for c in (div.get("class") or []) if c not in {"movecontainer", "plain", "misc"}]
        if not classes:
            continue
        key = classes[0]
        if key in {"movename", "hitbox", *KNOWN_FIELDS} or key.startswith("oos"):
            continue
        text = blank_to_none(div.get_text(" ", strip=True))
        if text:
            extra[key] = text

    classes = container.get("class") or []
    is_misc_stats = "misc" in classes or (name.lower() == "stats" and category == "misc")
    stat_lines = parse_stat_lines(container) if is_misc_stats else []

    return MoveRecord(
        category=category,
        category_label=category_label,
        sort_index=sort_index,
        name=name,
        fields=fields,
        extra=extra,
        assets=parse_assets(container.select_one(".hitbox")),
        stat_lines=stat_lines,
    )


def parse_character_page(html: str, source_url: str) -> CharacterPage:
    soup = BeautifulSoup(html, "html.parser")
    path = source_url.replace(SOURCE_ORIGIN, "").split("?", 1)[0]
    ufd_slug = path.strip("/").split("/")[0]
    moves: list[MoveRecord] = []
    stats: list[tuple[str, str]] = []

    for heading in soup.select("h2.movecategory"):
        category = heading.get("id") or clean_text(heading.get_text()).lower().replace(" ", "")
        category_label = clean_text(heading.get_text(" ", strip=True))
        block = heading.find_next_sibling("div", class_="moves")
        if block is None:
            block = heading.find_next("div", class_="moves")
        if block is None:
            continue
        containers = [
            child
            for child in block.find_all("div", recursive=False)
            if "movecontainer" in (child.get("class") or [])
        ]
        if not containers:
            containers = block.find_all("div", class_="movecontainer")
        for index, container in enumerate(containers):
            rec = parse_move(container, category, category_label, index)
            moves.append(rec)
            if rec.stat_lines:
                stats.extend(rec.stat_lines)

    return CharacterPage(
        ufd_slug=ufd_slug,
        fighter_slug=fighter_slug_for(ufd_slug),
        form=form_for(ufd_slug),
        name=name_from_title(soup, ufd_slug),
        source_url=source_url,
        moves=moves,
        stats=stats,
    )


def parse_stats_page(html: str) -> list[StatTable]:
    soup = BeautifulSoup(html, "html.parser")
    tables: list[StatTable] = []
    for index, wrap in enumerate(soup.select(".statstablecontainer")):
        heading = wrap.find("h2")
        title = clean_text(heading.get_text(" ", strip=True) if heading else "") or f"table-{index}"
        notes_el = wrap.select_one("p")
        notes = clean_text(notes_el.get_text(" ", strip=True) if notes_el else "")
        table = wrap.find("table")
        if table is None:
            continue
        table_id = table.get("id") or wrap.get("id") or title.lower().replace(" ", "")
        headers: list[str] = []
        thead = table.find("thead")
        header_row = thead.find("tr") if thead else table.find("tr")
        if header_row:
            headers = [clean_text(th.get_text(" ", strip=True)) or f"col{i}" for i, th in enumerate(header_row.find_all(["th", "td"]))]
        body = table.find("tbody") or table
        rows: list[dict[str, str]] = []
        for tr in body.find_all("tr"):
            if tr.find("th") and not tr.find("td"):
                continue
            cells = [clean_text(td.get_text(" ", strip=True)) for td in tr.find_all("td")]
            if not cells:
                continue
            mapped: dict[str, str] = {}
            for i, cell in enumerate(cells):
                key = headers[i] if i < len(headers) else f"col{i}"
                mapped[key] = cell
            rows.append(mapped)
        tables.append(
            StatTable(
                table_key=str(table_id),
                title=title,
                notes=notes,
                headers=headers,
                rows=rows,
            )
        )
    return tables


def extra_json(move: MoveRecord) -> str | None:
    if not move.extra:
        return None
    return json.dumps(move.extra, ensure_ascii=False)


def absolute_asset_url(rel_path: str) -> str:
    return urljoin(SOURCE_ORIGIN + "/", rel_path)
