"""Metadata, archive listing, and set detection for bracket VODs.

The matcher lives in server/bracketVods.mjs. A recording is read with Ultimate
VOD Studio when that checkout is installed. The low-resolution frame sampler
(ffmpeg and scripts/ocr-bands.swift) is the fallback.

    python -m server.vods.bracket_scan --meta-only URL
    python -m server.vods.bracket_scan --list URL
    python -m server.vods.bracket_scan --scan URL --interval 20 --work-dir DIR

One JSON object is written to stdout. Progress is `status<TAB>message` on stderr.
"""

from __future__ import annotations

import argparse
import json
import re
import shutil
import subprocess
import sys
from pathlib import Path

from server.localstore import PROJECT_ROOT, SCRATCH_DIR
from server.vods.downloader import _acquire_youtube_cookies, _is_youtube_cookies_error
from server.vods.studio import StudioError, analyze_video, prepare_studio, studio_available

SCAN_ROOT = SCRATCH_DIR / "bracket-vods"
FRAME_FILTER = (
    "fps=1/{interval},"
    "split[t][b];"
    "[t]crop=iw:trunc(ih*0.20/2)*2:0:0[top];"
    "[b]crop=iw:trunc(ih*0.12/2)*2:0:ih-trunc(ih*0.12/2)*2[bot];"
    "[top][bot]vstack"
)
DOWNLOAD_FORMAT = (
    "bv*[height<=480][ext=mp4]/bv*[height<=480]/b[height<=480]/"
    "wv*[height<=480]/worst[height<=480]/worst"
)
STUDIO_FORMAT = (
    "bv*[height<=720][ext=mp4]/bv*[height<=720]/b[height<=720]/"
    "bv*[height<=480][ext=mp4]/b[height<=480]/worst"
)


def status(message: str) -> None:
    print(f"status\t{message}", file=sys.stderr, flush=True)


def emit(payload: dict) -> None:
    json.dump(payload, sys.stdout, ensure_ascii=False)
    sys.stdout.write("\n")


def _ytdlp_argv(args: list[str], *, cookies: str | None, extra: list[str]) -> list[str]:
    command = [sys.executable, "-m", "yt_dlp", "--no-warnings", "--no-cache-dir"]
    command.extend(extra)
    if cookies:
        command.extend(["--cookies", cookies])
    command.extend(args)
    return command


def is_youtube_target(args: list[str]) -> bool:
    for arg in reversed(args):
        if arg.startswith("http://") or arg.startswith("https://"):
            lowered = arg.lower()
            return "youtube.com" in lowered or "youtu.be" in lowered
    return False


def process_text(result: subprocess.CompletedProcess[str]) -> str:
    return f"{result.stderr or ''}\n{result.stdout or ''}"


def plain_failure(result: subprocess.CompletedProcess[str]) -> str:
    text = (result.stderr or result.stdout or "").strip()
    for line in reversed(text.splitlines()):
        stripped = line.strip()
        if stripped.startswith("ERROR:"):
            return public_lookup_error(stripped.removeprefix("ERROR:").strip())
    if text:
        return public_lookup_error(text.splitlines()[-1].strip())
    return "The lookup failed."


def public_lookup_error(text: str) -> str:
    """One sentence for the tournament panel. The raw yt-dlp line stays in the log."""
    lowered = text.lower()
    if "does not have a streams tab" in lowered or "does not have a videos tab" in lowered:
        return "That channel has no public recordings."
    youtube = "youtube" in lowered or "youtu.be" in lowered
    if "404" in lowered or "does not exist" in lowered or "not found" in lowered:
        if youtube:
            return "YouTube has no page at that address."
        return "That page was not found."
    if "timed out" in lowered:
        return "The lookup took too long."
    if "private video" in lowered or "members only" in lowered or "members-only" in lowered:
        return "That video is private."
    if "unavailable" in lowered:
        return "That video is unavailable."
    if "sign in" in lowered or "not a bot" in lowered or "skip=authcheck" in lowered or (youtube and "403" in lowered):
        return "YouTube blocked the lookup."
    if "403" in lowered or "forbidden" in lowered:
        return "The lookup was refused."
    cleaned = re.sub(r"\s*\(caused by[\s\S]*$", "", text).strip()
    cleaned = re.sub(r"\[youtube(?::\w+)?\]\s*", "", cleaned, flags=re.IGNORECASE).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    if not cleaned:
        return "The lookup failed."
    if len(cleaned) > 140:
        return cleaned[:137].rstrip() + "…"
    return cleaned


def needs_youtube_cookies(text: str) -> bool:
    return _is_youtube_cookies_error(Exception(text))


