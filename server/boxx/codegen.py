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
    "cLeft": "STUDIO_HOLD_CLEFT",
}

# Chords the controller already uses for the old single-button slots.
LEGACY_CHORDS: dict[str, list[str]] = {
    "none": [],
    "y": ["y"],
    "x": ["a", "x", "y"],
    "z": ["b", "x", "z"],
    "ls": ["ls", "ms"],
}
LEGACY_HOLD_BY_CHORD = {frozenset(buttons): name for name, buttons in LEGACY_CHORDS.items()}
LEGACY_HOLD_BY_CHORD[frozenset(["cLeft"])] = "cLeft"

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


def canonical_chord(buttons: list[str]) -> list[str]:
    chosen = set(buttons)
    return [name for name in BUTTON_ORDER if name in chosen]


def profile_chord(profile: dict[str, Any]) -> tuple[list[str], list[str]]:
    """Return the plug-in chord and any problems with how it was stored."""
    raw = profile.get("pluginButtons", None)
    if raw is None:
        legacy = profile.get("pluginHold", "none")
        if legacy not in LEGACY_CHORDS:
            return [], [f"invalid pluginHold {legacy!r}"]
        return list(LEGACY_CHORDS[legacy]), []
    if not isinstance(raw, list):
        return [], ["pluginButtons must be an array"]
    errors: list[str] = []
    seen: list[str] = []
    for name in raw:
        if name not in BUTTON_ORDER:
            errors.append(f"unknown plugin button {name!r}")
        elif name in seen:
            errors.append(f"duplicate plugin button {name!r}")
        else:
            seen.append(name)
    return canonical_chord(seen), errors


def _plugin_mask(buttons: list[str]) -> int:
    mask = 0
    for name in buttons:
        mask |= 1 << BUTTON_ORDER.index(name)
    return mask


def _hold_enum(buttons: list[str]) -> str:
    return HOLD_ENUM[LEGACY_HOLD_BY_CHORD.get(frozenset(buttons), "none")]


def default_roa_profile(
    plugin_hold: str = "none",
    profile_id: str = "new",
    name: str = "New profile",
    plugin_buttons: list[str] | None = None,
) -> dict[str, Any]:
    """RoA/Generic base with no macros — used when creating a new studio profile."""
    chord = canonical_chord(plugin_buttons) if plugin_buttons is not None else list(LEGACY_CHORDS.get(plugin_hold, []))
    return {
        "id": profile_id,
        "name": name,
        "pluginButtons": chord,
        "buttons": {},
    }


def _active_profiles(profiles: list[Any]) -> list[dict[str, Any]]:
    return [p for p in profiles if isinstance(p, dict) and not p.get("archived")]


