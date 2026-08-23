#!/usr/bin/env python3
"""Download Ultimate Frame Data pages, hitbox GIFs, and stats into a local SQLite archive.

Source: https://ultimateframedata.com/smash
Re-run: python3 scripts/pull-ufd-framedata.py
        python3 scripts/pull-ufd-framedata.py --character fox
        python3 scripts/pull-ufd-framedata.py --skip-assets

Polite local archive: identifiable User-Agent, serial page fetches, limited
parallel asset downloads, skip files that already exist. Data is attributed to
Ultimate Frame Data / MetalMusicMan and the farmers listed on the site.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from server.framedata.db import connect, init_schema, set_meta  # noqa: E402
from server.framedata.parse import (  # noqa: E402
    CharacterPage,
    RosterEntry,
    absolute_asset_url,
    extra_json,
    fighter_slug_for,
    parse_character_page,
    parse_roster,
    parse_stats_page,
)
from server.framedata.paths import (  # noqa: E402
    ASSETS_DIR,
    PAGES_DIR,
    SOURCE_ORIGIN,
    SOURCE_ROSTER,
    SOURCE_STATS,
    USER_AGENT,
    ensure_dirs,
)


def log(msg: str) -> None:
    print(msg, flush=True)


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def fetch_bytes(url: str, timeout: float = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "*/*"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()


def fetch_text(url: str) -> str:
    return fetch_bytes(url).decode("utf-8", "replace")


def quote_asset_url(url: str) -> str:
    parts = urllib.parse.urlsplit(url)
    path = urllib.parse.quote(parts.path, safe="/")
    return urllib.parse.urlunsplit((parts.scheme, parts.netloc, path, parts.query, parts.fragment))


def download_priority(rel_path: str) -> tuple[int, str]:
    """Fetch the GIFs the UI shows before the much larger hitbox-ID variants."""
    return (1 if rel_path.startswith("hitboxes-id/") else 0, rel_path)


def download_asset(
    rel_path: str, dest: Path, force: bool, attempts: int = 3
) -> tuple[str, int | None, str | None, str | None]:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and dest.stat().st_size > 0 and not force:
        data = dest.read_bytes()
        return rel_path, len(data), hashlib.sha256(data).hexdigest(), None
    url = quote_asset_url(absolute_asset_url(rel_path))
    error = "unknown error"
    for attempt in range(attempts):
        try:
            data = fetch_bytes(url)
        except urllib.error.HTTPError as exc:
            # 404/300 mean the file simply is not there; retrying will not help.
            return rel_path, None, None, f"HTTP {exc.code}"
        except Exception as exc:  # dropped connections, timeouts, DNS blips
            error = getattr(exc, "reason", None) or f"{type(exc).__name__}: {exc}"
            if attempt < attempts - 1:
                time.sleep(1.5 * (attempt + 1))
            continue
        dest.write_bytes(data)
        return rel_path, len(data), hashlib.sha256(data).hexdigest(), None
    return rel_path, None, None, str(error)


def replace_character(conn, page: CharacterPage, asset_meta: dict[str, tuple[int | None, str | None]]) -> None:
    conn.execute("DELETE FROM characters WHERE ufd_slug = ?", (page.ufd_slug,))
    cur = conn.execute(
        """
        INSERT INTO characters (ufd_slug, fighter_slug, form, name, source_url, scraped_at)
        VALUES (?, ?, ?, ?, ?, ?)
        """,
        (page.ufd_slug, page.fighter_slug, page.form, page.name, page.source_url, utc_now()),
    )
    character_id = cur.lastrowid
    for sort_index, (key, value) in enumerate(page.stats):
        conn.execute(
            "INSERT INTO character_stats (character_id, sort_index, key, value) VALUES (?, ?, ?, ?)",
            (character_id, sort_index, key, value),
        )
    for move in page.moves:
        cur = conn.execute(
            """
            INSERT INTO moves (
              character_id, category, category_label, sort_index, name,
              startup, total_frames, landing_lag, notes, base_damage,
              shield_lag, shield_stun, which_hitbox, advantage, active_frames,
              end_lag, hops_autocancel, hops_actionable, extra_json
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                character_id,
                move.category,
                move.category_label,
                move.sort_index,
                move.name,
                move.fields.get("startup"),
                move.fields.get("total_frames"),
                move.fields.get("landing_lag"),
                move.fields.get("notes"),
                move.fields.get("base_damage"),
                move.fields.get("shield_lag"),
                move.fields.get("shield_stun"),
                move.fields.get("which_hitbox"),
                move.fields.get("advantage"),
                move.fields.get("active_frames"),
                move.fields.get("end_lag"),
                move.fields.get("hops_autocancel"),
                move.fields.get("hops_actionable"),
                extra_json(move),
            ),
        )
        move_id = cur.lastrowid
        asset_index = 0
        for asset in move.assets:
            if asset.synthesized and asset.rel_path not in asset_meta:
                continue
            size, digest = asset_meta.get(asset.rel_path, (None, None))
            kind = Path(asset.rel_path).suffix.lstrip(".").lower() or "bin"
            conn.execute(
                """
                INSERT INTO move_assets (
                  move_id, sort_index, label, variant, source_url, rel_path, kind, bytes, sha256
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    move_id,
                    asset_index,
                    asset.label or None,
                    asset.variant,
                    absolute_asset_url(asset.rel_path),
                    asset.rel_path,
                    kind,
                    size,
                    digest,
                ),
            )
            asset_index += 1


def replace_stats(conn, tables) -> None:
    conn.execute("DELETE FROM stat_rows")
    conn.execute("DELETE FROM stat_tables")
    for index, table in enumerate(tables):
        cur = conn.execute(
            "INSERT INTO stat_tables (table_key, title, notes, sort_index) VALUES (?, ?, ?, ?)",
            (table.table_key, table.title, table.notes or None, index),
        )
        table_id = cur.lastrowid
        for row_index, row in enumerate(table.rows):
            name = row.get("Character") or row.get("character") or ""
            conn.execute(
                """
                INSERT INTO stat_rows (table_id, sort_index, character_name, fighter_slug, cells_json)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    table_id,
                    row_index,
                    name or None,
                    fighter_slug_for(name.lower().replace(" ", "_").replace(".", "").replace("&", "and")) if name else None,
                    json.dumps(row, ensure_ascii=False),
                ),
            )


