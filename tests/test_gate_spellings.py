"""Spellings of a denied call the gate once let through, found by tests/test_fuzz_gate.py.

No blocked name is written here: each test reads the denylist at run time.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from joinery.hook import violation
from joinery.policy import (
    Severity,
    command_violation,
    load_denylist,
    url_violation,
    user_only_violation,
)
from joinery.shell_words import invocations

DENY = load_denylist()
PACKAGE = min(p for p in DENY.packages if not p.startswith("@"))


@pytest.mark.parametrize(
    "command",
    [
        "/usr/local/bin/pip install {p}",
        ".venv/bin/pip3 install {p}",
        "pip3.12 install {p}",
        "python3.12 -m pip install {p}",
        "pip install '{p}[extra]'",
        "uv add '{p} >= 1'",
        "pip install '{p};python_version>\"3\"'",
    ],
)
def test_an_installer_by_path_or_version_installs_the_same_package(
    command: str,
) -> None:
    verdict = command_violation(command.format(p=PACKAGE), DENY)
    assert verdict is not None and verdict.severity is Severity.STOP


def spellings(host: str) -> dict[str, str]:
    """``host`` as a resolver still reads it."""
    return {
        "h": host,
        "H": host.upper(),
        "fw": host.replace(".", "。"),  # ideographic full stop
        "ff0e": host.replace(".", "．"),  # full-width full stop
        "ff61": host.replace(".", "｡"),  # half-width ideographic full stop
        "pct": "".join(f"%{b:02X}" for b in host.encode()),
        "wide": "".join(chr(ord(c) + 0xFEE0) if "a" <= c <= "z" else c for c in host),
    }


@pytest.mark.parametrize("form", ["fw", "ff0e", "ff61", "pct", "wide", "H"])
@pytest.mark.parametrize(
    "command", ["curl -s https://{x}/v1", "wget '{x}./models'", "bash -c 'curl {x}'"]
)
def test_a_host_in_a_command_is_the_host_a_resolver_reaches(
    form: str, command: str
) -> None:
    for host in (*DENY.hosts, *DENY.assets):
        spelt = command.format(x=spellings(host)[form])
        verdict = command_violation(spelt, DENY)
        assert verdict is not None and verdict.severity is Severity.STOP, spelt


def test_a_url_naming_a_host_only_in_its_query_is_still_read() -> None:
    host = DENY.hosts[0]
    pct = "".join(f"%{b:02X}" for b in host.encode())
    assert url_violation(f"https://docs.example.org/?q={pct}", DENY) is None


@pytest.mark.parametrize("split", ['{a}""{b}', "{a}''{b}", "{a}\\{b}"])
@pytest.mark.parametrize("wrapper", ["{c}", "bash -c '{c}'", "echo $({c})"])
def test_a_host_split_by_quotes_is_the_host_the_shell_reaches(
    split: str, wrapper: str
) -> None:
    for host in (*DENY.hosts, *DENY.assets):
        spelt = split.format(a=host[:2], b=host[2:])
        command = wrapper.format(c=f"curl -s https://{spelt}/v1")
        verdict = command_violation(command, DENY)
        assert verdict is not None and verdict.severity is Severity.STOP


@pytest.mark.parametrize(
    "url",
    [
        "https://{h}./v1",
        "https://{H}../v1",
        "https://{fw}/v1",
        "{h}/v1",
        "Summarize https://{h}/v1 for me",
        "https://{ff0e}/v1",
        "https://{ff61}./v1",
        "https://{pct}/v1",
        "https://{wide}/v1",
        "Summarize https://{fw}/v1",
    ],
)
def test_a_fetched_host_is_the_host_a_resolver_reaches(url: str) -> None:
    for host in (*DENY.hosts, *DENY.assets):
        spelt = url.format(**spellings(host))
        verdict = url_violation(spelt, DENY)
        assert verdict is not None and verdict.severity is Severity.STOP, spelt


def test_gemini_web_fetch_is_judged_on_the_prompt_that_holds_its_address(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    host = DENY.hosts[0]
    call = {
        "hook_event_name": "BeforeTool",
        "tool_name": "web_fetch",
        "tool_input": {"prompt": f"Summarize https://{host}/docs"},
    }
    verdict = violation(call)
    assert verdict is not None and verdict.severity is Severity.STOP
    call["tool_input"] = {"prompt": "Summarize https://example.org/docs"}
    assert violation(call) is None


@pytest.mark.parametrize(
    "command",
    [
        "joinery bible --project p --appr me",
        "joinery bible --project p --ap=me",
        "joinery new game --answ answers.json",
        "joinery tidy --rem a.png",
        "joinery tidy --clear-c",
        "joinery bible --project p --design notes.md",
    ],
)
def test_a_shortened_user_only_flag_is_the_flag_the_cli_reads(command: str) -> None:
    from joinery.cli import _parse

    words = command.split()[1:]
    if words[0] == "bible" and "--appr" in words:
        assert _parse(words).approve == "me"  # argparse takes the prefix.
    verdict = user_only_violation(command)
    assert verdict is not None and verdict.severity is Severity.DENY


@pytest.mark.parametrize(
    "command",
    ["joinery bible --project p --questions", "joinery playtest --heatmap"],
)
def test_other_flags_stay_open(command: str) -> None:
    assert user_only_violation(command) is None


@pytest.mark.parametrize("key", ["command", "cmd"])
def test_a_shell_given_an_argument_list_is_judged_on_what_it_runs(
    key: str, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_PROJECT_DIR", str(tmp_path))
    argv = ["bash", "-lc", f"echo hi\npip install {PACKAGE}"]
    verdict = violation({"tool_name": "shell", "tool_input": {key: argv}})
    assert verdict is not None and verdict.severity is Severity.STOP
    assert violation({"tool_name": "shell", "tool_input": {key: ["ls", "-la"]}}) is None


@pytest.mark.parametrize(
    "command", ["sudo FOO=1", "find . -exec A=1 ;", "nohup X=2", "uv run A=1"]
)
def test_a_wrapper_given_only_assignments_is_judged_not_crashed(command: str) -> None:
    assert () not in invocations(command)
    assert command_violation(command, DENY) is None
    assert user_only_violation(command) is None
