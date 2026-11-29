"""Reviewed changes explicitly requested from gameplay evidence."""

from __future__ import annotations

import hashlib
from pathlib import Path
from typing import Any

from bridge.crew import Crew, Task
from bridge.protocol import Prompt
from joinery import bug_reports, focused_replay, replays, tuning
from joinery.gateway import ProjectGateway


async def keep_capture(
    crew: Crew, gateway: ProjectGateway, prompt: Prompt, data: dict[str, Any]
) -> Task:
    report = bug_reports.find(gateway.project, str(data.get("id", "")))
    source = report.replay
    if source is None:
        raise ValueError(
            "This moment has no recording to keep. Start play with /record."
        )
    replay = replays.read(source)
    if not replay.steady or replay.header.get("partial") or not replay.checks:
        raise ValueError(
            "Keep a complete fixed-rate recording with checkpoints. Start play with /record."
        )
    expected = hashlib.sha256(source.read_bytes()).digest()

    async def verify(lane: ProjectGateway) -> None:
        result = await focused_replay.tool(
            lane, {"name": f"capture:{report.id}", "source": "current"}
        )
        if result["status"] != "passed" or result["checks"] != replay.checks:
            raise ValueError(
                "The recording must pass against the saved game before it can be kept."
            )

    name = f"moment-{report.id}"

    def edit(stage: Path) -> None:
        if hashlib.sha256(source.read_bytes()).digest() != expected:
            raise ValueError("The capture changed while it was being verified.")
        replays.add(stage, source, name)

    return await crew.start_scripted(
        "Keep the captured replay",
        f"Save {name} as a regression check.",
        [],
        prompt=prompt,
        targets=[str(replays.FOLDER / f"{name}.replay")],
        facts=[f"Verified {replay.checks} checkpoints against the saved game"],
        edit=edit,
        verify=verify,
        require_review=True,
    )


async def keep_tuning(crew: Crew, prompt: Prompt, data: dict[str, Any]) -> Task:
    before = data.get("before")
    after = data.get("after")
    if not isinstance(before, dict) or not isinstance(after, dict):
        raise TypeError("Select settings in Tune gameplay first.")
    after = tuning.checked(after)
    after = {key: value for key, value in after.items() if value != before.get(key)}
    if not after:
        raise ValueError("Change a setting before keeping it.")
    return await crew.start_scripted(
        "Keep gameplay tuning",
        "Apply the settings selected in Tune gameplay.",
        [],
        prompt=prompt,
        targets=[tuning.PLAYER],
        facts=[
            f"{tuning.PARAMETERS[key][0]} {before.get(key)} → {value:g}"
            for key, value in after.items()
        ],
        edit=lambda stage: tuning.apply(stage, before, after),
        require_review=True,
    )
