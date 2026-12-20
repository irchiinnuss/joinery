"""The checks before review, quicker without checking less: the same tests, files and
results, read once, started longest first, and run side by side where they can."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from joinery import check_mirror, scene_tests, submission
from joinery.runner import Result
from joinery.transactions import FileTransaction

TEST = "extends SceneTree\n\nfunc _initialize() -> void:\n\tquit(0)\n"


def _game(root: Path) -> None:
    """A game whose autoload reaches most of it, as a grown game's does."""
    (root / "project.godot").write_text(
        'config_version=5\n[autoload]\nGame="*res://core/game.gd"\n'
    )
    (root / "core").mkdir()
    (root / "core/game.gd").write_text(
        'extends Node\nconst SAVE := preload("res://core/save.gd")\nvar door: Door\n'
    )
    (root / "core/save.gd").write_text(
        'extends Node\nconst CROW := preload("res://game/crow.tscn")\n'
    )
    (root / "game").mkdir()
    (root / "game/door.gd").write_text("class_name Door\nextends Node3D\n")
    (root / "game/crow.gd").write_text("extends Node3D\n")
    (root / "game/crow.tscn").write_text(
        '[gd_scene format=3 uid="uid://crowscene"]\n'
        '[ext_resource type="Script" path="res://game/crow.gd" id="1"]\n'
    )
    (root / "game/lever.gd").write_text("extends Node\n")
    (root / "game/lever.png").write_bytes(b"png")
    (root / "game/lever.png.import").write_text("[remap]\n")
    (root / "tests").mkdir()
    (root / "tests/test_crow.gd").write_text(
        TEST + 'const CROW := preload("uid://crowscene")\n'
    )
    (root / "tests/test_lever.gd").write_text(
        TEST + 'const LEVER := preload("res://game/lever.gd")\n'
        'const ICON := preload("res://game/lever.png")\n'
    )
    (root / "tests/test_door.gd").write_text(TEST + "var door: Door\n")
    (root / "addon.gdextension").write_text('[libraries]\nmacos="res://bin/x.dylib"\n')
    (root / "bin").mkdir()
    (root / "bin/x.dylib").write_bytes(b"lib")


def _every_file_reached(tree: scene_tests.Tree, script: str) -> list[str]:
    """What a test can load, followed from the test and the implicit files at once
    (as the check always did), to hold the quicker walk to the same answer."""
    if script not in set(tree.files):
        return list(tree.files)
    seen: set[str] = set()
    todo = [script, *(f for f in scene_tests.IMPLICIT if f in set(tree.files))]
    todo += [f for f in tree.files if f.endswith(".gdextension")]
    while todo:
        rel = todo.pop()
        if rel in seen:
            continue
        seen.add(rel)
        if Path(rel).suffix.lower() in scene_tests.TEXT:
            todo.extend(tree._named(rel) - seen)
    return sorted(seen)


def test_the_files_shared_by_every_test_are_followed_once_with_the_same_answer(
    tmp_path: Path,
) -> None:
    _game(tmp_path)
    tree = scene_tests.Tree(tmp_path)
    assert {"core/save.gd", "game/crow.tscn", "game/crow.gd", "game/door.gd"} <= (
        tree.shared
    )
    assert "bin/x.dylib" in tree.shared, "an extension is loaded by every run"
    reference = scene_tests.Tree(tmp_path)
    for script in [
        "tests/test_crow.gd",
        "tests/test_lever.gd",
        "tests/test_door.gd",
        "core/game.gd",  # one of the shared files itself
        "tests/missing.gd",  # not in the tree: every file
    ]:
        assert tree.dependencies(script) == _every_file_reached(reference, script)
    lever = tree.dependencies("tests/test_lever.gd")
    assert {"game/lever.gd", "game/lever.png", "game/lever.png.import"} <= set(lever)
    assert "game/lever.gd" not in tree.dependencies("tests/test_crow.gd")
    # Asked again, the same answer (kept, not walked again) and not shared out.
    lever.append("changed by the caller")
    assert "changed by the caller" not in tree.dependencies("tests/test_lever.gd")


