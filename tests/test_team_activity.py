"""Teammates and their branches from git refs alone: a local bare remote, no network."""

from __future__ import annotations

import json
import subprocess
from pathlib import Path

import pytest

from joinery import cli, team_activity, timeline

pytestmark = pytest.mark.skipif(
    timeline.git_executable() is None, reason="git is not installed"
)


@pytest.fixture(autouse=True)
def _isolated_git(
    tmp_path_factory: pytest.TempPathFactory, monkeypatch: pytest.MonkeyPatch
) -> None:
    home = tmp_path_factory.mktemp("git-home")
    config = home / "gitconfig"
    config.write_text("[init]\n\tdefaultBranch = main\n")
    monkeypatch.setenv("GIT_CONFIG_GLOBAL", str(config))
    monkeypatch.setenv("GIT_CONFIG_NOSYSTEM", "1")
    monkeypatch.setenv("HOME", str(home))


def git(project: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=project, capture_output=True, text=True, check=True
    ).stdout


def who(project: Path, name: str, email: str) -> None:
    git(project, "config", "user.name", name)
    git(project, "config", "user.email", email)


def change(project: Path, title: str, files: dict[str, str], txid: str = "") -> None:
    """One accepted change: one commit titled with it, as the Timeline writes."""
    for path, text in files.items():
        (project / path).parent.mkdir(parents=True, exist_ok=True)
        (project / path).write_text(text)
    git(project, "add", "--", *files)
    body = "Accepted in Joinery"
    if txid:
        body += f"\n\nJoinery-Change: {txid}"
    git(project, "commit", "-q", "-m", title, "-m", body)


@pytest.fixture
def team(tmp_path: Path) -> tuple[Path, Path, Path]:
    """Ana's project on a bare remote, and Mira's clone of it."""
    remote = tmp_path / "remote.git"
    subprocess.run(
        ["git", "init", "-q", "--bare", "-b", "main", str(remote)], check=True
    )
    ana = tmp_path / "ana"
    ana.mkdir()
    git(ana, "init", "-q", "-b", "main")
    who(ana, "Ana Lima", "ana@example.com")
    change(
        ana,
        "Start Yard Day",
        {"project.godot": "config_version=5\n", "game/yard.tscn": "a\n"},
    )
    git(ana, "remote", "add", "origin", str(remote))
    git(ana, "push", "-q", "-u", "origin", "main")
    mira = tmp_path / "mira"
    subprocess.run(["git", "clone", "-q", str(remote), str(mira)], check=True)
    who(mira, "Mira Sato", "mira@example.com")
    return remote, ana, mira


def test_no_remote_says_so(tmp_path: Path) -> None:
    solo = tmp_path / "solo"
    solo.mkdir()
    git(solo, "init", "-q", "-b", "main")
    who(solo, "Ana Lima", "ana@example.com")
    change(solo, "Start", {"a.txt": "a\n"})
    data = team_activity.activity(solo)
    assert data["state"] == "no-remote"
    assert data["people"] == []


def test_up_to_date_then_ahead(team: tuple[Path, Path, Path]) -> None:
    _remote, ana, _mira = team
    assert team_activity.activity(ana)["state"] == "up-to-date"
    change(ana, "Darken the fence posts", {"game/fence.tres": "dark\n"})
    data = team_activity.activity(ana)
    assert (data["state"], data["ahead"], data["behind"]) == ("ahead", 1, 0)
    assert data["unpushed_files"] == ["game/fence.tres"]


def test_teammate_branch_names_its_changes(team: tuple[Path, Path, Path]) -> None:
    _remote, ana, mira = team
    git(mira, "switch", "-q", "-c", "mira/beehive-remake")
    change(mira, "Honey drip texture", {"art/drip.txt": "drip\n"}, txid="a" * 32)
    change(mira, "Hex cells on the beehive", {"art/beehive.txt": "hex\n"})
    git(mira, "push", "-q", "-u", "origin", "mira/beehive-remake")
    git(ana, "fetch", "-q", "origin")
    data = team_activity.activity(ana)
    shared = next(b for b in data["branches"] if b["name"] == "mira/beehive-remake")
    assert shared["author"] == "Mira Sato"
    assert (shared["ahead"], shared["behind"], shared["base"]) == (2, 0, "main")
    assert [c["title"] for c in shared["changes"]] == [
        "Hex cells on the beehive",
        "Honey drip texture",
    ]
    assert all(c["joinery"] for c in shared["changes"])
    assert shared["changes"][1]["change"] == "a" * 32
    assert shared["files"] == ["art/beehive.txt", "art/drip.txt"]
    people = {p["name"]: p for p in data["people"]}
    assert people["Mira Sato"]["branches"] == ["mira/beehive-remake"]
    assert people["Ana Lima"]["me"] and not people["Mira Sato"]["me"]


def test_diverged_and_overlap_seen_before_pull(team: tuple[Path, Path, Path]) -> None:
    _remote, ana, mira = team
    change(mira, "Move the hive under the oak", {"game/yard.tscn": "oak\n"})
    git(mira, "push", "-q", "origin", "main")
    change(ana, "Raise the hive", {"game/yard.tscn": "raised\n"})
    change(ana, "Gate creak", {"audio/creak.txt": "creak\n"})
    git(ana, "fetch", "-q", "origin")
    data = team_activity.activity(ana)
    assert (data["state"], data["ahead"], data["behind"]) == ("diverged", 2, 1)
    main = next(b for b in data["branches"] if b["name"] == "main")
    assert main["overlaps"] == ["game/yard.tscn"]
    assert [c["title"] for c in main["changes"]] == ["Move the hive under the oak"]


def test_bookkeeping_branches_are_hidden(team: tuple[Path, Path, Path]) -> None:
    _remote, ana, _mira = team
    git(ana, "push", "-q", "origin", "main:refs/heads/joinery-claims")
    git(ana, "push", "-q", "origin", "main:refs/heads/joinery-reviews")
    git(ana, "fetch", "-q", "origin")
    names = [b["name"] for b in team_activity.activity(ana)["branches"]]
    assert names == ["main"]


def test_unpublished_branch(team: tuple[Path, Path, Path]) -> None:
    _remote, ana, _mira = team
    git(ana, "switch", "-q", "-c", "chat/day-night-sky")
    change(ana, "Day-night sky gradient", {"game/sky.tres": "sky\n"})
    data = team_activity.activity(ana)
    assert data["state"] == "unpublished"
    assert data["unpushed_files"] == ["game/sky.tres"]


def test_cli_prints_json(
    team: tuple[Path, Path, Path], capsys: pytest.CaptureFixture[str]
) -> None:
    _remote, ana, _mira = team
    code = cli.main(["team", "activity", "--project", str(ana), "--json"])
    assert code == 0
    data = json.loads(capsys.readouterr().out)
    assert data["state"] == "up-to-date"
    assert data["branches"][0]["name"] == "main"
