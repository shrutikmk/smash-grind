"""SmashWiki SSBU character pages → local JSON → coach chunks.

Source: https://www.ssbwiki.com/{Name}_(SSBU)  (CC BY-SA)
"""

from __future__ import annotations

import json
import re
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup, NavigableString, Tag

from .paths import PROJECT_ROOT, WIKI_DIR, ensure_coach_dirs

API = "https://www.ssbwiki.com/api.php"
UA = "SmashGrind/0.1 (local notes hub; +https://www.ssbwiki.com/Donkey_Kong_(SSBU))"
FIGHTERS_TS = PROJECT_ROOT / "web" / "src" / "data" / "fighters.ts"

KEEP_H2 = {"attributes", "moveset", "in competitive play"}
SKIP_HEADINGS = {
    "announcer call",
    "on-screen appearance",
    "taunts",
    "idle poses",
    "crowd cheer",
    "victory poses",
    "stats",
    "most historically significant players",
    "character unlock tree",
    "appearances in other classic mode routes",
    "fighter battle",
    "as the main opponent",
    "as a minion",
    "fighter showcase video",
    "contents",
}

# Pages whose SmashWiki title is not "{roster name} (SSBU)".
TITLE_OVERRIDES: dict[str, str | tuple[str, ...]] = {
    "rosalina-and-luma": "Rosalina & Luma (SSBU)",
    "pyra-mythra": ("Pyra (SSBU)", "Mythra (SSBU)"),
    "pokemon-trainer": "Pokémon Trainer (SSBU)",
    "mr-game-and-watch": "Mr. Game & Watch (SSBU)",
    "belmonts": ("Simon (SSBU)", "Richter (SSBU)"),
}

MIN_CHUNK = 40
MAX_CHUNK = 1400


def wiki_dir() -> Path:
    ensure_coach_dirs()
    WIKI_DIR.mkdir(parents=True, exist_ok=True)
    return WIKI_DIR


def roster_fighters() -> list[tuple[str, str]]:
    """(slug, display name) for each roster fighter in fighters.ts."""
    text = FIGHTERS_TS.read_text(encoding="utf-8")
    rows: list[tuple[str, str]] = []
    pending: str | None = None
    for line in text.splitlines():
        indent = len(line) - len(line.lstrip())
        slug_m = re.search(r'slug:\s*"([a-z0-9-]+)"', line)
        if slug_m and indent <= 4:
            pending = slug_m.group(1)
            name_m = re.search(r'name:\s*"([^"]+)"', line)
            if name_m and pending:
                rows.append((pending, name_m.group(1)))
                pending = None
            continue
        if pending:
            name_m = re.search(r'name:\s*"([^"]+)"', line)
            if name_m:
                rows.append((pending, name_m.group(1)))
                pending = None
    seen: set[str] = set()
    out: list[tuple[str, str]] = []
    for slug, name in rows:
        if slug in seen:
            continue
        seen.add(slug)
        out.append((slug, name))
    return out


def wiki_titles(slug: str, name: str) -> list[str]:
    override = TITLE_OVERRIDES.get(slug)
    if override is None:
        return [f"{name} (SSBU)"]
    if isinstance(override, tuple):
        return list(override)
    return [override]


def page_url(title: str) -> str:
    return "https://www.ssbwiki.com/" + urllib.parse.quote(title.replace(" ", "_"))


def _api(params: dict[str, str]) -> dict[str, Any]:
    qs = urllib.parse.urlencode({**params, "format": "json"})
    req = urllib.request.Request(f"{API}?{qs}", headers={"User-Agent": UA})
    last_err: Exception | None = None
    for attempt in range(4):
        try:
            with urllib.request.urlopen(req, timeout=45) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            last_err = exc
            time.sleep(0.6 * (attempt + 1))
    raise RuntimeError(f"SmashWiki API failed: {last_err}")


