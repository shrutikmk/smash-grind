"""Child-process tracking: timeout and cancel must actually kill the helper."""

from __future__ import annotations

import sys
import time

import pytest

from server.vods.jobs import Job, JobCancelled, JobStatus, SegmentState
from server.vods.procs import process_registry, run_tracked


def _sleeper() -> list[str]:
    return [sys.executable, "-c", "import time; time.sleep(30)"]


def _job() -> Job:
    return Job(job_id="job1", url="https://example.test", segments=[SegmentState(0, "clip")])


def test_run_tracked_times_out_and_reaps():
    before = time.monotonic()
    with pytest.raises(TimeoutError):
        run_tracked(_sleeper(), timeout_seconds=0.4)
    assert time.monotonic() - before < 5
    assert process_registry._procs == {}


def test_run_tracked_cancel_kills_process():
    job = _job()
    job.status = JobStatus.RUNNING
    caught: list[BaseException] = []

    def worker() -> None:
        try:
            run_tracked(_sleeper(), job=job)
        except JobCancelled as exc:
            caught.append(exc)

    import threading

    thread = threading.Thread(target=worker)
    thread.start()
    time.sleep(0.3)
    job.cancel()
    process_registry.kill_job(job.job_id)
    thread.join(timeout=3)
    assert not thread.is_alive()
    assert caught
    assert process_registry._procs == {}
