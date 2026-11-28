"""The benchmark suite and its runner, with fake agents and a fake chat host."""

from __future__ import annotations

import asyncio
import subprocess
import sys
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import pytest

from bridge.protocol import Done, Message, Prompt, Usage
from bridge.turn_runner import run_turn
from joinery import benchmark
from joinery.gateway import ProjectGateway
from joinery.runner import Result
from joinery.timing import TurnTiming
from joinery.turn import TurnController
from tests.blueprints.godot_run import needs_godot
from tests.test_crew import FakeConnection, wire, write
from tests.test_review_agents import Author

KINDS = {
    "model edit",
    "new prop",
    "texture recolour",
    "sound",
    "animation tweak",
    "script fix",
    "blockout",
    "kit batch",
    "scene layout",
    "UI text",
    "make and place",
}


def test_the_suite_covers_the_typical_requests_on_the_testbed() -> None:
    suite = benchmark.load()
    assert {case.kind for case in suite.cases} == KINDS
    assert suite.project == (benchmark.ROOT / "testbed").resolve()
    assert (suite.project / "project.godot").is_file()
    assert suite.repeats >= 1
    for case in suite.cases:
        assert case.request and case.expect
    seeded = {case.id: case.seed for case in suite.cases if case.seed}
    assert set(seeded) == {
        "animation-tweak",
        "script-fix",
        "ui-text",
        "make-and-place",
    }
    script = seeded["script-fix"]["game/door_toggle.gd"]
    assert script.startswith("extends Node3D") and "\tis_open = true" in script
    kitchen = seeded["make-and-place"]["game/kitchen.tscn"]
    assert '[node name="Table" type="Node3D" parent="."]' in kitchen
    assert 'type="MeshInstance3D" parent="Table"' in kitchen, "a top to rest on"
    for scene in ("game/door_swing.tscn", "ui/hud.tscn", "game/kitchen.tscn"):
        text = next(s[scene] for s in seeded.values() if scene in s)
        assert text.startswith("[gd_scene")
    # What the unseeded cases change is in the testbed.
    for path in ("art/props/door.blend", "recipes/sfx_door.scd", "main.tscn"):
        assert (suite.project / path).is_file()


def test_a_seed_path_stays_inside_the_project(tmp_path: Path) -> None:
    suite = tmp_path / "suite.toml"
    suite.write_text(
        '[[case]]\nid = "a"\nkind = "k"\nrequest = "r"\n'
        '[case.seed]\n"../outside.gd" = "x"\n'
    )
    with pytest.raises(ValueError, match="relative"):
        benchmark.load(suite)


def test_each_run_starts_from_a_fresh_copy_with_its_seeds(tmp_path: Path) -> None:
    suite = benchmark.load()
    case = next(c for c in suite.cases if c.id == "ui-text")
    first = benchmark.prepare(suite, case, tmp_path)
    (first / ".joinery/metrics").mkdir(parents=True)
    (first / ".joinery/metrics/old.jsonl").write_text("{}\n")
    again = benchmark.prepare(suite, case, tmp_path)
    assert again == first and not (again / ".joinery").exists()
    assert 'text = "Press E to open"' in (again / "ui/hud.tscn").read_text()
    assert (again / "art/props/door.blend").is_file()


@pytest.fixture
def offline(monkeypatch: pytest.MonkeyPatch) -> None:
    """The testbed's apps and checks, faked: no worker, Docker or Godot runs."""
    monkeypatch.setattr("joinery.gateway.configured", lambda _: ([], []))
    monkeypatch.setattr("joinery.gateway.approved", lambda _project: True)
    monkeypatch.setattr("joinery.gateway.MCPConnection", FakeConnection)
    monkeypatch.setattr("joinery.submission.approved_in", lambda *_: True)
    monkeypatch.setattr("joinery.submission.check_assets", lambda *_: [])

    async def run_offline(*_a: Any, **_k: Any) -> Result:
        return Result(True, "", "", 0.0)

    monkeypatch.setattr("joinery.submission.run_offline", run_offline)


