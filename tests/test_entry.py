"""`joinery hook` runs on every agent tool call: it must not load the whole CLI,
and it must judge each call exactly as the full command line does."""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pytest

from joinery.entry import _hook_agent, main
from joinery.policy import load_denylist

ROOT = Path(__file__).resolve().parents[1]

ENTRY = (
    "import sys; from joinery.entry import main; code = main(['hook', '--agent', "
    "'claude']); print('CLI' if 'joinery.cli' in sys.modules else 'NO-CLI', "
    "file=sys.stderr); sys.exit(code)"
)
OLD = (
    "import sys; from joinery.cli import main; "
    "sys.exit(main(['hook', '--agent', 'claude']))"
)


def _run(code: str, payload: dict[str, object], cwd: Path) -> tuple[int, str, str]:
    run = subprocess.run(
        [sys.executable, "-c", code],
        check=False,
        input=json.dumps(payload),
        capture_output=True,
        text=True,
        cwd=cwd,
        env={"PATH": "/usr/bin:/bin", "PYTHONPATH": str(ROOT)},
        timeout=60,
    )
    return run.returncode, run.stdout, run.stderr


def test_only_a_plain_hook_call_takes_the_short_way() -> None:
    assert _hook_agent(["hook"]) == (True, None)
    assert _hook_agent(["hook", "--agent", "claude"]) == (True, "claude")
    assert _hook_agent(["hook", "--agent=codex"]) == (True, "codex")
    # Anything else is the full command line's to parse, and to refuse.
    assert _hook_agent(["hook", "--agent", "nobody"]) == (False, None)
    assert _hook_agent(["hook", "--agent"]) == (False, None)
    assert _hook_agent(["hook", "--help"]) == (False, None)
    assert _hook_agent(["chats", "list"]) == (False, None)
    assert _hook_agent([]) == (False, None)


@pytest.mark.parametrize("argv", [["hook"], ["hook", "--agent", "claude"]])
def test_a_gate_that_cannot_load_refuses_the_call(
    argv: list[str], monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # A gate module that fails to import would leave a traceback and exit 1, which
    # agents read as a hook error and run the call anyway. It must refuse (exit 2).
    monkeypatch.setitem(sys.modules, "joinery.hook", None)
    monkeypatch.setitem(sys.modules, "joinery.cli", None)
    assert main(argv) == 2
    assert "Joinery policy check failed" in capsys.readouterr().err


def test_the_hook_judges_as_the_cli_does_without_importing_it(tmp_path: Path) -> None:
    (tmp_path / "project.godot").write_text("")
    host = next(iter(load_denylist().hosts))
    payloads: list[dict[str, object]] = [
        {"tool_name": "Bash", "tool_input": {"command": f"curl https://api.{host}/v1"}},
        {"tool_name": "Bash", "tool_input": {"command": "ls"}},
        {"tool_name": "Read", "tool_input": {"file_path": str(tmp_path / "a.gd")}},
        {"tool_name": "mcp__nowhere__make", "tool_input": {}},
    ]
    for payload in payloads:
        payload |= {"hook_event_name": "PreToolUse", "cwd": str(tmp_path)}
        new_code, new_out, new_err = _run(ENTRY, payload, tmp_path)
        old_code, old_out, old_err = _run(OLD, payload, tmp_path)
        assert "NO-CLI" in new_err
        assert (new_code, new_out) == (old_code, old_out)
        assert new_err.replace("NO-CLI\n", "") == old_err
    # The blocked host still stops the turn on the short way.
    _code, out, _ = _run(ENTRY, payloads[0], tmp_path)
    assert json.loads(out)["continue"] is False
