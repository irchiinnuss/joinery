"""Journeyman settles what a merge leaves open; the user reviews it (ADR 0100 §11).

A fake agent returns fixed picks: no model, no network. Each test makes its own
bare repository in a temporary folder (``test_team``'s pair).
"""

# ruff: noqa: F811  (the shared fixtures from test_team are parameters here)
from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from test_team import _isolated_git, accept, git, pair, png  # noqa: F401

from joinery import hook, team, team_settle
from joinery.transactions import FileTransaction

TEXT_A = "one by Ben\ntwo\nTHREE (Ana)\nfour\nfive by Ana\n"
TEXT_B = "one by Ben\ntwo\nthree (Ben)\nfour\nfive by Ana\n"


def both_changed(ana: Path, ben: Path) -> dict[str, Any]:
    """Ana and Ben both change notes.txt's third line and the door picture."""
    accept(ana, "Ana edits", {"notes.txt": TEXT_A, "art/door.png": png((10, 10, 10))})
    team.push(ana)
    accept(
        ben, "Ben edits", {"notes.txt": TEXT_B, "art/door.png": png((250, 250, 250))}
    )
    return team.pull(ben)


def picks_for(
    result: str = "one by Ben\ntwo\nthree (Ben and Ana)\nfour\nfive by Ana\n",
) -> list[dict[str, Any]]:
    return [
        {
            "path": "notes.txt",
            "outcome": "merged",
            "reason": "Both wordings, Ben's first.",
            "text": result,
        },
        {
            "path": "art/door.png",
            "outcome": "keep-theirs",
            "reason": "Ana's darker door matches the bible.",
        },
    ]


