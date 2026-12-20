"""A chat's Claude Code process stays for its next turn: one stream-json message a
turn, no start-up, MCP proxy start or transcript reload between them; a turn that
would start it differently starts a new one, which resumes the session."""

from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path

import pytest

from bridge import claude_session
from bridge.claude_session import ClaudeSession
from bridge.codex_session import helper_ends
from bridge.protocol import Done, MessageDelta, Prompt, Usage
from bridge.trail import Calls

#: A Claude Code stand-in that answers each stream-json message it reads, and stays.
CLAUDE = """#!/usr/bin/env python3
import json, sys
from pathlib import Path
if '--help' in sys.argv:
    print('--effort --output-format --verbose --include-partial-messages')
    print('--permission-prompts --allowedTools --append-system-prompt --settings')
    print('--mcp-config --strict-mcp-config --resume --session-id --model')
    raise SystemExit(0)
with open(Path(__file__).with_name('argv.jsonl'), 'a') as log:
    log.write(json.dumps(sys.argv[1:]) + '\\n')
flag = '--resume' if '--resume' in sys.argv else '--session-id'
session = sys.argv[sys.argv.index(flag) + 1]
cost = 0.0
for line in sys.stdin:
    message = json.loads(line)
    with open(Path(__file__).with_name('stdin.jsonl'), 'a') as log:
        log.write(json.dumps(message) + '\\n')
    cost += 0.5
    def out(e):
        e['session_id'] = session
        print(json.dumps(e), flush=True)
    out({'type': 'system', 'subtype': 'init'})
    out({'type': 'stream_event', 'event': {'delta': {'type': 'text_delta', 'text': 'Hi'}}})
    out({'type': 'result', 'subtype': 'success', 'total_cost_usd': cost,
         'usage': {'input_tokens': 10, 'output_tokens': 2}})
"""


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    script = tmp_path / "bin/claude"
    script.parent.mkdir()
    script.write_text(CLAUDE)
    script.chmod(0o755)

    async def require(_agent: str, _project: Path) -> str:
        return str(script)

    monkeypatch.setattr("bridge.claude_session.require_provider", require)
    monkeypatch.setattr("bridge.claude_session.readonly_command", lambda argv, _: argv)
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / "claude-config"))
    game = tmp_path / "game"
    game.mkdir()
    return game


def _logged(project: Path, name: str) -> list[object]:
    log = project.parent / "bin" / name
    if not log.is_file():
        return []
    return [json.loads(line) for line in log.read_text().splitlines()]


@pytest.mark.skipif(os.name == "nt", reason="the fake Claude Code is a POSIX script")
def test_turns_go_to_the_running_process_until_its_launch_changes(
    project: Path,
) -> None:
    async def run() -> list[list[object]]:
        session = ClaudeSession()
        session.gateway_socket = project.parent / "gateway.sock"
        await session.connect(project)
        turns: list[list[object]] = []
        try:
            for effort in ("medium", "medium", "high"):
                prompt = Prompt(text="Hello", project_dir=str(project), effort=effort)
                turns.append([e async for e in session.send(prompt)])
                assert session.process is not None
                assert session.process.returncode is None  # waits for the next turn
        finally:
            await session.close()
        assert session.process is not None and session.process.returncode is not None
        return turns

    turns = asyncio.run(asyncio.wait_for(run(), 30))
    for events in turns:
        assert isinstance(events[-1], Done) and events[-1].ok
        assert "".join(e.text for e in events if isinstance(e, MessageDelta)) == "Hi"
    # Two launches: the second turn went to the first process; a new effort started
    # another, which resumed the same session.
    launches = _logged(project, "argv.jsonl")
    assert len(launches) == 2
    first, second = (list(map(str, a)) for a in launches)  # type: ignore[call-overload]
    assert "--session-id" in first and "--resume" in second
    session_id = first[first.index("--session-id") + 1]
    assert second[second.index("--resume") + 1] == session_id
    assert all(a[a.index("--input-format") + 1] == "stream-json" for a in (first, second))
    # Each turn is one stream-json user message.
    messages = _logged(project, "stdin.jsonl")
    assert len(messages) == 3
    assert all(m["type"] == "user" for m in messages)  # type: ignore[index]
    # A process that stays reports its cost so far; each turn adds its own share.
    usages = [e for events in turns for e in events if isinstance(e, Usage)]
    assert [round(u.cost_usd, 6) for u in usages] == [0.5, 1.0, 1.5]


@pytest.mark.skipif(os.name == "nt", reason="the fake Claude Code is a POSIX script")
def test_a_new_session_or_a_stop_leaves_no_process_behind(project: Path) -> None:
    async def run() -> None:
        session = ClaudeSession()
        session.gateway_socket = project.parent / "gateway.sock"
        await session.connect(project)
        prompt = Prompt(text="Hello", project_dir=str(project))
        [e async for e in session.send(prompt)]
        process = session.process
        assert process is not None and process.returncode is None
        await session.new_session()
        assert process.returncode is not None
        [e async for e in session.send(prompt)]
        process = session.process
        await session.cancel()
        assert process is not None and process.returncode is not None

    asyncio.run(asyncio.wait_for(run(), 30))
    launches = [list(map(str, a)) for a in _logged(project, "argv.jsonl")]  # type: ignore[call-overload]
    assert len(launches) == 2 and all("--session-id" in a for a in launches)


@pytest.mark.skipif(os.name == "nt", reason="the fake Claude Code is a POSIX script")
def test_an_idle_process_is_stopped(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(claude_session, "WARM_SECONDS", 0.05)

    async def run() -> None:
        session = ClaudeSession()
        session.gateway_socket = project.parent / "gateway.sock"
        await session.connect(project)
        prompt = Prompt(text="Hello", project_dir=str(project))
        [e async for e in session.send(prompt)]
        process = session.process
        assert process is not None
        await asyncio.wait_for(process.wait(), 10)
        # The next turn resumes the session in a new process.
        events = [e async for e in session.send(prompt)]
        assert isinstance(events[-1], Done) and events[-1].ok
        await session.close()

    asyncio.run(asyncio.wait_for(run(), 30))
    launches = [list(map(str, a)) for a in _logged(project, "argv.jsonl")]  # type: ignore[call-overload]
    assert len(launches) == 2 and "--resume" in launches[1]


def test_a_codex_helper_runs_until_codex_says_it_stopped() -> None:
    calls = Calls()
    helpers: dict[str, str] = {}
    started = calls.start("s1", "agent", {"prompt": "Find every rifle material"})
    assert started.work == "helper" and started.text.startswith("Asking a helper")
    spawn = {
        "type": "collabAgentToolCall",
        "id": "s1",
        "tool": "spawnAgent",
        "status": "completed",
        "receiverThreadIds": ["t2"],
        "agentsStates": {"t2": {"status": "running"}},
    }
    # The spawn returns at once; the helper's line keeps running.
    assert helper_ends(calls, helpers, spawn) == []
    wait = {
        "type": "collabAgentToolCall",
        "id": "w1",
        "tool": "wait",
        "status": "completed",
        "agentsStates": {"t2": {"status": "completed", "message": "Found two"}},
    }
    [ended] = helper_ends(calls, helpers, wait)
    assert ended.id == "s1" and ended.state == "done"
    assert helpers == {}
