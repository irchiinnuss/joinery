"""Real offline replay, staged repair, cache reuse and a platformer probe."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from evals import vault_fixture
from joinery import focused_replay, replays
from joinery.gateway import ProjectGateway
from joinery.gateway_rpc import GatewayRPC, rpc
from joinery.transactions import FileTransaction
from tests.blueprints.godot_run import make_project
from tests.blueprints.test_replays import _project, _record


async def vault(root: Path) -> None:
    project = make_project(root, "blank")
    script, _ = vault_fixture.install(project)
    good = script.read_text()
    script.write_text(good.replace(" and key:", ":"))
    gateway = ProjectGateway(project)
    request = {"name": "vault", "source": "current", "frame": 60}
    peer = GatewayRPC(gateway, role="lead")
    await peer.start()
    try:
        before = await rpc(peer.path, "run_replay", request)
    finally:
        await peer.close()
    assert before["status"] == "diverged" and before["frame"] == 60, before
    assert before["trace"]["last_press"]["event"] == "ui_accept pressed", before
    cached = await focused_replay.tool(gateway, request)
    assert cached["cached"] and cached["snapshot"] == before["snapshot"], cached

    tx = FileTransaction(project)
    tx.begin("Repair the vault")
    gateway.transaction = tx
    (tx.stage / "game/door.gd").write_text(good)
    staged = await focused_replay.tool(gateway, {"name": "vault", "source": "staged"})
    assert staged["ok"] and staged["checks"] >= 3, staged
    short = await focused_replay.tool(gateway, {**request, "source": "staged"})
    assert short["status"] == "passed_through" and short["through"] == 60, short
    assert script.read_text() != good and tx.state == "staging"
    print(
        f"Vault · first replay {before['elapsed_ms']} ms · cache {cached['elapsed_ms']} ms",
        flush=True,
    )
    await gateway.close()


async def jump(root: Path) -> None:
    project = _project(root, "platformer-2d")
    recording = _record(project, root / "walk.replay")
    kept = replays.add(project, recording.path)
    lines = [json.loads(line) for line in kept.read_text().splitlines()]
    frame = next(
        row["f"]
        for row in lines
        if any(item.get("a") == "jump" and item.get("d") for item in row.get("e", []))
    )
    gateway = ProjectGateway(project)
    result = await focused_replay.tool(
        gateway, {"name": "walk", "frame": frame, "probe": True}
    )
    assert result["ok"] and result["probe_available"], result
    sampled = result["probe"]
    assert any(row["jump_pressed"] for row in sampled), sampled
    assert any(row["jump_accepted"] for row in sampled), sampled
    assert any(row["vertical_velocity"] < 0 for row in sampled), sampled
    tx = FileTransaction(project)
    tx.begin("Check the jump")
    gateway.transaction = tx
    staged = await focused_replay.tool(
        gateway, {"name": "walk", "source": "staged", "frame": frame, "probe": True}
    )
    assert staged["probe"] == sampled, staged
    (evidence,) = await focused_replay.review_samples(gateway, tx.stage)
    assert evidence["baseline_probe"] == evidence["probe"] == sampled
    (tx.stage / "probe-invalidation.txt").write_text("After the last probe.")
    assert not await focused_replay.review_samples(gateway, tx.stage)
    print(
        f"Jump · frame {frame} · {len(sampled)} samples · {result['elapsed_ms']} ms",
        flush=True,
    )
    await gateway.close()


async def main() -> None:
    with TemporaryDirectory(prefix="joinery-focused-integration-") as temporary:
        root = Path(temporary)
        await vault(root)
        await jump(root)


if __name__ == "__main__":
    asyncio.run(main())
