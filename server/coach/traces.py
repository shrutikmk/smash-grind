"""Append-only JSONL traces for coach asks."""

from __future__ import annotations

import json
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .paths import TRACES_PATH, ensure_coach_dirs


def new_trace_id() -> str:
    return uuid.uuid4().hex[:16]


def append_trace(record: dict[str, Any], *, path: Path | None = None) -> Path:
    ensure_coach_dirs()
    out = path or TRACES_PATH
    if "trace_id" not in record:
        record["trace_id"] = new_trace_id()
    if "ts" not in record:
        record["ts"] = datetime.now(timezone.utc).isoformat()
    with out.open("a", encoding="utf-8") as f:
        f.write(json.dumps(record, ensure_ascii=False) + "\n")
    return out


def read_traces(limit: int = 100, *, path: Path | None = None) -> list[dict[str, Any]]:
    p = path or TRACES_PATH
    if not p.is_file():
        return []
    lines = p.read_text(encoding="utf-8").splitlines()
    out: list[dict[str, Any]] = []
    for line in lines[-limit:]:
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return out
