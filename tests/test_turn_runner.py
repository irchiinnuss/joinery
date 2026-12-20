"""The chat host runs each request through the turn controller, for every provider."""

from __future__ import annotations

import asyncio
import contextlib
import json
from collections.abc import AsyncIterator, Callable
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest

from bridge import stdio
from bridge.instructions import SUMMARY_REQUEST, time_budget_note
from bridge.protocol import Done, EditorAction, Message, MessageDelta, Prompt, Usage
from bridge.turn_runner import failure_notice, run_turn, settle_compaction
from joinery import chats
from joinery.gateway import ProjectGateway
from joinery.runner import Result
from joinery.submission import Validation
from joinery.timing import TurnTiming
from joinery.transactions import FileTransaction
from joinery.turn import NEXT_PRECHECK_CONFLICT, Problem, SubmitResult

SCENE = """[gd_scene load_steps=2 format=3]

[ext_resource type="PackedScene" path="res://art/models/ashtray.glb" id="1_model"]

[node name="Ashtray" type="Node3D"]
"""

Script = Callable[[Any], AsyncIterator[Any]]


class Host:
    """The chat host with a scripted provider and a real gateway."""

    def __init__(self, root: Path, monkeypatch: pytest.MonkeyPatch) -> None:
        (root / "project.godot").write_text("config_version=5\n")
        (root / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
        monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
        monkeypatch.setattr("joinery.submission.approved_in", lambda *_: True)
        monkeypatch.setattr("joinery.submission.check_assets", lambda *_: [])

        async def offline(_argv: list[str], _root: Path, *_a: Any, **_k: Any) -> Result:
            return Result(True, "", "", 0.0)

        monkeypatch.setattr("joinery.submission.run_offline", offline)
        self.root = root
        self.events: list[dict[str, Any]] = []
        self.gateway: ProjectGateway | None = None
        self.policy_stop: Any = None
        #: The chat's own gateway endpoint.
        self.rpc: Any = None
        self.prompts: list[Prompt] = []
        self.editor_results: list[dict[str, Any]] = []
        #: Each provider session opened, by agent id.
        self.agents: list[str] = []
        self.scripts: list[Script] = []
        self.user_prompts = 1
        #: The prompt lines the sidebar sends, by default "Make an ashtray".
        self.lines: list[dict[str, Any]] = []
        #: What the provider was asked to do, in order.
        self.log: list[str] = []
        #: Lines the sidebar sends once ``when`` holds for the events so far.
        self.replies: list[
            tuple[Callable[[list[dict[str, Any]]], bool], dict[str, Any]]
        ] = []
        host = self

        class FakeBridge:
            handle = ""

            def __init__(self, agent: str) -> None:
                self.model_choices: list[Any] = []
                self.host = host
                self.agent = agent
                host.agents.append(agent)

            async def resume(self, _handle: str) -> bool:
                return False

            async def new_session(self) -> None:
                host.log.append("new_session")

            def bind_gateway(self, _path: Path) -> None:
                pass

            async def connect(self, _project: Path, _profile: str) -> None:
                pass

            async def send(self, prompt: Any) -> AsyncIterator[Any]:
                host.prompts.append(prompt)
                host.log.append("send")
                async for event in host.scripts.pop(0)(self):
                    yield event
                host.log.append("sent")

            def editor_result(self, _id: str, result: dict[str, Any]) -> None:
                host.editor_results.append(result)

            async def cancel(self) -> None:
                pass

            async def close(self) -> None:
                pass

        def gateway(project: Path) -> ProjectGateway:
            self.gateway = ProjectGateway(project)
            return self.gateway

        class FakeRPC:
            def __init__(self, gateway: Any, stop: Any) -> None:
                host.policy_stop, host.rpc = stop, self
                self.path = Path("gateway.sock")
                self.stop_reason = ""
                self.gateway = gateway

            async def start(self) -> None:
                pass

            def start_turn(self) -> dict[str, Any]:
                return {}

            async def close(self) -> None:
                await self.gateway.close()

        monkeypatch.setattr(stdio, "emit", self.events.append)
        monkeypatch.setattr(stdio, "Bridge", FakeBridge)
        monkeypatch.setattr(stdio, "ProjectGateway", gateway)
        monkeypatch.setattr(stdio, "GatewayRPC", FakeRPC)
        monkeypatch.setattr(stdio, "Specialists", lambda *_a: AsyncMock())
        monkeypatch.setattr(
            stdio, "game_suggestions", lambda _p: {"kind": "suggestions"}
        )
        monkeypatch.setattr(stdio, "input_reader", self._reader)

    async def _reader(self, _stream: Any) -> tuple[asyncio.StreamReader, Any]:
        stream = asyncio.StreamReader()
        prompts = self.user_prompts

        def send(line: dict[str, Any]) -> None:
            stream.feed_data(json.dumps(line).encode() + b"\n")

        async def drive() -> None:
            for index in range(prompts):
                done = sum(e.get("kind") == "done" for e in self.events)
                send(
                    self.lines[index]
                    if index < len(self.lines)
                    else {"kind": "prompt", "text": "Make an ashtray"}
                )
                while sum(e.get("kind") == "done" for e in self.events) == done:
                    for when, line in list(self.replies):
                        if when(self.events):
                            self.replies.remove((when, line))
                            send(line)
                    await asyncio.sleep(0.01)
            for when, line in list(self.replies):
                if when(self.events):
                    send(line)
            await asyncio.sleep(0.05)
            stream.feed_eof()

        asyncio.get_running_loop().create_task(drive())
        return stream, type("T", (), {"close": lambda self: None})()

    def run(self, *scripts: Script, prompts: int = 1) -> None:
        self.scripts = list(scripts)
        self.user_prompts = prompts
        assert asyncio.run(stdio.serve(self.root, "codex")) == 0

    def stage(self, files: dict[str, str]) -> FileTransaction:
        gateway = self.gateway
        assert gateway is not None
        tx = FileTransaction(self.root)
        tx.begin("Ashtray")
        gateway.transaction = tx
        for path, text in files.items():
            (tx.stage / path).parent.mkdir(parents=True, exist_ok=True)
            (tx.stage / path).write_text(text)
        return tx

    def kinds(self) -> list[str]:
        return [
            str(e["state"]) if e.get("kind") == "turn_state" else str(e.get("kind"))
            for e in self.events
        ]


@pytest.fixture
def host(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Host:
    return Host(tmp_path, monkeypatch)


def order(kinds: list[str], *names: str) -> list[int]:
    return [kinds.index(name) for name in names]


def test_the_agent_submits_and_the_review_opens_before_done(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"a.gd": "extends Node\n"})
        assert host.gateway is not None and host.gateway.turn is not None
        result = await host.gateway.turn.submit("An ashtray", "agent")
        assert result.status == "in_review"
        yield Message(text="The ashtray is open for review.")
        yield Done(ok=True)

    host.run(agent)
    kinds = host.kinds()
    positions = order(
        kinds, "working", "submitting", "file_preview", "in_review", "message", "done"
    )
    assert positions == sorted(positions)
    preview = host.events[kinds.index("file_preview")]
    assert preview["summary"] == "An ashtray" and preview["origin"] == "agent"
    assert "review_preparing" not in kinds and "notice" not in kinds


def test_joinery_submits_a_change_the_agent_left(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"a.gd": "extends Node\n"})
        yield Message(text="Made the ashtray.")
        yield Done(ok=True)

    host.run(agent)
    kinds = host.kinds()
    positions = order(kinds, "message", "submitting", "file_preview", "done")
    assert positions == sorted(positions)
    preview = host.events[kinds.index("file_preview")]
    # Named by what changed, never by the user's words.
    assert preview["origin"] == "joinery" and preview["summary"] == "Add a.gd"


