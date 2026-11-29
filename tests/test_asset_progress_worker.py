"""A real Blender in the creative worker streams live frames of a small recipe.

Opt-in (it starts Docker and Blender): ``JOINERY_WORKER_TESTS=1 uv run pytest
tests/test_asset_progress_worker.py``. Skipped when the worker image is missing.
"""

from __future__ import annotations

import asyncio
import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

import pytest

from joinery.asset_progress import Live, Relay, reporting
from joinery.authoring import IMAGE, run_offline
from joinery.png_ok import png_ok
from joinery.tools.blender import MODULE as BLENDER


def _worker_ready() -> bool:
    if os.environ.get("JOINERY_WORKER_TESTS") != "1" or shutil.which("docker") is None:
        return False
    found = subprocess.run(
        ["docker", "image", "inspect", IMAGE],
        capture_output=True,
        timeout=30,
        check=False,
    )
    return found.returncode == 0


pytestmark = pytest.mark.skipif(
    not _worker_ready(), reason="set JOINERY_WORKER_TESTS=1 with the creative worker"
)

#: A small modelling session: a mug body, its bevel, its handle; each step takes long
#: enough for the timed snapshot between steps.
CODE = """
import time
bpy.ops.mesh.primitive_cylinder_add(radius=0.4, depth=0.9, location=(0, 0, 0.45))
body = bpy.context.active_object
body.name = 'MugBody'
time.sleep(2.3)
# Bevelling the rim
bevel = body.modifiers.new('Bevel', 'BEVEL')
bevel.width = 0.05
bevel.segments = 3
time.sleep(2.3)
# Adding the handle
bpy.ops.mesh.primitive_torus_add(major_radius=0.22, minor_radius=0.05,
    location=(0.45, 0, 0.45), rotation=(1.5708, 0, 0))
bpy.context.active_object.name = 'MugHandle'
time.sleep(2.3)
"""


def test_blender_streams_at_least_three_frames_of_a_small_recipe(
    tmp_path: Path,
) -> None:
    project = tmp_path / "stage"
    (project / "recipes").mkdir(parents=True)
    (project / "art/sources").mkdir(parents=True)
    script = "recipes/mug.py"
    (project / script).write_text(BLENDER.script("art/sources/mug.blend", "", CODE, []))
    messages: list[str] = []

    async def report(_p: float, _t: float | None, message: str | None) -> None:
        messages.append(message or "")

    async def run() -> Any:
        live = Live(project, "blender", "art/sources/mug.blend", labels=("Make a mug",))
        with reporting(report):
            argv = live.argv(BLENDER.replay_argv(script), script)
            async with live:
                return await run_offline(argv, project, 300, warm=False)

    result = asyncio.run(run())
    assert result.ok, result.output[-3000:]
    frames = [json.loads(m) for m in messages]
    steps = [f["step"] for f in frames]
    assert len(frames) >= 3, (steps, result.output[-2000:])
    # A timed frame says the section it shows done; the last is the operation's note.
    assert "Bevelling the rim" in steps
    assert steps[-1] == "Make a mug"
    for frame in frames:
        assert png_ok(project / frame["image"])
    # The saved model holds no trace of the previews: no camera, no extra scene.
    assert (project / "art/sources/mug.blend").is_file()
    assert "JOINERY_PROGRESS_SKIPPED" not in result.output
    # Through the relay, as the gateway passes them on: moved out of the stage.
    relay = Relay(interval=0.0)
    events = [e for m in messages for e in relay.offer(m, project, "c1", "tx")]
    assert len(events) == len(frames)
    keep = os.environ.get("JOINERY_LIVE_FRAMES")
    if keep:
        Path(keep).mkdir(parents=True, exist_ok=True)
        for event in events:
            shutil.copy(event["image"], Path(keep) / Path(event["image"]).name)
    relay.close()


def test_saved_model_is_unchanged_by_the_previews(tmp_path: Path) -> None:
    """The same recipe, live and replayed, saves the same objects and scenes."""
    project = tmp_path / "stage"
    (project / "recipes").mkdir(parents=True)
    (project / "art/sources").mkdir(parents=True)
    script = "recipes/mug.py"
    (project / script).write_text(BLENDER.script("art/sources/mug.blend", "", CODE, []))
    describe = (
        "import bpy, json; print('FACTS:' + json.dumps({'scenes': sorted(s.name for s in "
        "bpy.data.scenes), 'objects': sorted(o.name for o in bpy.data.objects), "
        "'cameras': len(bpy.data.cameras), 'images': sorted(bpy.data.images.keys())}))"
    )

    async def facts(live: bool) -> str:
        async def report(_p: float, _t: float | None, _m: str | None) -> None:
            return None

        runner = Live(project, "blender", "art/sources/mug.blend")
        with reporting(report if live else None):
            argv = runner.argv(BLENDER.replay_argv(script), script)
            async with runner:
                ran = await run_offline(argv, project, 300, warm=False)
        assert ran.ok, ran.output[-2000:]
        got = await run_offline(
            [
                "blender",
                "--background",
                "art/sources/mug.blend",
                "--python-expr",
                describe,
            ],
            project,
            120,
            warm=False,
        )
        return next(
            line for line in got.output.splitlines() if line.startswith("FACTS:")
        )

    assert asyncio.run(facts(True)) == asyncio.run(facts(False))
