"""Count Smash Ultimate HUD stocks and turn drops into timestamps."""

from __future__ import annotations

from dataclasses import dataclass, field
from pathlib import Path
from typing import Iterable, Literal

import cv2
import numpy as np

FRAME_W = 960
FRAME_H = 540
SAMPLE_FPS = 2.0
HOLD_FRAMES = 3
TAKE_HOLD_FRAMES = 5
MAX_STOCKS = 4
MERGE_WINDOW = 2.0
DIGIT_SCORE_MIN = 0.52

# Vanilla 1v1 HUD sits in the lower third, inward from the corners.
HUD_Y = (0.70, 0.98)
LEFT_X = (0.08, 0.46)
RIGHT_X = (0.54, 0.92)
ICON_STRIP = (0.0, 0.40)
PERCENT_STRIP = (0.40, 1.0)

# Tournament nameplate stock heads sit under the character tag, bottom ~5%.
PLATE_Y = (0.948, 0.995)
PLATE_LEFT_X = (0.23, 0.38)
PLATE_RIGHT_X = (0.58, 0.73)

# Remaining-stock flash: large digits across the middle after a stock is taken
# (2-2, 1-2, 3-1, … — not only 3-2). Tight on Y so stage/sky below the banner
# cannot swallow the digits.
OVERLAY_X = (0.16, 0.84)
OVERLAY_Y = (0.28, 0.60)
DIGIT_DIR = Path(__file__).resolve().parent / "digits"

Side = Literal["left", "right"]
TakeSource = Literal["hud", "overlay", "both"]

_DIGIT_TEMPLATES: dict[int, list[np.ndarray]] | None = None


@dataclass(frozen=True)
class SlotRead:
    stocks: int
    percent_visible: bool
    blob_count: int
    note: str
    reliable: bool = True


@dataclass(frozen=True)
class OverlayRead:
    visible: bool = False
    left: int | None = None
    right: int | None = None
    note: str = "no big center numbers"


@dataclass(frozen=True)
class FrameRead:
    t: float
    in_game: bool
    left: SlotRead
    right: SlotRead
    overlay: OverlayRead = field(default_factory=OverlayRead)


@dataclass(frozen=True)
class StockTake:
    t: float
    side: Side
    from_count: int
    to_count: int
    source: TakeSource = "hud"
    confirmed: bool = False


