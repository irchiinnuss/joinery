"""Live frames of an asset being made (joinery.asset_progress, ADR 0096)."""

from __future__ import annotations

import asyncio
import builtins
import json
import sys
from pathlib import Path
from typing import Any

from joinery import asset_progress
from joinery.asset_progress import (
    BINDING,
    END_CALL,
    KIND,
    PROGRESS_DIR,
    START_CALL,
    Live,
    Relay,
    Throttle,
    reporting,
    wrapper,
)
from joinery.png_ok import PNG_END, PNG_HEAD
from joinery.tools.blender import MODULE as BLENDER
from joinery.tools.krita import MODULE as KRITA

PNG = PNG_HEAD + b"frame" + PNG_END


def _frame(stage: Path, name: str, data: bytes = PNG) -> str:
    folder = stage / PROGRESS_DIR / "run1"
    folder.mkdir(parents=True, exist_ok=True)
    (folder / name).write_bytes(data)
    return f"{PROGRESS_DIR}/run1/{name}"


def _message(image: str, index: int, step: str = "Bevelling the handle") -> str:
    return json.dumps(
        {
            "kind": KIND,
            "tool": "blender",
            "source": "art/sources/mug.blend",
            "outputs": ["art/models/mug.glb"],
            "step": step,
            "index": index,
            "image": image,
        }
    )


def test_throttle_sends_at_most_one_per_interval_and_drops_stale() -> None:
    throttle = Throttle(0.5)
    assert throttle.offer("a", 0.0) == "a"
    assert throttle.offer("b", 0.1) is None
    assert throttle.offer("c", 0.2) is None
    assert throttle.dropped == ["b"]
    # The waiting frame is stale once a newer one can go.
    assert throttle.offer("d", 0.6) == "d"
    assert throttle.dropped == ["b", "c"]
    assert throttle.flush() is None
    assert throttle.offer("e", 0.7) is None
    assert throttle.flush() == "e"


def test_relay_moves_throttles_and_shapes_events(tmp_path: Path) -> None:
    stage = tmp_path / "stage"
    now = [0.0]
    relay = Relay(0.5, clock=lambda: now[0])
    sent: list[dict[str, Any]] = []
    for index, moment in enumerate([0.0, 0.1, 0.2, 0.7]):
        now[0] = moment
        image = _frame(stage, f"{index:04d}.png")
        sent += relay.offer(_message(image, index), stage, "call1", "tx1")
        # Every frame leaves the stage at once, whether it shows or not.
        assert not (stage / image).exists()
    assert [event["index"] for event in sent] == [0, 3]
    first = sent[0]
    assert set(first) == {
        "kind",
        "call",
        "tool",
        "app",
        "step",
        "index",
        "image",
        "source",
        "transaction_id",
    }
    assert first["kind"] == "asset_progress"
    assert first["app"] == "Blender"
    assert first["call"] == "call1" and first["transaction_id"] == "tx1"
    assert first["step"] == "Bevelling the handle"
    assert Path(first["image"]).is_file()
    assert Path(first["image"]).parent == relay.folder
    # The frames that never showed are gone; only shown ones stay for the session.
    assert sorted(p.name for p in relay.folder.iterdir()) == [
        "call1-0000.png",
        "call1-0003.png",
    ]
    now[0] = 0.8
    sent = relay.offer(_message(_frame(stage, "0004.png"), 4), stage, "call1", "tx1")
    assert sent == []
    # The newest frame still waiting shows when the call ends.
    assert [event["index"] for event in relay.finish("call1")] == [4]
    assert len(relay.frames("tx1")) == 3
    media = relay.attach("tx1", [{"path": "art/models/mug.glb"}, {"path": "x.gd"}])
    assert [m["step"] for m in media[0]["made"]] == ["Bevelling the handle"] * 3
    assert "made" not in media[1]
    folder = relay.folder
    relay.close()
    assert not folder.exists()


def test_relay_ignores_what_is_not_a_whole_frame_in_the_stage(tmp_path: Path) -> None:
    stage = tmp_path / "stage"
    outside = tmp_path / "elsewhere.png"
    outside.write_bytes(PNG)
    relay = Relay()
    assert relay.offer("Working…", stage, "c") == []
    assert relay.offer(json.dumps({"kind": "other"}), stage, "c") == []
    assert relay.offer(_message("../elsewhere.png", 0), stage, "c") == []
    assert outside.exists()
    half = _frame(stage, "0000.png", PNG_HEAD + b"cut short")
    assert relay.offer(_message(half, 0), stage, "c") == []
    assert relay.finish("c") == []


def test_recipes_bind_a_snapshot_that_does_nothing_on_replay() -> None:
    script = BLENDER.script("art/sources/mug.blend", "", "print('modelling')", [])
    lines = script.splitlines()
    assert lines.index(BINDING) < lines.index(START_CALL)
    assert lines.index(START_CALL) < lines.index("print('modelling')")
    assert lines.index("print('modelling')") < lines.index(END_CALL)
    painting = KRITA.script("art/sources/a.kra", "", "pass", ["art/a.png"])
    assert START_CALL in painting and END_CALL in painting
    scope: dict[str, Any] = {}
    exec(BINDING + "\n" + START_CALL + "\n" + END_CALL, scope)  # noqa: S102
    assert scope["joinery_snapshot"]("x", "end") is None


