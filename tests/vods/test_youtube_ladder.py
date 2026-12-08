"""YouTube access ladder: cookie-free first, cookies next, manual upload last."""

from __future__ import annotations

from pathlib import Path

import pytest

from server.vods import downloader as d
from server.vods.jobs import JobStore
from server.vods.timestamps import TimeRange


def _job():
    store = JobStore()
    return store.create("https://youtu.be/x", ["t"])


def _boom(message: str):
    def run():
        raise d.VodError(message)

    return run


def test_cookie_word_in_friendly_message_is_not_an_auth_error():
    # Our own "re-export cookies" hint used to make every failure look like auth.
    assert not d._is_youtube_cookies_error(d.VodError("try a shorter range or re-export YouTube cookies"))
    assert not d._is_youtube_cookies_error(d.VodError("Segment download failed (ffmpeg)"))
    assert d._is_youtube_cookies_error(Exception("HTTP Error 403: Forbidden"))
    assert d._is_youtube_cookies_error(Exception("Sign in to confirm you're not a bot"))
    assert d._is_youtube_cookies_error(Exception('pass "--extractor-args youtubetab:skip=authcheck"'))


def test_anonymous_success_never_touches_cookies(monkeypatch):
    acquired = []
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: acquired.append(1) or "c.txt")
    modes = []

    def ok():
        modes.append(d._cookie_mode.get())

    d._try_download_strategies(_job(), 0, "t", "youtube", [("yt-dlp", ok)])
    assert modes == ["anonymous"]
    assert acquired == []


def test_fallback_library_runs_before_cookies(monkeypatch):
    acquired = []
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: acquired.append(1) or "c.txt")
    ran = []

    d._try_download_strategies(
        _job(), 0, "t", "youtube",
        [("yt-dlp", _boom("HTTP Error 403: Forbidden"))],
        cookie_free_fallbacks=[("pytubefix", lambda: ran.append("ptf"))],
    )
    assert ran == ["ptf"]
    assert acquired == []


def test_cookies_rung_used_after_cookie_free_rungs_fail(monkeypatch):
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: "c.txt")
    modes = []

    def strategy():
        modes.append(d._cookie_mode.get())
        if d._cookie_mode.get() != "cookies":
            raise d.VodError("HTTP Error 403: Forbidden")

    d._try_download_strategies(
        _job(), 0, "t", "youtube",
        [("yt-dlp", strategy)],
        cookie_free_fallbacks=[("pytubefix", _boom("pytubefix failed"))],
    )
    assert modes == ["anonymous", "cookies"]


def test_cookies_required_only_after_every_rung_fails(monkeypatch):
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: "c.txt")
    with pytest.raises(d.YouTubeCookiesError) as err:
        d._try_download_strategies(
            _job(), 0, "t", "youtube",
            [("yt-dlp", _boom("HTTP Error 403: Forbidden"))],
            cookie_free_fallbacks=[("pytubefix", _boom("pytubefix failed"))],
        )
    assert str(err.value) == "YouTube still blocked this download after refreshing the login."


def test_non_auth_failure_does_not_ask_for_cookies(monkeypatch):
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: None)
    with pytest.raises(d.VodError) as err:
        d._try_download_strategies(
            _job(), 0, "t", "youtube", [("yt-dlp", _boom("disk full"))]
        )
    assert not isinstance(err.value, d.YouTubeCookiesError)


def test_cookie_mode_resets_after_ladder(monkeypatch):
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: None)
    with pytest.raises(d.VodError):
        d._try_download_strategies(_job(), 0, "t", "youtube", [("x", _boom("nope"))])
    assert d._cookie_mode.get() == "auto"


def test_base_opts_only_use_cookies_on_cookie_rung(monkeypatch):
    monkeypatch.setattr(d, "get_youtube_cookies_file", lambda: "/tmp/c.txt")
    for mode, expected in (("anonymous", None), ("auto", None), ("cookies", "/tmp/c.txt")):
        token = d._cookie_mode.set(mode)
        try:
            assert d._base_ydl_opts("youtube").get("cookiefile") == expected
        finally:
            d._cookie_mode.reset(token)


