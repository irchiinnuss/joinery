"""A fixed set of typical requests, run on a copy of the testbed, to compare harness
changes by median time, tokens and rounds (ADR 0054).

The suite is a TOML file (``evals/benchmark.toml``); each case is one user
request with optional seed files written into the copy first (a script with a
bug to fix, a HUD label to reword). A *driver* runs one request in a prepared
project; every run is measured by the change metrics the chat host already
records (``joinery.metrics``), so the benchmark and a real session read the
same numbers. :class:`LiveDriver` runs the real chat host with a pinned agent
and model; tests run fake agents through the same turn instead.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import statistics
import subprocess
import sys
import tempfile
import time
import tomllib
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

from joinery import benchmark_grade, headless, metrics
from joinery.wiring import write_agent_wiring

#: The agent and model every run uses, so runs compare.
Pin = headless.Pin

ROOT = Path(__file__).resolve().parent.parent
SUITE = ROOT / "evals/benchmark.toml"
#: Never copied into a run's project: caches and earlier runs' records.
SKIP = shutil.ignore_patterns(".godot", ".joinery", "__pycache__")


@dataclass(frozen=True)
class Case:
    id: str
    kind: str
    request: str
    #: Files written into the copy before the request: {project path: text}.
    seed: dict[str, str] = field(default_factory=dict)
    #: Project paths a good change is expected to touch (for the reader, not scored).
    expect: tuple[str, ...] = ()


@dataclass(frozen=True)
class Suite:
    name: str
    project: Path
    repeats: int
    pin: Pin
    cases: tuple[Case, ...]


def _relative(path: str) -> str:
    candidate = Path(path)
    if candidate.is_absolute() or ".." in candidate.parts or not candidate.parts:
        raise ValueError(f"A seed path is relative to the project: {path}")
    return candidate.as_posix()


def load(path: Path = SUITE) -> Suite:
    raw = tomllib.loads(path.read_text(encoding="utf-8"))
    head = raw.get("suite", {})
    pin = raw.get("pin", {})
    cases: list[Case] = []
    for entry in raw.get("case", []):
        seed = entry.get("seed", {})
        cases.append(
            Case(
                id=str(entry["id"]),
                kind=str(entry["kind"]),
                request=str(entry["request"]).strip(),
                seed={_relative(str(k)): str(v) for k, v in seed.items()},
                expect=tuple(str(p) for p in entry.get("expect", [])),
            )
        )
    ids = [case.id for case in cases]
    if len(set(ids)) != len(ids):
        raise ValueError("Each benchmark case needs its own id.")
    return Suite(
        name=str(head.get("name", path.stem)),
        project=(path.parent / str(head.get("project", "../testbed"))).resolve(),
        repeats=max(int(head.get("repeats", 1)), 1),
        pin=Pin(
            agent=str(pin.get("agent", "")),
            model=str(pin.get("model", "")),
            effort=str(pin.get("effort", "")),
        ),
        cases=tuple(cases),
    )


def prepare(suite: Suite, case: Case, folder: Path) -> Path:
    """A fresh copy of the suite's project with the case's seed files in it."""
    target = folder / case.id
    if target.exists():
        shutil.rmtree(target)
    shutil.copytree(suite.project, target, ignore=SKIP)
    for relative, text in case.seed.items():
        path = target / relative
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")
    return target


Driver = Callable[[Path, Case, Pin], Awaitable[None]]


def measured(project: Path) -> dict[str, Any]:
    """One run's cost: every change its request made, added up."""
    found = metrics.changes(project)
    reported = [c["tokens"] for c in found if c["tokens"] is not None]
    return {
        "changes": len(found),
        "total_ms": sum(c["total_ms"] for c in found),
        "tokens": {
            "input": sum(t["input"] for t in reported),
            "output": sum(t["output"] for t in reported),
            "cached": sum(t["cached"] for t in reported),
        }
        if reported
        else None,
        "rounds": {
            "agent_turns": sum(c["rounds"]["agent_turns"] for c in found),
            "send_backs": sum(c["rounds"]["send_backs"] for c in found),
        },
        "tool_calls": sum(c["counts"].get(metrics.TOOL, 0) for c in found),
        "spans": {
            "prechecks": sum(c["counts"].get(metrics.PRECHECK, 0) for c in found),
            "checks": sum(c["counts"].get(metrics.CHECKS, 0) for c in found),
            "precheck_ms": sum(
                c["by_kind_ms"].get(metrics.PRECHECK, 0) for c in found
            ),
            "check_ms": sum(c["by_kind_ms"].get(metrics.CHECKS, 0) for c in found),
        },
        "outcome": ",".join(c["decision"] or c["outcome"] for c in found),
    }


