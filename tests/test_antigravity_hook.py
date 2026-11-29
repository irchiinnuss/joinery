"""Antigravity CLI's PreToolUse payloads, judged by the same shared gate.

The payload shapes are the ones agy 1.5.17 sent to a project hook
(``<cwd>/.agents/hooks.json``): ``toolCall: {id, name, args}`` beside
``hookEventName`` and ``cwd``, with a ``toolSummary`` line added to the arguments.
A loaded MCP server's tool is ``mcp_<server>_<tool>``; when the server has not
loaded, agy calls it through ``call_mcp_tool``. Paths are made up and no image
is ever generated: ``generate_image`` is judged from its payload alone.
"""

from __future__ import annotations

import io
import json
from pathlib import Path
from typing import Any

import pytest

from joinery import generative_approval, hook
from joinery.hook import canonical_payload, normalise_event, violation
from joinery.policy import Severity, Verdict

GAME = "/home/user/game"
MINE = "1ee3d0a3bafc442f8bcc41056adf4591"
OTHER = "7e3111509cba44c184dca770da51c2e6"


def payload(name: str, args: dict[str, Any], cwd: str = GAME) -> dict[str, Any]:
    """One tool call as agy hands it to its PreToolUse hook."""
    return {
        "hookEventName": "PreToolUse",
        "conversationId": "00000000-0000-4000-8000-000000000000",
        "stepIdx": 2,
        "modelName": "gemini-4-neon-high",
        "lastUserInput": "Make the door rustier",
        "workspacePaths": [cwd],
        "transcriptPath": "/home/user/.gemini/antigravity-cli/brain/x/transcript.jsonl",
        "artifactDirectoryPath": "/home/user/.gemini/antigravity-cli/brain/x",
        "cwd": cwd,
        "toolCall": {"id": "call_1", "name": name, "args": args},
    }


def fallback(server: str, tool: str, arguments: dict[str, Any], cwd: str = GAME) -> dict[str, Any]:
    """The same MCP call through call_mcp_tool, as agy makes it before a server loads."""
    return payload(
        "call_mcp_tool",
        {"ServerName": server, "ToolName": tool, "Arguments": arguments},
        cwd,
    )


@pytest.fixture
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    for name in ("CLAUDE_PROJECT_DIR", "CODEX_PROJECT_DIR", "JOINERY_INSPECTION_ONLY"):
        monkeypatch.delenv(name, raising=False)
    (tmp_path / "joinery.toml").write_text(
        '[tools]\nenabled=["godot","inkscape","audacity"]\n'
    )
    return tmp_path


def test_a_loaded_mcp_tool_reads_without_its_summary() -> None:
    raw = payload("mcp_joinery-registry_inspect_editor", {"node": "Door", "toolSummary": "Look"})
    event = normalise_event(raw)
    assert (event.kind, event.server, event.tool) == (
        "mcp",
        "joinery-registry",
        "inspect_editor",
    )
    assert dict(event.arguments) == {"node": "Door"}
    assert event.project_dir == Path(GAME)


def test_call_mcp_tool_is_the_mcp_call_it_makes() -> None:
    raw = fallback("joinery-registry", "call_tool", {"server": "godot", "tool": "scene_create"})
    event = normalise_event(raw)
    assert (event.kind, event.server, event.tool) == ("mcp", "joinery-registry", "call_tool")
    assert dict(event.arguments) == {"server": "godot", "tool": "scene_create"}
    # Arguments sent as JSON text read the same.
    text = fallback("godot", "scene_create", json.dumps({"path": "res://a.tscn"}))  # type: ignore[arg-type]
    assert dict(normalise_event(text).arguments) == {"path": "res://a.tscn"}


@pytest.mark.parametrize(
    "raw",
    [
        payload("mcp_joinery-registry_discover_tools", {"toolSummary": "Look up tools"}),
        fallback("joinery-registry", "discover_tools", {}),
    ],
)
def test_joinerys_own_registry_passes_in_both_forms(project: Path, raw: dict[str, Any]) -> None:
    raw["cwd"] = str(project)
    assert violation(raw) is None


@pytest.mark.parametrize(
    "raw",
    [
        payload("mcp_blender_execute_code", {"code": "print(1)", "toolSummary": "Run"}),
        fallback("blender", "execute_code", {"code": "print(1)"}),
    ],
)
def test_a_server_the_project_did_not_enable_is_denied(
    project: Path, raw: dict[str, Any]
) -> None:
    raw["cwd"] = str(project)
    verdict = violation(raw)
    assert verdict is not None and verdict.severity is Severity.DENY
    assert "not enabled" in verdict.reason


def test_call_mcp_tool_without_a_server_is_denied(project: Path) -> None:
    for server in ("", None):
        raw = payload(
            "call_mcp_tool", {"ServerName": server, "ToolName": "godot", "Arguments": {}}
        )
        raw["cwd"] = str(project)
        verdict = violation(raw)
        assert verdict is not None and verdict.severity is Severity.DENY


@pytest.mark.parametrize(
    "raw",
    [
        payload("mcp_audacity_transcribe_audio", {"toolSummary": "Transcribe"}),
        fallback("audacity", "transcribe_audio", {}),
    ],
)
def test_a_generative_mcp_tool_stops_in_both_forms(project: Path, raw: dict[str, Any]) -> None:
    raw["cwd"] = str(project)
    verdict = violation(raw)
    assert verdict is not None and verdict.severity is Severity.STOP
    assert verdict.target == "audacity/transcribe_audio"


