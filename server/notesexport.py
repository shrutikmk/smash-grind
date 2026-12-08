"""Turn a TipTap note into a printable PDF (stills + timestamped VOD links)."""

from __future__ import annotations

import html
import json
import re
import shutil
from collections import deque
from pathlib import Path
from urllib.parse import parse_qsl, urlencode, urlparse, urlunparse

from bs4 import BeautifulSoup, NavigableString, Tag

from server.localstore import FRAMEDATA_DIR, find_media
from server.vods.clip import extract_first_frame
from server.vods.downloader import VodError

MEDIA_ID_RE = re.compile(r"/api/media/([a-f0-9]{8,64})", re.I)
FRAME_ASSET_RE = re.compile(r"^/api/framedata/assets/(.+)$")
SAFE_FILENAME = re.compile(r"[^a-z0-9]+")
MAX_HTML_BYTES = 5_000_000
PDF_TAGS = {
    "a",
    "b",
    "blockquote",
    "br",
    "code",
    "dd",
    "div",
    "dl",
    "dt",
    "em",
    "figcaption",
    "figure",
    "font",
    "h1",
    "h2",
    "h3",
    "hr",
    "i",
    "img",
    "li",
    "ol",
    "p",
    "pre",
    "section",
    "span",
    "strong",
    "table",
    "tbody",
    "td",
    "th",
    "thead",
    "tr",
    "u",
    "ul",
}


def slug_filename(title: str) -> str:
    slug = SAFE_FILENAME.sub("-", title.lower()).strip("-")[:80]
    return f"{slug or 'notes'}.pdf"


def format_clock(seconds: float) -> str:
    total = max(0, int(seconds))
    hours, remainder = divmod(total, 3600)
    minutes, secs = divmod(remainder, 60)
    if hours:
        return f"{hours}:{minutes:02d}:{secs:02d}"
    return f"{minutes}:{secs:02d}"


def watch_url_for_kind(kind: str, src: str) -> str:
    if not src:
        return ""
    if kind == "youtube":
        return f"https://www.youtube.com/watch?v={src}"
    if kind == "twitch":
        return f"https://www.twitch.tv/videos/{src}"
    if kind == "twitch-clip":
        return f"https://clips.twitch.tv/{src}"
    if kind == "vimeo":
        return f"https://vimeo.com/{src}"
    return ""


def timestamped_watch_url(url: str, start_seconds: float) -> str:
    start = max(0, int(start_seconds))
    raw = (url or "").strip()
    if not raw:
        return ""
    try:
        parsed = urlparse(raw)
    except ValueError:
        return raw
    if not parsed.scheme or not parsed.netloc:
        return raw
    host = (parsed.hostname or "").replace("www.", "").lower()
    if start <= 0:
        return urlunparse(parsed)
    query = dict(parse_qsl(parsed.query, keep_blank_values=True))
    if "youtu.be" in host or "youtube" in host:
        query["t"] = f"{start}s"
        return urlunparse(parsed._replace(query=urlencode(query), fragment=""))
    if host.endswith("twitch.tv") and host != "clips.twitch.tv":
        hours, remainder = divmod(start, 3600)
        minutes, secs = divmod(remainder, 60)
        query["t"] = f"{hours}h{minutes}m{secs}s"
        return urlunparse(parsed._replace(query=urlencode(query)))
    if "vimeo.com" in host:
        return urlunparse(parsed._replace(fragment=f"t={start}s"))
    query["t"] = str(start)
    return urlunparse(parsed._replace(query=urlencode(query)))


def media_id_from_src(src: str) -> str | None:
    match = MEDIA_ID_RE.search(src or "")
    return match.group(1).lower() if match else None


def _parse_seconds(value: str | None) -> float | None:
    if value is None or not str(value).strip():
        return None
    try:
        number = float(value)
    except ValueError:
        return None
    if number < 0:
        return None
    return number


def _clip_label(url: str, start: float | None, end: float | None) -> str:
    if start is not None and url:
        if end is not None and end > start:
            return f"Watch {format_clock(start)}–{format_clock(end)}"
        return f"Watch at {format_clock(start)}"
    if url:
        return "Watch VOD"
    if start is not None:
        if end is not None and end > start:
            return f"Local clip · {format_clock(start)}–{format_clock(end)}"
        return f"Local clip · {format_clock(start)}"
    return "Local clip"


