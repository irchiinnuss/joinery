"""The scene tests keep within the check's own time, so the check answers before
the agent's tool gives up: a test still running then is stopped and named, one
not started is named too, and neither counts as a pass, a failure or a cached
result."""

from __future__ import annotations

import asyncio
import time
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from joinery import scene_tests, submission
from joinery.runner import Result
from joinery.transactions import FileTransaction
from tests.test_scene_tests_baseline import TEST, _project


class Slow:
    """run_offline for the tests: ``slow`` scripts take far longer than the budget."""

    def __init__(self, slow: set[str], fail: set[str] | None = None) -> None:
        self.slow = slow
        self.fail = fail or set()
        self.runs: list[str] = []
        self.cancelled: list[str] = []

    async def __call__(
        self, argv: list[str], root: Path, seconds: int, **_k: Any
    ) -> Result:
        if "--import" in argv:
            return Result(True, "", "", 0.0)
        script = argv[argv.index("-s") + 1].removeprefix("res://")
        self.runs.append(script)
        if script in self.slow:
            try:
                await asyncio.sleep(60)
            except asyncio.CancelledError:
                self.cancelled.append(script)
                raise
        if script in self.fail:
            return Result(False, f"FAIL: {script}", "", 0.0)
        return Result(True, "ok", "", 0.0)


def _transaction(tmp_path: Path) -> FileTransaction:
    _project(tmp_path)
    tx = FileTransaction(tmp_path)
    tx.begin("Lever")
    return tx


def _run(tx: FileTransaction, budget: float) -> list[Any]:
    return asyncio.run(
        submission.run_scene_tests(
            tx.stage,
            submission.scene_tree_tests(tx.stage),
            tx=tx,
            deadline=time.monotonic() + budget,
            budget=budget,
        )
    )


