"""Project-local library paths. All durable media and notes stay under data/.

Layout (see data/README.md):

    data/media/{images|videos|clips}/{ab}/{id}{ext}
    data/notes/{storeId}.json
    data/vods/{ab}/{id}.mp4
    data/scratch/{clips,downloads,analyze}/
    data/cache/yt-dlp/
    data/cookies/
    data/framedata/
"""

from __future__ import annotations

import json
import os
import re
import shutil
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Literal

PROJECT_ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("SMASH_GRIND_DATA_DIR", PROJECT_ROOT / "data"))
MEDIA_DIR = Path(os.environ.get("SMASH_GRIND_MEDIA_DIR", DATA_DIR / "media"))
VODS_DIR = Path(os.environ.get("SMASH_GRIND_VODS_DIR", DATA_DIR / "vods"))
SCRATCH_DIR = Path(os.environ.get("SMASH_GRIND_SCRATCH_DIR", DATA_DIR / "scratch"))
CACHE_DIR = Path(os.environ.get("SMASH_GRIND_CACHE_DIR", DATA_DIR / "cache"))
COOKIES_DIR = Path(os.environ.get("SMASH_GRIND_COOKIES_DIR", DATA_DIR / "cookies"))
FRAMEDATA_DIR = Path(os.environ.get("SMASH_GRIND_FRAMEDATA_DIR", DATA_DIR / "framedata"))
NOTES_DIR = Path(os.environ.get("SMASH_GRIND_NOTES_DIR", DATA_DIR / "notes"))
CATALOG_DIR = Path(os.environ.get("SMASH_GRIND_CATALOG_DIR", DATA_DIR / "catalog"))

SCRATCH_CLIPS_DIR = SCRATCH_DIR / "clips"
SCRATCH_DOWNLOADS_DIR = SCRATCH_DIR / "downloads"
SCRATCH_ANALYZE_DIR = SCRATCH_DIR / "analyze"
YTDLP_CACHE_DIR = CACHE_DIR / "yt-dlp"

MediaKind = Literal["images", "videos", "clips"]
MEDIA_KINDS: tuple[MediaKind, ...] = ("images", "videos", "clips")
SAFE_ID = re.compile(r"^[a-f0-9]{8,64}$")
SAFE_STORE_ID = re.compile(r"^[a-z0-9][a-z0-9_-]{0,79}$")

IMAGE_EXT = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".gif": "image/gif",
    ".webp": "image/webp",
    ".avif": "image/avif",
    ".bmp": "image/bmp",
}
VIDEO_EXT = {
    ".mp4": "video/mp4",
    ".webm": "video/webm",
    ".mov": "video/quicktime",
    ".m4v": "video/x-m4v",
    ".mkv": "video/x-matroska",
    ".ogv": "video/ogg",
}


def shard(media_id: str) -> str:
    return media_id[:2]


def kind_from_mime(mime: str, name: str = "", *, clip: bool = False) -> MediaKind:
    if clip:
        return "clips"
    lowered = (mime or "").lower()
    ext = Path(name).suffix.lower()
    if lowered.startswith("image/") or ext in IMAGE_EXT:
        return "images"
    return "videos"


def ext_for(name: str, mime: str = "") -> str:
    ext = Path(name).suffix.lower()
    if ext in IMAGE_EXT or ext in VIDEO_EXT:
        return ext
    mime_map = {**{v: k for k, v in IMAGE_EXT.items()}, **{v: k for k, v in VIDEO_EXT.items()}}
    return mime_map.get((mime or "").lower(), "")


def ensure_layout() -> None:
    for path in (
        MEDIA_DIR,
        *(MEDIA_DIR / kind for kind in MEDIA_KINDS),
        VODS_DIR,
        SCRATCH_CLIPS_DIR,
        SCRATCH_DOWNLOADS_DIR,
        SCRATCH_ANALYZE_DIR,
        YTDLP_CACHE_DIR,
        COOKIES_DIR,
        FRAMEDATA_DIR,
        NOTES_DIR,
        CATALOG_DIR,
    ):
        path.mkdir(parents=True, exist_ok=True)


