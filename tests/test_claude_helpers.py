"""A helper (subagent) Claude Code starts: its own calls are trail lines under the
helper's call (``Trail.parent``), and its own words never reach the reply."""

from __future__ import annotations

import asyncio
import os
from pathlib import Path

import pytest

from bridge.claude_session import ClaudeSession
from bridge.protocol import Done, Message, MessageDelta, Prompt, Trail

CLAUDE = """#!/usr/bin/env python3
import json, sys
if '--help' in sys.argv:
    print('--effort --output-format --verbose --include-partial-messages')
    print('--permission-prompts --allowedTools --append-system-prompt --settings')
    print('--mcp-config --strict-mcp-config --resume --session-id --model')
    raise SystemExit(0)
sys.stdin.readline()  # one stream-json user message a turn
s = sys.argv[sys.argv.index('--session-id') + 1]
def out(e):
    e['session_id'] = s
    print(json.dumps(e), flush=True)
out({'type': 'system', 'subtype': 'init'})
out({'type': 'assistant', 'parent_tool_use_id': None, 'message': {'content': [{'type': 'tool_use', 'id': 'task1', 'name': 'Task', 'input': {'description': 'Find every rifle material', 'prompt': 'Look'}}]}})
out({'type': 'stream_event', 'parent_tool_use_id': 'task1', 'event': {'delta': {'type': 'text_delta', 'text': 'helper thinking aloud'}}})
out({'type': 'assistant', 'parent_tool_use_id': 'task1', 'message': {'content': [{'type': 'text', 'text': 'helper words'}, {'type': 'tool_use', 'id': 'g1', 'name': 'Grep', 'input': {'pattern': 'rifle', 'path': 'art'}}]}})
out({'type': 'user', 'parent_tool_use_id': 'task1', 'message': {'content': [{'type': 'tool_result', 'tool_use_id': 'g1', 'content': 'art/rifle.tres'}]}})
out({'type': 'user', 'parent_tool_use_id': None, 'message': {'content': [{'type': 'tool_result', 'tool_use_id': 'task1', 'content': 'Found one'}]}})
out({'type': 'stream_event', 'parent_tool_use_id': None, 'event': {'delta': {'type': 'text_delta', 'text': 'Done looking.'}}})
out({'type': 'result', 'subtype': 'success'})
"""


@pytest.mark.skipif(os.name == "nt", reason="the fake Claude Code is a POSIX script")
def test_a_helpers_calls_go_under_its_call_and_its_words_stay_its_own(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    script = tmp_path / "bin/claude"
    script.parent.mkdir()
    script.write_text(CLAUDE)
    script.chmod(0o755)

    async def require(_agent: str, _project: Path) -> str:
        return str(script)

    monkeypatch.setattr("bridge.claude_session.require_provider", require)
    monkeypatch.setattr("bridge.claude_session.readonly_command", lambda argv, _: argv)
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / "claude-config"))
    project = tmp_path / "game"
    project.mkdir()

    async def run() -> list[object]:
        session = ClaudeSession()
        session.gateway_socket = tmp_path / "gateway.sock"
        try:
            await session.connect(project)
            return [
                e
                async for e in session.send(
                    Prompt(text="Darken it", project_dir=str(project))
                )
            ]
        finally:
            await session.close()  # its warm process goes with the test

    events = asyncio.run(asyncio.wait_for(run(), 20))
    trails = [e for e in events if isinstance(e, Trail)]
    helper = [t for t in trails if t.id == "task1"]
    assert helper and all(t.parent == "" for t in helper)
    assert helper[0].text.startswith("Asking a helper")
    inside = [t for t in trails if t.id == "g1"]
    assert inside and all(t.parent == "task1" for t in inside)
    assert {t.state for t in inside} >= {"running", "done"}
    words = "".join(e.text for e in events if isinstance(e, MessageDelta | Message))
    assert "helper" not in words
    assert "Done looking." in words
    assert isinstance(events[-1], Done) and events[-1].ok
