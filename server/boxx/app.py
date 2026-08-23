"""FastAPI: B0XX firmware studio — JSON profiles, codegen, PlatformIO build, UF2 flash."""

from __future__ import annotations

import os
import shutil
import subprocess
import time
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from .codegen import (
    default_roa_profile,
    load_studio,
    save_studio,
    validate_studio,
    write_header,
)

HOST = os.environ.get("SMASH_GRIND_BOXX_HOST", "127.0.0.1")
PORT = int(os.environ.get("SMASH_GRIND_BOXX_PORT", "5194"))

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = Path(os.environ.get("SMASH_GRIND_DATA_DIR", ROOT / "data"))
BOXX_DIR = Path(os.environ.get("SMASH_GRIND_BOXX_DIR", DATA_DIR / "boxx"))
STUDIO_PATH = BOXX_DIR / "studio.json"
BUILDS_DIR = BOXX_DIR / "builds"

BOXX_MACRO_ROOT = Path(
    os.environ.get(
        "BOXX_MACRO_ROOT",
        ROOT.parent / "boxx-macro",
    )
).resolve()
HAYBOX_DIR = BOXX_MACRO_ROOT / "firmware" / "HayBox"
HEADER_PATH = HAYBOX_DIR / "include" / "modes" / "studio_profiles.hpp"
UF2_BUILD = HAYBOX_DIR / ".pio" / "build" / "b0xx_r4" / "firmware.uf2"
BOOTLOADER_VOLUME = Path(os.environ.get("BOXX_BOOTLOADER_VOLUME", "/Volumes/RPI-RP2"))

app = FastAPI(title="Smash Grind B0XX Studio")


def _ensure_layout() -> None:
    BOXX_DIR.mkdir(parents=True, exist_ok=True)
    BUILDS_DIR.mkdir(parents=True, exist_ok=True)
    if not STUDIO_PATH.exists():
        seed = ROOT / "data" / "boxx" / "studio.json"
        if seed.exists() and seed != STUDIO_PATH:
            shutil.copy2(seed, STUDIO_PATH)
        else:
            save_studio(
                STUDIO_PATH,
                {
                    "version": 1,
                    "profiles": [
                        default_roa_profile("y", "y-default", "Y — RoA default"),
                    ],
                },
            )


class StudioDoc(BaseModel):
    version: int = 1
    profiles: list[dict] = Field(default_factory=list)


class NewProfileBody(BaseModel):
    pluginHold: str = "none"
    name: str | None = None


@app.on_event("startup")
def _startup() -> None:
    _ensure_layout()


def _which_pio() -> str | None:
    found = shutil.which("pio")
    if found:
        return found
    for candidate in (
        Path.home() / "Library" / "Python" / "3.9" / "bin" / "pio",
        Path.home() / "Library" / "Python" / "3.11" / "bin" / "pio",
        Path.home() / ".local" / "bin" / "pio",
    ):
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return str(candidate)
    return None


@app.get("/api/boxx/health")
def health():
    _ensure_layout()
    return {
        "ok": True,
        "studio": str(STUDIO_PATH),
        "builds": str(BUILDS_DIR),
        "boxx_macro": str(BOXX_MACRO_ROOT),
        "haybox": HAYBOX_DIR.is_dir(),
        "pio": _which_pio() is not None,
        "bootloader": BOOTLOADER_VOLUME.is_dir(),
    }


@app.get("/api/boxx/studio")
def get_studio():
    _ensure_layout()
    return load_studio(STUDIO_PATH)


@app.put("/api/boxx/studio")
def put_studio(doc: StudioDoc):
    _ensure_layout()
    raw = doc.model_dump()
    errors = validate_studio(raw)
    if errors:
        raise HTTPException(400, {"errors": errors})
    save_studio(STUDIO_PATH, raw)
    return {"ok": True, "path": str(STUDIO_PATH)}


@app.post("/api/boxx/profiles")
def add_profile(body: NewProfileBody):
    _ensure_layout()
    doc = load_studio(STUDIO_PATH)
    hold = body.pluginHold
    if hold not in ("none", "y", "x", "z", "ls"):
        raise HTTPException(400, f"invalid pluginHold {hold}")
    if hold != "none":
        for p in doc.get("profiles") or []:
            if p.get("pluginHold") == hold:
                raise HTTPException(400, f"pluginHold {hold} already used")
    pid = f"profile-{int(time.time())}"
    name = body.name or f"New ({hold.upper() if hold != 'none' else 'no hold'})"
    profile = default_roa_profile(hold, pid, name)
    doc.setdefault("profiles", []).append(profile)
    errors = validate_studio(doc)
    if errors:
        raise HTTPException(400, {"errors": errors})
    save_studio(STUDIO_PATH, doc)
    return {"ok": True, "profile": profile, "studio": doc}


