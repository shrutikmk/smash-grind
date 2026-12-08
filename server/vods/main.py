"""FastAPI service: fetch VOD metadata, download via yt-dlp, serve/delete local files."""

from __future__ import annotations

import asyncio
import json
import re
import threading
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from fastapi import FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response, StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from . import downloader as downloader_mod
from ..localstore import (
    DATA_DIR,
    SCRATCH_DOWNLOADS_DIR,
    VODS_DIR,
    delete_vod,
    find_media,
    find_vod,
    list_local_videos,
    migrate_all,
    resolve_local_video,
    scratch_clip_path,
    vod_path,
)
from .analyze import preview_path, run_analyze_job, run_analyze_local_file, video_file_for_job
from .clip import clip_local_file, write_media_mp4
from ..notesexport import export_note_pdf, slug_filename
from .downloader import (
    VodError,
    YouTubeCookiesError,
    download_segment,
    fetch_video_info,
    fetch_video_infos,
    get_youtube_cookies_file,
    parse_video_url,
    save_youtube_cookies,
    launch_youtube_login_browser,
    refresh_youtube_cookies_from_browser,
    youtube_cookies_auto_status,
    youtube_cookies_source,
)
from .jobs import Job, JobCancelled, JobStatus, encode_gate, job_store
from .procs import process_registry
from .timestamps import TimeRange, TimestampError, format_timestamp, parse_range, parse_timestamp

# Keep every download, clip temp, cookie, and yt-dlp cache inside the repo.
downloader_mod.DOWNLOADS_DIR = SCRATCH_DOWNLOADS_DIR
_migrated = migrate_all()
if any(_migrated.values()):
    print(f"Migrated local library leftovers: {_migrated}", flush=True)

SAFE_ID = re.compile(r"^[a-f0-9]{8,64}$")


@asynccontextmanager
async def lifespan(_app: FastAPI):
    yield
    job_store.cancel_all()
    process_registry.kill_all()


app = FastAPI(title="Smash Grind VODs", lifespan=lifespan)


class VodInfoRequest(BaseModel):
    url: str


class DownloadRequest(BaseModel):
    id: str = Field(min_length=8, max_length=64)
    url: str
    start: str = ""
    end: str = ""
    title: str = Field(default="vod", max_length=200)


class ClipRequest(BaseModel):
    vod_id: str = Field(min_length=8, max_length=64)
    start: str
    end: str
    title: str = Field(default="", max_length=200)
    url: str = ""
    media_id: str = ""
    source_offset: float = 0


class AnalyzeRequest(BaseModel):
    url: str = ""
    kind: str = ""
    file_id: str = ""
    title: str = Field(default="", max_length=200)