def rewrite_note_html(
    raw_html: str,
    *,
    stills: dict[str, str] | None = None,
    images: dict[str, str] | None = None,
    remaps: dict[str, str] | None = None,
    fallback_origin: str = "",
) -> str:
    stills = stills or {}
    images = images or {}
    remaps = remaps or {}
    soup = BeautifulSoup(raw_html or "", "html.parser")
    for tag in soup.find_all(["script", "iframe", "object", "embed", "link", "style", "input", "button"]):
        tag.decompose()

    for img in soup.find_all("img"):
        if not isinstance(img, Tag):
            continue
        src = str(img.get("src") or "")
        media_id = media_id_from_src(src)
        if media_id and media_id in images:
            img["src"] = images[media_id]
        elif src in remaps:
            img["src"] = remaps[src]

    for block in list(soup.select("[data-video-block]")):
        if not isinstance(block, Tag):
            continue
        kind = str(block.get("data-kind") or "file")
        src = str(block.get("data-src") or "")
        origin = str(block.get("data-origin-url") or "").strip()
        start = _parse_seconds(block.get("data-start"))
        end = _parse_seconds(block.get("data-end"))
        media_id = media_id_from_src(src) if kind == "file" else None
        watch = origin or watch_url_for_kind(kind, src) or fallback_origin.strip()
        if watch and start is not None:
            watch = timestamped_watch_url(watch, start)
        elif watch and start is None and fallback_origin and not origin:
            watch = fallback_origin.strip()
        wrap = soup.new_tag("p")
        still_src = stills.get(media_id or "")
        if still_src:
            img = soup.new_tag("img", src=still_src, alt="Clip still", width="420")
            wrap.append(img)
            wrap.append(soup.new_tag("br"))
        label = _clip_label(watch, start, end)
        if watch:
            link = soup.new_tag("a", href=watch)
            link.string = label
            wrap.append(link)
        else:
            wrap.append(label)
        block.replace_with(wrap)

    for block in list(soup.select("[data-framedata-block]")):
        if not isinstance(block, Tag):
            continue
        embed = _parse_frame_embed(str(block.get("data-payload") or ""))
        block.replace_with(_frames_section(soup, embed, remaps) if embed else soup.new_tag("p"))

    for tag in list(soup.find_all(True)):
        if isinstance(tag, Tag) and tag.name not in PDF_TAGS:
            tag.unwrap()

    return soup.decode_contents()


def _parse_frame_embed(raw: str) -> dict | None:
    if not raw.strip():
        return None
    try:
        value = json.loads(html.unescape(raw))
    except json.JSONDecodeError:
        return None
    if not isinstance(value, dict) or not isinstance(value.get("moveName"), str):
        return None
    return value


def _frames_section(soup: BeautifulSoup, embed: dict, remaps: dict[str, str] | None = None) -> Tag:
    section = soup.new_tag("section")
    section["class"] = "export-frames"
    who = str(embed.get("characterName") or "")
    form = embed.get("form")
    if isinstance(form, str) and form.strip():
        who = f"{who} · {form.replace('-', ' ')}" if who else form.replace("-", " ")
    cat = str(embed.get("categoryLabel") or "")
    heading = soup.new_tag("p")
    heading["class"] = "export-frames__cat"
    heading.string = " · ".join(part for part in (who, cat) if part)
    section.append(heading)
    title = soup.new_tag("h3")
    title.string = str(embed.get("moveName") or "Move")
    section.append(title)
    fields = embed.get("fields") if isinstance(embed.get("fields"), list) else []
    if fields:
        table = soup.new_tag("table")
        for field in fields:
            if not isinstance(field, dict):
                continue
            label = str(field.get("label") or field.get("key") or "")
            value = str(field.get("value") or "")
            if not label or not value:
                continue
            row = soup.new_tag("tr")
            th = soup.new_tag("th")
            th.string = label
            td = soup.new_tag("td")
            td.string = value
            row.append(th)
            row.append(td)
            table.append(row)
        section.append(table)
    notes = embed.get("notes")
    if isinstance(notes, str) and notes.strip():
        note = soup.new_tag("p")
        note["class"] = "export-frames__notes"
        note.string = notes
        section.append(note)
    gifs = embed.get("gifs") if isinstance(embed.get("gifs"), list) else []
    for gif in gifs[:2]:
        if not isinstance(gif, dict):
            continue
        url = str(gif.get("url") or "")
        local = (remaps or {}).get(url)
        if not local:
            continue
        img = soup.new_tag("img", src=local, alt=str(embed.get("moveName") or "Hitbox"), width="220")
        section.append(img)
    return section