async def run(
    suite: Suite,
    driver: Driver,
    folder: Path,
    *,
    pin: Pin | None = None,
    repeats: int = 0,
    only: tuple[str, ...] = (),
) -> dict[str, Any]:
    """Run every case ``repeats`` times; returns each case's runs and medians."""
    chosen = pin or suite.pin
    times = repeats or suite.repeats
    report: dict[str, Any] = {
        "suite": suite.name,
        "agent": chosen.agent,
        "model": chosen.model,
        "effort": chosen.effort,
        "repeats": times,
        "cases": [],
    }
    for case in suite.cases:
        if only and case.id not in only:
            continue
        runs = []
        for _ in range(times):
            project = prepare(suite, case, folder)
            started = time.monotonic()
            try:
                await driver(project, case, chosen)
                elapsed_ms = (time.monotonic() - started) * 1000
                row = measured(project)
                if case.id in benchmark_grade.GRADED:
                    row["grade"] = await asyncio.to_thread(
                        benchmark_grade.grade, project, case.id
                    )
                    row["elapsed_ms"] = elapsed_ms
                runs.append(row)
            except (OSError, RuntimeError, ValueError) as exc:
                row = {"error": str(exc) or type(exc).__name__}
                if case.id in benchmark_grade.GRADED:
                    row["grade"] = {"status": "error", "detail": row["error"]}
                runs.append(row)
        good = [r for r in runs if "error" not in r]
        report["cases"].append(
            {
                "id": case.id,
                "kind": case.kind,
                "runs": runs,
                "median": medians(good),
                "quality": quality(runs),
            }
        )
    report["median"] = medians(
        [r for c in report["cases"] for r in c["runs"] if "error" not in r]
    )
    report["quality"] = quality([r for c in report["cases"] for r in c["runs"]])
    return report


def quality(runs: list[dict[str, Any]]) -> dict[str, Any]:
    graded = [r for r in runs if "grade" in r]
    passed = [r["elapsed_ms"] for r in graded if r["grade"]["status"] == "pass"]
    return {
        "passed": len(passed),
        "graded": len(graded),
        "preserved": sum(
            bool(r["grade"].get("checks", {}).get("preserved", {}).get("passed"))
            for r in graded
        ),
        "errors": sum(r["grade"]["status"] == "error" for r in graded),
        "median_pass_ms": statistics.median(passed) if passed else None,
    }


def medians(runs: list[dict[str, Any]]) -> dict[str, Any]:
    if not runs:
        return {"runs": 0}
    tokens = [r["tokens"] for r in runs if r["tokens"] is not None]

    def middle(values: list[float]) -> float:
        return round(statistics.median(values), 1)

    return {
        "runs": len(runs),
        "total_ms": middle([r["total_ms"] for r in runs]),
        "input_tokens": middle([t["input"] for t in tokens]) if tokens else None,
        "output_tokens": middle([t["output"] for t in tokens]) if tokens else None,
        "cached_tokens": middle([t["cached"] for t in tokens]) if tokens else None,
        "agent_turns": middle([r["rounds"]["agent_turns"] for r in runs]),
        "send_backs": middle([r["rounds"]["send_backs"] for r in runs]),
    }


