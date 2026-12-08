"""Download a VOD with the existing yt-dlp path, then scan HUD stocks."""

from __future__ import annotations

import json
import threading
from pathlib import Path
from typing import Any, Iterator

import cv2
import numpy as np

from ..localstore import SCRATCH_ANALYZE_DIR, analyze_job_dir
from .downloader import VodError, VodInfo, download_segment, _probe_duration
from .jobs import Job, JobCancelled, JobStatus
from .procs import ffmpeg_thread_args, process_registry, _terminate
from .games import GameSegment, GameTracker, ScanResult
from .portraits import PortraitHit, portrait_bank
from .stocks import (
    TAKE_HOLD_FRAMES,
    HOLD_FRAMES,
    MERGE_WINDOW,
    SAMPLE_FPS,
    FrameRead,
    NameplateLock,
    OverlayClock,
    OverlayWitness,
    SideTracker,
    SlotRead,
    StockTake,
    TakeBook,
    annotate_frame,
    format_clock,
    overlay_rect,
    read_frame,
    slot_rect,
)
from .timestamps import TimeRange, format_timestamp

ANALYZE_W = 1920
ANALYZE_H = 1080
FRAME_BYTES = ANALYZE_W * ANALYZE_H * 3


def analyze_cache_path(platform: str, source_id: str) -> Path:
    SCRATCH_ANALYZE_DIR.mkdir(parents=True, exist_ok=True)
    safe = "".join(ch if ch.isalnum() else "-" for ch in f"{platform}-{source_id}")[:80]
    return SCRATCH_ANALYZE_DIR / f"{safe}.mp4"


def preview_path(job_id: str) -> Path:
    return analyze_job_dir(job_id) / "preview.jpg"


def takes_path(job_id: str) -> Path:
    return analyze_job_dir(job_id) / "takes.json"


def video_file_for_job(job: Job) -> Path | None:
    if not job.segments:
        return None
    raw = job.segments[0].file_path
    if not raw:
        return None
    path = Path(raw)
    if not path.is_file() or path.stat().st_size <= 0:
        return None
    return path


def _log(job: Job, message: str, **extra: Any) -> None:
    payload = {"message": message}
    payload.update(extra)
    job.push_event("log", payload)


def _take_payload(take: StockTake, index: int) -> dict[str, Any]:
    return {
        "index": index,
        "t": round(take.t, 1),
        "clock": format_clock(take.t),
        "side": take.side,
        "from_count": take.from_count,
        "to_count": take.to_count,
        "source": take.source,
        "confirmed": take.confirmed,
    }


def _with_nameplate(
    read: FrameRead,
    side: str,
    count: int,
    ok: bool,
    note: str,
    *,
    locked: bool,
) -> FrameRead:
    if not locked:
        return read
    slot = read.left if side == "left" else read.right
    updated = SlotRead(
        stocks=count if ok else slot.stocks,
        percent_visible=slot.percent_visible,
        blob_count=count if ok else slot.blob_count,
        note=note,
        reliable=ok,
    )
    if side == "left":
        return FrameRead(
            t=read.t, in_game=read.in_game, left=updated, right=read.right, overlay=read.overlay
        )
    return FrameRead(
        t=read.t, in_game=read.in_game, left=read.left, right=updated, overlay=read.overlay
    )


def _game_payload(game: GameSegment) -> dict[str, Any]:
    return game.payload()


def _write_preview(
    job_id: str,
    frame: np.ndarray,
    read,
    *,
    left_char: str | None = None,
    right_char: str | None = None,
) -> None:
    hud = annotate_frame(frame, read, left_char=left_char, right_char=right_char)
    path = preview_path(job_id)
    cv2.imwrite(str(path), hud, [int(cv2.IMWRITE_JPEG_QUALITY), 55])


