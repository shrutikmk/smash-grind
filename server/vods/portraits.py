"""Match Smash Ultimate HUD stock icons to CSS character portraits."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from ..localstore import PROJECT_ROOT
from .stocks import Side, icon_crop, slot_rect

ICON_DIR = PROJECT_ROOT / "web" / "public" / "icons"
TEMP_SIZE = 64
MATCH_MIN = 0.36
ECHO_GAP = 0.08

FORM_TO_FIGHTER = {
    "pyra": "pyra-mythra",
    "mythra": "pyra-mythra",
    "squirtle": "pokemon-trainer",
    "ivysaur": "pokemon-trainer",
    "charizard": "pokemon-trainer",
}

DISPLAY_OVERRIDES = {
    "dr-mario": "Dr. Mario",
    "mr-game-and-watch": "Mr. Game & Watch",
    "rob": "R.O.B.",
    "pokemon-trainer": "Pokémon Trainer",
    "pac-man": "Pac-Man",
    "banjo-and-kazooie": "Banjo & Kazooie",
    "rosalina-and-luma": "Rosalina & Luma",
    "pyra-mythra": "Pyra/Mythra",
    "bowser-jr": "Bowser Jr.",
    "king-k-rool": "King K. Rool",
    "pyra": "Pyra",
    "mythra": "Mythra",
    "squirtle": "Squirtle",
    "ivysaur": "Ivysaur",
    "charizard": "Charizard",
}

ECHO_PAIRS = (
    frozenset({"marth", "lucina"}),
    frozenset({"pit", "dark-pit"}),
    frozenset({"simon", "richter"}),
    frozenset({"samus", "dark-samus"}),
    frozenset({"roy", "chrom"}),
    frozenset({"peach", "daisy"}),
)

_BANK: PortraitBank | None = None


@dataclass(frozen=True)
class PortraitHit:
    slug: str
    fighter: str
    name: str
    form: str | None
    score: float


def display_name(slug: str | None) -> str | None:
    if not slug:
        return None
    if slug in DISPLAY_OVERRIDES:
        return DISPLAY_OVERRIDES[slug]
    return slug.replace("-", " ").title()


def fighter_for(slug: str) -> str:
    return FORM_TO_FIGHTER.get(slug, slug)


class PortraitBank:
    def __init__(self, templates: dict[str, tuple[np.ndarray, np.ndarray]]) -> None:
        self.templates = templates

    @classmethod
    def load(cls, directory: Path | None = None) -> PortraitBank:
        root = directory or ICON_DIR
        templates: dict[str, tuple[np.ndarray, np.ndarray]] = {}
        if not root.is_dir():
            return cls(templates)
        for path in sorted(root.glob("*.png")):
            image = cv2.imread(str(path), cv2.IMREAD_COLOR)
            if image is None or image.size == 0:
                continue
            templates[path.stem] = (_prepare_gray(image), _color_hist(image))
        return cls(templates)

    def match(self, crop: np.ndarray | None) -> PortraitHit | None:
        if crop is None or crop.size == 0 or not self.templates:
            return None
        gray = _prepare_gray(crop)
        hist = _color_hist(crop)
        ranked: list[tuple[str, float, float, float]] = []
        for slug, (templ, templ_hist) in self.templates.items():
            ncc = float(cv2.matchTemplate(gray, templ, cv2.TM_CCOEFF_NORMED)[0, 0])
            color = float(cv2.compareHist(hist, templ_hist, cv2.HISTCMP_CORREL))
            mix = 0.65 * ncc + 0.35 * max(color, 0.0)
            ranked.append((slug, ncc, color, mix))
        ranked.sort(key=lambda row: row[3], reverse=True)
        best_slug, best_ncc, best_color, best_mix = ranked[0]
        if len(ranked) > 1:
            second_slug, _ncc, second_color, second_mix = ranked[1]
            if best_mix - second_mix < ECHO_GAP and _echo_pair(best_slug, second_slug):
                if second_color > best_color:
                    best_slug, best_ncc, best_mix = second_slug, _ncc, second_mix
        if best_mix < MATCH_MIN or best_ncc < MATCH_MIN:
            return None
        fighter = fighter_for(best_slug)
        form = best_slug if best_slug in FORM_TO_FIGHTER else None
        return PortraitHit(
            slug=best_slug,
            fighter=fighter,
            name=display_name(fighter) or fighter,
            form=form,
            score=best_mix,
        )

    def match_slot(self, frame: np.ndarray, side: Side) -> PortraitHit | None:
        x0, y0, x1, y1 = slot_rect(side, frame.shape[1], frame.shape[0])
        return self.match(icon_crop(frame[y0:y1, x0:x1]))


def portrait_bank() -> PortraitBank:
    global _BANK
    if _BANK is None:
        _BANK = PortraitBank.load()
    return _BANK


def reset_portrait_bank() -> None:
    global _BANK
    _BANK = None


def _circle_mask(size: int = TEMP_SIZE) -> np.ndarray:
    mask = np.zeros((size, size), np.uint8)
    cv2.circle(mask, (size // 2, size // 2), int(size * 0.42), 255, -1)
    return mask


def _prepare_gray(bgr: np.ndarray) -> np.ndarray:
    resized = cv2.resize(bgr, (TEMP_SIZE, TEMP_SIZE), interpolation=cv2.INTER_AREA)
    gray = cv2.cvtColor(resized, cv2.COLOR_BGR2GRAY)
    gray = cv2.equalizeHist(gray)
    return cv2.bitwise_and(gray, _circle_mask())


def _color_hist(bgr: np.ndarray) -> np.ndarray:
    resized = cv2.resize(bgr, (TEMP_SIZE, TEMP_SIZE), interpolation=cv2.INTER_AREA)
    hsv = cv2.cvtColor(resized, cv2.COLOR_BGR2HSV)
    hist = cv2.calcHist([hsv], [0, 1], _circle_mask(), [16, 16], [0, 180, 0, 256])
    cv2.normalize(hist, hist)
    return hist


def _echo_pair(left: str, right: str) -> bool:
    pair = frozenset({fighter_for(left), fighter_for(right)})
    return any(pair == group for group in ECHO_PAIRS)