def render(report: dict[str, Any]) -> str:
    """The report as a Markdown table, for ``evals/results/<name>.md``."""

    def cell(value: Any, scale: float = 1.0, unit: str = "") -> str:
        if value is None:
            return "n/a"
        return f"{value / scale:.1f}{unit}" if scale != 1.0 else f"{value:g}{unit}"

    pin = report["agent"] + (f" / {report['model']}" if report["model"] else "")
    lines = [
        f"# {report['suite']}: {pin}, {report['repeats']} run(s) per case",
        "",
        "| case | kind | runs | median time | input tokens | cached | output | agent turns | send-backs |",
        "|---|---|---|---|---|---|---|---|---|",
    ]
    rows = [(c["id"], c["kind"], c["median"]) for c in report["cases"]]
    rows.append(("**all**", "", report["median"]))
    for case_id, kind, m in rows:
        if not m.get("runs"):
            lines.append(f"| {case_id} | {kind} | 0 | | | | | | |")
            continue
        lines.append(
            f"| {case_id} | {kind} | {m['runs']} | {cell(m['total_ms'], 1000, ' s')}"
            f" | {cell(m['input_tokens'])} | {cell(m['cached_tokens'])}"
            f" | {cell(m['output_tokens'])} | {cell(m['agent_turns'])}"
            f" | {cell(m['send_backs'])} |"
        )
    if report["quality"]["graded"]:
        lines += [
            "",
            "| case | passing / attempted | preserved / attempted | run errors | median time to passing change |",
            "|---|---|---|---|---|",
        ]
        for name, score in [(c["id"], c["quality"]) for c in report["cases"]] + [
            ("**all graded**", report["quality"])
        ]:
            if score["graded"]:
                lines.append(
                    f"| {name} | {score['passed']} / {score['graded']}"
                    f" | {score['preserved']} / {score['graded']} | {score['errors']}"
                    f" | {cell(score['median_pass_ms'], 1000, ' s')} |"
                )
        findings = []
        for case in report["cases"]:
            for index, run in enumerate(case["runs"], 1):
                grade = run.get("grade")
                if grade and grade["status"] != "pass" and "error" not in run:
                    detail = " ".join(grade["detail"].splitlines())
                    findings.append(
                        f"- {case['id']} run {index} ({grade['status']}) — {detail}"
                    )
        if findings:
            lines.extend(["", *findings])
    errors = [
        f"- {c['id']}: {r['error']}"
        for c in report["cases"]
        for r in c["runs"]
        if "error" in r
    ]
    if errors:
        lines += ["", "Failed runs:", *errors]
    return "\n".join(lines) + "\n"


def chat_command(project: Path, pin: Pin) -> list[str]:
    """The chat host the editor runs, for ``project`` with the pinned agent. A
    benchmark accepts each change, so nothing is kept waiting for review."""
    return headless.chat_command(project, pin, keep_reviews=False)


class LiveDriver:
    """Runs one request through the real chat host (``joinery chat``) with the pinned
    agent and model, accepting the change it puts in review (``joinery.headless``,
    the driver ``joinery run`` uses, without the accept).

    There is no editor in a benchmark run: a live scene edit is answered as
    failed, so the agent stages saved files instead. This spends the agent's
    real tokens; run it only on purpose.
    """

    def __init__(
        self,
        timeout: float = 900,
        command: Callable[[Path, Pin], list[str]] | None = None,
    ) -> None:
        self.timeout = timeout
        self.command = command or chat_command

    async def __call__(self, project: Path, case: Case, pin: Pin) -> None:
        if not pin.agent:
            raise ValueError("Pin an agent (--agent) for a live run.")
        write_agent_wiring(project)
        outcome = await headless.drive(
            self.command(project, pin),
            [headless.prompt_message(case.request, pin)],
            accept=True,
            timeout=self.timeout,
        )
        if outcome.error:
            raise RuntimeError(outcome.error)


