"""The look waits for the user's approval: every way it can ask has a working Approve.

The asset gate judges the bible a change carries (``submission.approved_in``), so the
version /art shows and approves must be that one (``art_approval.pending``), with
what changed since the approved version; an approval names who and from where (the
desktop, or a paired phone with the decide scope); and only the user approves: an
agent's shell is refused by the hook and by the command itself.
"""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from bridge.remote_channel import Origin
from bridge.stdio import approve_look, art_review_event
from joinery import art_approval, cli, hook, submission
from joinery.policy import Severity
from joinery.transactions import FileTransaction

BIBLE = "# Look\n\nSun-bleached suburban yard.\n\n## Palette\n\n| Grass | #6E9F3A |\n"
EDITED = BIBLE + "| Brick | #B5523B |\n"


@pytest.fixture(autouse=True)
def as_user(monkeypatch: pytest.MonkeyPatch) -> None:
    """These tests run inside an agent's shell; the approvals are the user's."""
    from joinery import agents

    for agent in agents.all_agents():
        for name in agent.shell_env:
            monkeypatch.delenv(name, raising=False)
    for name in agents.JOINERY_AGENT_ENV:
        monkeypatch.delenv(name, raising=False)


@pytest.fixture
def game(tmp_path: Path) -> Path:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "art").mkdir()
    (tmp_path / "art/bible.md").write_text(BIBLE)
    (tmp_path / "joinery.lock").write_text("version = 1\n")
    return tmp_path


def staged_edit(project: Path, text: str, *, review: bool = False) -> FileTransaction:
    """A change in progress (or waiting for review) that edits the look."""
    tx = FileTransaction(project)
    tx.begin("Add the brick row")
    (tx.stage / "art/bible.md").write_text(text)
    if review:
        tx.review()
    return tx


def test_never_approved_shows_the_whole_look_to_approve(game: Path) -> None:
    assert art_approval.status(game) == {"state": "needs_approval", "reason": "never"}
    event = art_approval.review(game)
    assert event["approved"] is False and event["source"] == "project"
    assert event["diff"]["known"] is False  # nothing approved before: all of it is new
    art_approval.approve(game, "Ada", event["sha256"])
    assert art_approval.approved(game)


def test_an_edit_since_approval_shows_what_changed(game: Path) -> None:
    art_approval.approve(game, "Ada")
    (game / "art/bible.md").write_text(EDITED)
    assert art_approval.status(game) == {"state": "needs_approval", "reason": "edited"}
    event = art_approval.review(game)
    assert event["reason"] == "edited" and event["approved_by"] == "Ada"
    assert event["diff"]["known"] and event["diff"]["added"] == 1
    assert ["+", "| Brick | #B5523B |"] in event["diff"]["lines"]


def test_an_older_approval_without_its_copy_is_found_in_git(game: Path) -> None:
    # Approved before copies were kept: the record has only the hash.
    subprocess.run(["git", "init", "-q", str(game)], check=True)
    subprocess.run(["git", "-C", str(game), "add", "art/bible.md"], check=True)
    subprocess.run(
        ["git", "-C", str(game), "-c", "user.name=t", "-c", "user.email=t@t",
         "commit", "-qm", "look"],
        check=True,
    )
    (game / ".joinery").mkdir()
    (game / ".joinery/art-approval.json").write_text(
        json.dumps(
            {
                "version": 1,
                "bible_sha256": art_approval.fingerprint(game),
                "approved_by": "Ada",
            }
        )
    )
    (game / "art/bible.md").write_text(EDITED)
    diff = art_approval.review(game)["diff"]
    assert diff["known"] and diff["added"] == 1 and diff["removed"] == 0


def test_a_change_that_edits_the_look_is_what_art_shows_and_approves(
    game: Path,
) -> None:
    """Yard Day, 7 Dec: the gate judged the stage's bible while /art showed the
    approved file on disk, with no Approve button."""
    art_approval.approve(game, "Ada")
    tx = staged_edit(game, EDITED)
    assert not submission.approved_in(game, tx.stage)  # the gate holds the change
    assert art_approval.status(game) == {
        "state": "needs_approval",
        "reason": "change",
        "transaction_id": tx.id,
    }
    event = art_approval.review(game)
    assert event["approved"] is False and event["source"] == "change"
    assert event["transaction_id"] == tx.id and event["text"] == EDITED
    assert ["+", "| Brick | #B5523B |"] in event["diff"]["lines"]
    art_approval.approve(game, "Ada", event["sha256"])
    # The change's look is approved; the file on disk keeps its own approval.
    assert submission.approved_in(game, tx.stage)
    assert art_approval.approved(game)
    assert art_approval.status(game)["state"] == "approved"
    tx.review()
    tx.accept()
    assert art_approval.approved(game)  # accepted: the approved bytes are on disk


