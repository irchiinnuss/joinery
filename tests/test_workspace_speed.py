"""The Assets listing stays quick on a big project without changing what it says."""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

import pytest

from joinery import desktop, workspace
from joinery.transactions import (
    FileTransaction,
    _safe,
    list_transactions,
    peek_state,
    transactions_in,
)


@pytest.fixture(autouse=True)
def private_readiness_cache(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("JOINERY_READINESS_CACHE", str(tmp_path / "readiness-cache"))


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    root = tmp_path / "game"
    (root / "art").mkdir(parents=True)
    (root / "recipes").mkdir()
    (root / "project.godot").write_text("config_version=5\n")
    (root / "joinery.toml").write_text('[tools]\nenabled = ["blender"]\n')
    (root / "art/crate.blend").write_bytes(b"crate")
    (root / "recipes/crate.toml").write_text(
        'tool = "blender"\nscript = "recipes/crate.py"\noutputs = ["art/crate.blend"]\n'
    )
    (root / "recipes/crate.py").write_text("# log")
    digest = hashlib.sha256(b"crate").hexdigest()
    (root / "joinery.lock").write_text(
        'version = 1\n\n[[asset]]\npath = "art/crate.blend"\n'
        f'sha256 = "{digest}"\norigin = "tool-created"\ntool = "blender"\n'
        'recipe = "recipes/crate.toml"\n'
    )
    monkeypatch.setattr(desktop.shutil, "which", lambda name: f"/apps/{name}")
    return root


def _integrity(project: Path) -> str:
    assets = {a["path"]: a for a in workspace.index(project)["assets"]}
    return str(assets["art/crate.blend"]["integrity"])


def test_an_unchanged_asset_is_not_hashed_again(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    assert _integrity(project) == "in sync"
    assert (project / workspace.HashCache.PATH).is_file()

    def no_hashing(*_args: object) -> bool:
        raise AssertionError("an unchanged file keeps its last answer")

    monkeypatch.setattr(workspace, "entry_matches", no_hashing)
    assert _integrity(project) == "in sync"
    monkeypatch.undo()
    monkeypatch.setattr(desktop.shutil, "which", lambda name: f"/apps/{name}")
    (project / "art/crate.blend").write_bytes(b"crate, painted")
    assert _integrity(project) == "changed", "A changed file is hashed again"


def test_confined_refuses_what_project_file_refuses(project: Path, tmp_path: Path) -> None:
    confined = workspace.Confined(project)
    assert confined("art/crate.blend") == project.resolve() / "art/crate.blend"
    outside = tmp_path / "secret.txt"
    outside.write_text("no")
    (project / "art/link.txt").symlink_to(outside)
    (project / "linked").symlink_to(tmp_path)
    for path in ("/etc/passwd", "../secret.txt", "art/../../secret.txt", "art/link.txt"):
        with pytest.raises(ValueError):
            confined(path)
        with pytest.raises(ValueError):
            desktop.project_file(project, path)
    with pytest.raises(ValueError):
        confined("linked/secret.txt")


def test_journal_states_are_read_from_their_first_bytes(project: Path) -> None:
    waiting = FileTransaction(project)
    waiting.begin("Model a crate")
    (waiting.stage / "art/crate_lid.blend").write_bytes(b"lid")
    waiting.review()
    done = FileTransaction(project)
    done.begin("Model a barrel")
    (done.stage / "art/barrel.blend").write_bytes(b"barrel")
    done.review()
    done.reject()
    assert peek_state(waiting.journal) == "review"
    assert peek_state(done.journal) == "rejected"
    assert [tx.id for tx in transactions_in(project, "review")] == [waiting.id]
    assert {tx.id for tx in list_transactions(project)} == {waiting.id, done.id}


@pytest.mark.parametrize("path", ["", ".", "./.", "/abs", "a/../b", "..", "C:/x", "a\\b"])
def test_unsafe_journal_paths_are_still_refused(path: str) -> None:
    # A backslash name is relative everywhere (a nested path on Windows, one odd file
    # name on POSIX); a drive path is rooted only on Windows.
    if path == "a\\b" or (path == "C:/x" and sys.platform != "win32"):
        _safe(path)
        return
    with pytest.raises(ValueError):
        _safe(path)


def test_the_workspace_command_keeps_its_listing_for_the_next_start(
    project: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    from joinery.cli import main

    monkeypatch.setattr(sys, "argv", ["joinery", "workspace", "--project", str(project)])
    assert main() == 0
    printed = capsys.readouterr().out.strip()
    assert (project / workspace.LISTING).read_text() == printed
    assert json.loads(printed)["assets"][0]["path"] == "art/crate.blend"
