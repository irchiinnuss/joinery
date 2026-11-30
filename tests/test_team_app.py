"""The Team tab's Python side (ADR 0100): fetch and offline, the graph, branches,
review requests, Accept into main, settings, LFS locks, progress lines, and the
rule that nothing Joinery runs can force a push.

Each test makes its own bare repository in a temporary folder; nothing touches
the network or a real project.
"""

from __future__ import annotations

import ast
import json
import os
import stat
import subprocess
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest

from joinery import cli, team, team_activity, timeline
from joinery.transactions import FileTransaction

pytestmark = pytest.mark.skipif(
    timeline.git_executable() is None, reason="git is not installed"
)

ROOT = Path(__file__).resolve().parents[1]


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
    team._CLAIM_CACHE.clear()


def git(project: Path, *args: str) -> str:
    return subprocess.run(
        ["git", *args], cwd=project, capture_output=True, text=True, check=True
    ).stdout


def who(project: Path, name: str, email: str) -> None:
    git(project, "config", "user.name", name)
    git(project, "config", "user.email", email)


def accept(project: Path, summary: str, edits: dict[str, str]) -> FileTransaction:
    """An accepted change: one commit by the project's user."""
    tx = FileTransaction(project)
    tx.begin(summary)
    for path, text in edits.items():
        (tx.stage / path).parent.mkdir(parents=True, exist_ok=True)
        (tx.stage / path).write_text(text)
    tx.review()
    tx.accept()
    return tx


@pytest.fixture
def pair(tmp_path: Path) -> tuple[Path, Path, Path]:
    """Ana's project shared through a bare remote, and Ben's clone of it."""
    remote = tmp_path / "remote.git"
    subprocess.run(
        ["git", "init", "-q", "--bare", "-b", "main", str(remote)], check=True
    )
    ana = tmp_path / "ana"
    ana.mkdir()
    (ana / "project.godot").write_text(
        'config_version=5\n[application]\nconfig/name="Harbour"\n'
    )
    (ana / "main.gd").write_text("extends Node\n")
    (ana / "notes.txt").write_text("one\ntwo\nthree\n")
    git(ana, "init", "-q")
    who(ana, "Ana Lima", "ana@example.com")
    timeline.start(ana)
    team.connect(ana, str(remote))
    assert team.push(ana)["state"] == "pushed"
    ben = tmp_path / "ben"
    team.clone(str(remote), ben)
    who(ben, "Ben Okafor", "ben@example.com")
    return remote, ana, ben


# --- Fetch, offline and the graph ---------------------------------------------------------


def test_a_failed_fetch_says_offline_until_one_works(
    pair: tuple[Path, Path, Path], tmp_path: Path
) -> None:
    remote, ana, _ben = pair
    git(ana, "remote", "set-url", "origin", str(tmp_path / "gone.git"))
    data = team.fetch(ana)
    assert data["state"] == "offline"
    assert data["sync"] == "up-to-date"
    assert "Couldn't reach the shared remote" in data["fetch_error"]
    git(ana, "remote", "set-url", "origin", str(remote))
    data = team.fetch(ana)
    assert data["state"] == "up-to-date" and data["fetch_error"] == ""
    assert data["last_fetch"] > 0