class ExportNoteRequest(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    html: str = ""
    title: str = Field(default="Notes", max_length=200)
    origin_url: str = Field(default="", alias="originUrl", max_length=2000)


def _http_error(exc: VodError) -> HTTPException:
    detail: dict[str, object] = {"message": str(exc)}
    if isinstance(exc, YouTubeCookiesError):
        detail["cookies_required"] = True
    return HTTPException(status_code=400, detail=detail)


def _vod_path(vod_id: str) -> Path:
    if not SAFE_ID.match(vod_id):
        raise HTTPException(status_code=400, detail={"message": "Invalid VOD id"})
    return find_vod(vod_id) or vod_path(vod_id)


def _media_path(media_id: str) -> Path | None:
    if not SAFE_ID.match(media_id):
        raise HTTPException(status_code=400, detail={"message": "Invalid media id"})
    return find_media(media_id)


def _clip_label(start: str, end: str, title: str) -> str:
    base = title.strip() or "clip"
    return f"{base} {start}-{end}.mp4"


def _resolve_range(start: str, end: str, *, max_duration: float | None, is_live: bool) -> TimeRange:
    start_raw = start.strip()
    end_raw = end.strip()
    if start_raw and not end_raw:
        if is_live:
            raise TimestampError("Live streams need both start and end timestamps")
        start_seconds = parse_timestamp(start_raw)
        if max_duration is not None and max_duration > 0:
            if start_seconds >= max_duration:
                raise TimestampError(
                    f"Start time exceeds VOD duration ({format_timestamp(max_duration)})"
                )
            return TimeRange(start_seconds=start_seconds, end_seconds=max_duration)
        # Unknown length: keep the full file; the player seeks to start.
        return TimeRange(start_seconds=0, end_seconds=0, is_full_video=True)
    effective_max = None if is_live else (max_duration if max_duration and max_duration > 0 else None)
    time_range = parse_range(start_raw, end_raw, max_duration=effective_max)
    if is_live and time_range.is_full_video:
        raise TimestampError(
            "Live streams need an explicit start and end (capture window from the live/DVR timeline)"
        )
    return time_range


def _vod_payload(info, *, is_clip: bool) -> dict:
    return {
        "id": info.id,
        "title": info.title,
        "thumbnail": info.thumbnail,
        "duration_seconds": info.duration_seconds,
        "duration_label": info.duration_label,
        "embed_url": info.embed_url,
        "url": info.url,
        "platform": info.platform,
        "is_clip": is_clip,
        "is_live": info.is_live,
        "live_status": info.live_status,
        "start_seconds": info.start_seconds,
        "playlist_index": info.playlist_index,
        "playlist_count": info.playlist_count,
    }


@app.get("/api/vods/health")
def health():
    return {"ok": True, "dataDir": str(DATA_DIR), "vodsDir": str(VODS_DIR)}


@app.post("/api/vods/info")
def vod_info(body: VodInfoRequest):
    try:
        source = parse_video_url(body.url)
        infos = fetch_video_infos(source)
        videos = [_vod_payload(info, is_clip=source.is_clip) for info in infos]
        return {**videos[0], "videos": videos}
    except VodError as exc:
        raise _http_error(exc) from exc


def _finish_job_ok(job: Job, path: Path, *, event: str = "segment_done", extra: dict | None = None) -> None:
    job.segments[0].status = "done"
    job.segments[0].percent = 100.0
    job.segments[0].file_path = str(path)
    job.segments[0].status_text = f"Saved {path.name}"
    payload = {"index": 0, "file_path": str(path)}
    if extra:
        payload.update(extra)
    job.push_event(event, payload)
    job.status = JobStatus.DONE
    job.push_event("job_done", {"completed": [str(path)], "total": 1})


def _fail_job(job: Job, exc: Exception, *, fallback: str) -> None:
    if isinstance(exc, JobCancelled):
        job.cancel()
        return
    if isinstance(exc, YouTubeCookiesError):
        message = str(exc)
        cookies_required = True
    elif isinstance(exc, VodError):
        message = str(exc)
        cookies_required = isinstance(exc, YouTubeCookiesError)
    else:
        message = str(exc) or fallback
        cookies_required = False
    job.segments[0].status = "error"
    job.segments[0].error = message
    job.segments[0].status_text = message
    job.status = JobStatus.ERROR
    job.error = message
    job.push_event(
        "segment_error",
        {"index": 0, "message": message, "cookies_required": cookies_required},
    )
    job.push_event("job_done", {"completed": [], "error": message})


def _complete_existing(url: str, title: str, path: Path, *, key: str) -> Job:
    job = job_store.create(url, [title], key=key)
    _finish_job_ok(job, path)
    return job


@app.post("/api/vods/download")
def start_download(body: DownloadRequest):
    vod_id = body.id.strip().lower()
    if not SAFE_ID.match(vod_id):
        raise HTTPException(status_code=400, detail={"message": "Invalid VOD id"})

    try:
        source = parse_video_url(body.url)
    except VodError as exc:
        raise _http_error(exc) from exc

    output_path = _vod_path(vod_id)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    title = body.title.strip() or "vod"
    url = body.url.strip() or source.url
    key = f"vod:{vod_id}"

    if output_path.is_file() and output_path.stat().st_size > 0:
        job = _complete_existing(url, title, output_path, key=key)
        return {"job_id": job.job_id, "id": vod_id, "reused": True}

    job, created = job_store.claim(key, url, [title])
    if not created:
        return {"job_id": job.job_id, "id": vod_id, "reused": True}

    def run() -> None:
        job.status = JobStatus.RUNNING
        try:
            with encode_gate.hold(job):
                job.raise_if_cancelled()
                info = fetch_video_info(source)
                time_range = _resolve_range(
                    body.start,
                    body.end,
                    max_duration=info.duration_seconds,
                    is_live=info.is_live,
                )
                download_segment(
                    url,
                    source.platform,
                    time_range,
                    output_path,
                    job,
                    0,
                    is_clip=source.is_clip,
                    playlist_index=source.playlist_index,
                    is_live=info.is_live,
                )
            _finish_job_ok(job, output_path)
        except TimestampError as exc:
            _fail_job(job, VodError(str(exc)), fallback="Download failed")
        except Exception as exc:
            _fail_job(job, exc, fallback="Download failed")

    threading.Thread(target=run, daemon=True).start()
    return {"job_id": job.job_id, "id": vod_id}


@app.post("/api/vods/export-note")
def export_note(body: ExportNoteRequest):
    title = body.title.strip() or "Notes"
    try:
        pdf = export_note_pdf(body.html, title, body.origin_url.strip())
    except VodError as exc:
        raise _http_error(exc) from exc
    filename = slug_filename(title)
    return Response(
        content=pdf,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.post("/api/vods/clip")
def start_clip(body: ClipRequest):
    vod_id = body.vod_id.strip().lower()
    if not SAFE_ID.match(vod_id):
        raise HTTPException(status_code=400, detail={"message": "Invalid VOD id"})

    try:
        file_range = parse_range(body.start, body.end)
    except TimestampError as exc:
        raise HTTPException(status_code=400, detail={"message": str(exc)}) from exc

    local_vod = _vod_path(vod_id)
    local_media = _media_path(body.media_id.strip().lower()) if body.media_id.strip() else None
    source = local_vod if local_vod.is_file() else (local_media if local_media and local_media.is_file() else None)
    label = _clip_label(body.start, body.end, body.title)

    if source is not None:
        tmp = scratch_clip_path(f".clip-{uuid.uuid4().hex}.mp4")
        try:
            with encode_gate.hold():
                clip_local_file(source, file_range, tmp)
            media = write_media_mp4(tmp, label)
        except JobCancelled as exc:
            raise HTTPException(status_code=409, detail={"message": str(exc)}) from exc
        except VodError as exc:
            raise _http_error(exc) from exc
        finally:
            tmp.unlink(missing_ok=True)
        return media

    url = body.url.strip()
    if not url:
        raise HTTPException(
            status_code=400,
            detail={"message": "No local VOD to cut, and no source URL to download from"},
        )

    try:
        source_info = parse_video_url(url)
        info = fetch_video_info(source_info)
    except VodError as exc:
        raise _http_error(exc) from exc

    offset = max(0.0, body.source_offset)
    url_range = TimeRange(
        start_seconds=file_range.start_seconds + offset,
        end_seconds=file_range.end_seconds + offset,
    )
    if url_range.start_seconds >= url_range.end_seconds:
        raise HTTPException(status_code=400, detail={"message": "Start time must be before end time"})

    clip_key = f"clip:{vod_id}:{body.start}:{body.end}:{offset:.3f}"
    job, created = job_store.claim(clip_key, url, [label])
    if not created:
        return {"job_id": job.job_id, "id": vod_id, "reused": True}

    def run() -> None:
        job.status = JobStatus.RUNNING
        tmp = scratch_clip_path(f".clip-{job.job_id}.mp4")
        try:
            with encode_gate.hold(job):
                job.raise_if_cancelled()
                download_segment(
                    url,
                    source_info.platform,
                    url_range,
                    tmp,
                    job,
                    0,
                    is_clip=source_info.is_clip,
                    playlist_index=source_info.playlist_index,
                    is_live=info.is_live,
                )
                media = write_media_mp4(tmp, label)
            job.segments[0].status = "done"
            job.segments[0].percent = 100.0
            job.segments[0].file_path = str(tmp)
            job.segments[0].status_text = "Clip saved"
            job.push_event("clip_done", media)
            job.status = JobStatus.DONE
            job.push_event("job_done", {"completed": [media["url"]], "total": 1})
        except Exception as exc:
            _fail_job(job, exc, fallback="Clip failed")
        finally:
            tmp.unlink(missing_ok=True)

    threading.Thread(target=run, daemon=True).start()
    return {"job_id": job.job_id, "id": vod_id}


@app.get("/api/vods/local")
def local_videos():
    return {"files": list_local_videos()}


@app.post("/api/vods/analyze")
def start_analyze(body: AnalyzeRequest):
    file_id = body.file_id.strip()
    kind = body.kind.strip().lower()
    if file_id:
        path = resolve_local_video(kind, file_id)
        if path is None:
            raise HTTPException(status_code=404, detail={"message": "Local video not found"})
        key = f"analyze:local:{kind}:{file_id}"
        listed = next(
            (row for row in list_local_videos() if row["kind"] == kind and row["id"] == file_id),
            None,
        )
        title = body.title.strip() or (str(listed["title"]) if listed else path.name)
        job, created = job_store.claim(key, f"local://{kind}/{file_id}", [file_id])
        if not created:
            return {"job_id": job.job_id, "reused": True}

        def run_local() -> None:
            job.status = JobStatus.RUNNING
            try:
                with encode_gate.hold(job):
                    job.raise_if_cancelled()
                    run_analyze_local_file(
                        job,
                        source=path,
                        title=title,
                        kind=kind,
                        file_id=file_id,
                    )
                job.status = JobStatus.DONE
            except Exception as exc:
                _fail_job(job, exc, fallback="Analyze failed")

        threading.Thread(target=run_local, daemon=True).start()
        return {"job_id": job.job_id, "reused": False}

    try:
        source = parse_video_url(body.url)
    except VodError as exc:
        raise _http_error(exc) from exc

    key = f"analyze:{source.platform}:{source.id}"
    job, created = job_store.claim(key, source.url, [source.id])
    if not created:
        return {"job_id": job.job_id, "reused": True}

    def run() -> None:
        job.status = JobStatus.RUNNING
        try:
            with encode_gate.hold(job):
                job.raise_if_cancelled()
                job.push_event(
                    "log",
                    {
                        "message": (
                            f"Parsed URL as {source.platform} id={source.id}. "
                            f"Canonical: {source.url}. Fetching metadata with yt-dlp "
                            "(same helper as the VOD queue)."
                        ),
                        "stage": "parse",
                        "platform": source.platform,
                        "source_id": source.id,
                    },
                )
                info = fetch_video_info(source)
                time_range = TimeRange(
                    start_seconds=0,
                    end_seconds=info.duration_seconds or 0,
                    is_full_video=True,
                )
                run_analyze_job(
                    job,
                    url=source.url,
                    platform=source.platform,
                    source_id=source.id,
                    is_clip=source.is_clip,
                    playlist_index=source.playlist_index,
                    info=info,
                    time_range=time_range,
                )
            job.status = JobStatus.DONE
        except TimestampError as exc:
            _fail_job(job, VodError(str(exc)), fallback="Analyze failed")
        except Exception as exc:
            _fail_job(job, exc, fallback="Analyze failed")

    threading.Thread(target=run, daemon=True).start()
    return {"job_id": job.job_id, "reused": False}


@app.post("/api/vods/analyze/{job_id}/cancel")
def cancel_analyze(job_id: str):
    job = job_store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail={"message": "Job not found"})
    job.cancel()
    process_registry.kill_job(job.job_id)
    return {"ok": True, "cancelled": True}


@app.get("/api/vods/analyze/{job_id}/preview")
def analyze_preview(job_id: str):
    path = preview_path(job_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail={"message": "No preview yet"})
    return FileResponse(path, media_type="image/jpeg")


@app.get("/api/vods/analyze/{job_id}/video")
def analyze_video(job_id: str):
    job = job_store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail={"message": "Job not found"})
    path = video_file_for_job(job)
    if path is None:
        raise HTTPException(status_code=404, detail={"message": "VOD file is not ready yet"})
    return FileResponse(
        path,
        media_type="video/mp4",
        headers={"Accept-Ranges": "bytes"},
    )


