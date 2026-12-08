"""HUD stock counting, center remaining-stock overlay, and drop timestamps."""

from __future__ import annotations

import cv2
import numpy as np

from server.vods.stocks import (
    FRAME_H,
    FRAME_W,
    FrameRead,
    NameplateLock,
    OverlayClock,
    OverlayRead,
    OverlayWitness,
    SideTracker,
    SlotRead,
    StockTake,
    TakeBook,
    detect_stock_takes,
    format_clock,
    read_frame,
    read_overlay,
    slot_rect,
)


def _blank() -> np.ndarray:
    return np.zeros((FRAME_H, FRAME_W, 3), dtype=np.uint8)


def _paint_slot(img: np.ndarray, side: str, stocks: int, *, percent: bool) -> None:
    x0, y0, x1, y1 = slot_rect(side)  # type: ignore[arg-type]
    slot_h = y1 - y0
    if percent:
        py0 = y0 + int(slot_h * 0.48)
        img[py0 : y1 - 10, x0 + 24 : x1 - 24] = (230, 230, 230)
    for i in range(stocks):
        cx = x0 + 36 + i * 28
        cy = y0 + 14
        img[cy : cy + 16, cx : cx + 16] = (36, 90, 220)


def paint_center_overlay(img: np.ndarray, left: int, right: int) -> None:
    h, w = img.shape[:2]
    y0, y1 = int(h * 0.32), int(h * 0.66)
    x0, x1 = int(w * 0.20), int(w * 0.80)
    img[y0:y1, x0:x1] = (img[y0:y1, x0:x1] * 0.25).astype(np.uint8)
    color = (245, 245, 245)
    cv2.putText(img, str(left), (int(w * 0.28), int(h * 0.58)), cv2.FONT_HERSHEY_DUPLEX, 3.8, color, 9, cv2.LINE_AA)
    cv2.putText(img, "-", (int(w * 0.47), int(h * 0.56)), cv2.FONT_HERSHEY_DUPLEX, 2.6, color, 7, cv2.LINE_AA)
    cv2.putText(img, str(right), (int(w * 0.58), int(h * 0.58)), cv2.FONT_HERSHEY_DUPLEX, 3.8, color, 9, cv2.LINE_AA)


def hud_frame(left: int, right: int, *, percent: bool = True, overlay: tuple[int, int] | None = None) -> np.ndarray:
    img = _blank()
    _paint_slot(img, "left", left, percent=percent)
    _paint_slot(img, "right", right, percent=percent)
    if overlay is not None:
        paint_center_overlay(img, overlay[0], overlay[1])
    return img


def paint_nameplate_stocks(img: np.ndarray, left: int, right: int, *, percent: bool = True) -> None:
    """Tournament-style tiny stock heads under the nameplate, bottom of the frame."""
    h, w = img.shape[:2]
    img[int(h * 0.90) :, :] = (110, 105, 100)
    y = int(h * 0.965)
    if percent:
        img[int(h * 0.78) : int(h * 0.90), int(w * 0.22) : int(w * 0.42)] = (230, 230, 230)
        img[int(h * 0.78) : int(h * 0.90), int(w * 0.55) : int(w * 0.75)] = (230, 230, 230)
    for i in range(left):
        x = int(w * 0.26) + i * 14
        img[y : y + 10, x : x + 10] = (20, 90, 230)
    for i in range(right):
        x = int(w * 0.62) + i * 14
        img[y : y + 10, x : x + 10] = (18, 18, 18)


def test_format_clock():
    assert format_clock(73.5) == "1:13.5"
    assert format_clock(5) == "0:05.0"
    assert format_clock(3661.2) == "1:01:01.2"


def test_read_frame_counts_nameplate_stock_row():
    img = _blank()
    paint_nameplate_stocks(img, 3, 2)
    read = read_frame(img, 1.0)
    assert read.in_game is True
    assert read.left.stocks == 3
    assert read.right.stocks == 2
    assert read.left.reliable is False
    assert read.right.reliable is False


def test_nameplate_lock_tracks_rightmost_slot_drop():
    lock = NameplateLock("left", hold=3)
    for _ in range(5):
        img = _blank()
        paint_nameplate_stocks(img, 3, 3)
        count, ok, _note = lock.observe(img)
        last = (count, ok)
    assert lock.slots is not None
    assert last == (3, True)
    held = []
    for _ in range(4):
        img = _blank()
        paint_nameplate_stocks(img, 2, 3)
        held.append(lock.observe(img)[:2])
    assert held[-1] == (2, True)


