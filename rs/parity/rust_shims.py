"""Run the existing Python policy tests against the Rust `joinery` binary.

Load with ``PYTHONPATH=rs/parity uv run pytest -p rust_shims tests/...``. Once the
tests are collected, every module that bound one of the gate's functions (the
test modules included) gets a shim in its place that runs the same judgement in
the Rust binary: ``hook.main`` as ``joinery hook``, the rest through the binary's
hidden ``_rs-probe`` (on only with ``JOINERY_RS_PROBE=1``). Nothing in the Python
sources changes.

A test that monkeypatches a Python internal (``hook.load_catalog = boom``) can't
reach the Rust binary; those are listed in EXPECTED_DIVERGENT with the reason and
reported as xfail, never skipped quietly.
"""

from __future__ import annotations

import io
import json
import os
import subprocess
import sys
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

RS = Path(__file__).resolve().parents[1]
BINARY = Path(os.environ.get("JOINERY_RS_BINARY", RS / "target" / "release" / "joinery"))

#: Tests whose expectation depends on patching a Python internal the Rust binary
#: never sees, with why. Filled in from real runs; each is reported as xfail.
EXPECTED_DIVERGENT: dict[str, str] = {
    "tests/test_hook.py::test_broken_policy_blocks": (
        "monkeypatches hook.load_catalog inside Python; the Rust gate reads the real catalog"
    ),
    "tests/test_policy_self_check.py::test_the_check_never_hands_its_stdin_to_git": (
        "spies on Python's subprocess.run; the Rust gate spawns git itself (stdin null too)"
    ),
}


def _probe(function: str, **arguments: Any) -> Any:
    env = {**os.environ, "JOINERY_RS_PROBE": "1"}
    done = subprocess.run(
        [str(BINARY), "_rs-probe", function],
        input=json.dumps(arguments, default=str),
        capture_output=True,
        text=True,
        env=env,
        check=True,
    )
    answer = json.loads(done.stdout)
    if "error" in answer:
        raise RuntimeError(answer["error"])
    return answer["ok"]


def _verdict(value: Any) -> Any:
    from joinery.policy import Severity, Verdict

    if value is None:
        return None
    return Verdict(Severity(value["severity"]), value["reason"], value["target"])


def _place(place: Any) -> dict[str, str] | None:
    if place is None:
        return None
    return {"cwd": str(place.cwd), "project": str(place.project)}


def rust_hook_main(agent_id: str | None = None) -> int:
    payload = sys.stdin.read()
    argv = [str(BINARY), "hook", *(["--agent", agent_id] if agent_id else [])]
    done = subprocess.run(argv, input=payload, capture_output=True, text=True, check=False)
    sys.stdout.write(done.stdout)
    sys.stderr.write(done.stderr)
    return done.returncode


def rust_command_violation(command: str, denylist: Any = None) -> Any:
    return _verdict(_probe("command_violation", command=command))


def rust_url_violation(url: str, denylist: Any = None) -> Any:
    try:
        return _verdict(_probe("url_violation", url=url))
    except RuntimeError as exc:
        raise ValueError(str(exc)) from None


def rust_user_only_violation(command: str) -> Any:
    return _verdict(_probe("user_only_violation", command=command))


def rust_violation(raw: dict[str, Any]) -> Any:
    return _verdict(_probe("violation", raw=raw))


def rust_self_check(agent_id: str, project: Path) -> Any:
    return _verdict(_probe("self_check", agent=agent_id, project=str(project)))


def rust_shell_search(arguments: object, place: Any = None) -> bool:
    return bool(_probe("shell_search", arguments=arguments, place=_place(place)))


def rust_not_read_only(command: str, place: Any = None) -> str:
    return str(_probe("not_read_only", command=command, place=_place(place)))


def rust_read_only_command(command: str, place: Any = None) -> bool:
    return not rust_not_read_only(command, place)


def rust_unknown_reader(command: str, place: Any = None) -> str:
    return str(_probe("unknown_reader", command=command, place=_place(place)))


def rust_stage_violation(
    allowed: str, arguments: Any, *, read_only: bool, writes: bool, why: str = ""
) -> Any:
    return _verdict(
        _probe(
            "stage_violation",
            allowed=allowed,
            arguments=arguments,
            read_only=read_only,
            writes=writes,
            why=why,
        )
    )