@pytest.mark.parametrize(
    "raw",
    [
        payload(
            "mcp_inkscape_inkscape_extension",
            {"operation": "run_live", "toolSummary": "Run the extension live"},
        ),
        fallback("inkscape", "inkscape_extension", {"operation": "run_live"}),
    ],
)
def test_operation_blocks_read_the_real_arguments(project: Path, raw: dict[str, Any]) -> None:
    raw["cwd"] = str(project)
    verdict = violation(raw)
    assert verdict is not None and verdict.severity is Severity.DENY
    assert "run_live" in verdict.reason


def test_generate_image_is_a_rule_zero_stop_with_the_users_approval(project: Path) -> None:
    raw = payload(
        "generate_image",
        {"Prompt": "a rusty door", "ImageName": "door", "toolSummary": "Make an image"},
        str(project),
    )
    verdict = violation(raw)
    assert verdict is not None and verdict.severity is Severity.STOP
    assert verdict.target == "antigravity/generate_image"
    assert "generative model" in verdict.reason


def test_only_the_users_approval_of_that_target_releases_generate_image(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    raw = payload("generate_image", {"Prompt": "a rusty door"}, str(project))
    monkeypatch.setattr(generative_approval, "owner", lambda p: p)
    with pytest.raises(ValueError, match="not something"):
        generative_approval.approve(project, "antigravity/generate_audio", "user")
    generative_approval.approve(project, "antigravity/generate_image", "user")
    assert violation(raw) is None
    # An agent's shell never approves: agy marks it with ANTIGRAVITY_AGENT.
    monkeypatch.setenv("JOINERY_AGENT_ROLE", "lead")
    with pytest.raises(ValueError, match="Agents never approve"):
        generative_approval.approve(project, "antigravity/generate_image", "agent")


def test_run_command_is_the_shell_and_runs_in_its_cwd(project: Path) -> None:
    raw = payload(
        "run_command",
        {
            "CommandLine": "ls scenes",
            "Cwd": str(project / "scenes"),
            "WaitMsBeforeAsync": 5000,
            "toolSummary": "List the scenes",
        },
        str(project),
    )
    event = normalise_event(raw)
    assert (event.kind, event.command) == ("bash", "ls scenes")
    assert hook.shell_place(event, raw).cwd == project / "scenes"
    assert hook.search_allowed(raw)
    # A generative install through the shell stops, as in every agent.
    install = payload("run_command", {"CommandLine": "pip install diffusers"}, str(project))
    verdict = violation(install)
    assert verdict is not None and verdict.severity is Severity.STOP


def test_reading_the_web_is_judged_by_host_and_a_search_stays_allowed(project: Path) -> None:
    host = "api.meshy" + ".ai"
    for key in ("Url", "url"):
        raw = payload("read_url_content", {key: f"https://{host}/v2/models"}, str(project))
        event = normalise_event(raw)
        assert (event.kind, event.url) == ("fetch", f"https://{host}/v2/models")
        verdict = violation(raw)
        assert verdict is not None and verdict.severity is Severity.STOP
    search = payload("search_web", {"query": "godot 4.7 release"}, str(project))
    assert normalise_event(search).kind == "other"
    assert violation(search) is None


def test_a_file_written_into_another_staged_change_is_denied(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JOINERY_STAGE", MINE)
    monkeypatch.delenv("JOINERY_AGENT_ROLE", raising=False)
    other = project / ".joinery/transactions" / OTHER / "stage/game/level.gd"
    mine = project / ".joinery/transactions" / MINE / "stage/game/level.gd"
    write = payload("write_file", {"Path": str(other), "Content": "x"}, str(project))
    verdict = violation(write)
    assert verdict is not None and verdict.severity is Severity.DENY
    assert violation(payload("write_file", {"Path": str(mine), "Content": "x"}, str(project))) is None
    # A reviewer only reads: not even its own change.
    monkeypatch.setenv("JOINERY_AGENT_ROLE", "reviewer")
    mine_write = payload("write_file", {"Path": str(mine), "Content": "x"}, str(project))
    refused = violation(mine_write)
    assert refused is not None and refused.severity is Severity.DENY


def test_a_summary_naming_a_staged_folder_is_not_a_path(
    project: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("JOINERY_STAGE", MINE)
    raw = payload(
        "run_command",
        {"CommandLine": "ls", "toolSummary": f"List .joinery/transactions/{OTHER}"},
        str(project),
    )
    assert violation(raw) is None


def test_other_agents_payloads_pass_through_unchanged() -> None:
    claude = {"tool_name": "Bash", "tool_input": {"command": "ls"}, "cwd": GAME}
    opencode = {"tool": "bash", "args": {"command": "ls"}, "directory": GAME}
    assert canonical_payload(claude) is claude
    assert canonical_payload(opencode) is opencode


@pytest.mark.parametrize(
    ("verdict", "start"),
    [
        (Verdict(Severity.STOP, "x runs a model", "antigravity/generate_image"), "STOP, Rule Zero"),
        (Verdict(Severity.DENY, "MCP server 'x' is not enabled"), "Blocked by Joinery"),
        (Verdict(Severity.REDIRECT, "read it in parts"), "Redirected by Joinery"),
    ],
)
def test_a_decision_agent_reads_every_refusal_as_json_with_exit_zero(
    capsys: pytest.CaptureFixture[str], verdict: Verdict, start: str
) -> None:
    assert hook._emit(verdict, "exit", "PreToolUse", "decision") == 0
    captured = capsys.readouterr()
    answer = json.loads(captured.out)
    assert answer["decision"] == "deny" and answer["reason"].startswith(start)
    assert captured.err == ""
    if verdict.severity is Severity.STOP:
        assert "joinery approve generation antigravity/generate_image" in answer["reason"]


def test_without_an_agent_the_hook_still_refuses_by_exit_code(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    raw = payload("run_command", {"CommandLine": "pip install diffusers"})
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(raw)))
    assert hook.main() == 2
    assert "Rule Zero" in capsys.readouterr().err