# --- Whole-session A/B ---------------------------------------------------------------
#
# The two sides must run identical measurement code: only the ``joinery`` on
# PYTHONPATH changes. So the worker is a string, written to a scratch file and run
# under each code tree — the same shape as ``evals/harness_ab.py``. The offline
# worker drives the real turn controller with one recorded tool-call path and faked
# tools; the live worker drives ``benchmark.LiveDriver`` (a real provider).

SCRIPTED_WORKER = r'''
"""One scripted benchmark session, running under the joinery on PYTHONPATH."""
import asyncio
import json
import sys
import time
from pathlib import Path
from unittest.mock import patch

from bridge.protocol import Done, Message, Prompt, Usage
from bridge.turn_runner import run_turn
from joinery import metrics
from joinery.gateway import ProjectGateway
from joinery.mcp_runtime import ServerSpec
from joinery.runner import Result
from joinery.timing import TurnTiming
from joinery.turn import TurnController
from mcp.types import CallToolResult, TextContent

version, project_text, case_text, pin_text = sys.argv[1:5]
project = Path(project_text)
case = json.loads(case_text)
pin = json.loads(pin_text)


class FakeConnection:
    """The one tool the recorded path calls: write a note into the scratch copy."""

    def __init__(self, spec, _project):
        self.spec = spec
        self.tools = {"write": object()}

    async def connect(self, timeout=0):
        return None

    async def call(self, tool, arguments, timeout=0):
        target = Path(arguments["path"])
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(arguments["text"], encoding="utf-8")
        return CallToolResult(content=[TextContent(type="text", text="ok")])

    async def close(self):
        return None


class Author:
    """A provider that plays one recorded turn on the gateway it is given."""

    def __init__(self, gateway, steps):
        self.gateway = gateway
        self.steps = steps

    async def send(self, prompt):
        step = self.steps.pop(0)
        async for event in step(self.gateway):
            yield event

    def editor_result(self, _id, _result):
        return None


async def offline(_argv, _root, *_a, **_k):
    return Result(True, "", "", 0.0)


def measured():
    found = metrics.changes(project)
    reported = [c["tokens"] for c in found if c["tokens"] is not None]
    counts = [c["counts"] for c in found]
    times = [c["by_kind_ms"] for c in found]
    return {
        "version": version,
        "case_id": case["id"],
        "changes": len(found),
        "total_ms": sum(c["total_ms"] for c in found),
        "tokens": {
            "input": sum(t["input"] for t in reported),
            "output": sum(t["output"] for t in reported),
            "cached": sum(t["cached"] for t in reported),
        } if reported else None,
        "tool_calls": sum(c.get(metrics.TOOL, 0) for c in counts),
        "prechecks": sum(c.get(metrics.PRECHECK, 0) for c in counts),
        "checks": sum(c.get(metrics.CHECKS, 0) for c in counts),
        "precheck_ms": sum(t.get(metrics.PRECHECK, 0) for t in times),
        "check_ms": sum(t.get(metrics.CHECKS, 0) for t in times),
        "agent_turns": sum(c["rounds"]["agent_turns"] for c in found),
    }


async def main():
    # No worker, Docker, Godot or asset check runs: only Joinery's own harness cost.
    with (
        patch("joinery.gateway.configured", lambda _: ([], [])),
        patch("joinery.gateway.approved", lambda _p: True),
        patch("joinery.gateway.MCPConnection", FakeConnection),
        patch("joinery.submission.approved_in", lambda *_: True),
        patch("joinery.submission.check_assets", lambda *_: []),
        patch("joinery.submission.run_offline", offline),
    ):
        gateway = ProjectGateway(project)

        async def connection(server):
            spec = ServerSpec(name=server, command="unused", source="first-party")
            return FakeConnection(spec, project)

        gateway.connection = connection  # type: ignore[method-assign]
        controller = TurnController(gateway, lambda _e: None, pin["agent"])

        async def recorded(lane):
            # The deterministic tool-call path: write, precheck, submit, usage, done.
            await lane.call(
                "joinery-sound",
                "write",
                {
                    "path": str(project / "notes" / "bench.txt"),
                    "text": case["request"] + "\n",
                },
            )
            checked = await lane.turn.precheck()
            assert checked.get("next") != "conflict", checked
            submitted = await lane.turn.submit(case["kind"])
            assert submitted.status == "in_review", submitted
            yield Usage(input_tokens=1200, output_tokens=150, cached_tokens=400)
            yield Message(text="Done.")
            yield Done(ok=True)

        try:
            await run_turn(
                controller,
                Author(gateway, [recorded]),
                Prompt(text=case["request"], project_dir=str(project)),
                lambda _e: None,
                TurnTiming(),
            )
            await controller.decide(controller.review_id, True)
        finally:
            await gateway.close()
    return measured()


started = time.monotonic()
try:
    result = asyncio.run(main())
except BaseException as exc:
    result = {
        "version": version,
        "case_id": case["id"],
        "error": str(exc) or type(exc).__name__,
    }
result["wall_ms"] = round((time.monotonic() - started) * 1000, 1)
print("RESULT " + json.dumps(result))
'''