@app.get("/api/vods/download/{job_id}/events")
@app.get("/api/vods/analyze/{job_id}/events")
async def download_events(job_id: str, request: Request):
    job = job_store.get(job_id)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")

    async def event_stream():
        cursor = 0
        while True:
            if await request.is_disconnected():
                break
            events, cursor = job.drain_events(cursor)
            for event in events:
                yield f"data: {json.dumps(event)}\n\n"
            if job.status in (JobStatus.DONE, JobStatus.ERROR, JobStatus.CANCELLED):
                await asyncio.sleep(0.3)
                events, cursor = job.drain_events(cursor)
                for event in events:
                    yield f"data: {json.dumps(event)}\n\n"
                break
            await asyncio.sleep(0.25)

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@app.get("/api/vods/files/{vod_id}/status")
def file_status(vod_id: str):
    path = _vod_path(vod_id)
    if not path.is_file():
        return {"exists": False, "size": 0}
    return {"exists": True, "size": path.stat().st_size, "url": f"/api/vods/files/{vod_id}"}


@app.get("/api/vods/files/{vod_id}")
def get_file(vod_id: str):
    path = _vod_path(vod_id)
    if not path.is_file():
        raise HTTPException(status_code=404, detail={"message": "File not found"})
    return FileResponse(
        path,
        media_type="video/mp4",
        headers={"Accept-Ranges": "bytes"},
    )