def test_a_test_still_running_at_the_deadline_is_stopped_and_named(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    tx = _transaction(tmp_path)
    fake = Slow({"tests/test_lever.gd"})
    monkeypatch.setattr("joinery.submission.run_offline", fake)
    monkeypatch.setattr("joinery.scene_tests.MIN_LEFT", 0.05)
    began = time.monotonic()
    problems = _run(tx, 0.5)
    assert time.monotonic() - began < 5, "the check answered at its deadline"
    (problem,) = problems
    assert problem.check == "checks" and not problem.fixable
    assert problem.paths == ["tests/test_lever.gd"]
    assert "res://tests/test_lever.gd was still running after" in problem.message
    assert "ran out of time (0 s)" not in problem.message
    assert "Don't run the same check again" in problem.message
    assert fake.cancelled == ["tests/test_lever.gd"], "its worker was stopped"
    # Never cached: the next check runs it again, and only it.
    fake.slow.clear()
    fake.runs.clear()
    assert _run(tx, 30) == []
    assert fake.runs == ["tests/test_lever.gd"]


def test_tests_not_started_by_the_deadline_are_named_and_not_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    tx = _transaction(tmp_path)
    fake = Slow({"tests/test_class.gd"})
    monkeypatch.setattr("joinery.submission.run_offline", fake)
    monkeypatch.setattr("joinery.scene_tests.PARALLEL", 1)
    monkeypatch.setattr("joinery.scene_tests.MIN_LEFT", 0.05)
    (problem,) = _run(tx, 0.4)
    # test_class runs first and takes the whole budget; the other two never start.
    assert fake.runs == ["tests/test_class.gd"]
    assert sorted(problem.paths) == [
        "tests/test_class.gd",
        "tests/test_door.gd",
        "tests/test_lever.gd",
    ]
    assert "res://tests/test_door.gd did not start" in problem.message


def test_a_real_failure_beside_an_unfinished_test_still_counts(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    tx = _transaction(tmp_path)
    (tx.stage / "tests/test_new.gd").write_text(TEST)
    fake = Slow({"tests/test_lever.gd"}, fail={"tests/test_new.gd"})
    monkeypatch.setattr("joinery.submission.run_offline", fake)
    monkeypatch.setattr("joinery.scene_tests.PARALLEL", 4)
    monkeypatch.setattr("joinery.scene_tests.MIN_LEFT", 0.05)
    problems = _run(tx, 0.5)
    by = {p.check: p for p in problems}
    assert by["checks"].paths == ["tests/test_lever.gd"]
    assert by["tests"].paths == ["tests/test_new.gd"]


def test_no_baseline_runs_once_the_time_is_gone(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Judging a failure against the project before the change needs time too:
    with none left, no copy is made."""
    made: list[str] = []

    async def baseline() -> Path | None:
        made.append("copy")
        return None

    async def run(_root: Path, script: str) -> Result:
        await asyncio.sleep(0.3)
        return Result(False, "FAIL", "", 0.0)

    # The test ends 0.1 s before the deadline: less than the time a run needs.
    monkeypatch.setattr("joinery.scene_tests.MIN_LEFT", 0.15)
    _project(tmp_path)
    tx = FileTransaction(tmp_path)
    tx.begin("Lever")
    (tx.stage / "game/lever.gd").write_text("extends Node\nvar x := 1\n")
    verdict = asyncio.run(
        scene_tests.judge(
            project=None,
            stage=tx.stage,
            original=tx.original,
            scripts=["tests/test_lever.gd"],
            args=lambda *_: [],
            run=run,
            passed=lambda got: got.ok,
            baseline=baseline,
            deadline=time.monotonic() + 0.4,
            budget=0.4,
        )
    )
    assert verdict.broken and not made


def test_a_baseline_import_stops_at_the_check_deadline(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The copy used to judge an old failure gets the time that is left, not the
    full emulated import: it must not be the reason a precheck runs for 19 minutes."""
    tx = _transaction(tmp_path)
    (tx.stage / "game/lever.gd").write_text("extends Node\nvar x := 1\n")
    fake = Slow(set(), fail={"tests/test_lever.gd"})
    import_seconds: list[int] = []

    async def offline(
        argv: list[str], root: Path, seconds: int, **kwargs: Any
    ) -> Result:
        if "--import" in argv:
            import_seconds.append(seconds)
            return Result(True, "", "", 0.0)
        return await fake(argv, root, seconds, **kwargs)

    monkeypatch.setattr("joinery.submission.run_offline", offline)
    monkeypatch.setattr("joinery.submission.import_seconds", lambda *_a, **_k: 600)
    monkeypatch.setattr("joinery.scene_tests.MIN_LEFT", 0.05)
    _run(tx, 20)
    assert import_seconds, "the old project was copied and imported"
    assert max(import_seconds) == 30, "the import stops at the check's deadline"


def test_more_tests_than_the_checks_run_are_said(tmp_path: Path) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "tests").mkdir()
    for n in range(submission.SCENE_TESTS_MAX + 2):
        (tmp_path / f"tests/test_{n:02}.gd").write_text(TEST)
    run = submission.scene_tree_tests(tmp_path)
    left = submission.scene_tests_left_out(tmp_path)
    assert len(run) == submission.SCENE_TESTS_MAX and len(left) == 2
    assert not set(run) & set(left)
    note = submission.left_out_note(left)
    assert str(submission.SCENE_TESTS_MAX) in note and "these did not" in note
    assert "res://tests/test_21.gd" in note


def test_the_check_budget_is_learned_from_the_projects_own_checks(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """With no explicit setting, a project whose checks take 30 s does not wait
    the default 720 s when something hangs; an explicit setting still wins."""
    monkeypatch.setattr(
        "joinery.submission.metrics.changes",
        lambda *_a, **_k: [{"by_kind_ms": {"precheck": 30_000}}] * 10,
    )
    assert submission.adaptive_check_seconds(tmp_path) == 120
    monkeypatch.setattr(
        "joinery.submission.metrics.changes",
        lambda *_a, **_k: [{"by_kind_ms": {"precheck": 900_000}}] * 10,
    )
    assert submission.adaptive_check_seconds(tmp_path) == submission.CHECK_SECONDS_MAX
    (tmp_path / "joinery.toml").write_text('[checks]\ncheck_seconds = 300\n')
    assert submission.check_seconds(tmp_path) == 300


def test_unmeasured_tests_get_a_modest_allowance_from_the_check_budget(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A project that never ran its whole suite still tries some of it: half
    the check budget, five seconds a test until there is no room left."""
    _project(tmp_path)
    for number in range(30):
        (tmp_path / "tests" / f"test_more{number:02}.gd").write_text(TEST)
    monkeypatch.setattr("joinery.submission.check_seconds", lambda *_a, **_k: 60)
    picked = submission.select_scene_tests(tmp_path, tmp_path)
    assert len(picked.chosen) == 6
    assert len(picked.skipped) == 27
    assert all(why == "time" for why in picked.skipped.values())


def test_the_check_runs_the_selection_and_says_what_it_left_out(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _project(tmp_path)
    (tmp_path / "game/special.gd").write_text("extends Node\n")
    target = tmp_path / "tests/z/test_target.gd"
    target.parent.mkdir()
    target.write_text(TEST + 'const SPECIAL := "res://game/special.gd"\n')
    for number in range(8):
        (tmp_path / "tests" / f"test_more{number:02}.gd").write_text(TEST)
    seen: dict[str, Any] = {}

    async def fake_checks(_tx: Any, _changes: Any, **kwargs: Any) -> list[Any]:
        seen["scene_tests"] = kwargs["scene_tests"]
        return []

    monkeypatch.setattr("joinery.submission.checks", fake_checks)
    monkeypatch.setattr("joinery.submission.check_seconds", lambda *_a, **_k: 15)
    gateway = SimpleNamespace(
        project=tmp_path, import_current=lambda _tx: True, span=None
    )
    tx = FileTransaction(tmp_path)
    tx.begin("Lever")
    (tx.stage / "game/special.gd").write_text("extends Node\nvar x := 1\n")
    found = asyncio.run(
        submission.validate(gateway, tx, set())  # type: ignore[arg-type]
    )
    assert seen["scene_tests"][0] == "tests/z/test_target.gd"
    assert len(seen["scene_tests"]) < 12
    assert any("SceneTree tests not run" in note for note in found.info)
