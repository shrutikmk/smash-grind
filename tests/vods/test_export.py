"""Note PDF export: timestamp links, HTML rewrite, and the export route."""

from __future__ import annotations

import json
import re
import zlib
from pathlib import Path


def _pdf_strings(data: bytes) -> str:
    texts: list[str] = []
    for match in re.finditer(rb"stream\r?\n(.*?)\r?\nendstream", data, re.S):
        blob = match.group(1)
        try:
            blob = zlib.decompress(blob)
        except zlib.error:
            pass
        for raw in re.findall(rb"\((?:\\.|[^\\)])*\)", blob):
            texts.append(raw[1:-1].decode("latin-1", "replace"))
    return " ".join(texts)

from fastapi.testclient import TestClient

from server.notesexport import (
    format_clock,
    rewrite_note_html,
    slug_filename,
    timestamped_watch_url,
    watch_url_for_kind,
)
from server.vods import main
from server.vods.clip import extract_first_frame
from server.vods.downloader import VodError


def test_timestamped_youtube_url():
    assert (
        timestamped_watch_url("https://www.youtube.com/watch?v=abc123", 83)
        == "https://www.youtube.com/watch?v=abc123&t=83s"
    )


def test_timestamped_youtube_replaces_existing_t():
    assert (
        timestamped_watch_url("https://youtu.be/abc123?t=10s", 90)
        == "https://youtu.be/abc123?t=90s"
    )


def test_timestamped_twitch_url():
    assert (
        timestamped_watch_url("https://www.twitch.tv/videos/12345", 83)
        == "https://www.twitch.tv/videos/12345?t=0h1m23s"
    )


def test_timestamped_vimeo_url():
    assert timestamped_watch_url("https://vimeo.com/123456", 83) == "https://vimeo.com/123456#t=83s"


def test_timestamped_zero_keeps_url():
    assert timestamped_watch_url("https://www.youtube.com/watch?v=abc123", 0).startswith(
        "https://www.youtube.com/watch?v=abc123"
    )


def test_watch_url_for_kind():
    assert watch_url_for_kind("youtube", "abc123") == "https://www.youtube.com/watch?v=abc123"
    assert watch_url_for_kind("twitch", "99") == "https://www.twitch.tv/videos/99"
    assert watch_url_for_kind("file", "/api/media/ab") == ""


def test_format_clock_and_slug():
    assert format_clock(83) == "1:23"
    assert format_clock(3723) == "1:02:03"
    assert slug_filename("Notes — Set vs Fox") == "notes-set-vs-fox.pdf"


def test_rewrite_file_clip_with_origin():
    html = (
        '<div data-video-block="" data-src="/api/media/aabbccddeeff0011" data-kind="file" '
        'data-origin-url="https://www.youtube.com/watch?v=abc123" data-start="83" data-end="105"></div>'
    )
    out = rewrite_note_html(html, stills={"aabbccddeeff0011": "media/aabbccddeeff0011.jpg"})
    assert 'src="media/aabbccddeeff0011.jpg"' in out
    assert "https://www.youtube.com/watch?v=abc123&amp;t=83s" in out
    assert "Watch 1:23–1:45" in out


def test_rewrite_youtube_block_to_watch_link():
    html = '<div data-video-block="" data-src="abc123" data-kind="youtube"></div>'
    out = rewrite_note_html(html)
    assert "https://www.youtube.com/watch?v=abc123" in out
    assert "Watch VOD" in out
    assert "<iframe" not in out


def test_rewrite_framedata_card():
    payload = {
        "moveName": "Neutral Air",
        "characterName": "Falco",
        "categoryLabel": "Aerials",
        "form": None,
        "notes": "Fast fall nair",
        "fields": [{"key": "startup", "label": "Startup", "value": "7"}],
        "gifs": [{"url": "https://example.test/nair.gif", "label": "hitbox"}],
    }
    html = f'<div data-framedata-block="" data-payload="{json.dumps(payload).replace(chr(34), "&quot;")}"></div>'
    out = rewrite_note_html(html, remaps={"https://example.test/nair.gif": "/tmp/nair.jpg"})
    assert "Neutral Air" in out
    assert "Startup" in out
    assert "7" in out
    assert "/tmp/nair.jpg" in out
    assert "Fast fall nair" in out
    assert "<table" in out
    assert "<th>" in out