async def fake_agent(project: Path, case: benchmark.Case, pin: benchmark.Pin) -> None:
    """The fake agents the turn tests use: change the first expected file, submit,
    report usage; the change is accepted."""
    assert pin.agent == "codex" and pin.model == "m1"

    async def makes(lane: ProjectGateway) -> AsyncIterator[Any]:
        target = next(p for p in case.expect if not p.endswith("/"))
        await write(lane, "notes/" + Path(target).name + ".txt", case.request)
        assert lane.turn is not None
        await lane.turn.submit(case.kind)
        yield Usage(
            input_tokens=1000 + len(case.id), output_tokens=100, cached_tokens=400
        )
        yield Message(text="Done.")
        yield Done(ok=True)

    gateway = wire(ProjectGateway(project))
    controller = TurnController(gateway, lambda _e: None, pin.agent)
    try:
        await run_turn(
            controller,
            Author(gateway, [makes]),
            Prompt(text=case.request, project_dir=str(project)),
            lambda _e: None,
            TurnTiming(),
        )
        await controller.decide(controller.review_id, True)
    finally:
        await gateway.close()


def test_the_runner_reports_medians_from_each_runs_recorded_cost(
    tmp_path: Path, offline: None
) -> None:
    suite = benchmark.load()
    report = asyncio.run(
        benchmark.run(
            suite,
            fake_agent,
            tmp_path,
            pin=benchmark.Pin("codex", "m1"),
            repeats=2,
            only=("ui-text", "sound"),
        )
    )
    assert [c["id"] for c in report["cases"]] == ["sound", "ui-text"]
    sound = report["cases"][0]
    assert len(sound["runs"]) == 2
    run = sound["runs"][0]
    assert run["changes"] == 1 and run["outcome"] == "accepted"
    assert run["tokens"] == {"input": 1005, "output": 100, "cached": 400}
    assert run["rounds"] == {"agent_turns": 1, "send_backs": 0}
    assert sound["median"]["input_tokens"] == 1005
    assert report["median"]["runs"] == 4
    assert report["median"]["input_tokens"] == 1006
    assert report["agent"] == "codex" and report["model"] == "m1"
    text = benchmark.render(report)
    assert "| sound | sound | 2 |" in text and "| **all** |" in text
    assert "codex / m1" in text


def test_a_failed_run_is_reported_not_hidden(tmp_path: Path) -> None:
    async def breaks(_p: Path, _c: benchmark.Case, _pin: benchmark.Pin) -> None:
        raise RuntimeError("The agent didn't connect.")

    suite = benchmark.load()
    report = asyncio.run(
        benchmark.run(suite, breaks, tmp_path, repeats=1, only=("sound",))
    )
    assert report["cases"][0]["median"] == {"runs": 0}
    assert "- sound: The agent didn't connect." in benchmark.render(report)


FAKE_HOST = """
import json, sys
def say(event):
    print(json.dumps(event), flush=True)
say({"kind": "connection", "state": "connected"})
prompt = json.loads(sys.stdin.readline())
assert prompt["kind"] == "prompt", prompt
say({"kind": "editor_action", "request_id": "r1", "payload": {}})
answer = json.loads(sys.stdin.readline())
say({"kind": "file_preview", "transaction_id": "tx1"})
say({"kind": "timing", "outcome": "done"})
decision = json.loads(sys.stdin.readline())
with open(sys.argv[1], "w") as out:
    json.dump({"prompt": prompt, "answer": answer, "decision": decision}, out)
say({"kind": "file_decision", "transaction_id": "tx1", "accepted": True})
sys.stdin.readline()
"""


def test_the_live_driver_speaks_the_chat_hosts_protocol(tmp_path: Path) -> None:
    """With a stand-in host: the request goes with the pinned model, a live edit is
    refused (no editor), and the change is accepted when the turn ends."""
    import json

    host = tmp_path / "host.py"
    host.write_text(FAKE_HOST)
    seen = tmp_path / "seen.json"
    driver = benchmark.LiveDriver(
        timeout=30, command=lambda _p, _pin: [sys.executable, str(host), str(seen)]
    )
    case = benchmark.Case("ui-text", "UI text", "Change the prompt.")
    asyncio.run(driver(tmp_path, case, benchmark.Pin("claude", "m-pinned", "high")))
    got = json.loads(seen.read_text())
    assert got["prompt"]["text"] == "Change the prompt."
    assert got["prompt"]["selection"] == {
        "mode": "auto",
        "model": "m-pinned",
        "effort": "high",
    }
    assert got["answer"]["kind"] == "editor_result"
    assert got["answer"]["result"]["success"] is False
    assert got["decision"] == {
        "kind": "decision",
        "transaction_id": "tx1",
        "accept": True,
    }
    with pytest.raises(ValueError, match="agent"):
        asyncio.run(driver(tmp_path, case, benchmark.Pin("")))