def test_the_graph_says_where_each_commit_is(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    accept(ben, "Move the hive under the oak", {"game/yard.tscn": "oak\n"})
    team.push(ben)
    git(ben, "switch", "-q", "-c", "ben/gate-swing")
    accept(ben, "Fence gate swings both ways", {"game/gate.gd": "swing\n"})
    git(ben, "push", "-q", "-u", "origin", "ben/gate-swing")
    accept(ana, "Darken the fence posts", {"game/fence.tres": "dark\n"})
    team.fetch(ana)
    data = team_activity.activity(ana)
    assert (data["state"], data["ahead"], data["behind"]) == ("diverged", 1, 1)
    rows = {row["title"]: row for row in data["graph"]}
    assert rows["Move the hive under the oak"]["where"] == "incoming"
    assert rows["Darken the fence posts"]["where"] == "local"
    assert rows["Darken the fence posts"]["refs"] == ["main"]
    gate = rows["Fence gate swings both ways"]
    assert (gate["where"], gate["branch"]) == ("branch", "ben/gate-swing")
    assert gate["refs"] == ["origin/ben/gate-swing"]
    assert gate["files"] == ["game/gate.gd"]
    assert rows["Move the hive under the oak"]["parents"]
    assert data["remote"] and data["me"]["email"] == "ana@example.com"
    assert data["settings"] == {"branch_per_chat": False, "lock_binaries": "ask"}
    assert "main" in data["local_branches"]


# --- Branches -----------------------------------------------------------------------------


@pytest.mark.parametrize(
    "name", ["+main", "-f", "--force", "a..b", "x:y", "HEAD", "joinery-claims", ""]
)
def test_branch_names_are_never_options_or_forced_refspecs(name: str) -> None:
    with pytest.raises(team.TeamError):
        team.branch_name(name)


def test_chat_branch_names() -> None:
    assert team.chat_branch("Day-night sky") == "chat/day-night-sky"
    assert team.chat_branch("  ") == "chat/work"


def test_start_and_switch_a_branch_waits_for_pending_changes(
    pair: tuple[Path, Path, Path],
) -> None:
    _remote, ana, _ben = pair
    started = team.switch_branch(ana, "chat/day-night-sky", new=True)
    assert started["branch"] == "chat/day-night-sky"
    assert git(ana, "branch", "--show-current").strip() == "chat/day-night-sky"
    tx = FileTransaction(ana)
    tx.begin("Sky gradient")
    (tx.stage / "sky.txt").write_text("sky\n")
    tx.review()
    with pytest.raises(team.TeamError, match="waits for your review"):
        team.switch_branch(ana, "main")
    tx.reject()
    team.switch_branch(ana, "main")
    assert git(ana, "branch", "--show-current").strip() == "main"
    with pytest.raises(team.TeamError, match="already"):
        team.switch_branch(ana, "chat/day-night-sky", new=True)


# --- Shared for review and Accept into main -----------------------------------------------


def test_share_for_review_then_accept_into_main(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    team.switch_branch(ben, "ben/beehive-remake", new=True)
    accept(ben, "Hex cells on the beehive", {"art/beehive.txt": "hex\n"})
    accept(ben, "Honey drip texture", {"art/drip.txt": "drip\n"})
    shared = team.share(ben, ["ana@example.com"], "Kept the hive's size.")
    assert shared["state"] == "shared"
    team.fetch(ana)
    data = team_activity.activity(ana)
    (request,) = data["reviews"]
    assert request["branch"] == "ben/beehive-remake"
    assert request["reviewers"] == ["ana@example.com"]
    assert request["titles"] == ["Honey drip texture", "Hex cells on the beehive"]
    assert request["text"] == "Kept the hive's size."
    # The bookkeeping branch is hidden from the teammates' branches.
    assert team.REVIEWS_BRANCH not in [b["name"] for b in data["branches"]]

    before = git(ana, "rev-parse", "HEAD").strip()
    accepted = team.accept_branch(ana, "ben/beehive-remake")
    assert accepted["state"] == "accepted" and accepted["count"] == 2
    assert "Accepted ben/beehive-remake into main" in accepted["message"]
    # --no-ff: a merge commit by Ana, keeping Ben's commits; nothing pushed.
    parents = git(ana, "log", "-1", "--format=%P").split()
    assert len(parents) == 2 and parents[0] == before
    assert git(ana, "log", "-1", "--format=%s").strip() == (
        "Accept ben/beehive-remake into main"
    )
    assert (ana / "art/drip.txt").read_text() == "drip\n"
    assert team_activity.activity(ana)["state"] == "ahead"
    again = team.accept_branch(ana, "ben/beehive-remake")
    assert again["state"] == "current"


def test_two_shares_keep_both_requests(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, ben = pair
    team.switch_branch(ben, "ben/a", new=True)
    accept(ben, "A", {"a.txt": "a\n"})
    team.share(ben)
    team.switch_branch(ana, "ana/b", new=True)
    accept(ana, "B", {"b.txt": "b\n"})
    team.share(ana)
    team.fetch(ben)
    assert sorted(r["branch"] for r in team.reviews(ben)) == ["ana/b", "ben/a"]


def test_sharing_main_asks_for_a_branch(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, _ben = pair
    with pytest.raises(team.TeamError, match="Start a branch"):
        team.share(ana)


# --- Settings -----------------------------------------------------------------------------


def test_team_settings_keep_the_rest_of_joinery_toml(tmp_path: Path) -> None:
    project = tmp_path / "game"
    project.mkdir()
    (project / "project.godot").write_text("config_version=5\n")
    (project / "joinery.toml").write_text(
        '[timeline]\nauto_commit = true\n\n[team]\n# kept\nother = "x"\n\n[art]\nx = 1\n'
    )
    assert team.team_settings(project) == {
        "branch_per_chat": False,
        "lock_binaries": "ask",
    }
    team.set_team_setting(project, "branch_per_chat", True)
    team.set_team_setting(project, "lock_binaries", "always")
    team.set_team_setting(project, "lock_binaries", "never")
    text = (project / "joinery.toml").read_text()
    assert 'other = "x"' in text and "# kept" in text and "[art]\nx = 1" in text
    assert text.count("lock_binaries") == 1
    assert team.team_settings(project) == {
        "branch_per_chat": True,
        "lock_binaries": "never",
    }
    with pytest.raises(team.TeamError):
        team.set_team_setting(project, "lock_binaries", "sometimes")


# --- LFS locks ----------------------------------------------------------------------------

FAKE_LFS = """#!/bin/sh
echo "$@" >> "$FAKE_LFS/calls"
case "$1" in
  version) echo "git-lfs/3.6.0 (fake)" ;;
  locks)
    if [ "$2" = "--verify" ]; then cat "$FAKE_LFS/verify.json"; else echo '[]'; fi ;;
  lock) echo '{"id":"9","path":"'"$3"'"}' ;;
  unlock) echo '{"id":"9"}' ;;
  *) exit 0 ;;
esac
"""


@pytest.fixture
def fake_lfs(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[Path]:
    """A ``git-lfs`` on PATH answering locks from a file: a lock server needs the network."""
    folder = tmp_path / "fake-lfs"
    folder.mkdir()
    script = folder / "git-lfs"
    script.write_text(FAKE_LFS)
    script.chmod(script.stat().st_mode | stat.S_IEXEC)
    (folder / "verify.json").write_text(
        json.dumps(
            {
                "ours": [
                    {"id": "1", "path": "art/door.blend", "owner": {"name": "ana"}}
                ],
                "theirs": [
                    {
                        "id": "2",
                        "path": "art/beehive.blend",
                        "owner": {"name": "mira"},
                        "locked_at": "2026-11-30T10:42:00Z",
                    }
                ],
            }
        )
    )
    monkeypatch.setenv("FAKE_LFS", str(folder))
    monkeypatch.setenv("PATH", f"{folder}{os.pathsep}{os.environ['PATH']}")
    yield folder


def test_locks_are_cached_on_fetch_and_never_broken(
    pair: tuple[Path, Path, Path], fake_lfs: Path
) -> None:
    _remote, ana, _ben = pair
    data = team.fetch(ana)
    assert data["locking"] is True
    locks = {lock["path"]: lock for lock in data["locks"]}
    assert locks["art/beehive.blend"]["owner"] == "mira"
    assert not locks["art/beehive.blend"]["mine"] and locks["art/door.blend"]["mine"]
    assert team.lock(ana, "res://art/yard.kra")["locked"] == "art/yard.kra"
    assert team.unlock(ana, "art/yard.kra")["unlocked"] == "art/yard.kra"
    calls = (fake_lfs / "calls").read_text().splitlines()
    assert "lock --json art/yard.kra" in calls
    assert "unlock --json art/yard.kra" in calls
    assert not any("--force" in call for call in calls)


def test_no_lock_server_is_not_an_error(pair: tuple[Path, Path, Path]) -> None:
    _remote, ana, _ben = pair
    data = team.refresh_locks(ana)
    assert data["locks"] == []
    assert team.cached_locks(ana)["locks"] == []


# --- Progress lines -----------------------------------------------------------------------


def test_progress_lines_come_before_the_result(
    pair: tuple[Path, Path, Path], capsys: pytest.CaptureFixture[str]
) -> None:
    _remote, ana, _ben = pair
    accept(ana, "Darken the fence posts", {"game/fence.tres": "dark\n"})
    code = cli.main(["team", "push", "--project", str(ana), "--json", "--progress"])
    assert code == 0
    lines = [json.loads(line) for line in capsys.readouterr().out.splitlines()]
    steps = [line["progress"]["step"] for line in lines if "progress" in line]
    assert steps == ["fetch", "push"]
    assert lines[-1]["state"] == "pushed" and "progress" not in lines[-1]
    # Without --progress only the result prints.
    code = cli.main(["team", "push", "--project", str(ana), "--json"])
    lines = capsys.readouterr().out.splitlines()
    assert code == 0 and len(lines) == 1


# --- Never a force push -------------------------------------------------------------------

FORCE_FLAGS = ("--force", "--force-with-lease", "--force-if-includes", "--mirror")


def forced(argv: list[str]) -> str:
    """Why ``argv`` could rewrite a remote branch, or "" when it can't."""
    for arg in argv:
        if arg.startswith(FORCE_FLAGS):
            return arg
        if arg.startswith("+"):
            return f"forced refspec {arg}"
    if "push" in argv:
        rest = argv[argv.index("push") + 1 :]
        for arg in rest:
            if arg == "-f" or (
                arg.startswith("-") and not arg.startswith("--") and "f" in arg
            ):
                return arg
            if ":" in arg and arg.split(":", 1)[0].startswith("+"):
                return f"forced refspec {arg}"
    return ""


def test_the_check_itself_catches_every_form() -> None:
    for argv in (
        ["git", "push", "--force"],
        ["git", "push", "-f", "origin"],
        ["git", "push", "-qf", "origin"],
        ["git", "push", "--force-with-lease", "origin", "main"],
        ["git", "push", "origin", "+main"],
        ["git", "push", "origin", "+HEAD:refs/heads/main"],
        ["git", "fetch", "origin", "+refs/heads/x:refs/remotes/origin/x"],
        ["git", "lfs", "unlock", "--force", "a.blend"],
    ):
        assert forced(argv), argv
    assert not forced(["git", "push", "-q", "-u", "origin", "HEAD:refs/heads/main"])


def test_no_git_command_joinery_runs_can_force(
    pair: tuple[Path, Path, Path], fake_lfs: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every git call of a whole team session, recorded: none of them forces."""
    _remote, ana, ben = pair
    seen: list[list[str]] = []
    real = subprocess.run

    def recording(argv: Any, *args: Any, **kwargs: Any) -> Any:
        if isinstance(argv, (list, tuple)):
            seen.append([str(a) for a in argv])
        return real(argv, *args, **kwargs)

    monkeypatch.setattr(subprocess, "run", recording)
    # Diverge: both push to main, so Ana must pull (merge) before her push.
    accept(ben, "Ben's gate", {"gate.txt": "ben\n"})
    team.push(ben)
    accept(ana, "Ana's fence", {"fence.txt": "ana\n"})
    with pytest.raises(team.TeamError, match="Pull"):
        team.push(ana)
    team.pull(ana)
    team.push(ana)
    team.claim(ana, ["main.gd"], note="tidying")
    team.release(ana)
    team.claims_list(ana)
    team.switch_branch(ben, "ben/remake", new=True)
    accept(ben, "Remake", {"remake.txt": "x\n"})
    team.share(ben)
    team.fetch(ana)
    team.accept_branch(ana, "ben/remake")
    team.push(ana)
    team.lock(ana, "art/beehive.blend")
    team.unlock(ana, "art/beehive.blend")
    team.status(ana, fetch=True)
    team_activity.activity(ana)
    gits = [argv for argv in seen if Path(argv[0]).name in {"git", "git.exe"}]
    assert any("push" in argv for argv in gits)
    bad = [(argv, forced(argv)) for argv in gits if forced(argv)]
    assert bad == []


def _strings(path: Path) -> Iterator[str]:
    """Every string literal (and the literal start of every f-string) in a module."""
    tree = ast.parse(path.read_text(encoding="utf-8"))
    for node in ast.walk(tree):
        if isinstance(node, ast.Constant) and isinstance(node.value, str):
            yield node.value
        elif isinstance(node, ast.JoinedStr) and node.values:
            first = node.values[0]
            if isinstance(first, ast.Constant) and isinstance(first.value, str):
                yield first.value


def test_the_team_code_has_no_force_words() -> None:
    """No literal in the team modules is a force flag or starts a forced refspec."""
    for module in ("team.py", "team_activity.py"):
        for text in _strings(ROOT / "joinery" / module):
            assert not text.strip().startswith(FORCE_FLAGS), (module, text)
            # A lone "+" is the branch-name check refusing one.
            assert not (text.startswith("+") and len(text) > 1), (module, text)
            assert text not in {"-f", "-qf", "-fq"}, (module, text)


@pytest.mark.parametrize("flag", ["--force", "-f", "--force-with-lease", "+main"])
def test_the_cli_takes_no_force_argument(
    flag: str, capsys: pytest.CaptureFixture[str]
) -> None:
    """``joinery team push`` has no way to ask for a force push."""
    with pytest.raises(SystemExit) as exit_info:
        cli.main(["team", "push", "origin", flag, "--json"])
    assert exit_info.value.code == 2
    capsys.readouterr()


def test_the_gateway_refuses_a_teammates_lock_and_asks_before_a_binary(
    pair: tuple[Path, Path, Path], fake_lfs: Path
) -> None:
    from types import SimpleNamespace

    from joinery.gateway import ProjectGateway

    _remote, ana, _ben = pair
    team.fetch(ana)
    asked: list[dict[str, Any]] = []
    lane = SimpleNamespace(
        project=ana, _team_warned=set(), _team_notes=[], progress=lambda _t: None,
        _lock_offered=set(), team_event=asked.append,
    )
    with pytest.raises(ValueError, match="art/beehive.blend is locked by Mira"):
        ProjectGateway._team_check(lane, {"art/beehive.blend"})  # type: ignore[arg-type]
    ProjectGateway._team_check(lane, {"art/hive.kra", "main.gd", "art/door.blend"})  # type: ignore[arg-type]
    # Asked once, for the binary the user holds no lock on.
    assert asked == [{"kind": "lock_ask", "path": "art/hive.kra"}]
    ProjectGateway._team_check(lane, {"art/hive.kra"})  # type: ignore[arg-type]
    assert len(asked) == 1
    team.set_team_setting(ana, "lock_binaries", "always")
    lane._lock_offered = set()
    ProjectGateway._team_check(lane, {"art/hive.kra"})  # type: ignore[arg-type]
    assert "lock --json art/hive.kra" in (fake_lfs / "calls").read_text().splitlines()
    team.set_team_setting(ana, "lock_binaries", "never")
    lane._lock_offered = set()
    asked.clear()
    ProjectGateway._team_check(lane, {"art/other.kra"})  # type: ignore[arg-type]
    assert asked == []


def test_push_and_discard_release_my_locks(pair: tuple[Path, Path, Path], fake_lfs: Path) -> None:
    from joinery import team_settle

    _remote, ana, _ben = pair
    team.fetch(ana)
    accept(ana, "Darken the fence posts", {"game/fence.tres": "dark\n"})
    pushed = team.push(ana)
    assert pushed["unlocked"] == ["art/door.blend"]
    calls = (fake_lfs / "calls").read_text().splitlines()
    assert "unlock --json art/door.blend" in calls
    assert not any("unlock --json art/beehive.blend" in c for c in calls)  # Mira's stays.
    tx = FileTransaction(ana)
    tx.begin("Hive")
    (tx.stage / "art").mkdir(exist_ok=True)
    (tx.stage / "art/door.blend").write_bytes(b"BLENDER-v300")
    tx.review()
    tx.reject()
    team_settle.after_decision(ana, tx, False)
    assert (fake_lfs / "calls").read_text().splitlines().count("unlock --json art/door.blend") == 2
