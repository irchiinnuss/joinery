"""Spellings of a denied call the gate once let through, found by tests/test_fuzz_gate.py.

No blocked name is written here: each test reads the denylist at run time.
"""

from __future__ import annotations

import pytest

from joinery.policy import Severity, command_violation, load_denylist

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