def test_the_eval_runner_runs_nothing_without_live(
    capsys: pytest.CaptureFixture[str],
) -> None:
    sys.path.insert(0, str(benchmark.ROOT / "evals"))
    try:
        import run as evals_run  # type: ignore[import-not-found]
    finally:
        sys.path.remove(str(benchmark.ROOT / "evals"))
    assert evals_run.main(["--suite", "benchmark"]) == 0
    out = capsys.readouterr().out
    assert "script-fix" in out and "Nothing was run" in out
    assert evals_run.main(["--suite", "benchmark", "--live"]) == 2


@needs_godot
def test_benchmark_grades_the_requested_behavior(tmp_path: Path) -> None:
    variants = iter(["true", "false", "not is_open"])

    async def toggles(project: Path, case: benchmark.Case, _pin: benchmark.Pin) -> None:
        script = project / "game/door_toggle.gd"
        script.write_text(
            script.read_text().replace("is_open = true", f"is_open = {next(variants)}")
        )

    report = asyncio.run(
        benchmark.run(
            benchmark.load(), toggles, tmp_path, repeats=3, only=("script-fix",)
        )
    )
    original, stuck_closed, fixed = [run["grade"] for run in report["cases"][0]["runs"]]
    assert [grade["status"] for grade in (original, stuck_closed, fixed)] == [
        "fail",
        "fail",
        "pass",
    ]
    assert "second interaction" in original["detail"]
    assert original["checks"]["preserved"]["passed"]
    assert stuck_closed["checks"]["requested"]["passed"]
    assert not stuck_closed["checks"]["preserved"]["passed"]
    assert "first interaction" in stuck_closed["detail"]
    assert report["quality"]["passed"] == 1 and report["quality"]["graded"] == 3
    assert report["quality"]["preserved"] == 2
    assert report["quality"]["median_pass_ms"] is not None
    assert "1 / 3 | 2 / 3" in benchmark.render(report)


# --- Whole-session A/B ----------------------------------------------------------------


def test_the_offline_worker_runs_a_recorded_path_without_a_provider(
    tmp_path: Path,
) -> None:
    """The scripted worker runs the real harness (tool call, precheck, check, submit)
    with faked tools, so it reports real spans and no token is spent."""
    suite = benchmark.load()
    case = next(c for c in suite.cases if c.id == "ui-text")
    script = tmp_path / "worker.py"
    script.write_text(benchmark.SCRIPTED_WORKER, encoding="utf-8")
    project = benchmark.prepare(suite, case, tmp_path)
    result = benchmark._probe(
        benchmark.ROOT,
        "working tree",
        project,
        case,
        benchmark.Pin("codex", ""),
        script,
        live=False,
        folder=tmp_path / "live",
    )
    assert "error" not in result, result
    assert result["case_id"] == "ui-text" and result["changes"] == 1
    assert result["tool_calls"] >= 1
    assert result["checks"] >= 1 and result["prechecks"] >= 1
    assert result["agent_turns"] >= 1
    assert result["tokens"] == {"input": 1200, "output": 150, "cached": 400}
    # The one tool call wrote into the scratch copy, never the project it came from.
    assert (project / "notes/bench.txt").read_text().strip() == case.request
    assert not (suite.project / "notes/bench.txt").exists()


