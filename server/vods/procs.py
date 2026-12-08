"""Track ffmpeg/yt-dlp child processes so stop/cancel actually kills them."""

from __future__ import annotations

import atexit
import os
import signal
import subprocess
import threading
import time
from collections.abc import Callable
from typing import IO, Any

from .jobs import Job, JobCancelled


def ffmpeg_thread_count() -> int:
    raw = os.environ.get("SMASH_GRIND_FFMPEG_THREADS", "2")
    try:
        return max(1, int(raw))
    except ValueError:
        return 2


def ffmpeg_thread_args() -> list[str]:
    n = str(ffmpeg_thread_count())
    return ["-threads", n]


def ffmpeg_x264_args() -> list[str]:
    n = str(ffmpeg_thread_count())
    return ["-x264-params", f"threads={n}"]


class ProcessRegistry:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._procs: dict[int, tuple[subprocess.Popen[Any], str | None]] = {}

    def add(self, proc: subprocess.Popen[Any], *, job_id: str | None = None) -> None:
        with self._lock:
            self._procs[proc.pid] = (proc, job_id)

    def remove(self, proc: subprocess.Popen[Any]) -> None:
        with self._lock:
            self._procs.pop(proc.pid, None)

    def kill_job(self, job_id: str) -> None:
        with self._lock:
            targets = [proc for proc, key in self._procs.values() if key == job_id]
        for proc in targets:
            _terminate(proc)

    def kill_all(self) -> None:
        with self._lock:
            targets = [proc for proc, _ in self._procs.values()]
        for proc in targets:
            _terminate(proc)

    def spawn(
        self,
        cmd: list[str],
        *,
        job_id: str | None = None,
        stdout: int | IO[Any] | None = subprocess.PIPE,
        stderr: int | IO[Any] | None = subprocess.PIPE,
        text: bool = True,
    ) -> subprocess.Popen[Any]:
        proc = subprocess.Popen(
            cmd,
            stdout=stdout,
            stderr=stderr,
            text=text,
            start_new_session=True,
        )
        self.add(proc, job_id=job_id)
        return proc


process_registry = ProcessRegistry()
atexit.register(process_registry.kill_all)


def _terminate(proc: subprocess.Popen[Any]) -> None:
    if proc.poll() is not None:
        return
    try:
        os.killpg(proc.pid, signal.SIGTERM)
    except (ProcessLookupError, PermissionError, OSError):
        try:
            proc.terminate()
        except OSError:
            return
    try:
        proc.wait(timeout=1.5)
        return
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError, OSError):
        try:
            proc.kill()
        except OSError:
            pass
    try:
        proc.wait(timeout=1)
    except subprocess.TimeoutExpired:
        pass


def run_tracked(
    cmd: list[str],
    *,
    job: Job | None = None,
    timeout_seconds: float | None = None,
    on_stdout_line: Callable[[str], None] | None = None,
) -> tuple[int, str]:
    """Run a helper in its own process group. Kill it on timeout, cancel, or shutdown."""
    job_id = job.job_id if job is not None else None
    proc = process_registry.spawn(cmd, job_id=job_id)
    stderr_chunks: list[str] = []
    timed_out = False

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

    def watch_timeout() -> None:
        nonlocal timed_out
        if timeout_seconds is None:
            return
        try:
            proc.wait(timeout=timeout_seconds)
        except subprocess.TimeoutExpired:
            timed_out = True
            _terminate(proc)

    timeout_thread: threading.Thread | None = None
    if timeout_seconds is not None:
        timeout_thread = threading.Thread(target=watch_timeout, daemon=True)
        timeout_thread.start()

    def watch_cancel() -> None:
        if job is None:
            return
        while proc.poll() is None:
            if job.cancelled:
                _terminate(proc)
                return
            time.sleep(0.2)

    cancel_thread: threading.Thread | None = None
    if job is not None:
        cancel_thread = threading.Thread(target=watch_cancel, daemon=True)
        cancel_thread.start()

    try:
        if on_stdout_line is not None and proc.stdout is not None:
            for line in proc.stdout:
                if job is not None and job.cancelled:
                    _terminate(proc)
                    raise JobCancelled("Download cancelled")
                on_stdout_line(line)
        return_code = proc.wait()
    except JobCancelled:
        _terminate(proc)
        raise
    finally:
        if timeout_thread is not None:
            timeout_thread.join(timeout=1)
        if cancel_thread is not None:
            cancel_thread.join(timeout=1)
        stderr_thread.join(timeout=5)
        process_registry.remove(proc)

    if job is not None and job.cancelled:
        raise JobCancelled("Download cancelled")
    if timed_out:
        raise TimeoutError("process timed out")
    return return_code, "".join(stderr_chunks).strip()