def test_side_tracker_ignores_count_going_up():
    tracker = SideTracker("right", hold=3)
    frames = [(3, True)] * 4 + [(2, True)] * 4 + [(3, True)] * 4 + [(2, True)] * 4
    takes = []
    t = 0.0
    for count, ok in frames:
        takes.extend(tracker.observe(count, t, reliable=ok))
        t += 0.5
    assert [(row.from_count, row.to_count) for row in takes] == [(3, 2)]
    img = _blank()
    _paint_slot(img, "left", 1, percent=True)
    _paint_slot(img, "right", 1, percent=True)
    read = read_frame(img, 1.0)
    assert read.left.reliable is False
    assert read.right.reliable is False


def test_read_frame_counts_painted_stocks():
    frame = hud_frame(3, 2)
    read = read_frame(frame, 1.5)
    assert read.in_game is True
    assert read.left.stocks == 3
    assert read.right.stocks == 2


def test_read_frame_without_percent_is_not_in_game():
    frame = hud_frame(3, 3, percent=False)
    read = read_frame(frame, 0)
    assert read.in_game is False


def _slot(stocks: int, visible: bool = True) -> SlotRead:
    return SlotRead(stocks=stocks, percent_visible=visible, blob_count=stocks, note="")


def _frame(t: float, left: int, right: int, in_game: bool = True) -> FrameRead:
    return FrameRead(t=t, in_game=in_game, left=_slot(left, in_game), right=_slot(right, in_game))


def test_detect_stock_takes_requires_hold():
    frames = [
        _frame(0.0, 3, 3),
        _frame(0.5, 3, 3),
        _frame(1.0, 3, 3),
        _frame(1.5, 2, 3),
        _frame(2.0, 2, 3),
        _frame(2.5, 2, 3),
        _frame(3.0, 2, 2),
        _frame(3.5, 2, 2),
        _frame(4.0, 2, 2),
    ]
    takes = detect_stock_takes(frames, hold=3)
    assert [(row.t, row.side, row.from_count, row.to_count) for row in takes] == [
        (1.5, "left", 3, 2),
        (3.0, "right", 3, 2),
    ]


def test_detect_stock_takes_ignores_flicker_and_new_games():
    frames = [
        _frame(0.0, 3, 3),
        _frame(0.5, 3, 3),
        _frame(1.0, 3, 3),
        _frame(1.5, 2, 3),  # flicker, one frame
        _frame(2.0, 3, 3),
        _frame(2.5, 3, 3),
        _frame(3.0, 3, 3),
        _frame(3.5, 0, 0, in_game=False),
        _frame(4.0, 3, 3),  # new game
        _frame(4.5, 3, 3),
        _frame(5.0, 3, 3),
    ]
    takes = detect_stock_takes(frames, hold=3)
    assert takes == []


