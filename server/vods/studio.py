"""Run Ultimate VOD Studio on a local recording and return its set windows.

The studio lives in its own checkout (``ULTIMATE_VOD_STUDIO``, or
``~/projects/ultimate-vod-studio``) and its own uv environment. This module
only shells out to that environment. It does not import torch.

    python -m server.vods.studio VIDEO WORK_DIR

One JSON object, ``{"sets": [...]}``, is written to stdout. Each set has
``start`` and ``end`` in seconds plus the tags the overlay read.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import sys
import threading
from pathlib import Path

GROUP_SCRIPT = Path(__file__).with_name("studio_group.py")
PIPELINE_TIMEOUT = 90 * 60
EXTRACT_TIMEOUT = 30 * 60
SETUP_TIMEOUT = 60 * 60


class StudioError(Exception):
    """A clean sentence safe to show in the tournament portal."""


def studio_root() -> Path | None:
    """The Ultimate VOD Studio checkout, or None when it is not on this machine."""
    raw = os.environ.get("ULTIMATE_VOD_STUDIO", "").strip()
    candidates = []
    if raw:
        candidates.append(Path(raw).expanduser())
    candidates.append(Path.home() / "projects" / "ultimate-vod-studio")
    candidates.append(Path(__file__).resolve().parents[3] / "ultimate-vod-studio")
    seen: set[Path] = set()
    for candidate in candidates:
        try:
            path = candidate.resolve()
        except OSError:
            continue
        if path in seen:
            continue
        seen.add(path)
        if (path / "pyproject.toml").is_file() and (path / "src" / "vodparse").is_dir():
            return path
    return None


def studio_available() -> bool:
    return studio_root() is not None


def uv_bin() -> str:
    found = shutil.which("uv")
    if found:
        return found
    home = Path.home() / ".local" / "bin" / "uv"
    if home.is_file():
        return str(home)
    raise StudioError("Ultimate VOD Studio needs uv, and it is not installed.")


def _names(values) -> list[str]:
    out: list[str] = []
    for value in values or []:
        if not value:
            continue
        for part in re.split(r"\s*/\s*", str(value)):
            text = part.strip()
            if text and text not in out:
                out.append(text)
    return out


def compact_sets(rows: list[dict]) -> list[dict]:
    """Drop unnamed windows and split joined character labels."""
    out = []
    for row in rows or []:
        try:
            start = float(row.get("start") or 0)
            end = float(row.get("end") or 0)
        except (TypeError, ValueError):
            continue
        if end <= start:
            continue
        tags = _names(row.get("tags"))
        ingame = _names(row.get("ingame"))
        if not tags and not ingame:
            continue
        out.append(
            {
                "start": round(start, 3),
                "end": round(end, 3),
                "tags": tags,
                "ingame": ingame,
                "characters": _names(row.get("characters")),
                "round": str(row.get("round") or "").strip(),
            }
        )
    return out


def _uv(root: Path, args: list[str]) -> list[str]:
    return [uv_bin(), "run", "--project", str(root), "python", *args]


def _weights_ready(root: Path) -> bool:
    return any((root / "weights").glob("*.pt"))


def _run(command: list[str], *, cwd: Path, env: dict[str, str], timeout: int) -> tuple[int, str]:
    result = subprocess.run(
        command,
        cwd=cwd,
        env=env,
        timeout=timeout,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        check=False,
    )
    return result.returncode, result.stdout or ""


def _invoke(run, command: list[str], *, cwd: Path, env: dict[str, str], timeout: int) -> tuple[int, str]:
    try:
        return run(command, cwd=cwd, env=env, timeout=timeout)
    except (subprocess.TimeoutExpired, OSError) as err:
        raise StudioError("Ultimate VOD Studio could not read this recording.") from err


def prepare_studio(status, root: Path | None = None) -> Path:
    """Install the studio environment and its model weights, once."""
    found = root or studio_root()
    if found is None:
        raise StudioError("Ultimate VOD Studio is not installed.")
    weights_ready = _weights_ready(found)
    venv_ready = (found / ".venv").is_dir()
    if weights_ready and venv_ready:
        return found
    status("Preparing Ultimate VOD Studio…")
    env = _env()
    if not weights_ready:
        code, text = _invoke(
            _run,
            _uv(found, ["-m", "vodparse.cli.download_weights"]),
            cwd=found,
            env=env,
            timeout=SETUP_TIMEOUT,
        )
        if code != 0 or not _weights_ready(found):
            _log(found / "setup.log", text)
            raise StudioError("Ultimate VOD Studio's models are not installed.")
        return found
    code, text = _invoke(_run, _uv(found, ["-c", "import vodparse"]), cwd=found, env=env, timeout=SETUP_TIMEOUT)
    if code != 0:
        _log(found / "setup.log", text)
        raise StudioError("Ultimate VOD Studio could not be started.")
    return found


def _env() -> dict[str, str]:
    env = os.environ.copy()
    env["PYTHONUNBUFFERED"] = "1"
    env["PYTORCH_ENABLE_MPS_FALLBACK"] = "1"
    return env


def _log(path: Path, text: str) -> None:
    try:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text[-20_000:])
    except OSError:
        return


def _watch_progress(path: Path, stop: threading.Event, status) -> None:
    last = ""
    while not stop.wait(1):
        try:
            data = json.loads(path.read_text())
        except (OSError, json.JSONDecodeError):
            continue
        stage = str(data.get("stage") or "")
        if stage == "calibrating":
            message = "Finding the match clock…"
        elif stage == "locating_overlay":
            message = "Finding the stream overlay…"
        else:
            try:
                timestamp = float(data.get("timestamp_sec") or 0)
                duration = float(data.get("duration_sec") or 0)
            except (TypeError, ValueError):
                continue
            if duration <= 0:
                continue
            percent = min(99, int(timestamp / duration * 100))
            message = f"Reading the overlay… {percent}%"
        if message != last:
            last = message
            status(message)


def analyze_video(
    video: Path,
    work: Path,
    *,
    status,
    root: Path | None = None,
    runner=None,
) -> list[dict]:
    """Read ``video`` with Ultimate VOD Studio and return compact set windows."""
    found = prepare_studio(status, root)
    work.mkdir(parents=True, exist_ok=True)
    progress = work / "progress.json"
    if progress.exists():
        progress.unlink()
    run = runner or _run
    env = _env()
    stop = threading.Event()
    watcher = threading.Thread(target=_watch_progress, args=(progress, stop, status), daemon=True)
    watcher.start()
    try:
        code, text = _invoke(
            run,
            _uv(
                found,
                [
                    "-m",
                    "vodparse.cli.pipeline",
                    "--video",
                    str(video),
                    "--game",
                    "ultimate",
                    "--seek-every",
                    "15",
                    "--ocr-interval",
                    "15",
                    "--gate-ocr-on-timer",
                    "--progress-file",
                    str(progress),
                ],
            ),
            cwd=work,
            env=env,
            timeout=PIPELINE_TIMEOUT,
        )
    finally:
        stop.set()
        watcher.join(timeout=2)
    _log(work / "pipeline.log", text)
    if code != 0:
        raise StudioError("Ultimate VOD Studio could not read this recording.")
    pipelines = sorted((work / "json_output").glob("*/pipeline.json"), key=lambda path: path.stat().st_mtime)
    if not pipelines:
        raise StudioError("Ultimate VOD Studio did not produce a read of this recording.")
    matches = work / "matches.json"
    code, text = _invoke(
        run,
        _uv(
            found,
            [
                "-m",
                "vodparse.cli.extract_matches",
                "--input",
                str(pipelines[-1]),
                "--csv-only",
                "--mode",
                "tournament_set",
                "--output",
                str(matches),
            ],
        ),
        cwd=work,
        env=env,
        timeout=EXTRACT_TIMEOUT,
    )
    _log(work / "extract.log", text)
    if code != 0 or not matches.is_file():
        raise StudioError("Ultimate VOD Studio could not group the games in this recording.")
    grouped = work / "sets.json"
    code, text = _invoke(
        run,
        _uv(found, [str(GROUP_SCRIPT), str(matches), str(grouped)]),
        cwd=work,
        env=env,
        timeout=EXTRACT_TIMEOUT,
    )
    _log(work / "group.log", text)
    if code != 0 or not grouped.is_file():
        raise StudioError("Ultimate VOD Studio could not group the games in this recording.")
    try:
        rows = json.loads(grouped.read_text())
    except json.JSONDecodeError as err:
        raise StudioError("Ultimate VOD Studio could not group the games in this recording.") from err
    status("Matching your sets…")
    return compact_sets(rows if isinstance(rows, list) else [])


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("usage: python -m server.vods.studio VIDEO WORK_DIR")
    video = Path(sys.argv[1])
    if not video.is_file():
        raise SystemExit("The recording is not on disk.")
    sets = analyze_video(video, Path(sys.argv[2]), status=lambda message: print(message, file=sys.stderr, flush=True))
    json.dump({"sets": sets}, sys.stdout)
    sys.stdout.write("\n")


if __name__ == "__main__":
    try:
        main()
    except StudioError as err:
        print(err, file=sys.stderr)
        sys.exit(1)
