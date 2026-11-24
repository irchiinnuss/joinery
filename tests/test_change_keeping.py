"""A change's work is never thrown away unasked, and files the system writes into
folders (.DS_Store) never make two parallel changes conflict."""

from __future__ import annotations

from pathlib import Path

import pytest

from joinery.claims import PathClaims
from joinery.gateway import LEFT_NOTE, ProjectGateway
from joinery.rebase import rebase, refresh_review
from joinery.transactions import FileTransaction


def test_two_tasks_never_claim_a_file_the_system_writes() -> None:
    claims = PathClaims()
    claims.register("cigarette", "Cigarette")
    claims.register("pigeons", "Pigeons")
    assert claims.claim("cigarette", {".DS_Store", "art/._pigeon.glb", "a.gd"}) == {}
    assert claims.claim("pigeons", {".DS_Store", "art/._pigeon.glb"}) == {}
    assert claims.holder(".DS_Store", "pigeons") == ""
    assert claims.claim("pigeons", {"a.gd"}) == {"a.gd": "Cigarette"}


@pytest.fixture
def project(tmp_path: Path) -> Path:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / ".DS_Store").write_bytes(b"finder 1")
    return tmp_path


def test_following_the_project_ignores_a_rewritten_system_file(project: Path) -> None:
    tx = FileTransaction(project)
    tx.begin("Pigeons")
    # A change begun before system files were left out has one in its base.
    tx.base[".DS_Store"] = "an old hash"
    (tx.stage / "pigeon.gd").write_text("extends Node\n")
    (project / ".DS_Store").write_bytes(b"finder 2")
    assert rebase(tx, take_theirs=True).conflicts == []
    assert [c["path"] for c in tx.diff()] == ["pigeon.gd"]


def test_a_reviewed_change_listing_a_system_file_still_refreshes(project: Path) -> None:
    tx = FileTransaction(project)
    tx.begin("Pigeons")
    (tx.stage / "pigeon.gd").write_text("extends Node\n")
    tx.review()
    tx.changes.append(
        {"path": ".DS_Store", "before": "a", "after": "b", "change": "modified"}
    )
    assert refresh_review(tx) == []


def test_a_change_left_staged_by_an_ended_session_waits_for_the_user(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
    left = FileTransaction(project)
    left.begin("Pigeons")
    (left.stage / "pigeon.gd").write_text("extends Node\n")
    empty = FileTransaction(project)
    empty.begin("Nothing")
    ProjectGateway(project)
    kept = FileTransaction.load(project, left.id)
    assert kept.state == "review" and kept.held and kept.unchecked
    assert kept.review_notes[-1]["text"] == LEFT_NOTE
    assert FileTransaction.load(project, empty.id).state == "rejected"


def test_a_left_change_to_project_policy_is_still_dropped(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
    left = FileTransaction(project)
    left.begin("Tools")
    (left.stage / "joinery.toml").write_text("[tools]\n")
    ProjectGateway(project)
    assert FileTransaction.load(project, left.id).state == "rejected"


def test_the_editor_closing_its_chat_keeps_unfinished_work(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import asyncio

    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))

    async def go() -> str:
        gateway = ProjectGateway(project)
        tx = FileTransaction(project)
        tx.begin("Pigeons")
        (tx.stage / "pigeon.gd").write_text("extends Node\n")
        gateway.transaction = tx
        # The editor's shutdown asks its chat to keep what waits (bridge/stdio.py).
        gateway.keep_reviews, gateway.held_by = True, "the editor"
        await gateway.close()
        return tx.id

    kept = FileTransaction.load(project, asyncio.run(go()))
    assert kept.state == "review" and kept.held and kept.unchecked
