"""On-disk paths for the coach index, traces, threads, and goldens."""

from __future__ import annotations

import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = Path(os.environ.get("SMASH_GRIND_DATA_DIR", PROJECT_ROOT / "data"))
NOTES_DIR = Path(os.environ.get("SMASH_GRIND_NOTES_DIR", DATA_DIR / "notes"))
FRAMEDATA_DIR = Path(os.environ.get("SMASH_GRIND_FRAMEDATA_DIR", DATA_DIR / "framedata"))
STATS_DIR = Path(os.environ.get("SMASH_GRIND_STATS_DIR", DATA_DIR / "stats"))
COACH_DIR = Path(os.environ.get("SMASH_GRIND_COACH_DIR", DATA_DIR / "coach"))
WIKI_DIR = Path(os.environ.get("SMASH_GRIND_WIKI_DIR", DATA_DIR / "wiki"))

INDEX_DB = COACH_DIR / "index.sqlite"
TRACES_PATH = COACH_DIR / "traces.jsonl"
THREADS_DIR = COACH_DIR / "threads"
GOLDENS_PATH = COACH_DIR / "goldens.jsonl"
EVAL_BASELINE_PATH = COACH_DIR / "eval-baseline.json"
PROMPT_PATH = PROJECT_ROOT / "prompts" / "coach-system.md"
ORGANIZE_PROMPT_PATH = PROJECT_ROOT / "prompts" / "notes-organizer.md"
TOPICS_PROMPT_PATH = PROJECT_ROOT / "prompts" / "notes-topics.md"
UFD_DB = FRAMEDATA_DIR / "ufd.sqlite"
STATS_DB = STATS_DIR / "stats.sqlite"

SCHEMA_VERSION = 1

# Small sentence embedding model (never Qwen). Optional — FTS still works without it.
EMBED_MODEL_DIR = Path(
    os.environ.get(
        "SMASH_GRIND_EMBED_MODEL",
        Path.home() / "models" / "all-MiniLM-L6-v2",
    )
)


def ensure_coach_dirs() -> None:
    COACH_DIR.mkdir(parents=True, exist_ok=True)
    THREADS_DIR.mkdir(parents=True, exist_ok=True)
    WIKI_DIR.mkdir(parents=True, exist_ok=True)
