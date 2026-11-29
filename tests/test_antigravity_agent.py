"""Antigravity CLI as a Joinery agent: its gate file, its sign-in check, its ACP
launch and permission answers, and its Rule Zero stop reaching the chat host.

Paths are made up and nothing here starts agy: a fake executable stands in where a
process is needed, and no prompt is ever sent.
"""

from __future__ import annotations

import asyncio
import io
import json
import stat
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from bridge import provider_process, trail
from bridge.acp_session import SKIP_PERMISSIONS, ACPSession, acp_args, acp_trail
from bridge.connect_errors import ConnectError
from joinery import connection, hook
from joinery.agents import get, running_agent
from joinery.bootstrap import refresh_managed_gates
from joinery.catalog import ROOT
from joinery.cli import main as cli_main
from joinery.gateway_rpc import GatewayRPC
from joinery.tool_names import callable_name
from joinery.wiring import (
    _command_str,
    _content,
    antigravity_gate,
    decoded,
    refresh_gate,
    write_agent_wiring,
)

AGENT = get("antigravity")
FOREIGN = {"type": "command", "command": "./scripts/notify.sh", "timeout": 5}


def gate_file(project: Path) -> Path:
    return project / ".agents/hooks.json"


@pytest.fixture(params=["posix", "windows"])
def command_form(
    request: pytest.FixtureRequest, monkeypatch: pytest.MonkeyPatch
) -> str:
    """The POSIX command and the encoded PowerShell one Windows writes."""
    form = str(request.param)
    monkeypatch.setattr("joinery.wiring._on_windows", lambda: form == "windows")
    return form


# --- The agent's facts --------------------------------------------------------------


def test_the_agent_runs_agy_and_reads_a_json_decision() -> None:
    assert (AGENT.name, AGENT.program, AGENT.config_path) == (
        "Antigravity CLI",
        "agy",
        ".agents/hooks.json",
    )
    assert AGENT.hook_output == "decision" and AGENT.stop_mode == "exit"
    assert AGENT.blocking_hook and AGENT.memory_file == "AGENTS.md"
    assert not AGENT.model_family_hints
    assert any("no stop field" in limit for limit in AGENT.gate_limits)
    assert any(SKIP_PERMISSIONS in limit for limit in AGENT.gate_limits)
    # Every other agent still runs the command named by its id.
    assert get("gemini").program == "gemini"


def test_registry_tools_are_named_as_agy_calls_them() -> None:
    assert callable_name("antigravity", "todo_step") == "mcp_joinery-registry_todo_step"


def test_a_command_run_by_agy_is_never_the_users() -> None:
    assert running_agent({"ANTIGRAVITY_AGENT": "1"}) == "antigravity"


# --- The gate file ------------------------------------------------------------------


def test_a_fresh_project_gets_the_gate_for_every_tool(tmp_path: Path) -> None:
    assert write_agent_wiring(tmp_path, (AGENT,)) == [".agents/hooks.json"]
    assert json.loads(gate_file(tmp_path).read_text()) == {
        "joinery-gate": {
            "PreToolUse": [
                {
                    "matcher": "*",
                    "hooks": [
                        {
                            "type": "command",
                            "command": _command_str(str(ROOT), "antigravity"),
                            "timeout": 30,
                        }
                    ],
                }
            ]
        }
    }
    assert antigravity_gate(
        gate_file(tmp_path).read_text(), _command_str(str(ROOT), "antigravity")
    )


def test_the_engine_repo_copy_names_no_machine_path(tmp_path: Path) -> None:
    write_agent_wiring(tmp_path, (AGENT,), portable=True)
    text = gate_file(tmp_path).read_text()
    assert str(ROOT) not in text
    command = json.loads(text)["joinery-gate"]["PreToolUse"][0]["hooks"][0]["command"]
    assert "joinery hook --agent antigravity" in decoded(command)


