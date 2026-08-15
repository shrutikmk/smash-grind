"""Filesystem locations for the local Ultimate Frame Data archive."""

from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
DATA_DIR = Path(os.environ.get("SMASH_GRIND_FRAMEDATA_DIR", ROOT / "data" / "framedata"))
DB_PATH = Path(os.environ.get("SMASH_GRIND_FRAMEDATA_DB", DATA_DIR / "ufd.sqlite"))
ASSETS_DIR = Path(os.environ.get("SMASH_GRIND_FRAMEDATA_ASSETS", DATA_DIR / "assets"))
PAGES_DIR = DATA_DIR / "pages"

SOURCE_ORIGIN = "https://ultimateframedata.com"
SOURCE_ROSTER = f"{SOURCE_ORIGIN}/smash"
SOURCE_STATS = f"{SOURCE_ORIGIN}/stats"
USER_AGENT = "SmashGrind/0.1 (local framedata archive; +https://ultimateframedata.com/smash)"


def ensure_dirs() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    ASSETS_DIR.mkdir(parents=True, exist_ok=True)
    PAGES_DIR.mkdir(parents=True, exist_ok=True)
