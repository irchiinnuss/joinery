"""`joinery edit save`: the user's own edit, saved as an accepted, revertible change."""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path

import pytest

from joinery import cli, user_edit
from joinery.policy import user_only_violation
from joinery.transactions import FileTransaction, list_transactions

SCRIPT = "extends Node\n\nfunc _ready() -> void:\n\tpass\n"


@pytest.fixture
def game(tmp_path: Path) -> Path:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "game" / "player").mkdir(parents=True)
    (tmp_path / "game" / "player" / "hud.gd").write_text(SCRIPT)
    (tmp_path / "joinery.lock").write_text("{}\n")
    return tmp_path


@pytest.fixture(autouse=True)
def as_user(monkeypatch: pytest.MonkeyPatch) -> None:
    """The tests run under an agent's shell; the save is the user's."""
    from joinery import agents

    for agent in agents.all_agents():
        for name in agent.shell_env:
            monkeypatch.delenv(name, raising=False)
    for name in agents.JOINERY_AGENT_ENV:
        monkeypatch.delenv(name, raising=False)


def run(
    game: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    *args: str,
    stdin: bytes = b"",
) -> tuple[int, dict[str, object]]:
    monkeypatch.setattr(sys, "stdin", io.TextIOWrapper(io.BytesIO(stdin)))
    code = cli.main(["edit", *args, "--project", str(game)])
    return code, json.loads(capsys.readouterr().out.strip().splitlines()[-1])


