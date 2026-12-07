"""Property fuzz of the chat host's input framing (bridge.stdio, bridge.early_input,
bridge.remote_channel.Inputs).

The editor writes one JSON message per line. Whatever arrives instead (random bytes,
broken or partial JSON, a list, deep nesting, a line over the size limit, a line cut
by the end of the input), the host warns and reads on: it neither crashes nor stops
reading, and a ``shutdown`` line after it still ends the host cleanly (exit 0).
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any
from unittest.mock import AsyncMock

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from bridge import stdio
from bridge.early_input import EarlyInput
from bridge.remote_channel import Inputs
from tests.test_chats import FakeBridge, FakeGateway, FakeRPC

#: A small limit stands in for the host's 1 MB, so an oversized line stays cheap.
LIMIT = 2048

#: Kinds the stand-in host answers without an agent turn (FakeGateway has no more).
SAFE_KINDS = ["editor_focus", "nothing_like_this", "decision", "", "cancel"]
JSONISH: st.SearchStrategy[Any] = st.recursive(
    st.none() | st.booleans() | st.integers() | st.text(max_size=20),
    lambda inner: (
        st.lists(inner, max_size=3)
        | st.dictionaries(st.text(max_size=5), inner, max_size=3)
    ),
    max_leaves=8,
)


@st.composite
def frame(draw: st.DrawFn) -> bytes:
    """One line the editor might send, without its newline."""
    how = draw(
        st.sampled_from(
            ["message", "json", "bytes", "broken", "deep", "huge", "bom", "empty"]
        )
    )
    if how == "message":
        body = {
            "kind": draw(st.sampled_from(SAFE_KINDS)),
            "transaction_id": draw(st.text(max_size=8)),
        }
        return json.dumps(body).encode()
    if how == "json":
        return json.dumps(draw(JSONISH)).encode()
    if how == "bytes":
        return draw(st.binary(max_size=200)).replace(b"\n", b" ")
    if how == "broken":
        text = json.dumps({"kind": "editor_focus", "x": draw(st.text(max_size=30))})
        return text[: draw(st.integers(0, len(text) - 1))].encode()
    if how == "deep":
        depth = draw(st.integers(100, 5000))
        return b"[" * depth + b"]" * depth
    if how == "huge":
        return b"x" * draw(st.integers(LIMIT + 1, LIMIT * 4))
    if how == "bom":
        return b"\xef\xbb\xbf" + json.dumps({"kind": "editor_focus"}).encode()
    return b""


def _quiet_host(monkeypatch: pytest.MonkeyPatch, events: list[dict[str, Any]]) -> None:
    monkeypatch.setattr(stdio, "emit", events.append)
    monkeypatch.setattr(stdio, "Bridge", FakeBridge)
    monkeypatch.setattr(stdio, "ProjectGateway", FakeGateway)
    monkeypatch.setattr(stdio, "GatewayRPC", FakeRPC)
    monkeypatch.setattr(stdio, "Specialists", lambda *_a: AsyncMock())
    monkeypatch.setattr(stdio, "game_suggestions", lambda _p: {"kind": "suggestions"})


@pytest.fixture(scope="module")
def project(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("framing")
    (root / "project.godot").write_text("config_version=5\n")
    return root


@settings(
    max_examples=150,
    database=None,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.function_scoped_fixture],
)
@given(
    frames=st.lists(frame(), max_size=8),
    cuts=st.lists(st.integers(1, 64), min_size=1, max_size=8),
)
def test_any_input_leaves_the_host_reading(
    frames: list[bytes],
    cuts: list[int],
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    events: list[dict[str, Any]] = []
    _quiet_host(monkeypatch, events)
    data = b"".join(f + b"\n" for f in frames) + b'{"kind": "shutdown"}\n'

    async def reader(_stream: Any) -> tuple[asyncio.StreamReader, Any]:
        stream = asyncio.StreamReader(limit=LIMIT)

        async def feed() -> None:
            # In pieces, as a pipe delivers it: lines cut anywhere.
            at, i = 0, 0
            while at < len(data):
                size = cuts[i % len(cuts)] * 37
                stream.feed_data(data[at : at + size])
                at, i = at + size, i + 1
                await asyncio.sleep(0)
            stream.feed_eof()

        asyncio.get_running_loop().create_task(feed())
        return stream, type("T", (), {"close": lambda self: None})()

    monkeypatch.setattr(stdio, "input_reader", reader)

    async def run() -> int:
        return await asyncio.wait_for(stdio.serve(project, "claude"), 20)

    assert asyncio.run(run()) == 0, [e for e in events if e.get("level") == "warn"]


def test_an_oversized_line_is_refused_once_and_reading_goes_on() -> None:
    async def go() -> list[bytes]:
        reader = asyncio.StreamReader(limit=LIMIT)
        reader.feed_data(b"a" * (LIMIT * 3) + b"\n" + b'{"kind": "x"}\n')
        reader.feed_eof()
        inputs = Inputs(EarlyInput(reader), None)
        got: list[bytes] = []
        failures = 0
        while True:
            try:
                line, _origin = await asyncio.wait_for(inputs.readline(), 5)
            except ValueError:
                failures += 1
                assert failures == 1, "the same failure again: the input is stuck"
                continue
            if not line:
                return got
            got.append(line)

    assert asyncio.run(go()) == [b'{"kind": "x"}\n']


@pytest.mark.parametrize(
    ("line", "limit"),
    [(b"a" * (LIMIT * 3), LIMIT), (b"[" * 100_000 + b"]" * 100_000, 1_000_000)],
    ids=["oversized", "deeply-nested"],
)
def test_a_bad_line_while_connecting_does_not_end_the_input(
    line: bytes, limit: int
) -> None:
    async def go() -> tuple[bool, bool]:
        reader = asyncio.StreamReader(limit=limit)
        early = EarlyInput(reader)
        reader.feed_data(line + b"\n")
        connected = asyncio.Event()

        async def connect() -> None:
            await connected.wait()

        from bridge.early_input import connect_or_end

        task = asyncio.ensure_future(connect_or_end(connect(), early))
        await asyncio.sleep(0.05)
        connected.set()
        ok = await asyncio.wait_for(task, 5)
        return ok, early.ended

    assert asyncio.run(go()) == (True, False)
