#!/usr/bin/env python3
"""Download SSBU legal-stage screenshots from SmashWiki into web/public/stages/.

Source pages: Battlefield, Final Destination, Small Battlefield, Town and City,
Smashville, Kalos Pokémon League, Pokémon Stadium 2, Hollow Bastion (SSBU).
Re-run: python3 scripts/pull-ssbu-stages.py
"""

from __future__ import annotations

import json
import subprocess
import sys
import tempfile
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "public" / "stages"
API = "https://www.ssbwiki.com/api.php"
UA = "SmashGrind/0.1 (local notes hub; +https://www.ssbwiki.com/List_of_stages_(SSBU))"
MAX_EDGE = 960

# SmashWiki File: titles → local slug (saved as .jpg)
WIKI_FILES: dict[str, str] = {
    "battlefield": "SSBU-Battlefield.png",
    "final-destination": "SSBU-Final Destination.jpg",
    "small-battlefield": "SSBU-Small-Battlefield.jpg",
    "town-and-city": "SSBU-Town and City.png",
    "smashville": "SSBU-Smashville.png",
    "kalos-pokemon-league": "SSBU-Kalos Pokémon League.png",
    "pokemon-stadium-2": "SSBU-Pokémon Stadium 2.png",
    "hollow-bastion": "SSBU-Hollow Bastion.jpg",
}


def curl(url: str, dest: Path | None = None) -> bytes:
    cmd = ["curl", "-fsSL", "--max-time", "60", "-A", UA, url]
    if dest is not None:
        cmd.extend(["-o", str(dest)])
        subprocess.check_call(cmd)
        return b""
    return subprocess.check_output(cmd)


def image_url(filename: str) -> str:
    qs = urllib.parse.urlencode(
        {
            "action": "query",
            "titles": f"File:{filename}",
            "prop": "imageinfo",
            "iiprop": "url",
            "format": "json",
        }
    )
    data = json.loads(curl(f"{API}?{qs}"))
    pages = data.get("query", {}).get("pages", {})
    for page in pages.values():
        infos = page.get("imageinfo") or []
        if infos and "url" in infos[0]:
            return infos[0]["url"]
    raise RuntimeError(f"no url for {filename}")


def to_card_jpeg(src: Path, dest: Path) -> None:
    """Fit to MAX_EDGE and write a reasonably small JPEG (sips on macOS)."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.check_call(
        [
            "sips",
            "-s",
            "format",
            "jpeg",
            "-s",
            "formatOptions",
            "78",
            "-Z",
            str(MAX_EDGE),
            str(src),
            "--out",
            str(dest),
        ],
        stdout=subprocess.DEVNULL,
    )


def main() -> int:
    print(f"writing stage cards to {OUT}", flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    ok = 0
    with tempfile.TemporaryDirectory(prefix="ssbu-stages-") as tmp:
        scratch = Path(tmp)
        for slug, filename in WIKI_FILES.items():
            dest = OUT / f"{slug}.jpg"
            if dest.exists() and dest.stat().st_size > 2000:
                print(f"have {dest.name}", flush=True)
                ok += 1
                continue
            raw = scratch / filename.replace(" ", "_")
            try:
                url = image_url(filename)
                curl(url, raw)
                to_card_jpeg(raw, dest)
            except (subprocess.CalledProcessError, RuntimeError) as exc:
                print(f"fail {slug}: {exc}", file=sys.stderr, flush=True)
                if dest.exists() and dest.stat().st_size < 2000:
                    dest.unlink()
                continue
            print(f"got  {dest.name} ({dest.stat().st_size} bytes)", flush=True)
            ok += 1
    print(f"{ok}/{len(WIKI_FILES)} stages in {OUT}", flush=True)
    return 0 if ok == len(WIKI_FILES) else 1


if __name__ == "__main__":
    raise SystemExit(main())