def format_clock(seconds: float) -> str:
    total = max(0.0, float(seconds))
    tenths = round(total * 10) / 10
    hours = int(tenths // 3600)
    minutes = int((tenths % 3600) // 60)
    secs = tenths % 60
    if hours:
        return f"{hours}:{minutes:02d}:{secs:04.1f}"
    return f"{minutes}:{secs:04.1f}"


def _crop_frac(frame: np.ndarray, x_frac: tuple[float, float], y_frac: tuple[float, float]) -> np.ndarray:
    h, w = frame.shape[:2]
    x0, x1 = int(w * x_frac[0]), int(w * x_frac[1])
    y0, y1 = int(h * y_frac[0]), int(h * y_frac[1])
    return frame[y0:y1, x0:x1]


def slot_rect(side: Side, width: int = FRAME_W, height: int = FRAME_H) -> tuple[int, int, int, int]:
    x_frac = LEFT_X if side == "left" else RIGHT_X
    x0, x1 = int(width * x_frac[0]), int(width * x_frac[1])
    y0, y1 = int(height * HUD_Y[0]), int(height * HUD_Y[1])
    return x0, y0, x1, y1


def overlay_rect(width: int = FRAME_W, height: int = FRAME_H) -> tuple[int, int, int, int]:
    x0, x1 = int(width * OVERLAY_X[0]), int(width * OVERLAY_X[1])
    y0, y1 = int(height * OVERLAY_Y[0]), int(height * OVERLAY_Y[1])
    return x0, y0, x1, y1


def _strip(slot: np.ndarray, frac: tuple[float, float]) -> np.ndarray:
    h = slot.shape[0]
    y0, y1 = int(h * frac[0]), int(h * frac[1])
    return slot[y0:y1]


def _percent_visible(percent_bgr: np.ndarray) -> tuple[bool, float]:
    if percent_bgr.size == 0:
        return False, 0.0
    hsv = cv2.cvtColor(percent_bgr, cv2.COLOR_BGR2HSV)
    value = hsv[:, :, 2]
    bright = float(np.mean(value > 170))
    return bright >= 0.02, bright


def _icon_boxes(icon_bgr: np.ndarray) -> list[tuple[int, int, int, int]]:
    if icon_bgr.size == 0:
        return []
    hsv = cv2.cvtColor(icon_bgr, cv2.COLOR_BGR2HSV)
    sat = hsv[:, :, 1]
    val = hsv[:, :, 2]
    mask = ((val > 45) & (sat > 35)) | (val > 165)
    mask_u8 = mask.astype(np.uint8) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    mask_u8 = cv2.morphologyEx(mask_u8, cv2.MORPH_OPEN, kernel, iterations=1)
    mask_u8 = cv2.morphologyEx(mask_u8, cv2.MORPH_CLOSE, kernel, iterations=1)
    contours, _ = cv2.findContours(mask_u8, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes: list[tuple[int, int, int, int]] = []
    h, w = icon_bgr.shape[:2]
    scale = max(h / 60.0, 1e-6)
    min_area = int(70 * scale * scale)
    max_area = int(1100 * scale * scale)
    min_d = max(6, int(round(8 * scale)))
    max_d = max(20, int(round(42 * scale)))
    for contour in contours:
        x, y, bw, bh = cv2.boundingRect(contour)
        area = int(bw * bh)
        if area < min_area or area > max_area:
            continue
        if bw < min_d or bh < min_d or bw > max_d or bh > max_d:
            continue
        ratio = bw / max(bh, 1)
        if ratio < 0.55 or ratio > 1.8:
            continue
        if x <= 1 or y <= 1 or x + bw >= w - 1 or y + bh >= h - 1:
            continue
        boxes.append((x, y, bw, bh))
    boxes.sort(key=lambda row: row[2] * row[3], reverse=True)
    top = boxes[:MAX_STOCKS]
    top.sort(key=lambda row: row[0])
    return top


def _icon_blobs(icon_bgr: np.ndarray) -> list[int]:
    areas = [bw * bh for _x, _y, bw, bh in _icon_boxes(icon_bgr)]
    areas.sort(reverse=True)
    return areas


def icon_crop(slot_bgr: np.ndarray) -> np.ndarray | None:
    """Leftmost remaining vanilla HUD stock icon, or None."""
    icon = _strip(slot_bgr, ICON_STRIP)
    boxes = _icon_boxes(icon)
    if not boxes:
        return None
    x, y, bw, bh = boxes[0]
    pad = max(1, int(max(bw, bh) * 0.12))
    x0 = max(0, x - pad)
    y0 = max(0, y - pad)
    x1 = min(icon.shape[1], x + bw + pad)
    y1 = min(icon.shape[0], y + bh + pad)
    crop = icon[y0:y1, x0:x1]
    if crop.size == 0 or min(crop.shape[:2]) < 8:
        return None
    return crop


def _px_scale(img: np.ndarray) -> float:
    return max(img.shape[0] / float(FRAME_H), 1e-6)


def _mask_blobs(mask: np.ndarray, *, scale: float = 1.0) -> list[tuple[int, int, int, int, int]]:
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    blobs: list[tuple[int, int, int, int, int]] = []
    min_area = max(12, int(18 * scale * scale))
    max_area = int(220 * scale * scale)
    min_d = max(4, int(round(5 * scale)))
    max_d = max(14, int(round(16 * scale)))
    for contour in contours:
        x, y, bw, bh = cv2.boundingRect(contour)
        area = int(bw * bh)
        if area < min_area or area > max_area:
            continue
        if min(bw, bh) < min_d or max(bw, bh) > max_d:
            continue
        ratio = bw / max(bh, 1)
        if ratio < 0.45 or ratio > 2.2:
            continue
        blobs.append((x, y, bw, bh, area))
    blobs.sort(key=lambda row: row[0])
    return blobs


def _regular_stock_run(
    blobs: list[tuple[int, int, int, int, int]], *, scale: float = 1.0
) -> list[tuple[int, int, int, int, int]]:
    """Longest 1–4 blob run with even spacing — tournament nameplate stock icons."""
    best: list[tuple[int, int, int, int, int]] = []
    best_score = -1.0
    max_dy = 9 * scale
    min_gap = 6 * scale
    max_gap = 22 * scale
    for start in range(len(blobs)):
        for length in range(1, min(MAX_STOCKS, len(blobs) - start) + 1):
            run = blobs[start : start + length]
            cys = [row[1] + row[3] / 2 for row in run]
            if max(cys) - min(cys) > max_dy:
                continue
            heights = [row[3] for row in run]
            if max(heights) / max(min(heights), 1) > 2.2:
                continue
            if length >= 2:
                centers = [row[0] + row[2] / 2 for row in run]
                gaps = np.diff(centers)
                if float(gaps.min()) < min_gap or float(gaps.max()) > max_gap:
                    continue
                if float(gaps.max()) > 1.7 * float(gaps.min()) + 2 * scale:
                    continue
                gap_std = float(np.std(gaps))
            else:
                gap_std = 0.0
            # Prefer a typical 2–3 remaining-stock row over a 4-blob noise run.
            rank = length + 10 if length in (2, 3) else length
            score = rank * 10 - gap_std
            if score > best_score:
                best_score = score
                best = run
    return best


def _plate_crop(frame: np.ndarray, side: Side) -> tuple[np.ndarray, tuple[int, int, int, int]]:
    x_frac = PLATE_LEFT_X if side == "left" else PLATE_RIGHT_X
    h, w = frame.shape[:2]
    x0, x1 = int(w * x_frac[0]), int(w * x_frac[1])
    y0, y1 = int(h * PLATE_Y[0]), int(h * PLATE_Y[1])
    return frame[y0:y1, x0:x1], (x0, y0, x1, y1)


def _plate_masks(crop: np.ndarray) -> dict[str, np.ndarray]:
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    hue, sat, val = hsv[:, :, 0], hsv[:, :, 1], hsv[:, :, 2]
    gray = cv2.cvtColor(crop, cv2.COLOR_BGR2GRAY)
    orange = (((hue < 22) | (hue > 165)) & (sat > 70) & (val > 70)).astype(np.uint8) * 255
    chroma = ((sat > 70) & (val > 70) & (val < 230)).astype(np.uint8) * 255
    blur_k = 21 if crop.shape[0] >= 21 else (max(3, crop.shape[0] | 1))
    blur = cv2.GaussianBlur(gray, (blur_k, blur_k), 0)
    dark = ((gray.astype(np.int16) < blur.astype(np.int16) - 16) & (gray < 110)).astype(np.uint8) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3))
    return {
        "orange": cv2.morphologyEx(orange, cv2.MORPH_OPEN, kernel),
        "chroma": cv2.morphologyEx(chroma, cv2.MORPH_OPEN, kernel),
        "dark": cv2.morphologyEx(dark, cv2.MORPH_OPEN, kernel),
    }


def _layout_from_masks(
    masks: dict[str, np.ndarray], *, scale: float
) -> tuple[list[float], str]:
    best: list[tuple[int, int, int, int, int]] = []
    source = "none"

    def rank(n: int) -> int:
        return n + 10 if n in (2, 3) else n

    for name, mask in masks.items():
        run = _regular_stock_run(_mask_blobs(mask, scale=scale), scale=scale)
        if rank(len(run)) > rank(len(best)):
            best = run
            source = name
    centers = [row[0] + row[2] / 2.0 for row in best]
    return centers, source


def _bottom_stock_count(frame: np.ndarray, side: Side) -> tuple[int, str, bool]:
    """Count tiny stock heads under tournament nameplates (bottom ~5% of the frame)."""
    crop, _ = _plate_crop(frame, side)
    if crop.size == 0:
        return 0, "no nameplate band", False
    scale = _px_scale(frame)
    centers, source = _layout_from_masks(_plate_masks(crop), scale=scale)
    n = len(centers)
    if n >= 2:
        return n, f"{n} nameplate icons ({source})", True
    if n == 1:
        return 1, f"1 nameplate icon ({source})", False
    return 0, "no nameplate stock row", False


def read_slot(slot_bgr: np.ndarray, *, nameplate: tuple[int, str, bool] | None = None) -> SlotRead:
    icon = _strip(slot_bgr, ICON_STRIP)
    percent = _strip(slot_bgr, PERCENT_STRIP)
    areas = _icon_blobs(icon)
    visible, bright = _percent_visible(percent)
    vanilla = len(areas)
    plate_n, plate_note, plate_ok = nameplate if nameplate is not None else (0, "", False)
    if plate_ok:
        count = plate_n
        note = plate_note
        # Per-frame nameplate counts flicker; NameplateLock is the take source.
        reliable = False
    elif vanilla >= 2:
        count = vanilla
        area_txt = ",".join(str(a) for a in areas)
        note = f"{count} vanilla HUD blob{'s' if count != 1 else ''} (px² {area_txt})"
        reliable = True
    else:
        count = vanilla
        if areas:
            area_txt = ",".join(str(a) for a in areas)
            note = f"{count} vanilla HUD blob{'s' if count != 1 else ''} (px² {area_txt})"
        else:
            note = plate_note or "no icon-sized blobs"
        # A single leftover blob is usually the portrait, not a remaining stock.
        reliable = False
    note += f"; percent {'on' if visible else 'off'} ({bright:.1%} bright)"
    return SlotRead(
        stocks=count, percent_visible=visible, blob_count=count, note=note, reliable=reliable
    )


def _normalize_digit(roi: np.ndarray, height: int = 80, width: int = 56) -> np.ndarray:
    if roi.size == 0:
        return np.zeros((height, width), np.uint8)
    gray = cv2.cvtColor(roi, cv2.COLOR_BGR2GRAY) if roi.ndim == 3 else roi
    _, binary = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    if np.any(binary == 255) and np.any(binary == 0):
        if float(np.mean(gray[binary == 255])) < float(np.mean(gray[binary == 0])):
            binary = 255 - binary
    gh, gw = binary.shape[:2]
    scale = min((height - 4) / max(gh, 1), (width - 4) / max(gw, 1))
    nh = max(1, int(gh * scale))
    nw = max(1, int(gw * scale))
    resized = cv2.resize(binary, (nw, nh), interpolation=cv2.INTER_AREA)
    canvas = np.zeros((height, width), np.uint8)
    y = (height - nh) // 2
    x = (width - nw) // 2
    canvas[y : y + nh, x : x + nw] = resized
    return canvas


def _digit_templates() -> dict[int, list[np.ndarray]]:
    global _DIGIT_TEMPLATES
    if _DIGIT_TEMPLATES is not None:
        return _DIGIT_TEMPLATES
    fonts = (cv2.FONT_HERSHEY_DUPLEX, cv2.FONT_HERSHEY_SIMPLEX, cv2.FONT_HERSHEY_COMPLEX)
    templates: dict[int, list[np.ndarray]] = {digit: [] for digit in range(MAX_STOCKS + 1)}
    for digit in range(MAX_STOCKS + 1):
        for font in fonts:
            canvas = np.zeros((180, 140), np.uint8)
            cv2.putText(canvas, str(digit), (12, 148), font, 4.2, 255, 8, cv2.LINE_AA)
            ys, xs = np.where(canvas > 40)
            if xs.size == 0:
                continue
            glyph = canvas[int(ys.min()) : int(ys.max()) + 1, int(xs.min()) : int(xs.max()) + 1]
            templates[digit].append(_normalize_digit(glyph))
        for smash in sorted(DIGIT_DIR.glob(f"smash-{digit}*.png")):
            glyph = cv2.imread(str(smash), cv2.IMREAD_GRAYSCALE)
            if glyph is not None and glyph.size:
                templates[digit].append(_normalize_digit(glyph))
    _DIGIT_TEMPLATES = templates
    return templates


def _match_digit(roi: np.ndarray) -> tuple[int | None, float]:
    if roi.size == 0 or min(roi.shape[:2]) < 8:
        return None, 0.0
    norm = _normalize_digit(roi)
    best_digit: int | None = None
    best_score = -1.0
    for digit, temps in _digit_templates().items():
        for temp in temps:
            score = float(cv2.matchTemplate(norm, temp, cv2.TM_CCOEFF_NORMED)[0, 0])
            if score > best_score:
                best_score = score
                best_digit = digit
    ratio = roi.shape[1] / max(roi.shape[0], 1)
    if ratio <= 0.58 and (best_digit == 1 or best_score < DIGIT_SCORE_MIN):
        return 1, max(best_score, 0.60)
    if best_digit is None or best_score < DIGIT_SCORE_MIN:
        return None, best_score
    return best_digit, best_score


def _overlay_mask(crop: np.ndarray) -> np.ndarray:
    """Near-white, low-sat pixels — Smash remaining-stock digits, not blue sky."""
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    sat = hsv[:, :, 1]
    val = hsv[:, :, 2]
    mask = ((val >= 230) & (sat <= 18)).astype(np.uint8) * 255
    kernel = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))
    return cv2.morphologyEx(mask, cv2.MORPH_OPEN, kernel, iterations=1)