LIVE_WORKER = r'''
"""One live (token-spending) benchmark session under the joinery on PYTHONPATH."""
import asyncio
import json
import sys
import time
from pathlib import Path

from joinery import benchmark

version, project_text, case_text, pin_text, folder_text = sys.argv[1:6]
case_data, pin_data = json.loads(case_text), json.loads(pin_text)
case = benchmark.Case(case_data["id"], case_data["kind"], case_data["request"])
pin = benchmark.Pin(pin_data["agent"], pin_data["model"], pin_data.get("effort", ""))
suite = benchmark.Suite(
    "bench", Path(project_text), 1, pin, (case,)
)

started = time.monotonic()
try:
    report = asyncio.run(
        benchmark.run(
            suite, benchmark.LiveDriver(), Path(folder_text), pin=pin, repeats=1
        )
    )
    runs = report["cases"][0]["runs"]
    row = runs[0]
    spans = row.get("spans", {})
    result = {
        "version": version,
        "case_id": case.id,
        "total_ms": row.get("total_ms"),
        "tokens": row.get("tokens"),
        "tool_calls": row.get("tool_calls"),
        "prechecks": spans.get("prechecks"),
        "checks": spans.get("checks"),
        "precheck_ms": spans.get("precheck_ms"),
        "check_ms": spans.get("check_ms"),
        "agent_turns": row.get("rounds", {}).get("agent_turns"),
    }
    if "error" in row:
        result["error"] = row["error"]
except BaseException as exc:
    result = {
        "version": version,
        "case_id": case.id,
        "error": str(exc) or type(exc).__name__,
    }
result["wall_ms"] = round((time.monotonic() - started) * 1000, 1)
print("RESULT " + json.dumps(result))
'''


#: Measures shown in the A/B report, in order. ``(key, label)``.
MEASURES = (
    ("wall_ms", "wall time (ms)"),
    ("total_ms", "traced time (ms)"),
    ("input_tokens", "input tokens"),
    ("cached_tokens", "cached tokens"),
    ("output_tokens", "output tokens"),
    ("tool_calls", "tool calls"),
    ("prechecks", "prechecks"),
    ("checks", "checks"),
    ("precheck_ms", "precheck ms"),
    ("check_ms", "check ms"),
    ("agent_turns", "agent turns"),
)


def _git(*args: str, cwd: Path = ROOT, check: bool = True) -> subprocess.CompletedProcess[str]:
    """A git command, with output captured so errors can be reported plainly."""
    return subprocess.run(
        ["git", *args], cwd=cwd, check=check, capture_output=True, text=True
    )


def resolve_commit(ref: str) -> str:
    """The full commit a ref names; a clear error when it is not a commit here."""
    got = _git("rev-parse", "--verify", "--quiet", f"{ref}^{{commit}}", check=False)
    if got.returncode != 0:
        raise ValueError(f"Not a commit in this repository: {ref}")
    return got.stdout.strip()


