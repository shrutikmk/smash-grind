"""Shared helpers for importing fighter notes (Discord bot or markdown dump)."""

from __future__ import annotations

import html
import re
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse

from server.localstore import (
    IMAGE_EXT,
    PROJECT_ROOT,
    SCRATCH_DOWNLOADS_DIR,
    VIDEO_EXT,
    ensure_layout,
    kind_from_mime,
    put_media_file,
    read_note_doc,
    write_note_doc,
)

FIGHTERS_TS = PROJECT_ROOT / "web" / "src" / "data" / "fighters.ts"
DEFAULT_MAIN = "inkling"
MAINS = ("inkling", "terry", "hero")
IMPORT_HEADING = "<h2>Imported from Discord</h2>"
UA = "SmashGrind/0.1 (local notes hub)"

DEBUT_ORDER: dict[str, tuple[str, ...]] = {
    "64": (
        "mario",
        "donkey-kong",
        "link",
        "samus",
        "yoshi",
        "kirby",
        "fox",
        "pikachu",
        "luigi",
        "ness",
        "captain-falcon",
        "jigglypuff",
    ),
    "melee": (
        "peach",
        "bowser",
        "ice-climbers",
        "sheik",
        "zelda",
        "dr-mario",
        "pichu",
        "falco",
        "marth",
        "young-link",
        "ganondorf",
        "mewtwo",
        "roy",
        "mr-game-and-watch",
    ),
    "brawl": (
        "meta-knight",
        "pit",
        "zero-suit-samus",
        "wario",
        "snake",
        "ike",
        "pokemon-trainer",
        "diddy-kong",
        "lucas",
        "sonic",
        "king-dedede",
        "olimar",
        "lucario",
        "rob",
        "toon-link",
        "wolf",
    ),
    "smash4": (
        "villager",
        "mega-man",
        "wii-fit-trainer",
        "rosalina-and-luma",
        "little-mac",
        "greninja",
        "mii-brawler",
        "mii-swordfighter",
        "mii-gunner",
        "palutena",
        "pac-man",
        "robin",
        "shulk",
        "bowser-jr",
        "duck-hunt",
        "lucina",
        "ryu",
        "cloud",
        "corrin",
        "bayonetta",
    ),
    "ultimate": (
        "inkling",
        "ridley",
        "belmonts",
        "chrom",
        "ken",
        "king-k-rool",
        "isabelle",
        "incineroar",
        "piranha-plant",
        "joker",
        "hero",
        "banjo-and-kazooie",
        "terry",
        "byleth",
        "min-min",
        "steve",
        "sephiroth",
        "pyra-mythra",
        "kazuya",
        "sora",
    ),
}

EXTRA_CHANNELS = (
    "daisy",
    "dark-samus",
    "dark-pit",
    "simon",
    "richter",
    "pyra",
    "mythra",
)

EXTRA_ALIASES = {
    "aegis": "pyra-mythra",
    "banjo": "banjo-and-kazooie",
    "belmont": "belmonts",
    "brawler": "mii-brawler",
    "charizard": "pokemon-trainer",
    "ddd": "king-dedede",
    "dedede": "king-dedede",
    "game-and-watch": "mr-game-and-watch",
    "gameandwatch": "mr-game-and-watch",
    "gnw": "mr-game-and-watch",
    "gunner": "mii-gunner",
    "ivysaur": "pokemon-trainer",
    "k-rool": "king-k-rool",
    "krool": "king-k-rool",
    "mythra": "pyra-mythra",
    "pt": "pokemon-trainer",
    "pyra": "pyra-mythra",
    "r-o-b": "rob",
    "richter": "belmonts",
    "rosalina": "rosalina-and-luma",
    "simon": "belmonts",
    "squirtle": "pokemon-trainer",
    "swordfighter": "mii-swordfighter",
    "zss": "zero-suit-samus",
}

