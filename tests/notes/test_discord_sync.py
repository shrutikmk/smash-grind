"""Discord sync planning: which store edits a fighter channel, and when a thread can be edited."""

from server.discordsync import fingerprint, message_parts, same_layout, text_replacements
from server.notesimport import fighter_slug_for_store, plan_fighter_entries


def test_store_id_maps_to_the_fighter_channel():
    assert fighter_slug_for_store("mario") == "mario"
    assert fighter_slug_for_store("terry--falco") == "falco"
    assert fighter_slug_for_store("hero--ice-climbers") == "ice-climbers"
    assert fighter_slug_for_store("practice--inkling") is None
    assert fighter_slug_for_store("not-a-fighter") is None
    assert fighter_slug_for_store("inkling--mario") is None


def test_entries_keep_a_stable_key_when_a_vod_is_renamed():
    notes = {
        "inkling": {
            "general": "<p>ink</p>",
            "vods": [{"id": "set-a", "title": "Set A"}],
            "vodNotes": {"set-a": "<p>notes</p>"},
        }
    }
    before = plan_fighter_entries(notes)
    notes["inkling"]["vods"][0]["title"] = "Set A renamed"
    after = plan_fighter_entries(notes)
    assert [item["key"] for item in before] == ["general:inkling", "vod:inkling:set-a"]
    assert [item["key"] for item in after] == [item["key"] for item in before]
    assert after[1]["title"] == "Set A renamed"


def test_text_edit_reuses_the_clip_message():
    parts = message_parts(
        [
            {"kind": "text", "text": "new intro"},
            {"kind": "media", "media_id": "abc"},
            {"kind": "text", "text": "outro"},
        ],
        resolve=lambda media_id: {"kind": "file", "media_id": media_id, "name": "clip.mp4"},
    )
    existing = [
        {"kind": "text", "text": "old intro"},
        {"kind": "file", "filename": "clip.mp4"},
        {"kind": "text", "text": "outro"},
    ]
    assert same_layout(parts, existing)
    assert text_replacements(parts, existing) == [(0, "new intro")]
    assert fingerprint(parts) != fingerprint(
        [
            {"kind": "text", "text": "old intro"},
            {"kind": "file", "media_id": "abc", "name": "clip.mp4"},
            {"kind": "text", "text": "outro"},
        ]
    )


def test_adding_a_clip_does_not_edit_in_place():
    parts = [
        {"kind": "text", "text": "intro"},
        {"kind": "file", "media_id": "abc", "name": "clip.mp4"},
    ]
    existing = [{"kind": "text", "text": "intro"}]
    assert not same_layout(parts, existing)


def test_framedata_gif_stays_attached_when_the_stats_change():
    parts = message_parts(
        [
            {
                "kind": "frame",
                "text": "**Roy Forward Air**\n\nStartup: 10",
                "files": [{"path": "/tmp/roy-fair.gif", "name": "roy-fair.gif"}],
            }
        ]
    )
    existing = [{"kind": "frame", "text": "**Roy Forward Air**\n\nStartup: 9", "filenames": ["roy-fair.gif"]}]
    assert same_layout(parts, existing)
    assert text_replacements(parts, existing) == [(0, "**Roy Forward Air**\n\nStartup: 10")]
    assert fingerprint(parts) != fingerprint(
        [
            {
                "kind": "frame",
                "text": "**Roy Forward Air**\n\nStartup: 9",
                "files": [{"path": "/tmp/roy-fair.gif", "name": "roy-fair.gif"}],
            }
        ]
    )


def test_oversize_clip_stays_a_placeholder_line():
    parts = [
        {"kind": "text", "text": "see the clip"},
        {"kind": "placeholder", "text": "[video: huge.mp4]"},
    ]
    existing = [
        {"kind": "text", "text": "see the clip"},
        {"kind": "placeholder", "text": "[video: huge.mp4]"},
    ]
    assert same_layout(parts, existing)
    assert text_replacements(parts, existing) == []