def test_save_is_an_accepted_change_on_the_timeline_that_reverts(
    game: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    new = SCRIPT.replace("pass", 'print("hi")')
    before = user_edit.sha256_bytes(SCRIPT.encode())
    code, out = run(
        game,
        monkeypatch,
        capsys,
        "save",
        "--path",
        "game/player/hud.gd",
        "--expect",
        before,
        stdin=new.encode(),
    )
    assert code == 0, out
    assert out["summary"] == "You edited game/player/hud.gd"
    assert out["state"] == "accepted"
    assert out["changes"] == ["game/player/hud.gd"]
    assert out["sha256"] == user_edit.sha256_bytes(new.encode())
    assert (game / "game/player/hud.gd").read_text() == new
    [tx] = list_transactions(game)
    assert (
        tx.id == out["transaction_id"]
        and tx.state == "accepted"
        and tx.tools == ["code"]
    )
    FileTransaction.load(game, tx.id).revert()
    assert (game / "game/player/hud.gd").read_text() == SCRIPT


def test_a_file_changed_on_disk_since_it_was_opened_is_a_conflict(
    game: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    opened = user_edit.sha256_bytes(SCRIPT.encode())
    (game / "game/player/hud.gd").write_text(SCRIPT + "# theirs\n")
    code, out = run(
        game,
        monkeypatch,
        capsys,
        "save",
        "--path",
        "game/player/hud.gd",
        "--expect",
        opened,
        stdin=b"mine\n",
    )
    assert code == 1
    assert out["conflict"] is True and "changed on disk" in str(out["error"])
    assert (game / "game/player/hud.gd").read_text() == SCRIPT + "# theirs\n"
    assert list_transactions(game) == []


def test_saving_the_same_text_changes_nothing(game: Path) -> None:
    out = user_edit.save(game, "game/player/hud.gd", SCRIPT.encode())
    assert out["unchanged"] is True
    assert list_transactions(game) == []


@pytest.mark.parametrize(
    "path",
    [
        "joinery.lock",
        ".godot/x.gd",
        ".joinery/a.json",
        "../outside.gd",
        "/etc/passwd",
        "game/missing.gd",
        "art/x.png.import",
    ],
)
def test_only_project_text_files_are_saved(game: Path, path: str) -> None:
    with pytest.raises(user_edit.EditError):
        user_edit.save(game, path, b"x")


def test_an_agent_never_saves_this_way(
    game: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("JOINERY_AGENT_ROLE", "journeyman")
    code, out = run(
        game,
        monkeypatch,
        capsys,
        "save",
        "--path",
        "game/player/hud.gd",
        stdin=b"agent\n",
    )
    assert code == 1 and "Only the user" in str(out["error"])
    assert (game / "game/player/hud.gd").read_text() == SCRIPT
    verdict = user_only_violation(
        f"uv run joinery edit save --project {game} --path game/player/hud.gd < x"
    )
    assert verdict is not None and "user's own act" in verdict.reason
    assert (
        user_only_violation(f"joinery edit check --project {game} --path a.gd") is None
    )


def test_a_change_waiting_for_review_on_the_same_file_is_named(game: Path) -> None:
    tx = FileTransaction(game)
    tx.begin("Agent's change")
    (tx.stage / "game/player/hud.gd").write_text("agent\n")
    tx.review()
    out = user_edit.save(game, "game/player/hud.gd", b"mine\n")
    assert out["pending"] == [{"id": tx.id, "summary": "Agent's change"}]


def test_check_says_when_godot_does_not_check_the_kind(game: Path) -> None:
    (game / "notes.md").write_text("# hi\n")
    assert user_edit.check(game, "notes.md")["checked"] is False


PRESETS = '[preset.0]\n\nname="Linux"\nplatform="Linux"\n'


def test_create_makes_a_file_that_is_not_there_yet(
    game: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # Without --create a missing file is still refused.
    with pytest.raises(user_edit.EditError, match="isn't a file"):
        user_edit.save(game, "export_presets.cfg", PRESETS.encode())
    code, out = run(
        game,
        monkeypatch,
        capsys,
        "save",
        "--path",
        "export_presets.cfg",
        "--create",
        stdin=PRESETS.encode(),
    )
    assert code == 0, out
    assert out["state"] == "accepted"
    assert out["summary"] == "You edited export_presets.cfg"
    assert out["changes"] == ["export_presets.cfg"]
    assert (game / "export_presets.cfg").read_text() == PRESETS
    assert out["sha256"] == user_edit.sha256_bytes(PRESETS.encode())
    # On the Timeline like any save.
    assert [t.summary for t in list_transactions(game)] == [
        "You edited export_presets.cfg"
    ]


def test_create_never_overwrites_a_file_that_appeared(game: Path) -> None:
    (game / "export_presets.cfg").write_text("; Godot got there first\n")
    with pytest.raises(user_edit.EditError) as refused:
        user_edit.save(game, "export_presets.cfg", PRESETS.encode(), create=True)
    assert refused.value.conflict
    assert (game / "export_presets.cfg").read_text() == "; Godot got there first\n"
    # With the hash of what is there, --create is an ordinary save.
    there = user_edit.sha256_bytes(b"; Godot got there first\n")
    out = user_edit.save(
        game, "export_presets.cfg", PRESETS.encode(), there, create=True
    )
    assert out["state"] == "accepted"
    # A hash for a file that is gone is a conflict, and nothing is made.
    with pytest.raises(user_edit.EditError) as gone:
        user_edit.save(game, "new/sub/file.cfg", b"x", there, create=True)
    assert gone.value.conflict and not (game / "new").exists()


def test_create_keeps_the_same_refusals(game: Path) -> None:
    for path in ("../out.cfg", ".godot/x.cfg", "joinery.lock", "a.import"):
        with pytest.raises(user_edit.EditError):
            user_edit.save(game, path, b"x", create=True)
    with pytest.raises(user_edit.EditError, match="Only the user"):
        user_edit.save(game, "new.cfg", b"x", by_agent="claude", create=True)
    out = user_edit.save(game, "docs/notes/new.cfg", b"x", create=True)
    assert "docs/notes/new.cfg" in out["changes"]
    assert (game / "docs" / "notes" / "new.cfg").read_bytes() == b"x"


def test_a_summary_names_the_change_on_the_timeline(
    game: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """The scene view saves a move by hand with its own words for it."""
    scene = '[gd_scene format=3]\n\n[node name="Yard" type="Node3D"]\n'
    (game / "game" / "yard.tscn").write_text(scene)
    moved = scene + "transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)\n"
    code, out = run(
        game,
        monkeypatch,
        capsys,
        "save",
        "--path",
        "game/yard.tscn",
        "--expect",
        user_edit.sha256_bytes(scene.encode()),
        "--summary",
        "You moved Yard\nalong X in game/yard.tscn",
        stdin=moved.encode(),
    )
    assert code == 0, out
    assert out["summary"] == "You moved Yard along X in game/yard.tscn"
    [tx] = list_transactions(game)
    assert tx.summary == out["summary"] and tx.state == "accepted"
    FileTransaction.load(game, tx.id).revert()
    assert (game / "game" / "yard.tscn").read_text() == scene
    # Long words are cut to one Timeline line.
    long = user_edit.save(
        game, "game/yard.tscn", moved.encode(), summary="You moved " + "x" * 400
    )
    assert len(str(long["summary"])) == 160 and str(long["summary"]).endswith("…")