def rust_touches_changes(arguments: Any, allowed: str = "") -> bool:
    return bool(_probe("touches_changes", arguments=arguments, allowed=allowed))


def rust_shell_read(command: str, cwd: Path, project: Path) -> Any:
    return _verdict(_probe("shell_read", command=command, cwd=str(cwd), project=str(project)))


def rust_native_read(native: str, values: Any, cwd: Path, project: Path) -> Any:
    return _verdict(
        _probe(
            "native_read",
            native=native,
            values=dict(values),
            cwd=str(cwd),
            project=str(project),
        )
    )


def rust_callable_names(text: str, agent_id: str) -> str:
    return str(_probe("callable_names", text=text, agent=agent_id))


def rust_invocations(command: str) -> list[tuple[str, ...]]:
    from joinery.shell_words import ShellParseError

    found = _probe("invocations", command=command)
    if isinstance(found, dict):
        raise ShellParseError(found["parse_error"])
    return [tuple(argv) for argv in found]


def rust_simple_commands(command: str) -> list[list[str]] | None:
    return _probe("simple_commands", command=command)


def rust_pipelines(command: str) -> list[list[list[str]]] | None:
    return _probe("pipelines", command=command)


def rust_granted(project: Path, target: str) -> bool:
    return bool(_probe("granted", project=str(project), target=target))


def _originals() -> dict[str, tuple[Callable[..., Any], Callable[..., Any]]]:
    from joinery import (
        generative_approval,
        hook,
        policy,
        read_budget,
        roles,
        shell_words,
        stage_access,
        tool_names,
    )

    return {
        "hook.main": (hook.main, rust_hook_main),
        "hook.violation": (hook.violation, rust_violation),
        "hook.self_check": (hook.self_check, rust_self_check),
        "hook.shell_search": (hook.shell_search, rust_shell_search),
        "policy.command_violation": (policy.command_violation, rust_command_violation),
        "policy.url_violation": (policy.url_violation, rust_url_violation),
        "policy.user_only_violation": (policy.user_only_violation, rust_user_only_violation),
        "roles.not_read_only": (roles.not_read_only, rust_not_read_only),
        "roles.read_only_command": (roles.read_only_command, rust_read_only_command),
        "roles.unknown_reader": (roles.unknown_reader, rust_unknown_reader),
        "stage_access.stage_violation": (stage_access.stage_violation, rust_stage_violation),
        "stage_access.touches_changes": (stage_access.touches_changes, rust_touches_changes),
        "read_budget.shell_read": (read_budget.shell_read, rust_shell_read),
        "read_budget.native_read": (read_budget.native_read, rust_native_read),
        "tool_names.callable_names": (tool_names.callable_names, rust_callable_names),
        "shell_words.invocations": (shell_words.invocations, rust_invocations),
        "shell_words.simple_commands": (shell_words.simple_commands, rust_simple_commands),
        "shell_words.pipelines": (shell_words.pipelines, rust_pipelines),
        "generative_approval.granted": (generative_approval.granted, rust_granted),
    }


SWAPPED: list[str] = []


def pytest_collection_finish(session: pytest.Session) -> None:
    if not BINARY.is_file():
        raise pytest.UsageError(f"Build the Rust binary first: {BINARY}")
    swaps = {id(original): shim for original, shim in _originals().values()}
    for name, module in list(sys.modules.items()):
        if module is None or not (name.startswith(("joinery", "bridge", "tests", "test_"))):
            continue
        for attribute, value in list(vars(module).items()):
            shim = swaps.get(id(value))
            if shim is not None:
                setattr(module, attribute, shim)
                SWAPPED.append(f"{name}.{attribute}")


def pytest_collection_modifyitems(config: pytest.Config, items: list[pytest.Item]) -> None:
    for item in items:
        for prefix, reason in EXPECTED_DIVERGENT.items():
            if item.nodeid == prefix or item.nodeid.startswith(prefix + "["):
                item.add_marker(pytest.mark.xfail(reason=reason, strict=False))


def pytest_terminal_summary(terminalreporter: Any) -> None:
    terminalreporter.write_line(
        f"rust_shims: {len(SWAPPED)} bindings run in {BINARY}"
    )


# Keep io imported for tests that rely on StringIO stdin being readable here.
_ = io