def _iter_bgr_frames(source: Path, job: Job) -> Iterator[np.ndarray]:
    if not source.is_file():
        raise VodError("Downloaded VOD is missing on disk")
    vf = (
        f"fps={SAMPLE_FPS:.3f},"
        f"scale={ANALYZE_W}:{ANALYZE_H}:force_original_aspect_ratio=decrease,"
        f"pad={ANALYZE_W}:{ANALYZE_H}:(ow-iw)/2:(oh-ih)/2:black"
    )
    cmd = [
        "ffmpeg",
        "-hide_banner",
        "-loglevel",
        "error",
        *ffmpeg_thread_args(),
        "-i",
        str(source),
        "-vf",
        vf,
        "-pix_fmt",
        "bgr24",
        "-f",
        "rawvideo",
        "pipe:1",
    ]
    _log(
        job,
        "Starting ffmpeg to sample the local file: "
        f"{SAMPLE_FPS:.0f} fps, letterboxed to {ANALYZE_W}x{ANALYZE_H}, raw BGR on stdout. "
        "No LLM is involved — this is HUD computer vision.",
        stage="frames",
        command=" ".join(cmd),
    )
    proc = process_registry.spawn(cmd, job_id=job.job_id, text=False)
    stderr_chunks: list[bytes] = []

    def drain_stderr() -> None:
        if proc.stderr is None:
            return
        while True:
            chunk = proc.stderr.read(4096)
            if not chunk:
                break
            stderr_chunks.append(chunk)

    stderr_thread = threading.Thread(target=drain_stderr, daemon=True)
    stderr_thread.start()
    stdout = proc.stdout
    if stdout is None:
        _terminate(proc)
        process_registry.remove(proc)
        raise VodError("ffmpeg produced no stdout")
    try:
        while True:
            job.raise_if_cancelled()
            buf = bytearray()
            while len(buf) < FRAME_BYTES:
                chunk = stdout.read(FRAME_BYTES - len(buf))
                if not chunk:
                    break
                buf.extend(chunk)
            if len(buf) < FRAME_BYTES:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape((ANALYZE_H, ANALYZE_W, 3)).copy()
    finally:
        try:
            stdout.close()
        except OSError:
            pass
        if job.cancelled:
            _terminate(proc)
        else:
            try:
                proc.wait(timeout=4)
            except Exception:
                _terminate(proc)
        stderr_thread.join(timeout=2)
        return_code = proc.poll()
        process_registry.remove(proc)
        if job.cancelled:
            raise JobCancelled("Download cancelled")
        err = b"".join(stderr_chunks).decode("utf-8", errors="replace").strip()
        if return_code not in (0, None):
            raise VodError(err or f"ffmpeg frame extract failed (exit {return_code})")


def _emit_game(job: Job, kind: str, game: GameSegment) -> None:
    payload = _game_payload(game)
    job.push_event(f"game_{kind}", {**payload, "message": _game_message(kind, game)})