def _probe(
    code: Path,
    version: str,
    project: Path,
    case: Case,
    pin: Pin,
    script: Path,
    *,
    live: bool,
    folder: Path,
) -> dict[str, Any]:
    """Run one worker under ``code`` and read its RESULT line."""
    argv = [
        sys.executable,
        str(script),
        version,
        str(project),
        json.dumps(
            {"id": case.id, "kind": case.kind, "request": case.request}
        ),
        json.dumps({"agent": pin.agent, "model": pin.model, "effort": pin.effort}),
    ]
    if live:
        argv.append(str(folder))
    got = subprocess.run(
        argv,
        check=False,
        capture_output=True,
        text=True,
        cwd=code,
        env={**os.environ, "PYTHONPATH": str(code)},
    )
    for line in got.stdout.splitlines():
        if line.startswith("RESULT "):
            result: dict[str, Any] = json.loads(line.removeprefix("RESULT "))
            if got.returncode != 0 and "error" not in result:
                tail = got.stderr.strip().splitlines() or [f"exit {got.returncode}"]
                result["error"] = tail[-1]
            return result
    raise RuntimeError(
        f"The benchmark worker did not report in {code}:\n{got.stdout}\n{got.stderr}"
    )


def aggregate(runs: list[dict[str, Any]]) -> dict[str, Any]:
    """Median of each measure across one side's runs."""
    good = [r for r in runs if "error" not in r]
    if not good:
        return {
            "runs": 0,
            **{key: None for key, _ in MEASURES},
            "error": "; ".join(str(r.get("error", "")) for r in runs),
        }

    def middle(values: list[float]) -> float:
        return round(statistics.median(values), 1)

    row: dict[str, Any] = {"runs": len(good)}
    for key, _ in MEASURES:
        values = [r[key] for r in good if r.get(key) is not None]
        row[key] = middle(values) if values else None
    tokens = [r["tokens"] for r in good if r.get("tokens")]
    for name in ("input", "cached", "output"):
        values = [t[name] for t in tokens]
        row[f"{name}_tokens"] = middle(values) if values else None
    return row


def delta(before: dict[str, Any], after: dict[str, Any]) -> dict[str, Any]:
    """After minus before: negative means the working tree is cheaper."""
    out: dict[str, Any] = {}
    for key, _ in MEASURES:
        old, new = before.get(key), after.get(key)
        out[key] = None if old is None or new is None else round(new - old, 1)
    return out


