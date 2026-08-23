"""Process-level coach metrics."""

from __future__ import annotations

import threading
import time
from collections import deque
from typing import Any

from .queue import queue_stats
from .traces import read_traces

_lock = threading.Lock()
_counters = {
    "asks": 0,
    "retrieves": 0,
    "errors": 0,
    "timeouts": 0,
    "empty_retrieves": 0,
    "tool_calls": 0,
    "tool_failures": 0,
}
_latencies: deque[float] = deque(maxlen=200)
_ttfb: deque[float] = deque(maxlen=200)
_chunks_by_kind: dict[str, int] = {}
_prompt_tokens = 0
_completion_tokens = 0


def incr(key: str, n: int = 1) -> None:
    with _lock:
        _counters[key] = _counters.get(key, 0) + n


def note_latency(total_ms: float, ttfb_ms: float | None = None) -> None:
    with _lock:
        _latencies.append(total_ms)
        if ttfb_ms is not None:
            _ttfb.append(ttfb_ms)


def note_chunks(kinds: list[str]) -> None:
    with _lock:
        for k in kinds:
            _chunks_by_kind[k] = _chunks_by_kind.get(k, 0) + 1


def note_tokens(prompt: int = 0, completion: int = 0) -> None:
    global _prompt_tokens, _completion_tokens
    with _lock:
        _prompt_tokens += prompt
        _completion_tokens += completion


def _pct(values: list[float], p: float) -> float | None:
    if not values:
        return None
    s = sorted(values)
    idx = min(len(s) - 1, max(0, int(round((p / 100.0) * (len(s) - 1)))))
    return round(s[idx], 1)


def snapshot() -> dict[str, Any]:
    with _lock:
        lat = list(_latencies)
        ttfb = list(_ttfb)
        return {
            "counters": dict(_counters),
            "tokens": {"prompt": _prompt_tokens, "completion": _completion_tokens},
            "latency_ms": {
                "total_p50": _pct(lat, 50),
                "total_p95": _pct(lat, 95),
                "ttfb_p50": _pct(ttfb, 50),
                "ttfb_p95": _pct(ttfb, 95),
                "samples": len(lat),
            },
            "chunks_by_kind": dict(_chunks_by_kind),
            "queue": queue_stats(),
            "recent_traces": read_traces(20),
        }
