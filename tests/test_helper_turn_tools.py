"""A helper (a subagent its agent starts inside the turn) hands its part back: the
tools that act on the whole turn (its submit, its to-do) are its agent's alone. A
session that can't start helpers isn't told to, and an inspection specialist may
report a broken task like every other agent."""

from __future__ import annotations

import asyncio
import io
import json
import os
from pathlib import Path

import pytest

from bridge.acp_session import ACPSession
from bridge.claude_session import ClaudeSession
from bridge.codex_session import CodexSession
from bridge.instructions import HELPER_GUIDE, REVIEW_GUIDE, without_helpers
from bridge.protocol import Prompt
from bridge.provider_process import INSTRUCTIONS, session_instructions
from joinery.hook import main as hook_main
from joinery.roles import ROLE_ENV
from joinery.stage_access import STAGE_ENV

TURN_TOOLS = ("submit_for_review", "propose_todo", "todo_step")


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    (tmp_path / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
    for name in (
        "JOINERY_INSPECTION_ONLY",
        "JOINERY_POLICY_ENDPOINT",
        ROLE_ENV,
        STAGE_ENV,
    ):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    return tmp_path


def hook(
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    payload: dict[str, object],
) -> tuple[int, str]:
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(payload)))
    code = hook_main("claude")
    return code, capsys.readouterr().err


def call(project: Path, tool: str, helper: bool) -> dict[str, object]:
    payload: dict[str, object] = {
        "hook_event_name": "PreToolUse",
        "tool_name": f"mcp__joinery-registry__{tool}",
        "tool_input": {"summary": "The table, placed in the kitchen"},
        "cwd": str(project),
    }
    if helper:
        # Claude Code names the subagent a call came from; the agent's own carry none.
        payload |= {"agent_id": "a1f2c3", "agent_type": "general-purpose"}
    return payload


@pytest.mark.parametrize("tool", TURN_TOOLS)
@pytest.mark.parametrize("role", ["", "lead", "worker"])
def test_a_helper_hands_its_part_back_rather_than_submitting(
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    tool: str,
    role: str,
) -> None:
    if role:
        monkeypatch.setenv(ROLE_ENV, role)
    code, said = hook(monkeypatch, capsys, call(project, tool, helper=True))
    assert code == 2
    assert said.startswith("Redirected by Joinery: A helper hands its part back")


@pytest.mark.parametrize("tool", TURN_TOOLS)
def test_the_agent_that_started_the_helpers_still_submits(
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    tool: str,
) -> None:
    assert hook(monkeypatch, capsys, call(project, tool, helper=False)) == (0, "")


def test_a_helpers_own_work_is_judged_as_before(
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    for tool in ("discover_tools", "precheck", "report_problem"):
        assert hook(monkeypatch, capsys, call(project, tool, helper=True))[0] == 0


def test_an_inspection_specialist_may_report_a_problem(
    project: Path,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
) -> None:
    monkeypatch.setenv("JOINERY_INSPECTION_ONLY", "1")
    payload = call(project, "report_problem", helper=False)
    payload["tool_input"] = {"what": "scenes/kitchen.tscn is missing"}
    assert hook(monkeypatch, capsys, payload) == (0, "")
    # It still changes nothing.
    code, said = hook(monkeypatch, capsys, call(project, "submit_for_review", False))
    assert code == 2 and "This specialist is read-only" in said


# --- What each session is told ---------------------------------------------------------


def test_a_helpers_brief_says_it_reports_back_rather_than_submitting() -> None:
    assert "never with submit_for_review or a to-do" in HELPER_GUIDE
    assert "you submit the combined change" in HELPER_GUIDE


def test_a_session_that_cant_start_helpers_isnt_told_to() -> None:
    assert HELPER_GUIDE in INSTRUCTIONS
    assert session_instructions(False) == INSTRUCTIONS
    told = session_instructions(True)
    assert HELPER_GUIDE not in told and "spawn_agent" not in told
    # Only the helper guide goes: the rest of the rules stay as they were.
    assert told == INSTRUCTIONS.replace(HELPER_GUIDE, "")
    assert without_helpers(REVIEW_GUIDE) != REVIEW_GUIDE


def codex(inspection_only: bool) -> str:
    session = CodexSession.__new__(CodexSession)
    session.project = Path(".")
    session.inspection_only = inspection_only
    return str(session._thread_params()["developerInstructions"])


def test_codex_is_told_one_rule_about_helpers() -> None:
    lead = codex(False)
    assert "start one helper per part" in lead
    # The old rule that contradicted the helper guide is gone.
    assert "never delegate" not in lead
    assert "Keep simple edits on this thread" not in lead
    specialist = codex(True)
    assert "start one helper per part" not in specialist
    assert "spawn_agent" not in specialist
    assert "You are a read-only specialist" in specialist


def test_an_acp_specialist_isnt_told_to_start_helpers() -> None:
    session = ACPSession("gemini")
    prompt = Prompt(text="Where is the door's material?", project_dir="")
    assert "start one helper per part" in session.prompt_blocks(prompt)[0]["text"]
    session.inspection_only = True
    assert "start one helper per part" not in session.prompt_blocks(prompt)[0]["text"]


ARGV_CLAUDE = """#!/usr/bin/env python3
import json, os, sys
if '--help' in sys.argv:
    print('--effort --output-format --verbose --include-partial-messages')
    print('--permission-prompts --allowedTools --append-system-prompt --settings')
    print('--mcp-config --strict-mcp-config --resume --session-id --model')
    raise SystemExit(0)
with open(os.environ['ARGV_OUT'], 'w') as handle:
    json.dump(sys.argv, handle)
sys.stdin.readline()
s = sys.argv[sys.argv.index('--session-id') + 1]
print(json.dumps({'type': 'result', 'subtype': 'success', 'session_id': s}), flush=True)
"""


@pytest.mark.skipif(os.name == "nt", reason="the fake Claude Code is a POSIX script")
@pytest.mark.parametrize("inspection_only", [False, True])
def test_a_claude_specialist_isnt_told_to_start_helpers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, inspection_only: bool
) -> None:
    script = tmp_path / "bin/claude"
    script.parent.mkdir()
    script.write_text(ARGV_CLAUDE)
    script.chmod(0o755)
    argv_out = tmp_path / "argv.json"

    async def require(_agent: str, _project: Path) -> str:
        return str(script)

    monkeypatch.setattr("bridge.claude_session.require_provider", require)
    monkeypatch.setattr("bridge.claude_session.readonly_command", lambda argv, _: argv)
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path / "claude-config"))
    monkeypatch.setenv("ARGV_OUT", str(argv_out))
    game = tmp_path / "game"
    game.mkdir()

    async def run() -> None:
        session = ClaudeSession()
        session.gateway_socket = tmp_path / "gateway.sock"
        if inspection_only:
            session.inspection_only = True
        await session.connect(game)
        async for _ in session.send(Prompt(text="Look", project_dir=str(game))):
            pass
        await session.close()

    asyncio.run(asyncio.wait_for(run(), 20))
    argv = json.loads(argv_out.read_text())
    told = argv[argv.index("--append-system-prompt") + 1]
    assert ("start one helper per part" in told) is not inspection_only
    assert "submit_for_review" in told
