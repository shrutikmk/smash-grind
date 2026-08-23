"""Generate HayBox studio_profiles.hpp from smash-grind studio.json."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

BUTTON_ORDER = [
    "l",
    "left",
    "down",
    "right",
    "up",
    "mx",
    "my",
    "start",
    "a",
    "b",
    "x",
    "y",
    "z",
    "r",
    "cLeft",
    "cUp",
    "cRight",
    "cDown",
    "ls",
    "ms",
]

STICK_ENUM = {
    "neutral": "STUDIO_STICK_NEUTRAL",
    "left": "STUDIO_STICK_LEFT",
    "upLeft": "STUDIO_STICK_UP_LEFT",
    "up": "STUDIO_STICK_UP",
    "upRight": "STUDIO_STICK_UP_RIGHT",
    "right": "STUDIO_STICK_RIGHT",
    "downRight": "STUDIO_STICK_DOWN_RIGHT",
    "down": "STUDIO_STICK_DOWN",
    "downLeft": "STUDIO_STICK_DOWN_LEFT",
}

DIGITAL_ENUM = {
    "a": "STUDIO_DIG_A",
    "b": "STUDIO_DIG_B",
    "x": "STUDIO_DIG_X",
    "y": "STUDIO_DIG_Y",
    "z": "STUDIO_DIG_Z",
    "l": "STUDIO_DIG_L",
    "r": "STUDIO_DIG_R",
    "start": "STUDIO_DIG_START",
    "lsClick": "STUDIO_DIG_LSCLICK",
    "rsClick": "STUDIO_DIG_RSCLICK",
}

HOLD_ENUM = {
    "none": "STUDIO_HOLD_NONE",
    "y": "STUDIO_HOLD_Y",
    "x": "STUDIO_HOLD_X",
    "z": "STUDIO_HOLD_Z",
    "ls": "STUDIO_HOLD_LS",
}

KIND_ENUM = {
    "default": "STUDIO_BEHAVIOR_DEFAULT",
    "remap": "STUDIO_BEHAVIOR_REMAP",
    "holdLoop": "STUDIO_BEHAVIOR_HOLD_LOOP",
    "oneShot": "STUDIO_BEHAVIOR_ONE_SHOT",
}

REMAP_TO_BIT = {
    "a": 0,
    "b": 1,
    "x": 2,
    "y": 3,
    "z": 4,
    "l": 5,
    "r": 6,
    "start": 7,
    "lsClick": 8,
    "rsClick": 9,
}

MAX_FRAMES = 16
MAX_PROFILES = 8


def _digital_mask(digital: list[str]) -> str:
    if not digital:
        return "0"
    parts = [DIGITAL_ENUM[d] for d in digital if d in DIGITAL_ENUM]
    if not parts:
        return "0"
    return " | ".join(parts)


def _frame_expr(frame: dict[str, Any]) -> str:
    stick = STICK_ENUM.get(frame.get("stick", "neutral"), "STUDIO_STICK_NEUTRAL")
    dig = _digital_mask(list(frame.get("digital") or []))
    return f"{{ {stick}, {dig} }}"


def default_roa_profile(plugin_hold: str = "none", profile_id: str = "new", name: str = "New profile") -> dict[str, Any]:
    """RoA/Generic base with no macros — used when creating a new studio profile."""
    return {
        "id": profile_id,
        "name": name,
        "pluginHold": plugin_hold,
        "buttons": {},
    }


def validate_studio(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    profiles = doc.get("profiles")
    if not isinstance(profiles, list) or not profiles:
        errors.append("profiles must be a non-empty array")
        return errors
    if len(profiles) > MAX_PROFILES:
        errors.append(f"at most {MAX_PROFILES} profiles")
    holds_seen: set[str] = set()
    for i, profile in enumerate(profiles):
        hold = profile.get("pluginHold", "none")
        if hold not in HOLD_ENUM:
            errors.append(f"profile[{i}]: invalid pluginHold {hold!r}")
        elif hold != "none":
            if hold in holds_seen:
                errors.append(f"duplicate pluginHold {hold!r}")
            holds_seen.add(hold)
        buttons = profile.get("buttons") or {}
        if not isinstance(buttons, dict):
            errors.append(f"profile[{i}]: buttons must be an object")
            continue
        for btn, beh in buttons.items():
            if btn not in BUTTON_ORDER:
                errors.append(f"profile[{i}]: unknown button {btn!r}")
                continue
            kind = beh.get("kind", "default")
            if kind not in KIND_ENUM:
                errors.append(f"profile[{i}].{btn}: invalid kind {kind!r}")
            frames = beh.get("frames") or []
            if kind in ("holdLoop", "oneShot"):
                if not frames:
                    errors.append(f"profile[{i}].{btn}: {kind} needs frames")
                if len(frames) > MAX_FRAMES:
                    errors.append(f"profile[{i}].{btn}: at most {MAX_FRAMES} frames")
                for fi, fr in enumerate(frames):
                    if fr.get("stick", "neutral") not in STICK_ENUM:
                        errors.append(f"profile[{i}].{btn}.frames[{fi}]: bad stick")
                    for d in fr.get("digital") or []:
                        if d not in DIGITAL_ENUM:
                            errors.append(f"profile[{i}].{btn}.frames[{fi}]: bad digital {d!r}")
            if kind == "remap":
                target = beh.get("remapTo", "a")
                if target not in REMAP_TO_BIT:
                    errors.append(f"profile[{i}].{btn}: bad remapTo {target!r}")
    return errors


def generate_header(doc: dict[str, Any]) -> str:
    profiles = doc["profiles"]
    # Cap to 4 plugin-hold slots for firmware (Y/X/Z/LS). Extra "none" profiles ignored for hold table.
    hold_order = ["y", "x", "z", "ls"]
    by_hold: dict[str, dict[str, Any]] = {}
    for p in profiles:
        h = p.get("pluginHold", "none")
        if h in hold_order and h not in by_hold:
            by_hold[h] = p
    ordered: list[dict[str, Any]] = []
    for h in hold_order:
        if h in by_hold:
            ordered.append(by_hold[h])
        else:
            ordered.append(default_roa_profile(h, f"empty-{h}", f"{h.upper()} (empty)"))

    frames: list[str] = []
    profile_blocks: list[str] = []

    for profile in ordered:
        buttons = profile.get("buttons") or {}
        beh_lines: list[str] = []
        for btn in BUTTON_ORDER:
            beh = buttons.get(btn) or {"kind": "default"}
            kind = beh.get("kind", "default")
            if kind in ("holdLoop", "oneShot"):
                frs = list(beh.get("frames") or [])[:MAX_FRAMES]
                offset = len(frames)
                for fr in frs:
                    frames.append(_frame_expr(fr))
                kind_e = KIND_ENUM[kind]
                beh_lines.append(f"{{ {kind_e}, 0, {len(frs)}, {offset} }}")
            elif kind == "remap":
                remap_to = REMAP_TO_BIT.get(beh.get("remapTo", "a"), 0)
                beh_lines.append(f"{{ STUDIO_BEHAVIOR_REMAP, {remap_to}, 0, 0 }}")
            else:
                beh_lines.append("{ STUDIO_BEHAVIOR_DEFAULT, 0, 0, 0 }")
        hold_e = HOLD_ENUM[profile.get("pluginHold", "none")]
        btn_joined = ",\n            ".join(beh_lines)
        profile_blocks.append(
            f"""    {{
        {hold_e},
        {{
            {btn_joined},
        }},
    }}"""
        )

    if not frames:
        frames.append("{ STUDIO_STICK_NEUTRAL, 0 }")

    frame_joined = ",\n    ".join(frames)
    profile_joined = ",\n".join(profile_blocks)
    count = len(ordered)

    return f"""#ifndef _MODES_STUDIO_PROFILES_HPP
