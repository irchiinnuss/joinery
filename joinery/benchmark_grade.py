"""Independent checks for the benchmark's game and native asset outcomes."""

from __future__ import annotations

import json
import shutil
import subprocess
import tempfile
import tomllib
from pathlib import Path
from typing import Any

from joinery import import_cache, playtest, runner
from joinery.recipe import load_recipe

FIXTURES = Path(__file__).resolve().parent.parent / "evals" / "fixtures"
GAME_CASES = {"script-fix", "make-and-place", "animation-tweak", "ui-text"}
GRADED = GAME_CASES | {"model-edit"}
PREFIX = "JOINERY_GRADE "


def _grade_result(result: runner.Result) -> dict[str, Any]:
    if result.ok:
        for line in result.stdout.splitlines():
            if line.startswith(PREFIX):
                data = json.loads(line.removeprefix(PREFIX))
                return _verdict(data["requested"], data["preserved"])
    tail = result.output.strip().splitlines()[-6:]
    return {
        "status": "error",
        "detail": "\n".join(tail) or "The grader did not finish.",
    }


def _verdict(requested: str, preserved: str) -> dict[str, Any]:
    return {
        "status": "fail" if requested or preserved else "pass",
        "detail": " ".join(detail for detail in (requested, preserved) if detail),
        "checks": {
            "requested": {"passed": not requested, "detail": requested},
            "preserved": {"passed": not preserved, "detail": preserved},
        },
    }


def _door(project: Path) -> dict[str, Any]:
    # The grading script is copied in only after the agent has handed the change back.
    with tempfile.TemporaryDirectory(dir=project, prefix=".joinery-grade-") as folder:
        script = Path(folder) / "grade_door.py"
        shutil.copyfile(FIXTURES / script.name, script)
        sandbox = runner.SandboxRunner()
        tool: runner.Runner = runner.HostRunner()
        if not shutil.which("blender"):
            if not sandbox.available():
                return {
                    "status": "error",
                    "detail": "Blender or the creative worker is required.",
                }
            tool = sandbox
        return _grade_result(
            tool.run(
                [
                    "blender",
                    "--background",
                    "--factory-startup",
                    "--disable-autoexec",
                    "art/props/door.blend",
                    "--python-exit-code",
                    "1",
                    "--python",
                    script.relative_to(project).as_posix(),
                ],
                project,
                timeout=90,
            )
        )


def _mug_provenance(project: Path, stdout: str) -> bool:
    model = next(
        (
            line.removeprefix("JOINERY_MODEL ")
            for line in stdout.splitlines()
            if line.startswith("JOINERY_MODEL ")
        ),
        "",
    )
    if not model:
        return False
    assets = tomllib.loads((project / "joinery.lock").read_text(encoding="utf-8")).get(
        "asset", []
    )
    for item in assets:
        if (
            item.get("path") == model
            and item.get("tool") == "blender"
            and item.get("origin") == "tool-created"
        ):
            path = (project / str(item.get("recipe", ""))).resolve()
            if not path.is_relative_to(project.resolve()) or not path.is_file():
                return False
            recipe = load_recipe(path)
            return (
                recipe.tool == "blender"
                and model in recipe.outputs
                and (project / recipe.script).is_file()
                and any(
                    source.endswith(".blend") and (project / source).is_file()
                    for source in (*recipe.outputs, *recipe.sources)
                )
            )
    return False


def grade(project: Path, case: str) -> dict[str, Any]:
    try:
        if case == "model-edit":
            return _door(project)
        if case not in GAME_CASES:
            return {"status": "ungraded", "detail": ""}
        godot = playtest.godot_binary()
        with tempfile.TemporaryDirectory(prefix="joinery-grade-") as home:
            if case == "make-and-place" and import_cache.stale(project, limit=1):
                sandbox = runner.SandboxRunner()
                if not shutil.which("blender") and sandbox.available():
                    imported = sandbox.run(
                        [
                            "godot",
                            "--headless",
                            "--import",
                            "--",
                            "--joinery-import-only",
                        ],
                        project,
                        timeout=90,
                    )
                    if not imported.ok:
                        return {"status": "error", "detail": imported.output[-600:]}
                else:
                    import_cache.ensure(godot, project, playtest._env(Path(home), {}))
            process = subprocess.run(
                [
                    str(godot),
                    "--headless",
                    "--path",
                    str(project),
                    "--script",
                    str(FIXTURES / "grade_game.gd"),
                    "--",
                    case,
                ],
                env=playtest._env(Path(home), {}),
                text=True,
                capture_output=True,
                check=False,
                timeout=30,
            )
        result = runner.Result(
            process.returncode == 0, process.stdout, process.stderr, 0.0
        )
        result_grade = _grade_result(result)
        if (
            case == "make-and-place"
            and result_grade.get("checks", {}).get("requested", {}).get("passed")
            and not _mug_provenance(project, result.stdout)
        ):
            return _verdict(
                "The mug model needs a Blender provenance entry and recipe.",
                result_grade["checks"]["preserved"]["detail"],
            )
        return result_grade
    except (OSError, RuntimeError, ValueError, subprocess.TimeoutExpired) as exc:
        return {"status": "error", "detail": str(exc)}
