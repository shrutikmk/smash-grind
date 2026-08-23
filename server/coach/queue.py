"""In-process concurrency gate for /api/coach/ask (one GPU, many tabs)."""

from __future__ import annotations

import asyncio
import time
from contextlib import asynccontextmanager
from typing import AsyncIterator

_sem = asyncio.Semaphore(1)
_waiters = 0
_max_queue = 8


class AskBusy(Exception):
    def __init__(self, retry_after: float = 2.0):
        self.retry_after = retry_after
        super().__init__("coach ask queue full")


@asynccontextmanager
async def acquire_ask_slot(*, timeout: float = 90.0) -> AsyncIterator[None]:
    global _waiters
    if _sem.locked() and _waiters >= _max_queue:
        raise AskBusy(retry_after=2.0)
    _waiters += 1
    try:
        try:
            await asyncio.wait_for(_sem.acquire(), timeout=timeout)
        except asyncio.TimeoutError as exc:
            raise AskBusy(retry_after=5.0) from exc
        try:
            yield
        finally:
            _sem.release()
    finally:
        _waiters = max(0, _waiters - 1)


def queue_stats() -> dict:
    return {
        "busy": _sem.locked(),
        "waiters": _waiters,
        "max_queue": _max_queue,
        "concurrency": 1,
    }
