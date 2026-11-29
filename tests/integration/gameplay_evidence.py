"""Exercise the capture, comparison and reviewed keep paths with Godot."""

from __future__ import annotations

import asyncio
import json
import shlex
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from bridge import play_evidence
from evals import focused_replay_ab, vault_fixture
from joinery import auto_accept, focused_replay, playtest, tuning
from joinery.gateway_rpc import GatewayRPC, rpc
from tests.blueprints.godot_run import make_project
from tests.test_crew import CrewTest


async def capture(root: Path) -> None:
    project = make_project(root, "blank")
    _, fixture = vault_fixture.install(project)
    report = project / ".joinery/reports/test-moment"
    report.mkdir(parents=True)
    shutil.copyfile(fixture, report / "replay.replay")
    data = {
        "format": "joinery-bug-report",
        "version": 1,
        "id": report.name,
        "scene": "res://game/door.tscn",
        "frame": 60,
        "note": "The vault door",
        "state": {"door": "closed"},
        "replay": "replay.replay",
    }
    (report / "report.json").write_text(json.dumps(data))
    (report / "log.txt").write_text("Door locked")
    test = CrewTest(project)
    crew = test.crew()
    try:
        result = await focused_replay.tool(
            test.gateway, {"name": "capture:test-moment", "frame": 60}
        )
        assert (
            result["status"] == "passed_through" and result["scene"] == data["scene"]
        ), result
        assert (
            "closed" in result["captured_state"] and result["log_tail"] == "Door locked"
        ), result
        original = (report / "replay.replay").read_text()
        lines = original.splitlines()
        header = json.loads(lines[0])
        (report / "replay.replay").write_text(
            "\n".join([json.dumps({**header, "partial": True}), *lines[1:]])
        )
        result = await focused_replay.tool(
            test.gateway, {"name": "capture:test-moment"}
        )
        assert result["status"] == "captured" and result["trace"]["inputs"], result
        (report / "replay.replay").write_text(original)
        auto_accept.set_enabled(project, True)
        task = await play_evidence.keep_capture(
            crew, test.gateway, test.prompt(), {"id": "test-moment"}
        )
        assert task.job is not None
        await task.job
        assert task.state == "in_review", (task.state, task.message, test.events[-4:])
        kept = project / "tests/replays/moment-test-moment.replay"
        assert not kept.exists()
        assert task.gateway.transaction is not None
        assert (
            task.gateway.transaction.stage / kept.relative_to(project)
        ).read_text() == original
        await crew.decide(task.transaction_id, True)
        assert kept.read_text() == original
    finally:
        await crew.close()
        await test.gateway.close()


async def tune(root: Path) -> None:
    project = make_project(root, "platformer-2d")
    test = CrewTest(project)
    crew = test.crew()
    peer = GatewayRPC(test.gateway, role="lead")
    await peer.start()
    try:
        before = tuning.values(project)
        settings = {"jump_velocity": 325.0, "look_ahead": 30.0, "coyote_time": 0.13}
        result = await rpc(peer.path, "compare_tuning", {"after": settings})
        assert result["after"]["height"] > result["before"]["height"], result
        assert result["after"]["camera"] > result["before"]["camera"], result
        assert result["after"]["coyote"] > result["before"]["coyote"], result
        assert result["before"]["run_distance"] == result["after"]["run_distance"], (
            result
        )
        assert tuning.values(project) == before
        auto_accept.set_enabled(project, True)
        task = await play_evidence.keep_tuning(
            crew, test.prompt(), {"before": before, "after": settings}
        )
        assert task.job is not None
        await task.job
        assert task.state == "in_review", (task.state, task.message, test.events[-4:])
        assert tuning.values(project) == before
        await crew.decide(task.transaction_id, False)
        assert tuning.values(project) == before
        print("Tuning metrics:", result, flush=True)
    finally:
        await peer.close()
        await crew.close()
        await test.gateway.close()


def previews(root: Path) -> None:
    project = root / "game-platformer-2d"
    binary = shlex.quote(str(playtest.godot_binary()))
    wrapper = root / "headless-preview"
    wrapper.write_text(
        "#!/bin/sh\n"
        "for arg do\n"
        f'  if [ "$arg" = --import ]; then exec {binary} "$@"; fi\n'
        "done\n"
        f'exec {binary} --headless --fixed-fps 60 --quit-after 120 "$@"\n'
    )
    wrapper.chmod(0o700)
    before = tuning.values(project)
    for after in ({}, {"jump_velocity": 325.0}):
        with subprocess.Popen(
            [
                sys.executable,
                "-c",
                "from joinery.cli import main; raise SystemExit(main())",
                "tune",
                "play",
                "--project",
                str(project),
                "--godot",
                str(wrapper),
                "--before",
                json.dumps(before),
                "--after",
                json.dumps(after),
            ],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
        ) as preview:
            try:
                code = preview.wait(timeout=90)
                assert preview.stdout is not None
                output = preview.stdout.read()
                assert (
                    code == 0
                    and "Godot Engine" in output
                    and "SCRIPT ERROR" not in output
                ), output
            finally:
                if preview.poll() is None and preview.stdin is not None:
                    preview.stdin.close()
    assert tuning.values(project) == before


def grades(root: Path) -> None:
    movement = focused_replay_ab.scenario(root / "movement", "movement")
    passed, evidence = movement.grade()
    assert not passed and "diverg" in evidence.lower(), evidence
    path = movement.project / tuning.PLAYER
    path.write_text(
        path.read_text().replace("\t\tpass\n", focused_replay_ab.MOVEMENT_BUG, 1)
    )
    passed, evidence = movement.grade()
    assert passed, evidence

    fixture = focused_replay_ab.scenario(root / "tuning", "tuning")
    assert not fixture.grade()[0]
    before = tuning.values(fixture.project)
    tuning.apply(fixture.project, before, {"jump_velocity": 325.0})
    passed, evidence = fixture.grade()
    assert passed, evidence
    tuning.apply(fixture.project, tuning.values(fixture.project), {"look_ahead": 40.0})
    assert not fixture.grade()[0]


def main() -> None:
    with TemporaryDirectory(prefix="joinery-gameplay-evidence-") as temp:
        root = Path(temp)
        asyncio.run(capture(root))
        asyncio.run(tune(root))
        previews(root)
        grades(root)
    print("gameplay evidence: ok")


if __name__ == "__main__":
    main()