def _scan_vod(source: Path, job: Job, duration: float) -> ScanResult:
    expected = int(duration * SAMPLE_FPS) if duration > 0 else 0
    lx0, ly0, lx1, ly1 = slot_rect("left", ANALYZE_W, ANALYZE_H)
    rx0, ry0, rx1, ry1 = slot_rect("right", ANALYZE_W, ANALYZE_H)
    ox0, oy0, ox1, oy1 = overlay_rect(ANALYZE_W, ANALYZE_H)
    bank = portrait_bank()
    _log(
        job,
        "HUD layout assumption: vanilla 1v1 Ultimate, fullscreen (or letterboxed). "
        f"Left stock pocket px ({lx0},{ly0})-({lx1},{ly1}); "
        f"right pocket ({rx0},{ry0})-({rx1},{ry1}). "
        "Top of each pocket is stock icons; bottom is damage percent. "
        "Tournament layouts with facecam also put tiny remaining-stock heads under "
        "the nameplate (bottom ~5% of the frame). Those positions are locked once a "
        "regular 2–4 icon row holds, then occupancy of those slots is tracked so a "
        "flash cannot recount as 1→0. Vanilla HUD icons are the fallback. "
        f"Center of the frame ({ox0},{oy0})-({ox1},{oy1}) is watched for the black remaining-stock "
        "banner after a death — 2-2, 1-2, 3-1, 0-1, not only 3-2. "
        "On tournament VODs that banner is the death clock: a held pair change emits a take. "
        f"Vanilla HUD drops of 2+ stocks that hold for {TAKE_HOLD_FRAMES} frames "
        f"({TAKE_HOLD_FRAMES / SAMPLE_FPS:.1f}s) still emit, and merge with a matching banner "
        f"within {MERGE_WINDOW:.0f}s. HUD 1→0 is ignored (portrait/nameplate flicker). "
        "New games (count going up) are not takes. "
        f"Character ID matches the leftmost vanilla HUD icon against {len(bank.templates)} "
        "CSS portraits; games start/end when in-game percents hold on/off.",
        stage="scan",
        expected_frames=expected or None,
        portrait_templates=len(bank.templates),
    )
    book = TakeBook()
    games = GameTracker(HOLD_FRAMES)
    frames = 0
    in_game_frames = 0
    overlay_frames = 0
    last_t = 0.0
    left = SideTracker("left", TAKE_HOLD_FRAMES)
    right = SideTracker("right", TAKE_HOLD_FRAMES)
    left_plate = NameplateLock("left", HOLD_FRAMES)
    right_plate = NameplateLock("right", HOLD_FRAMES)
    witness = OverlayWitness(MERGE_WINDOW)
    overlay_clock = OverlayClock(hold=2)
    last_overlay: tuple[int, int] | None = None
    for index, frame in enumerate(_iter_bgr_frames(source, job)):
        t = index / SAMPLE_FPS
        last_t = t
        frames = index + 1
        read = read_frame(frame, t)
        l_count, l_ok, l_note = left_plate.observe(frame)
        r_count, r_ok, r_note = right_plate.observe(frame)
        read = _with_nameplate(read, "left", l_count, l_ok, l_note, locked=left_plate.slots is not None)
        read = _with_nameplate(read, "right", r_count, r_ok, r_note, locked=right_plate.slots is not None)
        left_hit: PortraitHit | None = None
        right_hit: PortraitHit | None = None
        hud_takes: list[StockTake] = []
        if read.in_game:
            in_game_frames += 1
            hud_takes.extend(left.observe(read.left.stocks, t, reliable=read.left.reliable))
            hud_takes.extend(right.observe(read.right.stocks, t, reliable=read.right.reliable))
            left_hit = bank.match_slot(frame, "left")
            right_hit = bank.match_slot(frame, "right")
        for kind, game in games.observe(read.in_game, t):
            if kind == "end":
                left.reset()
                right.reset()
                left_plate.reset()
                right_plate.reset()
                overlay_clock.reset()
            _emit_game(job, kind, game)
        updated = games.vote(left_hit, right_hit) if read.in_game else None
        if updated is not None:
            _emit_game(job, "update", updated)
        witness.observe(read.overlay, t)
        overlay_takes = overlay_clock.observe(read.overlay, t)
        for take in overlay_takes:
            if take.side == "left":
                left.sync(take.to_count)
            else:
                right.sync(take.to_count)
        if read.overlay.visible:
            overlay_frames += 1
            pair = (int(read.overlay.left or 0), int(read.overlay.right or 0))
            if pair != last_overlay:
                _log(
                    job,
                    f"Big center numbers {read.overlay.left}-{read.overlay.right} at {format_clock(t)} — "
                    "remaining stocks after a death. "
                    f"{read.overlay.note}",
                    stage="scan",
                )
                last_overlay = pair
        for take in overlay_takes + hud_takes:
            merged, take_index, created = book.add(take)
            payload = _take_payload(merged, take_index)
            job.push_event("stock_take", {**payload, "message": _take_message(merged, take_index)})
            if created:
                _log(job, _take_message(merged, take_index), stage="take")
            else:
                _log(
                    job,
                    f"Cross-check: STOCK TAKE #{take_index} — HUD and center remaining agree on "
                    f"{merged.side} {merged.from_count}→{merged.to_count} at {format_clock(merged.t)}.",
                    stage="take",
                )
        for i, take in enumerate(book.takes):
            if take.confirmed or take.source in ("both", "overlay"):
                continue
            pair = witness.match(take)
            if pair is None:
                continue
            merged = book.confirm(i)
            take_index = i + 1
            payload = _take_payload(merged, take_index)
            job.push_event("stock_take", {**payload, "message": _take_message(merged, take_index)})
            _log(
                job,
                f"Cross-check: STOCK TAKE #{take_index} confirmed — center remaining "
                f"{pair[0]}-{pair[1]} matches {merged.side} HUD {merged.from_count}→{merged.to_count}.",
                stage="take",
            )
        current = games.current
        left_name = current.left_name if current else None
        right_name = current.right_name if current else None
        if index % 2 == 0:
            _write_preview(job.job_id, frame, read, left_char=left_name, right_char=right_name)
        overlay_txt = (
            f"center remaining {read.overlay.left}-{read.overlay.right}"
            if read.overlay.visible
            else "no big center numbers"
        )
        matchup = current.matchup() if current else "no game"
        char_txt = ""
        if left_hit or right_hit:
            left_now = left_hit.name if left_hit else "?"
            right_now = right_hit.name if right_hit else "?"
            char_txt = f"; portraits {left_now}/{right_now}"
        job.push_event(
            "scan",
            {
                "index": index,
                "total": expected or None,
                "t": round(t, 1),
                "clock": format_clock(t),
                "in_game": read.in_game,
                "left": read.left.stocks,
                "right": read.right.stocks,
                "left_note": read.left.note,
                "right_note": read.right.note,
                "left_fighter": current.left if current else None,
                "right_fighter": current.right if current else None,
                "left_name": left_name,
                "right_name": right_name,
                "matchup": matchup if current else None,
                "overlay_visible": read.overlay.visible,
                "overlay_left": read.overlay.left,
                "overlay_right": read.overlay.right,
                "overlay_note": read.overlay.note,
                "preview_seq": index,
                "message": (
                    f"Frame {index + 1}"
                    + (f"/{expected}" if expected else "")
                    + f" at {format_clock(t)}: "
                    + (
                        f"in-game HUD — left {read.left.stocks} stock(s) ({read.left.note}); "
                        f"right {read.right.stocks} stock(s) ({read.right.note})"
                        if read.in_game
                        else f"not in-game — {read.left.note} / {read.right.note}"
                    )
                    + f"; {overlay_txt} ({read.overlay.note})"
                    + (f"; {matchup}" if current else "")
                    + char_txt
                ),
            },
        )
        if index > 0 and index % 40 == 0:
            job.raise_if_cancelled()
            _log(
                job,
                f"Still scanning… {index + 1} frames ({format_clock(t)} of video), "
                f"{in_game_frames} in-game HUD, {overlay_frames} with big center numbers, "
                f"{len(book.takes)} take(s), {len(games.games)} game(s) so far.",
                stage="scan",
            )

    closed = games.finish(last_t)
    if closed is not None:
        _emit_game(job, "end", closed)

    _log(
        job,
        f"Finished scanning {frames} frames ({format_clock(frames / SAMPLE_FPS)} of video). "
        f"In-game HUD frames: {in_game_frames}. Center overlay frames: {overlay_frames}. "
        f"Stock takes that held: {len(book.takes)} "
        f"({sum(1 for row in book.takes if row.source == 'overlay')} from the center banner, "
        f"{sum(1 for row in book.takes if row.confirmed or row.source == 'both')} HUD+center). "
        f"Games: {len(games.games)}.",
        stage="done",
        frames=frames,
        in_game_frames=in_game_frames,
        overlay_frames=overlay_frames,
        games=len(games.games),
    )
    if not book.takes:
        _log(
            job,
            "No stock drops held long enough. Typical causes: custom tournament overlay, "
            "facecam covering the HUD, doubles/3-4 player, or the clip never entered a match.",
            stage="done",
        )
    if not games.games:
        _log(
            job,
            "No game start/end held long enough. Need damage percents visible for "
            f"{HOLD_FRAMES / SAMPLE_FPS:.1f}s on vanilla 1v1 HUD.",
            stage="done",
        )
    return ScanResult(takes=book.takes, games=games.games)