def test_live_run_swaps_in_the_wrapper_only_when_frames_have_somewhere_to_go(
    tmp_path: Path,
) -> None:
    argv = ["blender", "--background", "--python", "recipes/a.py"]
    live = Live(tmp_path, "blender", "art/sources/mug.blend")
    assert live.argv(argv, "recipes/a.py") == argv

    async def report(_p: float, _t: float | None, _m: str | None) -> None:
        return None

    with reporting(report):
        swapped = live.argv(argv, "recipes/a.py")
        assert Live(tmp_path, "inkscape", "a.svg").argv(argv, "recipes/a.py") == argv
    runner = tmp_path / PROGRESS_DIR / live.run / "run.py"
    assert swapped == argv[:-1] + [runner.relative_to(tmp_path).as_posix()]
    text = runner.read_text()
    compile(text, "run.py", "exec")
    assert "'recipes/a.py'" in text and "bpy.ops.render.render" in text


#: A renderer for tests: writes a whole PNG, as the tool's render would.
FAKE_RENDER = f"""
def _jl_render(path, size):
    with open(path, 'wb') as out:
        out.write({PNG!r})
    return True
"""


def test_wrapper_snapshots_start_timed_steps_and_end(tmp_path: Path) -> None:
    recipes = tmp_path / "recipes"
    recipes.mkdir()
    recipe = recipes / "a.py"
    recipe.write_text(
        f"""import time
{BINDING}
{START_CALL}
# Bevel the handle
for _ in range(6):
    time.sleep(0.03)
# Add the rim
for _ in range(6):
    time.sleep(0.03)
{END_CALL}
assert __file__.endswith('a.py')
"""
    )
    folder = tmp_path / "frames"
    settings = {
        "folder": str(folder),
        "labels": ["Shape the mug"],
        "gap": 0.05,
        "min_gap": 0.0,
        "size": 64,
        "scripts": str(recipes),
    }
    text = wrapper("blender", str(recipe), settings, renderer=FAKE_RENDER)
    trace = sys.gettrace()
    try:
        exec(compile(text, "run.py", "exec"), {"__name__": "__main__"})  # noqa: S102
    finally:
        sys.settrace(trace)
    rows = [
        json.loads(line) for line in (folder / "frames.jsonl").read_text().splitlines()
    ]
    steps = [row["step"] for row in rows]
    assert len(rows) >= 3
    assert steps[0] == "Opening the document"
    assert steps[-1] == "Shape the mug"
    assert "Bevel the handle" in steps and "Add the rim" in steps
    assert [row["index"] for row in rows] == list(range(len(rows)))
    assert all((folder / row["image"]).read_bytes() == PNG for row in rows)
    # Nothing of the hook is left behind (a warm Blender serves the next run).
    assert not hasattr(builtins, "joinery_snapshot")


def test_live_reports_whole_frames_as_they_land(tmp_path: Path) -> None:
    got: list[dict[str, Any]] = []

    async def report(_p: float, _t: float | None, message: str | None) -> None:
        got.append(json.loads(message or "{}"))

    async def run() -> None:
        live = Live(
            tmp_path, "blender", "art/sources/mug.blend", ("art/models/mug.glb",)
        )
        with reporting(report):
            async with live:
                live.folder.mkdir(parents=True)
                (live.folder / "0000.png").write_bytes(PNG)
                (live.folder / "0001.png").write_bytes(PNG_HEAD)
                (live.folder / "frames.jsonl").write_text(
                    json.dumps({"index": 0, "step": "Start", "image": "0000.png"})
                    + "\n"
                    + json.dumps({"index": 1, "step": "Cut", "image": "0001.png"})
                    + "\n"
                    + '{"index": 2'
                )
                await live.check()

    asyncio.run(run())
    assert [frame["step"] for frame in got] == ["Start"]
    assert got[0]["image"].startswith(PROGRESS_DIR + "/")
    assert got[0]["outputs"] == ["art/models/mug.glb"]


def test_material_maker_exports_are_its_frames(tmp_path: Path) -> None:
    out = tmp_path / "art/materials/brick"
    out.mkdir(parents=True)
    (out / "old.png").write_bytes(PNG)
    got: list[dict[str, Any]] = []

    async def report(_p: float, _t: float | None, message: str | None) -> None:
        got.append(json.loads(message or "{}"))

    async def run() -> None:
        with reporting(report):
            async with Live(
                tmp_path, "material-maker", "art/sources/brick.ptex", watch=str(out)
            ) as live:
                (out / "brick_albedo.png").write_bytes(PNG)
                await live.check()

    asyncio.run(run())
    assert [frame["step"] for frame in got] == ["Exported brick_albedo"]
    assert (tmp_path / got[0]["image"]).read_bytes() == PNG


def test_interval_allows_at_most_two_frames_a_second() -> None:
    assert asset_progress.INTERVAL >= 0.5
