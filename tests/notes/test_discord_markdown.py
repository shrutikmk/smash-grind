"""Note HTML → Discord markdown."""

import json

from server.notesimport import (
    discord_text_to_html,
    format_table_of_contents,
    html_to_discord_blocks,
    pack_discord_text,
    plan_fighter_threads,
)


def test_headings_bold_and_line_breaks_round_trip():
    html = discord_text_to_html("## Gameplan\n\n**Showers vs Snow**\nstand still\n\nwall him out")
    blocks = html_to_discord_blocks(html)
    assert len(blocks) == 1
    assert blocks[0]["text"] == "## Gameplan\n\n**Showers vs Snow**\nstand still\n\nwall him out"


def test_local_video_stays_between_paragraphs():
    html = (
        "<p>intro line</p>"
        '<div data-video-block="" data-src="/api/media/49ef65dd674440299c11428fbf271981" '
        'data-kind="file"></div>'
        "<h2>Gameplan</h2><p>take the fight to mario</p>"
    )
    blocks = html_to_discord_blocks(html)
    assert [block["kind"] for block in blocks] == ["text", "media", "text"]
    assert blocks[0]["text"] == "intro line"
    assert blocks[1]["media_id"] == "49ef65dd674440299c11428fbf271981"
    assert blocks[2]["text"] == "## Gameplan\n\ntake the fight to mario"


def test_lists_and_youtube_link():
    html = (
        "<ul><li><p>dash back</p></li><li><p>bair</p></li></ul>"
        '<div data-video-block="" data-src="dQw4w9WgXcQ" data-kind="youtube"></div>'
    )
    blocks = html_to_discord_blocks(html)
    assert blocks[0]["text"] == "- dash back\n- bair\n\nhttps://www.youtube.com/watch?v=dQw4w9WgXcQ"


def test_table_of_contents_orders_mains_then_other_threads():
    text = format_table_of_contents(
        [
            ("General Notes // Hero", "https://discord.com/channels/1/2/3"),
            ("Matchup", "https://discord.com/channels/1/4/5"),
            ("General Notes // Inkling", "https://discord.com/channels/1/6/7"),
            ("General Notes // Terry", "https://discord.com/channels/1/8/9"),
        ]
    )
    assert text == (
        "# Table of Contents\n"
        "\n"
        "## Inkling\n"
        "General notes: https://discord.com/channels/1/6/7\n"
        "\n"
        "## Terry\n"
        "General notes: https://discord.com/channels/1/8/9\n"
        "\n"
        "## Hero\n"
        "General notes: https://discord.com/channels/1/2/3\n"
        "\n"
        "- Matchup: https://discord.com/channels/1/4/5"
    )


def test_table_of_contents_nests_vod_reviews_under_each_main():
    text = format_table_of_contents(
        [
            ("General Notes // Inkling", "https://discord.com/channels/1/2/3"),
            ("Virgo 12/1", "https://discord.com/channels/1/2/4"),
            ("Ddee vs Apollokage", "https://discord.com/channels/1/2/5"),
            ("General Notes // Terry", "https://discord.com/channels/1/2/6"),
            ("Terry set", "https://discord.com/channels/1/2/7"),
        ],
        ordered=True,
    )
    assert text == (
        "# Table of Contents\n"
        "\n"
        "## Inkling\n"
        "General notes: https://discord.com/channels/1/2/3\n"
        "- Virgo 12/1: https://discord.com/channels/1/2/4\n"
        "- Ddee vs Apollokage: https://discord.com/channels/1/2/5\n"
        "\n"
        "## Terry\n"
        "General notes: https://discord.com/channels/1/2/6\n"
        "- Terry set: https://discord.com/channels/1/2/7"
    )


def test_table_of_contents_keeps_a_vod_only_main_in_its_own_section():
    text = format_table_of_contents(
        [
            ("General Notes // Inkling", "https://discord.com/channels/1/2/3", "Inkling"),
            ("Set A", "https://discord.com/channels/1/2/4", "Inkling"),
            ("Terry set", "https://discord.com/channels/1/2/5", "Terry"),
            ("General Notes // Hero", "https://discord.com/channels/1/2/6", "Hero"),
        ],
        ordered=True,
    )
    assert text == (
        "# Table of Contents\n"
        "\n"
        "## Inkling\n"
        "General notes: https://discord.com/channels/1/2/3\n"
        "- Set A: https://discord.com/channels/1/2/4\n"
        "\n"
        "## Terry\n"
        "- Terry set: https://discord.com/channels/1/2/5\n"
        "\n"
        "## Hero\n"
        "General notes: https://discord.com/channels/1/2/6"
    )


