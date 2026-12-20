"""What each change cost, recorded with fake agents: no inference runs here."""

from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest
from mcp.types import CallToolResult, TextContent

from bridge.protocol import Done, Execution, Message, Prompt, Usage
from bridge.turn_runner import run_turn
from joinery import metrics
from joinery.bootstrap import transactions
from joinery.cli import main
from joinery.gateway import ProjectGateway
from joinery.peer_review import PeerReview, ReviewNote, ReviewRequest
from joinery.timing import TurnTiming
from joinery.turn import TurnController
from tests.test_crew import FakeConnection, project, wire, write
from tests.test_review_agents import Author, agent_for

__all__ = ["project"]

BLOCK = ReviewNote(
    "block", "The lamp is 3 m tall; the bible says 1.5 m.", "notes/lamp.md"
)


def kinds(spans: list[dict[str, Any]]) -> list[str]:
    return [s["attributes"][metrics.KIND] for s in spans]


def only(spans: list[dict[str, Any]], kind: str) -> list[dict[str, Any]]:
    return [s for s in spans if s["attributes"][metrics.KIND] == kind]


# --- Spans --------------------------------------------------------------------------


def test_a_span_times_its_block_and_marks_a_failure(tmp_path: Path) -> None:
    trace = metrics.Trace()
    with trace.span(metrics.CHECKS, "checks", {"a": 1}) as attrs:
        attrs["b"] = "two"
    with pytest.raises(RuntimeError), trace.span(metrics.TOOL, "execute_tool x"):
        raise RuntimeError("boom")
    ok, failed = trace.spans
    assert ok["attributes"] == {metrics.KIND: metrics.CHECKS, "a": 1, "b": "two"}
    assert ok["status"] == {"code": "OK"} and ok["parent_span_id"] == trace.root_id
    assert ok["end_time_unix_nano"] >= ok["start_time_unix_nano"]
    assert failed["status"] == {"code": "ERROR"}
    assert failed["attributes"][metrics.ERROR_TYPE] == "RuntimeError"
    # A span that ends after the save is added to the same file.
    path = trace.save(tmp_path)
    assert path == tmp_path / ".joinery/metrics" / (trace.trace_id + ".jsonl")
    trace.add(metrics.REVIEW_RENDER, "review_media", 1, 2)
    lines = [json.loads(line) for line in path.read_text().splitlines()]
    assert kinds(lines) == [
        metrics.CHANGE,
        metrics.CHECKS,
        metrics.TOOL,
        metrics.REVIEW_RENDER,
    ]
    assert {line["trace_id"] for line in lines} == {trace.trace_id}


def test_only_plain_values_are_kept_and_nothing_leaves_the_project(
    tmp_path: Path,
) -> None:
    trace = metrics.Trace()
    trace.add("x", "x", 0, 1, {"keep": 3, "drop": {"nested": 1}, "empty": ""})
    assert trace.spans[0]["attributes"] == {metrics.KIND: "x", "keep": 3}
    outside = tmp_path / "outside"
    outside.mkdir()
    project = tmp_path / "project"
    (project / ".joinery").mkdir(parents=True)
    (project / ".joinery/metrics").symlink_to(outside)
    with pytest.raises(ValueError, match="inside this project"):
        trace.save(project)
    assert not list(outside.iterdir())
    trace.attributes[metrics.TRANSACTION] = "../escape"
    with pytest.raises(ValueError):
        trace.save(tmp_path)


def test_old_changes_are_pruned(tmp_path: Path) -> None:
    for _ in range(5):
        metrics.Trace().save(tmp_path)
    metrics.prune(tmp_path, keep=2)
    assert len(list((tmp_path / ".joinery/metrics").glob("*.jsonl"))) == 2


def test_turn_tokens_come_from_session_totals() -> None:
    assert metrics.usage_delta((100, 10, 50), (180, 30, 90)) == (80, 20, 40)
    # A new provider session starts its totals again: all of them are this turn's.
    assert metrics.usage_delta((100, 10, 50), (40, 5, 0)) == (40, 5, 0)
    assert metrics.token_attributes(None) == {metrics.USAGE_REPORTED: False}
    assert metrics.token_attributes((1, 2, 3)) == {
        metrics.USAGE_REPORTED: True,
        "gen_ai.usage.input_tokens": 1,
        "gen_ai.usage.output_tokens": 2,
        "gen_ai.usage.cache_read.input_tokens": 3,
    }


