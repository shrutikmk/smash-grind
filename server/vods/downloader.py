"""Video metadata extraction and segment downloads via yt-dlp (Twitch, YouTube, Twitter/X)."""

from __future__ import annotations

import logging
import math
import os
import re
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from contextvars import ContextVar
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Literal
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen

import yt_dlp
from yt_dlp.downloader.http import HttpFD
from yt_dlp.utils import download_range_func
from yt_dlp.utils.networking import HTTPHeaderDict

from ..localstore import COOKIES_DIR, PROJECT_ROOT, SCRATCH_DOWNLOADS_DIR, YTDLP_CACHE_DIR
from .jobs import Job, JobCancelled, JobStatus, encode_gate, job_store
from .procs import ffmpeg_thread_args, ffmpeg_x264_args, run_tracked
from .timestamps import TimeRange, format_timestamp

log = logging.getLogger("smashgrind.vods.youtube")
if not log.handlers:
    # uvicorn only configures its own loggers; make the download ladder visible.
    _log_handler = logging.StreamHandler()
    _log_handler.setFormatter(
        logging.Formatter("%(asctime)s [vods.youtube] %(levelname)s %(message)s")
    )
    log.addHandler(_log_handler)
    log.setLevel(os.environ.get("SMASH_GRIND_VOD_LOG_LEVEL", "INFO").upper())
    log.propagate = False


class _YtdlpLogger:
    """Forward yt-dlp warnings/errors (n-challenge, SABR, PO token...) to our log."""

    def debug(self, msg: str) -> None:
        if not msg.startswith("[download]"):
            log.debug("yt-dlp: %s", msg)

    def info(self, msg: str) -> None:
        log.debug("yt-dlp: %s", msg)

    def warning(self, msg: str) -> None:
        log.warning("yt-dlp: %s", msg)

    def error(self, msg: str) -> None:
        log.warning("yt-dlp error: %s", msg)


Platform = Literal["twitch", "youtube", "twitter"]

TWITCH_VOD_PATTERN = re.compile(
    r"https?://(?:www\.|m\.)?twitch\.tv/videos/(\d+)",
    re.IGNORECASE,
)

TWITCH_CLIP_PATTERNS = (
    re.compile(r"https?://clips\.twitch\.tv/([\w-]+)", re.IGNORECASE),
    re.compile(
        r"https?://(?:www\.)?twitch\.tv/[\w-]+/clip/([\w-]+)",
        re.IGNORECASE,
    ),
    re.compile(
        r"https?://m\.twitch\.tv/[\w-]+/clip/([\w-]+)",
        re.IGNORECASE,
    ),
)

YOUTUBE_CLIP_PATTERN = re.compile(
    r"https?://(?:www\.)?youtube\.com/clip/([\w-]+)",
    re.IGNORECASE,
)

YOUTUBE_ID_PATTERN = re.compile(r"^[\w-]{11}$")

# twitter.com / x.com status URLs (optional /video/<n> for multi-video posts).
TWITTER_STATUS_PATTERN = re.compile(
    r"https?://(?:(?:www\.|mobile\.)?(?:twitter|x)\.com)/"
    r"(?:[^/\s]+/status|i(?:/web)?/status)/(\d+)(?:/video/(\d+))?",
    re.IGNORECASE,
)

YOUTUBE_COOKIES_FILENAME = "www.youtube.com_cookies.txt"

YOUTUBE_PLAYER_CLIENTS = ("web_embedded", "android_vr", "tv", "tv_simply")

YOUTUBE_COOKIE_TEST_URL = "https://www.youtube.com/watch?v=jNQXAC9IVRw"

# Never default to ~/Downloads — keep temps inside the repo.
DOWNLOADS_DIR = SCRATCH_DOWNLOADS_DIR
INVALID_FILENAME_CHARS = re.compile(r'[<>:"/\\|?*\x00-\x1f]')

# Prefer h264 mp4 (fast stream-copy clipping, plays everywhere), fall back to
# best available merged into mp4 by ffmpeg.
YOUTUBE_FORMAT = (
    "bv*[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/"
    "bv*[ext=mp4]+ba[ext=m4a]/"
    "b[ext=mp4]/bv*+ba/b"
)

# ffmpeg cannot open SABR / android_vr googlevideo URLs (unbounded GET → 403).
# Muxed TV itag 18 is the last-resort ranged fallback.
YOUTUBE_FFMPEG_FORMAT = (
    "b[ext=mp4][protocol^=http]/18/"
    "b[ext=mp4]/bv*[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/best"
)

_SIDX_PROBE_BYTES = 64 * 1024
_HTTP_RANGE_CHUNK_BYTES = 10 * 1024 * 1024
_SIDX_PAD_SECONDS = 2.0

# Live streams are HLS muxed only (itag 91–96); separate DASH A/V is unavailable.
YOUTUBE_LIVE_FORMAT = "96/95/94/93/92/91/best[protocol^=m3u8]/best"

# Never fall back to "download entire VOD then trim" above this length — that is
# what stuck multi-hour / live jobs previously (and blocked uvicorn reload).
FULL_DOWNLOAD_FALLBACK_MAX_SECONDS = 20 * 60

# Twitch serves muxed HLS only; Twitter/X usually serves progressive MP4.
TWITCH_FORMAT = "best"
TWITTER_FORMAT = "best"

# yt-dlp "t"/"start" style time params: 90, 90s, 1h2m30s, 02h10m00s, 1:02:03
TIME_PARAM_PATTERN = re.compile(
    r"^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$",
    re.IGNORECASE,
)

INVALID_URL_MESSAGE = (
    "Invalid video URL. Expected a Twitch VOD or clip "
    "(https://www.twitch.tv/videos/<id>, https://clips.twitch.tv/<slug>, "
    "https://www.twitch.tv/<channel>/clip/<slug>), YouTube video or clip "
    "(https://www.youtube.com/watch?v=<id>, https://youtu.be/<id>, "
    "https://www.youtube.com/clip/<id>, etc.), or a Twitter/X post with video "
    "(https://x.com/<user>/status/<id>, https://twitter.com/<user>/status/<id>)."
)


class VodError(Exception):
    pass


class YouTubeCookiesError(VodError):
    """YouTube rejected the request due to missing or invalid cookies."""

    cookies_required = True


@dataclass(frozen=True)
class VideoSource:
    platform: Platform
    id: str
    url: str
    is_clip: bool = False
    start_seconds: float = 0.0
    # 1-based index into a multi-video Twitter/X post (yt-dlp playlist_items).
    playlist_index: int | None = None


@dataclass
class VodInfo:
    id: str
    title: str
    thumbnail: str
    duration_seconds: float
    duration_label: str
    embed_url: str
    url: str
    platform: Platform
    start_seconds: float = 0.0
    playlist_index: int | None = None
    playlist_count: int | None = None
    is_live: bool = False
    live_status: str | None = None


def parse_time_param(value: str) -> float:
    """Parse URL time params: '90', '90s', '1h2m30s', or '1:02:03'."""
    raw = value.strip().lower()
    if not raw:
        return 0.0

    if ":" in raw:
        parts = raw.split(":")
        try:
            nums = [float(p) for p in parts]
        except ValueError:
            return 0.0
        total = 0.0
        for num in nums:
            total = total * 60 + num
        return max(0.0, total)

    if raw.isdigit():
        return float(raw)

    match = TIME_PARAM_PATTERN.match(raw)
    if not match or not any(match.groups()):
        return 0.0
    hours = int(match.group(1) or 0)
    minutes = int(match.group(2) or 0)
    seconds = int(match.group(3) or 0)
    return float(hours * 3600 + minutes * 60 + seconds)


def _query_start_seconds(url: str) -> float:
    parsed = urlparse(url)
    query = parse_qs(parsed.query)
    for key in ("t", "start", "time"):
        values = query.get(key)
        if values:
            return parse_time_param(values[0])
    return 0.0


def _parse_youtube_id(url: str) -> str | None:
    stripped = url.strip()

    if re.search(r"youtube\.com/playlist\b", stripped, re.IGNORECASE):
        raise VodError("Playlist URLs are not supported. Paste a single video link.")

    if re.search(
        r"youtube\.com/(?:channel/|c/|@|user/)",
        stripped,
        re.IGNORECASE,
    ):
        raise VodError("Channel URLs are not supported. Paste a single video link.")

    for pattern in (
        r"https?://youtu\.be/([\w-]{11})",
        r"https?://(?:www\.)?youtube\.com/shorts/([\w-]{11})",
        r"https?://(?:www\.)?youtube\.com/embed/([\w-]{11})",
        r"https?://(?:www\.)?youtube\.com/live/([\w-]{11})",
    ):
        match = re.search(pattern, stripped, re.IGNORECASE)
        if match:
            return match.group(1)

    parsed = urlparse(stripped)
    host = parsed.netloc.lower().split(":", 1)[0]
    if host in {"youtube.com", "www.youtube.com", "m.youtube.com"}:
        video_ids = parse_qs(parsed.query).get("v", [])
        if video_ids and YOUTUBE_ID_PATTERN.match(video_ids[0]):
            return video_ids[0]

    return None


def _parse_youtube_clip_id(url: str) -> str | None:
    stripped = url.strip()

    clip_match = YOUTUBE_CLIP_PATTERN.search(stripped)
    if clip_match:
        return clip_match.group(1)

    parsed = urlparse(stripped)
    host = parsed.netloc.lower().split(":", 1)[0]
    if host in {"youtube.com", "www.youtube.com", "m.youtube.com"}:
        clip_ids = parse_qs(parsed.query).get("clip", [])
        if clip_ids:
            return clip_ids[0]

    return None


def _parse_twitch_clip(stripped: str) -> tuple[str, str] | None:
    for pattern in TWITCH_CLIP_PATTERNS:
        match = pattern.search(stripped)
        if match:
            slug = match.group(1)
            return slug, match.group(0)
    return None


def _parse_twitter_status(url: str) -> tuple[str, int | None] | None:
    match = TWITTER_STATUS_PATTERN.search(url.strip())
    if not match:
        return None
    status_id = match.group(1)
    video_index = int(match.group(2)) if match.group(2) else None
    if video_index is not None and video_index < 1:
        raise VodError("Twitter/X video index must be 1 or greater.")
    return status_id, video_index


def _twitter_ydl_url(status_id: str) -> str:
    return f"https://x.com/i/status/{status_id}"


def _twitter_card_url(status_id: str, playlist_index: int | None, playlist_count: int) -> str:
    if playlist_count > 1 and playlist_index is not None:
        return f"https://x.com/i/status/{status_id}/video/{playlist_index}"
    return _twitter_ydl_url(status_id)


def parse_video_url(url: str) -> VideoSource:
    stripped = url.strip()
    if not stripped:
        raise VodError(INVALID_URL_MESSAGE)

    twitch_match = TWITCH_VOD_PATTERN.search(stripped)
    if twitch_match:
        vod_id = twitch_match.group(1)
        return VideoSource(
            platform="twitch",
            id=vod_id,
            url=f"https://www.twitch.tv/videos/{vod_id}",
            start_seconds=_query_start_seconds(stripped),
        )

    twitch_clip = _parse_twitch_clip(stripped)
    if twitch_clip:
        slug, clip_url = twitch_clip
        return VideoSource(
            platform="twitch",
            id=slug,
            url=clip_url,
            is_clip=True,
        )

    youtube_clip_id = _parse_youtube_clip_id(stripped)
    if youtube_clip_id:
        clip_url = YOUTUBE_CLIP_PATTERN.search(stripped)
        if clip_url:
            canonical = clip_url.group(0)
        else:
            parsed = urlparse(stripped)
            video_ids = parse_qs(parsed.query).get("v", [])
            if video_ids:
                canonical = (
                    f"https://www.youtube.com/watch?v={video_ids[0]}"
                    f"&clip={youtube_clip_id}"
                )
            else:
                canonical = stripped
        return VideoSource(
            platform="youtube",
            id=youtube_clip_id,
            url=canonical,
            is_clip=True,
        )

    youtube_id = _parse_youtube_id(stripped)
    if youtube_id:
        return VideoSource(
            platform="youtube",
            id=youtube_id,
            url=f"https://www.youtube.com/watch?v={youtube_id}",
            start_seconds=_query_start_seconds(stripped),
        )

    twitter = _parse_twitter_status(stripped)
    if twitter:
        twitter_id, video_index = twitter
        if video_index is not None:
            card_url = f"https://x.com/i/status/{twitter_id}/video/{video_index}"
        else:
            card_url = _twitter_ydl_url(twitter_id)
        return VideoSource(
            platform="twitter",
            id=twitter_id,
            url=card_url,
            playlist_index=video_index,
        )

    raise VodError(INVALID_URL_MESSAGE)


