"""Game start/end from in-game HUD stretches, and character voting."""

from __future__ import annotations

from server.vods.games import CharacterVoter, GameTracker
from server.vods.portraits import PortraitHit


def test_game_tracker_splits_on_hud_gap():
    tracker = GameTracker(hold=3)
    events: list[str] = []
    for i in range(6):
        events.extend(kind for kind, _game in tracker.observe(True, i * 0.5))
    for i in range(6, 10):
        events.extend(kind for kind, _game in tracker.observe(False, i * 0.5))
    for i in range(10, 16):
        events.extend(kind for kind, _game in tracker.observe(True, i * 0.5))
    closed = tracker.finish(8.0)
    assert closed is not None
    assert [kind for kind in events] == ["start", "end", "start"]
    assert len(tracker.games) == 2
    first, second = tracker.games
    assert first.t_start == 0.0
    assert first.t_end == 3.0
    assert first.open is False
    assert second.t_start == 5.0
    assert second.t_end == 8.0
    assert second.open is False


def test_game_tracker_ignores_short_flicker():
    tracker = GameTracker(hold=3)
    kinds: list[str] = []
    for t, on in [
        (0.0, True),
        (0.5, True),
        (1.0, False),
        (1.5, True),
        (2.0, True),
        (2.5, True),
    ]:
        kinds.extend(kind for kind, _game in tracker.observe(on, t))
    assert kinds == ["start"]
    assert tracker.games[0].t_start == 1.5


def test_character_voter_majority_and_form():
    voter = CharacterVoter()
    fox = PortraitHit(slug="fox", fighter="fox", name="Fox", form=None, score=0.9)
    pyra = PortraitHit(slug="pyra", fighter="pyra-mythra", name="Pyra/Mythra", form="pyra", score=0.8)
    voter.observe(fox)
    voter.observe(fox)
    voter.observe(pyra)
    fighter, form, conf = voter.winner()
    assert fighter == "fox"
    assert form is None
    assert conf == 2 / 3

    switcher = CharacterVoter()
    mythra = PortraitHit(slug="mythra", fighter="pyra-mythra", name="Pyra/Mythra", form="mythra", score=0.8)
    switcher.observe(pyra)
    switcher.observe(pyra)
    switcher.observe(mythra)
    fighter, form, conf = switcher.winner()
    assert fighter == "pyra-mythra"
    assert form == "pyra"
    assert conf == 1.0


def test_vote_emits_when_identity_locks():
    tracker = GameTracker(hold=2)
    tracker.observe(True, 0.0)
    tracker.observe(True, 0.5)
    game = tracker.current
    assert game is not None
    fox = PortraitHit(slug="fox", fighter="fox", name="Fox", form=None, score=0.9)
    marth = PortraitHit(slug="marth", fighter="marth", name="Marth", form=None, score=0.9)
    updated = tracker.vote(fox, marth)
    assert updated is not None
    assert updated.matchup() == "Fox vs Marth"
    assert tracker.vote(fox, marth) is None
