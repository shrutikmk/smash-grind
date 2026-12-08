"""Duplicate POSTs to /api/vods/download must reuse one job."""

from __future__ import annotations

import threading
from pathlib import Path

from fastapi.testclient import TestClient

from server.vods import main
from server.vods.downloader import VodInfo
from server.vods.jobs import JobStatus, JobStore


def _info() -> VodInfo:
    return VodInfo(
        id="dQw4w9wgGcQ",
        title="clip",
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


def test_duplicate_download_reuses_job(monkeypatch, tmp_path: Path):
    started = threading.Event()
    release = threading.Event()
    calls = {"n": 0}

    def fake_download(*_args, **_kwargs):
        calls["n"] += 1
        started.set()
        release.wait(timeout=5)

    dest = tmp_path / "deadbeefdeadbeef.mp4"
    monkeypatch.setattr(main, "fetch_video_info", lambda _source: _info())
    monkeypatch.setattr(main, "download_segment", fake_download)
    monkeypatch.setattr(main, "_vod_path", lambda _vod_id: dest)
    _isolate_store(monkeypatch)

    body = {
        "id": "deadbeefdeadbeef",
        "url": "https://www.youtube.com/watch?v=dQw4w9wgGcQ",
        "title": "clip",
        "start": "0:00",
        "end": "0:20",
    }
    with TestClient(main.app) as client:
        first = client.post("/api/vods/download", json=body)
        second = client.post("/api/vods/download", json=body)
        assert first.status_code == 200
        assert second.status_code == 200
        assert first.json()["job_id"] == second.json()["job_id"]
        assert second.json().get("reused") is True
        started.wait(timeout=2)
        release.set()

    assert calls["n"] == 1


def test_existing_file_skips_encode(monkeypatch, tmp_path: Path):
    dest = tmp_path / "cafebabecafebabe.mp4"
    dest.write_bytes(b"already downloaded")
    called = {"n": 0}

    def boom(*_args, **_kwargs):
        called["n"] += 1
        raise AssertionError("should not download")

    monkeypatch.setattr(main, "download_segment", boom)
    monkeypatch.setattr(main, "fetch_video_info", boom)
    monkeypatch.setattr(main, "_vod_path", lambda _vod_id: dest)
    _isolate_store(monkeypatch)

    body = {
        "id": "cafebabecafebabe",
        "url": "https://www.youtube.com/watch?v=dQw4w9wgGcQ",
        "title": "clip",
        "start": "",
        "end": "",
    }
    with TestClient(main.app) as client:
        res = client.post("/api/vods/download", json=body)
        assert res.status_code == 200
        assert res.json().get("reused") is True
    assert called["n"] == 0


def test_delete_cancels_active_job(monkeypatch):
    isolated = _isolate_store(monkeypatch)
    monkeypatch.setattr(main, "delete_vod", lambda _vod_id: True)
    job, _ = isolated.claim("vod:aabbccddeeff0011", "https://example.test", ["clip"])
    job.status = JobStatus.RUNNING

    with TestClient(main.app) as client:
        res = client.delete("/api/vods/files/aabbccddeeff0011")
        assert res.status_code == 200
    assert job.cancelled is True