def _take_message(take: StockTake, index: int) -> str:
    clock = format_clock(take.t)
    pair = f"{take.from_count}→{take.to_count}"
    if take.source == "overlay":
        return f"STOCK TAKE #{index} at {clock} — {take.side} {pair} (center remaining-stock banner)"
    if take.source == "both" or take.confirmed:
        return (
            f"STOCK TAKE #{index} at {clock} — {take.side} HUD {pair} "
            f"(center remaining {take.to_count} on {take.side} agrees)"
        )
    return f"STOCK TAKE #{index} at {clock} — {take.side} HUD {pair}"


def _game_message(kind: str, game: GameSegment) -> str:
    start = format_clock(game.t_start)
    if kind == "start":
        return f"GAME #{game.index} start at {start}"
    if kind == "update":
        return f"GAME #{game.index} characters — {game.matchup()}"
    end = format_clock(game.t_end) if game.t_end is not None else "?"
    return f"GAME #{game.index} {start}–{end} — {game.matchup()}"


def run_analyze_job(
    job: Job,
    *,
    url: str,
    platform: str,
    source_id: str,
    is_clip: bool,
    playlist_index: int | None,
    info: VodInfo,
    time_range: TimeRange,
) -> None:
    job.status = JobStatus.RUNNING
    dest = analyze_cache_path(platform, source_id)
    dest.parent.mkdir(parents=True, exist_ok=True)
    _log(
        job,
        f"Title: {info.title!r}. Platform: {info.platform}. Duration: {info.duration_label or 'unknown'}. "
        f"Live: {info.is_live}. Canonical URL: {info.url}",
        stage="info",
        title=info.title,
        platform=info.platform,
        duration_seconds=info.duration_seconds,
        duration_label=info.duration_label,
    )
    if dest.is_file() and dest.stat().st_size > 0:
        _log(
            job,
            f"Already have a local copy at {dest} ({dest.stat().st_size} bytes). Skipping yt-dlp.",
            stage="download",
            path=str(dest),
            reused=True,
        )
    else:
        _log(
            job,
            f"Downloading with the same yt-dlp/ffmpeg pipeline as the VOD queue → {dest}",
            stage="download",
            path=str(dest),
        )
        download_segment(
            url,
            platform,  # type: ignore[arg-type]
            time_range,
            dest,
            job,
            0,
            is_clip=is_clip,
            playlist_index=playlist_index,
            is_live=info.is_live,
        )
        size = dest.stat().st_size if dest.is_file() else 0
        _log(job, f"Download finished ({size} bytes).", stage="download", path=str(dest), size=size)

    job.segments[0].file_path = str(dest)
    job.push_event(
        "video_ready",
        {
            "message": "Local VOD is ready. The player on the right is serving "
            f"/api/vods/analyze/{job.job_id}/video so you can scrub while the HUD scan continues.",
            "video_url": f"/api/vods/analyze/{job.job_id}/video",
        },
    )

    job.raise_if_cancelled()
    result = _scan_vod(dest, job, info.duration_seconds or 0)
    payload = [_take_payload(take, i + 1) for i, take in enumerate(result.takes)]
    games_payload = [_game_payload(game) for game in result.games]
    takes_file = takes_path(job.job_id)
    takes_file.write_text(
        json.dumps({"takes": payload, "games": games_payload}, indent=2) + "\n",
        encoding="utf-8",
    )
    job.segments[0].status = "done"
    job.segments[0].percent = 100.0
    job.segments[0].file_path = str(dest)
    job.segments[0].status_text = f"{len(result.takes)} stock take(s), {len(result.games)} game(s)"
    job.push_event("job_done", {
        "takes": payload,
        "games": games_payload,
        "error": None,
        "video_url": f"/api/vods/analyze/{job.job_id}/video",
    })