COOKIES_REJECTED = "YouTube still blocked this after refreshing the login."
COOKIES_UNAVAILABLE = "YouTube asked for a login, and Chrome isn't signed in."


def invoke_ytdlp(
    args: list[str],
    *,
    cookies: str | None,
    extra: list[str],
    timeout: float,
) -> subprocess.CompletedProcess[str]:
    try:
        return subprocess.run(
            _ytdlp_argv(args, cookies=cookies, extra=extra),
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            timeout=timeout,
            check=False,
        )
    except subprocess.TimeoutExpired as err:
        raise SystemExit(f"yt-dlp timed out after {int(timeout)}s") from err


def run_with_cookie_retry(
    args: list[str],
    timeout: float,
    *,
    invoke=invoke_ytdlp,
    acquire=_acquire_youtube_cookies,
    status_fn=status,
) -> subprocess.CompletedProcess[str]:
    """Try the lookup, and on a YouTube login block export browser cookies and try once more.

    A public channel page is attempted without cookies first. Cookies are read from
    the local browser only after YouTube refuses that attempt, then the same lookup
    runs again. The authcheck guard is skipped only after that refreshed jar still
    cannot load the channel HTML.
    """
    result = invoke(args, cookies=None, extra=[], timeout=timeout)
    if result.returncode == 0 or not is_youtube_target(args):
        if result.returncode != 0:
            raise SystemExit(plain_failure(result))
        return result
    if not needs_youtube_cookies(process_text(result)):
        raise SystemExit(plain_failure(result))

    status_fn("Refreshing the YouTube login…")
    cookies = acquire()
    if not cookies:
        raise SystemExit(COOKIES_UNAVAILABLE)
    retried = invoke(args, cookies=cookies, extra=[], timeout=timeout)
    if retried.returncode == 0:
        return retried
    if "skip=authcheck" in process_text(retried).lower():
        status_fn("Trying the channel again…")
        skipped = invoke(
            args,
            cookies=cookies,
            extra=["--extractor-args", "youtubetab:skip=authcheck"],
            timeout=timeout,
        )
        if skipped.returncode == 0:
            return skipped
        raise SystemExit(COOKIES_REJECTED)
    if needs_youtube_cookies(process_text(retried)):
        raise SystemExit(COOKIES_REJECTED)
    raise SystemExit(plain_failure(retried))


def run_ytdlp(args: list[str], timeout: float) -> subprocess.CompletedProcess[str]:
    return run_with_cookie_retry(args, timeout)


def fail_ytdlp(result: subprocess.CompletedProcess[str]) -> None:
    raise SystemExit(plain_failure(result))


def load_info(url: str, *, playlist: bool, timeout: float) -> dict:
    args = ["--dump-single-json", "--skip-download", "--no-download"]
    if playlist:
        args.extend(["--flat-playlist", "--playlist-end", "8"])
    else:
        args.append("--no-playlist")
    args.append(url)
    result = run_ytdlp(args, timeout)
    if result.returncode != 0:
        fail_ytdlp(result)
    try:
        data = json.loads(result.stdout)
    except json.JSONDecodeError as err:
        raise SystemExit(f"yt-dlp returned no JSON for {url}") from err
    if not isinstance(data, dict):
        raise SystemExit(f"yt-dlp returned an unexpected payload for {url}")
    return data


def watch_url(entry: dict) -> str:
    for key in ("url", "webpage_url", "original_url"):
        value = str(entry.get(key) or "")
        if value.startswith("http"):
            return value
    video_id = str(entry.get("id") or "")
    extractor = str(entry.get("ie_key") or entry.get("extractor_key") or entry.get("extractor") or "")
    if video_id.isdigit() or extractor.lower().startswith("twitch"):
        if video_id.startswith("v") and video_id[1:].isdigit():
            video_id = video_id[1:]
        if video_id.isdigit():
            return f"https://www.twitch.tv/videos/{video_id}"
    if re.fullmatch(r"[\w-]{11}", video_id):
        return f"https://www.youtube.com/watch?v={video_id}"
    return ""


def chapter_rows(info: dict) -> list[dict]:
    rows = []
    for chapter in info.get("chapters") or []:
        if not isinstance(chapter, dict):
            continue
        title = str(chapter.get("title") or "").strip()
        start = chapter.get("start_time")
        if not title or start is None:
            continue
        end = chapter.get("end_time")
        rows.append(
            {
                "start_time": float(start),
                "end_time": None if end is None else float(end),
                "title": title,
            }
        )
    return rows


