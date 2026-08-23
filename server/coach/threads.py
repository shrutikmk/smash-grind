"""Persist coach chat threads per {main, opponent}."""

from __future__ import annotations

import json
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from .paths import THREADS_DIR, ensure_coach_dirs

_SAFE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,60}$")


def thread_id(main: str, opponent: str) -> str:
    m = (main or "inkling").strip().lower()
    o = (opponent or "unknown").strip().lower()
    return f"{m}--{o}"


def thread_path(main: str, opponent: str) -> Path:
    ensure_coach_dirs()
    tid = thread_id(main, opponent)
    if not _SAFE.match(tid.replace("--", "-")):
        # still allow double-dash ids
        tid = re.sub(r"[^a-z0-9_-]", "", tid)[:80]
    return THREADS_DIR / f"{tid}.json"


def load_thread(main: str, opponent: str) -> dict[str, Any]:
    path = thread_path(main, opponent)
    if not path.is_file():
        return {
            "id": thread_id(main, opponent),
            "main": main,
            "opponent": opponent,
            "messages": [],
            "updatedAt": None,
        }
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(data, dict):
            return data
    except (OSError, json.JSONDecodeError):
        pass
    return {
        "id": thread_id(main, opponent),
        "main": main,
        "opponent": opponent,
        "messages": [],
        "updatedAt": None,
    }


def save_thread(main: str, opponent: str, messages: list[dict[str, Any]]) -> dict[str, Any]:
    ensure_coach_dirs()
    doc = {
        "id": thread_id(main, opponent),
        "main": main,
        "opponent": opponent,
        "messages": messages[-40:],
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    }
    path = thread_path(main, opponent)
    path.write_text(json.dumps(doc, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return doc