def resolve_frame_asset(url: str) -> Path | None:
    match = FRAME_ASSET_RE.match((url or "").strip())
    if not match:
        return None
    rel = match.group(1).lstrip("/")
    if ".." in rel.split("/"):
        return None
    root = (FRAMEDATA_DIR / "assets").resolve()
    path = (root / rel).resolve()
    try:
        path.relative_to(root)
    except ValueError:
        return None
    return path if path.is_file() else None


def to_jpeg(source: Path, dest: Path) -> Path | None:
    try:
        from PIL import Image
    except ImportError:
        if source.suffix.lower() in {".jpg", ".jpeg"}:
            shutil.copy2(source, dest)
            return dest
        return None
    try:
        with Image.open(source) as image:
            image.convert("RGB").save(dest, "JPEG", quality=85)
        return dest if dest.is_file() else None
    except OSError:
        return None


def materialize_assets(raw_html: str, tmp: Path) -> tuple[dict[str, str], dict[str, str], dict[str, str]]:
    stills: dict[str, str] = {}
    images: dict[str, str] = {}
    remaps: dict[str, str] = {}
    soup = BeautifulSoup(raw_html or "", "html.parser")
    media_dir = tmp / "media"
    media_dir.mkdir(parents=True, exist_ok=True)

    for block in soup.select("[data-video-block]"):
        if not isinstance(block, Tag):
            continue
        if str(block.get("data-kind") or "") != "file":
            continue
        media_id = media_id_from_src(str(block.get("data-src") or ""))
        if not media_id:
            continue
        source = find_media(media_id)
        if source is None:
            continue
        dest = media_dir / f"{media_id}.jpg"
        try:
            extract_first_frame(source, dest)
        except VodError:
            continue
        if dest.is_file():
            stills[media_id] = str(dest)

    for img in soup.find_all("img"):
        if not isinstance(img, Tag):
            continue
        media_id = media_id_from_src(str(img.get("src") or ""))
        if not media_id:
            continue
        source = find_media(media_id)
        if source is None:
            continue
        dest = media_dir / f"{media_id}.jpg"
        if to_jpeg(source, dest) is not None:
            images[media_id] = str(dest)

    for block in soup.select("[data-framedata-block]"):
        if not isinstance(block, Tag):
            continue
        embed = _parse_frame_embed(str(block.get("data-payload") or ""))
        if not embed:
            continue
        gifs = embed.get("gifs") if isinstance(embed.get("gifs"), list) else []
        for index, gif in enumerate(gifs[:2]):
            if not isinstance(gif, dict):
                continue
            url = str(gif.get("url") or "")
            source = resolve_frame_asset(url)
            if source is None:
                continue
            dest = media_dir / f"frame-{index}-{source.stem}.jpg"
            if to_jpeg(source, dest) is not None:
                remaps[url] = str(dest)

    return stills, images, remaps


_LATIN = str.maketrans(
    {
        "\u2014": "-",
        "\u2013": "-",
        "\u2018": "'",
        "\u2019": "'",
        "\u201c": '"',
        "\u201d": '"',
        "\u2022": "-",
        "\u00b7": "-",
        "\u2026": "...",
        "\u00a0": " ",
    }
)


def _pdf_text(text: str) -> str:
    cleaned = (text or "").translate(_LATIN)
    return cleaned.encode("latin-1", "replace").decode("latin-1")


def _add_unicode_font(pdf: object) -> str:
    # Core fonts avoid TTF subsetting bugs that some macOS viewers render as
    # doubled last letters. Notes are mostly Latin smash jargon.
    return "Helvetica"


INK = (28, 32, 36)
MUTED = (98, 104, 112)
RULE = (214, 218, 222)
LINK = (11, 87, 208)
FILL = (245, 246, 248)
HEAD = (232, 234, 237)
LINE = 5.6