def meta_payload(info: dict, fallback_url: str) -> dict:
    timestamp = info.get("timestamp") or info.get("release_timestamp") or 0
    return {
        "id": str(info.get("id") or ""),
        "title": str(info.get("title") or ""),
        "url": str(info.get("webpage_url") or fallback_url),
        "description": str(info.get("description") or ""),
        "duration": float(info.get("duration") or 0),
        "timestamp": float(timestamp or 0),
        "release_timestamp": float(info.get("release_timestamp") or 0),
        "chapters": chapter_rows(info),
    }


def list_payload(info: dict) -> dict:
    entries = []
    for entry in info.get("entries") or []:
        if not isinstance(entry, dict):
            continue
        url = watch_url(entry)
        if not url:
            continue
        timestamp = entry.get("timestamp") or entry.get("release_timestamp") or 0
        entries.append(
            {
                "id": str(entry.get("id") or ""),
                "title": str(entry.get("title") or ""),
                "url": url,
                "timestamp": float(timestamp or 0),
                "duration": float(entry.get("duration") or 0),
            }
        )
    return {"entries": entries}


def safe_key(url: str, info_id: str) -> str:
    raw = info_id or url
    cleaned = re.sub(r"[^A-Za-z0-9_-]+", "_", raw).strip("_")
    return (cleaned or "video")[:80]


def frames_from_ocr(text: str, interval: int) -> list[dict]:
    frames = []
    for line in text.splitlines():
        if "\t" not in line:
            continue
        name, body = line.split("\t", 1)
        digits = re.search(r"(\d+)", name)
        if not digits:
            continue
        index = int(digits.group(1))
        frames.append({"t": (index - 1) * interval, "text": body.strip()})
    return frames


def ensure_ocr(work: Path) -> Path:
    source = PROJECT_ROOT / "scripts" / "ocr-bands.swift"
    binary = work / "ocr-bands"
    if not source.is_file():
        raise SystemExit(f"missing OCR helper: {source}")
    if not shutil.which("swiftc"):
        raise SystemExit("swiftc is not installed, so stream frames cannot be read")
    if not binary.exists() or binary.stat().st_mtime < source.stat().st_mtime:
        status("Compiling the tag reader…")
        result = subprocess.run(
            ["swiftc", "-O", "-o", str(binary), str(source)],
            text=True,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            check=False,
        )
        if result.returncode != 0:
            raise SystemExit(result.stdout.strip() or "swiftc failed")
    return binary