def test_plan_orders_notes_then_vod_reviews_per_main():
    planned = plan_fighter_threads(
        {
            "hero": {
                "general": "<p>hero plan</p>",
                "vods": [{"id": "h", "title": "Hero set", "url": "https://youtu.be/abc"}],
                "vodNotes": {"h": "<p>hero vod</p>"},
            },
            "inkling": {
                "general": "<p>ink</p>",
                "vods": [
                    {"id": "a", "title": "Set A"},
                    {"id": "b", "title": "Set B", "url": "https://youtu.be/bbb"},
                ],
                "vodNotes": {"a": "<p>a</p>", "b": "<p>b</p>"},
            },
            "terry": {"general": "", "vods": [], "vodNotes": {}},
        }
    )
    assert [title for title, _ in planned] == [
        "General Notes // Inkling",
        "Set A",
        "Set B",
        "General Notes // Hero",
        "Hero set",
    ]
    assert "https://youtu.be/bbb" in dict(planned)["Set B"]
    assert "<p>b</p>" in dict(planned)["Set B"]


def test_framedata_card_breaks_stats_onto_their_own_lines():
    payload = {
        "characterName": "Roy",
        "moveName": "Forward Air",
        "fields": [
            {"key": "startup", "label": "Startup", "value": "10"},
            {"key": "active_frames", "label": "Active", "value": "10—12"},
            {"key": "total_frames", "label": "Total", "value": "29"},
            {"key": "end_lag", "label": "End lag", "value": "17"},
            {"key": "landing_lag", "label": "Landing", "value": "8"},
            {"key": "advantage", "label": "On shield", "value": "-4/-5"},
            {"key": "hops_autocancel", "label": "AC hops", "value": "SH, FH, FHFF"},
        ],
        "gifs": [],
    }
    html = (
        '<div data-framedata-block="" data-payload="'
        + json.dumps(payload).replace('"', "&quot;")
        + '"></div>'
    )
    blocks = html_to_discord_blocks(html)
    assert blocks == [
        {
            "kind": "text",
            "text": (
                "**Roy Forward Air**\n"
                "\n"
                "Startup: 10\n"
                "Active: 10—12\n"
                "Total: 29\n"
                "End lag: 17\n"
                "\n"
                "Landing: 8\n"
                "On shield: -4/-5\n"
                "\n"
                "AC hops: SH, FH, FHFF"
            ),
        }
    ]


def test_framedata_card_keeps_the_hitbox_gif_with_the_stats(monkeypatch, tmp_path):
    gif = tmp_path / "roy-fair.gif"
    gif.write_bytes(b"GIF89a")
    monkeypatch.setattr(
        "server.notesimport.frame_asset_path",
        lambda url: gif if url.endswith("roy-fair.gif") else None,
    )
    payload = {
        "characterName": "Roy",
        "moveName": "Forward Air",
        "fields": [{"key": "startup", "label": "Startup", "value": "10"}],
        "gifs": [{"url": "/api/framedata/assets/roy/roy-fair.gif", "label": "Hitbox"}],
    }
    html = (
        '<p>before</p><div data-framedata-block="" data-payload="'
        + json.dumps(payload).replace('"', "&quot;")
        + '"></div><p>after</p>'
    )
    blocks = html_to_discord_blocks(html)
    assert [block["kind"] for block in blocks] == ["text", "frame", "text"]
    assert blocks[1]["files"] == [{"path": str(gif), "name": "roy-fair.gif"}]
    assert blocks[1]["text"].startswith("**Roy Forward Air**\n\nStartup: 10")


def test_combo_table_becomes_one_bullet_per_row():
    html = (
        "<table><tr><th><p>Percent</p></th><th><p>Route</p></th><th><p>DI</p></th><th><p>Notes</p></th></tr>"
        "<tr><td><p>0 -</p></td><td><p>Dthrow → fair</p></td>"
        "<td><p>Seems to work on all DI's</p></td><td><p></p></td></tr>"
        "<tr><td><p>0 -</p></td><td><p>Dthrow → nair</p></td>"
        "<td><p>Hits all DI's</p></td><td><p>Follow with a jab</p></td></tr>"
        "</table>"
    )
    blocks = html_to_discord_blocks(html)
    assert blocks[0]["text"] == (
        "- **Percent:** 0 -\n"
        "  **Route:** Dthrow → fair\n"
        "  **DI:** Seems to work on all DI's\n"
        "\n"
        "- **Percent:** 0 -\n"
        "  **Route:** Dthrow → nair\n"
        "  **DI:** Hits all DI's\n"
        "  **Notes:** Follow with a jab"
    )


def test_split_keeps_paragraphs_under_the_discord_cap():
    text = ("alpha " * 80).strip() + "\n\n" + ("beta " * 80).strip()
    parts = pack_discord_text(text, limit=200)
    assert parts
    assert all(len(part) <= 200 for part in parts)
    assert "alpha" in parts[0]
    assert any("beta" in part for part in parts)
