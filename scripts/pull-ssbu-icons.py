#!/usr/bin/env python3
"""Download SSBU stock icons from SmashWiki into web/public/icons/.

Source: https://www.ssbwiki.com/Category:Character_icons_(SSBU)
Re-run: python3 scripts/pull-ssbu-icons.py
"""

from __future__ import annotations

import json
import subprocess
import sys
import urllib.parse
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "web" / "public" / "icons"
API = "https://www.ssbwiki.com/api.php"
UA = "SmashGrind/0.1 (local notes hub; +https://www.ssbwiki.com/Category:Character_icons_(SSBU))"

WIKI_FILES: dict[str, str] = {
    "mario": "MarioIcon(SSBU).png",
    "donkey-kong": "DonkeyKongIcon(SSBU).png",
    "link": "LinkIcon(SSBU).png",
    "samus": "SamusIcon(SSBU).png",
    "dark-samus": "DarkSamusIcon(SSBU).png",
    "yoshi": "YoshiIcon(SSBU).png",
    "kirby": "KirbyIcon(SSBU).png",
    "fox": "FoxIcon(SSBU).png",
    "pikachu": "PikachuIcon(SSBU).png",
    "luigi": "LuigiIcon(SSBU).png",
    "ness": "NessIcon(SSBU).png",
    "captain-falcon": "CaptainFalconIcon(SSBU).png",
    "jigglypuff": "JigglypuffIcon(SSBU).png",
    "peach": "PeachIcon(SSBU).png",
    "daisy": "DaisyIcon(SSBU).png",
    "bowser": "BowserIcon(SSBU).png",
    "ice-climbers": "IceClimbersIcon(SSBU).png",
    "sheik": "SheikIcon(SSBU).png",
    "zelda": "ZeldaIcon(SSBU).png",
    "dr-mario": "DrMarioIcon(SSBU).png",
    "pichu": "PichuIcon(SSBU).png",
    "falco": "FalcoIcon(SSBU).png",
    "marth": "MarthIcon(SSBU).png",
    "lucina": "LucinaIcon(SSBU).png",
    "young-link": "YoungLinkIcon(SSBU).png",
    "ganondorf": "GanondorfIcon(SSBU).png",
    "mewtwo": "MewtwoIcon(SSBU).png",
    "roy": "RoyIcon(SSBU).png",
    "chrom": "ChromIcon(SSBU).png",
    "mr-game-and-watch": "MrGame&WatchIcon(SSBU).png",
    "meta-knight": "MetaKnightIcon(SSBU).png",
    "pit": "PitIcon(SSBU).png",
    "dark-pit": "DarkPitIcon(SSBU).png",
    "zero-suit-samus": "ZeroSuitSamusIcon(SSBU).png",
    "wario": "WarioIcon(SSBU).png",
    "snake": "SnakeIcon(SSBU).png",
    "ike": "IkeIcon(SSBU).png",
    "pokemon-trainer": "PokémonTrainerIcon(SSBU).png",
    "diddy-kong": "DiddyKongIcon(SSBU).png",
    "lucas": "LucasIcon(SSBU).png",
    "sonic": "SonicIcon(SSBU).png",
    "king-dedede": "KingDededeIcon(SSBU).png",
    "olimar": "OlimarIcon(SSBU).png",
    "lucario": "LucarioIcon(SSBU).png",
    "rob": "ROBIcon(SSBU).png",
    "toon-link": "ToonLinkIcon(SSBU).png",
    "wolf": "WolfIcon(SSBU).png",
    "villager": "VillagerIcon(SSBU).png",
    "mega-man": "MegaManIcon(SSBU).png",
    "wii-fit-trainer": "WiiFitTrainerIcon(SSBU).png",
    "rosalina-and-luma": "RosalinaIcon(SSBU).png",
    "little-mac": "LittleMacIcon(SSBU).png",
    "greninja": "GreninjaIcon(SSBU).png",
    "palutena": "PalutenaIcon(SSBU).png",
    "pac-man": "Pac-ManIcon(SSBU).png",
    "robin": "RobinIcon(SSBU).png",
    "shulk": "ShulkIcon(SSBU).png",
    "bowser-jr": "BowserJrIcon(SSBU).png",
    "duck-hunt": "DuckHuntIcon(SSBU).png",
    "ryu": "RyuIcon(SSBU).png",
    "ken": "KenIcon(SSBU).png",
    "cloud": "CloudIcon(SSBU).png",
    "corrin": "CorrinIcon(SSBU).png",
    "bayonetta": "BayonettaIcon(SSBU).png",
    "inkling": "InklingIcon(SSBU).png",
    "ridley": "RidleyIcon(SSBU).png",
    "simon": "SimonIcon(SSBU).png",
    "richter": "RichterIcon(SSBU).png",
    "king-k-rool": "KingKRoolIcon(SSBU).png",
    "isabelle": "IsabelleIcon(SSBU).png",
    "incineroar": "IncineroarIcon(SSBU).png",
    "piranha-plant": "PiranhaPlantIcon(SSBU).png",
    "joker": "JokerIcon(SSBU).png",
    "hero": "HeroIcon(SSBU).png",
    "banjo-and-kazooie": "Banjo&KazooieIcon(SSBU).png",
    "terry": "TerryIcon(SSBU).png",
    "byleth": "BylethIcon(SSBU).png",
    "min-min": "MinMinIcon(SSBU).png",
    "steve": "SteveIcon(SSBU).png",
    "sephiroth": "SephirothIcon(SSBU).png",
    "pyra-mythra": "PyraMythraIcon(SSBU).png",
    "pyra": "PyraIcon(SSBU).png",
    "mythra": "MythraIcon(SSBU).png",
    "squirtle": "SquirtleIcon(SSBU).png",
    "ivysaur": "IvysaurIcon(SSBU).png",
    "charizard": "CharizardIcon(SSBU).png",
    "kazuya": "KazuyaIcon(SSBU).png",
    "sora": "SoraIcon(SSBU).png",
    "mii-brawler": "MiiBrawlerIcon(SSBU).png",
    "mii-swordfighter": "MiiSwordfighterIcon(SSBU).png",
    "mii-gunner": "MiiGunnerIcon(SSBU).png",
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


def main() -> int:
    print(f"writing icons to {OUT}", flush=True)
    OUT.mkdir(parents=True, exist_ok=True)
    ok = 0
    for slug, filename in WIKI_FILES.items():
        dest = OUT / f"{slug}.png"
        if dest.exists() and dest.stat().st_size > 200:
            print(f"have {dest.name}", flush=True)
            ok += 1
            continue
        try:
            url = image_url(filename)
            curl(url, dest)
        except (subprocess.CalledProcessError, RuntimeError) as exc:
            print(f"fail {slug}: {exc}", file=sys.stderr, flush=True)
            if dest.exists() and dest.stat().st_size < 200:
                dest.unlink()
            continue
        print(f"got  {dest.name} ({dest.stat().st_size} bytes)", flush=True)
        ok += 1
    print(f"{ok}/{len(WIKI_FILES)} icons in {OUT}", flush=True)
    return 0 if ok == len(WIKI_FILES) else 1


if __name__ == "__main__":
    raise SystemExit(main())
