"""Per-VOD job locks and encode-slot limits."""

from __future__ import annotations

import threading
import time

from server.vods.jobs import EncodeGate, JobCancelled, JobStatus, JobStore


def test_claim_reuses_in_flight_job():
    store = JobStore()
    first, created = store.claim("vod:abc", "https://youtu.be/dQw4w9wgGcQ", ["set"])
    first.status = JobStatus.RUNNING
    second, created_again = store.claim("vod:abc", "https://youtu.be/dQw4w9wgGcQ", ["set"])
    assert created is True
    assert created_again is False
    assert first.job_id == second.job_id


def test_claim_allows_retry_after_error():
    store = JobStore()
    first, _ = store.claim("vod:abc", "https://youtu.be/dQw4w9wgGcQ", ["set"])
    first.status = JobStatus.ERROR
    second, created = store.claim("vod:abc", "https://youtu.be/dQw4w9wgGcQ", ["set"])
    assert created is True
    assert first.job_id != second.job_id


def test_cancel_key_marks_running_job():
    store = JobStore()
    job, _ = store.claim("vod:abc", "https://youtu.be/dQw4w9wgGcQ", ["set"])
    job.status = JobStatus.RUNNING
    cancelled = store.cancel_key("vod:abc")
    assert cancelled is job
    assert job.cancelled is True
    assert job.status is JobStatus.CANCELLED


def test_encode_gate_serializes_work():
    gate = EncodeGate(limit=1)
    current = 0
    max_seen = 0
    lock = threading.Lock()

    def work() -> None:
        nonlocal current, max_seen
        with gate.hold():
            with lock:
                current += 1
                max_seen = max(max_seen, current)
            time.sleep(0.05)
            with lock:
                current -= 1

    threads = [threading.Thread(target=work) for _ in range(4)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert max_seen == 1


def test_encode_gate_aborts_when_cancelled():
    store = JobStore()
    job, _ = store.claim("vod:abc", "https://youtu.be/dQw4w9wgGcQ", ["set"])
    job.cancel()
    gate = EncodeGate(limit=1)
    try:
        with gate.hold(job):
            raise AssertionError("cancelled job should not enter the encode slot")
    except JobCancelled:
        pass