def test_repair_keeps_the_users_hooks_and_puts_the_gate_back(
    tmp_path: Path, command_form: str
) -> None:
    path = gate_file(tmp_path)
    path.parent.mkdir(parents=True)
    stale = json.loads(_content(AGENT, "/old/engine"))
    stale["joinery-gate"]["enabled"] = False  # Switched off by hand.
    old_hook = stale["joinery-gate"]["PreToolUse"][0]["hooks"][0]
    config = {
        **stale,
        "notify": {"PostToolUse": [{"matcher": "*", "hooks": [FOREIGN]}]},
        # An older copy of the gate under another name, beside the user's own hook.
        "copied-gate": {"PreToolUse": [{"matcher": "*", "hooks": [old_hook, FOREIGN]}]},
        "only-ours": {"PreToolUse": [{"matcher": "*", "hooks": [old_hook]}]},
    }
    path.write_text(json.dumps(config, indent=2))

    assert (
        cli_main(
            ["connect", "repair-gate", "--agent", "antigravity", "--project", str(tmp_path)]
        )
        == 0
    )
    repaired = json.loads(path.read_text())
    assert repaired["notify"] == config["notify"]
    assert repaired["copied-gate"] == {
        "PreToolUse": [{"matcher": "*", "hooks": [FOREIGN]}]
    }
    assert "only-ours" not in repaired
    assert repaired["joinery-gate"] == json.loads(_content(AGENT, str(ROOT)))["joinery-gate"]
    assert "/old/engine" not in decoded(path.read_text())
    assert antigravity_gate(path.read_text(), _command_str(str(ROOT), "antigravity"))
    before = path.read_text()
    cli_main(["connect", "repair-gate", "--agent", "antigravity", "--project", str(tmp_path)])
    assert path.read_text() == before


@pytest.mark.parametrize(
    "change",
    [
        lambda c: c["joinery-gate"].update(enabled=False),
        lambda c: c["joinery-gate"]["PreToolUse"][0].update(matcher="run_command"),
        lambda c: c["joinery-gate"]["PreToolUse"][0]["hooks"][0].update(command="true"),
        lambda c: c["joinery-gate"]["PreToolUse"][0]["hooks"][0].update(enabled=False),
        lambda c: c["joinery-gate"].pop("PreToolUse"),
        lambda c: c.update({"joinery-gate": {"PostToolUse": c["joinery-gate"]["PreToolUse"]}}),
    ],
)
def test_a_gate_switched_off_or_narrowed_is_no_gate(change: Any) -> None:
    command = _command_str(str(ROOT), "antigravity")
    config = json.loads(_content(AGENT, str(ROOT)))
    config["mine"] = {"PreToolUse": [{"matcher": "*", "hooks": [FOREIGN]}]}
    assert antigravity_gate(json.dumps(config), command)
    change(config)
    assert not antigravity_gate(json.dumps(config), command)


def test_text_that_is_no_hooks_file_is_no_gate() -> None:
    command = _command_str(str(ROOT), "antigravity")
    for text in ("{ not json", "[]", '"x"', "{}"):
        assert not antigravity_gate(text, command)


def test_a_moved_engine_refreshes_only_joinerys_own_file(tmp_path: Path) -> None:
    path = gate_file(tmp_path)
    path.parent.mkdir(parents=True)
    path.write_text(_content(AGENT, "/old/engine"))
    assert refresh_gate(tmp_path, AGENT)
    assert path.read_text() == _content(AGENT, str(ROOT))
    # A file the user added a hook to is theirs: the add-on update migrates only the
    # gate's command in it, keeping a backup.
    edited = json.loads(_content(AGENT, "/old/engine"))
    edited["notify"] = {"PostToolUse": [{"matcher": "*", "hooks": [FOREIGN]}]}
    path.write_text(json.dumps(edited))
    assert not refresh_gate(tmp_path, AGENT)
    refresh_managed_gates(tmp_path)
    migrated = json.loads(path.read_text())
    assert migrated["notify"] == edited["notify"]
    hook_entry = migrated["joinery-gate"]["PreToolUse"][0]["hooks"][0]
    assert hook_entry["command"] == _command_str(str(ROOT), "antigravity")
    backups = list((tmp_path / ".joinery/config-backups").glob("*-antigravity.json"))
    assert len(backups) == 1


