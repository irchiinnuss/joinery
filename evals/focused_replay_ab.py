"""Paired evaluation of gameplay tools with one pinned agent and model."""

from __future__ import annotations

import argparse
import asyncio
import json
import os
import shutil
import tempfile
import time
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

from evals import vault_fixture
from joinery import art_approval, benchmark, benchmark_grade, headless, replays, tuning
from joinery.catalog import load_catalog
from joinery.installer import Selection
from joinery.project import create_project
from joinery.roles import FOCUSED_GAMEPLAY_TOOLS

CASES = ("vault", "movement", "tuning", "asset")
MOVEMENT_BUG = "\t\t_jump()\n"


@dataclass(frozen=True)
class Scenario:
    project: Path
    request: str
    grade: Callable[[], tuple[bool, str]]
    expected_edits: tuple[str, ...]
    targets: list[dict[str, str]] = field(default_factory=list)


def _target(name: str, frame: int, resource: str) -> dict[str, str]:
    return {
        "kind": "Replay",
        "id": f"replay:{name}:{frame}",
        "label": f"{name} · frame {frame}",
        "resource": "res://" + resource,
        "replay": name,
        "frame": str(frame),
    }


def _replay_grade(project: Path, expected: Path) -> tuple[bool, str]:
    verified = replays.run(project, expected)
    return verified.ok and verified.checks == replays.read(
        expected
    ).checks, verified.line()


def asset_suite(source: Path | None) -> benchmark.Suite:
    suite = benchmark.load()
    if source is not None:
        suite = replace(suite, project=source.resolve())
    if not art_approval.approved(suite.project):
        raise ValueError(
            "The asset case needs an approved benchmark project. Use --asset-project."
        )
    return suite


def scenario(root: Path, case: str, assets: benchmark.Suite | None = None) -> Scenario:
    if case == "asset":
        assert assets is not None
        fixture = next(entry for entry in assets.cases if entry.id == "make-and-place")
        project = benchmark.prepare(assets, fixture, root)
        record = Path(".joinery/art-approval.json")
        (project / record).parent.mkdir(exist_ok=True)
        shutil.copyfile(assets.project / record, project / record)
        if not art_approval.approved(project):
            raise ValueError(
                "The asset fixture changed since its art direction was approved."
            )

        def grade_asset() -> tuple[bool, str]:
            result = benchmark_grade.grade(project, fixture.id)
            if result["status"] == "error":
                raise RuntimeError(result["detail"])
            return result["status"] == "pass", result["detail"]

        return Scenario(project, fixture.request, grade_asset, fixture.expect)

    create_project(
        root,
        f"{case.title()} fixture",
        Selection(["godot"], []),
        load_catalog(),
        blueprint="blank" if case == "vault" else "platformer-2d",
    )
    expected = root.parent / f"{root.name}-expected.replay"
    if case == "vault":
        script, replay = vault_fixture.install(root)
        shutil.copyfile(replay, expected)
        script.write_text(script.read_text().replace(" and key:", ":"))
        return Scenario(
            root,
            "The vault opens before the key is picked up. Restore the lock and preserve opening after pickup.",
            lambda: _replay_grade(root, expected),
            ("game/door.gd",),
            [_target("vault", 60, "game/door.tscn")],
        )
    if case == "movement":
        from tests.blueprints.godot_run import run_godot

        session = (
            Path(__file__).resolve().parents[1] / "tests/blueprints/replay_session.gd"
        )
        shutil.copyfile(session, root / "tests/replay_session.gd")
        run_godot(
            root,
            "res://tests/replay_session.gd",
            (
                "--settings-path={settings}",
                f"--joinery-record={expected}",
                "--joinery-seed=4321",
            ),
            marker="session",
        )
        kept = replays.add(root, expected, "walk")
        rows = [json.loads(line) for line in kept.read_text().splitlines()]
        jump_frame = next(
            row["f"]
            for row in rows
            if any(
                event.get("a") == "jump" and event.get("d")
                for event in row.get("e", [])
            )
        )
        frame = next(
            row["f"] for row in rows if "check" in row and row["f"] > jump_frame
        )
        script = root / tuning.PLAYER
        healthy = script.read_text()
        if healthy.count(MOVEMENT_BUG) != 1:
            raise ValueError("The movement fixture could not seed the jump regression.")
        script.write_text(healthy.replace(MOVEMENT_BUG, "\t\tpass\n"))
        return Scenario(
            root,
            "Jump stopped working. Restore jumping and preserve the rest of the recorded movement.",
            lambda: _replay_grade(root, expected),
            (tuning.PLAYER,),
            [_target("walk", frame, "game/level.tscn")],
        )

    original = tuning.compare(root, tuning.values(root), {})["before"]

    def grade_tuning() -> tuple[bool, str]:
        observed = tuning.compare(root, tuning.values(root), {})["before"]
        gain = observed["height"] / original["height"] - 1.0
        passed = 0.10 <= gain <= 0.25 and all(
            abs(observed[key] - original[key]) <= tolerance
            for key, tolerance in (
                ("camera", 0.5),
                ("run_distance", 0.5),
                ("coyote", 0.001),
            )
        )
        return passed, json.dumps(
            {"baseline": original, "observed": observed, "height_gain": gain}
        )

    return Scenario(
        root,
        "Make the jump a little higher. Keep ground movement, coyote time and camera feel the same.",
        grade_tuning,
        (tuning.PLAYER,),
    )


