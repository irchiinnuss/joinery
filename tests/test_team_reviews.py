"""Comments on shared branches and the author's checks (ADR 0100 §4, §5).

The ``joinery-reviews`` branch holds one append-only JSON list per shared branch,
written with plumbing and never forced. Local bare remotes only.
"""

# ruff: noqa: F811  (the shared fixtures from test_team are parameters here)
from __future__ import annotations

import json
import os
from pathlib import Path

import pytest
from test_team import _isolated_git, accept, git, pair  # noqa: F401

from joinery import cli, team
from joinery.transactions import FileTransaction


def shared(ana: Path, ben: Path) -> None:
    team.switch_branch(ana, "ana/door", new=True)
    accept(ana, "Darker door", {"notes.txt": "one\ntwo\nthree\nfour\nfive by Ana\n"})
    team.share(ana, ["ben@example.com"], "Only the door.")
    team.fetch(ben)


def test_a_comment_joins_the_request(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    shared(ana, ben)
    out = team.comment(
        ben, "ana/door", "Looks right; maybe a touch lighter.", path="notes.txt"
    )
    assert (
        out["comment"]["path"] == "notes.txt"
        and out["comment"]["author"] == "Ben Okafor"
    )
    team.fetch(ana)
    (request,) = team.reviews(ana)
    assert [c["text"] for c in request["comments"]] == [
        "Looks right; maybe a touch lighter."
    ]
    # Plain JSON anyone can read, and the game tree never sees it.
    raw = git(ana, "show", f"{team.REVIEWS_REF}:reviews/ana-door.json")
    assert [item["kind"] for item in json.loads(raw)] == ["request", "comment"]
    assert "reviews" not in git(ana, "ls-tree", "-r", "--name-only", "HEAD")


def test_two_clones_racing_on_comments_keep_both(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    shared(ana, ben)
    # Ben's copy of joinery-reviews is now behind: Ana comments first.
    team.comment(ana, "ana/door", "Also the hinge.")
    team.comment(ben, "ana/door", "Hinge looks fine to me.")
    team.fetch(ana)
    texts = [c["text"] for c in team.reviews(ana)[0]["comments"]]
    assert texts == ["Also the hinge.", "Hinge looks fine to me."]


def test_a_request_survives_the_branch_gaining_commits(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, ben = pair
    shared(ana, ben)
    team.comment(ben, "ana/door", "Nice.")
    accept(ana, "Hinge too", {"main.gd": "extends Node\n# hinge\n"})
    team.push(ana)
    team.fetch(ben)
    (request,) = team.reviews(ben)
    assert request["branch"] == "ana/door" and request["comments"][0]["text"] == "Nice."
    assert team.accept_branch(ben, "ana/door")["count"] == 2


def test_the_request_carries_the_authors_checks(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    shared(ana, ben)
    (request,) = team.reviews(ben)
    names = [check["name"] for check in request["checks"]]
    assert names and names[0] == "Joinery's checks ran on 1 of 1 change"
    assert all(check["ok"] for check in request["checks"])


def test_comment_needs_words_and_a_branch(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    shared(ana, ben)
    with pytest.raises(team.TeamError, match="Write the comment"):
        team.comment(ben, "ana/door", "  ")
    with pytest.raises(team.TeamError):
        team.comment(ben, "--force", "x")


def test_comment_from_the_command_line(
    pair: tuple[Path, Path, Path], capsys: pytest.CaptureFixture[str]
) -> None:
    _remote, ana, ben = pair
    shared(ana, ben)
    code = cli.main(
        [
            "team",
            "comment",
            "ana/door",
            "--note=Ship it",
            "--project",
            str(ben),
            "--json",
        ]
    )
    assert code == 0
    assert json.loads(capsys.readouterr().out)["comment"]["text"] == "Ship it"


def test_open_both_makes_read_only_copies(pair: tuple[Path, Path, Path]) -> None:
    from test_team import png

    _remote, ana, ben = pair
    accept(ana, "Darken the door", {"art/door.png": png((10, 10, 10))})
    team.push(ana)
    accept(ben, "Lighten the door", {"art/door.png": png((250, 250, 250))})
    pulled = team.pull(ben)
    out = team.open_both(ben, pulled["review_id"])
    (entry,) = out["files"]
    assert entry["tool"] == "krita" and entry["path"] == "art/door.png"
    mine, theirs = ben / entry["mine"], ben / entry["theirs"]
    assert mine.read_bytes() == png((250, 250, 250)) and theirs.read_bytes() == png(
        (10, 10, 10)
    )
    assert not os.access(theirs, os.W_OK)
    assert entry["theirs"].startswith(".joinery/team/merge/")
    # Again: the copies are made afresh, and the project's file is untouched.
    team.open_both(ben, pulled["review_id"], "art/door.png")
    assert (ben / "art/door.png").read_bytes() == png((250, 250, 250))
    with pytest.raises(team.TeamError):
        team.open_both(ben, pulled["review_id"], "main.gd")


def test_a_chat_remembers_its_branch_and_switching_never_loses_work(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, _ben = pair
    team.set_team_setting(ana, "branch_per_chat", True)
    team.switch_branch(ana, team.chat_branch("Day-night sky"), new=True)
    out = team.record_chat_branch(ana, "chat-1", "chat/day-night-sky")
    assert out["chat_branches"] == {"chat-1": "chat/day-night-sky"}
    with pytest.raises(team.TeamError):
        team.record_chat_branch(ana, "chat-2", "chat/nope")
    # A change waiting for review keeps the project where it is.
    waiting = FileTransaction(ana)
    waiting.begin("Sky colour")
    (waiting.stage / "sky.txt").write_text("blue\n")
    waiting.review()
    with pytest.raises(team.TeamError, match="waits for your review"):
        team.switch_branch(ana, "main")
    waiting.reject()
    # Uncommitted edits travel with the switch; git never drops them.
    (ana / "notes.txt").write_text("my own edit\n")
    team.switch_branch(ana, "main")
    assert (ana / "notes.txt").read_text() == "my own edit\n"
    from joinery import team_activity

    assert team_activity.activity(ana)["chat_branches"] == {
        "chat-1": "chat/day-night-sky"
    }
