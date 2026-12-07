"""A proposed plan connects the project's tools while the plan is said, so its build
doesn't wait 12-16 s for them first."""

from __future__ import annotations

import asyncio
from pathlib import Path
from typing import Any

import pytest

from joinery.gateway import ProjectGateway


def test_warming_connects_once_and_the_build_reuses_it(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "joinery.toml").write_text('[tools]\nenabled = ["godot"]\n')
    gateway = ProjectGateway(tmp_path)
    calls: list[str] = []
    said: list[str] = []

    async def discover(progress: Any) -> dict[str, Any]:
        progress("Connecting project tools…")
        calls.append("discover")
        await asyncio.sleep(0.05)
        return {"servers": [{"name": "godot", "connected": True}], "tools": []}

    monkeypatch.setattr(gateway, "_discover", discover)
    monkeypatch.setattr(gateway, "progress", said.append)

    async def run() -> None:
        gateway.warm_tools()
        gateway.warm_tools()  # one warm-up at a time
        await asyncio.sleep(0.01)
        result = await gateway.discover()  # waits for the warm-up, then reuses it
        assert result["servers"][0]["connected"] is True
        await gateway.close()

    asyncio.run(run())
    assert calls == ["discover"]
    assert said == []  # quiet: the card says nothing for the warm-up


def test_warming_without_a_running_loop_does_nothing(tmp_path: Path) -> None:
    (tmp_path / "project.godot").write_text("config_version=5\n")
    (tmp_path / "joinery.toml").write_text('[tools]\nenabled = ["godot"]\n')
    gateway = ProjectGateway(tmp_path)
    gateway.warm_tools()
    assert gateway._warming is None