def wanted(entry: RosterEntry, filters: set[str]) -> bool:
    if not filters:
        return True
    keys = {entry.ufd_slug, entry.fighter_slug, entry.name.lower().replace(" ", "-")}
    if entry.form:
        keys.add(entry.form)
    return bool(keys & filters)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--character", action="append", default=[], help="UFD slug, fighter slug, or name (repeatable)")
    parser.add_argument("--skip-assets", action="store_true", help="Parse pages into SQLite without downloading GIFs")
    parser.add_argument("--force-html", action="store_true", help="Re-fetch character pages even if cached")
    parser.add_argument("--force-assets", action="store_true", help="Re-download GIFs even if present")
    parser.add_argument("--workers", type=int, default=4, help="Parallel asset downloads (default 4)")
    parser.add_argument("--delay", type=float, default=0.25, help="Seconds between page fetches")
    args = parser.parse_args()

    ensure_dirs()
    filters = {item.strip().lower().replace(" ", "_").replace("-", "_") for item in args.character}
    # also accept hyphen form
    filters |= {item.replace("_", "-") for item in list(filters)}

    log(f"Fetching roster {SOURCE_ROSTER}")
    roster_html = fetch_text(SOURCE_ROSTER)
    (PAGES_DIR / "_roster.html").write_text(roster_html, encoding="utf-8")
    roster = parse_roster(roster_html)
    selected = [entry for entry in roster if wanted(entry, filters)]
    if not selected:
        print("error: no characters matched", file=sys.stderr)
        return 1
    log(f"Characters: {len(selected)} (of {len(roster)} on UFD)")

    pages: list[CharacterPage] = []
    asset_rels: set[str] = set()
    for i, entry in enumerate(selected, start=1):
        url = SOURCE_ORIGIN + entry.href
        cache = PAGES_DIR / f"{entry.ufd_slug}.html"
        if cache.exists() and not args.force_html:
            html = cache.read_text(encoding="utf-8")
            log(f"[{i}/{len(selected)}] cached {entry.ufd_slug}")
        else:
            if i > 1 and args.delay > 0:
                time.sleep(args.delay)
            log(f"[{i}/{len(selected)}] fetch {url}")
            html = fetch_text(url)
            cache.write_text(html, encoding="utf-8")
        page = parse_character_page(html, url)
        if not page.name or page.name.lower() == entry.ufd_slug:
            page.name = entry.name
        pages.append(page)
        for move in page.moves:
            for asset in move.assets:
                asset_rels.add(asset.rel_path)

    log(f"Fetching stats {SOURCE_STATS}")
    stats_html = fetch_text(SOURCE_STATS)
    (PAGES_DIR / "_stats.html").write_text(stats_html, encoding="utf-8")
    stat_tables = parse_stats_page(stats_html)
    log(f"Stat tables: {len(stat_tables)}")

    asset_meta: dict[str, tuple[int | None, str | None]] = {}
    if not args.skip_assets:
        log(f"Assets to fetch: {len(asset_rels)} (workers={args.workers})")
        jobs = []
        with ThreadPoolExecutor(max_workers=max(1, args.workers)) as pool:
            for rel in sorted(asset_rels, key=download_priority):
                dest = ASSETS_DIR / rel
                jobs.append(pool.submit(download_asset, rel, dest, args.force_assets))
            done = 0
            missing = 0
            for fut in as_completed(jobs):
                try:
                    rel, size, digest, err = fut.result()
                except Exception as exc:  # never lose a long run to one bad asset
                    rel, size, digest, err = "?", None, None, f"{type(exc).__name__}: {exc}"
                done += 1
                if err:
                    missing += 1
                    if "404" not in err:
                        log(f"  asset fail {rel}: {err}")
                else:
                    asset_meta[rel] = (size, digest)
                if done % 100 == 0 or done == len(jobs):
                    log(f"  assets {done}/{len(jobs)} ({missing} missing)")
    else:
        log("Skipping asset downloads")
        for rel in asset_rels:
            dest = ASSETS_DIR / rel
            if dest.exists() and dest.stat().st_size > 0:
                data = dest.read_bytes()
                asset_meta[rel] = (len(data), hashlib.sha256(data).hexdigest())

    conn = connect()
    init_schema(conn)
    try:
        if not filters:
            # Full refresh: drop characters not in this run so stale slugs disappear.
            keep = [p.ufd_slug for p in pages]
            if keep:
                placeholders = ",".join("?" * len(keep))
                conn.execute(f"DELETE FROM characters WHERE ufd_slug NOT IN ({placeholders})", keep)
        for page in pages:
            replace_character(conn, page, asset_meta)
        if not filters:
            replace_stats(conn, stat_tables)
        set_meta(conn, "source", SOURCE_ORIGIN)
        set_meta(conn, "scraped_at", utc_now())
        set_meta(conn, "character_count", str(len(pages)))
        set_meta(conn, "asset_count", str(len(asset_meta)))
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()

    move_count = sum(len(p.moves) for p in pages)
    gif_count = sum(1 for p in pages for m in p.moves for a in m.assets if a.rel_path.lower().endswith(".gif"))
    log(f"Wrote {len(pages)} characters, {move_count} moves, {len(asset_meta)} stored assets ({gif_count} gif refs)")
    log(f"DB: {ROOT / 'data' / 'framedata' / 'ufd.sqlite'}")
    log(f"Assets: {ASSETS_DIR}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
