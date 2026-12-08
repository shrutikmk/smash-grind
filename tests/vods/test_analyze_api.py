"""Analyze endpoint reuses in-flight jobs and streams stock takes."""

from __future__ import annotations

import threading

from fastapi.testclient import TestClient

from server.vods import main
from server.vods.downloader import VodError, VodInfo
from server.vods.jobs import JobStatus, JobStore


def _info() -> VodInfo:
    return VodInfo(
        id="dQw4w9wgGcQ",
        title="set",
        thumbnail="",
        duration_seconds=90,
        duration_label="1:30",
        embed_url="https://www.youtube.com/embed/dQw4w9wgGcQ",
        url="https://www.youtube.com/watch?v=dQw4w9wgGcQ",
        platform="youtube",
    )


def _isolate_store(monkeypatch) -> JobStore:
    isolated = JobStore()
    monkeypatch.setattr(main, "job_store", isolated)
    return isolated


def test_analyze_rejects_bad_url(monkeypatch):
    _isolate_store(monkeypatch)
    with TestClient(main.app) as client:
        res = client.post("/api/vods/analyze", json={"url": "not-a-vod"})
        assert res.status_code == 400


def test_analyze_reuses_in_flight_job(monkeypatch):
    started = threading.Event()
    release = threading.Event()
    calls = {"n": 0}

    def fake_run(*_args, **_kwargs):
        calls["n"] += 1
        started.set()
        release.wait(timeout=5)

    monkeypatch.setattr(main, "fetch_video_info", lambda _source: _info())
    monkeypatch.setattr(main, "run_analyze_job", fake_run)
    _isolate_store(monkeypatch)

    body = {"url": "https://www.youtube.com/watch?v=dQw4w9wgGcQ"}
    with TestClient(main.app) as client:
        first = client.post("/api/vods/analyze", json=body)
        second = client.post("/api/vods/analyze", json=body)
        assert first.status_code == 200
        assert second.status_code == 200
        assert first.json()["job_id"] == second.json()["job_id"]
        assert second.json().get("reused") is True
        started.wait(timeout=2)
        release.set()
    assert calls["n"] == 1


def test_analyze_reports_cookies_error(monkeypatch):
    from server.vods.downloader import YouTubeCookiesError

    def boom(_source):
        raise YouTubeCookiesError("need cookies")

    monkeypatch.setattr(main, "fetch_video_info", boom)
    isolated = _isolate_store(monkeypatch)

    with TestClient(main.app) as client:
        res = client.post("/api/vods/analyze", json={"url": "https://youtu.be/dQw4w9wgGcQ"})
        assert res.status_code == 200
        job_id = res.json()["job_id"]
        job = isolated.get(job_id)
        assert job is not None
        for _ in range(50):
            if job.status in {JobStatus.ERROR, JobStatus.CANCELLED, JobStatus.DONE}:
                break
            threading.Event().wait(0.05)
        assert job.status is JobStatus.ERROR
        assert any(event.get("cookies_required") for event in job.events)


def test_analyze_invalid_url_does_not_call_yt(monkeypatch):
    def boom(*_args, **_kwargs):
        raise VodError("should not fetch")

    monkeypatch.setattr(main, "fetch_video_info", boom)
    _isolate_store(monkeypatch)
    with TestClient(main.app) as client:
        res = client.post("/api/vods/analyze", json={"url": ""})
        assert res.status_code == 400


def test_analyze_video_404_until_file_exists(monkeypatch, tmp_path):
    isolated = _isolate_store(monkeypatch)
    job, _ = isolated.claim("analyze:youtube:clip", "https://youtu.be/clip", ["clip"])
    with TestClient(main.app) as client:
        missing = client.get(f"/api/vods/analyze/{job.job_id}/video")
        assert missing.status_code == 404
        dest = tmp_path / "clip.mp4"
        dest.write_bytes(b"fake-mp4")
        job.segments[0].file_path = str(dest)
        found = client.get(f"/api/vods/analyze/{job.job_id}/video")
        assert found.status_code == 200
        assert found.content == b"fake-mp4"