def test_rewrite_missing_origin_uses_fallback_without_timestamp():
    html = '<div data-video-block="" data-src="/api/media/aabbccddeeff0011" data-kind="file"></div>'
    out = rewrite_note_html(
        html,
        stills={"aabbccddeeff0011": "media/still.jpg"},
        fallback_origin="https://www.youtube.com/watch?v=parent",
    )
    assert 'href="https://www.youtube.com/watch?v=parent"' in out
    assert "t=30s" not in out
    assert "?t=" not in out
    assert "&amp;t=" not in out
    assert "Watch VOD" in out


def test_rewrite_missing_origin_with_start_timestamps_fallback():
    html = (
        '<div data-video-block="" data-src="/api/media/aabbccddeeff0011" '
        'data-kind="file" data-start="30"></div>'
    )
    out = rewrite_note_html(html, fallback_origin="https://www.youtube.com/watch?v=parent")
    assert "t=30s" in out
    assert "Watch at 0:30" in out


def test_extract_first_frame_command(monkeypatch, tmp_path: Path):
    source = tmp_path / "clip.mp4"
    source.write_bytes(b"fake")
    dest = tmp_path / "still.jpg"
    captured: dict[str, list[str]] = {}

    def fake_run(cmd: list[str], **_kwargs):
        captured["cmd"] = cmd
        part = dest.with_name(f"{dest.name}.part.jpg")
        part.write_bytes(b"jpeg")
        return 0, ""

    monkeypatch.setattr("server.vods.clip.shutil.which", lambda _name: "/usr/bin/ffmpeg")
    monkeypatch.setattr("server.vods.clip.run_tracked", fake_run)
    extract_first_frame(source, dest)
    cmd = captured["cmd"]
    assert cmd[0] == "ffmpeg"
    assert "-frames:v" in cmd
    assert dest.is_file()


def test_export_note_route(monkeypatch):
    monkeypatch.setattr(main, "export_note_pdf", lambda html, title, origin: b"%PDF-1.4 fake")
    with TestClient(main.app) as client:
        res = client.post(
            "/api/vods/export-note",
            json={"html": "<p>hi</p>", "title": "Notes — Fox", "originUrl": "https://youtu.be/x"},
        )
    assert res.status_code == 200
    assert res.headers["content-type"].startswith("application/pdf")
    assert "notes-fox.pdf" in res.headers.get("content-disposition", "")
    assert res.content.startswith(b"%PDF")


def test_export_note_route_maps_vod_error(monkeypatch):
    def boom(*_args, **_kwargs):
        raise VodError("PDF export needs WeasyPrint")

    monkeypatch.setattr(main, "export_note_pdf", boom)
    with TestClient(main.app) as client:
        res = client.post("/api/vods/export-note", json={"html": "<p>hi</p>", "title": "Notes"})
    assert res.status_code == 400
    assert "WeasyPrint" in res.text


def test_export_note_pdf_renders():
    from server.notesexport import export_note_pdf

    payload = {
        "moveName": "Side B (Shadow Flare)",
        "characterName": "Sephiroth",
        "categoryLabel": "Special Attacks",
        "form": None,
        "notes": "Startup and total frames vary with charge.",
        "fields": [
            {"key": "startup", "label": "Startup", "value": "16-42"},
            {"key": "active_frames", "label": "Active", "value": "8-14"},
        ],
        "gifs": [],
    }
    html = (
        "<h2>Matchup Knowledge That Cannot Be Skipped</h2>"
        "<p>Lab <strong>nair</strong> on shield.</p>"
        "<ul><li>First option</li><li>Second option</li></ul>"
        "<table><tr><th>Move</th><th>On shield</th></tr><tr><td>Nair</td><td>-3</td></tr></table>"
        f'<div data-framedata-block="" data-payload="{json.dumps(payload).replace(chr(34), "&quot;")}"></div>'
        '<div data-video-block="" data-src="abc123" data-kind="youtube" data-start="83"></div>'
    )
    pdf = export_note_pdf(html, "Notes — Fox", "")
    assert pdf.startswith(b"%PDF")
    assert len(pdf) > 200
    text = _pdf_strings(pdf)
    assert "Startup" in text
    assert "Startupp" not in text
    assert "Matchup Knowledge That Cannot Be Skipped" in text
    assert "First option" in text
    assert "Second option" in text
