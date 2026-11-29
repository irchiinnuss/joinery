"""Write tests/fixtures/host_events.jsonl and ui_messages.jsonl from bridge/protocol.py.

Run from the repository root:
    uv run python rs/crates/joinery-protocol/tests/gen_fixtures.py

Each line is a message exactly as the host sends it: ``json.dumps(model.model_dump())``.
"""

from __future__ import annotations

import json
from pathlib import Path

from bridge.models import ModelChoice, Selection
from bridge.protocol import (
    AssetProgress,
    Cancel,
    Decision,
    Done,
    EditorAction,
    Execution,
    Message,
    MessageDelta,
    Models,
    Preview,
    Prompt,
    Step,
    ToolActivity,
    Trail,
    Usage,
)

HERE = Path(__file__).parent / "fixtures"

HOST = [
    Step(text="Model the crate"),
    Step(text="Bake", tool="blender", status="running"),
    ToolActivity(server="blender", tool="add_mesh"),
    ToolActivity(server="web", tool="fetch", allowed=False, reason="Stopped", call_id="c1"),
    Trail(text="Reading res://main.tscn"),
    Trail(
        id="t1",
        text="Edited player.gd",
        state="done",
        note="tool",
        file="player.gd",
        added=4,
        removed=1,
        picture="/tmp/x.png",
        path="res://player.gd",
    ),
    Trail(text="Thinking about the door", note="thought", state="skipped"),
    AssetProgress(call="c2", tool="blender", image="/tmp/f0.png"),
    AssetProgress(
        call="c2",
        tool="blender",
        app="Blender",
        step="bevel",
        index=3,
        image="/tmp/f3.png",
        source="art/crate.blend",
        transaction_id="tx9",
    ),
    Preview(transaction_id="tx9", before="/b.png", after="/a.png"),
    Preview(transaction_id="tx9", before="/b.ogg", after="/a.ogg", media="audio"),
    Message(text="Done — see the crate."),
    Message(text="Can't do that", level="refuse", details="stderr: ünïcode ✓"),
    MessageDelta(text="Hel"),
    MessageDelta(text="lo\nworld", new_message=True),
    EditorAction(
        request_id="r1",
        payload={"op": "move", "node": "Door", "to": [1.0, 0, -2], "deep": {"a": None}},
        context={"scene": "res://main.tscn"},
        targets=("@Door",),
    ),
    EditorAction(
        request_id="r2",
        payload={},
        context={},
        targets=(),
        owner="task-1",
        staged={"res://m.glb": "/stage/m.glb"},
    ),
    Execution(model="opus", name="Opus", mode="thorough"),
    Execution(model="haiku", name="Haiku", effort="low", mode="fast"),
    Models(models=[]),
    Models(
        models=[
            ModelChoice(id="opus", name="Opus", efforts=("low", "high"), default_effort="high", is_default=True),
            ModelChoice(id="haiku", name="Haiku"),
        ]
    ),
    Usage(),
    Usage(model="opus", context_used=1200, context_window=200000, input_tokens=5000, output_tokens=300, cached_tokens=4000),
    Done(),
    Done(ok=False),
]

UI = [
    Prompt(text="Make the door red", project_dir="/p"),
    Prompt(
        text="x",
        targets=("@Door",),
        project_dir="/p",
        target_context=({"id": "@Door"},),
        editor_context={"scene": "res://main.tscn"},
        selection=Selection(mode="fast", model="haiku", effort="low"),
        model="haiku",
        effort="low",
        attachments=("/p/.joinery/attachments/a.png",),
        primer="Earlier...",
        rules="Rules",
    ),
    Decision(transaction_id="tx9", accept=True),
    Decision(transaction_id="tx9", accept=False),
    Cancel(),
]


def write(name: str, models: list) -> None:
    lines = [json.dumps(m.model_dump(mode="json")) for m in models]
    (HERE / name).write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    HERE.mkdir(exist_ok=True)
    write("host_events.jsonl", HOST)
    write("ui_messages.jsonl", UI)
