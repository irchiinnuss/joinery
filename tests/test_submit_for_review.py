"""submit_for_review: Joinery checks the turn's change and opens the review on success."""

from __future__ import annotations

import asyncio
import json
from collections.abc import Awaitable, Callable
from pathlib import Path
from typing import Any, TypeVar
from unittest.mock import AsyncMock

import pytest

from joinery.gateway import ProjectGateway
from joinery.runner import Result
from joinery.transactions import FileTransaction
from joinery.turn import MAX_SUBMITS, NEXT_HELD, TurnController, TurnState

T = TypeVar("T")

SCENE = """[gd_scene load_steps=2 format=3]

[ext_resource type="PackedScene" path="res://art/models/ashtray.glb" id="1_model"]

[node name="Ashtray" type="Node3D"]

[node name="Model" parent="." instance=ExtResource("1_model")]
"""


class Session:
    """A real gateway with a controller, the offline worker faked."""

    def __init__(self, root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        (root / "project.godot").write_text("config_version=5\n")
        (root / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
        monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
        monkeypatch.setattr("joinery.gateway.approved", lambda _project: True)
        monkeypatch.setattr("joinery.submission.approved_in", lambda *_: True)
        monkeypatch.setattr("joinery.submission.check_assets", lambda *_: [])
        self.import_output = ""

        async def offline(argv: list[str], _root: Path, *_a: Any, **_k: Any) -> Result:
            if "--import" in argv and self.import_output:
                return Result(False, self.import_output, "", 0.0)
            return Result(True, "", "", 0.0)

        monkeypatch.setattr("joinery.submission.run_offline", offline)
        self.root = root
        self.state = ""
        self.events: list[dict[str, Any]] = []
        self.gateway = ProjectGateway(root)
        self.turn = TurnController(self.gateway, self.events.append, "codex")

    def stage(self, files: dict[str, str]) -> FileTransaction:
        tx = FileTransaction(self.root)
        tx.begin("Ashtray")
        self.gateway.transaction = tx
        for path, text in files.items():
            (tx.stage / path).parent.mkdir(parents=True, exist_ok=True)
            (tx.stage / path).write_text(text)
        return tx

    def run(self, step: Callable[[], Awaitable[T]]) -> T:
        """Run ``step``; ``self.state`` is the transaction's state before closing."""

        async def go() -> T:
            try:
                return await step()
            finally:
                tx = self.gateway.transaction
                self.state = tx.state if tx is not None else ""
                await self.gateway.close()

        return asyncio.run(go())

    def kinds(self) -> list[str]:
        return [str(e.get("state", e["kind"])) for e in self.events]


@pytest.fixture
def session(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Session:
    return Session(tmp_path, monkeypatch)


def test_a_passed_submit_opens_the_review(session: Session) -> None:
    session.turn.begin("Make an ashtray")
    tx = session.stage({"scenes/ashtray.tscn": SCENE, "art/models/ashtray.glb": "glTF"})
    result = session.run(lambda: session.turn.submit("An ashtray on the desk"))
    assert result.status == "in_review" and result.final
    assert result.transaction_id == tx.id and session.state == "review"
    preview = next(e for e in session.events if e["kind"] == "file_preview")
    assert preview["summary"] == "An ashtray on the desk"
    assert preview["media_pending"] is False and preview["origin"] == "agent"
    assert session.kinds() == ["working", "submitting", "file_preview", "in_review"]
    assert session.turn.state is TurnState.IN_REVIEW and session.turn.review_open


def test_a_fixable_failure_keeps_the_stage_for_another_try(session: Session) -> None:
    session.turn.begin("Make an ashtray")
    session.stage({"scenes/ashtray.tscn": SCENE})
    result = session.run(lambda: session.turn.submit("Ashtray"))
    assert result.status == "failed" and not result.final
    assert result.attempts_left == MAX_SUBMITS - 1
    (problem,) = result.problems
    assert problem.check == "references" and problem.paths == ["scenes/ashtray.tscn"]
    assert problem.message.startswith("Not submitted: scenes/ashtray.tscn uses")
    assert session.state == "staging" and session.turn.state is TurnState.WORKING
    assert "file_preview" not in session.kinds()


def test_the_last_failure_is_final_and_holds_the_change_with_it(
    session: Session,
) -> None:
    """Finished work is never thrown away for a check no one is left to fix: it waits
    for the user, the failing check shown first among its notes, never auto-accepted."""
    session.turn.begin("Make an ashtray")
    tx = session.stage({"scenes/ashtray.tscn": SCENE})

    async def three() -> list[Any]:
        return [await session.turn.submit("Ashtray") for _ in range(MAX_SUBMITS)]

    results = session.run(three)
    assert [r.final for r in results] == [False, False, True]
    last = results[-1]
    assert last.attempts_left == 0 and last.status == "in_review"
    assert [p.check for p in last.problems] == ["references"]
    assert last.next == NEXT_HELD
    assert session.state == "review" and session.turn.state is TurnState.IN_REVIEW
    assert tx.review_notes[0]["severity"] == "block"
    assert tx.review_notes[0]["text"].startswith("Failed check (references):")
    preview = next(e for e in session.events if e.get("kind") == "file_preview")
    assert [c["check"] for c in preview["failed_checks"]] == ["references"]
    assert preview["review_notes"][0]["text"].startswith("Failed check (references)")
    assert session.events[-1]["state"] == "in_review"
    assert session.events[-1]["held_checks"] is True


@pytest.mark.parametrize("check", ["conflict", "scripts"])
def test_a_final_conflict_or_script_failure_keeps_the_work(
    session: Session, monkeypatch: pytest.MonkeyPatch, check: str
) -> None:
    """A change that failed for good only because another accepted change touched a
    file, or a script that doesn't compile, waits for the user with the failure shown:
    the agent's work is never thrown away for it."""
    from joinery.submission import Validation
    from joinery.turn import Problem

    async def failing(_live: set[str]) -> Validation:
        tx = session.gateway.transaction
        assert tx is not None
        return Validation(
            changes=tx.diff(), problems=[Problem(check, "Another change touched it.")]
        )

    monkeypatch.setattr(session.gateway, "submit_checks", failing)
    session.turn.begin("Make pigeons")
    tx = session.stage({"pigeon.gd": "extends Node\n"})

    async def three() -> list[Any]:
        return [await session.turn.submit("Pigeons") for _ in range(MAX_SUBMITS)]

    results = session.run(three)
    last = results[-1]
    assert last.final and last.status == "in_review" and last.next == NEXT_HELD
    assert session.state == "review" and session.turn.state is TurnState.IN_REVIEW
    assert tx.review_notes[0]["text"].startswith(f"Failed check ({check}):")
    # A script that doesn't compile must compile before the kept change is accepted.
    assert tx.unchecked is (check == "scripts")


def test_a_held_replay_links_to_the_checkpoint(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    from joinery.submission import Validation
    from joinery.turn import Problem

    trace = {
        "name": "vault",
        "frame": 60,
        "states": [
            {"field": "vault", "expected": "locked", "actual": "open"},
        ],
    }

    async def failing(_live: set[str]) -> Validation:
        tx = session.gateway.transaction
        assert tx is not None
        return Validation(
            changes=tx.diff(),
            problems=[Problem("replays", "Vault diverged.", replay_traces=[trace])],
        )

    monkeypatch.setattr(session.gateway, "submit_checks", failing)
    session.turn.begin("Edit the vault")
    session.stage({"vault.gd": "extends Node\n"})

    async def submit() -> None:
        for _ in range(MAX_SUBMITS):
            await session.turn.submit("Vault")

    session.run(submit)
    preview = next(event for event in session.events if event["kind"] == "file_preview")
    assert preview["replay_traces"] == [trace]
    assert preview["failed_checks"][0]["check"] == "replays"


def test_a_final_conflict_with_a_policy_file_still_drops_the_change(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    from joinery.submission import Validation
    from joinery.turn import Problem

    async def failing(_live: set[str]) -> Validation:
        tx = session.gateway.transaction
        assert tx is not None
        return Validation(
            changes=tx.diff(),
            problems=[Problem("conflict", "Another change touched it.")],
        )

    monkeypatch.setattr(session.gateway, "submit_checks", failing)
    session.turn.begin("Change the tools")
    tx = session.stage({"joinery.toml": "[tools]\n"})

    async def three() -> list[Any]:
        return [await session.turn.submit("Tools") for _ in range(MAX_SUBMITS)]

    results = session.run(three)
    assert results[-1].final and results[-1].status == "failed"
    assert tx.state == "rejected"


def test_a_policy_failure_still_drops_the_change(session: Session) -> None:
    session.turn.begin("Change the tools")
    tx = session.stage({"joinery.toml": "[tools]\n"})
    result = session.run(lambda: session.turn.submit("Tools"))
    assert result.final and result.status == "failed"
    assert tx.state == "rejected" and session.turn.state is TurnState.IDLE


@pytest.mark.parametrize(
    ("files", "check"),
    [
        ({"joinery.toml": "[tools]\n"}, "protected"),
        ({"room.tscn": SCENE.replace("art/models/ashtray.glb", "a.gd")}, None),
    ],
)
def test_protected_paths_are_final_at_once(
    session: Session, files: dict[str, str], check: str | None
) -> None:
    session.turn.begin("Change things")
    session.stage({**files, "a.gd": "extends Node\n"})
    result = session.run(lambda: session.turn.submit("Things"))
    if check is None:
        assert result.status == "in_review"
        return
    assert result.final and [p.check for p in result.problems] == [check]


def test_a_scene_changed_live_and_staged_is_a_final_conflict(
    session: Session,
) -> None:
    session.turn.begin("Rename the lamp")
    session.turn.record_live_edit("res://room.tscn", True)
    session.stage(
        {"room.tscn": SCENE.replace("art/models/ashtray.glb", "a.gd"), "a.gd": ""}
    )
    result = session.run(lambda: session.turn.submit("Lamp"))
    assert result.final and [p.check for p in result.problems] == ["live_conflict"]
    assert session.events[-1]["reason"] == "failed"


def test_import_rule_lock_and_dependency_problems_come_back(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    session.import_output = "SCRIPT ERROR: Parse Error: Unexpected token"
    monkeypatch.setattr(
        "joinery.submission.check_assets", lambda *_: ["art/models/a.glb: no lock"]
    )
    monkeypatch.setattr(
        "joinery.submission.check_deps", lambda *_: ["package.json: denied package x"]
    )
    session.turn.begin("Ashtray")
    session.stage({"player.gd": "extends Node\nfunc (", "art/models/a.glb": "glTF"})
    result = session.run(lambda: session.turn.submit("Ashtray"))
    checks = {p.check: p for p in result.problems}
    assert set(checks) == {"assets", "dependencies", "godot_import"}
    assert checks["assets"].paths == ["art/models/a.glb"]
    assert "Parse Error" in checks["godot_import"].message
    assert not result.final


def test_nothing_to_review(session: Session) -> None:
    session.turn.begin("What is in the scene?")
    result = session.run(lambda: session.turn.submit("Nothing"))
    assert result.status == "nothing_to_review" and result.attempt == 0
    assert session.turn.state is TurnState.WORKING


def test_the_art_gate_needs_the_user_and_drops_the_stage(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("joinery.submission.approved_in", lambda *_: False)
    session.turn.begin("Texture the crate")
    tx = session.stage({"art/props/crate.png": "png"})
    result = session.run(lambda: session.turn.submit("Crate"))
    assert result.status == "needs_user" and result.final
    assert tx.state == "rejected"
    assert any(e["kind"] == "art_gate" for e in session.events)
    assert session.events[-2]["reason"] == "needs_user"


def test_no_change_after_the_review_opens(session: Session) -> None:
    session.turn.begin("Make an ashtray")
    session.stage({"a.gd": "extends Node\n"})

    async def go() -> None:
        await session.turn.submit("Ashtray")
        with pytest.raises(ValueError, match="submitted for review"):
            await session.gateway.call("godot", "write_file", {})
        with pytest.raises(ValueError, match="submitted for review"):
            await session.turn.submit("Again")

    session.run(go)


def test_a_godot_write_to_an_unsaved_scene_is_refused(session: Session) -> None:
    session.turn.begin("Move the lamp")
    session.gateway.editor_context = {"unsaved_scenes": json.dumps(["res://room.tscn"])}
    session.gateway.connection = AsyncMock()  # type: ignore[method-assign]
    with pytest.raises(ValueError, match="unsaved edits; change it live"):
        session.run(
            lambda: session.gateway.call(
                "godot", "write_file", {"scenePath": "res://room.tscn"}
            )
        )


def test_a_godot_write_to_the_scene_on_screen_is_refused(session: Session) -> None:
    session.turn.begin("Make the lamp brighter")
    session.gateway.editor_context = {"scene_path": "res://room.tscn"}
    session.gateway.connection = AsyncMock()  # type: ignore[method-assign]
    with pytest.raises(ValueError, match="on screen or has unsaved edits"):
        session.run(
            lambda: session.gateway.call(
                "godot", "write_file", {"scenePath": "room.tscn"}
            )
        )


def test_deciding_ends_the_turn(session: Session) -> None:
    session.turn.begin("Make an ashtray")
    tx = session.stage({"a.gd": "extends Node\n"})

    async def go() -> dict[str, Any]:
        await session.turn.submit("Ashtray")
        return await session.turn.decide(tx.id, True)

    decision = session.run(go)
    assert decision["accepted"] and (session.root / "a.gd").is_file()
    assert session.kinds()[-2:] == ["decided", "idle"]
    assert session.events[-2]["transaction_id"] == tx.id
    assert not session.turn.review_open


def test_the_agent_submits_through_the_gateway_rpc(session: Session) -> None:
    from joinery.gateway_rpc import GatewayRPC, rpc

    session.turn.begin("Make an ashtray")
    session.stage({"a.gd": "extends Node\n"})

    async def go() -> tuple[dict[str, Any], str]:
        server = GatewayRPC(session.gateway)
        await server.start()
        try:
            with pytest.raises(RuntimeError, match="one short line"):
                await rpc(server.path, "submit", {"summary": "  "})
            data = await rpc(server.path, "submit", {"summary": "An ashtray"})
            refused = ""
            try:
                await rpc(server.path, "submit", {"summary": "Again"})
            except RuntimeError as exc:
                refused = str(exc)
            return data, refused
        finally:
            await server.close()

    data, refused = asyncio.run(go())
    assert data["status"] == "in_review" and data["attempts_left"] == 2
    assert data["changes"] == [{"path": "a.gd", "change": "created"}]
    assert "submitted for review" in refused


def test_the_proxy_offers_submit_for_review_with_a_short_summary() -> None:
    from servers.joinery_registry.proxy import make_server

    tools = asyncio.run(make_server(Path("gateway.sock")).list_tools())
    (tool,) = [t for t in tools if t.name == "submit_for_review"]
    schema = tool.input_schema
    assert schema["required"] == ["summary"]
    assert schema["properties"]["summary"]["minLength"] == 1
    assert schema["properties"]["summary"]["maxLength"] == 160


def test_a_stop_ends_the_checks_and_leaves_the_next_turn_alone(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    started = asyncio.Event()
    ended: list[str] = []

    async def offline(*_a: Any, **_k: Any) -> Result:
        started.set()
        try:
            await asyncio.sleep(60)
        except asyncio.CancelledError:
            ended.append("cancelled")
            raise
        return Result(True, "", "", 0.0)

    monkeypatch.setattr("joinery.submission.run_offline", offline)
    session.turn.begin("Make an ashtray")
    tx = session.stage({"a.gd": "extends Node\n"})

    async def go() -> Any:
        # The agent's submit runs in the RPC task, not in the turn's task.
        submit = asyncio.create_task(session.turn.submit("Ashtray"))
        await started.wait()
        await session.turn.cancel()
        assert ended == ["cancelled"], "The checks stop before the stage goes"
        assert not session.gateway.call_lock.locked()
        session.turn.begin("What is this lamp?")
        return await submit

    result = session.run(go)
    assert result.final and [p.check for p in result.problems] == ["stopped"]
    assert tx.state == "rejected" and session.turn.last_result is None
    assert session.turn.state is TurnState.WORKING and session.turn.attempts == 0


def test_a_review_that_cannot_open_drops_the_change(
    session: Session, monkeypatch: pytest.MonkeyPatch
) -> None:
    session.turn.begin("Make an ashtray")
    tx = session.stage({"a.gd": "extends Node\n"})

    def locked(_summary: str) -> dict[str, Any]:
        raise PermissionError("a.gd is locked by another program")

    monkeypatch.setattr(session.gateway, "open_review", locked)
    result = session.run(lambda: session.turn.submit("Ashtray"))
    assert result.status == "failed" and result.final
    assert [p.check for p in result.problems] == ["review"]
    assert tx.state == "rejected" and session.turn.state is TurnState.IDLE
    assert not session.turn.review_open


@pytest.mark.parametrize(
    "fault",
    [
        FileNotFoundError("docker"),
        Result(False, "", "Cannot connect to the Docker daemon at unix://", 0.0),
    ],
)
def test_checks_joinery_cannot_run_are_final_at_once(
    session: Session, monkeypatch: pytest.MonkeyPatch, fault: Any
) -> None:
    async def offline(*_a: Any, **_k: Any) -> Result:
        if isinstance(fault, BaseException):
            raise fault
        return fault  # type: ignore[no-any-return]

    monkeypatch.setattr("joinery.submission.run_offline", offline)
    session.turn.begin("Make an ashtray")
    session.stage({"a.gd": "extends Node\n"})
    result = session.run(lambda: session.turn.submit("Ashtray"))
    # Final at once, and the finished change waits for the user with why it is unchecked.
    assert result.status == "in_review" and result.final and result.attempt == 1
    (problem,) = result.problems
    assert problem.check == "checks" and not problem.fixable


def test_an_unchanged_stage_is_not_checked_again(session: Session) -> None:
    session.turn.begin("Make an ashtray")
    session.stage({"scenes/ashtray.tscn": SCENE})
    runs: list[int] = []
    checks = session.gateway.submit_checks

    async def counted(live: set[str]) -> Any:
        runs.append(1)
        return await checks(live)

    session.gateway.submit_checks = counted  # type: ignore[method-assign]

    async def go() -> Any:
        await session.turn.submit("Ashtray")
        return await session.turn.end(True, last=False)

    result = session.run(go)
    assert len(runs) == 1 and session.turn.attempts == 1
    assert result.status == "failed" and not result.final
    assert [p.check for p in result.problems] == ["references"]


def test_a_changed_stage_is_checked_again_at_the_end(session: Session) -> None:
    session.turn.begin("Make an ashtray")
    tx = session.stage({"scenes/ashtray.tscn": SCENE})

    async def go() -> Any:
        await session.turn.submit("Ashtray")
        (tx.stage / "art/models").mkdir(parents=True)
        (tx.stage / "art/models/ashtray.glb").write_text("glTF")
        return await session.turn.end(True, last=False)

    result = session.run(go)
    assert result.status == "in_review" and session.turn.attempts == 2


def test_the_review_carries_the_agents_facts_and_the_checks_that_ran(
    session: Session,
) -> None:
    session.turn.begin("Make the door wider")
    session.stage({"scenes/ashtray.tscn": SCENE, "art/models/ashtray.glb": "glTF"})
    session.run(
        lambda: session.turn.submit(
            "A wider door", "agent", ["door 20% wider", " ", "wood darker"]
        )
    )
    preview = next(e for e in session.events if e["kind"] == "file_preview")
    assert preview["facts"] == ["door 20% wider", "wood darker"]
    assert preview["checks"]["ran"][:2] == ["references", "provenance"]
    assert "Godot import" in preview["checks"]["ran"]
    assert preview["checks"]["skipped"] == ["tests"]


def test_the_proxy_offers_optional_facts_for_the_review() -> None:
    from servers.joinery_registry.proxy import make_server

    tools = asyncio.run(make_server(Path("gateway.sock")).list_tools())
    (tool,) = [t for t in tools if t.name == "submit_for_review"]
    assert "facts" in tool.input_schema["properties"]
    assert tool.input_schema["required"] == ["summary"]