def test_a_worker_may_split_its_start_from_its_work() -> None:
    assert metrics.worker_split(None) == {}
    assert metrics.worker_split(
        {"joinery/worker_start_ms": 2400.4, "joinery/work_ms": 3800, "other": 1}
    ) == {metrics.WORKER_START_MS: 2400, metrics.WORKER_WORK_MS: 3800}
    assert metrics.worker_split({"joinery/worker_start_ms": -1}) == {}
    assert metrics.worker_split({"joinery/work_ms": True}) == {}


# --- A change, end to end -----------------------------------------------------------


class TimedConnection(FakeConnection):
    """A worker that reports how long it took to start and to work."""

    async def call(
        self, tool: str, arguments: dict[str, Any], timeout: float = 0
    ) -> CallToolResult:
        await super().call(tool, arguments, timeout)
        return CallToolResult(
            content=[TextContent(type="text", text="ok")],
            _meta={"joinery/worker_start_ms": 2400, "joinery/work_ms": 3800},
        )


def test_a_change_records_its_turns_tools_checks_reviewer_and_send_back(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Two agent turns (the second fixes what the reviewer sent back), each with the
    tokens its provider reported; the file is the transaction's, and the user's
    decision joins it."""
    monkeypatch.setattr("joinery.gateway.MCPConnection", TimedConnection)
    seen: list[ReviewRequest] = []
    reviews = [PeerReview("reviewed", [BLOCK]), PeerReview("reviewed", [])]

    async def reviewer(request: ReviewRequest) -> PeerReview:
        seen.append(request)
        return reviews.pop(0)

    async def first(lane: ProjectGateway) -> AsyncIterator[Any]:
        yield Execution(model="m1", name="Model One", effort="", mode="auto")
        await write(lane, "notes/lamp.md", "height 3m\n")
        assert lane.turn is not None
        assert (await lane.turn.submit("A lamp")).status == "failed"
        yield Usage(model="m1", input_tokens=1000, output_tokens=100, cached_tokens=600)
        yield Message(text="Sent back.")
        yield Done(ok=True)

    async def fixes(lane: ProjectGateway) -> AsyncIterator[Any]:
        await write(lane, "notes/lamp.md", "height 1.5m\n")
        assert lane.turn is not None
        assert (await lane.turn.submit("A lamp")).status == "in_review"
        # Session totals: this prompt used the difference.
        yield Usage(
            model="m1", input_tokens=1800, output_tokens=250, cached_tokens=1200
        )
        yield Done(ok=True)

    async def go() -> str:
        events: list[dict[str, Any]] = []
        gateway = wire(ProjectGateway(project))
        controller = TurnController(gateway, events.append, "claude")
        controller.reviewer = reviewer
        try:
            outcome = await run_turn(
                controller,
                Author(gateway, [first, fixes]),
                Prompt(text="Make a lamp", project_dir=str(project)),
                events.append,
                TurnTiming(),
                request="Make a lamp",
            )
            assert outcome == "done"
            # The chat's timing goes back to the host when the turn ends.
            assert gateway.timing is None
            identifier = controller.review_id
            await controller.decide(identifier, True)
            return identifier
        finally:
            await gateway.close()

    identifier = asyncio.run(go())
    path = project / ".joinery/metrics" / (identifier + ".jsonl")
    spans = metrics.read(path)
    (root,) = only(spans, metrics.CHANGE)
    assert root["attributes"][metrics.TRANSACTION] == identifier
    assert root["attributes"][metrics.OUTCOME] == "done"
    assert root["attributes"][metrics.AGENT] == "claude"
    assert root["attributes"][metrics.SUBMITS] == 2
    assert root["attributes"][metrics.SEND_BACKS] == 1
    assert root["attributes"][metrics.CONTINUATIONS] == 1

    turns = only(spans, metrics.AGENT_TURN)
    assert [t["attributes"][metrics.ROUND] for t in turns] == [0, 1]
    assert [t["attributes"]["gen_ai.usage.input_tokens"] for t in turns] == [1000, 800]
    assert [t["attributes"]["gen_ai.usage.output_tokens"] for t in turns] == [100, 150]
    assert [t["attributes"]["gen_ai.usage.cache_read.input_tokens"] for t in turns] == [
        600,
        600,
    ]
    lead = turns[0]["attributes"]
    assert lead["gen_ai.operation.name"] == "invoke_agent"
    assert lead["gen_ai.provider.name"] == "anthropic"
    assert lead["gen_ai.agent.name"] == "lead"
    assert lead["gen_ai.request.model"] == "m1"

    tools = only(spans, metrics.TOOL)
    assert len(tools) == 2
    assert tools[0]["attributes"]["gen_ai.tool.name"] == "joinery-sound.write"
    assert tools[0]["attributes"][metrics.WORKER_START_MS] == 2400
    assert tools[0]["attributes"][metrics.WORKER_WORK_MS] == 3800
    assert len(only(spans, metrics.CHECKS)) == 2
    reviewed = only(spans, metrics.REVIEWER)
    assert [r["attributes"][metrics.ROUND] for r in reviewed] == [1, 2]
    assert [r["attributes"]["joinery.review.status"] for r in reviewed] == [
        "reviewed",
        "reviewed",
    ]
    (back,) = only(spans, metrics.SEND_BACK)
    assert back["attributes"][metrics.SENT_BACK_BY] == "reviewer"
    (decided,) = only(spans, metrics.DECIDED)
    assert decided["attributes"][metrics.DECISION] == "accepted"
    # No prompt or reply text is kept.
    text = path.read_text()
    assert "lamp" not in text.replace("notes/lamp", "") and "Sent back" not in text

    (summary,) = metrics.changes(project)
    assert summary["id"] == identifier and summary["decision"] == "accepted"
    assert summary["tokens"] == {"input": 1800, "output": 250, "cached": 1200}
    assert summary["rounds"] == {
        "agent_turns": 2,
        "submits": 2,
        "send_backs": 1,
        "continuations": 1,
        "prechecks": 0,
    }
    assert {"agent_turn", "tool", "checks", "reviewer", "send_back"} <= set(
        summary["by_kind_ms"]
    )
    # The change's row in `joinery transactions list` carries its cost.
    (entry,) = [e for e in transactions(project, "list") if e["id"] == identifier]
    assert entry["cost"]["tokens"] == 2050 and entry["cost"]["rounds"] == 2


def test_an_agent_that_reports_no_usage_has_time_but_no_tokens(project: Path) -> None:
    async def asks(_lane: ProjectGateway) -> AsyncIterator[Any]:
        yield Message(text="The door is 2 m tall.")
        yield Done(ok=True)

    async def go() -> None:
        gateway = wire(ProjectGateway(project))
        controller = TurnController(gateway, lambda _e: None, "opencode")
        try:
            await run_turn(
                controller,
                Author(gateway, [asks]),
                Prompt(text="How tall is the door?", project_dir=str(project)),
                lambda _e: None,
                TurnTiming(),
            )
        finally:
            await gateway.close()

    asyncio.run(go())
    (summary,) = metrics.changes(project)
    assert summary["tokens"] is None and summary["transaction_id"] == ""
    assert summary["rounds"]["agent_turns"] == 1
    (turn,) = only(
        metrics.read(next((project / ".joinery/metrics").iterdir())), "agent_turn"
    )
    assert "gen_ai.provider.name" not in turn["attributes"]
    assert "not reported" in metrics.render([summary])


def test_a_stopped_turn_is_still_recorded(project: Path) -> None:
    started = asyncio.Event()

    async def hangs(_lane: ProjectGateway) -> AsyncIterator[Any]:
        started.set()
        await asyncio.Event().wait()
        yield Done(ok=True)

    async def go() -> None:
        gateway = wire(ProjectGateway(project))
        controller = TurnController(gateway, lambda _e: None, "codex")
        try:
            job = asyncio.create_task(
                run_turn(
                    controller,
                    Author(gateway, [hangs]),
                    Prompt(text="Make a lamp", project_dir=str(project)),
                    lambda _e: None,
                    TurnTiming(),
                )
            )
            await started.wait()
            job.cancel()
            await asyncio.gather(job, return_exceptions=True)
        finally:
            await gateway.close()

    asyncio.run(go())
    (summary,) = metrics.changes(project)
    assert summary["outcome"] == "stopped"


def test_the_reviewer_agents_own_tokens_are_counted(project: Path) -> None:
    """The reviewer runs in its own provider session: what it reports is its turn's."""

    class Counting:
        def __init__(self, inner: Any) -> None:
            self.inner = inner

        def __getattr__(self, name: str) -> Any:
            return getattr(self.inner, name)

        async def send(self, prompt: Prompt) -> AsyncIterator[Any]:
            async for event in self.inner.send(prompt):
                if isinstance(event, Done):
                    yield Usage(input_tokens=500, output_tokens=40, cached_tokens=100)
                yield event

    async def act(_path: Path, _prompt: Prompt) -> str:
        return "No problems found."

    async def go() -> None:
        gateway = wire(ProjectGateway(project))
        controller = TurnController(gateway, lambda _e: None, "codex")
        reviewer = agent_for(gateway, act, [])
        made = reviewer._bridge
        reviewer._bridge = lambda agent, role: Counting(made(agent, role))  # type: ignore[assignment]
        reviewer.equip(controller)

        async def makes(lane: ProjectGateway) -> AsyncIterator[Any]:
            await write(lane, "notes/lamp.md", "lamp")
            assert lane.turn is not None
            await lane.turn.submit("A lamp")
            yield Done(ok=True)

        try:
            await run_turn(
                controller,
                Author(gateway, [makes]),
                Prompt(text="Make a lamp", project_dir=str(project)),
                lambda _e: None,
                TurnTiming(),
            )
        finally:
            await gateway.close()

    asyncio.run(go())
    (path,) = (project / ".joinery/metrics").iterdir()
    spans = metrics.read(path)
    (review,) = [
        s
        for s in only(spans, metrics.AGENT_TURN)
        if s["attributes"]["gen_ai.agent.name"] == "reviewer"
    ]
    assert review["attributes"]["gen_ai.usage.input_tokens"] == 500
    assert review["attributes"]["gen_ai.provider.name"] == "openai"
    assert review["attributes"]["gen_ai.request.model"] == "Model One"


# --- The command --------------------------------------------------------------------


def _recorded(
    project: Path, seconds: float, tokens: tuple[int, int, int] | None
) -> None:
    trace = metrics.Trace()
    trace.clock.wall = 1_000_000_000 * len(list(project.glob(".joinery/metrics/*")))
    start = trace.clock.wall
    trace.add(
        metrics.AGENT_TURN,
        "invoke_agent lead",
        start,
        start + int(seconds * 1e9),
        metrics.token_attributes(tokens),
    )
    trace.attributes[metrics.OUTCOME] = "done"
    trace.save(project)


def test_the_command_prints_each_change_and_json(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _recorded(tmp_path, 3.0, (1200, 300, 800))
    _recorded(tmp_path, 5.0, None)
    assert main(["metrics", "--project", str(tmp_path), "--json"]) == 0
    data = json.loads(capsys.readouterr().out)
    assert [c["tokens"] for c in data["changes"]] == [
        {"input": 1200, "output": 300, "cached": 800},
        None,
    ]
    assert main(["metrics", "--project", str(tmp_path), "--last", "1"]) == 0
    text = capsys.readouterr().out
    assert "agent_turn 5.0s" in text and "not reported by this agent" in text
    assert "1.2k" not in text  # only the newest change
    assert main(["metrics", "--project", str(tmp_path)]) == 0
    # The cached input with its share of the input: the prompt cache's hit rate.
    assert "in 1.2k (cached 800, 67%), out 300" in capsys.readouterr().out
    assert main(["metrics", "--project", str(tmp_path / "none")]) == 1


def test_an_empty_project_says_nothing_was_measured(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["metrics", "--project", str(tmp_path)]) == 0
    assert "No change has been measured" in capsys.readouterr().out


def test_model_labels_group_aliases_and_fall_back_to_the_request(
    tmp_path: Path,
) -> None:
    """Yard Day recorded both "Opus" and "claude-opus-5-5", and reviewer turns
    with no response model: one usable label per turn, whatever the provider said."""
    assert metrics.canonical_model("claude-opus-5-5") == "opus"
    assert metrics.canonical_model("Opus") == "opus"
    assert metrics.canonical_model("Model One") == "Model One"
    trace = metrics.Trace()
    trace.add(
        metrics.AGENT_TURN,
        "invoke_agent lead",
        0,
        1_000_000,
        {metrics.REQUEST_MODEL: "Opus"},
    )
    attrs = trace.spans[0]["attributes"]
    assert attrs[metrics.REQUEST_MODEL] == "opus"
    assert attrs[metrics.RESPONSE_MODEL] == "opus"
    # Old traces written before this rule are grouped the same way when read.
    path = trace.save(tmp_path)
    summary = metrics.summarise(path.stem, metrics.read(path))
    assert summary["models"][0]["model"] == "opus"


# --- Per-step tokens and advice ------------------------------------------------------


def _stepped(
    project: Path, turns: list[tuple[str, tuple[int, int, int] | None]]
) -> dict[str, Any]:
    """One change whose to-do steps ran as tasks of their own."""
    trace = metrics.Trace()
    trace.attributes[metrics.STEPS_MODE] = "together"
    trace.attributes[metrics.STEPS_TOGETHER] = len(turns)
    for number, (task, _tokens) in enumerate(turns, 1):
        trace.add(
            metrics.STEP,
            f"step {number}",
            number * 10,
            number * 10 + 5,
            {
                metrics.STEP_NUMBER: number,
                metrics.STEP_STATE: "done",
                metrics.TASK: task,
            },
        )
    for task, tokens in turns:
        trace.add(
            metrics.AGENT_TURN,
            f"invoke_agent {task}",
            0,
            1,
            {
                metrics.TASK: task,
                metrics.MODEL_TIER: "main",
                **metrics.token_attributes(tokens),
            },
        )
    path = trace.save(project)
    return metrics.summarise(path.stem, metrics.read(path))


def test_step_tokens_are_tied_to_a_step_by_the_id_both_spans_share(
    tmp_path: Path,
) -> None:
    summary = _stepped(
        tmp_path,
        [("task-1", (100, 20, 50)), ("task-2", (200, 30, 90))],
    )
    assert summary["step_tokens"] == {
        "attribution": "by_id",
        "steps": [
            {
                "number": 1,
                "state": "done",
                "tokens": {"input": 100, "output": 20, "cached": 50},
                "attributed_by": "task",
            },
            {
                "number": 2,
                "state": "done",
                "tokens": {"input": 200, "output": 30, "cached": 90},
                "attributed_by": "task",
            },
        ],
        "note": "",
    }
    text = metrics.render([summary])
    assert "step 1 (done): in 100, out 20" in text
    assert "step 2 (done): in 200, out 30" in text


def test_a_step_with_no_matching_turn_says_tokens_cannot_be_attributed(
    tmp_path: Path,
) -> None:
    trace = metrics.Trace()
    trace.attributes[metrics.STEPS_MODE] = "together"
    trace.add(
        metrics.STEP,
        "step 1",
        0,
        1,
        {
            metrics.STEP_NUMBER: 1,
            metrics.STEP_STATE: "done",
            metrics.TASK: "step-task",
        },
    )
    # This turn ran in the lead's task, not the step's: no id ties the two.
    trace.add(
        metrics.AGENT_TURN,
        "invoke_agent lead",
        0,
        1,
        {
            metrics.TASK: "lead-task",
            **metrics.token_attributes((100, 20, 50)),
        },
    )
    path = trace.save(tmp_path)
    summary = metrics.summarise(path.stem, metrics.read(path))
    assert summary["step_tokens"]["attribution"] == "unavailable"
    assert summary["step_tokens"]["steps"] == [
        {
            "number": 1,
            "state": "done",
            "tokens": None,
            "note": metrics._UNATTRIBUTED,
        }
    ]
    assert "cannot be attributed" in summary["step_tokens"]["note"]
    assert "tokens not attributable to this step" in metrics.render([summary])


def test_a_change_with_no_steps_has_no_step_token_breakdown(tmp_path: Path) -> None:
    _recorded(tmp_path, 3.0, (1200, 300, 800))
    (summary,) = metrics.changes(tmp_path)
    assert summary["step_tokens"] is None
    assert "step 1" not in metrics.render([summary])


def test_advice_is_backed_by_recorded_steps_and_check_timings(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    trace = metrics.Trace()
    trace.attributes[metrics.STEPS_MODE] = "one_by_one"
    trace.add(metrics.PRECHECK, "precheck", 0, 2_000_000_000)
    trace.add(metrics.CHECKS, "checks", 0, 5_000_000_000)
    trace.add(
        metrics.STEP,
        "step 1",
        0,
        1,
        {
            metrics.STEP_NUMBER: 1,
            metrics.STEP_STATE: "done",
            metrics.TASK: "task-1",
        },
    )
    trace.add(
        metrics.AGENT_TURN,
        "invoke_agent task-1",
        0,
        1,
        {
            metrics.TASK: "task-1",
            metrics.MODEL_TIER: "main",
            **metrics.token_attributes((100, 20, 50)),
        },
    )
    trace.save(tmp_path)
    assert main(["metrics", "--advice", "--project", str(tmp_path), "--json"]) == 0
    items = {
        item["kind"]: item for item in json.loads(capsys.readouterr().out)["advice"]
    }
    assert set(items) == {"light_model", "check_seconds", "slow_tests"}
    assert items["light_model"]["steps"] == 1
    assert items["light_model"]["main_turns"] == 1
    assert items["light_model"]["light_turns"] == 0
    assert items["light_model"]["suggest"] is True
    assert "1 to-do step ran" in items["light_model"]["text"]
    assert items["check_seconds"]["precheck_seconds"] == 2.0
    assert items["check_seconds"]["check_seconds"] == 5.0
    assert (
        "prechecks averaged 2.0s and scene tests 5.0s" in items["check_seconds"]["text"]
    )
    assert items["slow_tests"]["tests"] == []
    assert items["slow_tests"]["available"] is False
    assert "carry no per-test durations" in items["slow_tests"]["text"]
    assert main(["metrics", "--advice", "--project", str(tmp_path)]) == 0
    text = capsys.readouterr().out
    assert "set [agents] light_model = <name>" in text
    assert "consider [checks] check_seconds" in text
    assert "slowest test scripts cannot be named" in text


def test_advice_names_rules_that_send_changes_back(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    trace = metrics.Trace()
    trace.add(
        metrics.FINDINGS,
        "findings",
        0,
        1,
        {
            metrics.FOUND_BY: "reviewer",
            metrics.FINAL: False,
            metrics.RULES: "palette",
        },
    )
    trace.add(
        metrics.FINDINGS,
        "findings",
        0,
        1,
        {metrics.FOUND_BY: "checks", metrics.FINAL: True, metrics.RULES: "height"},
    )
    trace.save(tmp_path)
    assert main(["metrics", "--advice", "--project", str(tmp_path), "--json"]) == 0
    items = [
        item
        for item in json.loads(capsys.readouterr().out)["advice"]
        if item["kind"] == "rule"
    ]
    assert [item["kind"] for item in items] == ["rule", "rule"]
    assert items[0]["rule"] == "height"
    assert items[0]["sent_back"] == 0 and items[0]["final"] == 1
    assert "dropped 1 item" in items[0]["text"]
    assert items[1]["rule"] == "palette"
    assert "sent changes back 1 time" in items[1]["text"]


def test_advice_on_an_empty_project_says_nothing_points_to_a_setting(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["metrics", "--advice", "--project", str(tmp_path)]) == 0
    assert "points to a setting to change" in capsys.readouterr().out
    assert main(["metrics", "--advice", "--project", str(tmp_path), "--json"]) == 0
    assert json.loads(capsys.readouterr().out) == {"advice": []}


def _advice(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> dict[str, dict[str, Any]]:
    assert main(["metrics", "--advice", "--project", str(tmp_path), "--json"]) == 0
    return {
        item["kind"]: item for item in json.loads(capsys.readouterr().out)["advice"]
    }


def _routing_change(
    project: Path, tiers: list[str], *, continuations: int = 0
) -> None:
    """A to-do whose recorded turns ran at the given tiers, plus fix turns."""
    trace = metrics.Trace()
    trace.attributes[metrics.STEPS_MODE] = "one_by_one"
    trace.attributes[metrics.CONTINUATIONS] = continuations
    for number, tier in enumerate(tiers, 1):
        task = f"task-{number}"
        trace.add(
            metrics.STEP,
            f"step {number}",
            number * 10,
            number * 10 + 5,
            {
                metrics.STEP_NUMBER: number,
                metrics.STEP_STATE: "done",
                metrics.TASK: task,
            },
        )
        trace.add(
            metrics.AGENT_TURN,
            f"invoke_agent {task}",
            0,
            1,
            {
                metrics.TASK: task,
                metrics.MODEL_TIER: tier,
                **metrics.token_attributes((100, 20, 50)),
            },
        )
    trace.save(project)


def test_advice_checks_step_tier_when_a_set_light_model_never_runs(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / "joinery.toml").write_text('[agents]\nlight_model = "haiku"\n')
    _routing_change(tmp_path, ["main", "main"], continuations=1)
    item = _advice(tmp_path, capsys)["light_model"]
    assert item["configured"] is True
    assert (item["main_turns"], item["light_turns"]) == (2, 0)
    assert item["light_share"] == 0.0
    assert (item["steps"], item["fixes"]) == (2, 1)
    assert item["suggest"] is True
    assert "A light model is set but never used" in item["text"]
    assert "check step_tier" in item["text"]
    assert "2 routine steps and 1 fix turn" in item["text"]
    assert (tmp_path / "joinery.toml").read_text() == (
        '[agents]\nlight_model = "haiku"\n'
    )  # Advice never edits the project.


def test_advice_reports_the_light_share_when_light_turns_exist(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / "joinery.toml").write_text('[agents]\nlight_model = "haiku"\n')
    _routing_change(tmp_path, ["light", "main", "main"], continuations=1)
    item = _advice(tmp_path, capsys)["light_model"]
    assert (item["main_turns"], item["light_turns"]) == (2, 1)
    assert item["light_share"] == pytest.approx(1 / 3, abs=0.001)
    assert (item["steps"], item["fixes"]) == (3, 1)
    assert item["suggest"] is False
    assert "1 of 3 agent turns ran on the light model (33%)" in item["text"]
    assert "check step_tier" not in item["text"]


def test_a_project_with_no_steps_has_no_light_model_advice(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    trace = metrics.Trace()
    trace.add(
        metrics.AGENT_TURN,
        "invoke_agent lead",
        0,
        1,
        {metrics.MODEL_TIER: "main", **metrics.token_attributes((100, 20, 50))},
    )
    trace.save(tmp_path)
    assert "light_model" not in _advice(tmp_path, capsys)


def test_advice_names_the_slowest_recorded_test_scripts(
    tmp_path: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    trace = metrics.Trace()
    trace.add(
        metrics.CHECKS,
        "checks",
        0,
        5_000_000_000,
        {
            metrics.CHECK_INFO: (
                "res://tests/turtle.gd took 4.2 s of the 10 s limit; "
                "res://tests/mid.gd took 1.8 s of the 10 s limit; "
                "res://tests/quick.gd took 0.3 s of the 10 s limit."
            )
        },
    )
    trace.save(tmp_path)
    item = _advice(tmp_path, capsys)["slow_tests"]
    assert item["available"] is True
    assert [t["script"] for t in item["tests"]] == [
        "res://tests/turtle.gd",
        "res://tests/mid.gd",
        "res://tests/quick.gd",
    ]
    assert item["tests"][0]["seconds"] == 4.2
    assert "res://tests/turtle.gd (4.2 s)" in item["text"]
    assert "res://tests/quick.gd" in item["text"]