#define _MODES_STUDIO_PROFILES_HPP

#include <stdint.h>

// AUTO-GENERATED by smash-grind server/boxx/codegen.py — do not edit by hand.

static constexpr uint32_t STUDIO_FRAME_US = 16667;
static constexpr uint8_t STUDIO_MAX_FRAMES = 16;
static constexpr uint8_t STUDIO_BUTTON_COUNT = 20;
static constexpr uint8_t STUDIO_PROFILE_COUNT = {count};

enum StudioButton : uint8_t {{
    STUDIO_BTN_L = 0,
    STUDIO_BTN_LEFT = 1,
    STUDIO_BTN_DOWN = 2,
    STUDIO_BTN_RIGHT = 3,
    STUDIO_BTN_UP = 4,
    STUDIO_BTN_MX = 5,
    STUDIO_BTN_MY = 6,
    STUDIO_BTN_START = 7,
    STUDIO_BTN_A = 8,
    STUDIO_BTN_B = 9,
    STUDIO_BTN_X = 10,
    STUDIO_BTN_Y = 11,
    STUDIO_BTN_Z = 12,
    STUDIO_BTN_R = 13,
    STUDIO_BTN_CLEFT = 14,
    STUDIO_BTN_CUP = 15,
    STUDIO_BTN_CRIGHT = 16,
    STUDIO_BTN_CDOWN = 17,
    STUDIO_BTN_LS = 18,
    STUDIO_BTN_MS = 19,
}};

