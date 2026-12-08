"""Ultimate VOD Studio set windows, without loading its models."""

import json
from pathlib import Path

from server.vods.studio import analyze_video, compact_sets, studio_root


def test_compact_sets_splits_joined_characters_and_drops_unnamed_windows():
    rows = compact_sets(
        [
            {"start": 12.2, "end": 40, "tags": ["Wester"], "ingame": [], "characters": ["Inkling / Pikachu"], "round": "Pools"},
            {"start": 50, "end": 40, "tags": ["Nope"], "characters": []},
            {"start": 0, "end": 10, "tags": [], "ingame": [], "characters": ["Mario"]},
        ]
    )
    assert rows == [
        {
            "start": 12.2,
            "end": 40.0,
            "tags": ["Wester"],
            "ingame": [],
            "characters": ["Inkling", "Pikachu"],
            "round": "Pools",
        }
    ]


def test_studio_root_uses_the_override(tmp_path, monkeypatch):
    root = tmp_path / "ultimate-vod-studio"
    (root / "src" / "vodparse").mkdir(parents=True)
    (root / "pyproject.toml").write_text("[project]\nname = 'vodparse'\n")
    monkeypatch.setenv("ULTIMATE_VOD_STUDIO", str(root))
    assert studio_root() == root.resolve()


def test_analyze_runs_the_studio_pipeline_then_groups_sets(tmp_path):
    root = tmp_path / "ultimate-vod-studio"
    (root / "src" / "vodparse").mkdir(parents=True)
    (root / "pyproject.toml").write_text("[project]\nname = 'vodparse'\n")
    (root / "weights").mkdir()
    (root / "weights" / "timer.pt").write_bytes(b"pt")
    (root / ".venv").mkdir()
    video = tmp_path / "event.mp4"
    video.write_bytes(b"video")
    work = tmp_path / "work"
    calls = []

    def runner(command, *, cwd, env, timeout):
        calls.append(command)
        text = " ".join(command)
        if "vodparse.cli.pipeline" in text:
            stem = Path(cwd) / "json_output" / "event"
            stem.mkdir(parents=True)
            (stem / "pipeline.json").write_text("{}")
            return 0, ""
        if "extract_matches" in text:
            Path(command[command.index("--output") + 1]).write_text("[]")
            return 0, ""
        if "studio_group.py" in " ".join(command):
            Path(command[-1]).write_text(
                json.dumps(
                    [
                        {
                            "start": 15,
                            "end": 90,
                            "tags": ["SLACK | Wester"],
                            "ingame": ["Wester"],
                            "characters": ["Pikachu"],
                            "round": "Winners Round 1",
                        }
                    ]
                )
            )
            return 0, ""
        raise AssertionError(command)

    sets = analyze_video(video, work, status=lambda _message: None, root=root, runner=runner)
    assert any("vodparse.cli.pipeline" in " ".join(command) for command in calls)
    assert any("vodparse.cli.extract_matches" in " ".join(command) and "--csv-only" in command for command in calls)
    assert any(command.count("--seek-every") and command[command.index("--seek-every") + 1] == "15" for command in calls)
    assert sets == [
        {
            "start": 15.0,
            "end": 90.0,
            "tags": ["SLACK | Wester"],
            "ingame": ["Wester"],
            "characters": ["Pikachu"],
            "round": "Winners Round 1",
        }
    ]