def test_a_key_is_the_one_the_cache_already_holds(tmp_path: Path) -> None:
    """Results cached before stay valid: the key covers the same bytes."""
    import hashlib

    _game(tmp_path)
    tree = scene_tests.Tree(tmp_path)
    script, args = "tests/test_crow.gd", ["--fixed-fps", "60"]
    digest = hashlib.sha256()
    digest.update(f"{scene_tests.KEY_VERSION}\0{script}\0{' '.join(args)}\0".encode())
    for rel in _every_file_reached(tree, script):
        digest.update(f"{rel}\0{scene_tests.file_hash(tmp_path / rel)}\0".encode())
    assert tree.key(script, args) == digest.hexdigest()
    # A change to a shared file changes every test's key; one elsewhere, none.
    before = {s: tree.key(s, []) for s in ("tests/test_crow.gd", "tests/test_lever.gd")}
    (tmp_path / "game/crow.gd").write_text("extends Node3D\nvar sings := true\n")
    after = scene_tests.keys_of(tmp_path, list(before), lambda _r, _s: [])
    assert all(after[s] != before[s] for s in before)
    (tmp_path / "notes.md").write_text("design notes\n")
    assert scene_tests.keys_of(tmp_path, list(before), lambda _r, _s: []) == after


def test_the_longest_test_starts_first_and_one_never_timed_before_it() -> None:
    timings = {"a.gd": 2.0, "b.gd": 40.0, "c.gd": 9.0}
    assert scene_tests.longest_first(["a.gd", "new.gd", "b.gd", "c.gd"], timings) == [
        "new.gd",
        "b.gd",
        "c.gd",
        "a.gd",
    ]
    # With no timings the order is the selection's own.
    assert scene_tests.longest_first(["c.gd", "a.gd"], {}) == ["c.gd", "a.gd"]


def test_a_result_keeps_its_tests_name_so_its_time_outlives_its_key(
    tmp_path: Path,
) -> None:
    cache = scene_tests.Cache(tmp_path)
    cache.put("k1", scene_tests.Outcome(True, duration=30.0), "tests/test_crow.gd")
    cache.put("k2", scene_tests.Outcome(True, duration=3.0), "tests/test_lever.gd")
    cache.put("k3", scene_tests.Outcome(False, duration=35.0), "tests/test_crow.gd")
    cache.put("k4", scene_tests.Outcome(True), "tests/test_door.gd")  # never timed
    cache.save()
    again = scene_tests.Cache(tmp_path)
    assert again.last_seconds(["tests/test_crow.gd", "tests/test_lever.gd"]) == {
        "tests/test_crow.gd": 35.0,
        "tests/test_lever.gd": 3.0,
    }
    assert again.last_seconds(["tests/test_door.gd"]) == {}
    stored = json.loads((tmp_path / scene_tests.CACHE).read_text())
    assert stored["k3"]["script"] == "tests/test_crow.gd"