def _plain_heading(raw: Tag | str) -> str:
    if isinstance(raw, Tag):
        return raw.get_text(" ", strip=True)
    return BeautifulSoup(str(raw), "html.parser").get_text(" ", strip=True)


def _linearize_tables(soup: BeautifulSoup) -> None:
    for table in list(soup.find_all("table")):
        if not isinstance(table, Tag):
            continue
        rows: list[str] = []
        for tr in table.find_all("tr"):
            cells = [c.get_text(" ", strip=True) for c in tr.find_all(["th", "td"])]
            cells = [c for c in cells if c and c.lower() not in {"edit", "[edit]"}]
            if cells:
                rows.append(" | ".join(cells))
        table.replace_with(soup.new_string("\n".join(rows)))


def html_to_blocks(html: str, *, default_heading: str) -> list[tuple[str, str]]:
    """Turn a parsed SSBU section into (heading_path, text) blocks."""
    soup = BeautifulSoup(html, "html.parser")
    root = soup.select_one(".mw-parser-output") or soup
    for node in root.select(
        "table.infobox, .navbox, .hatnote, .noprint, .mw-editsection, "
        "style, script, .toc, .mw-references-wrap, ol.references"
    ):
        node.decompose()
    _linearize_tables(root)

    blocks: list[tuple[str, str]] = []
    heading = default_heading
    skip = _should_skip(heading)
    buf: list[str] = []

    def flush() -> None:
        nonlocal buf
        text = re.sub(r"[ \t]+", " ", "\n".join(buf)).strip()
        text = re.sub(r"\n{3,}", "\n\n", text)
        buf = []
        if not skip and text and len(text) >= MIN_CHUNK:
            blocks.append((heading, text))

    for child in list(root.children):
        if isinstance(child, NavigableString):
            piece = str(child).strip()
            if piece and not skip:
                buf.append(piece)
            continue
        if not isinstance(child, Tag):
            continue
        if child.name in {"h2", "h3", "h4"}:
            flush()
            heading = _plain_heading(child) or default_heading
            skip = _should_skip(heading)
            continue
        piece = child.get_text("\n", strip=True)
        if piece and not skip:
            buf.append(piece)
    flush()
    return blocks


def _should_skip(heading: str) -> bool:
    key = heading.strip().lower()
    key = re.sub(r"\[edit\]", "", key).strip()
    return key in SKIP_HEADINGS or key.startswith("classic mode")


def _split_long(heading: str, text: str) -> list[tuple[str, str]]:
    if len(text) <= MAX_CHUNK:
        return [(heading, text)]
    parts: list[tuple[str, str]] = []
    # Prefer move-row splits in moveset tables.
    lines = text.split("\n")
    if heading.lower() == "moveset" or heading.lower().startswith("moveset"):
        current_h = heading
        buf: list[str] = []
        for line in lines:
            name = line.split("|", 1)[0].strip()
            if (
                "|" in line
                and 3 <= len(name) <= 40
                and name[0].isupper()
                and name.lower() not in {"name", "damage", "description"}
            ):
                chunk = "\n".join(buf).strip()
                if chunk and len(chunk) >= MIN_CHUNK:
                    parts.append((current_h, chunk[: MAX_CHUNK + 200]))
                buf = [line]
                current_h = f"{heading} > {name}"
                continue
            buf.append(line)
        chunk = "\n".join(buf).strip()
        if chunk and len(chunk) >= MIN_CHUNK:
            parts.append((current_h, chunk[: MAX_CHUNK + 200]))
        if parts:
            return parts
    # Paragraph pack.
    paras = [p.strip() for p in re.split(r"\n{2,}", text) if p.strip()]
    buf_s = ""
    for para in paras:
        if buf_s and len(buf_s) + 1 + len(para) > MAX_CHUNK:
            parts.append((heading, buf_s))
            buf_s = para
        else:
            buf_s = f"{buf_s}\n\n{para}".strip() if buf_s else para
    if buf_s:
        parts.append((heading, buf_s[: MAX_CHUNK + 200]))
    return parts or [(heading, text[:MAX_CHUNK])]


