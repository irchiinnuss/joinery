"""Files with no recorded origin, and the user's own record of them (joinery.origin_record).

Yard Day, 6-7 Dec: 123 pictures under art/newart/ and art/reference/extracted/ had
no joinery.lock entry, so every model save was refused, and /setup (the only way
offered) copied the pictures in as new references while the originals stayed
unrecorded. The user records the files already there, in place, as their import.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from bridge.remote_channel import Origin
from bridge.stdio import record_origins
from joinery import cli, origin_record
from joinery.catalog import load_catalog
from joinery.lockfile import check_assets, read_assets
from joinery.transactions import list_transactions


@pytest.fixture(autouse=True)
def as_user(monkeypatch: pytest.MonkeyPatch) -> None:
    from joinery import agents

    for agent in agents.all_agents():
        for name in agent.shell_env:
            monkeypatch.delenv(name, raising=False)
    for name in agents.JOINERY_AGENT_ENV:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def game(tmp_path: Path) -> Path:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "joinery.lock").write_text("version = 1\n")
    for rel in ("art/newart/Gemini_1.jpg", "art/newart/Gemini_2.jpg", "art/reference/extracted/fold/crow.png"):
        (tmp_path / rel).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / rel).write_bytes(rel.encode())
    (tmp_path / "art/bible.md").write_text("# Look\n")
    return tmp_path


def test_the_list_names_every_unrecorded_file(game: Path) -> None:
    shown = origin_record.listing(game)
    assert [row["path"] for row in shown["files"]] == [
        "art/newart/Gemini_1.jpg",
        "art/newart/Gemini_2.jpg",
        "art/reference/extracted/fold/crow.png",
    ]
    assert shown["count"] == 3 and not shown["cut"]
    assert "art/bible.md" not in {row["path"] for row in shown["files"]}


def test_recording_them_clears_the_gate_as_one_change(game: Path) -> None:
    assert any("no joinery.lock entry" in e for e in check_assets(game, load_catalog()))
    shown = origin_record.listing(game)
    paths = [row["path"] for row in shown["files"]]
    done = origin_record.record(
        game, paths, "Ada", note="made with Gemini", expected=shown["sha256"]
    )
    assert done["recorded"] == 3 and done["left"] == 0
    entries = {e.path: e for e in read_assets(game)}
    crow = entries["art/reference/extracted/fold/crow.png"]
    assert crow.origin == "human-import" and crow.imported_by == "Ada"
    assert crow.licence == origin_record.REFERENCE_LICENCE
    assert crow.note == "made with Gemini"  # type: ignore[union-attr]
    assert check_assets(game, load_catalog()) == []
    # On the Timeline, accepted at once like a hand edit.
    [tx] = [t for t in list_transactions(game) if t.id == done["transaction_id"]]
    assert tx.state == "accepted" and "recorded where 3 files" in tx.summary


def test_a_list_that_changed_since_it_was_shown_is_refused(game: Path) -> None:
    shown = origin_record.listing(game)
    (game / "art/newart/Gemini_1.jpg").write_bytes(b"something else")
    with pytest.raises(ValueError, match="changed since you looked"):
        origin_record.record(
            game, ["art/newart/Gemini_1.jpg"], "Ada", expected=origin_record.fingerprint(game, ["art/newart/Gemini_2.jpg"])
        )
    with pytest.raises(ValueError, match="isn't a file without a recorded origin"):
        origin_record.record(game, ["project.godot"], "Ada")
    assert read_assets(game) == []
    assert shown["count"] == 3


def test_own_files_are_recorded_as_such(game: Path) -> None:
    origin_record.record(game, ["art/newart/Gemini_1.jpg"], "Ada", reference=False)
    [entry] = read_assets(game)
    assert entry.licence == origin_record.OWN_LICENCE  # type: ignore[union-attr]


def test_a_paired_phone_records_with_its_name(game: Path) -> None:
    phone = Origin("dev123", "Ana's iPhone", ("watch", "chat", "decide"))
    shown = origin_record.listing(game)
    done = record_origins(
        game,
        {"paths": ["art/newart/Gemini_2.jpg"], "sha256": origin_record.fingerprint(game, ["art/newart/Gemini_2.jpg"]), "note": "Gemini sheet"},
        phone,
    )
    assert done["from"] == "Ana's iPhone" and done["recorded"] == 1
    [entry] = read_assets(game)
    assert entry.imported_by.endswith("(from Ana's iPhone)")  # type: ignore[union-attr]
    assert shown["count"] == 3
    with pytest.raises(ValueError, match="Choose the files"):
        record_origins(game, {"paths": "art/newart/Gemini_1.jpg"}, phone)


def test_an_agent_is_refused_by_the_command(
    game: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("CLAUDECODE", "1")
    code = cli.main(
        ["origin", "record", "art/newart/Gemini_1.jpg", "--by", "Ada", "--project", str(game)]
    )
    assert code == 1
    assert "Only the user records" in json.loads(capsys.readouterr().out)["error"]
    assert read_assets(game) == []
    # Listing stays open to everyone.
    assert cli.main(["origin", "list", "--json", "--project", str(game)]) == 0
    assert json.loads(capsys.readouterr().out)["count"] == 3


def test_a_subset_is_recorded_when_each_file_is_still_unrecorded(game: Path) -> None:
    done = origin_record.record(
        game, ["art/newart/Gemini_1.jpg"], "Ada", expected=origin_record.SUBSET
    )
    assert done["recorded"] == 1 and done["left"] == 2
    with pytest.raises(ValueError, match="isn't a file without a recorded origin"):
        origin_record.record(
            game, ["art/newart/Gemini_1.jpg"], "Ada", expected=origin_record.SUBSET
        )