def test_the_tests_start_longest_first_from_their_last_runs(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _game(tmp_path)
    cache = scene_tests.Cache(tmp_path)
    # Timed on other files (older keys): the time still says which is long.
    cache.put("old-1", scene_tests.Outcome(True, duration=4.0), "tests/test_crow.gd")
    cache.put("old-2", scene_tests.Outcome(True, duration=50.0), "tests/test_door.gd")
    cache.put("old-3", scene_tests.Outcome(True, duration=9.0), "tests/test_lever.gd")
    cache.save()
    monkeypatch.setattr("joinery.scene_tests.PARALLEL", 1)
    started: list[str] = []

    async def run(_root: Path, script: str) -> Result:
        started.append(script)
        return Result(True, "", "", 0.0)

    verdict = asyncio.run(
        scene_tests.judge(
            project=tmp_path,
            stage=tmp_path,
            original=None,
            scripts=["tests/test_crow.gd", "tests/test_door.gd", "tests/test_lever.gd"],
            args=lambda _r, _s: [],
            run=run,
            passed=lambda got: got.ok,
        )
    )
    assert started == [
        "tests/test_door.gd",
        "tests/test_lever.gd",
        "tests/test_crow.gd",
    ]
    assert sorted(verdict.ran) == sorted(started) and not verdict.broken


# --- The project as it was: made ready early, on a copy of its own ----------------------


def _judge_crow(
    tmp_path: Path,
    run: Any,
    made: list[str],
    *,
    seconds: float | None = None,
    changed: str = "game/crow.gd",
) -> scene_tests.Verdict:
    _game(tmp_path)
    tx = FileTransaction(tmp_path)
    tx.begin("Crow")
    (tx.stage / changed).write_text("extends Node\nvar changed := true\n")
    copy = tx.directory / "baseline-copy"

    async def baseline() -> Path:
        made.append("copy")
        copy.mkdir()
        return copy

    async def prepare(_root: Path) -> None:
        made.append("imported")

    async def go() -> scene_tests.Verdict:
        import time

        deadline = None if seconds is None else time.monotonic() + seconds
        verdict = await scene_tests.judge(
            project=None,
            stage=tx.stage,
            original=tx.original,
            scripts=["tests/test_crow.gd", "tests/test_lever.gd"],
            args=lambda _r, _s: [],
            run=run,
            passed=lambda got: got.ok,
            baseline=baseline,
            prepare=prepare,
            deadline=deadline,
            budget=1.0,
        )
        assert not copy.exists(), "the copy is removed"
        return verdict

    return asyncio.run(go())


def test_the_project_as_it_was_is_made_ready_while_the_other_tests_still_run(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("joinery.scene_tests.PARALLEL", 2)
    made: list[str] = []
    seen: list[tuple[str, str]] = []

    async def run(root: Path, script: str) -> Result:
        where = "baseline" if root.name == "baseline-copy" else "stage"
        if (where, script) == ("stage", "tests/test_crow.gd"):
            return Result(False, "FAIL: the crow is silent", "", 0.0)
        if where == "stage":
            # The lever test is long: the copy is ready before it ends.
            for _ in range(200):
                if "imported" in made:
                    break
                await asyncio.sleep(0.01)
            seen.append(("lever ended", ",".join(made)))
        return Result(True, "", "", 0.0)

    verdict = _judge_crow(tmp_path, run, made)
    assert seen == [("lever ended", "copy,imported")]
    assert made == ["copy", "imported"], "made once"
    assert verdict.broken.keys() == {"tests/test_crow.gd"}


def test_a_copy_made_early_but_never_used_is_removed(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The check's time ran out after the copy was started: no runs on it, and it
    goes; the failure counts as the change's, as it did without a copy."""
    monkeypatch.setattr("joinery.scene_tests.PARALLEL", 2)
    monkeypatch.setattr("joinery.scene_tests.MIN_LEFT", 0.2)
    made: list[str] = []
    ran_on: list[str] = []

    async def run(root: Path, script: str) -> Result:
        ran_on.append(root.name)
        if script == "tests/test_crow.gd":
            return Result(False, "FAIL: the crow is silent", "", 0.0)
        await asyncio.sleep(0.55)  # the lever test uses up the time left
        return Result(True, "", "", 0.0)

    verdict = _judge_crow(tmp_path, run, made, seconds=0.7)
    assert made[:1] == ["copy"], "started as soon as the crow test failed"
    assert "baseline-copy" not in ran_on
    assert verdict.broken.keys() == {"tests/test_crow.gd"}


def test_no_copy_is_made_when_the_failure_was_known_before(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    made: list[str] = []

    async def run(_root: Path, script: str) -> Result:
        # The crow test fails, but the change is to the lever, which it never loads.
        ok = script != "tests/test_crow.gd"
        return Result(ok, "" if ok else "FAIL: silent", "", 0.0)

    verdict = _judge_crow(tmp_path, run, made, changed="game/lever.gd")
    assert made == []
    assert verdict.already == ["tests/test_crow.gd"] and not verdict.broken


class Copy(check_mirror.Mirror):
    """A worker copy that records its runs instead of starting a worker."""

    def __init__(self, root: Path, fail: set[str] | None = None) -> None:
        super().__init__(root, "joinery-godot-worker", 1)
        self.started = True
        self.fail = fail or set()
        self.runs: list[tuple[list[str], dict[str, Any]]] = []
        self.closed = False

    async def run(
        self, argv: list[str], seconds: float = 600, **options: Any
    ) -> Result:
        self.runs.append((argv, options))
        if "-s" in argv:
            script = argv[argv.index("-s") + 1].removeprefix("res://")
            if script in self.fail:
                return Result(False, f"FAIL: {script}", "", 0.0)
        return Result(True, "", "", 0.0)

    async def close(self) -> None:
        self.started = False
        self.closed = True


def test_the_project_as_it_was_runs_on_a_copy_of_its_own_not_the_mount(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _game(tmp_path)
    tx = FileTransaction(tmp_path)
    tx.begin("Crow")
    (tx.stage / "game/crow.gd").write_text("extends Node3D\nvar sings := true\n")

    async def mount(*_a: Any, **_k: Any) -> Result:
        raise AssertionError("no run goes over the mount")

    monkeypatch.setattr("joinery.submission.run_offline", mount)
    stage = Copy(tx.stage, fail={"tests/test_crow.gd", "tests/test_door.gd"})
    opened: list[Copy] = []

    async def open_mirror(root: Path, image: str, parallel: int = 1) -> Copy:
        # The door test failed before the change too; the crow test did not.
        opened.append(Copy(root, fail={"tests/test_door.gd"}))
        return opened[-1]

    monkeypatch.setattr("joinery.check_mirror.open_mirror", open_mirror)
    info: list[str] = []
    problems = asyncio.run(
        submission.run_scene_tests(
            tx.stage,
            ["tests/test_crow.gd", "tests/test_door.gd", "tests/test_lever.gd"],
            mirror=stage,
            tx=tx,
            info=info,
        )
    )
    assert [p.paths for p in problems] == [["tests/test_crow.gd"]]
    assert any("already failing" in note.lower() for note in info)
    (baseline,) = opened
    assert baseline.root.name.startswith("baseline-") and baseline.closed
    importing, *tests = baseline.runs
    assert "--import" in importing[0] and importing[1]["keep"]
    assert sorted(argv[argv.index("-s") + 1] for argv, _o in tests) == [
        "res://tests/test_crow.gd",
        "res://tests/test_door.gd",
    ]
    assert all(options["own_home"] for _a, options in tests)
    assert not list(tx.directory.glob("baseline-*")), "the copy is removed"


def test_without_a_copy_for_the_stage_the_baseline_stays_on_the_mount(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """On Linux (no copies) nothing changes: the baseline runs on the mount."""
    _game(tmp_path)
    tx = FileTransaction(tmp_path)
    tx.begin("Crow")
    (tx.stage / "game/crow.gd").write_text("extends Node3D\nvar sings := true\n")
    mounted: list[str] = []

    async def mount(argv: list[str], root: Path, *_a: Any, **_k: Any) -> Result:
        where = "baseline" if root.name.startswith("baseline-") else "stage"
        mounted.append(where)
        if "-s" in argv and where == "stage":
            return Result(False, "FAIL: crow", "", 0.0)
        return Result(True, "", "", 0.0)

    async def open_mirror(*_a: Any, **_k: Any) -> None:
        raise AssertionError("no copy is made")

    monkeypatch.setattr("joinery.submission.run_offline", mount)
    monkeypatch.setattr("joinery.check_mirror.open_mirror", open_mirror)
    problems = asyncio.run(
        submission.run_scene_tests(tx.stage, ["tests/test_crow.gd"], tx=tx, info=[])
    )
    assert [p.paths for p in problems] == [["tests/test_crow.gd"]]
    assert mounted == ["stage", "baseline", "baseline"]


# --- Suites side by side ---------------------------------------------------------------


def test_independent_suites_run_side_by_side_and_answer_in_order() -> None:
    order: list[str] = []
    both = asyncio.Event()

    async def suite(name: str, wait: bool) -> list[Any]:
        order.append(f"{name} started")
        if wait:
            await asyncio.wait_for(both.wait(), 2)
        else:
            both.set()
        return [name]

    found: list[Any] = asyncio.run(
        submission.together([suite("scene tests", True), suite("saves", False)])
    )
    assert found == ["scene tests", "saves"], "problems keep the suites' order"
    assert order == ["scene tests started", "saves started"]


def test_an_error_in_one_suite_stops_the_others() -> None:
    stopped: list[str] = []

    async def long() -> list[Any]:
        try:
            await asyncio.sleep(30)
        except asyncio.CancelledError:
            stopped.append("scene tests")
            raise
        return []

    async def broken() -> list[Any]:
        await asyncio.sleep(0)
        raise RuntimeError("Docker isn't running")

    with pytest.raises(RuntimeError, match="Docker"):
        asyncio.run(submission.together([long(), broken()]))
    assert stopped == ["scene tests"]


def test_saves_load_beside_the_scene_tests_once_the_stage_is_imported(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests/test_a.gd").write_text(TEST)
    tx = FileTransaction(tmp_path)
    tx.begin("Lever")
    (tx.stage / "lever.gd").write_text("extends Node\n")
    running: set[str] = set()
    overlapped: list[bool] = []
    flags: list[bool] = []

    async def offline(argv: list[str], *_a: Any, **_k: Any) -> Result:
        if "-s" in argv:
            running.add("test")
            for _ in range(100):
                if "saves" in running:
                    break
                await asyncio.sleep(0.01)
            overlapped.append("saves" in running)
            running.discard("test")
        return Result(True, "", "", 0.0)

    async def saves(
        tx: FileTransaction, *, imported: bool, timed: Any = None
    ) -> list[Any]:
        flags.append(imported)
        running.add("saves")
        for _ in range(100):
            if "test" in running or overlapped:
                break
            await asyncio.sleep(0.01)
        await asyncio.sleep(0.05)
        running.discard("saves")
        return []

    monkeypatch.setattr("joinery.submission.run_offline", offline)
    monkeypatch.setattr("joinery.submission.run_saves", saves)
    problems = asyncio.run(
        submission.checks(
            tx,
            tx.diff(),
            rules=False,
            godot=True,
            scene_tests=["tests/test_a.gd"],
            saves_on=True,
            info=[],
        )
    )
    assert problems == []
    assert overlapped == [True], "the saves loaded while the test ran"
    assert flags == [True], "the saves used the stage's import"