def _move(src: Path, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists():
        dest.unlink()
    try:
        src.rename(dest)
    except OSError:
        shutil.copy2(src, dest)
        src.unlink()


def media_dest(media_id: str, kind: MediaKind, ext: str) -> tuple[Path, Path]:
    folder = MEDIA_DIR / kind / shard(media_id)
    folder.mkdir(parents=True, exist_ok=True)
    return folder / f"{media_id}{ext}", folder / f"{media_id}.json"


def find_media(media_id: str) -> Path | None:
    if not SAFE_ID.match(media_id):
        return None
    prefix = shard(media_id)
    for kind in MEDIA_KINDS:
        folder = MEDIA_DIR / kind / prefix
        if not folder.is_dir():
            continue
        for path in folder.iterdir():
            if path.name.startswith(media_id) and path.suffix != ".json" and path.is_file():
                return path
    legacy = MEDIA_DIR / media_id
    if legacy.is_file():
        return legacy
    return None


def media_meta_path(media_id: str, file_path: Path | None = None) -> Path:
    if file_path is not None:
        return file_path.with_name(f"{media_id}.json")
    found = find_media(media_id)
    if found is not None:
        return found.with_name(f"{media_id}.json")
    return MEDIA_DIR / f"{media_id}.json"


def read_media_meta(media_id: str, file_path: Path | None = None) -> dict | None:
    path = media_meta_path(media_id, file_path)
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None


def write_media_meta(media_id: str, meta: dict, file_path: Path) -> Path:
    dest = file_path.with_name(f"{media_id}.json")
    dest.write_text(json.dumps(meta, indent=2), encoding="utf-8")
    return dest


def put_media_file(
    src: Path,
    *,
    name: str,
    mime: str,
    kind: MediaKind = "videos",
    media_id: str | None = None,
) -> dict[str, object]:
    if not src.is_file() or src.stat().st_size == 0:
        raise ValueError("Media file is empty")
    ensure_layout()
    media_id = (media_id or uuid.uuid4().hex).lower()
    ext = ext_for(name, mime) or src.suffix.lower()
    dest, _meta_path = media_dest(media_id, kind, ext)
    _move(src, dest)
    size = dest.stat().st_size
    rel = str(dest.relative_to(MEDIA_DIR))
    meta = {
        "id": media_id,
        "kind": kind,
        "name": name,
        "mime": mime,
        "size": size,
        "rel": rel,
        "createdAt": datetime.now(timezone.utc).isoformat(),
    }
    write_media_meta(media_id, meta, dest)
    return {
        "id": media_id,
        "url": f"/api/media/{media_id}",
        "mime": mime,
        "name": name,
        "size": size,
        "kind": kind,
    }


def delete_media(media_id: str) -> bool:
    found = find_media(media_id)
    meta = media_meta_path(media_id, found)
    deleted = False
    if found is not None and found.is_file():
        found.unlink()
        deleted = True
    if meta.is_file():
        meta.unlink()
        deleted = True
    legacy_meta = MEDIA_DIR / f"{media_id}.json"
    if legacy_meta.is_file():
        legacy_meta.unlink()
        deleted = True
    return deleted


def vod_path(vod_id: str) -> Path:
    return VODS_DIR / shard(vod_id) / f"{vod_id}.mp4"


def find_vod(vod_id: str) -> Path | None:
    if not SAFE_ID.match(vod_id):
        return None
    sharded = vod_path(vod_id)
    if sharded.is_file():
        return sharded
    legacy = VODS_DIR / f"{vod_id}.mp4"
    if legacy.is_file():
        return legacy
    return None


def delete_vod(vod_id: str) -> bool:
    deleted = False
    found = find_vod(vod_id)
    if found is not None:
        found.unlink()
        deleted = True
    for folder in (VODS_DIR, VODS_DIR / shard(vod_id), SCRATCH_CLIPS_DIR, SCRATCH_DOWNLOADS_DIR):
        if not folder.is_dir():
            continue
        for leftover in folder.glob(f"{vod_id}*"):
            leftover.unlink(missing_ok=True)
            deleted = True
        for leftover in folder.glob(f".{vod_id}*"):
            leftover.unlink(missing_ok=True)
            deleted = True
    return deleted


def scratch_clip_path(name: str) -> Path:
    SCRATCH_CLIPS_DIR.mkdir(parents=True, exist_ok=True)
    return SCRATCH_CLIPS_DIR / name


def analyze_job_dir(job_id: str) -> Path:
    path = SCRATCH_ANALYZE_DIR / job_id
    path.mkdir(parents=True, exist_ok=True)
    return path


SAFE_ANALYZE_STEM = re.compile(r"^[A-Za-z0-9._-]{1,120}$")
LOCAL_VIDEO_KINDS = ("vod", "analyze", "media", "clip")


def _local_video_row(
    kind: str,
    file_id: str,
    path: Path,
    *,
    title: str,
    group: str,
) -> dict[str, object]:
    stat = path.stat()
    return {
        "kind": kind,
        "id": file_id,
        "title": title,
        "name": path.name,
        "size": stat.st_size,
        "mtime": stat.st_mtime,
        "group": group,
    }


def _analyze_cache_title(stem: str) -> str:
    lower = stem.lower()
    if lower.startswith("youtube-"):
        return f"YouTube {stem.split('-', 1)[-1]}"
    if lower.startswith("twitch-"):
        return f"Twitch {stem.split('-', 1)[-1]}"
    if lower.startswith("twitter-"):
        return f"X {stem.split('-', 1)[-1]}"
    return stem


def list_local_videos() -> list[dict[str, object]]:
    """Study VODs, analyze-cache copies, uploads, and clips that are already on disk."""
    rows: list[dict[str, object]] = []
    if VODS_DIR.is_dir():
        for path in VODS_DIR.rglob("*.mp4"):
            if not path.is_file() or path.name.startswith("."):
                continue
            vod_id = path.stem.lower()
            if not SAFE_ID.match(vod_id):
                continue
            rows.append(_local_video_row("vod", vod_id, path, title=vod_id, group="Study VODs"))
    if SCRATCH_ANALYZE_DIR.is_dir():
        for path in SCRATCH_ANALYZE_DIR.iterdir():
            if not path.is_file() or path.suffix.lower() != ".mp4":
                continue
            if not SAFE_ANALYZE_STEM.match(path.stem):
                continue
            rows.append(
                _local_video_row(
                    "analyze",
                    path.stem,
                    path,
                    title=_analyze_cache_title(path.stem),
                    group="Analyze cache",
                )
            )
    for kind, group, folder_name in (("media", "Uploads", "videos"), ("clip", "Clips", "clips")):
        folder = MEDIA_DIR / folder_name
        if not folder.is_dir():
            continue
        for path in folder.rglob("*"):
            if not path.is_file() or path.suffix.lower() not in VIDEO_EXT:
                continue
            media_id = path.stem.lower()
            if not SAFE_ID.match(media_id):
                continue
            meta = read_media_meta(media_id, path) or {}
            title = str(meta.get("name") or path.name)
            rows.append(_local_video_row(kind, media_id, path, title=title, group=group))
    rows.sort(key=lambda row: (-float(row["mtime"]), str(row["title"])))
    return rows


def resolve_local_video(kind: str, file_id: str) -> Path | None:
    bucket = (kind or "").strip().lower()
    ident = (file_id or "").strip()
    if bucket == "vod":
        return find_vod(ident.lower())
    if bucket in {"media", "clip"}:
        found = find_media(ident.lower())
        if found is None or found.suffix.lower() not in VIDEO_EXT:
            return None
        if bucket == "clip" and "clips" not in found.parts:
            return None
        if bucket == "media" and "videos" not in found.parts:
            return None
        return found
    if bucket == "analyze":
        if not SAFE_ANALYZE_STEM.match(ident):
            return None
        path = (SCRATCH_ANALYZE_DIR / f"{ident}.mp4").resolve()
        root = SCRATCH_ANALYZE_DIR.resolve()
        if path.parent != root or not path.is_file():
            return None
        return path
    return None


def migrate_legacy_media() -> int:
    """Move flat data/media/{id} blobs into kind/shard folders. Keeps the same id."""
    if not MEDIA_DIR.is_dir():
        return 0
    moved = 0
    for path in list(MEDIA_DIR.iterdir()):
        if not path.is_file() or path.suffix == ".json":
            continue
        media_id = path.name
        if not SAFE_ID.match(media_id):
            continue
        meta = read_media_meta(media_id, path) or {}
        kind = kind_from_mime(str(meta.get("mime") or ""), str(meta.get("name") or ""))
        ext = ext_for(str(meta.get("name") or ""), str(meta.get("mime") or ""))
        dest, _ = media_dest(media_id, kind, ext)
        if dest.resolve() == path.resolve():
            continue
        created = meta.get("createdAt")
        if not created:
            created = datetime.fromtimestamp(path.stat().st_mtime, timezone.utc).isoformat()
        _move(path, dest)
        sidecar = MEDIA_DIR / f"{media_id}.json"
        new_meta = {
            **meta,
            "id": media_id,
            "kind": kind,
            "rel": str(dest.relative_to(MEDIA_DIR)),
            "createdAt": created,
        }
        write_media_meta(media_id, new_meta, dest)
        if sidecar.is_file() and sidecar.resolve() != dest.with_name(f"{media_id}.json").resolve():
            sidecar.unlink()
        moved += 1
    return moved


def migrate_legacy_vods() -> int:
    if not VODS_DIR.is_dir():
        return 0
    moved = 0
    for path in list(VODS_DIR.iterdir()):
        if not path.is_file() or path.suffix.lower() != ".mp4":
            continue
        if path.name.startswith("."):
            _move(path, scratch_clip_path(path.name))
            continue
        vod_id = path.stem.lower()
        if not SAFE_ID.match(vod_id):
            continue
        dest = vod_path(vod_id)
        if dest.resolve() == path.resolve():
            continue
        dest.parent.mkdir(parents=True, exist_ok=True)
        _move(path, dest)
        moved += 1
    return moved


def migrate_legacy_cookies() -> int:
    """Move repo-root cookies.txt exports into data/cookies/.

    Also copy a sibling video-scraper YouTube cookies file if Smash Grind
    does not already have one, so both apps share the same login.
    """
    COOKIES_DIR.mkdir(parents=True, exist_ok=True)
    moved = 0
    for path in PROJECT_ROOT.glob("*_cookies.txt"):
        dest = COOKIES_DIR / path.name
        if dest.exists():
            continue
        _move(path, dest)
        moved += 1
    sibling = PROJECT_ROOT.parent / "video-scraper" / "www.youtube.com_cookies.txt"
    dest = COOKIES_DIR / "www.youtube.com_cookies.txt"
    if sibling.is_file() and not dest.exists():
        shutil.copy2(sibling, dest)
        moved += 1
    return moved


def notes_path(store_id: str) -> Path:
    return NOTES_DIR / f"{store_id}.json"


def read_note_doc(store_id: str) -> dict | None:
    if not SAFE_STORE_ID.match(store_id):
        return None
    path = notes_path(store_id)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    if not isinstance(raw, dict):
        return None
    raw["id"] = store_id
    return raw


def write_note_doc(doc: dict) -> dict:
    store_id = str(doc.get("id") or "")
    if not SAFE_STORE_ID.match(store_id):
        raise ValueError(f"invalid store id: {store_id}")
    ensure_layout()
    out = dict(doc)
    out["id"] = store_id
    if not out.get("updatedAt"):
        out["updatedAt"] = datetime.now(timezone.utc).isoformat()
    dest = notes_path(store_id)
    tmp = NOTES_DIR / f".{store_id}.json.tmp"
    tmp.write_text(json.dumps(out, indent=2) + "\n", encoding="utf-8")
    tmp.replace(dest)
    return out


def migrate_all() -> dict[str, int]:
    ensure_layout()
    return {
        "media": migrate_legacy_media(),
        "vods": migrate_legacy_vods(),
        "cookies": migrate_legacy_cookies(),
    }