def bench_ab(
    before: str,
    *,
    cases: tuple[str, ...] = (),
    pin: Pin | None = None,
    live: bool = False,
    repeats: int = 1,
    suite: Suite | None = None,
    code: Path = ROOT,
) -> dict[str, Any]:
    """Run the same pinned case(s) on ``before`` and on the current checkout.

    The earlier commit is mounted in a temporary worktree, removed in ``finally``.
    Every write goes to scratch project copies; neither the game project nor the
    repo source is touched. No agent runs unless ``live`` is set.
    """
    suite = suite or load()
    chosen = pin or suite.pin
    if not live and not chosen.agent:
        # A label for the scripted turn's spans, not a provider to connect to.
        chosen = Pin("codex", chosen.model, chosen.effort)
    wanted = cases or tuple(c.id for c in suite.cases)
    known = {c.id for c in suite.cases}
    unknown = [c for c in wanted if c not in known]
    if unknown:
        raise ValueError(f"Unknown benchmark case(s): {', '.join(unknown)}")
    if live and not chosen.agent:
        raise ValueError("Pin an agent with --agent for a live run.")
    if live:
        from joinery.agents import all_agents

        allowed = {a.id for a in all_agents()}
        if chosen.agent not in allowed:
            raise ValueError(
                f"Agent {chosen.agent!r} is not available; choose one of "
                + ", ".join(sorted(allowed))
            )
    commit = resolve_commit(before)
    selected = tuple(c for c in suite.cases if c.id in wanted)
    times = max(int(repeats), 1)
    worker = LIVE_WORKER if live else SCRIPTED_WORKER

    with tempfile.TemporaryDirectory(prefix="joinery-bench-") as folder_text:
        work = Path(folder_text)
        script = work / "worker.py"
        script.write_text(worker, encoding="utf-8")
        old_code = work / "before"
        _git("worktree", "add", "--detach", str(old_code), commit)
        try:
            rows: list[dict[str, Any]] = []
            for case in selected:
                older: list[dict[str, Any]] = []
                newer: list[dict[str, Any]] = []
                for index in range(times):
                    # A live worker prepares its own copy; the scripted one needs
                    # the scratch copy the orchestrator makes here.
                    old_project = (
                        suite.project
                        if live
                        else prepare(suite, case, work / f"before-{index}")
                    )
                    new_project = (
                        suite.project
                        if live
                        else prepare(suite, case, work / f"after-{index}")
                    )
                    older.append(
                        _probe(
                            old_code,
                            "before",
                            old_project,
                            case,
                            chosen,
                            script,
                            live=live,
                            folder=work / f"live-before-{index}",
                        )
                    )
                    newer.append(
                        _probe(
                            code,
                            "working tree",
                            new_project,
                            case,
                            chosen,
                            script,
                            live=live,
                            folder=work / f"live-after-{index}",
                        )
                    )
                earlier, current = aggregate(older), aggregate(newer)
                rows.append(
                    {
                        "id": case.id,
                        "kind": case.kind,
                        "before": earlier,
                        "after": current,
                        "delta": delta(earlier, current),
                    }
                )
        finally:
            _git("worktree", "remove", str(old_code), "--force", check=False)
    return {
        "before": commit,
        "after": "working tree",
        "mode": "live" if live else "scripted",
        "agent": chosen.agent,
        "model": chosen.model,
        "repeats": times,
        "cases": rows,
    }


def _cell(value: Any) -> str:
    return "n/a" if value is None else f"{value:g}"


def render_ab(report: dict[str, Any]) -> str:
    """The whole-session A/B report as Markdown."""
    pin = report["agent"] or "none"
    if report["model"]:
        pin += f" / {report['model']}"
    headers = ["case", "side", "runs"] + [label for _key, label in MEASURES]
    lines = [
        f"# Whole-session benchmark: {', '.join(c['id'] for c in report['cases'])}",
        "",
        (
            f"Before: `{report['before']}`. After: working tree. "
            f"{'Live' if report['mode'] == 'live' else 'Scripted (no tokens)'}. "
            f"Agent: {pin}. {report['repeats']} run(s) per case."
        ),
        "",
        "| " + " | ".join(headers) + " |",
        "|" + "|".join("---" for _ in headers) + "|",
    ]
    for row in report["cases"]:
        for side in ("before", "after"):
            data = row[side]
            values = [
                _cell(data.get(key)) for key, _label in MEASURES
            ]
            lines.append(
                f"| {row['id']} | {side} | {data.get('runs', 0)} | "
                + " | ".join(values)
                + " |"
            )
    delta_headers = ["case"] + [f"{label} Δ" for _key, label in MEASURES]
    lines += [
        "",
        "| " + " | ".join(delta_headers) + " |",
        "|" + "|".join("---" for _ in delta_headers) + "|",
    ]
    for row in report["cases"]:
        lines.append(
            f"| {row['id']} | "
            + " | ".join(_cell(row["delta"].get(key)) for key, _label in MEASURES)
            + " |"
        )
    errors = [
        f"- {row['id']} ({side}): {row[side]['error']}"
        for row in report["cases"]
        for side in ("before", "after")
        if row[side].get("error")
    ]
    if errors:
        lines += ["", "Failed runs:", *errors]
    lines += [
        "",
        (
            "Δ is after minus before; negative means the working tree is cheaper. "
            "Tokens are the provider's reported usage (n/a when unreported); in the "
            "scripted path they come from the recorded turn."
        ),
    ]
    return "\n".join(lines) + "\n"