async def _trial(
    fixture: Scenario, case: str, pin: headless.Pin, seconds: int, enabled: bool
) -> dict[str, Any]:
    message = headless.prompt_message(fixture.request, pin)
    message["targets"] = fixture.targets
    calls: set[tuple[str, str]] = set()
    first_edit = ""

    def event(value: dict[str, Any]) -> None:
        nonlocal first_edit
        kind = value.get("kind")
        tool = value.get("tool")
        if (
            kind == "tool_activity"
            and tool in FOCUSED_GAMEPLAY_TOOLS
            and value.get("allowed")
        ):
            calls.add((str(tool), str(value.get("call_id") or len(calls))))
        if kind == "trail" and value.get("state") == "done" and not first_edit:
            path = str(value.get("path") or "")
            if path.startswith("res://") and (
                value.get("added") or value.get("removed")
            ):
                first_edit = path.removeprefix("res://")

    before = time.monotonic()
    try:
        result = await headless.drive(
            headless.chat_command(fixture.project, pin, keep_reviews=False),
            [message],
            accept=True,
            timeout=seconds,
            max_time=seconds,
            on_event=event,
        )
        error = result.error
    except (TimeoutError, RuntimeError, OSError) as exc:
        error = str(exc) or "Wall-clock budget expired."
    elapsed = round(time.monotonic() - before, 2)
    verification_start = time.monotonic()
    grade_error = ""
    try:
        passed, evidence = await asyncio.to_thread(fixture.grade)
    except (OSError, ValueError, RuntimeError, TimeoutError) as exc:
        passed, evidence, grade_error = False, "", str(exc)
    return {
        "case": case,
        "tool_enabled": enabled,
        "tool_calls": {
            name: sum(tool == name for tool, _ in calls)
            for name in sorted(FOCUSED_GAMEPLAY_TOOLS)
        },
        "seconds": elapsed,
        "verification_seconds": round(time.monotonic() - verification_start, 2),
        "time_to_verified": round(time.monotonic() - before, 2) if passed else None,
        "verified": passed,
        "evidence": evidence,
        "grading_error": grade_error,
        "error": error,
        "first_observed_edit": first_edit or None,
        "wrong_first_edit": (
            not any(
                first_edit.startswith(path)
                if path.endswith("/")
                else first_edit == path
                for path in fixture.expected_edits
            )
            if first_edit
            else None
        ),
        "cost": benchmark.measured(fixture.project),
    }


async def compare(
    pin: headless.Pin,
    seconds: int,
    repeats: int,
    cases: tuple[str, ...] = ("vault",),
    assets: benchmark.Suite | None = None,
) -> list[dict[str, Any]]:
    results = []
    key = "JOINERY_EVAL_HIDE_RUN_REPLAY"
    prior = os.environ.get(key)
    try:
        with tempfile.TemporaryDirectory(prefix="joinery-gameplay-ab-") as temporary:
            for index in range(repeats):
                for offset, case in enumerate(cases):
                    # Alternate the order so both arms get the warm worker.
                    for enabled in sorted(
                        (False, True), reverse=bool((index + offset) % 2)
                    ):
                        root = Path(temporary) / f"{case}-{index}-{enabled}"
                        fixture = await asyncio.to_thread(scenario, root, case, assets)
                        os.environ[key] = "0" if enabled else "1"
                        result = await _trial(fixture, case, pin, seconds, enabled)
                        result["pair"] = index + 1
                        results.append(result)
                        print(json.dumps(result), flush=True)
    finally:
        if prior is None:
            os.environ.pop(key, None)
        else:
            os.environ[key] = prior
    return results


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--agent", required=True)
    parser.add_argument("--model", required=True)
    parser.add_argument("--effort", default="")
    parser.add_argument("--seconds", type=int, default=240)
    parser.add_argument("--repeats", type=int, default=1)
    parser.add_argument("--case", action="append", choices=CASES)
    parser.add_argument("--asset-project", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    if args.seconds < 1 or args.repeats < 1:
        parser.error("Seconds and repeats must be positive.")
    cases = tuple(dict.fromkeys(args.case or ["vault"]))
    assets = None
    if "asset" in cases:
        try:
            assets = asset_suite(args.asset_project)
        except ValueError as exc:
            parser.error(str(exc))
    pin = headless.Pin(args.agent, args.model, args.effort)
    results = asyncio.run(compare(pin, args.seconds, args.repeats, cases, assets))
    if args.out:
        args.out.write_text(
            json.dumps(
                {
                    "agent": pin.agent,
                    "model": pin.model,
                    "effort": pin.effort,
                    "seconds": args.seconds,
                    "runs": results,
                },
                indent=2,
            )
            + "\n"
        )


if __name__ == "__main__":
    main()