def _video_scraper_root() -> Path | None:
    sibling = PROJECT_ROOT.parent / "video-scraper"
    return sibling if sibling.is_dir() else None


def _cookie_search_dirs() -> list[Path]:
    dirs = [COOKIES_DIR, PROJECT_ROOT]
    scraper = _video_scraper_root()
    if scraper is not None:
        dirs.append(scraper)
    extra = os.environ.get("SMASH_GRIND_COOKIES_DIR")
    if extra:
        extra_path = Path(extra)
        if extra_path not in dirs:
            dirs.append(extra_path)
    return dirs


def _resolve_cookies_file(env_var: str, default_filenames: tuple[str, ...]) -> str | None:
    explicit = os.environ.get(env_var)
    if explicit:
        return explicit
    for directory in _cookie_search_dirs():
        for name in default_filenames:
            candidate = directory / name
            if candidate.is_file():
                return str(candidate)
    return None


def get_youtube_cookies_path() -> Path:
    COOKIES_DIR.mkdir(parents=True, exist_ok=True)
    return COOKIES_DIR / YOUTUBE_COOKIES_FILENAME


# Browsers to pull a logged-in YouTube session from, in order. Override with
# SMASH_GRIND_YOUTUBE_COOKIES_BROWSER="chrome:Profile 1,firefox" or "off".
DEFAULT_COOKIE_BROWSERS = "chrome,brave,edge,firefox"
_COOKIE_REFRESH_TTL_SECONDS = 10 * 60
_COOKIE_FAILURE_COOLDOWN_SECONDS = 5 * 60
_YOUTUBE_LOGIN_COOKIE_NAMES = {"SAPISID", "__Secure-3PSID", "__Secure-1PSID", "SID"}
_COOKIE_DOMAIN_MARKERS = ("youtube.com", "google.com")

_cookie_refresh_lock = threading.Lock()
_cookie_last_attempt = 0.0
_cookie_last_success = 0.0
_cookie_last_error: str | None = None
_cookie_last_browser: str | None = None


def youtube_login_profile_dir() -> Path:
    """Dedicated Chrome user-data dir used only for the YouTube login.

    YouTube rotates cookies of any browser session it sees active, which breaks
    exports from your everyday browser. A profile that is signed in once and then
    left closed keeps stable cookies.
    """
    return COOKIES_DIR / "chrome-youtube-profile"