def fetch_page_sections(title: str) -> list[tuple[str, str]]:
    """Download lead + Attributes/Moveset/Competitive HTML and split into blocks."""
    meta = _api({"action": "parse", "page": title, "prop": "sections", "disablelimitreport": "1"})
    parse = meta.get("parse") or {}
    if not parse:
        raise RuntimeError(f"no parse for {title!r}")
    toc = parse.get("sections") or []
    if not toc:
        raise RuntimeError(f"{title!r} has no sections (redirect stub?)")
    wanted: list[tuple[str, str]] = [("Overview", "0")]
    for sec in parse.get("sections") or []:
        if int(sec.get("toclevel") or 0) != 1:
            continue
        line = _plain_heading(sec.get("line") or "")
        if line.strip().lower() in KEEP_H2:
            wanted.append((line, str(sec.get("index"))))
    blocks: list[tuple[str, str]] = []
    for heading, index in wanted:
        data = _api(
            {
                "action": "parse",
                "page": title,
                "prop": "text",
                "section": index,
                "disablelimitreport": "1",
            }
        )
        html = ((data.get("parse") or {}).get("text") or {}).get("*") or ""
        default = heading
        for h, text in html_to_blocks(html, default_heading=default):
            blocks.extend(_split_long(h, text))
        time.sleep(0.2)
    return blocks


def fetch_fighter(slug: str, name: str) -> dict[str, Any]:
    titles = wiki_titles(slug, name)
    sections: list[dict[str, str]] = []
    urls: list[str] = []
    for title in titles:
        urls.append(page_url(title))
        prefix = ""
        if len(titles) > 1:
            prefix = title.replace(" (SSBU)", "") + " / "
        for heading, text in fetch_page_sections(title):
            sections.append({"heading": f"{prefix}{heading}", "text": text, "title": title})
        time.sleep(0.25)
    return {
        "slug": slug,
        "name": name,
        "titles": titles,
        "url": urls[0] if urls else page_url(titles[0]),
        "urls": urls,
        "license": "CC-BY-SA",
        "source": "https://www.ssbwiki.com/",
        "fetched_at": datetime.now(timezone.utc).isoformat(),
        "sections": sections,
    }


def save_fighter_doc(doc: dict[str, Any]) -> Path:
    dest = wiki_dir() / f"{doc['slug']}.json"
    dest.write_text(json.dumps(doc, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return dest


def chunk_wiki_doc(path: Path) -> list:
    from .index import Chunk, now_iso, slugify_move

    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return []
    slug = str(doc.get("slug") or path.stem)
    url = str(doc.get("url") or page_url(f"{slug} (SSBU)"))
    updated = str(doc.get("fetched_at") or now_iso())
    chunks: list = []
    for i, section in enumerate(doc.get("sections") or []):
        if not isinstance(section, dict):
            continue
        text = str(section.get("text") or "").strip()
        heading = str(section.get("heading") or "Overview")
        if len(text) < MIN_CHUNK:
            continue
        page_title = str(section.get("title") or "")
        page = page_url(page_title) if page_title else url
        cid = f"wiki:{slug}:{slugify_move(heading)}:{i}"
        chunks.append(
            Chunk(
                id=cid,
                kind="wiki",
                fighter_slug=slug,
                heading_path=heading,
                text=text,
                payload_json=json.dumps(
                    {"url": page, "license": "CC-BY-SA", "heading": heading},
                    ensure_ascii=False,
                ),
                updated_at=updated,
            )
        )
    return chunks


def chunk_all_wiki(wiki_root: Path | None = None) -> list:
    root = wiki_root or WIKI_DIR
    if not root.is_dir():
        return []
    chunks: list[Chunk] = []
    for path in sorted(root.glob("*.json")):
        chunks.extend(chunk_wiki_doc(path))
    return chunks
