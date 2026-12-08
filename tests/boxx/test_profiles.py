"""Archived B0XX profiles stay saved and stay out of firmware."""

from server.boxx.codegen import generate_header, validate_studio


def _profile(pid: str, hold: str, *, archived: bool = False) -> dict:
    return {
        "id": pid,
        "name": pid,
        "pluginHold": hold,
        "archived": archived,
        "buttons": {
            "a": {
                "kind": "holdLoop",
                "frames": [{"stick": "up", "digital": ["a"]}],
            }
        },
    }


def test_archived_profile_frees_its_hold_and_skips_firmware():
    archived = _profile("y-old", "y", archived=True)
    archived["buttons"] = {
        "a": {"kind": "holdLoop", "frames": [{"stick": "down", "digital": ["b"]}]},
    }
    live = _profile("y-live", "y")
    doc = {"version": 1, "profiles": [archived, live]}
    assert validate_studio(doc) == []
    header = generate_header(doc)
    frames = header.split("g_studio_frames[] = {", 1)[1].split("};", 1)[0]
    assert "{ STUDIO_STICK_UP, STUDIO_DIG_A }" in frames
    assert "STUDIO_STICK_DOWN" not in frames
    assert "STUDIO_DIG_B" not in frames


def test_active_cap_ignores_archived_profiles():
    profiles = [_profile(f"active-{i}", "none") for i in range(8)]
    profiles.append(_profile("stored", "y", archived=True))
    assert validate_studio({"version": 1, "profiles": profiles}) == []

    profiles.append(_profile("ninth", "none"))
    errors = validate_studio({"version": 1, "profiles": profiles})
    assert any("active profiles" in error for error in errors)


def test_plugin_chord_is_a_mask_and_must_be_unique():
    doc = {
        "version": 1,
        "profiles": [
            {
                "id": "lr",
                "name": "L+R",
                "pluginButtons": ["r", "l"],
                "buttons": {},
            }
        ],
    }
    assert validate_studio(doc) == []
    header = generate_header(doc)
    assert "0x2001u" in header

    doc["profiles"].append(
        {"id": "again", "name": "Again", "pluginButtons": ["l", "r"], "buttons": {}}
    )
    errors = validate_studio(doc)
    assert any("already used" in error for error in errors)


def test_legacy_hold_keeps_the_real_boot_chord():
    doc = {
        "version": 1,
        "profiles": [_profile("x-live", "x")],
    }
    header = generate_header(doc)
    # X slot is X + A + Y. a=bit 8, x=bit 10, y=bit 11 → 0xD00.
    assert "0xD00u" in header
    assert "STUDIO_HOLD_X" in header


def test_button_combination_compiles_as_a_chord():
    doc = {
        "version": 1,
        "profiles": [
            {
                "id": "lr",
                "name": "L+R",
                "pluginButtons": [],
                "buttons": {},
                "chords": [
                    {
                        "id": "macro-1",
                        "trigger": ["l", "r"],
                        "kind": "holdLoop",
                        "frames": [{"stick": "up", "digital": ["a"]}],
                    }
                ],
            }
        ],
    }
    assert validate_studio(doc) == []
    header = generate_header(doc)
    assert "STUDIO_CHORD_COUNT = 1" in header
    assert "0x2001u" in header
    assert "STUDIO_BEHAVIOR_HOLD_LOOP" in header.split("g_studio_chords", 1)[1]
    assert validate_studio({"version": 1, "profiles": []}) == []
