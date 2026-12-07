"""Spellings of a denied call the gate once let through, found by tests/test_fuzz_gate.py.

No blocked name is written here: each test reads the denylist at run time.
"""

from __future__ import annotations

import pytest

from joinery.policy import (
    Severity,
    command_violation,
    load_denylist,
    user_only_violation,
)
from joinery.shell_words import invocations

DENY = load_denylist()
PACKAGE = sorted(p for p in DENY.packages if not p.startswith("@"))[0]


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
def test_an_installer_by_path_or_version_installs_the_same_package(command: str) -> None:
    verdict = command_violation(command.format(p=PACKAGE), DENY)
    assert verdict is not None and verdict.severity is Severity.STOP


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
    "command", ["sudo FOO=1", "find . -exec A=1 ;", "nohup X=2", "uv run A=1"]
)
def test_a_wrapper_given_only_assignments_is_judged_not_crashed(command: str) -> None:
    assert () not in invocations(command)
    assert command_violation(command, DENY) is None
    assert user_only_violation(command) is None