def test_a_reference_import_waiting_in_review_is_found_too(game: Path) -> None:
    art_approval.approve(game, "Ada")
    tx = staged_edit(game, EDITED, review=True)
    assert art_approval.review(game)["transaction_id"] == tx.id
    tx.reject()
    assert art_approval.status(game)["state"] == "approved"


def test_the_gate_keeps_the_agents_look_edit_for_approve_and_keep(
    game: Path,
) -> None:
    art_approval.approve(game, "Ada")
    tx = staged_edit(game, EDITED)
    kept_id = art_approval.keep_look_edit(game, tx.stage)
    tx.reject()  # the stopped change is dropped; its look edit stays
    assert kept_id and art_approval.kept_look_edit(game, kept_id) is not None
    event = art_review_event(game)
    assert event["source"] == "change" and event["keep"] is True
    answer = approve_look(game, {"kind": "art_approval", "sha256": event["sha256"]}, None)
    assert answer["kept"] == kept_id
    assert (game / "art/bible.md").read_text() == EDITED
    assert art_approval.approved(game)


def test_approving_from_a_paired_phone_names_the_device(game: Path) -> None:
    phone = Origin("dev123", "Ana's iPhone", ("watch", "chat", "decide"))
    sha = art_approval.review(game)["sha256"]
    answer = approve_look(game, {"kind": "art_approval", "sha256": sha}, phone)
    assert answer == {"kind": "art_approved", "sha256": sha, "from": "Ana's iPhone"}
    record = art_approval.record(game)
    assert record["approved_by"].endswith("(from Ana's iPhone)")
    assert record["approved_via"] == "remote:dev123"
    assert art_approval.status(game) == {
        "state": "approved",
        "by": "you",
        "from": "Ana's iPhone",
    }


def test_a_changed_look_is_never_approved_unseen(game: Path) -> None:
    sha = art_approval.review(game)["sha256"]
    (game / "art/bible.md").write_text(EDITED)
    with pytest.raises(ValueError, match="changed while being reviewed"):
        approve_look(game, {"sha256": sha}, None)
    with pytest.raises(ValueError, match="Review the art direction"):
        approve_look(game, {}, None)


def test_open_sections_are_approved_only_when_the_user_says_so(game: Path) -> None:
    (game / "art/bible.md").write_text(BIBLE + "\n## Lighting\n\nNot set yet.\n")
    sha = art_approval.review(game)["sha256"]
    with pytest.raises(ValueError, match="Finish the art direction"):
        approve_look(game, {"sha256": sha}, None)
    approve_look(game, {"sha256": sha, "allow_open": True}, None)
    assert art_approval.approved(game)
    # A template's placeholders are never approved.
    (game / "art/bible.md").write_text("# {{GAME}}\n")
    sha = art_approval.review(game)["sha256"]
    with pytest.raises(ValueError):
        approve_look(game, {"sha256": sha, "allow_open": True}, None)


@pytest.mark.parametrize(
    "line",
    [
        "joinery bible --approve me",
        "uv run joinery bible --project . --approve=Ada",
        "joinery origin record art/a.png --by Ada",
        "joinery remote pair --local",
        # argparse reads a bare `--` as nothing: `remote -- pair` pairs.
        "joinery remote -- pair --local",
        "uv run joinery -- remote -- confirm r1 --allow",
        "joinery origin -- record art/a.png --by Ada",
        "uv run joinery remote confirm r1 --allow",
        "joinery remote scopes d1 watch,chat,decide",
    ],
)
def test_an_agents_shell_line_to_approve_is_still_denied(
    game: Path, monkeypatch: pytest.MonkeyPatch, line: str
) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(game))
    verdict = hook.violation(
        {
            "hook_event_name": "PreToolUse",
            "tool_name": "Bash",
            "tool_input": {"command": line},
            "cwd": str(game),
        }
    )
    assert verdict is not None and verdict.severity is Severity.DENY


def test_reading_stays_open_to_agents(game: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(game))
    for line in ("joinery origin list --json", "joinery remote status", "echo joinery bible --approve x"):
        event = {"tool_name": "Bash", "tool_input": {"command": line}, "cwd": str(game)}
        assert hook.violation(event) is None, line


def test_the_command_itself_refuses_an_agent(
    game: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setenv("CLAUDECODE", "1")
    assert cli.main(["bible", "--project", str(game), "--approve", "Ada"]) == 1
    assert "Agents never approve" in capsys.readouterr().out
    assert not art_approval.approved(game)