def test_scan_vod_on_synthetic_mp4(tmp_path, monkeypatch):
    import shutil
    import subprocess

    import cv2

    from server.vods.analyze import _scan_vod
    from server.vods.jobs import Job, JobStatus, SegmentState
    from server.vods.stocks import SAMPLE_FPS

    if not shutil.which("ffmpeg"):
        import pytest

        pytest.skip("ffmpeg required")

    frames_dir = tmp_path / "frames"
    frames_dir.mkdir()
    sequence = [(3, 3, None)] * 6 + [(2, 3, (2, 3))] * 6
    for i, (left, right, overlay) in enumerate(sequence, start=1):
        path = frames_dir / f"{i:03d}.png"
        cv2.imwrite(str(path), hud_frame(left, right, overlay=overlay))
    video = tmp_path / "set.mp4"
    cmd = [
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
    subprocess.check_call(cmd)
    monkeypatch.setattr("server.vods.analyze.preview_path", lambda _job_id: tmp_path / "preview.jpg")
    job = Job(job_id="aabbccddeeff0011", url="https://example.test", segments=[SegmentState(0, "set")])
    job.status = JobStatus.RUNNING
    result = _scan_vod(video, job, duration=len(sequence) / SAMPLE_FPS)
    takes = result.takes
    assert [(row.side, row.from_count, row.to_count) for row in takes] == [("left", 3, 2)]
    assert takes[0].source == "overlay"
    assert any(event["type"] == "stock_take" for event in job.events)
    assert any("center remaining-stock" in (event.get("message") or "").lower() for event in job.events)
    assert len(result.games) == 1
    assert result.games[0].open is False
    assert any(event["type"] == "game_start" for event in job.events)
    assert any(event["type"] == "game_end" for event in job.events)


def test_read_overlay_digits():
    frame = hud_frame(2, 3, overlay=(2, 3))
    overlay = read_overlay(frame)
    assert overlay.visible is True
    assert overlay.left == 2
    assert overlay.right == 3


def test_read_overlay_equal_remaining():
    overlay = read_overlay(hud_frame(2, 2, overlay=(2, 2)))
    assert overlay.visible is True
    assert overlay.left == 2
    assert overlay.right == 2


def test_read_overlay_blank_is_hidden():
    overlay = read_overlay(hud_frame(3, 3))
    assert overlay.visible is False


def test_overlay_witness_does_not_invent_takes():
    witness = OverlayWitness(window=2.0)
    flash = OverlayRead(visible=True, left=2, right=2, note="big center remaining 2-2")
    witness.observe(flash, 2.0)
    witness.observe(flash, 2.5)
    assert witness.history
    hud = StockTake(t=2.0, side="left", from_count=3, to_count=2, source="hud")
    assert witness.match(hud) == (2, 2)


def test_overlay_witness_ignores_wrong_side():
    witness = OverlayWitness(window=2.0)
    flash = OverlayRead(visible=True, left=2, right=3, note="")
    witness.observe(flash, 10.0)
    right_take = StockTake(t=10.0, side="right", from_count=3, to_count=2, source="hud")
    assert witness.match(right_take) is None


def test_take_book_merges_overlay_time_over_hud():
    book = TakeBook()
    hud = StockTake(t=10.4, side="right", from_count=3, to_count=2, source="hud")
    first, index, created = book.add(hud)
    assert created is True and index == 1 and first.confirmed is False
    overlay = StockTake(t=10.0, side="right", from_count=3, to_count=2, source="overlay")
    merged, index, created = book.add(overlay)
    assert created is False and index == 1
    assert merged.source == "both"
    assert merged.confirmed is True
    assert merged.t == 10.0


def test_overlay_clock_first_unequal_pair_is_the_death():
    clock = OverlayClock(hold=2)
    flash = OverlayRead(visible=True, left=3, right=2, note="")
    assert clock.observe(flash, 60.0) == []
    takes = clock.observe(flash, 60.5)
    assert [(row.side, row.from_count, row.to_count, row.t) for row in takes] == [
        ("right", 3, 2, 60.0)
    ]


def test_overlay_clock_tracks_3_2_then_2_2_then_2_1():
    clock = OverlayClock(hold=2)
    takes: list[StockTake] = []
    for t in (62.0, 62.5):
        takes.extend(clock.observe(OverlayRead(visible=True, left=3, right=2), t))
    for t in (80.0, 80.5):
        takes.extend(clock.observe(OverlayRead(visible=False), t))
    for t in (113.5, 114.0):
        takes.extend(clock.observe(OverlayRead(visible=True, left=2, right=2), t))
    for t in (140.0, 140.5):
        takes.extend(clock.observe(OverlayRead(visible=True, left=2, right=1), t))
    assert [(round(row.t, 1), row.side, row.from_count, row.to_count) for row in takes] == [
        (62.0, "right", 3, 2),
        (113.5, "left", 3, 2),
        (140.0, "right", 2, 1),
    ]


def test_overlay_clock_equal_first_pair_is_baseline_only():
    clock = OverlayClock(hold=2)
    flash = OverlayRead(visible=True, left=2, right=2)
    assert clock.observe(flash, 10.0) == []
    assert clock.observe(flash, 10.5) == []
    later = OverlayRead(visible=True, left=2, right=1)
    assert clock.observe(later, 20.0) == []
    takes = clock.observe(later, 20.5)
    assert [(row.side, row.from_count, row.to_count) for row in takes] == [("right", 2, 1)]


def test_side_tracker_sync_stops_late_hud_duplicate():
    tracker = SideTracker("right", hold=3)
    for t in (0.0, 0.5, 1.0, 1.5):
        tracker.observe(3, t, reliable=True)
    tracker.sync(2)
    takes = []
    for t in (8.0, 8.5, 9.0, 9.5):
        takes.extend(tracker.observe(2, t, reliable=True))
    assert takes == []


def test_side_tracker_ignores_one_to_zero():
    tracker = SideTracker("right", hold=3)
    takes = []
    t = 0.0
    for count in [3, 3, 3, 3, 2, 2, 2, 2, 1, 1, 1, 1, 0, 0, 0, 0]:
        takes.extend(tracker.observe(count, t, reliable=True))
        t += 0.5
    assert [(row.from_count, row.to_count) for row in takes] == [(3, 2), (2, 1)]


def test_nazura_banner_digits_on_real_vod():
    from pathlib import Path

    import pytest

    vod = Path("data/vods/58/5869b575fef745da99ed6904a9d5bb1d.mp4")
    if not vod.is_file():
        pytest.skip("Nazura vs Skill VOD not on disk")
    expected = {
        62.0: (3, 2),
        113.5: (2, 2),
        140.0: (2, 1),
    }
    cap = cv2.VideoCapture(str(vod))
    try:
        for t, pair in expected.items():
            cap.set(cv2.CAP_PROP_POS_MSEC, t * 1000)
            ok, frame = cap.read()
            assert ok, f"no frame at {t}"
            overlay = read_overlay(frame)
            assert overlay.visible is True, overlay.note
            assert (overlay.left, overlay.right) == pair, overlay.note
    finally:
        cap.release()

