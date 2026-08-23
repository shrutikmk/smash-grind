#!/usr/bin/env python3
"""Download SSBU head icons from SmashWiki into web/public/heads/.

Prefers the 200×200 Website files, then the 64×64 HUD icons.

Source: https://www.ssbwiki.com/Category:Head_icons_(SSBU)
Re-run: python3 scripts/pull-ssbu-heads.py
"""

from __future__ import annotations

import json
import subprocess
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "public" / "heads"
API = "https://www.ssbwiki.com/api.php"
UA = "SmashGrind/0.1 (local notes hub; +https://www.ssbwiki.com/Category:Head_icons_(SSBU))"

# Fighter slug → SmashWiki File: stem (without .png / Website).
WIKI_STEMS: dict[str, str] = {
    "mario": "MarioHeadSSBU",
    "donkey-kong": "DonkeyKongHeadSSBU",
    "link": "LinkHeadSSBU",
    "samus": "SamusHeadSSBU",
    "dark-samus": "DarkSamusHeadSSBU",
    "yoshi": "YoshiHeadSSBU",
    "kirby": "KirbyHeadSSBU",
    "fox": "FoxHeadSSBU",
    "pikachu": "PikachuHeadSSBU",
    "luigi": "LuigiHeadSSBU",
    "ness": "NessHeadSSBU",
    "captain-falcon": "CaptainFalconHeadSSBU",
    "jigglypuff": "JigglypuffHeadSSBU",
    "peach": "PeachHeadSSBU",
    "daisy": "DaisyHeadSSBU",
    "bowser": "BowserHeadSSBU",
    "ice-climbers": "IceClimbersHeadSSBU",
    "sheik": "SheikHeadSSBU",
    "zelda": "ZeldaHeadSSBU",
    "dr-mario": "DrMarioHeadSSBU",
    "pichu": "PichuHeadSSBU",
    "falco": "FalcoHeadSSBU",
    "marth": "MarthHeadSSBU",
    "lucina": "LucinaHeadSSBU",
    "young-link": "YoungLinkHeadSSBU",
    "ganondorf": "GanondorfHeadSSBU",
    "mewtwo": "MewtwoHeadSSBU",
    "roy": "RoyHeadSSBU",
    "chrom": "ChromHeadSSBU",
    "mr-game-and-watch": "MrGame&WatchHeadSSBU",
    "meta-knight": "MetaKnightHeadSSBU",
    "pit": "PitHeadSSBU",
    "dark-pit": "DarkPitHeadSSBU",
    "zero-suit-samus": "ZeroSuitSamusHeadSSBU",
    "wario": "WarioHeadSSBU",
    "snake": "SnakeHeadSSBU",
    "ike": "IkeHeadSSBU",
    "pokemon-trainer": "PokémonTrainerHeadSSBU",
    "diddy-kong": "DiddyKongHeadSSBU",
    "lucas": "LucasHeadSSBU",
    "sonic": "SonicHeadSSBU",
    "king-dedede": "KingDededeHeadSSBU",
    "olimar": "OlimarHeadSSBU",
    "lucario": "LucarioHeadSSBU",
    "rob": "ROBHeadSSBU",
    "toon-link": "ToonLinkHeadSSBU",
    "wolf": "WolfHeadSSBU",
    "villager": "VillagerHeadSSBU",
    "mega-man": "MegaManHeadSSBU",
    "wii-fit-trainer": "WiiFitTrainerHeadSSBU",
    "rosalina-and-luma": "RosalinaHeadSSBU",
    "little-mac": "LittleMacHeadSSBU",
    "greninja": "GreninjaHeadSSBU",
    "palutena": "PalutenaHeadSSBU",
    "pac-man": "Pac-ManHeadSSBU",
    "robin": "RobinHeadSSBU",
    "shulk": "ShulkHeadSSBU",
    "bowser-jr": "BowserJrHeadSSBU",
    "duck-hunt": "DuckHuntHeadSSBU",
    "ryu": "RyuHeadSSBU",
    "ken": "KenHeadSSBU",
    "cloud": "CloudHeadSSBU",
    "corrin": "CorrinHeadSSBU",
    "bayonetta": "BayonettaHeadSSBU",
    "inkling": "InklingHeadSSBU",
    "ridley": "RidleyHeadSSBU",
    "simon": "SimonHeadSSBU",
    "richter": "RichterHeadSSBU",
    "king-k-rool": "KingKRoolHeadSSBU",
    "isabelle": "IsabelleHeadSSBU",
    "incineroar": "IncineroarHeadSSBU",
    "piranha-plant": "PiranhaPlantHeadSSBU",
    "joker": "JokerHeadSSBU",
    "hero": "HeroHeadSSBU",
    "banjo-and-kazooie": "Banjo&KazooieHeadSSBU",
    "terry": "TerryHeadSSBU",
    "byleth": "BylethHeadSSBU",
    "min-min": "MinMinHeadSSBU",
    "steve": "SteveHeadSSBU",
    "sephiroth": "SephirothHeadSSBU",
    "pyra-mythra": "PyraMythraHeadSSBU",
    "kazuya": "KazuyaHeadSSBU",
    "sora": "SoraHeadSSBU",
    "mii-brawler": "MiiBrawlerHeadSSBU",
    "mii-swordfighter": "MiiSwordfighterHeadSSBU",
    "mii-gunner": "MiiGunnerHeadSSBU",
}


def curl(url: str, dest: Path | None = None) -> bytes:
    cmd = ["curl", "-fsSL", "--max-time", "30", "-A", UA, url]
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


def resolve_url(stem: str) -> tuple[str, str]:
    website = f"{stem}Website.png"
    for attempt in range(3):
        try:
            return website, image_url(website)
        except subprocess.CalledProcessError:
            if attempt == 2:
                break
        except RuntimeError:
            break
    hud = f"{stem}.png"
    return hud, image_url(hud)


def main() -> int:
    print(f"writing heads to {OUT}", flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    ok = 0
    for slug, stem in WIKI_STEMS.items():
        dest = OUT / f"{slug}.png"
        if dest.exists() and dest.stat().st_size > 200:
            print(f"have {dest.name}", flush=True)
            ok += 1
            continue
        try:
            filename, url = resolve_url(stem)
            curl(url, dest)
        except (subprocess.CalledProcessError, RuntimeError) as exc:
            print(f"fail {slug}: {exc}", file=sys.stderr, flush=True)
            if dest.exists() and dest.stat().st_size < 200:
                dest.unlink()
            continue
        print(f"got  {dest.name} from {filename} ({dest.stat().st_size} bytes)", flush=True)
        ok += 1
    print(f"{ok}/{len(WIKI_STEMS)} heads in {OUT}", flush=True)
    return 0 if ok == len(WIKI_STEMS) else 1


if __name__ == "__main__":
    raise SystemExit(main())
