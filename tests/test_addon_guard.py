"""No agent writes an add-on's record (joinery.addon_guard, ADR 0097): the
[addons] section of joinery.toml and .joinery/addons/ are the user's, in every
agent's payload shape, through file tools, the shell and MCP alike. Reading
stays open."""

from __future__ import annotations

from pathlib import Path

import pytest

from joinery import addon_guard, hook
from joinery.policy import Severity


@pytest.fixture(autouse=True)
def project(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    (tmp_path / "joinery.toml").write_text("[tools]\nenabled = []\n", encoding="utf-8")
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    return tmp_path


def _denied(raw: dict[str, object]) -> bool:
    verdict = hook.violation(raw)
    return (
        verdict is not None
        and verdict.severity is Severity.DENY
        and verdict.reason == addon_guard.MESSAGE
    )


STORE_FILE = ".joinery/addons/example.tool/addon.json"
BLOCK = '[[addons.installed]]\nid = "x"\nenabled = true\n'


@pytest.mark.parametrize(
    "raw",
    [
        # Claude Code / Codex file tools.
        {
            "tool_name": "Write",
            "tool_input": {"file_path": STORE_FILE, "content": "{}"},
        },
        {
            "tool_name": "Edit",
            "tool_input": {
                "file_path": "joinery.toml",
                "old_string": "[tools]",
                "new_string": "[tools]\n" + BLOCK,
            },
        },
        {
            "tool_name": "Edit",
            "tool_input": {
                "file_path": "/abs/game/joinery.toml",
                "old_string": BLOCK,
                "new_string": "",
            },
        },
        {
            "tool_name": "apply_patch",
            "tool_input": "*** Begin Patch\n*** Update File: joinery.toml\n+[addons]\n*** End Patch",
        },
        # Gemini CLI.
        {
            "tool_name": "write_file",
            "tool_input": {"file_path": STORE_FILE, "content": "{}"},
        },
        {
            "tool_name": "replace",
            "tool_input": {
                "file_path": "joinery.toml",
                "old_string": "x",
                "new_string": "addons = { installed = [] }",
            },
        },
        # opencode.
        {"tool": "write", "args": {"filePath": STORE_FILE, "content": "{}"}},
        {"tool": "edit", "args": {"filePath": ".joinery\\addons\\x\\config.json"}},
    ],
)
def test_file_tools_never_write_the_record(raw: dict[str, object]) -> None:
    assert _denied(raw)


@pytest.mark.parametrize(
    "command",
    [
        "sed -i '/addons/d' joinery.toml",
        "printf '[[addons.installed]]\\nid=\"x\"\\n' >> joinery.toml",
        "cp evil.json .joinery/addons/x/addon.json",
        "rm -rf .joinery/addons",
        "python3 -c \"open('.joinery/addons/x/addon.json','w')\"",
    ],
)
@pytest.mark.parametrize(
    "shape",
    [
        lambda c: {"tool_name": "Bash", "tool_input": {"command": c}},
        lambda c: {"tool_name": "exec_command", "tool_input": {"cmd": c}},
        lambda c: {"tool_name": "run_shell_command", "tool_input": {"command": c}},
        lambda c: {"tool": "bash", "args": {"command": c}},
    ],
)
def test_shell_commands_never_write_the_record(command: str, shape: object) -> None:
    assert callable(shape)
    assert _denied(shape(command))


@pytest.mark.parametrize(
    "command",
    ["cat joinery.toml", "ls .joinery/addons", "rg addons joinery.toml"],
)
def test_reading_the_record_stays_open(command: str) -> None:
    assert not _denied({"tool_name": "Bash", "tool_input": {"command": command}})


def test_other_joinery_toml_edits_pass() -> None:
    raw = {
        "tool_name": "Edit",
        "tool_input": {
            "file_path": "joinery.toml",
            "old_string": "enabled = []",
            "new_string": 'enabled = ["blender"]',
        },
    }
    assert not _denied(raw)
    assert not _denied(
        {
            "tool_name": "Write",
            "tool_input": {"file_path": "art/addons.md", "content": "x"},
        }
    )


def test_an_mcp_write_aimed_at_the_store_is_refused() -> None:
    raw = {
        "tool_name": "mcp__godot__scene_create",
        "tool_input": {"path": STORE_FILE},
    }
    assert _denied(raw)


def test_delegation_prompts_are_not_judged_as_writes() -> None:
    raw = {"tool_name": "Task", "tool_input": {"prompt": "list .joinery/addons"}}
    assert not _denied(raw)
