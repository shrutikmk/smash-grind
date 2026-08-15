"""SQLite schema and helpers for the local Ultimate Frame Data archive."""

from __future__ import annotations

import sqlite3
from pathlib import Path

from .paths import DB_PATH, ensure_dirs

SCHEMA = """
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS characters (
  id INTEGER PRIMARY KEY,
  ufd_slug TEXT NOT NULL UNIQUE,
  fighter_slug TEXT NOT NULL,
  form TEXT,
  name TEXT NOT NULL,
  source_url TEXT NOT NULL,
  scraped_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS moves (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  category_label TEXT NOT NULL,
  sort_index INTEGER NOT NULL,
  name TEXT NOT NULL,
  startup TEXT,
  total_frames TEXT,
  landing_lag TEXT,
  notes TEXT,
  base_damage TEXT,
  shield_lag TEXT,
  shield_stun TEXT,
  which_hitbox TEXT,
  advantage TEXT,
  active_frames TEXT,
  end_lag TEXT,
  hops_autocancel TEXT,
  hops_actionable TEXT,
  extra_json TEXT
);

CREATE TABLE IF NOT EXISTS move_assets (
  id INTEGER PRIMARY KEY,
  move_id INTEGER NOT NULL REFERENCES moves(id) ON DELETE CASCADE,
  sort_index INTEGER NOT NULL,
  label TEXT,
  variant TEXT NOT NULL DEFAULT 'standard',
  source_url TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  kind TEXT NOT NULL,
  bytes INTEGER,
  sha256 TEXT
);

CREATE TABLE IF NOT EXISTS character_stats (
  id INTEGER PRIMARY KEY,
  character_id INTEGER NOT NULL REFERENCES characters(id) ON DELETE CASCADE,
  sort_index INTEGER NOT NULL,
  key TEXT NOT NULL,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS stat_tables (
  id INTEGER PRIMARY KEY,
  table_key TEXT NOT NULL UNIQUE,
  title TEXT NOT NULL,
  notes TEXT,
  sort_index INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stat_rows (
  id INTEGER PRIMARY KEY,
  table_id INTEGER NOT NULL REFERENCES stat_tables(id) ON DELETE CASCADE,
  sort_index INTEGER NOT NULL,
  character_name TEXT,
  fighter_slug TEXT,
  cells_json TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_characters_fighter ON characters(fighter_slug);
CREATE INDEX IF NOT EXISTS idx_moves_character ON moves(character_id);
CREATE INDEX IF NOT EXISTS idx_moves_name ON moves(name);
CREATE INDEX IF NOT EXISTS idx_assets_move ON move_assets(move_id);
CREATE INDEX IF NOT EXISTS idx_assets_path ON move_assets(rel_path);
CREATE INDEX IF NOT EXISTS idx_stats_character ON character_stats(character_id);
"""


def connect(db_path: Path | None = None) -> sqlite3.Connection:
    ensure_dirs()
    path = db_path or DB_PATH
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path))
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA journal_mode = WAL")
    return conn


def init_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    conn.commit()


def set_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        "INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )


def get_meta(conn: sqlite3.Connection, key: str) -> str | None:
    row = conn.execute("SELECT value FROM meta WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else None