@app.post("/api/boxx/build")
def build_firmware():
    _ensure_layout()
    if not HAYBOX_DIR.is_dir():
        raise HTTPException(
            500,
            f"HayBox not found at {HAYBOX_DIR}. Set BOXX_MACRO_ROOT to your boxx-macro repo.",
        )
    pio = _which_pio()
    if not pio:
        raise HTTPException(500, "PlatformIO (`pio`) not on PATH")

    doc = load_studio(STUDIO_PATH)
    errors = validate_studio(doc)
    if errors:
        raise HTTPException(400, {"errors": errors})

    write_header(doc, HEADER_PATH)

    env = {**os.environ, "PATH": os.environ.get("PATH", "")}
    # Match boxx-macro README: user may keep pio under ~/Library/Python/*/bin
    for extra in (
        Path.home() / "Library" / "Python" / "3.9" / "bin",
        Path.home() / "Library" / "Python" / "3.11" / "bin",
        Path.home() / ".local" / "bin",
    ):
        if extra.is_dir():
            env["PATH"] = f"{extra}:{env['PATH']}"

    proc = subprocess.run(
        [pio, "run", "-e", "b0xx_r4"],
        cwd=str(HAYBOX_DIR),
        capture_output=True,
        text=True,
        env=env,
        timeout=600,
    )
    if proc.returncode != 0:
        raise HTTPException(
            500,
            {
                "ok": False,
                "error": "pio build failed",
                "stdout": proc.stdout[-8000:],
                "stderr": proc.stderr[-8000:],
            },
        )
    if not UF2_BUILD.is_file():
        raise HTTPException(500, f"build succeeded but UF2 missing at {UF2_BUILD}")

    stamp = time.strftime("%Y%m%d-%H%M%S")
    dest = BUILDS_DIR / f"boxx-studio-{stamp}.uf2"
    shutil.copy2(UF2_BUILD, dest)
    latest = BUILDS_DIR / "latest.uf2"
    shutil.copy2(UF2_BUILD, latest)
    # Also mirror into boxx-macro firmware/ for manual flashing
    mirror = BOXX_MACRO_ROOT / "firmware" / "boxx-macro.uf2"
    try:
        shutil.copy2(UF2_BUILD, mirror)
    except OSError:
        pass

    return {
        "ok": True,
        "uf2": str(dest),
        "latest": str(latest),
        "size": dest.stat().st_size,
        "header": str(HEADER_PATH),
    }


@app.get("/api/boxx/builds/latest")
def download_latest():
    _ensure_layout()
    latest = BUILDS_DIR / "latest.uf2"
    if not latest.is_file():
        raise HTTPException(404, "no build yet — run Build first")
    return FileResponse(
        latest,
        media_type="application/octet-stream",
        filename="boxx-studio.uf2",
    )


@app.get("/api/boxx/bootloader")
def bootloader_status():
    mounted = BOOTLOADER_VOLUME.is_dir()
    info = None
    if mounted:
        info_path = BOOTLOADER_VOLUME / "INFO_UF2.TXT"
        if info_path.is_file():
            try:
                info = info_path.read_text(encoding="utf-8", errors="replace")[:500]
            except OSError:
                info = None
    return {
        "mounted": mounted,
        "path": str(BOOTLOADER_VOLUME),
        "info": info,
        "hint": "Hold Start + C-Down while plugging in to enter programming mode.",
    }


@app.post("/api/boxx/flash")
def flash_firmware():
    _ensure_layout()
    latest = BUILDS_DIR / "latest.uf2"
    if not latest.is_file():
        raise HTTPException(404, "no build yet — run Build first")
    if not BOOTLOADER_VOLUME.is_dir():
        raise HTTPException(
            400,
            {
                "ok": False,
                "error": "RPI-RP2 not mounted",
                "hint": "Hold Start + C-Down while plugging the B0XX into USB.",
            },
        )
    dest = BOOTLOADER_VOLUME / "firmware.uf2"
    try:
        shutil.copy2(latest, dest)
    except OSError as exc:
        raise HTTPException(500, f"failed to copy UF2: {exc}") from exc
    return {
        "ok": True,
        "copied_to": str(dest),
        "note": "Volume should unmount after flash. Unplug and replug with your profile hold into the GameCube adapter to test.",
    }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(app, host=HOST, port=PORT)