enum StudioStick : uint8_t {{
    STUDIO_STICK_NEUTRAL = 0,
    STUDIO_STICK_LEFT = 1,
    STUDIO_STICK_UP_LEFT = 2,
    STUDIO_STICK_UP = 3,
    STUDIO_STICK_UP_RIGHT = 4,
    STUDIO_STICK_RIGHT = 5,
    STUDIO_STICK_DOWN_RIGHT = 6,
    STUDIO_STICK_DOWN = 7,
    STUDIO_STICK_DOWN_LEFT = 8,
}};

enum StudioDigital : uint16_t {{
    STUDIO_DIG_A = 1 << 0,
    STUDIO_DIG_B = 1 << 1,
    STUDIO_DIG_X = 1 << 2,
    STUDIO_DIG_Y = 1 << 3,
    STUDIO_DIG_Z = 1 << 4,
    STUDIO_DIG_L = 1 << 5,
    STUDIO_DIG_R = 1 << 6,
    STUDIO_DIG_START = 1 << 7,
    STUDIO_DIG_LSCLICK = 1 << 8,
    STUDIO_DIG_RSCLICK = 1 << 9,
}};

enum StudioBehaviorKind : uint8_t {{
    STUDIO_BEHAVIOR_DEFAULT = 0,
    STUDIO_BEHAVIOR_REMAP = 1,
    STUDIO_BEHAVIOR_HOLD_LOOP = 2,
    STUDIO_BEHAVIOR_ONE_SHOT = 3,
}};

enum StudioPluginHold : uint8_t {{
    STUDIO_HOLD_NONE = 0,
    STUDIO_HOLD_Y = 1,
    STUDIO_HOLD_X = 2,
    STUDIO_HOLD_Z = 3,
    STUDIO_HOLD_LS = 4,
}};

struct StudioFrame {{
    uint8_t stick;
    uint16_t digital;
}};

struct StudioButtonBehavior {{
    uint8_t kind;
    uint8_t remap_to;
    uint8_t frame_count;
    uint8_t frame_offset;
}};

struct StudioProfile {{
    uint8_t plugin_hold;
    StudioButtonBehavior buttons[STUDIO_BUTTON_COUNT];
}};

static constexpr StudioFrame g_studio_frames[] = {{
    {frame_joined},
}};

static constexpr StudioProfile g_studio_profiles[STUDIO_PROFILE_COUNT] = {{
{profile_joined},
}};

static constexpr uint8_t studio_profile_for_hold(StudioPluginHold hold) {{
    switch (hold) {{
        case STUDIO_HOLD_Y:
            return 0;
        case STUDIO_HOLD_X:
            return 1;
        case STUDIO_HOLD_Z:
            return 2;
        case STUDIO_HOLD_LS:
            return 3;
        default:
            return 0;
    }}
}}

#endif
"""


def write_header(doc: dict[str, Any], dest: Path) -> Path:
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_text(generate_header(doc), encoding="utf-8")
    return dest


def load_studio(path: Path) -> dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def save_studio(path: Path, doc: dict[str, Any]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(doc, indent=2) + "\n", encoding="utf-8")