def test_the_chat_says_a_change_the_agent_left_waits_for_review(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"a.gd": "extends Node\n"})
        yield Message(text="Nothing was saved, so there is nothing to review.")
        yield Done(ok=True)

    host.run(agent)
    kinds = host.kinds()
    # Joinery's own line comes after the agent's words and before the turn ends.
    positions = order(kinds, "message", "file_preview", "notice", "done")
    assert positions == sorted(positions)
    notice = host.events[kinds.index("notice")]
    assert notice["about"] == "left_change" and notice["level"] == "info"
    assert notice["text"].startswith("A change is waiting for your review · ")
    assert notice["text"].endswith("It holds a.gd (created).")


def test_a_change_the_agent_left_keeps_its_own_name(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        tx = host.stage({"scenes/ashtray.tscn": SCENE})
        assert host.gateway is not None and host.gateway.turn is not None
        # A submit that fails its checks still names the change.
        result = await host.gateway.turn.submit("A brass ashtray", "agent")
        assert result.status == "failed"
        (tx.stage / "art/models").mkdir(parents=True)
        (tx.stage / "art/models/ashtray.glb").write_text("glTF")
        yield Done(ok=True)

    host.run(agent)
    preview = host.events[host.kinds().index("file_preview")]
    assert preview["origin"] == "joinery" and preview["summary"] == "A brass ashtray"


def test_a_failed_auto_submit_asks_once_then_holds_it_with_the_failure(
    host: Host,
) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        tx = host.stage({"scenes/ashtray.tscn": SCENE})
        host.tx = tx  # type: ignore[attr-defined]
        yield Message(text="The ashtray will open for review.")
        yield Done(ok=True)

    async def still_broken(bridge: Any) -> AsyncIterator[Any]:
        yield Message(text="I couldn't make the model.")
        yield Done(ok=True)

    host.run(agent, still_broken)
    assert len(host.prompts) == 2, "Exactly one continuation"
    follow = host.prompts[1].text
    assert "did not pass" in follow and "submit_for_review" in follow
    assert "references: Not submitted: scenes/ashtray.tscn uses" in follow
    kinds = host.kinds()
    # The finished work isn't thrown away: it waits for the user, the failure shown.
    assert "file_preview" in kinds and kinds.count("notice") == 1
    preview = host.events[kinds.index("file_preview")]
    assert [c["check"] for c in preview["failed_checks"]] == ["references"]
    notice = host.events[kinds.index("notice")]
    assert notice["level"] == "warn" and notice["about"] == "left_change"
    assert notice["text"].startswith("A change is waiting for your review · ")
    assert "It holds scenes/ashtray.tscn (created)." in notice["text"]
    assert "ashtray.tscn uses a file the change doesn't include" in notice["text"]
    assert "Not submitted" not in notice["text"], "The agent's wording stays with it"
    assert notice["text"].endswith("Look at the failed checks before you accept it.")
    assert host.prompts[1].primer == ""
    assert kinds.index("notice") < kinds.index("done") and kinds.count("done") == 1
    assert "in_review" in kinds and kinds.index("file_preview") < kinds.index("done")


def test_a_render_without_provenance_is_blocked_and_the_rest_waits(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    (host.root / "joinery.lock").write_text("version = 1\n")

    def provenance(stage: Path, _catalog: Any) -> list[str]:
        gem = stage / "art/gem.png"
        return ["art/gem.png: no joinery.lock entry"] if gem.exists() else []

    monkeypatch.setattr("joinery.submission.check_assets", provenance)

    async def agent(bridge: Any) -> AsyncIterator[Any]:
        # A worker stalled mid-render: the PNG is there, its recipe never written.
        host.stage({"a.gd": "extends Node\n", "art/gem.png": "half a png"})
        yield Message(text="Made the gem and its script.")
        yield Done(ok=True)

    async def still_stalled(bridge: Any) -> AsyncIterator[Any]:
        yield Message(text="The render didn't finish.")
        yield Done(ok=True)

    host.run(agent, still_stalled)
    # The agent is told to redo exactly that render.
    follow = host.prompts[1].text
    assert "Redo exactly these renders" in follow and "art/gem.png" in follow
    kinds = host.kinds()
    assert "file_preview" in kinds and "in_review" in kinds
    preview = host.events[kinds.index("file_preview")]
    # The rest waits for review; the refused file can't be accepted with it.
    assert [c["path"] for c in preview["changes"]] == ["a.gd"]
    blocked = next(c for c in preview["failed_checks"] if c["check"] == "assets")
    assert blocked["paths"] == ["art/gem.png"]
    assert blocked["message"].startswith(
        "Blocked, not part of this change: art/gem.png"
    )
    assert "Redo exactly this render" in blocked["message"]
    assert host.gateway is not None
    notice = next(e for e in host.events if e.get("about") == "left_change")
    assert "an asset has no valid provenance record" in notice["text"]
    assert "Nothing was changed" not in " ".join(
        str(e.get("text", "")) for e in host.events if e.get("kind") == "notice"
    )


def test_the_continuation_can_fix_the_change(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"scenes/ashtray.tscn": SCENE})
        yield Done(ok=True)

    async def fixed(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        tx = host.gateway.transaction
        assert tx is not None and tx.state == "staging"
        (tx.stage / "art/models").mkdir(parents=True)
        (tx.stage / "art/models/ashtray.glb").write_text("glTF")
        result = await host.gateway.turn.submit("An ashtray with its model", "agent")
        assert result.status == "in_review" and result.attempt == 2
        yield Message(text="Fixed; it's on screen.")
        yield Done(ok=True)

    host.run(agent, fixed)
    kinds = host.kinds()
    assert "notice" not in kinds and kinds.count("file_preview") == 1
    assert host.events[kinds.index("file_preview")]["summary"] == (
        "An ashtray with its model"
    )


def test_a_routine_fix_runs_light_and_escalates_to_the_main_model(
    host: Host,
) -> None:
    (host.root / "joinery.toml").write_text(
        '[tools]\nenabled=["godot"]\n[agents]\nlight_model = "haiku"\n'
    )

    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"scenes/ashtray.tscn": SCENE})
        yield Done(ok=True)

    async def light_try(bridge: Any) -> AsyncIterator[Any]:
        yield Message(text="Looked; nothing to change.")
        yield Done(ok=True)

    async def fixed(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        tx = host.gateway.transaction
        assert tx is not None
        (tx.stage / "art/models").mkdir(parents=True)
        (tx.stage / "art/models/ashtray.glb").write_text("glTF")
        result = await host.gateway.turn.submit("An ashtray with its model", "agent")
        assert result.status == "in_review"
        yield Done(ok=True)

    host.run(agent, light_try, fixed)
    models = [p.selection.model for p in host.prompts]
    assert models == ["", "haiku", ""]
    assert host.kinds().count("file_preview") == 1


def test_a_fix_in_a_big_session_starts_fresh_with_the_staged_change(
    host: Host,
) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"scenes/ashtray.tscn": SCENE})
        assert host.gateway is not None and host.gateway.turn is not None
        host.gateway.turn.meter.update(150_000, 200_000)
        yield Done(ok=True)

    async def fixed(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        tx = host.gateway.transaction
        assert tx is not None
        (tx.stage / "art/models").mkdir(parents=True)
        (tx.stage / "art/models/ashtray.glb").write_text("glTF")
        await host.gateway.turn.submit("An ashtray with its model", "agent")
        yield Done(ok=True)

    host.run(agent, fixed)
    assert host.log.count("new_session") == 1
    sent = host.prompts[1].text
    assert "The request was: Make an ashtray" in sent
    assert "- scenes/ashtray.tscn (new)" in sent
    assert "Joinery checked the change you left" in sent
    assert host.kinds().count("file_preview") == 1


def test_a_big_request_is_planned_then_built_in_a_fresh_session(
    host: Host,
) -> None:
    (host.root / "joinery.toml").write_text(
        '[tools]\nenabled=["godot"]\n[agents]\ntodo_go = "never"\n'
    )
    steps = ["Gatehouse room 16 x 14 m", "Ore yard 36 x 30 m", "Exit switch office"]

    async def plan(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        answer = host.gateway.turn.propose_todo({"steps": steps, "done_when": []})
        assert answer["status"] == "build_next"
        with pytest.raises(ValueError, match="End your turn now"):
            host.gateway.turn.admit_mutation()
        yield Done(ok=True)

    def build(number: int, *, big: bool = False) -> Script:
        async def step(bridge: Any) -> AsyncIterator[Any]:
            assert host.gateway is not None and host.gateway.turn is not None
            turn = host.gateway.turn
            if number == 1:
                host.stage({"a.gd": "extends Node\n"})
            turn.todo_step(
                {"step": number, "state": "done", "note": f"made room {number}"}
            )
            if big:
                turn.meter.update(150_000, 200_000)
            yield Done(ok=True)

        return step

    host.run(plan, build(1), build(2, big=True), build(3))
    # The plan's session, then one for the build; step 3 starts fresh again because
    # step 2 left the session past [agents] fresh_at.
    assert host.log.count("new_session") == 2
    first, second, third = (p.text for p in host.prompts[1:4])
    assert "You planned this request in an earlier session" in first
    assert "Now step 1 of 3: Gatehouse room 16 x 14 m" in first
    assert "Don't submit yet" in first
    assert "Now step 2 of 3: Ore yard 36 x 30 m" in second
    assert "1. Gatehouse room 16 x 14 m (done): made room 1" in second
    assert "Joinery's record of this project" not in second  # the session goes on
    assert "Now step 3 of 3: Exit switch office" in third
    assert "2. Ore yard 36 x 30 m (done): made room 2" in third
    assert "- a.gd (new)" in third  # fresh: the staged change, the digest
    assert "submit the whole change" in third
    assert host.kinds().count("file_preview") == 1


def test_a_conflict_in_a_step_sends_no_further_step_prompts(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A precheck that finds another change owning a staged file ends the step loop
    instead of burning prompts and tokens on work that the submit will drop."""
    (host.root / "joinery.toml").write_text(
        '[tools]\nenabled=["godot"]\n[agents]\ntodo_go = "never"\n'
    )
    steps = ["Ring the yard", "Mow the lawn", "Rake the leaves"]

    async def plan(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        answer = host.gateway.turn.propose_todo({"steps": steps, "done_when": []})
        assert answer["status"] == "build_next"
        yield Done(ok=True)

    async def first(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        host.stage({"yard.gd": "extends Node\n"})
        tx = host.gateway.transaction
        assert tx is not None

        async def contended(_live: set[str]) -> tuple[Validation, list[str]]:
            return (
                Validation(
                    changes=tx.diff(),
                    problems=[
                        Problem("conflict", "Another change owns yard.gd.", ["yard.gd"])
                    ],
                ),
                [],
            )

        monkeypatch.setattr(host.gateway, "precheck_checks", contended)
        checked = await host.gateway.turn.precheck()
        assert checked["next"] == NEXT_PRECHECK_CONFLICT
        yield Done(ok=True)

    async def later(bridge: Any) -> AsyncIterator[Any]:
        raise AssertionError("no prompt after a conflict")
        yield Done(ok=True)  # pragma: no cover

    host.run(plan, first, later)
    # The request and step 1 only; steps 2 and 3 were never sent.
    assert len(host.prompts) == 2
    assert host.gateway is not None and host.gateway.turn is not None
    assert host.gateway.turn.conflict == "yard.gd"


def test_a_step_blocked_on_the_user_stops_the_rest_of_the_to_do(
    host: Host,
) -> None:
    """A model's save refused for files only the user can declare: every later step
    would meet the same refusal, so none is sent; the step is skipped, never
    checked off as done, and the user hears once what to do."""
    from mcp.types import CallToolResult, TextContent

    (host.root / "joinery.toml").write_text(
        '[tools]\nenabled=["godot"]\n[agents]\ntodo_go = "never"\n'
    )
    steps = ["Rebuild the rifle", "Rebuild the mower", "Rebuild the crow"]

    async def plan(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        answer = host.gateway.turn.propose_todo({"steps": steps, "done_when": []})
        assert answer["status"] == "build_next"
        yield Done(ok=True)

    async def first(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None
        host.stage({"yard.gd": "extends Node\n"})
        refusal = (
            "Error executing tool operate_document: Provenance recording failed: "
            "art/newart/sheet_1.jpg: no recipe produces this file, so its origin "
            "cannot be derived. Add a recipe, or declare it as a human import.; "
            "art/textures/rifle/wood.png: no recipe produces this file, so its "
            "origin cannot be derived. Add a recipe, or declare it as a human import."
        )
        host.gateway._note_blocker(
            {"art/props/rifle.glb"},
            CallToolResult(
                content=[TextContent(type="text", text=refusal)], isError=True
            ),
        )
        yield Message(text="The rifle wasn't saved: the newart images have no origin.")
        yield Done(ok=True)

    async def later(bridge: Any) -> AsyncIterator[Any]:
        raise AssertionError("no prompt after a step that needs the user")
        yield Done(ok=True)  # pragma: no cover

    host.run(plan, first, later)
    assert len(host.prompts) == 2  # the request and step 1 only
    assert host.gateway is not None and host.gateway.turn is not None
    blocker = host.gateway.user_blocker
    assert "art/newart/sheet_1.jpg" in blocker and "wood.png" not in blocker
    todo = host.gateway.turn.todo
    assert todo is not None and todo.state(0) == "skipped"
    said = [
        e["text"]
        for e in host.events
        if e.get("kind") == "notice"
        and "Stopped after step 1 of 3" in e.get("text", "")
    ]
    assert len(said) == 1 and "/setup" in said[0]


def test_a_big_request_is_built_in_one_prompt_when_steps_run_together(
    host: Host,
) -> None:
    (host.root / "joinery.toml").write_text(
        '[tools]\nenabled=["godot"]\n[agents]\ntodo_go = "never"\n'
        'run_steps = "together"\n'
    )
    steps = ["Gatehouse room 16 x 14 m", "Ore yard 36 x 30 m", "Exit switch office"]

    async def plan(bridge: Any) -> AsyncIterator[Any]:
        assert host.gateway is not None and host.gateway.turn is not None
        host.gateway.turn.propose_todo({"steps": steps, "done_when": []})
        yield Done(ok=True)

    async def build(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"a.gd": "extends Node\n"})
        yield Done(ok=True)

    host.run(plan, build)
    sent = host.prompts[1].text
    assert "You planned this request in an earlier session" in sent
    assert "2. Ore yard 36 x 30 m" in sent


def test_a_failed_turn_keeps_its_change_for_the_user(host: Host) -> None:
    # The agent failing (an error, a usage limit) never throws its work away: it waits
    # for the user unchecked, saying the agent stopped before finishing.
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.tx = host.stage({"a.gd": "extends Node\n"})  # type: ignore[attr-defined]
        yield Done(ok=False)

    host.run(agent)
    [preview] = [e for e in host.events if e.get("kind") == "file_preview"]
    assert preview["transaction_id"] == host.tx.id  # type: ignore[attr-defined]
    assert any("stopped with an error" in n["text"] for n in preview["review_notes"])
    assert host.tx.unchecked  # type: ignore[attr-defined]
    assert not [e for e in host.events if e.get("reason") == "failed"]
    notices = [str(e["text"]) for e in host.events if e.get("kind") == "notice"]
    assert any(
        text.startswith("Waiting for your review")
        and "stopped with an error before it finished" in text
        for text in notices
    ), notices


def test_the_user_can_accept_while_the_agent_is_still_writing(host: Host) -> None:
    decided = asyncio.Event()

    async def agent(bridge: Any) -> AsyncIterator[Any]:
        tx = host.stage({"a.gd": "extends Node\n"})
        assert host.gateway is not None and host.gateway.turn is not None
        await host.gateway.turn.submit("An ashtray", "agent")
        host.replies.append(
            (
                lambda _events: True,
                {"kind": "decision", "transaction_id": tx.id, "accept": True},
            )
        )
        while not any(e.get("kind") == "file_decision" for e in host.events):
            await asyncio.sleep(0.01)
        decided.set()
        yield Message(text="It's on screen now.")
        yield Done(ok=True)

    host.run(agent)
    assert decided.is_set() and (host.root / "a.gd").is_file()
    kinds = host.kinds()
    positions = order(kinds, "in_review", "decided", "file_decision", "message")
    assert positions == sorted(positions)


def test_a_codex_live_edit_is_refused_once_the_change_is_submitted(
    host: Host,
) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"a.gd": "extends Node\n"})
        assert host.gateway is not None and host.gateway.turn is not None
        await host.gateway.turn.submit("A script", "agent")
        yield EditorAction(
            request_id="edit-1",
            payload={"summary": "Rename", "operations": []},
            context={"scene_path": "res://room.tscn", "scene_instance": "1"},
            targets=(),
        )
        yield Done(ok=True)

    host.run(agent)
    assert host.editor_results[0]["success"] is False
    assert "submitted for review" in host.editor_results[0]["message"]
    assert "editor_action" not in host.kinds()


def test_a_codex_live_edit_of_an_unsaved_scene_goes_to_review(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        yield EditorAction(
            request_id="edit-1",
            payload={"summary": "Rename", "operations": []},
            context={"scene_path": "", "scene_instance": "empty"},
            targets=(),
        )
        while not host.editor_results:
            await asyncio.sleep(0.01)
        yield Done(ok=True)

    host.replies.append(
        (
            lambda events: any(e.get("kind") == "editor_action" for e in events),
            {
                "kind": "editor_result",
                "request_id": "edit-1",
                "result": {"success": True},
            },
        )
    )
    host.run(agent)
    kinds = host.kinds()
    assert "editor_action" in kinds and "file_preview" not in kinds
    assert kinds.index("in_review") < kinds.index("done")


def test_a_new_chat_waits_for_the_summary_and_starts_without_it(host: Host) -> None:
    async def long_turn(bridge: Any) -> AsyncIterator[Any]:
        yield Usage(context_used=850, context_window=1000)
        yield Message(text="Done.")
        yield Done(ok=True)

    async def summary(bridge: Any) -> AsyncIterator[Any]:
        await asyncio.sleep(0.3)
        yield MessageDelta(text="- Harbour at dusk", new_message=True)
        yield Done(ok=True)

    async def new_chat(bridge: Any) -> AsyncIterator[Any]:
        yield Done(ok=True)

    host.lines = [
        {"kind": "prompt", "text": "Make the harbour"},
        {"kind": "prompt", "text": "Something else", "chat_id": ""},
    ]
    host.run(long_turn, summary, new_chat, prompts=2)
    _first, asked, fresh = host.prompts
    assert asked.text == SUMMARY_REQUEST
    assert fresh.primer == "" and "Harbour at dusk" not in fresh.text
    # The summary ends before the sidebar's new chat replaces the session.
    assert host.log == [
        "send",
        "sent",
        "send",
        "sent",
        "new_session",
        "new_session",
        "send",
        "sent",
    ]
    chat_a = next(e["chat_id"] for e in host.events if e.get("mode") == "new")
    meta, entries = chats.read(host.root, chat_a)
    assert next(e["text"] for e in entries if e["type"] == "summary").startswith(
        "- Harbour at dusk"
    )
    assert meta["handle"] == "", "Reopened later, chat A continues from its summary"


def test_a_stop_while_waiting_keeps_the_summary_running() -> None:
    from joinery.turn import TurnController

    class Gateway:
        turn: Any = None
        progress: Any = staticmethod(lambda _text: None)

    controller = TurnController(Gateway(), lambda _e: None)  # type: ignore[arg-type]

    async def go() -> None:
        release = asyncio.Event()

        async def summarise() -> str:
            await release.wait()
            return "saved"

        controller.compaction = asyncio.create_task(summarise())
        waiting = asyncio.create_task(settle_compaction(controller))
        await asyncio.sleep(0.01)
        waiting.cancel()
        await asyncio.gather(waiting, return_exceptions=True)
        assert controller.compaction is not None
        assert not controller.compaction.cancelled()
        release.set()
        assert await controller.compaction == "saved"

    asyncio.run(go())


def test_the_summary_primes_only_its_own_chat() -> None:
    from joinery.turn import TurnController

    class Gateway:
        turn: Any = None
        transaction: Any = None
        art_gate: Any = None
        progress: Any = staticmethod(lambda _text: None)

    sent: list[Prompt] = []

    class Agent:
        async def send(self, prompt: Prompt) -> AsyncIterator[Any]:
            sent.append(prompt)
            yield Done(ok=True)

        def editor_result(self, _id: str, _result: dict[str, Any]) -> None:
            pass

    controller = TurnController(Gateway(), lambda _e: None)  # type: ignore[arg-type]
    prompt = Prompt(text="Hi", project_dir="/p")

    async def go() -> None:
        controller.primer, controller.primer_chat = "- Chat A", "a"
        await run_turn(
            controller, Agent(), prompt, lambda _e: None, TurnTiming(), chat_id="b"
        )
        controller.primer, controller.primer_chat = "- Chat A", "a"
        await run_turn(
            controller, Agent(), prompt, lambda _e: None, TurnTiming(), chat_id="a"
        )

    asyncio.run(go())
    assert [p.primer for p in sent] == ["", "- Chat A"]
    assert controller.primer == ""


@pytest.mark.parametrize(
    ("problems", "text"),
    [
        (
            [Problem("godot_import", "Godot import/script validation failed: ERROR x")],
            (
                "Change not applied · Godot couldn't import it\n"
                "Godot couldn't import it. Nothing was changed."
            ),
        ),
        (
            [Problem("checks", "Joinery could not run its checks: [Errno 2] docker")],
            (
                "Joinery couldn't check Journeyman's change, so nothing was changed. "
                "Make sure Docker is running, then ask again."
            ),
        ),
        (
            [Problem("tests", "The project's tests failed: ...", ["test/a_test.gd"])],
            (
                "Change not applied · the project's tests failed (a_test.gd)\n"
                "The project's tests failed (a_test.gd). Nothing was changed."
            ),
        ),
    ],
)
def test_the_failure_line_is_plain(problems: list[Problem], text: str) -> None:
    result = SubmitResult("failed", 3, 0, True, problems=problems)
    assert failure_notice(result)["text"] == text


def test_a_rule_zero_stop_ends_the_turn_without_a_submit(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.tx = host.stage({"scenes/ashtray.tscn": SCENE})  # type: ignore[attr-defined]
        # The agent's policy hook reports the stop over the gateway, like the RPC.
        asyncio.ensure_future(host.policy_stop("STOP, Rule Zero by Joinery policy"))
        await asyncio.sleep(1)
        yield Done(ok=True)

    host.run(agent)
    assert len(host.prompts) == 1, "Never continued after a stop"
    assert host.tx.state == "rejected"  # type: ignore[attr-defined]
    kinds = host.kinds()
    assert "file_preview" not in kinds and "submitting" not in kinds
    stop = next(e for e in host.events if e.get("kind") == "message")
    assert stop["text"].startswith("Stopped by project policy: STOP, Rule Zero")


def said_stops(host: Host) -> list[dict[str, Any]]:
    return [
        e
        for e in host.events
        if str(e.get("text", "")).startswith("Stopped by project policy")
    ]


def test_a_rule_zero_stop_stops_the_chats_turn_before_the_other_agents(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Stopping the other agents ends a process each, which takes a while. The chat's
    own turn stops first: its provider ending its turn meanwhile (Claude Code does,
    soon after its hook's stop) submits nothing, and its gateway refuses every call
    from the stop on, whichever agent hit Rule Zero."""
    refused: list[str] = []
    told = asyncio.Event()

    async def slow_stop_all(_crew: Any, chats: bool = True) -> int:
        await asyncio.sleep(0.5)
        return 0

    async def cancel(_bridge: Any) -> None:
        refused.append(host.rpc.stop_reason)
        told.set()
        # The provider's last words reach the turn before its stop returns.
        for _ in range(5):
            await asyncio.sleep(0)

    monkeypatch.setattr("bridge.stdio.Crew.stop_all", slow_stop_all)
    monkeypatch.setattr("bridge.stdio.Bridge.cancel", cancel)

    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.tx = host.stage({"scenes/ashtray.tscn": SCENE})  # type: ignore[attr-defined]
        asyncio.ensure_future(host.policy_stop("STOP, Rule Zero by Joinery policy"))
        with contextlib.suppress(TimeoutError):
            await asyncio.wait_for(told.wait(), 0.1)
        yield Done(ok=True)

    host.run(agent)
    assert refused == ["STOP, Rule Zero by Joinery policy"]
    assert host.tx.state == "rejected"  # type: ignore[attr-defined]
    kinds = host.kinds()
    assert "file_preview" not in kinds and "submitting" not in kinds
    assert kinds.count("done") == 1 and len(said_stops(host)) == 1


def test_agents_stopping_together_stop_everything_once(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        for n in (1, 2):
            asyncio.ensure_future(host.policy_stop(f"STOP, Rule Zero {n}"))
        await asyncio.sleep(1)
        yield Done(ok=True)

    host.run(agent)
    assert [e["text"] for e in said_stops(host)] == [
        "Stopped by project policy: STOP, Rule Zero 1"
    ]
    assert host.kinds().count("done") == 1


def test_a_rule_zero_stop_goes_on_when_the_task_that_hit_it_is_stopped(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A match run's typed call hits Rule Zero inside a task the stop then stops:
    cancelling that task never cuts the stop short."""
    callers: list[asyncio.Future[None]] = []

    async def stop_all(_crew: Any, chats: bool = True) -> int:
        # The task that asked for the stop is one of the tasks it stops.
        for caller in callers:
            caller.cancel()
        await asyncio.sleep(0.05)
        return len(callers)

    monkeypatch.setattr("bridge.stdio.Crew.stop_all", stop_all)

    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.tx = host.stage({"scenes/ashtray.tscn": SCENE})  # type: ignore[attr-defined]
        callers.append(asyncio.ensure_future(host.policy_stop("STOP, Rule Zero")))
        await asyncio.sleep(1)
        yield Done(ok=True)

    async def fixes(bridge: Any) -> AsyncIterator[Any]:
        yield Done(ok=True)

    host.run(agent, fixes)
    assert len(host.prompts) == 1, "Never continued after a stop"
    assert host.tx.state == "rejected"  # type: ignore[attr-defined]
    assert "submitting" not in host.kinds() and len(said_stops(host)) == 1


def test_a_time_limit_ahead_of_the_request_is_not_routed_as_it(host: Host) -> None:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        yield Done(ok=True)

    host.lines = [
        {
            "kind": "prompt",
            "text": "rename the player node to Hero",
            "time_budget_s": 600,
        }
    ]
    host.run(agent)
    prompt = host.prompts[0]
    assert prompt.text.startswith(time_budget_note(600))
    assert prompt.routed_text() == "rename the player node to Hero"


def test_variants_wait_for_the_summary_before_opening_another_chat(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    """/variants opens its chat in the chat's own provider session, as a request
    does: a summary still being written there finishes first and is saved to the
    chat it summarises, never cut off or carried into the other chat."""

    class Variants:
        def __init__(self, *_a: Any) -> None:
            pass

        async def start(self, _request: str, **_k: Any) -> str:
            host.log.append("variants")
            return "group"

        def event(self, _group: str) -> dict[str, Any]:
            return {"kind": "variants", "state": "started"}

    monkeypatch.setattr(stdio, "Variants", Variants)

    async def long_turn(bridge: Any) -> AsyncIterator[Any]:
        yield Usage(context_used=850, context_window=1000)
        yield Message(text="Done.")
        yield Done(ok=True)

    async def summary(bridge: Any) -> AsyncIterator[Any]:
        await asyncio.sleep(0.3)
        yield MessageDelta(text="- Harbour at dusk", new_message=True)
        yield Done(ok=True)

    host.lines = [{"kind": "prompt", "text": "Make the harbour"}]
    host.replies.append(
        (
            lambda events: any(e.get("kind") == "done" for e in events),
            {"kind": "variants_start", "text": "/variants 2 a door", "chat_id": ""},
        )
    )
    host.run(long_turn, summary)
    assert host.prompts[1].text == SUMMARY_REQUEST
    assert host.log == [
        "send",
        "sent",
        "send",
        "sent",
        "new_session",
        "new_session",
        "variants",
    ]
    chat_a = next(e["chat_id"] for e in host.events if e.get("mode") == "new")
    _meta, entries = chats.read(host.root, chat_a)
    assert next(e["text"] for e in entries if e["type"] == "summary").startswith(
        "- Harbour at dusk"
    )


QUOTA_WORDS = "You've hit your usage limit. Try again at 4:12 PM."


def signed_in(monkeypatch: pytest.MonkeyPatch, *agents: str) -> None:
    names = {"claude": "Claude Code", "gemini": "Gemini CLI"}
    monkeypatch.setattr(
        "bridge.provider_switch.candidates",
        lambda current, _ready=None: [
            {"id": a, "name": names[a]} for a in agents if a != current
        ],
    )


def out_of_quota(host: Host) -> Script:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"a.gd": "extends Node\n"})
        yield Message(text=QUOTA_WORDS, level="warn")
        yield Done(ok=False)

    return agent


def carries_on(host: Host) -> Script:
    async def agent(bridge: Any) -> AsyncIterator[Any]:
        assert bridge.agent == "claude"
        assert host.gateway is not None and host.gateway.turn is not None
        result = await host.gateway.turn.submit("An ashtray", "agent")
        assert result.status == "in_review"
        yield Message(text="Finished the ashtray.")
        yield Done(ok=True)

    return agent


def test_the_project_fallback_carries_a_quota_stop_on(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    (host.root / "joinery.toml").write_text(
        '[tools]\nenabled=["godot"]\n[agents]\nfallback_provider="claude"\n'
    )
    signed_in(monkeypatch, "claude", "gemini")
    host.run(out_of_quota(host), carries_on(host))
    assert host.agents == ["codex", "claude"]
    carried = host.prompts[1]
    assert "ran out of quota" in carried.text and "- a.gd (new)" in carried.text
    assert "Make an ashtray" in carried.text
    switched = next(e for e in host.events if e.get("kind") == "provider_switch")
    assert switched["state"] == "switched" and switched["to"] == "claude"
    assert "fallback agent" in switched["message"]
    kinds = host.kinds()
    assert "in_review" in kinds
    assert host.events[[k for k in kinds].index("done")]["ok"] is True


def test_the_user_is_asked_before_another_agent_carries_on(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    signed_in(monkeypatch, "claude")
    host.replies.append(
        (
            lambda events: any(e.get("state") == "offer" for e in events),
            {"kind": "provider_switch", "agent": "claude"},
        )
    )
    host.run(out_of_quota(host), carries_on(host))
    states = [e["state"] for e in host.events if e.get("kind") == "provider_switch"]
    assert states == ["offer", "switched"]
    assert host.agents == ["codex", "claude"]
    assert "in_review" in host.kinds()


def test_no_ends_the_request_and_nothing_else_starts(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    signed_in(monkeypatch, "claude")
    host.replies.append(
        (
            lambda events: any(e.get("state") == "offer" for e in events),
            {"kind": "provider_switch", "agent": ""},
        )
    )
    host.run(out_of_quota(host))
    states = [e["state"] for e in host.events if e.get("kind") == "provider_switch"]
    assert states == ["offer", "declined"]
    assert host.agents == ["codex"] and len(host.prompts) == 1


def test_without_another_signed_in_agent_the_user_is_told(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    signed_in(monkeypatch)
    host.run(out_of_quota(host))
    assert host.agents == ["codex"]
    told = [e for e in host.events if e.get("kind") == "notice"]
    # Joinery says which limit stopped the turn, when it lifts and what to do, for
    # the sidebar and joinery run's error: once, in one line.
    limit = next(e for e in told if e.get("about") == "provider_error")
    assert limit["level"] == "warn" and limit["error_kind"] == "usage_limit"
    assert limit["resets"] == "4:12 PM"
    assert limit["text"] == (
        "Usage limit reached. It resets at 4:12 PM. To carry on now, sign in "
        "another agent under Settings and ask again."
    )
    said = [e for e in host.events if "limit" in str(e.get("text", "")).lower()]
    assert said == [limit]
    assert "provider_switch" not in host.kinds()


def test_a_quota_switch_starts_from_the_project_digest(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    (host.root / "design").mkdir()
    (host.root / "design/brief.md").write_text("# Harbour\nA game about a harbour.\n")
    (host.root / "joinery.toml").write_text(
        '[tools]\nenabled=["godot"]\n[agents]\nfallback_provider="claude"\n'
    )
    signed_in(monkeypatch, "claude", "gemini")
    host.run(out_of_quota(host), carries_on(host))
    carried = host.prompts[1].text
    assert "ran out of quota" in carried and "Make an ashtray" in carried
    # The new session starts from Joinery's short record, not the old chat; the
    # digest says why the previous turn stopped so the agent carries on from it.
    assert carried.index("Joinery's record of this project") < carried.index(
        "ran out of quota"
    )
    assert "The last turn stopped before it finished" in carried
    assert QUOTA_WORDS in carried


def test_a_stop_stops_the_running_check_worker(
    host: Host, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The sidebar's Stop cancels the turn task; the offline scene-test worker
    runs in the checks' own task, so that cancellation must reach it too."""
    state = {"started": False, "cancelled": False}

    async def slow_checks(_gateway: ProjectGateway, _live: set[str]) -> Validation:
        state["started"] = True
        stdio.emit({"kind": "progress", "text": "check worker started"})
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            state["cancelled"] = True
            raise
        return Validation(changes=[])

    monkeypatch.setattr(ProjectGateway, "submit_checks", slow_checks)

    async def agent(bridge: Any) -> AsyncIterator[Any]:
        host.stage({"a.gd": "extends Node\n"})
        yield Done(ok=True)

    host.replies.append(
        (
            lambda events: any(
                e.get("text") == "check worker started" for e in events
            ),
            {"kind": "cancel"},
        )
    )
    host.run(agent)
    assert state["started"] and state["cancelled"]


@pytest.mark.parametrize("as_it_stops", ["ends", "raises", "waits"])
def test_a_stop_is_never_read_as_the_provider_failing(
    host: Host, monkeypatch: pytest.MonkeyPatch, as_it_stops: str
) -> None:
    """Stopping the provider may end its stream as it goes: Claude Code exits 143 on
    SIGTERM, so its stream closes with "stopped with an error"; another may raise. The
    turn takes none of that in: no warning, the staged change is dropped (never kept as
    unfinished), and the turn ends once. Either way the provider's own cleanup runs
    before the turn ends, never later, when the next request's process could be the
    one it stops."""
    told = asyncio.Event()
    staged: list[FileTransaction] = []

    async def agent(bridge: Any) -> AsyncIterator[Any]:
        staged.append(host.stage({"a.gd": "extends Node\n"}))
        try:
            yield MessageDelta(text="Working", new_message=True)
            await (asyncio.Event().wait() if as_it_stops == "waits" else told.wait())
            if as_it_stops == "raises":
                raise RuntimeError("Claude Code stopped with an error.")
            yield Message(text="Claude Code stopped with an error.", level="warn")
            yield Done(ok=False)
        finally:
            host.events.append({"kind": "provider_cleanup"})

    async def cancel(_bridge: Any) -> None:
        told.set()
        # The provider's last words reach the turn before its stop returns.
        for _ in range(5):
            await asyncio.sleep(0)

    monkeypatch.setattr(stdio.Bridge, "cancel", cancel)
    host.replies.append(
        (
            lambda events: any(e.get("text") == "Working" for e in events),
            {"kind": "cancel"},
        )
    )
    host.run(agent)
    assert not any("stopped with an error" in str(e.get("text")) for e in host.events)
    kinds = host.kinds()
    assert "in_review" not in kinds
    assert kinds.count("done") == 1
    assert kinds.index("provider_cleanup") < kinds.index("done")
    assert staged[0].state == "rejected"