def test_everyday_browser_is_exported_before_the_dedicated_profile(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("SMASH_GRIND_YOUTUBE_COOKIES_BROWSER", "chrome,firefox")
    profile = tmp_path / "Default"
    profile.mkdir()
    monkeypatch.setattr(d, "youtube_login_profile_dir", lambda: tmp_path)
    specs = d._cookie_browser_specs()
    assert specs[0] == ("chrome", None)
    assert specs[1] == ("firefox", None)
    assert specs[-1] == ("chrome", str(profile))


def test_cookie_browsers_can_be_turned_off(monkeypatch, tmp_path: Path):
    monkeypatch.setenv("SMASH_GRIND_YOUTUBE_COOKIES_BROWSER", "off")
    (tmp_path / "Default").mkdir()
    monkeypatch.setattr(d, "youtube_login_profile_dir", lambda: tmp_path)
    assert d._cookie_browser_specs() == []


def test_metadata_cookie_rejection_names_the_refresh(monkeypatch):
    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def extract_info(self, url, download=False):
            if not self.opts.get("cookiefile"):
                raise Exception("Sign in to confirm you're not a bot")
            raise Exception("HTTP Error 403: Forbidden")

    monkeypatch.setattr(d.yt_dlp, "YoutubeDL", FakeYDL)
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: "c.txt")
    with pytest.raises(d.YouTubeCookiesError) as err:
        d._extract_with_cookie_retry("u", "youtube", {})
    assert str(err.value) == "YouTube still blocked this after refreshing the login."
    assert "Upload" not in str(err.value)


def test_metadata_falls_back_to_cookies_in_auto_mode(monkeypatch):
    calls = []

    class FakeYDL:
        def __init__(self, opts):
            self.opts = opts

        def __enter__(self):
            return self

        def __exit__(self, *exc):
            return False

        def extract_info(self, url, download=False):
            calls.append(self.opts.get("cookiefile"))
            if not self.opts.get("cookiefile"):
                raise Exception("Sign in to confirm you're not a bot")
            return {"id": "x", "title": "ok"}

    monkeypatch.setattr(d.yt_dlp, "YoutubeDL", FakeYDL)
    monkeypatch.setattr(d, "_acquire_youtube_cookies", lambda: "c.txt")
    info = d._extract_with_cookie_retry("u", "youtube", {})
    assert info["title"] == "ok"
    assert calls == [None, "c.txt"]


def test_pytubefix_clip_trims_downloaded_file(monkeypatch, tmp_path: Path):
    """pytubefix rung: download progressive stream, then trim to the range."""
    job = _job()
    out = tmp_path / "out.mp4"
    clipped = {}

    class FakeStream:
        itag, resolution, filesize = 18, "360p", 10

        def download(self, output_path, filename):
            (Path(output_path) / filename).write_bytes(b"x" * 10)

    class FakeStreams:
        def filter(self, **_kw):
            return self

        def order_by(self, _k):
            return self

        def desc(self):
            return self

        def first(self):
            return FakeStream()

    class FakeYT:
        def __init__(self, url, client=None, on_progress_callback=None):
            self.streams = FakeStreams()

    import sys, types

    module = types.ModuleType("pytubefix")
    module.YouTube = FakeYT
    monkeypatch.setitem(sys.modules, "pytubefix", module)
    monkeypatch.setattr(
        d, "_ffmpeg_clip", lambda src, tr, dest, *_a, **_k: clipped.update(src=src, tr=tr)
    )
    d._pytubefix_download("https://youtu.be/x", TimeRange(30, 45), out, job, 0)
    assert clipped["tr"] == TimeRange(30, 45)
    assert not list(tmp_path.glob(".*ptf*"))  # temp file cleaned up