@app.delete("/api/vods/files/{vod_id}")
def delete_file(vod_id: str):
    clean_id = vod_id.strip().lower()
    if not SAFE_ID.match(clean_id):
        raise HTTPException(status_code=400, detail={"message": "Invalid VOD id"})
    cancelled = job_store.cancel_key(f"vod:{clean_id}")
    if cancelled is not None:
        process_registry.kill_job(cancelled.job_id)
    delete_vod(clean_id)
    return {"ok": True, "deleted": True}


@app.post("/api/vods/youtube/cookies")
async def upload_youtube_cookies(file: UploadFile = File(...)):
    if not file.filename:
        raise HTTPException(status_code=400, detail={"message": "No file selected."})
    content = await file.read()
    if not content:
        raise HTTPException(status_code=400, detail={"message": "Uploaded file is empty."})
    try:
        path, message = await asyncio.to_thread(save_youtube_cookies, content)
    except YouTubeCookiesError as exc:
        raise _http_error(exc) from exc
    return {"ok": True, "message": message, "path": str(path)}


@app.get("/api/vods/youtube/cookies/status")
async def youtube_cookies_status():
    cookies_file = get_youtube_cookies_file()
    return {
        "configured": bool(cookies_file),
        "path": cookies_file,
        "source": youtube_cookies_source(cookies_file),
        **youtube_cookies_auto_status(),
    }


@app.post("/api/vods/youtube/cookies/connect")
async def connect_youtube_account():
    try:
        profile = await asyncio.to_thread(launch_youtube_login_browser)
    except VodError as exc:
        raise _http_error(exc) from exc
    return {"ok": True, "profile": profile}


@app.post("/api/vods/youtube/cookies/refresh")
async def refresh_youtube_cookies():
    refreshed = await asyncio.to_thread(refresh_youtube_cookies_from_browser, force=True)
    cookies_file = get_youtube_cookies_file()
    return {
        "ok": refreshed,
        "configured": bool(cookies_file),
        "source": youtube_cookies_source(cookies_file),
        **youtube_cookies_auto_status(),
    }
