"""In-memory download job state, per-VOD locks, and encode slot limits."""

from __future__ import annotations

import os
import threading
import uuid
from contextlib import contextmanager
from dataclasses import dataclass, field
from enum import Enum
from typing import Any, Iterator


class JobStatus(str, Enum):
    PENDING = "pending"
    RUNNING = "running"
    DONE = "done"
    ERROR = "error"
    CANCELLED = "cancelled"


class JobCancelled(Exception):
    """Raised when a download/clip is cancelled or the VOD server is shutting down."""


@dataclass
class SegmentState:
    index: int
    title: str
    status: str = "pending"
    percent: float = 0.0
    status_text: str = ""
    file_path: str | None = None
    error: str | None = None


@dataclass
class Job:
    job_id: str
    url: str
    segments: list[SegmentState]
    key: str | None = None
    status: JobStatus = JobStatus.PENDING
    events: list[dict[str, Any]] = field(default_factory=list)
    error: str | None = None
    cancelled: bool = False
    _lock: threading.Lock = field(default_factory=threading.Lock, repr=False)

    def push_event(self, event_type: str, data: dict[str, Any]) -> None:
        payload = {"type": event_type, **data}
        with self._lock:
            self.events.append(payload)

    def drain_events(self, from_index: int) -> tuple[list[dict[str, Any]], int]:
        with self._lock:
            new_events = self.events[from_index:]
            return new_events, len(self.events)

    def raise_if_cancelled(self) -> None:
        if self.cancelled:
            raise JobCancelled("Download cancelled")

    def cancel(self) -> None:
        self.cancelled = True
        if self.status in {JobStatus.PENDING, JobStatus.RUNNING}:
            self.status = JobStatus.CANCELLED
            self.error = self.error or "Download cancelled"
            self.push_event(
                "segment_error",
                {"index": 0, "message": "Download cancelled", "cookies_required": False},
            )
            self.push_event("job_done", {"completed": [], "error": "Download cancelled"})


class JobStore:
    def __init__(self) -> None:
        self._jobs: dict[str, Job] = {}
        self._by_key: dict[str, Job] = {}
        self._lock = threading.Lock()

    def create(self, url: str, segment_titles: list[str], *, key: str | None = None) -> Job:
        job = self._new_job(url, segment_titles, key=key)
        with self._lock:
            self._jobs[job.job_id] = job
            if key:
                self._by_key[key] = job
        return job

    def claim(self, key: str, url: str, segment_titles: list[str]) -> tuple[Job, bool]:
        """Return the in-flight job for `key`, or create one. Second value is True if created."""
        with self._lock:
            existing = self._by_key.get(key)
            if existing is not None and existing.status in {JobStatus.PENDING, JobStatus.RUNNING}:
                return existing, False
            job = self._new_job(url, segment_titles, key=key)
            self._jobs[job.job_id] = job
            self._by_key[key] = job
            return job, True

    def get(self, job_id: str) -> Job | None:
        with self._lock:
            return self._jobs.get(job_id)

    def get_active(self, key: str) -> Job | None:
        with self._lock:
            job = self._by_key.get(key)
            if job is not None and job.status in {JobStatus.PENDING, JobStatus.RUNNING}:
                return job
            return None

    def cancel_key(self, key: str) -> Job | None:
        with self._lock:
            job = self._by_key.get(key)
        if job is None:
            return None
        job.cancel()
        return job

    def cancel_all(self) -> None:
        with self._lock:
            jobs = list(self._jobs.values())
        for job in jobs:
            if job.status in {JobStatus.PENDING, JobStatus.RUNNING}:
                job.cancel()

    @staticmethod
    def _new_job(url: str, segment_titles: list[str], *, key: str | None = None) -> Job:
        return Job(
            job_id=uuid.uuid4().hex,
            url=url,
            key=key,
            segments=[
                SegmentState(index=i, title=title) for i, title in enumerate(segment_titles)
            ],
        )


def _concurrency() -> int:
    raw = os.environ.get("SMASH_GRIND_VOD_CONCURRENCY", "1")
    try:
        return max(1, int(raw))
    except ValueError:
        return 1


class EncodeGate:
    """Serialize ffmpeg/yt-dlp work so one clip cannot fan out across every core."""

    def __init__(self, limit: int | None = None) -> None:
        self._sem = threading.Semaphore(limit if limit is not None else _concurrency())

    @contextmanager
    def hold(self, job: Job | None = None) -> Iterator[None]:
        while True:
            if job is not None and job.cancelled:
                raise JobCancelled("Download cancelled")
            if self._sem.acquire(timeout=0.25):
                break
        try:
            if job is not None and job.cancelled:
                raise JobCancelled("Download cancelled")
            yield
        finally:
            self._sem.release()


job_store = JobStore()
encode_gate = EncodeGate()