def test_the_ab_runner_mounts_and_removes_the_worktree(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    git_calls: list[tuple[str, ...]] = []
    probes: list[str] = []

    def fake_git(*args: str, **_k: Any) -> subprocess.CompletedProcess[str]:
        git_calls.append(args)
        code = 1 if args[0] == "rev-parse" and "bad" in args[-1] else 0
        return subprocess.CompletedProcess(args, code, "abc123\n" if code == 0 else "", "")

    def fake_probe(
        code: Path,
        version: str,
        project: Path,
        case: benchmark.Case,
        pin: benchmark.Pin,
        script: Path,
        *,
        live: bool,
        folder: Path,
    ) -> dict[str, Any]:
        assert not live and script.is_file()
        probes.append(version)
        amount = 100 if version == "before" else 80
        return {
            "version": version,
            "case_id": case.id,
            "total_ms": amount,
            "wall_ms": amount * 2,
            "tokens": {"input": 1000, "output": 100, "cached": 400},
            "tool_calls": 2,
            "prechecks": 1,
            "checks": 1,
            "precheck_ms": 20,
            "check_ms": 10,
            "agent_turns": 1,
        }

    monkeypatch.setattr(benchmark, "_git", fake_git)
    monkeypatch.setattr(benchmark, "_probe", fake_probe)
    report = benchmark.bench_ab(
        "abc123", cases=("sound",), pin=benchmark.Pin("codex", "m1"), repeats=2
    )
    assert report["before"] == "abc123" and report["mode"] == "scripted"
    assert probes == ["before", "working tree"] * 2
    added = [c for c in git_calls if c[0] == "worktree" and c[1] == "add"]
    removed = [c for c in git_calls if c[0] == "worktree" and c[1] == "remove"]
    assert len(added) == len(removed) == 1
    assert "abc123" in added[0] and "--force" in removed[0]
    case_row = report["cases"][0]
    assert case_row["id"] == "sound"
    assert case_row["before"]["total_ms"] == 100
    assert case_row["after"]["total_ms"] == 80
    assert case_row["delta"]["total_ms"] == -20
    assert case_row["delta"]["input_tokens"] == 0


def test_the_ab_runner_removes_the_worktree_even_when_a_side_fails(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    git_calls: list[tuple[str, ...]] = []

    def fake_git(*args: str, **_k: Any) -> subprocess.CompletedProcess[str]:
        git_calls.append(args)
        return subprocess.CompletedProcess(args, 0, "abc123\n", "")

    def broken_probe(*_a: Any, **_k: Any) -> dict[str, Any]:
        raise RuntimeError("the worker crashed")

    monkeypatch.setattr(benchmark, "_git", fake_git)
    monkeypatch.setattr(benchmark, "_probe", broken_probe)
    with pytest.raises(RuntimeError, match="worker crashed"):
        benchmark.bench_ab("abc123", cases=("sound",))
    assert git_calls[-1][:2] == ("worktree", "remove")


def test_the_ab_runner_refuses_a_bad_commit_or_an_unavailable_live_agent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def bad_commit(*args: str, **_k: Any) -> subprocess.CompletedProcess[str]:
        return subprocess.CompletedProcess(args, 128, "", "fatal: bad revision")

    monkeypatch.setattr(benchmark, "_git", bad_commit)
    with pytest.raises(ValueError, match="Not a commit"):
        benchmark.bench_ab("not-a-commit", cases=("sound",))
    with pytest.raises(ValueError, match="not available"):
        benchmark.bench_ab(
            "abc123", cases=("sound",), pin=benchmark.Pin("nobody"), live=True
        )
    with pytest.raises(ValueError, match="--agent"):
        benchmark.bench_ab("abc123", cases=("sound",), live=True)


def test_the_ab_report_shows_both_sides_the_delta_and_missing_tokens() -> None:
    def side(total: float, tokens: dict[str, int] | None) -> dict[str, Any]:
        return {
            "runs": 1,
            "wall_ms": total * 2,
            "total_ms": total,
            "input_tokens": None if tokens is None else tokens["input"],
            "cached_tokens": None if tokens is None else tokens["cached"],
            "output_tokens": None if tokens is None else tokens["output"],
            "tool_calls": 2,
            "prechecks": 1,
            "checks": 1,
            "precheck_ms": 20,
            "check_ms": 10,
            "agent_turns": 1,
        }

    report: dict[str, Any] = {
        "before": "abc123",
        "after": "working tree",
        "mode": "scripted",
        "agent": "codex",
        "model": "m1",
        "repeats": 1,
        "cases": [
            {
                "id": "sound",
                "kind": "sound",
                "before": side(100.0, {"input": 1000, "cached": 400, "output": 100}),
                "after": side(80.0, None),
                "delta": benchmark.delta(
                    side(100.0, {"input": 1000, "cached": 400, "output": 100}),
                    side(80.0, None),
                ),
            }
        ],
    }
    text = benchmark.render_ab(report)
    assert "# Whole-session benchmark: sound" in text
    assert "Scripted (no tokens)" in text and "codex / m1" in text
    assert "| sound | before | 1 | 200 | 100 |" in text
    assert "| sound | after | 1 | 160 | 80 |" in text
    assert "n/a" in text, "unreported tokens read n/a, not zero"
    assert "| case | wall time (ms) Δ |" in text
    assert "| sound | -40 | -20 |" in text
    assert "negative means the working tree is cheaper" in text

    report["cases"][0]["after"]["error"] = "the worker crashed"
    assert "sound (after): the worker crashed" in benchmark.render_ab(report)