def _isolate_media_dirs(monkeypatch, tmp_path):
    vods = tmp_path / "vods"
    analyze = tmp_path / "analyze"
    media = tmp_path / "media"
    (vods / "aa").mkdir(parents=True)
    analyze.mkdir()
    (media / "videos" / "bb").mkdir(parents=True)
    (media / "clips" / "cc").mkdir(parents=True)
    monkeypatch.setattr("server.localstore.VODS_DIR", vods)
    monkeypatch.setattr("server.localstore.SCRATCH_ANALYZE_DIR", analyze)
    monkeypatch.setattr("server.localstore.MEDIA_DIR", media)
    return vods, analyze, media


def test_list_local_videos(monkeypatch, tmp_path):
    vods, analyze, media = _isolate_media_dirs(monkeypatch, tmp_path)
    vod = vods / "aa" / "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mp4"
    vod.write_bytes(b"vod")
    cache = analyze / "youtube-DGjUtTleMSs.mp4"
    cache.write_bytes(b"cache")
    upload = media / "videos" / "bb" / "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb.mp4"
    upload.write_bytes(b"upload")
    _isolate_store(monkeypatch)
    with TestClient(main.app) as client:
        res = client.get("/api/vods/local")
        assert res.status_code == 200
        files = res.json()["files"]
        kinds = {(row["kind"], row["id"]) for row in files}
        assert ("vod", "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa") in kinds
        assert ("analyze", "youtube-DGjUtTleMSs") in kinds
        assert ("media", "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb") in kinds


def test_analyze_local_file_skips_ytdlp(monkeypatch, tmp_path):
    vods, _analyze, _media = _isolate_media_dirs(monkeypatch, tmp_path)
    dest = vods / "aa" / "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa.mp4"
    dest.write_bytes(b"vod-bytes")
    scanned = {"path": None}

    def fake_scan(source, job, duration):
        scanned["path"] = str(source)
        job.push_event("log", {"message": f"scanned {source.name}", "stage": "scan"})
        from server.vods.games import ScanResult

        return ScanResult()

    monkeypatch.setattr("server.vods.analyze._scan_vod", fake_scan)
    monkeypatch.setattr("server.vods.analyze._probe_duration", lambda _path: 12.5)
    monkeypatch.setattr("server.vods.main.fetch_video_info", lambda _source: (_ for _ in ()).throw(RuntimeError("yt-dlp should not run")))
    isolated = _isolate_store(monkeypatch)
    with TestClient(main.app) as client:
        res = client.post(
            "/api/vods/analyze",
            json={"kind": "vod", "file_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "title": "locals set"},
        )
        assert res.status_code == 200
        job_id = res.json()["job_id"]
        job = isolated.get(job_id)
        assert job is not None
        for _ in range(80):
            if job.status in {JobStatus.ERROR, JobStatus.CANCELLED, JobStatus.DONE}:
                break
            threading.Event().wait(0.05)
        assert job.status is JobStatus.DONE
        assert scanned["path"] == str(dest)
        assert any("Skipping yt-dlp" in (event.get("message") or "") for event in job.events)
        assert any(event.get("title") == "locals set" for event in job.events)


def test_analyze_local_file_missing(monkeypatch, tmp_path):
    _isolate_media_dirs(monkeypatch, tmp_path)
    _isolate_store(monkeypatch)
    with TestClient(main.app) as client:
        res = client.post("/api/vods/analyze", json={"kind": "vod", "file_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"})
        assert res.status_code == 404


def test_analyze_local_rejects_path_traversal(monkeypatch, tmp_path):
    _isolate_media_dirs(monkeypatch, tmp_path)
    _isolate_store(monkeypatch)
    with TestClient(main.app) as client:
        res = client.post("/api/vods/analyze", json={"kind": "analyze", "file_id": "../secret"})
        assert res.status_code == 404