CUSTOM_EMOJI = re.compile(r"<a?:([a-zA-Z0-9_]+):\d+>")
MENTION = re.compile(r"<@!?(\d+)>")
ROLE_MENTION = re.compile(r"<@&(\d+)>")
CHANNEL_MENTION = re.compile(r"<(?:#|t:)(\d+)>")
TIMESTAMP = re.compile(r"<t:(\d+)(?::[tTdDfFR])?>")
BOLD = re.compile(r"\*\*(.+?)\*\*")
ITALIC = re.compile(r"(?<!\*)\*(?!\*)(.+?)(?<!\*)\*(?!\*)")
UNDERLINE = re.compile(r"__(.+?)__")
ITALIC_UNDERSCORE = re.compile(r"(?<!_)_(?!_)(.+?)(?<!_)_(?!_)")
STRIKE = re.compile(r"~~(.+?)~~")
INLINE_CODE = re.compile(r"`([^`]+)`")
SPOILER = re.compile(r"\|\|(.+?)\|\|")
LINK = re.compile(r"\[([^\]]+)\]\((https?://[^)\s]+)\)")
CODE_BLOCK = re.compile(r"```(?:[a-zA-Z0-9_+-]+\n)?(.*?)```", re.S)
HEADING = re.compile(r"^(#{1,3})\s+(.+)$", re.M)
URL = re.compile(r"https?://[^\s<>()]+")
VIDEO_FILE = re.compile(r"\.(mp4|webm|mov|m4v|mkv|ogv)(?:\?|#|$)", re.I)
IMAGE_FILE = re.compile(r"\.(png|jpe?g|gif|webp|avif|bmp)(?:\?|#|$)", re.I)
DISCORD_CDN = re.compile(
    r"https?://(?:cdn\.discordapp\.com|media\.discordapp\.net)/[^\s<>()]+",
    re.I,
)
HEADING_LINE = re.compile(r"^(#{1,6})\s+#?(.+?)\s*$")
BARE_CHANNEL = re.compile(r"^#([a-z0-9][a-z0-9_-]*)$", re.I)
DISCORD_STAMP = re.compile(
    r"^(?:today|yesterday|monday|tuesday|wednesday|thursday|friday|saturday|sunday)"
    r"\s+at\s+\d{1,2}:\d{2}(?:\s*[ap]m)?$"
    r"|^\d{1,2}/\d{1,2}/\d{2,4}(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[ap]m)?)?$",
    re.I,
)

_FIGHTER_MAP: dict[str, str] | None = None


