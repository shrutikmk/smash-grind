"""CSS portrait matching against HUD stock-icon crops."""

from __future__ import annotations

import cv2
import numpy as np
import pytest

from server.vods.portraits import ICON_DIR, PortraitBank, display_name, fighter_for
from server.vods.stocks import FRAME_H, FRAME_W, read_frame, slot_rect

FOX = ICON_DIR / "fox.png"
MARTH = ICON_DIR / "marth.png"


pytestmark = pytest.mark.skipif(not FOX.is_file() or not MARTH.is_file(), reason="CSS icons missing")


def _paint_icons(img: np.ndarray, side: str, icon: np.ndarray, stocks: int) -> None:
    x0, y0, x1, y1 = slot_rect(side)  # type: ignore[arg-type]
    slot_h = y1 - y0
    py0 = y0 + int(slot_h * 0.48)
    img[py0 : y1 - 10, x0 + 24 : x1 - 24] = (230, 230, 230)
    small = cv2.resize(icon, (22, 22), interpolation=cv2.INTER_AREA)
    for i in range(stocks):
        cx = x0 + 36 + i * 28
        cy = y0 + 14
        img[cy : cy + 22, cx : cx + 22] = small


def test_display_names():
    assert display_name("fox") == "Fox"
    assert display_name("pokemon-trainer") == "Pokémon Trainer"
    assert display_name("pyra-mythra") == "Pyra/Mythra"
    assert fighter_for("squirtle") == "pokemon-trainer"
    assert fighter_for("mythra") == "pyra-mythra"


def test_match_full_css_icon():
    bank = PortraitBank.load(ICON_DIR)
    fox = cv2.imread(str(FOX), cv2.IMREAD_COLOR)
    hit = bank.match(fox)
    assert hit is not None
    assert hit.fighter == "fox"


def test_match_downscaled_css_icon():
    bank = PortraitBank.load(ICON_DIR)
    fox = cv2.imread(str(FOX), cv2.IMREAD_COLOR)
    small = cv2.resize(fox, (20, 20), interpolation=cv2.INTER_AREA)
    hit = bank.match(small)
    assert hit is not None
    assert hit.fighter == "fox"


def test_match_hud_slots_fox_vs_marth():
    bank = PortraitBank.load(ICON_DIR)
    fox = cv2.imread(str(FOX), cv2.IMREAD_COLOR)
    marth = cv2.imread(str(MARTH), cv2.IMREAD_COLOR)
    frame = np.zeros((FRAME_H, FRAME_W, 3), dtype=np.uint8)
    _paint_icons(frame, "left", fox, 3)
    _paint_icons(frame, "right", marth, 3)
    read = read_frame(frame, 0)
    assert read.in_game is True
    left = bank.match_slot(frame, "left")
    right = bank.match_slot(frame, "right")
    assert left is not None and left.fighter == "fox"
    assert right is not None and right.fighter == "marth"


def test_scan_vod_identifies_games_and_characters(tmp_path, monkeypatch):
    import shutil
    import subprocess

    from server.vods.analyze import _scan_vod
    from server.vods.jobs import Job, JobStatus, SegmentState
    from server.vods.stocks import SAMPLE_FPS

    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg required")

    fox = cv2.imread(str(FOX), cv2.IMREAD_COLOR)
    marth = cv2.imread(str(MARTH), cv2.IMREAD_COLOR)
    assert fox is not None and marth is not None
    frames_dir = tmp_path / "frames"
    frames_dir.mkdir()
    sequence = ["game"] * 10 + ["gap"] * 4 + ["game"] * 8
    for i, kind in enumerate(sequence, start=1):
        img = np.zeros((FRAME_H, FRAME_W, 3), dtype=np.uint8)
        if kind == "game":
            _paint_icons(img, "left", fox, 3)
            _paint_icons(img, "right", marth, 3)
        cv2.imwrite(str(frames_dir / f"{i:03d}.png"), img)
    video = tmp_path / "set.mp4"
    subprocess.check_call(
        [
            "ffmpeg",
            "-y",
            "-hide_banner",
            "-loglevel",
            "error",
            "-framerate",
            str(int(SAMPLE_FPS)),
            "-i",
            str(frames_dir / "%03d.png"),
            "-pix_fmt",
            "yuv420p",
            str(video),
        ]
    )
    monkeypatch.setattr("server.vods.analyze.preview_path", lambda _job_id: tmp_path / "preview.jpg")
    job = Job(job_id="aabbccddeeff0022", url="https://example.test", segments=[SegmentState(0, "set")])
    job.status = JobStatus.RUNNING
    result = _scan_vod(video, job, duration=len(sequence) / SAMPLE_FPS)
    assert len(result.games) == 2
    first, second = result.games
    assert first.open is False and second.open is False
    assert first.left == "fox" and first.right == "marth"
    assert second.left == "fox" and second.right == "marth"
    assert first.matchup() == "Fox vs Marth"
    assert any(event["type"] == "game_start" for event in job.events)
    assert any(event["type"] == "game_end" for event in job.events)
    assert any(event["type"] == "game_update" for event in job.events)