def run_analyze_local_file(
    job: Job,
    *,
    source: Path,
    title: str,
    kind: str,
    file_id: str,
) -> None:
    job.status = JobStatus.RUNNING
    size = source.stat().st_size if source.is_file() else 0
    duration = _probe_duration(str(source)) if source.is_file() else 0.0
    duration_label = format_timestamp(duration) if duration > 0 else "unknown"
    _log(
        job,
        f"Using already-downloaded {kind} file {source.name} (id {file_id}). Skipping yt-dlp.",
        stage="parse",
        kind=kind,
        file_id=file_id,
        path=str(source),
    )
    _log(
        job,
        f"Title: {title!r}. Duration: {duration_label}. Path: {source}",
        stage="info",
        title=title,
        platform=kind,
        duration_seconds=duration,
        duration_label=duration_label,
    )
    _log(
        job,
        f"Local copy is ready ({size} bytes). Not downloading.",
        stage="download",
        path=str(source),
        size=size,
        reused=True,
    )
    job.segments[0].file_path = str(source)
    job.push_event(
        "video_ready",
        {
            "message": "Local VOD is ready. The player on the right is serving "
            f"/api/vods/analyze/{job.job_id}/video so you can scrub while the HUD scan continues.",
            "video_url": f"/api/vods/analyze/{job.job_id}/video",
        },
    )
    job.raise_if_cancelled()
    result = _scan_vod(source, job, duration)
    payload = [_take_payload(take, i + 1) for i, take in enumerate(result.takes)]
    games_payload = [_game_payload(game) for game in result.games]
    takes_file = takes_path(job.job_id)
    takes_file.write_text(
        json.dumps({"takes": payload, "games": games_payload}, indent=2) + "\n",
        encoding="utf-8",
    )
    job.segments[0].status = "done"
    job.segments[0].percent = 100.0
    job.segments[0].file_path = str(source)
    job.segments[0].status_text = f"{len(result.takes)} stock take(s), {len(result.games)} game(s)"
    job.push_event("job_done", {
        "takes": payload,
        "games": games_payload,
        "error": None,
        "video_url": f"/api/vods/analyze/{job.job_id}/video",
    })