def test_the_merge_leaves_open_files_for_journeyman(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, ben = pair
    pulled = both_changed(ana, ben)
    settle = pulled["settle"]
    assert settle["state"] == "open" and settle["agent_files"] == 2
    assert settle["summary"] == "Settle Ana's changes with yours"
    payload = team_settle.conflicts(ben)
    by_path = {item["path"]: item for item in payload["files"]}
    text = by_path["notes.txt"]
    assert text["kind"] == "text" and "three (Ben)" in text["mine"]
    assert "THREE (Ana)" in text["theirs"] and "three\n" in text["base"]
    assert text["theirs_titles"] == ["Ana edits"] and text["mine_titles"] == [
        "Ben edits"
    ]
    door = by_path["art/door.png"]
    assert door["kind"] == "binary" and "merged" not in door["outcomes"]
    assert "replayed" in door["outcomes"] and door["mine_size"] > 0


def test_a_fake_agent_settles_into_one_pending_change(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, ben = pair
    pulled = both_changed(ana, ben)
    seen: list[dict[str, Any]] = []

    def agent(payload: dict[str, Any]) -> list[dict[str, Any]]:
        seen.append(payload)
        return picks_for()

    offered = team_settle.settle(ben, agent)
    assert offered["state"] == "offered" and seen
    tx = FileTransaction.load(ben, offered["settle_tx"])
    assert tx.state == "review" and tx.summary == "Settle Ana's changes with yours"
    info = json.loads((tx.directory / team.CONFLICT_FILE).read_text())
    assert info["kind"] == "settle" and info["conflict"] == pulled["review_id"]
    outcomes = {f["path"]: (f["outcome"], f["reason"]) for f in info["files"]}
    assert outcomes["art/door.png"] == (
        "keep-theirs",
        "Ana's darker door matches the bible.",
    )
    door = next(f for f in info["files"] if f["path"] == "art/door.png")
    assert Path(door["result_picture"]).read_bytes() == png((10, 10, 10))
    assert all(check["ok"] for check in info["checks"])
    # Nothing is committed, and Push waits until the user accepts.
    assert (ben / "notes.txt").read_text() == TEXT_B
    with pytest.raises(team.TeamError, match="in Review first"):
        team.push(ben)
    tx.accept()
    team_settle.after_decision(ben, tx, True)
    assert (
        ben / "notes.txt"
    ).read_text() == "one by Ben\ntwo\nthree (Ben and Ana)\nfour\nfive by Ana\n"
    assert (ben / "art/door.png").read_bytes() == png((10, 10, 10))
    assert FileTransaction.load(ben, pulled["review_id"]).state == "rejected"
    assert team_settle.view(ben)["state"] == "accepted"
    assert not team.status(ben)["conflicts"]
    assert team.push(ben)["state"] == "pushed"


def test_discard_leaves_the_per_file_choice(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    pulled = both_changed(ana, ben)
    offered = team_settle.settle(ben, lambda _payload: picks_for())
    tx = FileTransaction.load(ben, offered["settle_tx"])
    tx.reject()
    team_settle.after_decision(ben, tx, False)
    view = team_settle.view(ben)
    assert (
        view["state"] == "manual" and view["picks"]
    )  # The chooser opens on the picks.
    conflict = FileTransaction.load(ben, pulled["review_id"])
    assert conflict.state == "review"
    with pytest.raises(team.TeamError, match="in Review first"):
        team.push(ben)
    conflict.reject()  # Keep mine, by hand.
    team_settle.after_decision(ben, conflict, False)
    assert team_settle.view(ben)["state"] == "resolved"
    assert team.push(ben)["state"] == "pushed"


def test_a_failing_check_is_surfaced(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    pulled = both_changed(ana, ben)
    marked = (
        "one by Ben\ntwo\n<<<<<<< mine\nthree (Ben)\n=======\nTHREE\n>>>>>>> theirs\n"
    )
    view = team_settle.settle(ben, lambda _payload: picks_for(marked))
    assert view["state"] == "manual"
    assert (
        "couldn't settle this: a check failed (No conflict markers left in notes.txt"
        in view["message"]
    )
    assert view["checks"] and not view["checks"][0]["ok"]
    assert FileTransaction.load(ben, pulled["review_id"]).state == "review"
    pending = [tx for tx in team.list_transactions(ben) if tx.state == "review"]
    assert [tx.id for tx in pending] == [pulled["review_id"]]


@pytest.mark.parametrize(
    ("agent", "why"),
    [
        (None, "no agent is connected"),
        (
            lambda _p: (_ for _ in ()).throw(TimeoutError("the agent timed out")),
            "the agent timed out",
        ),
        (lambda _p: [], "it stopped without settling"),
    ],
)
def test_no_agent_or_a_failed_one_means_the_manual_choice(
    pair: tuple[Path, Path, Path], agent: Any, why: str
) -> None:
    _remote, ana, ben = pair
    pulled = both_changed(ana, ben)
    view = team_settle.settle(ben, agent)
    assert view["state"] == "manual" and why in view["message"]
    assert view["message"].startswith("Journeyman couldn't settle this")
    assert FileTransaction.load(ben, pulled["review_id"]).state == "review"


@pytest.mark.parametrize(
    ("pick", "words"),
    [
        (
            {"path": "art/door.png", "outcome": "merged", "reason": "x", "text": "x"},
            "never blended",
        ),
        (
            {"path": "art/door.png", "outcome": "replayed", "reason": "x"},
            "replay the other side's recipe",
        ),
        (
            {"path": "notes.txt", "outcome": "keep-theirs", "reason": ""},
            "say in one line why",
        ),
        (
            {"path": "main.gd", "outcome": "keep-mine", "reason": "x"},
            "isn't one of the files",
        ),
    ],
)
def test_picks_that_cant_stand_are_refused(
    pair: tuple[Path, Path, Path], pick: dict[str, Any], words: str
) -> None:
    _remote, ana, ben = pair
    both_changed(ana, ben)
    others = [p for p in picks_for() if p["path"] != pick["path"]]
    view = team_settle.settle(ben, lambda _payload: [*others, pick])
    assert view["state"] == "manual" and words in view["message"]


def test_the_bible_is_never_the_agents(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    accept(ana, "Ana's look", {"art/bible.md": "# Look\nwarm\n"})
    team.push(ana)
    accept(ben, "Ben's look", {"art/bible.md": "# Look\ncold\n"})
    pulled = team.pull(ben)
    assert pulled["settle"]["files"] == [
        {"path": "art/bible.md", "kind": "document", "agent": False}
    ]
    payload = team_settle.conflicts(ben)
    assert payload["files"] == [] and payload["not_yours"] == ["art/bible.md"]
    pick = {"path": "art/bible.md", "outcome": "keep-theirs", "reason": "warm"}
    view = team_settle.settle(ben, lambda _payload: [pick])
    assert view["state"] == "manual" and "the user's to approve" in view["message"]


def test_the_gateway_tool_stages_in_the_agents_change(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, ben = pair
    both_changed(ana, ben)
    tx = FileTransaction(ben)
    tx.begin("")
    failed = team_settle.tool_settle(ben, tx, picks_for("<<<<<<< x\n"))
    assert (
        failed["status"] == "failed"
        and not (tx.directory / team.CONFLICT_FILE).exists()
    )
    staged = team_settle.tool_settle(ben, tx, picks_for())
    assert staged["status"] == "staged" and "submit_for_review" in staged["next"]
    assert (tx.stage / "art/door.png").read_bytes() == png((10, 10, 10))
    tx.review()
    assert team_settle.view(ben)["state"] == "offered"


def test_a_kept_binary_brings_its_asset_record(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    lock = '# lock\nversion = 1\n\n[[asset]]\npath = "art/door.png"\norigin = "tool-created"\ntool = "{who}"\nrecipe = "art/door.recipe.json"\nsha256 = "{sha}"\n'
    accept(
        ana,
        "Ana door",
        {
            "art/door.png": png((10, 10, 10)),
            "joinery.lock": lock.format(who="krita", sha="a" * 64),
        },
    )
    team.push(ana)
    accept(
        ben,
        "Ben door",
        {
            "art/door.png": png((250, 250, 250)),
            "joinery.lock": lock.format(who="blender", sha="b" * 64),
        },
    )
    team.pull(ben)
    tx = FileTransaction(ben)
    tx.begin("")
    team_settle.stage_picks(
        ben,
        tx.stage,
        [{"path": "art/door.png", "outcome": "keep-theirs", "reason": "Ana's"}],
    )
    staged = (tx.stage / "joinery.lock").read_text()
    assert '"krita"' in staged and "a" * 64 in staged and "blender" not in staged
    tx.reject()


# --- The shared hook: agents never commit, merge or push (every agent's payload) -------


def _shell(agent: str, command: str, project: Path) -> dict[str, Any]:
    if agent == "opencode":
        return {"tool": "bash", "args": {"command": command}, "directory": str(project)}
    name = {"claude": "Bash", "codex": "exec_command", "gemini": "run_shell_command"}[
        agent
    ]
    return {"tool_name": name, "tool_input": {"command": command}, "cwd": str(project)}


@pytest.mark.parametrize("agent", ["claude", "codex", "gemini", "opencode"])
@pytest.mark.parametrize(
    "command",
    [
        "git commit -am 'settle'",
        "git merge origin/main",
        "git push origin HEAD",
        "git -C . reset --hard HEAD~1",
        "git rebase main",
        "git checkout -- game/yard.tscn",
        "git status && git commit -m x",
        "echo ref > .git/refs/heads/main",
        "uv run joinery team push --project .",
    ],
)
def test_the_hook_denies_history_changes_to_every_agent(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, agent: str, command: str
) -> None:
    monkeypatch.delenv("CLAUDE_PROJECT_DIR", raising=False)
    monkeypatch.delenv("CODEX_PROJECT_DIR", raising=False)
    (tmp_path / "project.godot").write_text("config_version=5\n")
    verdict = hook.violation(_shell(agent, command, tmp_path))
    assert verdict is not None and verdict.severity == "deny", command


@pytest.mark.parametrize(
    "command",
    ["git status", "git log --oneline -3", "git diff HEAD", "git show HEAD:notes.txt"],
)
def test_reading_git_stays_open(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, command: str
) -> None:
    monkeypatch.delenv("CLAUDE_PROJECT_DIR", raising=False)
    (tmp_path / "project.godot").write_text("config_version=5\n")
    assert hook.violation(_shell("claude", command, tmp_path)) is None


def test_file_tools_never_write_the_git_folder(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("CLAUDE_PROJECT_DIR", raising=False)
    (tmp_path / "project.godot").write_text("config_version=5\n")
    raw = {
        "tool_name": "Write",
        "tool_input": {"file_path": str(tmp_path / ".git/config"), "content": "x"},
        "cwd": str(tmp_path),
    }
    verdict = hook.violation(raw)
    assert verdict is not None and ".git folder" in verdict.reason
    raw["tool_input"] = {"file_path": str(tmp_path / "notes.txt"), "content": "x"}
    assert hook.violation(raw) is None


def test_outside_a_game_project_git_is_left_alone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("CLAUDE_PROJECT_DIR", raising=False)
    assert hook.violation(_shell("claude", "git commit -m x", tmp_path)) is None