def hyphenate(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")


def fold(value: str) -> str:
    return re.sub(r"[^a-z0-9]+", "", value.lower().replace("&", "and"))


def load_fighter_map(path: Path = FIGHTERS_TS) -> dict[str, str]:
    global _FIGHTER_MAP
    if _FIGHTER_MAP is not None and path == FIGHTERS_TS:
        return _FIGHTER_MAP
    text = path.read_text(encoding="utf-8")
    mapping: dict[str, str] = {}
    current: str | None = None
    for line in text.splitlines():
        slug_match = re.search(r'slug:\s*"([a-z0-9-]+)"', line)
        if slug_match:
            indent = len(line) - len(line.lstrip())
            slug = slug_match.group(1)
            if indent <= 4:
                current = slug
                mapping[slug] = slug
            elif current:
                mapping[slug] = current
        alias_match = re.search(r"aliases:\s*\[([^\]]+)\]", line)
        if alias_match and current:
            for raw in re.findall(r'"([^"]+)"', alias_match.group(1)):
                key = hyphenate(raw)
                if key and key != current:
                    mapping[key] = current
    for alias, slug in EXTRA_ALIASES.items():
        mapping.setdefault(alias, slug)
    folded: dict[str, str] = {}
    for alias, slug in mapping.items():
        folded[fold(alias)] = slug
        folded[fold(slug)] = slug
    mapping.update(folded)
    if path == FIGHTERS_TS:
        _FIGHTER_MAP = mapping
    return mapping


def resolve_fighter(name: str, mapping: dict[str, str] | None = None) -> str | None:
    mapping = mapping or load_fighter_map()
    key = hyphenate(name)
    if key in mapping:
        return mapping[key]
    return mapping.get(fold(name))


def store_id_for(main: str, fighter_slug: str) -> str:
    return fighter_slug if main == DEFAULT_MAIN else f"{main}--{fighter_slug}"


def note_is_empty(value: str) -> bool:
    if not (value or "").strip():
        return True
    if re.search(r"<(img|video|iframe|table|div)\s", value, re.I):
        return False
    text = re.sub(r"<[^>]+>", "", value).replace("&nbsp;", " ").strip()
    return not text


def parse_video_url(raw: str) -> tuple[str, str] | None:
    trimmed = raw.strip().rstrip(").,]>")
    if trimmed.startswith("/api/media/"):
        return "file", trimmed
    try:
        url = urlparse(trimmed)
    except ValueError:
        return None
    if url.scheme not in {"http", "https"}:
        return None
    host = url.hostname.replace("www.", "").lower() if url.hostname else ""
    parts = [part for part in url.path.split("/") if part]
    if host == "youtu.be" and parts:
        return "youtube", parts[0]
    if host in {"youtube.com", "m.youtube.com", "youtube-nocookie.com"}:
        video_id = parse_qs(url.query).get("v", [None])[0]
        if video_id:
            return "youtube", video_id
        if parts and parts[0] in {"embed", "shorts", "live"} and len(parts) > 1:
            return "youtube", parts[1]
    if host in {"twitch.tv", "m.twitch.tv"}:
        if "videos" in parts:
            idx = parts.index("videos")
            if idx + 1 < len(parts):
                return "twitch", parts[idx + 1]
        if "clip" in parts:
            idx = parts.index("clip")
            if idx + 1 < len(parts):
                return "twitch-clip", parts[idx + 1]
    if host == "clips.twitch.tv" and parts:
        return "twitch-clip", parts[0]
    if host in {"vimeo.com", "player.vimeo.com"}:
        video_id = parts[1] if parts and parts[0] == "video" and len(parts) > 1 else (parts[0] if parts else "")
        if video_id.isdigit():
            return "vimeo", video_id
    if VIDEO_FILE.search(url.path) or VIDEO_FILE.search(trimmed):
        return "file", trimmed
    return None


def video_block(kind: str, src: str) -> str:
    return (
        f'<div data-video-block="" data-src="{html.escape(src, quote=True)}" '
        f'data-kind="{html.escape(kind, quote=True)}" data-width="100" class="note-video"></div>'
    )


def strip_discord_chrome(text: str) -> str:
    kept: list[str] = []
    for line in text.splitlines():
        if DISCORD_STAMP.match(line.strip()):
            continue
        kept.append(line)
    return "\n".join(kept)


def discord_text_to_html(text: str) -> str:
    text = strip_discord_chrome(text)
    if not text.strip():
        return ""
    blocks: list[str] = []

    def stash(match: re.Match[str]) -> str:
        blocks.append(f"<pre><code>{html.escape(match.group(1).strip())}</code></pre>")
        return f"\x00BLOCK{len(blocks) - 1}\x00"

    work = CODE_BLOCK.sub(stash, text)
    work = CUSTOM_EMOJI.sub(r":\1:", work)
    work = MENTION.sub("@user", work)
    work = ROLE_MENTION.sub("@role", work)
    work = CHANNEL_MENTION.sub("#channel", work)
    work = TIMESTAMP.sub("", work)
    work = html.escape(work)
    work = LINK.sub(r'<a href="\2">\1</a>', work)
    work = BOLD.sub(r"<strong>\1</strong>", work)
    work = UNDERLINE.sub(r"<u>\1</u>", work)
    work = STRIKE.sub(r"<s>\1</s>", work)
    work = ITALIC.sub(r"<em>\1</em>", work)
    work = ITALIC_UNDERSCORE.sub(r"<em>\1</em>", work)
    work = INLINE_CODE.sub(r"<code>\1</code>", work)
    work = SPOILER.sub(r"\1", work)
    work = HEADING.sub(lambda m: f"<h{len(m.group(1))}>{m.group(2)}</h{len(m.group(1))}>", work)
    parts: list[str] = []
    for block in re.split(r"\n{2,}", work):
        chunk = block.strip()
        if not chunk:
            continue
        if chunk.startswith("\x00BLOCK"):
            parts.append(chunk)
            continue
        if re.fullmatch(r"<h[1-3]>.*</h[1-3]>", chunk):
            parts.append(chunk)
            continue
        parts.append(f'<p>{chunk.replace(chr(10), "<br>")}</p>')
    rendered = "".join(parts)
    for index, block in enumerate(blocks):
        rendered = rendered.replace(f"\x00BLOCK{index}\x00", block)
    return rendered


def merge_html(existing: str, imported: str, *, had_content: bool) -> str:
    if note_is_empty(imported):
        return existing
    if note_is_empty(existing):
        return imported
    if had_content:
        return f"{existing}{IMPORT_HEADING}{imported}"
    return f"{existing}{imported}"


def heading_name(line: str) -> str | None:
    stripped = line.strip()
    match = HEADING_LINE.match(stripped)
    if match:
        return match.group(2).strip().lstrip("#").strip()
    match = BARE_CHANNEL.match(stripped)
    if match:
        return match.group(1)
    return None


def is_category_heading(name: str) -> bool:
    folded = name.lower()
    return (
        "character notes" in folded
        or "extra channels" in folded
        or folded.startswith("smash grind")
    )


AUTHOR_LINE = re.compile(
    r"^(?:nazura\s*\[EBS\]|Deleted\s+User|\s*\[EBS\])",
    re.I,
)
STAMPED_LINE = re.compile(r"—\s*\d{1,2}/\d{1,2}/\d{2,4}")
NOISE_LINE = re.compile(
    r"^(?:image|\d+\s+messages\b|there are no recent messages|"
    r"showers vs snow|\*\*showers vs snow\*\*|"
    r"@deleted user|should be fixed now\b|forwarded|youtube|"
    r"#vod-archive\b)\b",
    re.I,
)
OTHER_MAIN = re.compile(r"\b(?:as samus|as terry|for terry:|playing as mario)\b", re.I)
INKLING_HINT = re.compile(r"\b(?:inkling|squid)\b", re.I)
STAGE_HINT = re.compile(
    r"\b(?:battlefield|smashville|town and city|kalos|hollow bastion|yoshi'?s(?:\s+story)?|"
    r"small battlefield|\bsbf\b|final destination|\bfd\b|ps2|pokemon stadium|"
    r"ban platform|counterpick|stages? to (?:avoid|ban|pick))\b",
    re.I,
)
COMBO_HINT = re.compile(
    r"\b(?:\d{1,3}\s*[-–]\s*\d{1,3}\s*%|\d{1,3}%|percent|confirm|combo|"
    r"dthrow|uthrow|fthrow|bthrow|booyah\s+\d)\b",
    re.I,
)
LEDGE_HINT = re.compile(r"\b(?:ledgetrap|ledge trap|ledge|neutral getup|getup|roll in|roll out)\b", re.I)
EDGE_HINT = re.compile(r"\b(?:edgeguard|offstage|2-?frame|sweetspot)\b", re.I)
DISADV_HINT = re.compile(r"\b(?:disadv(?:antage)?|break tumble|corner escape)\b", re.I)
NEUTRAL_HINT = re.compile(r"\b(?:neutral|layer 1|gameplan|win ?con(?:dition)?|wall(?:ing| him| them)? out)\b", re.I)

SECTION_ORDER = (
    "Gameplan",
    "Neutral",
    "Combos & percents",
    "Ledge",
    "Edgeguard",
    "Disadvantage",
    "Stages",
    "Players",
    "Other mains",
)


def is_author_line(line: str) -> bool:
    stripped = line.strip()
    if not stripped:
        return False
    if re.fullmatch(r"\[EBS\],?", stripped, re.I):
        return True
    if AUTHOR_LINE.match(stripped) and (STAMPED_LINE.search(stripped) or stripped.endswith("[EBS],") or "—" in stripped):
        return True
    if STAMPED_LINE.search(stripped) and len(stripped) < 80:
        return True
    return False


def is_noise_message(text: str) -> bool:
    compact = " ".join(text.split())
    if not compact:
        return True
    low = compact.lower()
    if low in {"image", "image image", "lmao", "lol", "so", "2)", "1)", "3)", "4)"}:
        return True
    if NOISE_LINE.match(low):
        return True
    if "deleted user" in low and len(low) < 120:
        return True
    if "if i fight ludo" in low:
        return True
    return False


def split_discord_messages(text: str) -> list[str]:
    messages: list[str] = []
    current: list[str] = []
    for line in text.splitlines():
        if is_author_line(line):
            if current:
                messages.append("\n".join(current).strip())
            current = []
            continue
        if NOISE_LINE.match(line.strip()):
            continue
        if line.strip().lower() == "image":
            continue
        current.append(line)
    if current:
        messages.append("\n".join(current).strip())
    cleaned: list[str] = []
    seen: set[str] = set()
    for message in messages:
        if is_noise_message(message):
            continue
        key = re.sub(r"\s+", " ", message).strip().lower()
        if key in seen:
            continue
        seen.add(key)
        cleaned.append(message.strip())
    return cleaned


def is_player_list(text: str) -> bool:
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines or len(lines) > 8:
        return False
    return all(re.match(r"^-?[\w.]{2,24}$", line) and len(line) < 28 for line in lines)


def classify_note(text: str) -> str:
    if is_player_list(text):
        return "Players"
    if OTHER_MAIN.search(text) and not INKLING_HINT.search(text):
        return "Other mains"
    if len(text) > 480:
        head = text[:160]
        if LEDGE_HINT.search(head) and head.lower().lstrip().startswith("ledge"):
            return "Ledge"
        if STAGE_HINT.search(head) and re.search(r"\bstages?\b", head, re.I):
            return "Stages"
        return "Gameplan"
    if STAGE_HINT.search(text) and (
        re.search(r"\b(?:ban|avoid|strike|counterpick|stage)\b", text, re.I) or len(STAGE_HINT.findall(text)) >= 2
    ):
        return "Stages"
    if COMBO_HINT.search(text):
        return "Combos & percents"
    if LEDGE_HINT.search(text):
        return "Ledge"
    if EDGE_HINT.search(text):
        return "Edgeguard"
    if DISADV_HINT.search(text):
        return "Disadvantage"
    if NEUTRAL_HINT.search(text):
        return "Neutral"
    return "Gameplan"


def organize_note_body(text: str) -> str:
    messages = split_discord_messages(text)
    if not messages:
        return ""
    buckets: dict[str, list[str]] = {name: [] for name in SECTION_ORDER}
    for message in messages:
        buckets[classify_note(message)].append(message)
    parts: list[str] = []
    for name in SECTION_ORDER:
        items = buckets[name]
        if not items:
            continue
        parts.append(f"## {name}")
        parts.append("")
        parts.extend(items)
        parts.append("")
    return "\n".join(parts).strip()


def parse_markdown_sections(text: str) -> tuple[dict[str, str], str]:
    """Split a dump into fighter slug → body. Leftover text is the second value."""
    mapping = load_fighter_map()
    sections: dict[str, list[str]] = {}
    unmatched: list[str] = []
    current: str | None = None
    for line in text.splitlines():
        name = heading_name(line)
        if name:
            if is_category_heading(name):
                continue
            slug = resolve_fighter(name, mapping)
            if slug:
                current = slug
                sections.setdefault(slug, [])
                continue
        if current is not None:
            sections[current].append(line)
        else:
            unmatched.append(line)
    bodies = {slug: "\n".join(lines).strip() for slug, lines in sections.items() if any(part.strip() for part in lines)}
    leftover = "\n".join(unmatched).strip()
    leftover = re.sub(r"^<!--.*?-->", "", leftover, flags=re.S).strip()
    return bodies, leftover


def _download_url(url: str) -> str | None:
    name = Path(urlparse(url).path).name or "upload"
    try:
        req = urllib.request.Request(url, headers={"User-Agent": UA})
        with urllib.request.urlopen(req, timeout=30) as resp:
            mime = resp.headers.get_content_type() or ""
            data = resp.read()
    except OSError:
        return None
    if not data:
        return None
    suffix = Path(name).suffix.lower()
    kind = kind_from_mime(mime, name)
    if suffix not in IMAGE_EXT and suffix not in VIDEO_EXT:
        suffix = ".png" if kind == "images" else ".mp4"
    tmp = SCRATCH_DOWNLOADS_DIR / f"paste-{abs(hash(url)) & 0xFFFFFFFF:08x}{suffix}"
    tmp.write_bytes(data)
    media = put_media_file(
        tmp,
        name=name,
        mime=mime or ("image/png" if kind == "images" else "video/mp4"),
        kind=kind,
    )
    local = str(media["url"])
    if kind == "images":
        return f'<img src="{html.escape(local, quote=True)}" alt="{html.escape(name, quote=True)}">'
    return video_block("file", local)


def stash_media_urls(text: str, *, fetch_media: bool) -> tuple[str, list[str]]:
    """Pull media/video URLs out so markdown conversion cannot escape the tags."""
    ensure_layout()
    SCRATCH_DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
    stashed: list[str] = []

    def replace(match: re.Match[str]) -> str:
        url = match.group(0).rstrip(").,]>")
        parsed = parse_video_url(url)
        html_tag: str | None = None
        if parsed and parsed[0] != "file":
            html_tag = video_block(*parsed)
        elif fetch_media:
            host = (urlparse(url).hostname or "").lower()
            is_discord = "discordapp.com" in host or "discord.com" in host
            if is_discord or IMAGE_FILE.search(url) or VIDEO_FILE.search(url):
                html_tag = _download_url(url)
        if not html_tag:
            return match.group(0)
        stashed.append(html_tag)
        return f"\n\n{{{{MEDIA{len(stashed) - 1}}}}}\n\n"

    return URL.sub(replace, text), stashed


def body_to_html(text: str, *, fetch_media: bool = True) -> str:
    work, stashed = stash_media_urls(text, fetch_media=fetch_media)
    rendered = discord_text_to_html(work)
    for index, tag in enumerate(stashed):
        token = f"{{{{MEDIA{index}}}}}"
        rendered = rendered.replace(f"<p>{token}</p>", tag).replace(token, tag)
    return rendered


def apply_imported_notes(
    bodies: dict[str, str],
    *,
    main: str = DEFAULT_MAIN,
    replace: bool = False,
    fetch_media: bool = True,
    organize: bool = True,
) -> dict[str, int]:
    updated = 0
    messages = 0
    for slug, raw in sorted(bodies.items()):
        dest = store_id_for(main, slug)
        source = organize_note_body(raw) if organize else raw
        imported = body_to_html(source, fetch_media=fetch_media)
        if note_is_empty(imported):
            continue
        existing = read_note_doc(dest) or {"id": dest}
        previous = "" if replace else (existing.get("general") or "")
        had_content = not replace and not note_is_empty(previous)
        existing["general"] = merge_html(previous, imported, had_content=had_content)
        existing["id"] = dest
        existing["updatedAt"] = datetime.now(timezone.utc).isoformat()
        write_note_doc(existing)
        updated += 1
        messages += max(1, raw.count("\n\n") + 1)
    return {"fighters": updated, "chunks": messages}


def dump_template() -> str:
    lines = [
        "# Smash Grind — paste Discord notes here",
        "",
        "Paste each Discord channel under its heading. Empty headings are ignored.",
        "Echo channels (`daisy`, `simon`, …) merge onto the Smash Grind page",
        "(`peach`, `belmonts`, …).",
        "",
        "When you are done, tell the agent to import this file.",
        "",
    ]
    labels = {
        "64": "64 character notes",
        "melee": "Melee character notes",
        "brawl": "Brawl character notes",
        "smash4": "Smash 4 character notes",
        "ultimate": "Ultimate character notes",
    }
    for game, slugs in DEBUT_ORDER.items():
        lines.append(f"## {labels[game]}")
        lines.append("")
        for slug in slugs:
            lines.append(f"# {slug}")
            lines.append("")
            lines.append("")
    lines.append("## Extra channels (echoes / Aegis / etc.)")
    lines.append("")
    for slug in EXTRA_CHANNELS:
        lines.append(f"# {slug}")
        lines.append("")
        lines.append("")
    return "\n".join(lines)


def self_check() -> int:
    mapping = load_fighter_map()
    checks = {
        "mario": "mario",
        "donkey-kong": "donkey-kong",
        "ice-climbers": "ice-climbers",
        "dr-mario": "dr-mario",
        "simon": "belmonts",
        "richter": "belmonts",
        "dark-samus": "samus",
        "daisy": "peach",
        "dark-pit": "pit",
        "zss": "zero-suit-samus",
        "pyra": "pyra-mythra",
        "squirtle": "pokemon-trainer",
    }
    failed = 0
    for name, want in checks.items():
        got = resolve_fighter(name, mapping)
        if got != want:
            print(f"fail: {name} → {got!r} (want {want})")
            failed += 1
    sample = discord_text_to_html("**fox** nair\n\nhttps://example.com")
    if "<strong>fox</strong>" not in sample or "<p>" not in sample:
        print(f"fail: markdown → {sample!r}")
        failed += 1
    if parse_video_url("https://youtu.be/dQw4w9WgXcQ") != ("youtube", "dQw4w9WgXcQ"):
        print("fail: youtube parse")
        failed += 1
    parsed, leftover = parse_markdown_sections(
        "# Smash Grind — paste\n\n## 64 character notes\n\n# mario\n\nnair is plus\n\n## Melee character notes\n\n# fox\n\nshine"
    )
    if parsed.get("mario") != "nair is plus" or parsed.get("fox") != "shine":
        print(f"fail: sections → {parsed!r} leftover={leftover!r}")
        failed += 1
    organized = organize_note_body(
        "nazura [EBS],  — 3/2/23, 7:19 PM\nyou need to take the fight to mario\n"
        "nazura [EBS],  — 3/3/23, 1:00 PM\n19-26 --> dthrow\n"
        "nazura [EBS],  — 3/3/23, 1:01 PM\nImage\n"
    )
    if "## Gameplan" not in organized or "## Combos & percents" not in organized or "Image" in organized:
        print(f"fail: organize → {organized!r}")
        failed += 1
    if failed:
        return 1
    print(f"ok: {len(mapping)} fighter aliases, markdown + video parse")
    return 0