def test_joinerys_own_registry_passes_its_own_gate(tmp_path: Path) -> None:
    (tmp_path / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
    assert hook.self_check("antigravity", tmp_path) is None


# --- Connecting -----------------------------------------------------------------


def test_connecting_looks_up_agy_and_needs_its_gate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    looked: list[str] = []

    def which(name: str) -> str | None:
        looked.append(name)
        return "/usr/bin/agy" if name == "agy" else None

    monkeypatch.setattr(provider_process, "require_supported", lambda _a: None)
    monkeypatch.setattr(provider_process.shutil, "which", which)
    monkeypatch.setattr(provider_process, "status", lambda _a: {"connected": True})
    with pytest.raises(ConnectError) as missing:
        asyncio.run(provider_process.require_provider("antigravity", tmp_path))
    assert missing.value.reason == "gate"
    write_agent_wiring(tmp_path, (AGENT,))
    found = asyncio.run(provider_process.require_provider("antigravity", tmp_path))
    assert found == "/usr/bin/agy" and looked[0] == "agy"
    config = json.loads(gate_file(tmp_path).read_text())
    config["joinery-gate"]["enabled"] = False
    gate_file(tmp_path).write_text(json.dumps(config))
    with pytest.raises(ConnectError) as off:
        asyncio.run(provider_process.require_provider("antigravity", tmp_path))
    assert off.value.reason == "gate"


def test_sign_in_is_read_from_agy_models(monkeypatch: pytest.MonkeyPatch) -> None:
    probes: list[tuple[list[str], float]] = []
    answer = (0, "gemini-4-neon-high\tGemini 4 Neon (High)\n")

    def probe(argv: list[str], timeout: float = 5) -> tuple[int, str]:
        probes.append((argv, timeout))
        return answer

    monkeypatch.setattr(connection.shutil, "which", lambda n: f"/usr/bin/{n}")
    monkeypatch.setattr(connection, "_probe", probe)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)
    monkeypatch.setattr(connection, "_verification", lambda _a: None)
    signed_in = connection.status("antigravity")
    assert probes[0] == (["/usr/bin/agy", "models"], 15)
    assert signed_in["connected"] and signed_in["method"] == "Saved sign-in"
    assert signed_in["summary"] == "Antigravity: signed in (Saved sign-in)"
    assert signed_in["install_url"].startswith("https://antigravity.google/")
    answer = (
        1,
        (
            "Error: Please sign in to view available models. Launch the CLI "
            "without arguments to sign in."
        ),
    )
    signed_out = connection.status("antigravity")
    assert not signed_out["connected"]
    assert signed_out["summary"] == "Antigravity: installed, not signed in"
    # agy ignores the variable unless its own settings choose the gemini provider,
    # so a key in the environment is no sign-in: agy models decides.
    monkeypatch.setenv("GEMINI_API_KEY", "not-a-real-key")
    keyed = connection.status("antigravity")
    assert not keyed["connected"] and keyed["api_key_configured"]
    assert not keyed["requires_key_confirmation"]