def validate_studio(doc: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    profiles = doc.get("profiles")
    if not isinstance(profiles, list):
        errors.append("profiles must be an array")
        return errors
    active = _active_profiles(profiles)
    if len(active) > MAX_PROFILES:
        errors.append(f"at most {MAX_PROFILES} active profiles")
    holds_seen: set[tuple[str, ...]] = set()
    for i, profile in enumerate(profiles):
        if not isinstance(profile, dict):
            errors.append(f"profile[{i}]: must be an object")
            continue
        archived = bool(profile.get("archived"))
        chord, chord_errors = profile_chord(profile)
        for message in chord_errors:
            errors.append(f"profile[{i}]: {message}")
        if chord and not archived:
            key = tuple(chord)
            if key in holds_seen:
                errors.append(f"profile[{i}]: plug-in hold {' + '.join(chord)} already used")
            holds_seen.add(key)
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
        trigger_seen: set[tuple[str, ...]] = set()
        for btn, beh in (buttons.items() if isinstance(buttons, dict) else []):
            if isinstance(beh, dict) and beh.get("kind", "default") != "default":
                trigger_seen.add((btn,))
        raw_chords = profile.get("chords") or []
        if not isinstance(raw_chords, list):
            errors.append(f"profile[{i}]: chords must be an array")
            continue
        for j, chord_macro in enumerate(raw_chords):
            if not isinstance(chord_macro, dict):
                errors.append(f"profile[{i}].chords[{j}]: must be an object")
                continue
            trigger = chord_macro.get("trigger") or []
            if not isinstance(trigger, list) or len(trigger) < 2:
                errors.append(f"profile[{i}].chords[{j}]: trigger needs at least two buttons")
                continue
            names: list[str] = []
            bad = False
            for name in trigger:
                if name not in BUTTON_ORDER:
                    errors.append(f"profile[{i}].chords[{j}]: unknown button {name!r}")
                    bad = True
                elif name not in names:
                    names.append(name)
            if bad:
                continue
            key = tuple(canonical_chord(names))
            if key in trigger_seen:
                errors.append(f"profile[{i}].chords[{j}]: trigger {' + '.join(key)} already used")
            trigger_seen.add(key)
            kind = chord_macro.get("kind", "holdLoop")
            if kind not in ("holdLoop", "oneShot", "remap"):
                errors.append(f"profile[{i}].chords[{j}]: invalid kind {kind!r}")
            if kind in ("holdLoop", "oneShot") and not (chord_macro.get("frames") or []):
                errors.append(f"profile[{i}].chords[{j}]: {kind} needs frames")
    return errors


def _hold_index(profiles: list[dict[str, Any]], hold_name: str) -> int:
    if hold_name == "none":
        return 0
    want = HOLD_ENUM[hold_name]
    for index, profile in enumerate(profiles):
        chord, _errors = profile_chord(profile)
        if _hold_enum(chord) == want:
            return index
    return 0


def generate_header(doc: dict[str, Any]) -> str:
    profiles = _active_profiles(list(doc.get("profiles") or []))
    # Archived profiles stay in studio.json and are left out of the UF2.
    # Every active profile is a boot slot. An empty chord is never selected on plug-in.
    if not profiles:
        profiles = [default_roa_profile("none", "empty", "Empty")]
    ordered = profiles

    frames: list[str] = []
    profile_blocks: list[str] = []
    chord_blocks: list[str] = []

    for profile_index, profile in enumerate(ordered):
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
        chord, _errors = profile_chord(profile)
        hold_e = _hold_enum(chord)
        mask = _plugin_mask(chord)
        btn_joined = ",\n            ".join(beh_lines)
        profile_blocks.append(
            f"""    {{
        {hold_e},
        0x{mask:X}u,
        {{
            {btn_joined},
        }},
    }}"""
        )
        for chord_macro in profile.get("chords") or []:
            if not isinstance(chord_macro, dict):
                continue
            trigger = canonical_chord(list(chord_macro.get("trigger") or []))
            if len(trigger) < 2:
                continue
            kind = chord_macro.get("kind", "holdLoop")
            chord_mask = _plugin_mask(trigger)
            if kind in ("holdLoop", "oneShot"):
                frs = list(chord_macro.get("frames") or [])[:MAX_FRAMES]
                offset = len(frames)
                for fr in frs:
                    frames.append(_frame_expr(fr))
                chord_blocks.append(
                    f"    {{ {profile_index}, 0x{chord_mask:X}u, {KIND_ENUM[kind]}, 0, {len(frs)}, {offset} }}"
                )
            elif kind == "remap":
                remap_to = REMAP_TO_BIT.get(chord_macro.get("remapTo", "a"), 0)
                chord_blocks.append(
                    f"    {{ {profile_index}, 0x{chord_mask:X}u, STUDIO_BEHAVIOR_REMAP, {remap_to}, 0, 0 }}"
                )

    if not frames:
        frames.append("{ STUDIO_STICK_NEUTRAL, 0 }")

    frame_joined = ",\n    ".join(frames)
    profile_joined = ",\n".join(profile_blocks)
    count = len(ordered)
    chord_count = len(chord_blocks)
    if not chord_blocks:
        chord_blocks.append("    { 0, 0, 0, 0, 0, 0 }")
    chord_joined = ",\n".join(chord_blocks)
    hold_cases = "\n".join(
        f"        case {HOLD_ENUM[name]}:\n            return {_hold_index(ordered, name)};"
        for name in ("y", "x", "z", "ls", "cLeft")
    )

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
    STUDIO_HOLD_CLEFT = 5,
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
    uint32_t plugin_mask;
    StudioButtonBehavior buttons[STUDIO_BUTTON_COUNT];
}};

static constexpr StudioFrame g_studio_frames[] = {{
    {frame_joined},
}};

static constexpr StudioProfile g_studio_profiles[STUDIO_PROFILE_COUNT] = {{
{profile_joined},
}};

struct StudioChordMacro {{
    uint8_t profile;
    uint32_t trigger_mask;
    uint8_t kind;
    uint8_t remap_to;
    uint8_t frame_count;
    uint8_t frame_offset;
}};

static constexpr uint8_t STUDIO_CHORD_COUNT = {chord_count};
static constexpr StudioChordMacro g_studio_chords[] = {{
{chord_joined},
}};

// Longest fully-held chord wins, so L+R is chosen over L when both are held.
static constexpr int studio_match_boot(uint32_t held) {{
    int best = -1;
    int best_bits = -1;
    for (uint8_t i = 0; i < STUDIO_PROFILE_COUNT; i++) {{
        uint32_t need = g_studio_profiles[i].plugin_mask;
        if (need == 0 || (held & need) != need) {{
            continue;
        }}
        int bits = 0;
        for (uint32_t n = need; n; n >>= 1) {{
            bits += (int)(n & 1u);
        }}
        if (bits > best_bits) {{
            best = (int)i;
            best_bits = bits;
        }}
    }}
    return best;
}}

static constexpr uint8_t studio_profile_for_hold(StudioPluginHold hold) {{
    switch (hold) {{
{hold_cases}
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