def _digit_boxes(mask: np.ndarray) -> list[tuple[int, int, int, int]]:
    h, w = mask.shape[:2]
    contours, _ = cv2.findContours(mask, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    boxes: list[tuple[int, int, int, int]] = []
    min_h = max(28, int(h * 0.28))
    for contour in contours:
        x, y, bw, bh = cv2.boundingRect(contour)
        if bh < min_h or bw < 6:
            continue
        area = bw * bh
        if area < 280 or area > w * h * 0.45:
            continue
        ratio = bw / max(bh, 1)
        # "1" is skinny; "4" is closer to square. Reject the hyphen and sky slabs.
        if ratio > 1.15:
            continue
        boxes.append((x, y, bw, bh))
    lefts = [row for row in boxes if row[0] + row[2] / 2 < w * 0.42]
    rights = [row for row in boxes if row[0] + row[2] / 2 > w * 0.58]
    if not lefts or not rights:
        return []
    left = max(lefts, key=lambda row: row[3])
    right = max(rights, key=lambda row: row[3])
    if min(left[3], right[3]) / max(left[3], right[3]) < 0.72:
        return []
    return [left, right]


def read_overlay(frame: np.ndarray) -> OverlayRead:
    crop = _crop_frac(frame, OVERLAY_X, OVERLAY_Y)
    if crop.size == 0:
        return OverlayRead(note="empty center crop")
    mask = _overlay_mask(crop)
    fill = float(np.mean(mask > 0))
    if fill < 0.02:
        return OverlayRead(note=f"no remaining-stock banner ({fill:.1%} bright fill)")
    boxes = _digit_boxes(mask)
    if len(boxes) < 2:
        return OverlayRead(note=f"center banner has {len(boxes)} large number-like blob(s)")
    left_box, right_box = boxes[0], boxes[1]
    if left_box[0] + left_box[2] >= right_box[0]:
        return OverlayRead(note="center number blobs overlap")
    left_digit, left_score = _match_digit(
        crop[left_box[1] : left_box[1] + left_box[3], left_box[0] : left_box[0] + left_box[2]]
    )
    right_digit, right_score = _match_digit(
        crop[right_box[1] : right_box[1] + right_box[3], right_box[0] : right_box[0] + right_box[2]]
    )
    if left_digit is None or right_digit is None:
        return OverlayRead(
            note=f"center blobs not remaining-stock digits 0–{MAX_STOCKS} (scores {left_score:.2f}/{right_score:.2f})"
        )
    return OverlayRead(
        visible=True,
        left=left_digit,
        right=right_digit,
        note=f"big center remaining {left_digit}-{right_digit} (scores {left_score:.2f}/{right_score:.2f})",
    )


def read_frame(frame: np.ndarray, t: float) -> FrameRead:
    left_plate = _bottom_stock_count(frame, "left")
    right_plate = _bottom_stock_count(frame, "right")
    left = read_slot(_crop_frac(frame, LEFT_X, HUD_Y), nameplate=left_plate)
    right = read_slot(_crop_frac(frame, RIGHT_X, HUD_Y), nameplate=right_plate)
    overlay = read_overlay(frame)
    in_game = left.percent_visible or right.percent_visible
    return FrameRead(t=t, in_game=in_game, left=left, right=right, overlay=overlay)


def annotate_frame(
    frame: np.ndarray,
    read: FrameRead,
    *,
    left_char: str | None = None,
    right_char: str | None = None,
) -> np.ndarray:
    out = frame.copy()
    for side, slot, name in (("left", read.left, left_char), ("right", read.right, right_char)):
        x0, y0, x1, y1 = slot_rect(side, out.shape[1], out.shape[0])
        color = (80, 200, 120) if read.in_game else (70, 70, 70)
        cv2.rectangle(out, (x0, y0), (x1, y1), color, 2)
        icon_y = y0 + int((y1 - y0) * ICON_STRIP[1])
        cv2.line(out, (x0, icon_y), (x1, icon_y), color, 1)
        label = f"{side} {slot.stocks}"
        if name:
            label = f"{label} {name}"
        cv2.putText(out, label, (x0 + 6, y0 + 18), cv2.FONT_HERSHEY_SIMPLEX, 0.55, color, 1, cv2.LINE_AA)
    ox0, oy0, ox1, oy1 = overlay_rect(out.shape[1], out.shape[0])
    overlay_color = (240, 193, 74) if read.overlay.visible else (55, 55, 55)
    cv2.rectangle(out, (ox0, oy0), (ox1, oy1), overlay_color, 1)
    if read.overlay.visible:
        text = f"center {read.overlay.left}-{read.overlay.right}"
        cv2.putText(out, text, (ox0 + 8, oy0 + 24), cv2.FONT_HERSHEY_SIMPLEX, 0.7, overlay_color, 2, cv2.LINE_AA)
    status = "IN-GAME HUD" if read.in_game else "not in-game (no damage digits)"
    cv2.putText(out, f"{format_clock(read.t)}  {status}", (16, 28), cv2.FONT_HERSHEY_SIMPLEX, 0.6, (240, 193, 74), 1, cv2.LINE_AA)
    return out


class NameplateLock:
    """Lock tournament nameplate icon x-positions, then count occupancy.

    Smash stock heads stay left-aligned. A take is the rightmost locked slot
    going empty — not a fresh blob-count that can snap 3→1 during a flash.
    """

    def __init__(self, side: Side, hold: int = HOLD_FRAMES) -> None:
        self.side = side
        self.hold = hold
        self.slots: list[float] | None = None
        self.mode: str | None = None
        self._pending: list[float] | None = None
        self._pending_mode: str | None = None
        self._pending_n = 0

    def reset(self) -> None:
        self.slots = None
        self.mode = None
        self._pending = None
        self._pending_mode = None
        self._pending_n = 0

    def observe(self, frame: np.ndarray) -> tuple[int, bool, str]:
        crop, _ = _plate_crop(frame, self.side)
        if crop.size == 0:
            return 0, False, "no nameplate band"
        scale = _px_scale(frame)
        masks = _plate_masks(crop)
        if self.slots is None:
            return self._calibrate(masks, scale)
        return self._occupancy(masks[self.mode or "dark"], crop.shape[1])

    def _calibrate(self, masks: dict[str, np.ndarray], scale: float) -> tuple[int, bool, str]:
        centers, source = _layout_from_masks(masks, scale=scale)
        if len(centers) != 3:
            self._pending = None
            self._pending_n = 0
            return len(centers), False, f"nameplate calibrating ({source}, {len(centers)} icon)"
        same = (
            self._pending is not None
            and self._pending_mode == source
            and len(self._pending) == len(centers)
            and max(abs(a - b) for a, b in zip(self._pending, centers)) < 7 * scale
        )
        if same:
            self._pending_n += 1
        else:
            self._pending = centers
            self._pending_mode = source
            self._pending_n = 1
        if self._pending_n >= self.hold:
            self.slots = list(centers)
            self.mode = source
            n = len(centers)
            return n, True, f"{n} nameplate slots locked ({source})"
        return (
            len(centers),
            False,
            f"nameplate calibrating {self._pending_n}/{self.hold} ({source})",
        )

    def _occupancy(self, mask: np.ndarray, band_w: int) -> tuple[int, bool, str]:
        assert self.slots is not None
        if len(self.slots) >= 2:
            gap = float(np.median(np.diff(self.slots)))
        else:
            gap = 14.0
        half = max(3.0, gap * 0.32)
        occupied: list[bool] = []
        for x in self.slots:
            x0 = max(0, int(x - half))
            x1 = min(band_w, int(x + half))
            col = mask[:, x0:x1]
            fill = float(np.mean(col > 0)) if col.size else 0.0
            occupied.append(fill >= 0.14)
        if not any(occupied):
            return 0, False, f"nameplate slots occluded ({self.mode})"
        if False in occupied:
            first_false = occupied.index(False)
            if any(occupied[first_false:]):
                return 0, False, f"nameplate slot hole {occupied} ({self.mode})"
            count = first_false
        else:
            count = len(occupied)
        return count, True, f"{count}/{len(self.slots)} nameplate slots ({self.mode})"


class SideTracker:
    def __init__(self, side: Side, hold: int) -> None:
        self.side = side
        self.hold = hold
        self.stable: int | None = None
        self.pending: int | None = None
        self.pending_t = 0.0
        self.pending_n = 0

    def reset(self) -> None:
        self.stable = None
        self.pending = None
        self.pending_t = 0.0
        self.pending_n = 0

    def sync(self, count: int) -> None:
        """Banner already recorded this side's remaining stocks."""
        self.stable = count
        self.pending = None
        self.pending_t = 0.0
        self.pending_n = 0

    def observe(self, count: int, t: float, *, reliable: bool = True) -> list[StockTake]:
        if not reliable:
            return []
        # Vanilla / nameplate flicker invents 1→0 constantly. Last stock is the
        # center remaining-stock banner's job (2-1, 1-1, 1-0).
        if count < 1:
            return []
        if self.stable is None:
            # A lone blob is almost always the portrait / noise, not "1 stock".
            if count < 2:
                return []
            if self.pending == count:
                self.pending_n += 1
            else:
                self.pending = count
                self.pending_t = t
                self.pending_n = 1
            if self.pending_n >= self.hold:
                self.stable = count
                self.pending = None
                self.pending_n = 0
            return []

        if count == self.stable:
            self.pending = None
            self.pending_n = 0
            return []

        # Stocks only go down during a game. A sudden extra icon is noise.
        if count > self.stable:
            self.pending = None
            self.pending_n = 0
            return []

        if self.pending == count:
            self.pending_n += 1
        else:
            self.pending = count
            self.pending_t = t
            self.pending_n = 1

        if self.pending_n < self.hold:
            return []

        takes: list[StockTake] = []
        if count < self.stable:
            current = self.stable
            while current > count:
                takes.append(
                    StockTake(
                        t=self.pending_t,
                        side=self.side,
                        from_count=current,
                        to_count=current - 1,
                        source="hud",
                    )
                )
                current -= 1
        self.stable = count
        self.pending = None
        self.pending_n = 0
        return takes


class OverlayWitness:
    """Remember recent big center remaining-stock reads."""

    def __init__(self, window: float = MERGE_WINDOW) -> None:
        self.window = window
        self.history: list[tuple[float, int, int]] = []

    def observe(self, overlay: OverlayRead, t: float) -> None:
        cutoff = t - self.window
        self.history = [row for row in self.history if row[0] >= cutoff]
        if overlay.visible and overlay.left is not None and overlay.right is not None:
            self.history.append((t, overlay.left, overlay.right))

    def match(self, take: StockTake) -> tuple[int, int] | None:
        for seen_t, left, right in reversed(self.history):
            if abs(seen_t - take.t) > self.window:
                continue
            remaining = left if take.side == "left" else right
            if remaining == take.to_count:
                return (left, right)
        return None


def _remaining_drops(before: tuple[int, int], after: tuple[int, int], t: float) -> list[StockTake]:
    takes: list[StockTake] = []
    before_left, before_right = before
    after_left, after_right = after
    current = before_left
    while current > after_left:
        takes.append(
            StockTake(t=t, side="left", from_count=current, to_count=current - 1, source="overlay")
        )
        current -= 1
    current = before_right
    while current > after_right:
        takes.append(
            StockTake(t=t, side="right", from_count=current, to_count=current - 1, source="overlay")
        )
        current -= 1
    return takes


class OverlayClock:
    """Center remaining-stock banner (3-2, 2-2, 2-1, …) is the death clock."""

    def __init__(self, hold: int = 2) -> None:
        self.hold = hold
        self.stable: tuple[int, int] | None = None
        self.pending: tuple[int, int] | None = None
        self.pending_t = 0.0
        self.pending_n = 0

    def reset(self) -> None:
        self.stable = None
        self.pending = None
        self.pending_t = 0.0
        self.pending_n = 0

    def observe(self, overlay: OverlayRead, t: float) -> list[StockTake]:
        if not overlay.visible or overlay.left is None or overlay.right is None:
            return []
        pair = (overlay.left, overlay.right)
        if self.pending == pair:
            self.pending_n += 1
        else:
            self.pending = pair
            self.pending_t = t
            self.pending_n = 1
        if self.pending_n < self.hold:
            return []
        if self.stable is None:
            takes = (
                _remaining_drops((max(pair), max(pair)), pair, self.pending_t)
                if pair[0] != pair[1]
                else []
            )
            self.stable = pair
            self.pending = None
            self.pending_n = 0
            return takes
        if pair == self.stable:
            self.pending = None
            self.pending_n = 0
            return []
        takes = _remaining_drops(self.stable, pair, self.pending_t)
        self.stable = pair
        self.pending = None
        self.pending_n = 0
        return takes


class TakeBook:
    """HUD drops merged with a matching center remaining-stock flash."""

    def __init__(self, window: float = 8.0) -> None:
        self.window = window
        self.takes: list[StockTake] = []

    def add(self, take: StockTake) -> tuple[StockTake, int, bool]:
        match = self._match(take)
        if match is None:
            self.takes.append(take)
            return take, len(self.takes), True
        existing = self.takes[match]
        overlay_involved = existing.source == "overlay" or take.source == "overlay"
        t = (
            take.t
            if take.source == "overlay"
            else existing.t
            if existing.source == "overlay"
            else min(existing.t, take.t)
        )
        source: TakeSource = "both" if existing.source != take.source or existing.source == "both" else existing.source
        merged = StockTake(
            t=t if overlay_involved else min(existing.t, take.t),
            side=existing.side,
            from_count=max(existing.from_count, take.from_count),
            to_count=min(existing.to_count, take.to_count),
            source=source,
            confirmed=existing.confirmed or take.confirmed or existing.source != take.source,
        )
        self.takes[match] = merged
        return merged, match + 1, False

    def confirm(self, index: int) -> StockTake:
        existing = self.takes[index]
        merged = StockTake(
            t=existing.t,
            side=existing.side,
            from_count=existing.from_count,
            to_count=existing.to_count,
            source="both" if existing.source == "hud" else existing.source,
            confirmed=True,
        )
        self.takes[index] = merged
        return merged

    def _match(self, take: StockTake) -> int | None:
        for index, existing in enumerate(self.takes):
            if existing.side != take.side:
                continue
            if abs(existing.t - take.t) > self.window:
                continue
            if existing.to_count == take.to_count or existing.from_count == take.from_count:
                return index
        return None


def detect_stock_takes(frames: Iterable[FrameRead], *, hold: int = TAKE_HOLD_FRAMES) -> list[StockTake]:
    left = SideTracker("left", hold)
    right = SideTracker("right", hold)
    takes: list[StockTake] = []
    for frame in frames:
        if not frame.in_game:
            continue
        takes.extend(left.observe(frame.left.stocks, frame.t, reliable=frame.left.reliable))
        takes.extend(right.observe(frame.right.stocks, frame.t, reliable=frame.right.reliable))
    takes.sort(key=lambda row: (row.t, 0 if row.side == "left" else 1))
    return takes