class NotePDF:
    """Thin wrapper so the drawer can keep a font family on the FPDF instance."""

    def __init__(self, pdf, family: str):
        self.pdf = pdf
        self.family = family

    def font(self, style: str = "", size: float = 10.5) -> None:
        clean = "".join(ch for ch in style if ch in "BIU")
        face = "".join(ch for ch in clean if ch != "U")
        self.pdf.set_font(self.family, face, size)

    def color(self, rgb: tuple[int, int, int]) -> None:
        self.pdf.set_text_color(*rgb)

    def block(self, text: str, *, height: float = LINE, style: str = "", size: float = 10.5, color: tuple[int, int, int] = INK, width: float | None = None) -> None:
        self.font(style, size)
        self.color(color)
        self.pdf.multi_cell(
            width or self.pdf.epw,
            height,
            _pdf_text(text),
            new_x="LMARGIN",
            new_y="NEXT",
            align="L",
        )

    def ensure(self, height: float) -> None:
        if self.pdf.get_y() + height > self.pdf.page_break_trigger:
            self.pdf.add_page()

    def rule(self) -> None:
        y = self.pdf.get_y()
        self.pdf.set_draw_color(*RULE)
        self.pdf.set_line_width(0.25)
        self.pdf.line(self.pdf.l_margin, y, self.pdf.w - self.pdf.r_margin, y)
        self.pdf.ln(4)


def _iter_runs(node, style: str = "", link: str | None = None):
    if isinstance(node, NavigableString):
        text = str(node)
        if not text:
            return
        if not text.strip():
            if "\n" in text:
                return
            yield (text, style, link)
            return
        yield (re.sub(r"[ \t\r\n]+", " ", text), style, link)
        return
    if not isinstance(node, Tag):
        return
    name = node.name
    if name in {"ul", "ol", "table", "section", "img"}:
        return
    if name == "br":
        yield ("\n", style, link)
        return
    next_style = style
    next_link = link
    if name in {"strong", "b"}:
        next_style = style + ("B" if "B" not in style else "")
    elif name in {"em", "i"}:
        next_style = style + ("I" if "I" not in style else "")
    elif name == "u":
        next_style = style + ("U" if "U" not in style else "")
    elif name == "a":
        href = str(node.get("href") or "").strip()
        if href:
            next_link = href
            next_style = style + ("U" if "U" not in style else "")
    for child in node.children:
        yield from _iter_runs(child, next_style, next_link)


def _write_runs(doc: NotePDF, runs, size: float = 10.5, after: float = 4.5) -> None:
    pdf = doc.pdf
    doc.font("", size)
    doc.color(INK)
    wrote = False
    for text, style, link in runs:
        if text == "\n":
            pdf.ln(LINE)
            wrote = True
            continue
        if not text:
            continue
        underline = "U" in style
        doc.font(style, size)
        if link or underline:
            doc.color(LINK)
        else:
            doc.color(INK)
        pdf.write(LINE, _pdf_text(text), link=link or "")
        wrote = True
    if wrote:
        pdf.ln(after)
    pdf.set_x(pdf.l_margin)
    doc.color(INK)
    doc.font("", size)


def _plain(tag: Tag) -> str:
    return re.sub(r"\s+", " ", tag.get_text(" ", strip=True)).strip()


def _image_height(path: str, width: float) -> float:
    try:
        from PIL import Image

        with Image.open(path) as image:
            w, h = image.size
        if w <= 0:
            return width * 0.6
        return width * (h / w)
    except OSError:
        return width * 0.6


def _draw_image(doc: NotePDF, path: str, width: float | None = None) -> None:
    pdf = doc.pdf
    max_w = width or min(pdf.epw, 140)
    height = _image_height(path, max_w)
    doc.ensure(height + 4)
    pdf.image(path, w=max_w)
    pdf.ln(3)


def _table_rows(tag: Tag) -> list[list[str]]:
    rows: list[list[str]] = []
    for tr in tag.find_all("tr"):
        cells = [_plain(cell) for cell in tr.find_all(["th", "td"], recursive=False)]
        if any(cells):
            rows.append(cells)
    if not rows:
        return []
    width = max(len(row) for row in rows)
    return [row + [""] * (width - len(row)) for row in rows]