def _stream_download(
    url: str,
    partial: Path,
    *,
    cookies: str | None,
    extra: list[str],
    format_spec: str,
) -> tuple[int, str]:
    process = subprocess.Popen(
        _ytdlp_argv(
            [
                "--newline",
                "--progress",
                "--no-playlist",
                "-f",
                format_spec,
                "--merge-output-format",
                "mp4",
                "-o",
                str(partial),
                url,
            ],
            cookies=cookies,
            extra=extra,
        ),
        text=True,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.PIPE,
    )
    last_bucket = -1
    tail: list[str] = []
    assert process.stderr is not None
    for line in process.stderr:
        tail.append(line)
        if len(tail) > 40:
            del tail[:-40]
        match = re.search(r"(\d+(?:\.\d+)?)%", line)
        if not match:
            continue
        bucket = int(float(match.group(1)) // 5)
        if bucket != last_bucket:
            last_bucket = bucket
            status(f"Downloading the recording ({match.group(1)}%)")
    return process.wait(), "".join(tail)


def download_video(url: str, dest: Path, format_spec: str = DOWNLOAD_FORMAT) -> None:
    if dest.is_file() and dest.stat().st_size > 50_000 and not list(dest.parent.glob(dest.name + "*.part")):
        status("Using the recording already on disk")
        return
    if not shutil.which("ffmpeg"):
        raise SystemExit("ffmpeg is not installed, so the recording cannot be sampled")
    status(
        "Downloading a low-resolution copy of the recording"
        if format_spec == DOWNLOAD_FORMAT
        else "Downloading the recording"
    )
    dest.parent.mkdir(parents=True, exist_ok=True)
    partial = dest.with_suffix(".part.mp4")
    if partial.exists():
        partial.unlink()

    code, text = _stream_download(url, partial, cookies=None, extra=[], format_spec=format_spec)
    retried = False
    if (code != 0 or not partial.is_file()) and is_youtube_target([url]) and needs_youtube_cookies(text):
        if partial.exists():
            partial.unlink()
        status("Refreshing the YouTube login…")
        cookies = _acquire_youtube_cookies()
        if not cookies:
            raise SystemExit(COOKIES_UNAVAILABLE)
        retried = True
        code, text = _stream_download(url, partial, cookies=cookies, extra=[], format_spec=format_spec)
        if (code != 0 or not partial.is_file()) and "skip=authcheck" in text.lower():
            if partial.exists():
                partial.unlink()
            status("Trying the download again…")
            code, _text = _stream_download(
                url,
                partial,
                cookies=cookies,
                extra=["--extractor-args", "youtubetab:skip=authcheck"],
                format_spec=format_spec,
            )
    if code != 0 or not partial.is_file():
        if partial.exists():
            partial.unlink()
        if retried:
            raise SystemExit(COOKIES_REJECTED)
        raise SystemExit("The recording download failed")
    partial.replace(dest)


def sample_frames(media: Path, frames_dir: Path, interval: int) -> None:
    if frames_dir.exists():
        shutil.rmtree(frames_dir)
    frames_dir.mkdir(parents=True)
    status(f"Sampling a frame every {interval}s")
    result = subprocess.run(
        [
            "ffmpeg",
            "-hide_banner",
            "-loglevel",
            "error",
            "-i",
            str(media),
            "-vf",
            FRAME_FILTER.format(interval=interval),
            "-q:v",
            "3",
            str(frames_dir / "f%05d.jpg"),
        ],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        check=False,
    )
    if result.returncode != 0:
        raise SystemExit(result.stdout.strip() or "ffmpeg could not sample the recording")


def read_frames(frames_dir: Path, work: Path) -> str:
    binary = ensure_ocr(work)
    status("Reading tags off the sampled frames")
    result = subprocess.run(
        [str(binary), str(frames_dir)],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    if result.returncode != 0:
        raise SystemExit(result.stderr.strip() or "tag reader failed")
    return result.stdout


def scan(url: str, interval: int, work: Path) -> dict:
    work.mkdir(parents=True, exist_ok=True)
    info = load_info(url, playlist=False, timeout=180)
    payload = meta_payload(info, url)
    key = safe_key(payload["url"], payload["id"])
    cache_path = work / f"{key}.scan.json"
    if cache_path.is_file():
        try:
            cached = json.loads(cache_path.read_text())
        except json.JSONDecodeError:
            cached = None
        if isinstance(cached, dict) and cached.get("studio") is True and isinstance(cached.get("studioSets"), list):
            status("Using sets read earlier")
            return cached
        if (
            isinstance(cached, dict)
            and not studio_available()
            and cached.get("interval") == interval
            and isinstance(cached.get("frames"), list)
        ):
            status("Using tags read earlier")
            return cached
    prepared = False
    if studio_available():
        try:
            prepare_studio(status)
            prepared = True
        except StudioError as err:
            status(str(err))
    media = work / (f"{key}.studio.mp4" if prepared else f"{key}.mp4")
    frames_dir = work / f"{key}-frames"
    download_video(payload["url"] or url, media, STUDIO_FORMAT if prepared else DOWNLOAD_FORMAT)
    if prepared:
        try:
            payload["studio"] = True
            payload["studioSets"] = analyze_video(media, work / f"{key}-studio", status=status)
            payload["interval"] = interval
            payload["frames"] = []
            cache_path.write_text(json.dumps(payload))
            return payload
        except StudioError as err:
            status(str(err))
            status("Reading tags from sampled frames instead…")
    sample_frames(media, frames_dir, interval)
    payload["interval"] = interval
    payload["frames"] = frames_from_ocr(read_frames(frames_dir, work), interval)
    cache_path.write_text(json.dumps(payload))
    shutil.rmtree(frames_dir, ignore_errors=True)
    return payload


def main() -> None:
    parser = argparse.ArgumentParser(description="Bracket VOD metadata and overlay sampling")
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument("--meta-only", action="store_true")
    mode.add_argument("--list", action="store_true")
    mode.add_argument("--scan", action="store_true")
    parser.add_argument("url")
    parser.add_argument("--interval", type=int, default=20)
    parser.add_argument("--work-dir", default="")
    args = parser.parse_args()
    if args.list:
        emit(list_payload(load_info(args.url, playlist=True, timeout=120)))
        return
    if args.meta_only:
        emit(meta_payload(load_info(args.url, playlist=False, timeout=180), args.url))
        return
    interval = args.interval if args.interval >= 5 else 20
    work = Path(args.work_dir) if args.work_dir else SCAN_ROOT
    emit(scan(args.url, interval, work))


if __name__ == "__main__":
    try:
        main()
    except BrokenPipeError:
        sys.exit(0)
    except SystemExit as err:
        if err.code not in (0, None):
            message = err.code if isinstance(err.code, str) else "The video lookup failed"
            print(f"error\t{message.splitlines()[0][:500]}", file=sys.stderr)
            sys.exit(1)
        raise