def launch_youtube_login_browser() -> str:
    """Open Chrome on the dedicated profile at the Google sign-in page."""
    profile = youtube_login_profile_dir()
    profile.mkdir(parents=True, exist_ok=True)
    args = [
        f"--user-data-dir={profile}",
        "--no-first-run",
        "--no-default-browser-check",
        "https://accounts.google.com/ServiceLogin?service=youtube&continue=https://www.youtube.com/",
    ]
    if sys.platform == "darwin":
        command = ["open", "-na", "Google Chrome", "--args", *args]
    else:
        chrome = shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chrome")
        if not chrome:
            raise VodError("Google Chrome was not found on this machine.")
        command = [chrome, *args]
    try:
        subprocess.Popen(command, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    except OSError as exc:
        raise VodError(f"Could not launch Chrome: {exc}") from exc
    return str(profile)


def _cookie_browser_specs() -> list[tuple[str, str | None]]:
    """Browsers to export a YouTube session from, everyday browsers first.

    A normal Chrome / Brave / Edge / Firefox profile is the same jar the
    "Get cookies.txt LOCALLY" extension writes. The dedicated sign-in profile is
    only a fallback for when those browsers are logged out.
    """
    raw = os.environ.get("SMASH_GRIND_YOUTUBE_COOKIES_BROWSER", DEFAULT_COOKIE_BROWSERS)
    if raw.strip().lower() in {"off", "none", "false", "0"}:
        return []
    specs: list[tuple[str, str | None]] = []
    for part in raw.split(","):
        part = part.strip()
        if not part or part.lower() in {"off", "none", "false", "0"}:
            continue
        name, _, profile = part.partition(":")
        specs.append((name.strip().lower(), profile.strip() or None))
    login_profile = youtube_login_profile_dir() / "Default"
    dedicated = ("chrome", str(login_profile))
    if login_profile.is_dir() and dedicated not in specs:
        specs.append(dedicated)
    return specs


def _explicit_cookies_override() -> bool:
    """True when YOUTUBE_COOKIES_FILE points somewhere other than our managed file."""
    explicit = os.environ.get("YOUTUBE_COOKIES_FILE")
    if not explicit:
        return False
    try:
        return Path(explicit).resolve() != get_youtube_cookies_path().resolve()
    except OSError:
        return True


def _chrome_executable() -> str | None:
    if sys.platform == "darwin":
        path = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
        return path if os.path.exists(path) else None
    return shutil.which("google-chrome") or shutil.which("chromium") or shutil.which("chrome")


def _quit_chrome_on_profile(profile_dir: Path) -> None:
    """Gracefully quit any Chrome using our dedicated profile (macOS keeps it alive after the window closes)."""
    marker = f"--user-data-dir={profile_dir}"
    try:
        out = subprocess.run(
            ["pgrep", "-f", "--", marker], capture_output=True, text=True, timeout=5
        ).stdout.split()
    except (OSError, subprocess.SubprocessError):
        return
    pids = [int(p) for p in out if p.isdigit() and int(p) != os.getpid()]
    for pid in pids:
        try:
            os.kill(pid, signal.SIGTERM)
        except OSError:
            pass
    deadline = time.monotonic() + 10
    while pids and time.monotonic() < deadline:
        pids = [p for p in pids if _pid_alive(p)]
        time.sleep(0.2)
    for pid in pids:
        try:
            os.kill(pid, signal.SIGKILL)
        except OSError:
            pass


def _pid_alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except OSError:
        return False
    return True


def _cookies_from_chrome_profile(profile_dir: Path):
    """Read cookies from a (closed) Chrome profile through Chrome itself.

    Newer Chrome encrypts cookies in a format yt-dlp cannot decrypt, so start
    Chrome headless on the profile and ask it over the DevTools protocol.
    """
    import http.cookiejar
    import json
    import socket
    from urllib.request import urlopen

    from websockets.sync.client import connect
    from yt_dlp.cookies import YoutubeDLCookieJar

    chrome = _chrome_executable()
    if not chrome:
        raise VodError("Google Chrome was not found on this machine.")
    _quit_chrome_on_profile(profile_dir)
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    proc = subprocess.Popen(
        [
            chrome,
            "--headless=new",
            f"--user-data-dir={profile_dir}",
            f"--remote-debugging-port={port}",
            "--no-first-run",
            "--no-default-browser-check",
            "about:blank",
        ],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
    )
    try:
        ws_url = None
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                raise VodError(
                    "Chrome exited immediately. Close the YouTube sign-in window "
                    "(and any Chrome using that profile) and try again."
                )
            try:
                with urlopen(f"http://127.0.0.1:{port}/json/version", timeout=2) as resp:
                    ws_url = json.load(resp)["webSocketDebuggerUrl"]
                break
            except Exception:
                time.sleep(0.3)
        if not ws_url:
            raise VodError("Chrome did not start its debugging endpoint in time.")
        with connect(ws_url, open_timeout=10, max_size=None) as ws:
            ws.send(json.dumps({"id": 1, "method": "Storage.getCookies"}))
            while True:
                reply = json.loads(ws.recv(timeout=20))
                if reply.get("id") == 1:
                    break
        raw = reply.get("result", {}).get("cookies", [])
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            proc.kill()

    jar = YoutubeDLCookieJar()
    for item in raw:
        domain = item.get("domain", "")
        expires = item.get("expires", -1)
        jar.set_cookie(
            http.cookiejar.Cookie(
                0, item["name"], item.get("value", ""), None, False,
                domain, True, domain.startswith("."),
                item.get("path", "/"), True, bool(item.get("secure")),
                int(expires) if expires and expires > 0 else None,
                not expires or expires <= 0, None, None,
                {"HttpOnly": ""} if item.get("httpOnly") else {},
            )
        )
    return jar


def refresh_youtube_cookies_from_browser(*, force: bool = False) -> bool:
    """Export a logged-in YouTube session from a local browser into the cookies library.

    Returns True when the managed cookies file was (re)written. Throttled so
    repeated calls are cheap; never overwrites a working file with logged-out cookies.
    """
    global _cookie_last_attempt, _cookie_last_success, _cookie_last_error, _cookie_last_browser

    specs = _cookie_browser_specs()
    if not specs or _explicit_cookies_override():
        return False

    with _cookie_refresh_lock:
        now = time.monotonic()
        dest = get_youtube_cookies_path()
        if not force:
            if _cookie_last_success and now - _cookie_last_success < _COOKIE_REFRESH_TTL_SECONDS:
                return False
            if _cookie_last_attempt and now - _cookie_last_attempt < _COOKIE_FAILURE_COOLDOWN_SECONDS:
                return False
        _cookie_last_attempt = now

        from yt_dlp.cookies import YoutubeDLCookieJar, extract_cookies_from_browser

        errors: list[str] = []
        for browser, profile in specs:
            try:
                if profile and Path(profile).parent == youtube_login_profile_dir():
                    jar = _cookies_from_chrome_profile(Path(profile).parent)
                else:
                    jar = extract_cookies_from_browser(browser, profile)
            except Exception as exc:
                errors.append(f"{browser}: {str(exc)[:160]}")
                continue
            kept = YoutubeDLCookieJar()
            has_login = False
            for cookie in jar:
                domain = (cookie.domain or "").lower()
                if not any(marker in domain for marker in _COOKIE_DOMAIN_MARKERS):
                    continue
                if not isinstance(cookie.value, str):
                    continue  # could not be decrypted
                kept.set_cookie(cookie)
                if "youtube.com" in domain or "google.com" in domain:
                    has_login = has_login or cookie.name in _YOUTUBE_LOGIN_COOKIE_NAMES
            if not has_login:
                errors.append(f"{browser}: not logged into YouTube")
                continue
            tmp = dest.with_suffix(".tmp")
            try:
                kept.save(str(tmp), ignore_discard=True, ignore_expires=True)
                tmp.chmod(0o600)
                # YouTube invalidates cookies of sessions a browser tab is still
                # using, so only install an export that actually works.
                ok, reason = validate_youtube_cookies_file(tmp)
                if not ok:
                    errors.append(f"{browser}: {reason}")
                    continue
                os.replace(tmp, dest)
                try:
                    _cookie_check_cache[(str(dest), dest.stat().st_mtime)] = (time.monotonic(), True)
                except OSError:
                    pass
            except OSError as exc:
                errors.append(f"{browser}: could not write cookies ({exc})")
                continue
            finally:
                tmp.unlink(missing_ok=True)
            _cookie_last_success = now
            _cookie_last_error = None
            _cookie_last_browser = browser
            return True

        _cookie_last_error = "; ".join(errors) or "No browser cookies available."
        return False


# Access ladder for YouTube (see _try_download_strategies):
#   "anonymous" -> yt-dlp without cookies (rung 1; pytubefix is rung 2, also cookie-free)
#   "cookies"   -> yt-dlp with an auto-acquired cookies file (rung 3)
#   "auto"      -> standalone metadata calls: anonymous first, then cookies
# Only when every rung fails does the UI say the login was rejected.
_cookie_mode: ContextVar[str] = ContextVar("youtube_cookie_mode", default="auto")


def _probe_youtube(cookiefile: str | None = None) -> tuple[bool, str]:
    """Metadata AND a real ranged media request: proves a download can actually start.

    A metadata-only check passes even when every media URL answers 403, which made
    the UI claim cookies were fine while the actual download still failed.
    """
    opts = {
        "quiet": True,
        "no_warnings": True,
        "skip_download": True,
        "ignore_no_formats_error": True,
        "socket_timeout": 20,
        "cachedir": str(YTDLP_CACHE_DIR),
        "logger": _YtdlpLogger(),
        "extractor_args": {"youtube": {"player_client": list(YOUTUBE_PLAYER_CLIENTS)}},
    }
    if cookiefile:
        opts["cookiefile"] = cookiefile
    label = "cookies" if cookiefile else "anonymous"
    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(YOUTUBE_COOKIE_TEST_URL, download=False)
    except Exception as exc:
        log.info("probe(%s): metadata failed: %s", label, str(exc)[:300])
        return False, str(exc)
    candidates = [
        fmt
        for fmt in (info or {}).get("formats", [])
        if fmt.get("url") and str(fmt.get("protocol", "")).startswith("http")
        and not _is_storyboard_format(fmt)
    ]
    if not candidates:
        log.info("probe(%s): no directly downloadable formats", label)
        return False, "YouTube returned no downloadable formats."
    statuses: list[str] = []
    for fmt in candidates[:4]:
        request = Request(
            fmt["url"],
            headers={**(fmt.get("http_headers") or {}), "Range": "bytes=0-1023"},
        )
        try:
            with urlopen(request, timeout=20) as response:
                if response.status in (200, 206):
                    log.info("probe(%s): format %s playable (HTTP %s)", label, fmt.get("format_id"), response.status)
                    return True, "ok"
                statuses.append(f"{fmt.get('format_id')}:{response.status}")
        except Exception as exc:
            statuses.append(f"{fmt.get('format_id')}:{exc}")
    log.info("probe(%s): media requests rejected: %s", label, "; ".join(statuses))
    return False, "YouTube rejected the media requests (" + "; ".join(statuses) + ")."


_anonymous_probe: tuple[float, bool] | None = None


def youtube_anonymous_ok(*, force: bool = False) -> bool:
    """True when a public video can actually be fetched with no cookies at all."""
    global _anonymous_probe
    now = time.monotonic()
    if not force and _anonymous_probe and now - _anonymous_probe[0] < _COOKIE_REFRESH_TTL_SECONDS:
        return _anonymous_probe[1]
    ok, _ = _probe_youtube(None)
    _anonymous_probe = (now, ok)
    return ok


def youtube_cookies_auto_status() -> dict:
    return {
        "auto_enabled": bool(_cookie_browser_specs()) and not _explicit_cookies_override(),
        "browsers": list(dict.fromkeys(name for name, _ in _cookie_browser_specs())),
        "anonymous_ok": youtube_anonymous_ok(),
        "login_profile": youtube_login_profile_dir().joinpath("Default").is_dir(),
        "last_browser": _cookie_last_browser,
        "last_error": _cookie_last_error,
    }


_cookie_check_cache: dict[tuple[str, float], tuple[float, bool]] = {}


def _cookies_file_usable(path: str) -> bool:
    """Cached probe: a stale/rotated cookies.txt makes every download fail, so skip it."""
    try:
        key = (path, Path(path).stat().st_mtime)
    except OSError:
        return False
    now = time.monotonic()
    cached = _cookie_check_cache.get(key)
    ttl = _COOKIE_REFRESH_TTL_SECONDS if cached and cached[1] else _COOKIE_FAILURE_COOLDOWN_SECONDS
    if cached and now - cached[0] < ttl:
        return cached[1]
    ok, _ = validate_youtube_cookies_file(Path(path))
    _cookie_check_cache[key] = (now, ok)
    return ok


def get_youtube_cookies_file() -> str | None:
    """Working YouTube cookies.txt (auto-exported from a browser, library, video-scraper).

    Returns None when no file passes validation; public videos download fine without.
    """
    path = _find_youtube_cookies_file()
    if path is None:
        try:
            refresh_youtube_cookies_from_browser()
        except Exception:
            pass
        path = _find_youtube_cookies_file()
    elif not _cookies_file_usable(path):
        try:
            refresh_youtube_cookies_from_browser()
        except Exception:
            pass
        path = _find_youtube_cookies_file()
        if path is not None and not _cookies_file_usable(path):
            return None
    return path


def _find_youtube_cookies_file() -> str | None:
    explicit = os.environ.get("YOUTUBE_COOKIES_FILE")
    if explicit and _explicit_cookies_override():
        path = Path(explicit)
        return str(path) if path.is_file() else None
    found: list[Path] = []
    for directory in _cookie_search_dirs():
        candidate = directory / YOUTUBE_COOKIES_FILENAME
        if candidate.is_file():
            found.append(candidate)
    if not found:
        return None
    return str(max(found, key=lambda path: path.stat().st_mtime))


def youtube_cookies_source(path: str | None) -> str | None:
    if not path:
        return None
    resolved = Path(path).resolve()
    scraper = _video_scraper_root()
    if scraper is not None and resolved.parent == scraper.resolve():
        return "video-scraper"
    if resolved.parent == COOKIES_DIR.resolve():
        return "smash-grind"
    return "custom"


def set_youtube_cookies_file(path: str) -> None:
    os.environ["YOUTUBE_COOKIES_FILE"] = path


def _is_netscape_cookies_content(content: str) -> bool:
    first_line = ""
    for line in content.splitlines():
        stripped = line.strip()
        if stripped and not stripped.startswith("#"):
            first_line = stripped
            break
        if stripped.startswith("# Netscape") or stripped.startswith("# HTTP Cookie File"):
            return True
    if not first_line:
        return False
    parts = first_line.split("\t")
    return len(parts) >= 7


def _has_youtube_cookies(content: str) -> bool:
    for line in content.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            continue
        parts = stripped.split("\t")
        if len(parts) >= 1 and "youtube.com" in parts[0].lower():
            return True
    return False


def validate_youtube_cookies_content(content: str) -> tuple[bool, str]:
    if not content.strip():
        return False, "Cookies file is empty."

    if not _is_netscape_cookies_content(content):
        return False, "That file is not a cookies export."

    if not _has_youtube_cookies(content):
        return False, "That file has no YouTube login."

    return True, "Cookies file format looks valid."


def validate_youtube_cookies_file(path: Path) -> tuple[bool, str]:
    try:
        content = path.read_text(encoding="utf-8", errors="replace")
    except OSError as exc:
        return False, f"Could not read cookies file: {exc}"

    ok, message = validate_youtube_cookies_content(content)
    if not ok:
        return False, message

    ok, reason = _probe_youtube(str(path))
    if not ok:
        log.warning("cookies file %s failed validation: %s", path, reason[:300])
        return False, f"Cookies file rejected by YouTube: {reason[:240]}"

    return True, "Cookies file saved and validated."


def save_youtube_cookies(content: bytes) -> tuple[Path, str]:
    text = content.decode("utf-8", errors="replace")
    ok, message = validate_youtube_cookies_content(text)
    if not ok:
        raise YouTubeCookiesError(message)

    dest = get_youtube_cookies_path()
    dest.write_text(text, encoding="utf-8")
    ok, message = validate_youtube_cookies_file(dest)
    if not ok:
        dest.unlink(missing_ok=True)
        raise YouTubeCookiesError(message)

    scraper = _video_scraper_root()
    if scraper is not None:
        shared = scraper / YOUTUBE_COOKIES_FILENAME
        if shared.resolve() != dest.resolve():
            try:
                shared.write_text(text, encoding="utf-8")
            except OSError:
                pass

    set_youtube_cookies_file(str(dest))
    return dest, message


def _is_youtube_cookies_error(exc: Exception) -> bool:
    """Does this raw failure look like YouTube wanting a login / refusing the request?

    Bare "cookie(s)" is deliberately not a pattern: our own friendly messages
    mention cookies ("re-export cookies"), which used to make every failure look
    like an auth failure and pop the upload dialog.
    """
    msg = str(exc).lower()
    patterns = (
        "login",
        "sign in",
        "sign-in",
        "--cookies",
        "401",
        "403",
        "forbidden",
        "authentication",
        "confirm your age",
        "age restricted",
        "age-restricted",
        "private video",
        "members only",
        "not a bot",
        "confirm you're not a bot",
        "skip=authcheck",
    )
    return any(pattern in msg for pattern in patterns)


def _wrap_platform_error(exc: Exception, platform: Platform) -> VodError:
    if isinstance(exc, YouTubeCookiesError):
        return exc
    if platform == "youtube" and _is_youtube_cookies_error(exc):
        return YouTubeCookiesError("YouTube asked for a login, and Chrome isn't signed in.")
    return VodError(_friendly_download_error(exc, platform))


def _base_ydl_opts(
    platform: Platform,
    *,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> dict:
    opts: dict = {
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        # Fail fast instead of retrying forever, and parallelize HLS/DASH
        # fragment downloads for a large speedup.
        "socket_timeout": 20,
        "retries": 3,
        "fragment_retries": 5,
        "extractor_retries": 2,
        "concurrent_fragment_downloads": 3,
        "cachedir": str(YTDLP_CACHE_DIR),
    }
    YTDLP_CACHE_DIR.mkdir(parents=True, exist_ok=True)

    if platform == "youtube":
        opts["logger"] = _YtdlpLogger()
        opts["format"] = YOUTUBE_LIVE_FORMAT if is_live else YOUTUBE_FORMAT
        opts["merge_output_format"] = "mp4"
        opts["noplaylist"] = True
        # web_embedded exposes 1080p60 with an n-sig (byte-rangeable after
        # available_at). android_vr has the same itags but throttles ~30MB.
        # tv/tv_simply keep muxed itag 18 for ffmpeg fallback.
        # See https://github.com/yt-dlp/yt-dlp/issues/12482
        opts["extractor_args"] = {
            "youtube": {
                "player_client": (
                    ["android", "tv"]
                    if is_live
                    else list(YOUTUBE_PLAYER_CLIENTS)
                ),
            }
        }
        if is_live:
            # MPEG-TS is more resilient for live HLS; remux to mp4 at the end.
            opts["hls_use_mpegts"] = True
        # Cookies only on the "cookies" rung; every earlier rung is cookie-free.
        cookies_file = (
            get_youtube_cookies_file() if _cookie_mode.get() == "cookies" else None
        )
    elif platform == "twitter":
        opts["format"] = TWITTER_FORMAT
        opts["merge_output_format"] = "mp4"
        # Multi-video posts are playlists; keep playlist extraction enabled.
        opts["noplaylist"] = False
        cookies_file = _resolve_cookies_file(
            "TWITTER_COOKIES_FILE",
            ("x.com_cookies.txt", "twitter.com_cookies.txt"),
        )
    else:
        opts["format"] = TWITCH_FORMAT
        opts["noplaylist"] = True
        cookies_file = _resolve_cookies_file(
            "TWITCH_COOKIES_FILE",
            ("www.twitch.tv_cookies.txt",),
        )

    if cookies_file:
        opts["cookiefile"] = cookies_file

    if playlist_index is not None:
        opts["playlist_items"] = str(playlist_index)

    return opts


def _info_is_live(info: dict) -> bool:
    if info.get("is_live"):
        return True
    return info.get("live_status") in {"is_live", "is_upcoming"}


def _info_is_post_live(info: dict) -> bool:
    """Ended livestream still on DASH hang=1 (ffmpeg -ss freezes).

    `was_live` alone is not enough: after YouTube processes the VOD it keeps
    that flag but serves normal HTTPS formats with no fragment lists. Those
    must use the regular ranged-download path, not DASH slicing.
    """
    if _info_is_live(info):
        return False
    if info.get("live_status") == "post_live" and _info_has_dash_fragments(info):
        return True
    return bool(info.get("was_live")) and _info_has_dash_fragments(info)


def _info_live_status(info: dict) -> str | None:
    status = info.get("live_status")
    if status:
        return str(status)
    if info.get("is_live"):
        return "is_live"
    if info.get("was_live"):
        return "was_live"
    return None


def _iter_media_formats(info: dict) -> list[dict]:
    requested = info.get("requested_formats") or []
    if requested:
        return list(requested)
    if info.get("url") or info.get("fragments"):
        return [info]
    return []


def _is_storyboard_format(fmt: dict) -> bool:
    if fmt.get("ext") == "mhtml" or fmt.get("protocol") == "mhtml":
        return True
    note = str(fmt.get("format_note") or "").lower()
    return "storyboard" in note


def _info_has_dash_fragments(info: dict) -> bool:
    """True when a real A/V format exposes a DASH fragment list (not storyboards)."""
    formats = list(_iter_media_formats(info))
    formats.extend(info.get("formats") or [])
    for fmt in formats:
        if _is_storyboard_format(fmt):
            continue
        if fmt.get("fragments"):
            return True
    return False


def _youtube_url_has_nsig(url: str) -> bool:
    return "n" in parse_qs(urlparse(url).query)


def _parse_iso_boxes(data: bytes) -> list[tuple[str, int, int]]:
    boxes: list[tuple[str, int, int]] = []
    offset = 0
    while offset + 8 <= len(data):
        size = int.from_bytes(data[offset : offset + 4], "big")
        kind = data[offset + 4 : offset + 8].decode("latin1", "replace")
        header = 8
        if size == 1:
            if offset + 16 > len(data):
                break
            size = int.from_bytes(data[offset + 8 : offset + 16], "big")
            header = 16
        if size < header:
            break
        boxes.append((kind, offset, size))
        offset += size
    return boxes


def _parse_sidx_box(data: bytes, box_offset: int) -> dict:
    size = int.from_bytes(data[box_offset : box_offset + 4], "big")
    version = data[box_offset + 8]
    pos = box_offset + 12 + 4  # skip reference_ID
    timescale = int.from_bytes(data[pos : pos + 4], "big")
    pos += 4
    if version == 0:
        earliest = int.from_bytes(data[pos : pos + 4], "big")
        pos += 4
        first_offset = int.from_bytes(data[pos : pos + 4], "big")
        pos += 4
    else:
        earliest = int.from_bytes(data[pos : pos + 8], "big")
        pos += 8
        first_offset = int.from_bytes(data[pos : pos + 8], "big")
        pos += 8
    pos += 2
    count = int.from_bytes(data[pos : pos + 2], "big")
    pos += 2
    refs: list[tuple[int, int]] = []
    for _ in range(count):
        word = int.from_bytes(data[pos : pos + 4], "big")
        pos += 4
        duration = int.from_bytes(data[pos : pos + 4], "big")
        pos += 8  # SAP flags
        refs.append((word & 0x7FFFFFFF, duration))
    return {
        "timescale": timescale or 1,
        "earliest": earliest,
        "first_offset": first_offset,
        "refs": refs,
        "box_size": size,
    }


def _sidx_byte_span(
    sidx: dict,
    sidx_end: int,
    start_seconds: float,
    end_seconds: float,
    *,
    pad_seconds: float = _SIDX_PAD_SECONDS,
) -> tuple[int, int, float]:
    timescale = sidx["timescale"]
    time_s = sidx["earliest"] / timescale
    byte_off = sidx_end + int(sidx["first_offset"])
    start_seconds = max(0.0, start_seconds - pad_seconds)
    end_seconds = end_seconds + pad_seconds
    media_start: int | None = None
    media_end: int | None = None
    first_time: float | None = None
    for size, duration in sidx["refs"]:
        next_time = time_s + duration / timescale
        if next_time > start_seconds and media_start is None:
            media_start = byte_off
            first_time = time_s
        if media_start is not None:
            media_end = byte_off + size - 1
            if next_time >= end_seconds:
                break
        time_s = next_time
        byte_off += size
    if media_start is None or media_end is None or first_time is None:
        raise VodError("Could not map time range onto DASH sidx segments")
    return media_start, media_end, first_time


def _http_download_byte_range(
    ydl: yt_dlp.YoutubeDL,
    fmt: dict,
    dest: Path,
    start: int,
    end: int,
) -> None:
    dest.unlink(missing_ok=True)
    payload = dict(fmt)
    payload.pop("downloader_options", None)
    headers = HTTPHeaderDict(
        {"Accept-Encoding": "identity"},
        payload.get("http_headers"),
    )
    headers["Range"] = f"bytes={start}-{end}"
    payload["http_headers"] = headers
    params = {
        "quiet": True,
        "noprogress": True,
        "continuedl": False,
        "nopart": True,
        "retries": 5,
        "socket_timeout": 20,
    }
    span = end - start + 1
    if span > _HTTP_RANGE_CHUNK_BYTES:
        params["http_chunk_size"] = _HTTP_RANGE_CHUNK_BYTES
    HttpFD(ydl, params).download(str(dest), payload)
    if not dest.exists() or dest.stat().st_size <= 0:
        raise VodError("Byte-range download produced an empty file")


def _sidx_init_and_span(
    ydl: yt_dlp.YoutubeDL,
    fmt: dict,
    dest_dir: Path,
    stem: str,
    time_range: TimeRange,
) -> tuple[Path, float]:
    probe = dest_dir / f"{stem}.probe.bin"
    _http_download_byte_range(ydl, fmt, probe, 0, _SIDX_PROBE_BYTES - 1)
    data = probe.read_bytes()
    boxes = _parse_iso_boxes(data)
    sidx_box = next((box for box in boxes if box[0] == "sidx"), None)
    if sidx_box is None:
        raise VodError("Stream has no DASH sidx index for ranged download")
    _kind, sidx_off, sidx_size = sidx_box
    needed = sidx_off + sidx_size
    if needed > len(data):
        _http_download_byte_range(ydl, fmt, probe, 0, needed - 1)
        data = probe.read_bytes()
    sidx = _parse_sidx_box(data, sidx_off)
    sidx_end = sidx_off + int(sidx["box_size"])
    media_start, media_end, first_time = _sidx_byte_span(
        sidx,
        sidx_end,
        time_range.start_seconds,
        time_range.end_seconds,
    )
    init_path = dest_dir / f"{stem}.init.bin"
    media_path = dest_dir / f"{stem}.media.bin"
    assembled = dest_dir / f"{stem}.mp4"
    _http_download_byte_range(ydl, fmt, init_path, 0, sidx_end - 1)
    _http_download_byte_range(ydl, fmt, media_path, media_start, media_end)
    assembled.write_bytes(init_path.read_bytes() + media_path.read_bytes())
    return assembled, first_time


def _friendly_download_error(
    exc: Exception,
    platform: Platform | None = None,
) -> str:
    msg = str(exc)
    lower = msg.lower()
    if platform == "youtube" and _is_youtube_cookies_error(exc):
        return "YouTube still blocked this video after refreshing the login."
    if platform == "twitter" and (
        "no video" in lower or "there is no video" in lower or "not a video" in lower
    ):
        return (
            "No downloadable video found in this Twitter/X post. "
            "If the post has a video, X may require login — set TWITTER_COOKIES_FILE "
            "to a cookies.txt export from a logged-in browser session."
        )
    if "login" in lower or "401" in msg or "403" in msg:
        if "ffmpeg" in lower:
            return "YouTube blocked the download."
        if platform == "youtube":
            return "YouTube still blocked this video after refreshing the login."
        if platform == "twitter":
            return (
                "This post may require login. "
                "Set TWITTER_COOKIES_FILE to a cookies.txt export."
            )
        return (
            "This VOD may require login. "
            "Set TWITCH_COOKIES_FILE to a cookies.txt export."
        )
    if ("ffmpeg" in lower or "ffprobe" in lower) and not shutil.which("ffmpeg"):
        return "ffmpeg is required. Install with: brew install ffmpeg"
    if "ffmpeg exited with code" in lower or "ffmpeg failed" in lower:
        return (
            "Segment download failed while cutting the stream (ffmpeg). "
            "For live videos, set an explicit start/end within the DVR window; "
            "for VODs, try a shorter range or re-export YouTube cookies."
        )
    return msg or "Download failed"


def sanitize_filename(title: str) -> str:
    cleaned = INVALID_FILENAME_CHARS.sub("", title.strip())
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    return cleaned or "clip"


def resolve_output_path(title: str, ext: str) -> Path:
    base = sanitize_filename(title)
    candidate = DOWNLOADS_DIR / f"{base}.{ext}"
    if not candidate.exists():
        return candidate

    counter = 2
    while True:
        candidate = DOWNLOADS_DIR / f"{base}-{counter}.{ext}"
        if not candidate.exists():
            return candidate
        counter += 1


def _acquire_youtube_cookies() -> str | None:
    """Automatically obtain a working cookies file (browser export / saved file)."""
    try:
        refreshed = refresh_youtube_cookies_from_browser(force=True)
    except Exception as exc:
        refreshed = False
        log.warning("cookie auto-acquire raised %s: %s", type(exc).__name__, exc)
    path = get_youtube_cookies_file()
    log.info(
        "cookie auto-acquire: refreshed=%s usable_file=%s last_browser=%s last_error=%s",
        refreshed, path, _cookie_last_browser, _cookie_last_error,
    )
    return path


def _extract_with_cookie_retry(url: str, platform: Platform, ydl_opts: dict) -> dict | None:
    """extract_info; for YouTube in "auto" mode try anonymous first, then cookies.

    Inside the download ladder ("anonymous"/"cookies" modes) there is no hidden
    escalation: the ladder owns the order of attempts.
    """
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            return ydl.extract_info(url, download=False)
    except Exception as exc:
        if platform != "youtube" or _cookie_mode.get() != "auto" or ydl_opts.get("cookiefile"):
            raise
        first_exc = exc

    log.warning(
        "metadata: anonymous extract failed (%s: %s); trying auto-acquired cookies",
        type(first_exc).__name__, str(first_exc)[:300],
    )
    cookies_file = _acquire_youtube_cookies()
    if not cookies_file:
        raise first_exc
    try:
        with yt_dlp.YoutubeDL({**ydl_opts, "cookiefile": cookies_file}) as ydl:
            return ydl.extract_info(url, download=False)
    except Exception as exc:
        log.warning("metadata: cookie extract failed too (%s: %s)", type(exc).__name__, str(exc)[:300])
        if _is_youtube_cookies_error(exc) or _is_youtube_cookies_error(first_exc):
            raise YouTubeCookiesError(
                "YouTube still blocked this after refreshing the login."
            ) from exc
        raise first_exc


def _extract_info(
    url: str,
    platform: Platform,
    *,
    playlist_index: int | None = None,
) -> dict:
    ydl_opts = _base_ydl_opts(platform, playlist_index=playlist_index)
    try:
        info = _extract_with_cookie_retry(url, platform, ydl_opts)
    except Exception as exc:
        raise _wrap_platform_error(exc, platform) from exc

    if not info:
        raise VodError("Could not fetch video metadata")

    # When selecting a single playlist item, flatten to that entry.
    if playlist_index is not None and info.get("_type") == "playlist":
        entries = [e for e in (info.get("entries") or []) if e]
        if not entries:
            raise VodError("Could not fetch video metadata")
        return entries[0]

    return info


def _get_stream_url(
    url: str,
    platform: Platform,
    *,
    playlist_index: int | None = None,
) -> str:
    info = _extract_info(url, platform, playlist_index=playlist_index)
    return _stream_url_from_info(info)


def _stream_url_from_info(info: dict) -> str:
    urls, _headers = _media_inputs_from_info(info)
    return urls[0]


def _http_headers_from_info(info: dict) -> dict[str, str]:
    headers = {
        str(k): str(v) for k, v in (info.get("http_headers") or {}).items()
    }
    for fmt in _iter_media_formats(info):
        for key, value in (fmt.get("http_headers") or {}).items():
            headers.setdefault(str(key), str(value))
    return headers


def _media_inputs_from_info(info: dict) -> tuple[list[str], dict[str, str]]:
    """Return ffmpeg input URL(s) and HTTP headers from a yt-dlp info dict."""
    headers = _http_headers_from_info(info)

    requested = info.get("requested_formats") or []
    requested_urls = [fmt["url"] for fmt in requested if fmt.get("url")]
    if len(requested_urls) >= 2:
        return requested_urls[:2], headers
    if len(requested_urls) == 1:
        return requested_urls, headers

    direct = info.get("url")
    if direct:
        return [direct], headers

    formats = info.get("formats") or []
    for fmt in reversed(formats):
        if fmt.get("url") and fmt.get("vcodec") not in {None, "none"} and fmt.get(
            "acodec"
        ) not in {None, "none"}:
            return [fmt["url"]], headers
    for fmt in reversed(formats):
        if fmt.get("url") and fmt.get("vcodec") not in {None, "none"}:
            return [fmt["url"]], headers
    for fmt in reversed(formats):
        if fmt.get("url"):
            return [fmt["url"]], headers

    raise VodError("Could not resolve video stream URL")


def _extract_media_inputs(
    url: str,
    platform: Platform,
    *,
    playlist_index: int | None = None,
    is_live: bool = False,
    format_selector: str | None = None,
) -> tuple[list[str], dict[str, str]]:
    ydl_opts = _base_ydl_opts(
        platform, playlist_index=playlist_index, is_live=is_live
    )
    if format_selector:
        ydl_opts["format"] = format_selector
    try:
        info = _extract_with_cookie_retry(url, platform, ydl_opts)
    except Exception as exc:
        raise _wrap_platform_error(exc, platform) from exc

    if not info:
        raise VodError("Could not fetch video metadata")

    if playlist_index is not None and info.get("_type") == "playlist":
        entries = [e for e in (info.get("entries") or []) if e]
        if not entries:
            raise VodError("Could not fetch video metadata")
        info = entries[0]

    return _media_inputs_from_info(info)


def _ffmpeg_header_args(headers: dict[str, str]) -> list[str]:
    if not headers:
        return []
    # ffmpeg expects a single -headers value with CRLF-separated lines.
    packed = "".join(f"{key}: {value}\r\n" for key, value in headers.items())
    return ["-headers", packed]


def _probe_duration(stream_url: str) -> float:
    if not shutil.which("ffprobe"):
        return 0.0

    try:
        result = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                stream_url,
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
    except subprocess.TimeoutExpired:
        return 0.0

    if result.returncode != 0:
        return 0.0

    try:
        return float(result.stdout.strip())
    except ValueError:
        return 0.0


def _twitch_time_param(seconds: float) -> str:
    total = int(seconds)
    hours, remainder = divmod(total, 3600)
    minutes, secs = divmod(remainder, 60)
    return f"{hours}h{minutes}m{secs}s"


def _youtube_clip_source_video_id(info: dict) -> str | None:
    """The clip info's id is the clip id; recover the source video id."""
    for key in ("video_id",):
        candidate = str(info.get(key) or "")
        if YOUTUBE_ID_PATTERN.match(candidate):
            return candidate
    thumbnail = str(info.get("thumbnail") or "")
    match = re.search(r"/vi(?:_webp)?/([\w-]{11})/", thumbnail)
    if match:
        return match.group(1)
    return None


def _embed_url(source: VideoSource, info: dict | None = None) -> str:
    if source.platform == "youtube":
        if source.is_clip:
            # Clip pages are not embeddable; embed the source video seeked
            # to the clip's section instead.
            clip_info = info or {}
            video_id = _youtube_clip_source_video_id(clip_info)
            if video_id:
                base = f"https://www.youtube.com/embed/{video_id}"
                start = clip_info.get("section_start")
                end = clip_info.get("section_end")
                params = []
                if start:
                    params.append(f"start={int(start)}")
                if end:
                    params.append(f"end={int(end) + 1}")
                if params:
                    return f"{base}?{'&'.join(params)}"
                return base
            return source.url
        video_id = (info or {}).get("id") or source.id
        if YOUTUBE_ID_PATTERN.match(str(video_id)):
            base = f"https://www.youtube.com/embed/{video_id}"
            if source.start_seconds > 0:
                return f"{base}?start={int(source.start_seconds)}"
            return base
        return source.url
    if source.platform == "twitter":
        return f"https://platform.twitter.com/embed/Tweet.html?id={source.id}"
    if source.is_clip:
        return (
            f"https://clips.twitch.tv/embed?clip={source.id}"
            "&parent=localhost&parent=127.0.0.1"
        )
    base = (
        f"https://player.twitch.tv/?video=v{source.id}"
        "&parent=localhost&parent=127.0.0.1"
    )
    if source.start_seconds > 0:
        return f"{base}&time={_twitch_time_param(source.start_seconds)}"
    return base


def _entry_duration(info: dict) -> float:
    duration = float(info.get("duration") or 0)
    if duration > 0:
        return duration
    try:
        stream_url = info.get("url") or _stream_url_from_info(info)
        return _probe_duration(stream_url)
    except VodError:
        return 0.0


def _vod_info_from_entry(
    source: VideoSource,
    info: dict,
    *,
    playlist_index: int | None = None,
    playlist_count: int | None = None,
) -> VodInfo:
    title = info.get("title") or f"{source.platform.title()} video {source.id}"
    thumbnail = info.get("thumbnail") or ""
    duration = _entry_duration(info)
    resolved_id = str(info.get("id") or source.id)
    index = playlist_index
    count = playlist_count

    if source.platform == "twitter":
        status_id = source.id
        card_url = _twitter_card_url(
            status_id,
            index,
            count or (1 if index is None else index),
        )
        entry_source = VideoSource(
            platform=source.platform,
            id=status_id,
            url=card_url,
            is_clip=source.is_clip,
            start_seconds=source.start_seconds,
            playlist_index=index,
        )
    else:
        card_url = source.url
        entry_source = source

    is_live = _info_is_live(info)
    live_status = _info_live_status(info)
    if is_live:
        duration_label = "LIVE"
    elif live_status == "post_live" and duration:
        duration_label = f"{format_timestamp(duration)} (ended live)"
    elif live_status == "post_live":
        duration_label = "Ended live"
    elif duration:
        duration_label = format_timestamp(duration)
    else:
        duration_label = "0:00:00"

    return VodInfo(
        id=resolved_id,
        title=title,
        thumbnail=thumbnail,
        duration_seconds=duration,
        duration_label=duration_label,
        embed_url=_embed_url(entry_source, info),
        url=card_url,
        platform=source.platform,
        start_seconds=source.start_seconds,
        playlist_index=index,
        playlist_count=count,
        is_live=is_live,
        live_status=live_status,
    )


def fetch_video_infos(source: VideoSource) -> list[VodInfo]:
    """Fetch metadata for a URL. Multi-video Twitter/X posts become multiple items."""
    extract_url = (
        _twitter_ydl_url(source.id) if source.platform == "twitter" else source.url
    )
    info = _extract_info(extract_url, source.platform)

    entries = [e for e in (info.get("entries") or []) if e] if (
        info.get("_type") == "playlist" or info.get("entries")
    ) else []

    if entries:
        count = len(entries)
        results: list[VodInfo] = []
        for offset, entry in enumerate(entries):
            index = int(entry.get("playlist_index") or (offset + 1))
            results.append(
                _vod_info_from_entry(
                    source,
                    entry,
                    playlist_index=index,
                    playlist_count=count,
                )
            )
        return results

    return [_vod_info_from_entry(source, info)]


def fetch_video_info(source: VideoSource) -> VodInfo:
    infos = fetch_video_infos(source)
    if not infos:
        raise VodError("Could not fetch video metadata")
    if source.playlist_index is not None:
        for info in infos:
            if info.playlist_index == source.playlist_index:
                return info
    return infos[0]


def _emit_progress(job: Job, segment_index: int, percent: float, status_text: str) -> None:
    seg = job.segments[segment_index]
    seg.percent = round(min(100.0, max(0.0, percent)), 1)
    seg.status = "downloading"
    seg.status_text = status_text
    job.push_event(
        "progress",
        {
            "index": segment_index,
            "percent": seg.percent,
            "status_text": status_text,
        },
    )


def _remux_to_mov(source: Path, dest: Path, *, job: Job | None = None) -> None:
    if not shutil.which("ffmpeg"):
        raise VodError("ffmpeg is required for .mov output. Install with: brew install ffmpeg")

    try:
        return_code, stderr_text = run_tracked(
            [
                "ffmpeg",
                "-y",
                *ffmpeg_thread_args(),
                "-i",
                str(source),
                "-c",
                "copy",
                "-movflags",
                "+faststart",
                str(dest),
            ],
            job=job,
        )
    except TimeoutError as exc:
        dest.unlink(missing_ok=True)
        raise VodError("ffmpeg remux to .mov timed out") from exc
    if return_code != 0:
        dest.unlink(missing_ok=True)
        raise VodError(stderr_text or "ffmpeg remux to .mov failed")
    source.unlink(missing_ok=True)


def _run_ffmpeg_with_progress(
    cmd: list[str],
    temp_mp4: Path,
    job: Job,
    segment_index: int,
    clip_duration: float,
    title: str,
    *,
    timeout_seconds: float | None = None,
) -> None:
    def on_line(line: str) -> None:
        if not line.startswith("out_time_ms="):
            return
        value = line.strip().split("=", 1)[1]
        if value in {"", "N/A"}:
            return
        try:
            out_seconds = int(value) / 1_000_000
        except ValueError:
            return
        if clip_duration:
            percent = out_seconds / clip_duration * 100
            label = f"Downloading {title} — {percent:.0f}%"
        else:
            percent = min(99.0, out_seconds)
            label = f"Downloading {title} — {out_seconds:.0f}s"
        _emit_progress(job, segment_index, percent, label)

    try:
        return_code, stderr_text = run_tracked(
            cmd,
            job=job,
            timeout_seconds=timeout_seconds,
            on_stdout_line=on_line,
        )
    except TimeoutError as exc:
        temp_mp4.unlink(missing_ok=True)
        raise VodError(
            "ffmpeg timed out seeking this stream. "
            "Ended livestreams need fragment-based download instead of ffmpeg seek."
        ) from exc
    except JobCancelled:
        temp_mp4.unlink(missing_ok=True)
        raise
    if return_code != 0 or not temp_mp4.exists():
        temp_mp4.unlink(missing_ok=True)
        last_line = stderr_text.splitlines()[-1] if stderr_text else ""
        raise VodError(last_line or f"ffmpeg failed (exit {return_code})")


def _finalize_temp_mp4(temp_mp4: Path, output_path: Path, *, job: Job | None = None) -> None:
    if output_path.suffix.lower() == ".mov":
        _remux_to_mov(temp_mp4, output_path, job=job)
    elif temp_mp4 != output_path:
        temp_mp4.replace(output_path)


def _ffmpeg_clip(
    input_target: str | list[str],
    time_range: TimeRange,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    reencode: bool = False,
    headers: dict[str, str] | None = None,
    timeout_seconds: float | None = None,
    accurate_seek: bool = False,
) -> None:
    """Clip a time range out of a stream URL (or video+audio pair) with ffmpeg."""
    if not shutil.which("ffmpeg"):
        raise VodError("ffmpeg is required. Install with: brew install ffmpeg")

    inputs = [input_target] if isinstance(input_target, str) else list(input_target)
    if not inputs:
        raise VodError("Could not resolve video stream URL")

    clip_duration = time_range.duration_seconds
    temp_mp4 = _temp_mp4_path(output_path)
    title = job.segments[segment_index].title
    header_args = _ffmpeg_header_args(headers or {})
    remote = any(src.startswith("http://") or src.startswith("https://") for src in inputs)
    # Remote post-live DASH URLs with hang=1 can block forever without a cap.
    effective_timeout = timeout_seconds
    if effective_timeout is None and remote:
        effective_timeout = max(45.0, clip_duration * 4 + 30.0)

    # For local assembled DASH, seek after -i so the cut is honored. Input-side
    # -ss + stream-copy often no-ops on these files.
    use_output_seek = accurate_seek or (not remote)

    cmd = ["ffmpeg", "-y", *ffmpeg_thread_args()]
    # -reconnect* is HTTP-only; applying it to local files errors with
    # "Option not found" on some ffmpeg builds.
    if remote:
        cmd.extend(
            [
                "-reconnect",
                "1",
                "-reconnect_streamed",
                "1",
                "-reconnect_delay_max",
                "5",
            ]
        )
    for source in inputs:
        if header_args and (
            source.startswith("http://") or source.startswith("https://")
        ):
            cmd.extend(header_args)
        if not use_output_seek:
            if time_range.start_seconds > 0:
                cmd.extend(["-ss", str(time_range.start_seconds)])
            cmd.extend(["-t", str(clip_duration), "-i", source])
        else:
            cmd.extend(["-i", source])

    if use_output_seek:
        if time_range.start_seconds > 0:
            cmd.extend(["-ss", str(time_range.start_seconds)])
        cmd.extend(["-t", str(clip_duration)])

    if len(inputs) >= 2:
        cmd.extend(["-map", "0:v:0", "-map", "1:a:0?"])

    if not reencode:
        cmd.extend(["-c", "copy", "-avoid_negative_ts", "make_zero"])
    else:
        cmd.extend(
            [
                "-c:v",
                "libx264",
                "-preset",
                "veryfast",
                *ffmpeg_x264_args(),
                "-c:a",
                "aac",
            ]
        )
    cmd.extend(
        ["-movflags", "+faststart", "-progress", "pipe:1", "-nostats", str(temp_mp4)]
    )

    _run_ffmpeg_with_progress(
        cmd,
        temp_mp4,
        job,
        segment_index,
        clip_duration,
        title,
        timeout_seconds=effective_timeout,
    )
    _finalize_temp_mp4(temp_mp4, output_path, job=job)


def _ffmpeg_download_full(
    stream_url: str,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    headers: dict[str, str] | None = None,
    max_seconds: float | None = None,
) -> None:
    if not shutil.which("ffmpeg"):
        raise VodError("ffmpeg is required. Install with: brew install ffmpeg")

    temp_mp4 = _temp_mp4_path(output_path)
    title = job.segments[segment_index].title
    header_args = _ffmpeg_header_args(headers or {})

    cmd = [
        "ffmpeg",
        "-y",
        *ffmpeg_thread_args(),
        "-reconnect",
        "1",
        "-reconnect_streamed",
        "1",
        "-reconnect_delay_max",
        "5",
        *header_args,
        "-i",
        stream_url,
    ]
    if max_seconds and max_seconds > 0:
        cmd.extend(["-t", str(max_seconds)])
    cmd.extend(
        [
            "-c",
            "copy",
            "-movflags",
            "+faststart",
            "-progress",
            "pipe:1",
            "-nostats",
            str(temp_mp4),
        ]
    )

    _run_ffmpeg_with_progress(
        cmd, temp_mp4, job, segment_index, max_seconds or 0.0, title
    )
    _finalize_temp_mp4(temp_mp4, output_path, job=job)


def _ffmpeg_clip_via_ydl(
    url: str,
    platform: Platform,
    time_range: TimeRange,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> None:
    """Resolve signed stream URL(s) via yt-dlp, then cut with ffmpeg (+ headers)."""
    format_selector = YOUTUBE_LIVE_FORMAT if (platform == "youtube" and is_live) else None
    if platform == "youtube" and not is_live:
        # ffmpeg 403s on separate A/V googlevideo URLs; muxed itag 18 still seeks.
        format_selector = YOUTUBE_FFMPEG_FORMAT
    inputs, headers = _extract_media_inputs(
        url,
        platform,
        playlist_index=playlist_index,
        is_live=is_live,
        format_selector=format_selector,
    )
    _ffmpeg_clip(
        inputs,
        time_range,
        output_path,
        job,
        segment_index,
        headers=headers,
    )


def _ytdlp_progress_hook(
    job: Job,
    segment_index: int,
    title: str,
) -> Callable[[dict], None]:
    def progress_hook(data: dict) -> None:
        if data.get("status") != "downloading":
            return
        downloaded = data.get("downloaded_bytes") or 0
        total = data.get("total_bytes") or data.get("total_bytes_estimate") or 0
        if total:
            percent = downloaded / total * 100
        else:
            fragment_index = data.get("fragment_index") or 0
            fragment_count = data.get("fragment_count") or 0
            percent = (
                fragment_index / fragment_count * 100 if fragment_count else 0.0
            )
        _emit_progress(
            job,
            segment_index,
            percent,
            f"Downloading {title} — {percent:.0f}%",
        )

    return progress_hook


def _temp_mp4_path(output_path: Path) -> Path:
    token = uuid.uuid4().hex[:10]
    return output_path.with_name(f".{output_path.stem}.{token}.part.mp4")


def _ytdlp_outtmpl(temp_mp4: Path) -> str:
    return str(temp_mp4.with_suffix(".%(ext)s"))


def _locate_ytdlp_output(temp_mp4: Path) -> Path:
    if temp_mp4.exists():
        return temp_mp4

    base = temp_mp4.with_suffix("")
    if base.exists() and base.is_file():
        return base

    stem = temp_mp4.stem
    parent = temp_mp4.parent
    candidates = [
        path
        for path in parent.glob(f"{stem}.*")
        if path.is_file() and not path.name.endswith(".part")
    ]
    if candidates:
        return max(candidates, key=lambda path: path.stat().st_mtime)

    raise VodError("yt-dlp did not produce an output file")


def _cleanup_ytdlp_outputs(temp_mp4: Path) -> None:
    temp_mp4.unlink(missing_ok=True)
    base = temp_mp4.with_suffix("")
    base.unlink(missing_ok=True)
    for path in temp_mp4.parent.glob(f"{temp_mp4.stem}.*"):
        if path.is_file():
            path.unlink(missing_ok=True)


def _finalize_ytdlp_output(temp_mp4: Path, output_path: Path, *, job: Job | None = None) -> None:
    downloaded = _locate_ytdlp_output(temp_mp4)

    if output_path.suffix.lower() == ".mov":
        if downloaded != temp_mp4 and downloaded.exists():
            downloaded.rename(temp_mp4)
        _remux_to_mov(temp_mp4, output_path, job=job)
        return

    if downloaded == output_path:
        return

    downloaded.replace(output_path)


def _run_strategies(
    job: Job,
    segment_index: int,
    title: str,
    strategies: list[tuple[str, Callable[[], None]]],
    *,
    rung: str,
) -> tuple[bool, list[tuple[str, Exception]]]:
    """Run strategies in order until one succeeds. Returns (succeeded, failures)."""
    failures: list[tuple[str, Exception]] = []
    for index, (name, strategy) in enumerate(strategies):
        job.raise_if_cancelled()
        if rung == "cookies":
            _emit_progress(job, segment_index, 0.0, f"Trying {title} again…")
        elif index > 0 or rung not in {"anonymous", "default"}:
            _emit_progress(job, segment_index, 0.0, f"Retrying {title}…")
        started = time.monotonic()
        try:
            strategy()
            log.info("[%s] strategy %r succeeded in %.1fs", rung, name, time.monotonic() - started)
            return True, failures
        except JobCancelled:
            raise
        except Exception as exc:
            log.warning(
                "[%s] strategy %r failed after %.1fs: %s: %s",
                rung, name, time.monotonic() - started, type(exc).__name__, str(exc)[:400],
            )
            failures.append((name, exc))
    return False, failures


def _try_download_strategies(
    job: Job,
    segment_index: int,
    title: str,
    platform: Platform,
    strategies: list[tuple[str, Callable[[], None]]],
    *,
    cookie_free_fallbacks: list[tuple[str, Callable[[], None]]] | None = None,
) -> None:
    """Run download strategies.

    YouTube climbs an access ladder and only reports "cookies required" once every
    rung has failed:
      1. yt-dlp strategies with no cookies
      2. cookie-free fallbacks (pytubefix)
      3. yt-dlp strategies with automatically acquired cookies
    """
    if platform != "youtube":
        ok, failures = _run_strategies(job, segment_index, title, strategies, rung="default")
        if ok:
            return
        raise VodError(
            "All download methods failed. "
            + " | ".join(f"{name}: {_friendly_download_error(exc, platform)}" for name, exc in failures)
        )

    all_failures: list[tuple[str, str, Exception]] = []

    def record(rung: str, failures: list[tuple[str, Exception]]) -> None:
        all_failures.extend((rung, name, exc) for name, exc in failures)

    log.info("youtube ladder: rung 1 (yt-dlp, no cookies)")
    token = _cookie_mode.set("anonymous")
    try:
        ok, failures = _run_strategies(job, segment_index, title, strategies, rung="anonymous")
    finally:
        _cookie_mode.reset(token)
    if ok:
        return
    record("anonymous", failures)

    if cookie_free_fallbacks:
        log.info("youtube ladder: rung 2 (cookie-free fallback libraries)")
        token = _cookie_mode.set("anonymous")
        try:
            ok, failures = _run_strategies(
                job, segment_index, title, cookie_free_fallbacks, rung="fallback-lib"
            )
        finally:
            _cookie_mode.reset(token)
        if ok:
            return
        record("fallback-lib", failures)

    log.info("youtube ladder: rung 3 (yt-dlp with auto-acquired cookies)")
    cookies_file = _acquire_youtube_cookies()
    if cookies_file:
        token = _cookie_mode.set("cookies")
        try:
            ok, failures = _run_strategies(job, segment_index, title, strategies, rung="cookies")
        finally:
            _cookie_mode.reset(token)
        if ok:
            return
        record("cookies", failures)
    else:
        log.warning("youtube ladder: no usable cookies could be acquired automatically")

    summary = " | ".join(
        f"[{rung}] {name}: {str(exc)[:160]}" for rung, name, exc in all_failures
    )
    log.error("youtube ladder exhausted: %s", summary)
    auth_like = any(
        isinstance(exc, YouTubeCookiesError) or _is_youtube_cookies_error(exc)
        for _, _, exc in all_failures
    )
    if auth_like:
        if cookies_file:
            raise YouTubeCookiesError("YouTube still blocked this download after refreshing the login.")
        raise YouTubeCookiesError("YouTube asked for a login, and Chrome isn't signed in.")
    raise VodError("The download failed.")


PYTUBEFIX_CLIENTS = ("ANDROID", "MWEB", "WEB", "IOS", "TV")


def _pytubefix_download(
    url: str,
    time_range: TimeRange,
    output_path: Path,
    job: Job,
    segment_index: int,
) -> None:
    """Cookie-free fallback: pytubefix (its own InnerTube client, no cookies).

    Fetches the best progressive (muxed) stream — usually 360p — then trims locally.
    """
    try:
        from pytubefix import YouTube
    except ImportError as exc:
        raise VodError("pytubefix is not installed (pip install pytubefix)") from exc

    title = job.segments[segment_index].title
    work_dir = output_path.parent
    token = uuid.uuid4().hex[:8]
    full_name = f".{output_path.stem}.{token}.ptf.mp4"
    full_path = work_dir / full_name
    errors: list[str] = []

    def on_progress(_stream, _chunk, bytes_remaining: int) -> None:
        job.raise_if_cancelled()
        total = on_progress.total or 1
        percent = 100.0 * (total - bytes_remaining) / total
        _emit_progress(job, segment_index, min(percent * 0.8, 80.0), f"Downloading {title} — {int(percent)}%")

    on_progress.total = 0  # type: ignore[attr-defined]

    try:
        for client in PYTUBEFIX_CLIENTS:
            job.raise_if_cancelled()
            try:
                video = YouTube(url, client=client, on_progress_callback=on_progress)
                stream = (
                    video.streams.filter(progressive=True, file_extension="mp4")
                    .order_by("resolution")
                    .desc()
                    .first()
                )
                if stream is None:
                    raise VodError("no progressive mp4 stream")
                on_progress.total = stream.filesize or 0  # type: ignore[attr-defined]
                log.info(
                    "pytubefix[%s]: downloading itag=%s res=%s size=%s",
                    client, stream.itag, stream.resolution, stream.filesize,
                )
                stream.download(output_path=str(work_dir), filename=full_name)
                if not full_path.is_file() or full_path.stat().st_size == 0:
                    raise VodError("pytubefix produced an empty file")
                break
            except JobCancelled:
                raise
            except Exception as exc:
                log.warning("pytubefix[%s] failed: %s: %s", client, type(exc).__name__, str(exc)[:300])
                errors.append(f"{client}: {type(exc).__name__}: {str(exc)[:120]}")
                full_path.unlink(missing_ok=True)
        else:
            raise VodError("pytubefix failed for every client: " + "; ".join(errors))

        if time_range.is_full_video:
            _finalize_temp_mp4(full_path, output_path, job=job)
            return
        _ffmpeg_clip(
            str(full_path),
            time_range,
            output_path,
            job,
            segment_index,
            reencode=True,
            accurate_seek=True,
        )
    finally:
        full_path.unlink(missing_ok=True)


def _probe_format_duration(path: Path) -> float:
    if not shutil.which("ffprobe"):
        return 0.0
    try:
        result = subprocess.run(
            [
                "ffprobe",
                "-v",
                "error",
                "-show_entries",
                "format=duration",
                "-of",
                "default=noprint_wrappers=1:nokey=1",
                str(path),
            ],
            capture_output=True,
            text=True,
            timeout=30,
        )
    except subprocess.TimeoutExpired:
        return 0.0
    if result.returncode != 0:
        return 0.0
    try:
        return float(result.stdout.strip())
    except ValueError:
        return 0.0


def _download_fragment_file(
    fragment: dict,
    headers: dict[str, str],
    dest: Path,
) -> None:
    request = Request(fragment["url"], headers=headers)
    with urlopen(request, timeout=45) as response, dest.open("wb") as out:
        while True:
            chunk = response.read(1024 * 256)
            if not chunk:
                break
            out.write(chunk)


def _youtube_player_to_media_offset(info: dict) -> float:
    """Offset from YouTube's player timer to the DASH media timeline.

    For some ended livestreams, `release_timestamp` (scheduled/public start) is a
    few seconds after `timestamp` (media epoch). The watch-page timer follows the
    former while fragment PTS follows the latter — without this correction,
    clips land ~10s early.
    """
    release = info.get("release_timestamp")
    stamped = info.get("timestamp")
    if release is None or stamped is None:
        return 0.0
    try:
        delta = float(release) - float(stamped)
    except (TypeError, ValueError):
        return 0.0
    # Ignore absurd gaps; typical slate/schedule skew is a few seconds.
    if abs(delta) > 120:
        return 0.0
    return delta


def _calibrate_dash_fragment_timeline(
    fmt: dict,
    info: dict,
    target_seconds: float,
) -> tuple[float, float, int]:
    """Return (step_seconds, probe_end_seconds, probe_index) near the target.

    YouTube live/post_live DASH fragments carry absolute timestamps. Probing a
    fragment alone reports its absolute end time as format duration — which lets
    us map wall-clock times onto fragment indices far more accurately than
    duration/fragment_count.
    """
    frags = fmt.get("fragments") or []
    n = len(frags)
    duration = float(info.get("duration") or 0)
    if n < 2 or duration <= 0:
        step = duration / max(n, 1) or 5.0
        return step, step, 0

    headers = {
        **_http_headers_from_info(info),
        **{
            str(k): str(v)
            for k, v in (fmt.get("http_headers") or {}).items()
        },
    }
    rough = max(0, min(n - 2, int(target_seconds * n / duration)))

    with tempfile.TemporaryDirectory(prefix="dash-cal-") as tmp:
        tmpdir = Path(tmp)
        ends: dict[int, float] = {}
        for index in (rough, rough + 1):
            dest = tmpdir / f"f{index}.mp4"
            _download_fragment_file(frags[index], headers, dest)
            ends[index] = _probe_format_duration(dest)

    step = ends[rough + 1] - ends[rough]
    if step <= 0.05:
        step = duration / n
    probe_end = ends[rough] if ends[rough] > 0 else (rough + 1) * step
    return step, probe_end, rough


def _slice_fragments_for_range(info: dict, time_range: TimeRange) -> float:
    """Keep only DASH fragments covering the range. Returns slice timeline offset."""
    duration = float(info.get("duration") or 0)
    formats = _iter_media_formats(info)
    if not formats or duration <= 0:
        raise VodError("No DASH fragments available for segment download")

    # Calibrate against the video track when present (more reliable PTS).
    calibrate_fmt = formats[0]
    for fmt in formats:
        if fmt.get("vcodec") not in {None, "none"}:
            calibrate_fmt = fmt
            break

    step, probe_end, probe_index = _calibrate_dash_fragment_timeline(
        calibrate_fmt, info, time_range.start_seconds
    )
    probe_frags = calibrate_fmt.get("fragments") or []
    if not probe_frags:
        raise VodError("No DASH fragments available for segment download")

    def abs_end(index: int) -> float:
        return probe_end + (index - probe_index) * step

    def abs_start(index: int) -> float:
        if index <= 0:
            return 0.0
        return abs_end(index) - step

    n = len(probe_frags)
    start_idx = 0
    for index in range(n):
        if abs_end(index) > time_range.start_seconds:
            start_idx = index
            break
    end_idx = n - 1
    for index in range(start_idx, n):
        if abs_end(index) >= time_range.end_seconds:
            end_idx = index
            break

    # One-fragment pad so the precise trim has surrounding media.
    start_idx = max(0, start_idx - 1)
    end_idx = min(n - 1, end_idx + 1)
    slice_offset = abs_start(start_idx)

    for fmt in formats:
        frags = fmt.get("fragments") or []
        if not frags:
            raise VodError("No DASH fragments available for segment download")
        # Keep A/V fragment lists aligned on the calibrated indices.
        last = min(end_idx, len(frags) - 1)
        first = min(start_idx, last)
        fmt["fragments"] = frags[first : last + 1]
        fmt["is_live"] = False
        fmt.pop("manifest_url", None)

    return float(slice_offset)


def _ytdlp_sidx_byte_range(
    url: str,
    platform: Platform,
    time_range: TimeRange,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    playlist_index: int | None = None,
) -> None:
    """Clip HD YouTube DASH by downloading sidx-mapped byte ranges.

    ffmpeg cannot open these googlevideo URLs (unbounded GET → 403). yt-dlp's
    HTTP downloader can, once `available_at` has elapsed, as long as the URL
    carries an n-sig (web_embedded). android_vr HD is throttled after ~30MB.
    """
    title = job.segments[segment_index].title
    ydl_opts = {
        **_base_ydl_opts(platform, playlist_index=playlist_index, is_live=False),
        "skip_download": True,
        "format": YOUTUBE_FORMAT,
    }
    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
            if not info:
                raise VodError("Could not fetch video metadata")
            if playlist_index is not None and info.get("_type") == "playlist":
                entries = [e for e in (info.get("entries") or []) if e]
                if not entries:
                    raise VodError("Could not fetch video metadata")
                info = entries[0]
            formats = [
                fmt
                for fmt in _iter_media_formats(info)
                if fmt.get("url") and not _is_storyboard_format(fmt)
            ]
            formats.sort(
                key=lambda fmt: 0 if fmt.get("vcodec") not in {None, "none"} else 1
            )
            if not formats:
                raise VodError("No downloadable YouTube formats")
            if not any(_youtube_url_has_nsig(str(fmt.get("url") or "")) for fmt in formats):
                raise VodError("YouTube HD URLs are missing n-sig; cannot byte-range")
            _emit_progress(
                job,
                segment_index,
                2.0,
                f"Downloading {title} — indexing…",
            )
            with tempfile.TemporaryDirectory(prefix="sidx-") as tmp:
                tmpdir = Path(tmp)
                tracks: list[Path] = []
                first_time = 0.0
                for index, fmt in enumerate(formats[:2]):
                    assembled, track_start = _sidx_init_and_span(
                        ydl,
                        fmt,
                        tmpdir,
                        f"t{index}",
                        time_range,
                    )
                    tracks.append(assembled)
                    if fmt.get("vcodec") not in {None, "none"} or index == 0:
                        first_time = track_start
                    _emit_progress(
                        job,
                        segment_index,
                        10.0 + (70.0 * (index + 1) / max(len(formats[:2]), 1)),
                        f"Downloading {title} — {'audio' if index else 'video'}…",
                    )
                relative_start = max(0.0, time_range.start_seconds - first_time)
                relative_range = TimeRange(
                    start_seconds=relative_start,
                    end_seconds=relative_start + time_range.duration_seconds,
                )
                _ffmpeg_clip(
                    [str(path) for path in tracks],
                    relative_range,
                    output_path,
                    job,
                    segment_index,
                )
    except VodError:
        raise
    except Exception as exc:
        raise _wrap_platform_error(exc, platform) from exc


def _ytdlp_dash_fragment_range(
    url: str,
    platform: Platform,
    time_range: TimeRange,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    playlist_index: int | None = None,
) -> None:
    """Download only the DASH fragments for a time range, then trim precisely.

    Required for YouTube post_live / ended-livestream DASH (hang=1), where ffmpeg
    -ss on the videoplayback URL blocks forever and download_ranges does the same.
    """
    title = job.segments[segment_index].title
    slice_base = output_path.parent / f".{output_path.stem}.{uuid.uuid4().hex[:8]}.slice.mp4"
    _cleanup_ytdlp_outputs(slice_base)

    ydl_opts = {
        **_base_ydl_opts(platform, playlist_index=playlist_index, is_live=False),
        "outtmpl": _ytdlp_outtmpl(slice_base),
        "progress_hooks": [_ytdlp_progress_hook(job, segment_index, title)],
        # Prefer separate A/V so fragment lists are available for slicing.
        "format": (
            "bv*[ext=mp4][vcodec^=avc1]+ba[ext=m4a]/"
            "bv*+ba/b"
        ),
    }

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            info = ydl.extract_info(url, download=False)
            if not info or not _info_has_dash_fragments(info):
                raise VodError("Stream has no DASH fragments to slice")
            _emit_progress(
                job,
                segment_index,
                2.0,
                f"Downloading {title} — calibrating timeline…",
            )
            # Map watch-page timestamps onto the DASH PTS timeline.
            media_offset = _youtube_player_to_media_offset(info)
            media_range = TimeRange(
                start_seconds=max(0.0, time_range.start_seconds + media_offset),
                end_seconds=max(
                    0.0, time_range.end_seconds + media_offset
                ),
            )
            if media_offset:
                duration = float(info.get("duration") or 0)
                if duration > 0:
                    media_range = TimeRange(
                        start_seconds=min(media_range.start_seconds, max(0.0, duration - 0.1)),
                        end_seconds=min(media_range.end_seconds, duration),
                    )
            slice_offset = _slice_fragments_for_range(info, media_range)
            _emit_progress(
                job,
                segment_index,
                5.0,
                f"Downloading {title} — fragments…",
            )
            ydl.process_info(info)
    except VodError:
        _cleanup_ytdlp_outputs(slice_base)
        raise
    except Exception as exc:
        _cleanup_ytdlp_outputs(slice_base)
        raise _wrap_platform_error(exc, platform) from exc

    try:
        downloaded = _locate_ytdlp_output(slice_base)
        relative_start = max(0.0, media_range.start_seconds - slice_offset)
        relative_range = TimeRange(
            start_seconds=relative_start,
            end_seconds=relative_start + time_range.duration_seconds,
        )
        # Assembled DASH fragments have keyframes only on ~5s boundaries.
        # Stream-copy seeks snap to the wrong keyframe (or the slice start),
        # which shows up as ~5–10s early vs the YouTube timer. Re-encode the
        # short trim so -ss is frame-accurate.
        _ffmpeg_clip(
            str(downloaded),
            relative_range,
            output_path,
            job,
            segment_index,
            timeout_seconds=180,
            accurate_seek=True,
            reencode=True,
        )
    finally:
        _cleanup_ytdlp_outputs(slice_base)
        for path in output_path.parent.glob(f".{output_path.stem}.slice.*"):
            path.unlink(missing_ok=True)


def _ytdlp_download(
    url: str,
    platform: Platform,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    time_range: TimeRange | None = None,
    extra_ydl_opts: dict | None = None,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> None:
    title = job.segments[segment_index].title
    temp_mp4 = _temp_mp4_path(output_path)

    ydl_opts = {
        **_base_ydl_opts(
            platform, playlist_index=playlist_index, is_live=is_live
        ),
        "outtmpl": _ytdlp_outtmpl(temp_mp4),
        "progress_hooks": [_ytdlp_progress_hook(job, segment_index, title)],
    }
    if time_range is not None:
        # download_ranges drives ffmpeg as an external downloader — often fails
        # on YouTube live / signed URLs (exit 251). Prefer _ffmpeg_clip_via_ydl.
        ydl_opts["download_ranges"] = download_range_func(
            None,
            [(time_range.start_seconds, time_range.end_seconds)],
        )
        ydl_opts["force_keyframes_at_cuts"] = True
    if extra_ydl_opts:
        ydl_opts.update(extra_ydl_opts)

    try:
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
    except Exception as exc:
        _cleanup_ytdlp_outputs(temp_mp4)
        raise _wrap_platform_error(exc, platform) from exc

    _finalize_ytdlp_output(temp_mp4, output_path, job=job)


def _ytdlp_full_then_ffmpeg_clip(
    url: str,
    platform: Platform,
    time_range: TimeRange,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> None:
    temp_dir = output_path.parent
    token = uuid.uuid4().hex[:8]
    temp_full_base = temp_dir / f".{output_path.stem}.{token}.full.mp4"
    title = job.segments[segment_index].title

    try:
        ydl_opts = {
            **_base_ydl_opts(
                platform, playlist_index=playlist_index, is_live=is_live
            ),
            "outtmpl": str(temp_dir / f".{output_path.stem}.{token}.full.%(ext)s"),
            "progress_hooks": [_ytdlp_progress_hook(job, segment_index, title)],
        }
        with yt_dlp.YoutubeDL(ydl_opts) as ydl:
            ydl.download([url])
        downloaded = _locate_ytdlp_output(temp_full_base)
        _ffmpeg_clip(
            str(downloaded),
            time_range,
            output_path,
            job,
            segment_index,
        )
    finally:
        for path in temp_dir.glob(f".{output_path.stem}.{token}.full.*"):
            path.unlink(missing_ok=True)


def download_segment(
    url: str,
    platform: Platform,
    time_range: TimeRange,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    is_clip: bool = False,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> Path:
    title = job.segments[segment_index].title
    job.raise_if_cancelled()
    if output_path.is_file() and output_path.stat().st_size > 0:
        _emit_progress(job, segment_index, 100.0, f"Saved {output_path.name}")
        return output_path
    _emit_progress(job, segment_index, 0.0, f"Downloading {title} — 0%")

    # yt-dlp wants the status URL; playlist_items selects which video.
    download_url = url
    if platform == "twitter":
        parsed = _parse_twitter_status(url)
        if parsed:
            download_url = _twitter_ydl_url(parsed[0])
            if playlist_index is None:
                playlist_index = parsed[1]

    # Refresh live/duration from the source so strategies stay accurate even if
    # the client cache is stale.
    info: dict | None = None
    is_post_live = False
    has_dash_fragments = False
    source_duration = 0.0
    try:
        info = _extract_info(
            download_url, platform, playlist_index=playlist_index
        )
        if _info_is_live(info):
            is_live = True
        is_post_live = _info_is_post_live(info)
        source_duration = float(info.get("duration") or 0)
        has_dash_fragments = _info_has_dash_fragments(info)
    except YouTubeCookiesError as exc:
        if platform != "youtube":
            raise
        # Metadata failed with and without cookies; the download ladder below
        # still has cookie-free fallbacks to try before the user is asked.
        log.warning("metadata lookup rejected (%s); continuing into download ladder", str(exc)[:200])
    except VodError:
        pass

    strategies: list[tuple[str, Callable[[], None]]]

    if is_live and time_range.is_full_video:
        raise VodError(
            "This is a live stream. Provide start and end timestamps to capture "
            "a segment from the live/DVR window — a full live download has no end."
        )

    if is_clip and not time_range.is_full_video:
        # Platform clips are already short; grab the whole clip and trim.
        strategies = [
            (
                "download clip + trim",
                lambda: _ytdlp_full_then_ffmpeg_clip(
                    download_url,
                    platform,
                    time_range,
                    output_path,
                    job,
                    segment_index,
                    playlist_index=playlist_index,
                    is_live=is_live,
                ),
            ),
            (
                "ffmpeg clip",
                lambda: _ffmpeg_clip_via_ydl(
                    download_url,
                    platform,
                    time_range,
                    output_path,
                    job,
                    segment_index,
                    playlist_index=playlist_index,
                    is_live=is_live,
                ),
            ),
        ]
    elif is_live:
        # Live: cut HLS directly. Avoid yt-dlp download_ranges (ffmpeg 251) and
        # never fall back to downloading the endless stream.
        live_media: dict[str, tuple[list[str], dict[str, str]]] = {}

        def get_live_media() -> tuple[list[str], dict[str, str]]:
            if "media" not in live_media:
                live_media["media"] = _extract_media_inputs(
                    download_url,
                    platform,
                    playlist_index=playlist_index,
                    is_live=True,
                    format_selector=(
                        YOUTUBE_LIVE_FORMAT if platform == "youtube" else None
                    ),
                )
            return live_media["media"]

        strategies = [
            (
                "ffmpeg live segment",
                lambda: _ffmpeg_clip_via_ydl(
                    download_url,
                    platform,
                    time_range,
                    output_path,
                    job,
                    segment_index,
                    playlist_index=playlist_index,
                    is_live=True,
                ),
            ),
            (
                "ffmpeg live segment (re-encode)",
                lambda: _ffmpeg_clip(
                    get_live_media()[0],
                    time_range,
                    output_path,
                    job,
                    segment_index,
                    reencode=True,
                    headers=get_live_media()[1],
                ),
            ),
        ]
    elif time_range.is_full_video:
        strategies = [
            (
                "yt-dlp",
                lambda: _ytdlp_download(
                    download_url,
                    platform,
                    output_path,
                    job,
                    segment_index,
                    playlist_index=playlist_index,
                    is_live=is_live,
                ),
            ),
            (
                "yt-dlp (any format)",
                lambda: _ytdlp_download(
                    download_url,
                    platform,
                    output_path,
                    job,
                    segment_index,
                    extra_ydl_opts={
                        "format": "bv*+ba/b",
                        "merge_output_format": "mp4",
                    },
                    playlist_index=playlist_index,
                    is_live=is_live,
                ),
            ),
            (
                "ffmpeg stream",
                lambda: _ffmpeg_full_via_ydl(
                    download_url,
                    platform,
                    output_path,
                    job,
                    segment_index,
                    playlist_index=playlist_index,
                    is_live=is_live,
                ),
            ),
        ]
    elif platform == "youtube":
        # True post_live DASH (hang=1) cannot be ffmpeg-seeked — slice fragments.
        # Former livestreams that YouTube has already processed (`was_live`,
        # HTTPS, no fragment lists) are normal VODs and must use ranged ffmpeg /
        # yt-dlp. video-scraper used the same post_live gate; that wrongly
        # skipped every fallback once the VOD finished processing.
        strategies = []
        if has_dash_fragments:
            strategies.append(
                (
                    "dash fragment slice",
                    lambda: _ytdlp_dash_fragment_range(
                        download_url,
                        platform,
                        time_range,
                        output_path,
                        job,
                        segment_index,
                        playlist_index=playlist_index,
                    ),
                )
            )
        hang_risk = is_post_live and has_dash_fragments
        if not hang_risk:
            strategies.extend(
                [
                    (
                        "sidx byte range",
                        lambda: _ytdlp_sidx_byte_range(
                            download_url,
                            platform,
                            time_range,
                            output_path,
                            job,
                            segment_index,
                            playlist_index=playlist_index,
                        ),
                    ),
                    (
                        "yt-dlp segment",
                        lambda: _ytdlp_download(
                            download_url,
                            platform,
                            output_path,
                            job,
                            segment_index,
                            time_range=time_range,
                            playlist_index=playlist_index,
                            is_live=False,
                        ),
                    ),
                    (
                        "yt-dlp segment (any format)",
                        lambda: _ytdlp_download(
                            download_url,
                            platform,
                            output_path,
                            job,
                            segment_index,
                            time_range=time_range,
                            extra_ydl_opts={
                                "format": "bv*+ba/b",
                                "merge_output_format": "mp4",
                            },
                            playlist_index=playlist_index,
                            is_live=False,
                        ),
                    ),
                    # Last resort: muxed itag 18 is only 360p, so try it after
                    # every HD strategy has failed.
                    (
                        "ffmpeg segment (360p fallback)",
                        lambda: _ffmpeg_clip_via_ydl(
                            download_url,
                            platform,
                            time_range,
                            output_path,
                            job,
                            segment_index,
                            playlist_index=playlist_index,
                            is_live=False,
                        ),
                    ),
                ]
            )
            if source_duration and source_duration <= FULL_DOWNLOAD_FALLBACK_MAX_SECONDS:
                strategies.append(
                    (
                        "full download + trim",
                        lambda: _ytdlp_full_then_ffmpeg_clip(
                            download_url,
                            platform,
                            time_range,
                            output_path,
                            job,
                            segment_index,
                            playlist_index=playlist_index,
                            is_live=False,
                        ),
                    )
                )
    else:
        media_holder: dict[str, tuple[list[str], dict[str, str]]] = {}

        def get_media() -> tuple[list[str], dict[str, str]]:
            if "media" not in media_holder:
                media_holder["media"] = _extract_media_inputs(
                    download_url,
                    platform,
                    playlist_index=playlist_index,
                    is_live=is_live,
                )
            return media_holder["media"]

        strategies = [
            (
                "yt-dlp segment",
                lambda: _ytdlp_download(
                    download_url,
                    platform,
                    output_path,
                    job,
                    segment_index,
                    time_range=time_range,
                    playlist_index=playlist_index,
                    is_live=is_live,
                ),
            ),
            (
                "ffmpeg clip",
                lambda: _ffmpeg_clip(
                    get_media()[0],
                    time_range,
                    output_path,
                    job,
                    segment_index,
                    headers=get_media()[1],
                ),
            ),
            (
                "ffmpeg clip (re-encode)",
                lambda: _ffmpeg_clip(
                    get_media()[0],
                    time_range,
                    output_path,
                    job,
                    segment_index,
                    reencode=True,
                    headers=get_media()[1],
                ),
            ),
        ]

    fallbacks: list[tuple[str, Callable[[], None]]] | None = None
    if platform == "youtube" and not is_live:
        fallbacks = [
            (
                "pytubefix (no cookies)",
                lambda: _pytubefix_download(
                    download_url, time_range, output_path, job, segment_index
                ),
            )
        ]
    _try_download_strategies(
        job, segment_index, title, platform, strategies, cookie_free_fallbacks=fallbacks
    )

    _emit_progress(
        job,
        segment_index,
        100.0,
        f"Processing {title}…",
    )
    return output_path


def _ffmpeg_full_via_ydl(
    url: str,
    platform: Platform,
    output_path: Path,
    job: Job,
    segment_index: int,
    *,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> None:
    inputs, headers = _extract_media_inputs(
        url,
        platform,
        playlist_index=playlist_index,
        is_live=is_live,
        format_selector=(
            YOUTUBE_FFMPEG_FORMAT
            if platform == "youtube" and not is_live
            else None
        ),
    )
    _ffmpeg_download_full(
        inputs[0],
        output_path,
        job,
        segment_index,
        headers=headers,
    )


def run_download_job(
    job_id: str,
    url: str,
    platform: Platform,
    segments: list[tuple[str, TimeRange, str]],
    is_clip: bool = False,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> None:
    job = job_store.get(job_id)
    if not job:
        return

    job.status = JobStatus.RUNNING
    completed: list[str] = []

    try:
        with encode_gate.hold(job):
            _run_download_job_body(
                job,
                url,
                platform,
                segments,
                is_clip=is_clip,
                playlist_index=playlist_index,
                is_live=is_live,
                completed=completed,
            )
        job.status = JobStatus.DONE
        job.push_event(
            "job_done",
            {"completed": completed, "total": len(segments)},
        )
    except JobCancelled:
        job.cancel()
    except Exception as exc:
        job.status = JobStatus.ERROR
        job.error = str(exc)
        job.push_event("job_done", {"completed": completed, "error": str(exc)})


def _run_download_job_body(
    job: Job,
    url: str,
    platform: Platform,
    segments: list[tuple[str, TimeRange, str]],
    *,
    is_clip: bool,
    playlist_index: int | None,
    is_live: bool,
    completed: list[str],
) -> None:
    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)

    for index, (title, time_range, fmt) in enumerate(segments):
        job.raise_if_cancelled()
        seg = job.segments[index]
        seg.status = "downloading"
        seg.percent = 0.0
        job.push_event("segment_start", {"index": index, "title": title})

        output_path = resolve_output_path(title, fmt)
        try:
            final_path = download_segment(
                url,
                platform,
                time_range,
                output_path,
                job,
                index,
                is_clip=is_clip,
                playlist_index=playlist_index,
                is_live=is_live,
            )
            seg.status = "done"
            seg.percent = 100.0
            seg.file_path = str(final_path)
            seg.status_text = f"Saved {final_path.name}"
            completed.append(str(final_path))
            job.push_event(
                "segment_done",
                {"index": index, "file_path": str(final_path)},
            )
        except JobCancelled:
            raise
        except Exception as exc:
            if isinstance(exc, YouTubeCookiesError):
                message = str(exc)
                cookies_required = True
            else:
                message = _friendly_download_error(exc, platform)
                # The ladder already decided whether this is an auth problem
                # (it raises YouTubeCookiesError); don't re-guess from the text.
                cookies_required = False
            log.error("segment %s failed (cookies_required=%s): %s", index, cookies_required, message[:500])
            seg.status = "error"
            seg.error = message
            seg.status_text = message
            job.push_event(
                "segment_error",
                {
                    "index": index,
                    "message": message,
                    "cookies_required": cookies_required,
                },
            )


def start_download_job(
    url: str,
    platform: Platform,
    segments: list[tuple[str, TimeRange, str]],
    is_clip: bool = False,
    playlist_index: int | None = None,
    is_live: bool = False,
) -> Job:
    titles = [title for title, _, _ in segments]
    job = job_store.create(url, titles)
    thread = threading.Thread(
        target=run_download_job,
        args=(job.job_id, url, platform, segments, is_clip, playlist_index, is_live),
        daemon=True,
    )
    thread.start()
    return job
