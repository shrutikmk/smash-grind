"""Segment a VOD into games from in-game HUD stretches."""

from __future__ import annotations

from dataclasses import dataclass, field

from .portraits import PortraitHit, display_name
from .stocks import HOLD_FRAMES, StockTake, format_clock


@dataclass
class GameSegment:
    index: int
    t_start: float
    t_end: float | None = None
    left: str | None = None
    right: str | None = None
    left_name: str | None = None
    right_name: str | None = None
    left_form: str | None = None
    right_form: str | None = None
    left_confidence: float = 0.0
    right_confidence: float = 0.0
    open: bool = True

    def payload(self) -> dict:
        return {
            "index": self.index,
            "t_start": round(self.t_start, 1),
            "clock_start": format_clock(self.t_start),
            "t_end": round(self.t_end, 1) if self.t_end is not None else None,
            "clock_end": format_clock(self.t_end) if self.t_end is not None else None,
            "open": self.open,
            "left": self.left,
            "right": self.right,
            "left_fighter": self.left,
            "right_fighter": self.right,
            "left_name": self.left_name,
            "right_name": self.right_name,
            "left_form": self.left_form,
            "right_form": self.right_form,
            "left_form_name": display_name(self.left_form),
            "right_form_name": display_name(self.right_form),
            "left_confidence": round(self.left_confidence, 3),
            "right_confidence": round(self.right_confidence, 3),
            "matchup": self.matchup(),
        }

    def matchup(self) -> str:
        return f"{_side_label(self.left_name, self.left_form)} vs {_side_label(self.right_name, self.right_form)}"


@dataclass
class ScanResult:
    takes: list[StockTake] = field(default_factory=list)
    games: list[GameSegment] = field(default_factory=list)


class CharacterVoter:
    def __init__(self) -> None:
        self.fighters: dict[str, int] = {}
        self.forms: dict[str, dict[str, int]] = {}

    def observe(self, hit: PortraitHit | None) -> None:
        if hit is None:
            return
        self.fighters[hit.fighter] = self.fighters.get(hit.fighter, 0) + 1
        if hit.form:
            bucket = self.forms.setdefault(hit.fighter, {})
            bucket[hit.form] = bucket.get(hit.form, 0) + 1

    def winner(self) -> tuple[str | None, str | None, float]:
        if not self.fighters:
            return None, None, 0.0
        total = sum(self.fighters.values())
        fighter = max(self.fighters, key=self.fighters.get)
        form_counts = self.forms.get(fighter) or {}
        form = max(form_counts, key=form_counts.get) if form_counts else None
        return fighter, form, self.fighters[fighter] / total


class GameTracker:
    def __init__(self, hold: int = HOLD_FRAMES) -> None:
        self.hold = hold
        self.games: list[GameSegment] = []
        self._in_n = 0
        self._out_n = 0
        self._in_t = 0.0
        self._out_t = 0.0
        self._left = CharacterVoter()
        self._right = CharacterVoter()

    @property
    def current(self) -> GameSegment | None:
        if self.games and self.games[-1].open:
            return self.games[-1]
        return None

    def observe(self, in_game: bool, t: float) -> list[tuple[str, GameSegment]]:
        events: list[tuple[str, GameSegment]] = []
        if in_game:
            self._out_n = 0
            if self.current is None:
                if self._in_n == 0:
                    self._in_t = t
                self._in_n += 1
                if self._in_n >= self.hold:
                    game = GameSegment(index=len(self.games) + 1, t_start=self._in_t)
                    self.games.append(game)
                    self._left = CharacterVoter()
                    self._right = CharacterVoter()
                    events.append(("start", game))
        else:
            self._in_n = 0
            if self.current is not None:
                if self._out_n == 0:
                    self._out_t = t
                self._out_n += 1
                if self._out_n >= self.hold:
                    events.append(("end", self._close(self._out_t)))
            else:
                self._out_n = 0
        return events

    def vote(self, left: PortraitHit | None, right: PortraitHit | None) -> GameSegment | None:
        game = self.current
        if game is None:
            return None
        self._left.observe(left)
        self._right.observe(right)
        left_fighter, left_form, left_conf = self._left.winner()
        right_fighter, right_form, right_conf = self._right.winner()
        changed = (
            left_fighter != game.left
            or right_fighter != game.right
            or left_form != game.left_form
            or right_form != game.right_form
        )
        game.left = left_fighter
        game.right = right_fighter
        game.left_form = left_form
        game.right_form = right_form
        game.left_confidence = left_conf
        game.right_confidence = right_conf
        game.left_name = display_name(left_fighter)
        game.right_name = display_name(right_fighter)
        if changed and (left_fighter or right_fighter):
            return game
        return None

    def finish(self, t: float) -> GameSegment | None:
        if self.current is None:
            return None
        return self._close(t)

    def _close(self, t: float) -> GameSegment:
        game = self.current
        assert game is not None
        game.t_end = t
        game.open = False
        return game


def _side_label(name: str | None, form: str | None) -> str:
    label = name or "Unknown"
    form_name = display_name(form)
    if form_name and form_name != name:
        return f"{label} ({form_name})"
    return label
