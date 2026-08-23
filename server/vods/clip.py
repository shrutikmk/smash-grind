"""Cut a time range from a local video and store it in the notes media folder."""

from __future__ import annotations

import shutil
import subprocess
from pathlib import Path

from ..localstore import put_media_file
from .downloader import VodError
from .timestamps import TimeRange


def clip_local_file(source: Path, time_range: TimeRange, output_path: Path) -> None:
    if not source.is_file():
        raise VodError("Source video is not on disk")
    if not shutil.which("ffmpeg"):
        raise VodError("ffmpeg is required. Install with: brew install ffmpeg")

    output_path.parent.mkdir(parents=True, exist_ok=True)
    temp = output_path.with_name(f"{output_path.name}.part.mp4")

    # Stream-copy after -ss starts mid-GOP. Players hold the first undecodable
    # video frame (frozen picture) until the next keyframe — often 2–5s on
    # YouTube/Twitch VODs — while audio plays immediately. Always re-encode so
    # the clip begins on a keyframe. Input-side -ss keeps this fast on long
    # VODs; a short output-side pad makes the cut frame-accurate.
    start = time_range.start_seconds
    pad = min(start, 2.0)
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if pad > 0:
        cmd.extend(["-ss", f"{start - pad:.3f}"])
    cmd.extend(["-i", str(source)])
    if start > 0:
        cmd.extend(["-ss", f"{pad:.3f}"])
    cmd.extend(
        [
            "-t",
            f"{time_range.duration_seconds:.3f}",
            "-map",
            "0:v:0",
            "-map",
            "0:a:0?",
            "-c:v",
            "libx264",
            "-preset",
            "veryfast",
            "-crf",
            "23",
            "-pix_fmt",
            "yuv420p",
            "-c:a",
            "aac",
            "-movflags",
            "+faststart",
            str(temp),
        ]
    )
    result = subprocess.run(cmd, capture_output=True, text=True)
    if result.returncode != 0 or not temp.is_file() or temp.stat().st_size == 0:
        temp.unlink(missing_ok=True)
        raise VodError(result.stderr.strip() or "ffmpeg failed to cut clip")
    temp.replace(output_path)


def write_media_mp4(src: Path, name: str) -> dict[str, object]:
    if not src.is_file() or src.stat().st_size == 0:
        raise VodError("Clip file is empty")
    try:
        return put_media_file(src, name=name, mime="video/mp4", kind="clips")
    except ValueError as exc:
        raise VodError(str(exc)) from exc