def _draw_table(doc: NotePDF, rows: list[list[str]], *, header: bool, width: float | None = None) -> None:
    if not rows:
        return
    pdf = doc.pdf
    doc.ensure(12 + 6 * len(rows))
    doc.font("", 9.5)
    kwargs = {
        "width": width or pdf.epw,
        "first_row_as_headings": header,
        "num_heading_rows": 1 if header else 0,
        "line_height": 6.2,
        "text_align": "LEFT",
        "padding": 2.2,
        "borders_layout": "ALL",
    }
    if header:
        from fpdf.fonts import FontFace

        kwargs["headings_style"] = FontFace(emphasis="BOLD", color=INK, fill_color=HEAD)
    if all(len(row) == 2 for row in rows):
        kwargs["col_widths"] = (38, 62)
    latin_rows = [[_pdf_text(cell) for cell in row] for row in rows]
    with pdf.table(latin_rows, **kwargs):
        pass
    pdf.set_x(pdf.l_margin)
    pdf.ln(4)


def _draw_frames(doc: NotePDF, section: Tag) -> None:
    pdf = doc.pdf
    cat = ""
    title = ""
    notes = ""
    table = None
    gifs: list[str] = []
    heading = section.find("p", class_="export-frames__cat")
    if heading:
        cat = _plain(heading)
    h3 = section.find("h3")
    if h3:
        title = _plain(h3)
    note = section.find("p", class_="export-frames__notes")
    if note:
        notes = _plain(note)
    table = section.find("table")
    for img in section.find_all("img"):
        src = str(img.get("src") or "")
        if src and Path(src).is_file():
            gifs.append(src)

    rows = _table_rows(table) if table else []
    gif_w = min(62, (pdf.epw - 8) / max(len(gifs), 1))
    gif_h = max((_image_height(path, gif_w) for path in gifs), default=0)
    doc.ensure(22 + 6.4 * max(len(rows), 1) + gif_h)

    pdf.set_fill_color(*HEAD)
    pdf.rect(pdf.l_margin, pdf.get_y(), pdf.epw, 1.1, style="F")
    pdf.ln(4)
    if cat:
        doc.block(cat.upper(), height=4.2, size=8, color=MUTED)
    if title:
        doc.block(title, height=6.2, style="B", size=12.5)
        pdf.ln(1)
    if rows:
        stats = [((row + ["", ""])[:2]) for row in rows]
        _draw_table(doc, stats, header=False, width=pdf.epw)
    if notes:
        doc.block(notes, height=5, style="I", size=9.5, color=MUTED)
        pdf.ln(1)
    if gifs:
        gy = pdf.get_y()
        gx = pdf.l_margin
        for path in gifs:
            pdf.image(path, x=gx, y=gy, w=gif_w)
            gx += gif_w + 4
        pdf.set_y(gy + gif_h + 3)
    pdf.ln(2)


def _draw_heading(doc: NotePDF, tag: Tag, level: int) -> None:
    sizes = {1: 16, 2: 13.5, 3: 11.5}
    gaps = {1: 6, 2: 5, 3: 4}
    text = _plain(tag)
    if not text:
        return
    size = sizes.get(level, 12)
    doc.ensure(size + 10)
    doc.pdf.ln(gaps.get(level, 4))
    doc.block(text, height=size * 0.48 + 2.2, style="B", size=size)
    if level == 1:
        doc.rule()
    else:
        doc.pdf.ln(1.5)


def _draw_paragraph(doc: NotePDF, tag: Tag) -> None:
    images = [str(img.get("src") or "") for img in tag.find_all("img") if str(img.get("src") or "")]
    for src in images:
        if Path(src).is_file():
            _draw_image(doc, src)
    runs = list(_iter_runs(tag))
    if any(text.strip() for text, _, _ in runs):
        doc.ensure(10)
        _write_runs(doc, runs)


def _draw_list(doc: NotePDF, tag: Tag, *, ordered: bool, indent: float = 0) -> None:
    pdf = doc.pdf
    index = 1
    for li in tag.find_all("li", recursive=False):
        nested = li.find(["ul", "ol"], recursive=False)
        prefix = f"{index}." if ordered else "-"
        doc.ensure(8)
        pdf.set_x(pdf.l_margin + indent)
        doc.font("B" if ordered else "", 10.5)
        doc.color(INK)
        pdf.write(LINE, f"{prefix} ")
        runs = list(_iter_runs(li))
        _write_runs(doc, runs, after=LINE)
        if nested and isinstance(nested, Tag):
            _draw_list(doc, nested, ordered=nested.name == "ol", indent=indent + 7)
        index += 1
    pdf.ln(3)