def test_a_status_probe_never_waits_for_typed_input(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    seen: dict[str, Any] = {}

    def run(argv: list[str], **options: Any) -> SimpleNamespace:
        seen.update(options)
        return SimpleNamespace(returncode=0, stdout="", stderr="")

    monkeypatch.setattr(connection.subprocess, "run", run)
    connection._probe(["/usr/bin/agy", "models"], timeout=15)
    assert seen["stdin"] is connection.subprocess.DEVNULL and seen["timeout"] == 15


def test_agy_starts_in_acp_mode_and_never_with_hooks_off() -> None:
    assert acp_args("antigravity", "/usr/bin/agy", []) == [
        "/usr/bin/agy",
        "acp",
        "--disable-telemetry",
    ]
    with pytest.raises(ValueError, match="hooks off"):
        acp_args("antigravity", "/usr/bin/agy", [SKIP_PERMISSIONS])


def test_the_process_joinery_starts_never_skips_permissions(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    # A stand-in agy that writes down how it was started, reads Joinery's first
    # request, then exits.
    seen = tmp_path / "argv.json"
    fake = tmp_path / "bin" / "agy"
    fake.parent.mkdir()
    fake.write_text(
        "#!/usr/bin/env python3\nimport json, sys\n"
        f"open({str(seen)!r}, 'w').write(json.dumps(sys.argv[1:]))\n"
        "sys.stdin.readline()\n"
    )
    fake.chmod(fake.stat().st_mode | stat.S_IXUSR)
    project = tmp_path / "game"
    project.mkdir()

    async def provider(_agent: str, _project: Path) -> str:
        return str(fake)

    monkeypatch.setattr("bridge.acp_session.require_provider", provider)
    monkeypatch.setattr("bridge.acp_session.readonly_command", lambda argv, _p: argv)
    session = ACPSession("antigravity")
    session.gateway_socket = tmp_path / "gateway.sock"
    with pytest.raises((ConnectionError, RuntimeError, OSError)):
        asyncio.run(session.connect(project))
    argv = json.loads(seen.read_text())
    assert argv == ["acp", "--disable-telemetry"]
    assert SKIP_PERMISSIONS not in argv


# --- Permission answers --------------------------------------------------------------


def answer(session: ACPSession, call: dict[str, Any]) -> str:
    written: list[dict[str, Any]] = []

    async def write(value: dict[str, Any]) -> None:
        written.append(value)

    session._write = write  # type: ignore[method-assign]
    request = {
        "id": 7,
        "method": "session/request_permission",
        "params": {
            "toolCall": call,
            "options": [
                {"optionId": "yes", "kind": "allow_once"},
                {"optionId": "no", "kind": "reject_once"},
            ],
        },
    }
    asyncio.run(session._client_request(request))
    return str(written[0]["result"]["outcome"].get("optionId", "cancelled"))


@pytest.mark.parametrize(
    "call",
    [
        # The registry once it has loaded: its own MCP name in the title.
        {
            "title": "Run mcp_joinery-registry_submit_for_review",
            "kind": "other",
            "rawInput": {"toolSummary": "Submit the change"},
        },
        # The registry through call_mcp_tool: the server is named only in the input.
        {
            "title": "MCP Tool submit_for_review",
            "kind": "execute",
            "rawInput": {
                "ServerName": "joinery-registry",
                "ToolName": "submit_for_review",
                "Arguments": {},
                "toolSummary": "Submit the change",
            },
        },
    ],
)
def test_joinerys_registry_is_allowed_in_both_forms(call: dict[str, Any]) -> None:
    assert answer(ACPSession("antigravity"), call) == "yes"


def test_another_server_through_call_mcp_tool_is_not(tmp_path: Path) -> None:
    session = ACPSession("antigravity")
    session.project = tmp_path
    call = {
        "title": "MCP Tool execute_code",
        "kind": "execute",
        "rawInput": {"ServerName": "blender", "ToolName": "execute_code", "Arguments": {}},
    }
    assert answer(session, call) == "no"


def test_a_read_only_shell_search_in_its_cwd_is_allowed(tmp_path: Path) -> None:
    session = ACPSession("antigravity")
    session.project = tmp_path
    (tmp_path / "scenes").mkdir()
    search = {
        "title": "grep -rn door scenes",
        "kind": "execute",
        "rawInput": {
            "CommandLine": "grep -rn door .",
            "Cwd": str(tmp_path / "scenes"),
            "toolSummary": "Look for the door",
        },
    }
    assert answer(session, search) == "yes"
    write = {
        "title": "rm -rf scenes",
        "kind": "execute",
        "rawInput": {"CommandLine": "rm -rf scenes", "Cwd": str(tmp_path)},
    }
    assert answer(session, write) == "no"
    assert session._shell_place(search["rawInput"]).cwd == tmp_path / "scenes"


def test_a_summary_alone_never_stops_the_turn(tmp_path: Path) -> None:
    session = ACPSession("antigravity")
    session.project = tmp_path
    call = {
        "title": "ls",
        "kind": "execute",
        # The summary is prose about the call: it never runs, so it is not judged.
        "rawInput": {"CommandLine": "ls", "toolSummary": "pip install diffusers"},
    }
    assert answer(session, call) == "yes"
    assert session.events.empty()


# --- The work trail ---------------------------------------------------------------


def test_agy_calls_read_as_trail_lines() -> None:
    calls = trail.Calls()
    loaded = acp_trail(
        calls,
        {
            "toolCallId": "a",
            "title": "Run mcp_joinery-registry_inspect_editor",
            "kind": "other",
            "rawInput": {"toolSummary": "Look at the scene"},
        },
    )
    assert loaded.text == "Looking at the scene"
    through = acp_trail(
        calls,
        {
            "toolCallId": "b",
            "title": "MCP Tool call_tool",
            "kind": "execute",
            "rawInput": {
                "ServerName": "joinery-registry",
                "ToolName": "call_tool",
                "Arguments": {"server": "godot", "tool": "read_file", "arguments": {}},
            },
        },
    )
    assert through.text == "Read file in Godot"
    shell = acp_trail(
        calls,
        {
            "toolCallId": "c",
            "title": "List the scenes",
            "kind": "execute",
            "rawInput": {"CommandLine": "ls scenes", "toolSummary": "List the scenes"},
        },
    )
    assert shell.text == trail.command_line("ls scenes")


# --- A Rule Zero stop reaches the chat ----------------------------------------------


def test_generate_image_is_denied_and_ends_the_chat_turn(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    (tmp_path / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
    monkeypatch.delenv("JOINERY_INSPECTION_ONLY", raising=False)
    payload = {
        "hookEventName": "PreToolUse",
        "cwd": str(tmp_path),
        "workspacePaths": [str(tmp_path)],
        "toolCall": {
            "id": "call_1",
            "name": "generate_image",
            "args": {"Prompt": "a rusty door", "toolSummary": "Make an image"},
        },
    }

    async def run() -> tuple[int, str, list[str]]:
        stopped = asyncio.Event()
        reasons: list[str] = []

        async def on_stop(reason: str) -> None:
            reasons.append(reason)
            stopped.set()

        async def close() -> None:
            pass

        endpoint = GatewayRPC(SimpleNamespace(close=close), on_stop)
        out = io.StringIO()
        try:
            await endpoint.start()
            monkeypatch.setenv("JOINERY_POLICY_ENDPOINT", str(endpoint.path))
            monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(payload)))
            monkeypatch.setattr("sys.stdout", out)
            code = await asyncio.to_thread(hook.main, "antigravity")
            await asyncio.wait_for(stopped.wait(), 2)
        finally:
            await endpoint.close()
        return code, out.getvalue(), reasons

    code, out, reasons = asyncio.run(run())
    assert code == 0
    decision = json.loads(out)
    assert decision["decision"] == "deny"
    assert decision["reason"].startswith("STOP, Rule Zero by Joinery policy")
    assert "joinery approve generation antigravity/generate_image" in decision["reason"]
    assert "Rule Zero" in reasons[0]


def test_an_allowed_call_is_an_allow_decision(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    (tmp_path / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
    for name in ("JOINERY_POLICY_ENDPOINT", "JOINERY_INSPECTION_ONLY"):
        monkeypatch.delenv(name, raising=False)
    payload = {
        "hookEventName": "PreToolUse",
        "cwd": str(tmp_path),
        "toolCall": {"id": "c", "name": "mcp_godot_scene_create", "args": {}},
    }
    monkeypatch.setattr("sys.stdin", io.StringIO(json.dumps(payload)))
    assert hook.main("antigravity") == 0
    assert json.loads(capsys.readouterr().out) == {"decision": "allow"}


def test_a_broken_check_still_blocks(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    monkeypatch.setattr("sys.stdin", io.StringIO("{ not json"))
    assert hook.main("antigravity") == 2
    captured = capsys.readouterr()
    assert json.loads(captured.out)["decision"] == "deny"
    assert "policy check failed" in captured.err


# --- The registry's schemas reach a Gemini model -------------------------------------


def _empty_choices(schema: Any, where: str = "") -> list[str]:
    """Every place in a JSON schema whose enum offers an empty string."""
    found: list[str] = []
    if isinstance(schema, dict):
        if "" in (schema.get("enum") or []):
            found.append(where or "/")
        for key, value in schema.items():
            found += _empty_choices(value, f"{where}/{key}")
    elif isinstance(schema, list):
        for index, value in enumerate(schema):
            found += _empty_choices(value, f"{where}/{index}")
    return found


def test_no_registry_tool_offers_an_empty_choice(tmp_path: Path) -> None:
    """Gemini's API refuses a whole request when one tool's enum holds an empty
    string (400 INVALID_ARGUMENT, "enum[0]: cannot be empty"), so a single such
    argument failed every agy turn before the model saw the prompt."""
    from mcp import Client

    from servers.joinery_registry.proxy import make_server

    async def schemas() -> dict[str, Any]:
        async with Client(make_server(tmp_path / "gateway.sock")) as client:
            return {t.name: t.input_schema for t in (await client.list_tools()).tools}

    found = {
        name: places
        for name, schema in asyncio.run(schemas()).items()
        if (places := _empty_choices(schema))
    }
    assert found == {}


def test_an_unnamed_target_or_mode_still_reaches_the_gateway_empty(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from mcp import Client

    from servers.joinery_registry.proxy import make_server

    sent: dict[str, list[dict[str, Any]]] = {}

    async def fake(_socket: Path, method: str, params: dict[str, Any]) -> Any:
        sent.setdefault(method, []).append(params)
        return {"status": "ok"}

    monkeypatch.setattr("servers.joinery_registry.proxy.rpc", fake)

    async def go() -> None:
        async with Client(make_server(tmp_path / "gateway.sock")) as client:
            for tool, arguments in (
                ("perf_check", {}),
                ("grow_level", {"sample": "design/blockouts/a.toml", "size": [8, 8]}),
            ):
                result = await client.call_tool(tool, arguments)
                assert not result.is_error, (tool, result.content)
            for target in ("web", ""):
                result = await client.call_tool("perf_check", {"target": target})
                assert not result.is_error, result.content

    asyncio.run(go())
    assert sent["perf_check"] == [{"target": ""}, {"target": "web"}, {"target": ""}]
    assert [params["mode"] for params in sent["grow_level"]] == [""]