def _draw_quote(doc: NotePDF, tag: Tag) -> None:
    pdf = doc.pdf
    text = _plain(tag)
    if not text:
        return
    doc.ensure(14)
    x = pdf.l_margin
    y = pdf.get_y()
    pdf.set_x(x + 6)
    doc.block(text, height=LINE, style="I", size=10.5, color=MUTED, width=pdf.epw - 6)
    h = pdf.get_y() - y
    pdf.set_draw_color(*RULE)
    pdf.set_line_width(1.1)
    pdf.line(x + 1, y, x + 1, y + h)
    pdf.ln(3)
    doc.color(INK)


def draw_note_pdf(title: str, body_html: str) -> bytes:
    try:
        from fpdf import FPDF
    except ImportError as exc:
        raise VodError("PDF export needs fpdf2. Install with: pip install fpdf2") from exc

    class _PDF(FPDF):
        def footer(self) -> None:
            self.set_y(-12)
            family = getattr(self, "note_family", "Helvetica")
            self.set_font(family, "", 8)
            self.set_text_color(*MUTED)
            self.cell(0, 8, str(self.page_no()), align="C")

    pdf = _PDF(format="Letter")
    pdf.set_auto_page_break(auto=True, margin=18)
    pdf.set_left_margin(16)
    pdf.set_right_margin(16)
    pdf.add_page()
    family = _add_unicode_font(pdf)
    pdf.note_family = family
    doc = NotePDF(pdf, family)

    doc.font("", 8)
    doc.color(MUTED)
    pdf.cell(0, 4, "SMASH GRIND", new_x="LMARGIN", new_y="NEXT")
    pdf.ln(1)
    doc.block(title.strip() or "Notes", height=8, style="B", size=18)
    doc.rule()

    soup = BeautifulSoup(body_html or "", "html.parser")
    start = soup.body.children if soup.body is not None else soup.children
    queue: deque[Tag] = deque(child for child in start if isinstance(child, Tag))
    while queue:
        node = queue.popleft()
        name = node.name
        classes = node.get("class") or []
        if name == "section" and "export-frames" in classes:
            _draw_frames(doc, node)
        elif name in {"h1", "h2", "h3"}:
            _draw_heading(doc, node, int(name[1]))
        elif name == "p":
            _draw_paragraph(doc, node)
        elif name == "ul":
            _draw_list(doc, node, ordered=False)
        elif name == "ol":
            _draw_list(doc, node, ordered=True)
        elif name == "blockquote":
            _draw_quote(doc, node)
        elif name == "table":
            rows = _table_rows(node)
            first = node.find("tr")
            header = bool(first and first.find("th") and not first.find("td"))
            _draw_table(doc, rows, header=header)
        elif name == "pre":
            doc.ensure(12)
            doc.block(node.get_text(), height=5, size=9)
            pdf.ln(3)
        elif name == "hr":
            doc.rule()
        elif name == "img":
            src = str(node.get("src") or "")
            if src and Path(src).is_file():
                _draw_image(doc, src)
        elif name in {"div", "article", "main"}:
            queue.extendleft(reversed([child for child in node.children if isinstance(child, Tag)]))
        elif _plain(node):
            _draw_paragraph(doc, node)
    out = pdf.output()
    data = bytes(out) if not isinstance(out, (bytes, bytearray)) else bytes(out)
    if not data:
        raise VodError("PDF renderer produced an empty file")
    return data


def export_note_pdf(raw_html: str, title: str, origin_url: str = "") -> bytes:
    if len(raw_html.encode("utf-8", errors="ignore")) > MAX_HTML_BYTES:
        raise VodError("Note is too large to export")
    from tempfile import TemporaryDirectory

    with TemporaryDirectory() as tmp_name:
        tmp = Path(tmp_name)
        stills, images, remaps = materialize_assets(raw_html, tmp)
        body = rewrite_note_html(
            raw_html,
            stills=stills,
            images=images,
            remaps=remaps,
            fallback_origin=origin_url,
        )
        try:
            return draw_note_pdf(title, body)
        except VodError:
            raise
        except Exception as exc:
            raise VodError(f"Could not render PDF: {exc}") from exc
