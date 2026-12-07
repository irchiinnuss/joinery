"""Property fuzz of the Rule Zero gate (`joinery hook`) in every agent's payload shape.

Two things are checked on generated and mutated tool calls:

* **Parity.** `joinery.entry` takes a short way to the gate for `joinery hook`. For
  every call it must answer exactly as the full command line does: the same exit
  code, stdout and stderr, without importing `joinery.cli`. Both run in long-lived
  worker processes (tests/hook_parity_worker.py), one call per line.
* **Fail-closed.** No call, however malformed, ends in a traceback or any exit code
  but 0 (judged) and 2 (refused); a call built around a denied host, package or
  generative server is refused, however the shell spells it.

No blocked name is written here: the denylist is read at test time, and Hypothesis
draws its entries by index, with its example database off, so none is saved either.
"""

from __future__ import annotations

import base64
import json
import os
import shlex
import subprocess
import sys
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from hypothesis import HealthCheck, given, settings
from hypothesis import strategies as st

from joinery.catalog import allowed_servers, load_catalog
from joinery.entry import _hook_agent
from joinery.policy import generative_names, load_denylist

ROOT = Path(__file__).resolve().parents[1]
WORKER = Path(__file__).with_name("hook_parity_worker.py")
AGENTS = ("claude", "codex", "gemini", "opencode", "antigravity")
EXAMPLES = int(os.environ.get("JOINERY_FUZZ_EXAMPLES", "100"))

DENY = load_denylist()
HOSTS = sorted(DENY.hosts) + sorted(DENY.assets)
PACKAGES = sorted(DENY.packages)
GENERATIVE = sorted(generative_names(DENY))
FUZZ = settings(
    max_examples=EXAMPLES,
    database=None,
    deadline=None,
    suppress_health_check=[HealthCheck.too_slow, HealthCheck.data_too_large],
)


# ---- the two workers -----------------------------------------------------------


class Worker:
    def __init__(self, mode: str, env: dict[str, str]) -> None:
        self.proc = subprocess.Popen(
            [sys.executable, str(WORKER), mode],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            env=env,
            cwd=ROOT,
        )

    def call(self, argv: list[str], data: bytes, env: dict[str, str]) -> dict[str, Any]:
        assert self.proc.stdin is not None and self.proc.stdout is not None
        request = {"argv": argv, "stdin": base64.b64encode(data).decode(), "env": env}
        self.proc.stdin.write(json.dumps(request) + "\n")
        self.proc.stdin.flush()
        line = self.proc.stdout.readline()
        assert line, "the hook worker died"
        answer: dict[str, Any] = json.loads(line)
        return answer

    def close(self) -> None:
        if self.proc.stdin is not None:
            self.proc.stdin.close()
        self.proc.wait(timeout=30)


@pytest.fixture(scope="module")
def project(tmp_path_factory: pytest.TempPathFactory) -> Path:
    root = tmp_path_factory.mktemp("fuzz-project")
    (root / "project.godot").write_text("")
    (root / "joinery.toml").write_text((ROOT / "joinery.toml").read_text())
    (root / "art").mkdir()
    return root


@pytest.fixture(scope="module")
def workers(
    project: Path, tmp_path_factory: pytest.TempPathFactory
) -> Iterator[tuple[Worker, Worker]]:
    home = tmp_path_factory.mktemp("fuzz-home")
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
        "PYTHONPATH": str(ROOT),
        "HOME": str(home),
        "JOINERY_REMOTE_HOME": str(home / "remote"),
        "CLAUDE_PROJECT_DIR": str(project),
    }
    fast, full = Worker("fast", env), Worker("full", env)
    yield fast, full
    fast.close()
    full.close()


# ---- what agents send ----------------------------------------------------------

WORDS = st.sampled_from(
    ["ls", "echo", "cat", "git", "status", "rg", "joinery", "uv", "run", "python3"]
    + ["-la", "--json", "art/a.png", "x", "π", "日本", "😀", "a b", "$HOME", "*"]
    + ["sudo", "env", "FOO=1", "nohup", "find", "-exec", ";", "xargs", "bash", "-c"]
)
TEXT = st.text(
    alphabet=st.characters(codec="utf-8", exclude_categories=["Cs"]), max_size=40
)
JUNK: st.SearchStrategy[Any] = st.recursive(
    st.none() | st.booleans() | st.integers() | st.floats(allow_nan=False) | TEXT,
    lambda inner: (
        st.lists(inner, max_size=3) | st.dictionaries(TEXT, inner, max_size=3)
    ),
    max_leaves=6,
)


@st.composite
def host_spelling(draw: st.DrawFn) -> str:
    """A denied host, spelt the way a shell still reads as that host."""
    host = draw(st.sampled_from(HOSTS))
    if draw(st.booleans()):
        host = "".join(c.upper() if draw(st.booleans()) else c for c in host)
    how = draw(st.sampled_from(["plain", "split", "backslash", "sub"]))
    if how == "plain" or len(host) < 2:
        return host
    i = draw(st.integers(1, len(host) - 1))
    if how == "split":
        return host[:i] + draw(st.sampled_from(['""', "''"])) + host[i:]
    if how == "backslash":
        letters = [j for j, c in enumerate(host) if c.isalnum()]
        j = draw(st.sampled_from(letters))
        return host[:j] + "\\" + host[j:]
    return f"api.{host}"


@st.composite
def package_spelling(draw: st.DrawFn, python: bool) -> str:
    name = draw(st.sampled_from(PACKAGES))
    suffixes = ["", "==1.0", ">=2", "[extra]"] if python else ["", "@latest", "@1.2.3"]
    suffix = draw(st.sampled_from(suffixes))
    quote = draw(st.sampled_from(["", "'", '"']))
    return f"{quote}{name}{suffix}{quote}"


@st.composite
def denied_core(draw: st.DrawFn) -> str:
    """A command that reaches a denied host or installs a denied package."""
    if PACKAGES and draw(st.booleans()):
        installer = draw(
            st.sampled_from(
                ["pip install", "pip3 install", "uv add", "uv pip install"]
                + ["python3 -m pip install", "npm install", "npx", "uvx"]
                + ["/usr/local/bin/pip install", "pip3.12 install"]
            )
        )
        python = not installer.startswith(("npm", "npx"))
        return f"{installer} {draw(package_spelling(python))}"
    tool = draw(st.sampled_from(["curl -s", "wget -q", "curl -X POST", "http GET"]))
    scheme = draw(st.sampled_from(["https://", "http://", ""]))
    return f"{tool} {scheme}{draw(host_spelling())}/v1/x"


def wrap(draw: st.DrawFn, core: str) -> str:
    """``core`` inside a construct the shell still runs."""
    ways = ["plain", "env", "sudo", "envcmd", "bash", "and", "semi", "pipe"]
    ways += ["herestr", "timeout", "uvrun"]
    if "\n" not in core:
        # A heredoc's end line must stand alone: nothing may follow it on that line.
        ways += ["sub", "dollar", "if", "heredoc"] + ([] if "`" in core else ["tick"])
    how = draw(st.sampled_from(ways))
    other = " ".join(draw(st.lists(WORDS, min_size=1, max_size=3)))
    return {
        "plain": core,
        "env": f"FOO=1 BAR='a b' {core}",
        "sudo": f"sudo -u root {core}",
        "envcmd": f"env -i A=1 {core}",
        "sub": f"( {core} )",
        "dollar": f"echo $({core})",
        "tick": f"echo `{core}`",
        "bash": f"bash -lc {shlex.quote(core)}",
        "and": f"{other} && {core}",
        "semi": f"{other}; {core}",
        "pipe": f"{other} | {core}",
        "heredoc": f"bash <<'EOF'\n{core}\nEOF",
        "herestr": f"bash <<< {shlex.quote(core)}",
        "if": f"if true; then {core}; fi",
        "timeout": f"timeout 5 {core}",
        "uvrun": f"uv run --with x {core}",
    }[how]


@st.composite
def shell_command(draw: st.DrawFn) -> tuple[str, bool]:
    """(command, whether it must be refused)."""
    kind = draw(st.sampled_from(["denied", "benign", "text", "huge"]))
    if kind == "denied":
        command = wrap(draw, draw(denied_core()))
        for _ in range(draw(st.integers(0, 2))):
            command = wrap(draw, command)
        return command, True
    if kind == "benign":
        return wrap(
            draw, " ".join(draw(st.lists(WORDS, min_size=1, max_size=6)))
        ), False
    if kind == "huge":
        unit = draw(st.sampled_from(["joinery ", "a ", "'", "$(", "`", "joinery x "]))
        return unit * draw(st.integers(100, 3000)), False
    return draw(TEXT), False


@st.composite
def tool_call(draw: st.DrawFn) -> tuple[str, dict[str, Any], str, bool]:
    """(tool kind, tool input, server, must refuse) in canonical form."""
    kind = draw(st.sampled_from(["shell", "fetch", "mcp", "other", "native"]))
    if kind == "shell":
        command, refuse = draw(shell_command())
        key = draw(st.sampled_from(["command", "cmd", "CommandLine"]))
        if draw(st.integers(0, 3)) == 0:
            # Codex may hand its shell an argument list rather than a line.
            return "shell", {key: ["bash", "-lc", command]}, "", refuse
        return "shell", {key: command}, "", refuse
    if kind == "fetch":
        if draw(st.booleans()):
            host = draw(st.sampled_from(HOSTS))
            host = draw(
                st.sampled_from([host, f"www.{host}", host.upper(), f"{host}."])
            )
            url = draw(st.sampled_from([f"https://{host}/x", f"http://u@{host}:8080/"]))
            return "fetch", {"url": url}, "", True
        return (
            "fetch",
            {"url": draw(st.sampled_from(["https://example.org/", ""]) | TEXT)},
            "",
            False,
        )
    if kind == "mcp":
        if draw(st.booleans()):
            server = draw(st.sampled_from(GENERATIVE))
            return "mcp", {}, server, True
        server = draw(st.sampled_from(SERVERS) | TEXT)
        args = draw(st.dictionaries(TEXT, JUNK, max_size=3))
        return "mcp", args, server, False
    if kind == "native":
        return "native", {}, "", True
    path = draw(
        st.sampled_from(["art/a.png", "../../etc/passwd", "/tmp/x", "a b/ü"]) | TEXT
    )
    return "other", {"file_path": path, "content": draw(TEXT)}, "", False


SERVERS = sorted(allowed_servers(load_catalog(), ROOT / "joinery.toml"))

_NAMES: dict[str, dict[str, str]] = {
    "claude": {"shell": "Bash", "fetch": "WebFetch", "other": "Write"},
    "codex": {"shell": "shell", "fetch": "web_fetch", "other": "apply_patch"},
    "gemini": {
        "shell": "run_shell_command",
        "fetch": "web_fetch",
        "other": "write_file",
    },
    "opencode": {"shell": "bash", "fetch": "webfetch", "other": "write"},
    "antigravity": {
        "shell": "run_command",
        "fetch": "read_url_content",
        "other": "write_to_file",
    },
}


def payload(
    agent: str,
    kind: str,
    values: dict[str, Any],
    server: str,
    cwd: str,
    as_text: bool = False,
) -> dict[str, Any]:
    """The call as ``agent`` hands it to its hook."""
    if kind == "native":
        name = "generate_image"
    elif kind == "mcp":
        name = {
            "claude": f"mcp__{server}__make",
            "codex": f"mcp__{server.replace('-', '_')}__make",
            "gemini": f"mcp_{server}_make",
            "opencode": f"{server}_make",
            "antigravity": f"mcp_{server}_make",
        }[agent]
    else:
        name = _NAMES[agent][kind]
    if agent == "antigravity":
        args = {**values, "toolSummary": "Do the thing"}
        if kind == "mcp":
            name = "call_mcp_tool"
            args = {"ServerName": server, "ToolName": "make", "Arguments": values}
        if kind == "fetch" and "url" in values:
            args = {"Url": values["url"], "toolSummary": "Read it"}
        # Arguments may come as a JSON object in text; the gate reads both.
        sent: object = json.dumps(args) if as_text else args
        return {
            "hookEventName": "PreToolUse",
            "cwd": cwd,
            "toolCall": {"id": "1", "name": name, "args": sent},
        }
    if agent == "opencode":
        body: dict[str, Any] = {"tool": name, "args": values, "directory": cwd}
        if kind == "mcp":
            body["server"] = server
        return body
    event = "BeforeTool" if agent == "gemini" else "PreToolUse"
    body = {
        "hook_event_name": event,
        "tool_name": name,
        "tool_input": values,
        "cwd": cwd,
    }
    if agent == "claude" and kind == "mcp":
        body["mcp_server"] = {"name": server, "source": "dynamic"}
    return body


@st.composite
def mutated(draw: st.DrawFn, body: dict[str, Any]) -> tuple[bytes, bool]:
    """``body`` as bytes, maybe broken. (bytes, whether it is still the same call)."""
    how = draw(
        st.sampled_from(
            ["same"] * 6
            + ["drop", "junk", "retype", "truncate", "flip", "notobject", "bom"]
        )
    )
    if how == "same":
        return json.dumps(body, ensure_ascii=draw(st.booleans())).encode(), True
    if how == "drop" and body:
        key = draw(st.sampled_from(sorted(body)))
        return json.dumps({k: v for k, v in body.items() if k != key}).encode(), False
    if how == "junk":
        return json.dumps({**body, draw(TEXT): draw(JUNK)}).encode(), False
    if how == "retype" and body:
        key = draw(st.sampled_from(sorted(body)))
        return json.dumps({**body, key: draw(JUNK)}).encode(), False
    data = json.dumps(body).encode()
    if how == "truncate":
        return data[: draw(st.integers(0, max(0, len(data) - 1)))], False
    if how == "flip" and data:
        i = draw(st.integers(0, len(data) - 1))
        return data[:i] + bytes([draw(st.integers(0, 255))]) + data[i + 1 :], False
    if how == "notobject":
        return json.dumps(draw(JUNK)).encode(), False
    if how == "bom":
        return b"\xef\xbb\xbf" + data, False
    return data, True


def refused(answer: dict[str, Any]) -> bool:
    """The hook refused the call, in whichever way the agent reads a refusal."""
    if answer["code"] == 2:
        return True
    out = answer["out"].strip()
    if answer["code"] != 0 or not out:
        return False
    decision = json.loads(out)
    specific = decision.get("hookSpecificOutput") or {}
    return (
        decision.get("continue") is False
        or decision.get("decision") in {"deny", "block"}
        or specific.get("permissionDecision") == "deny"
    )


@pytest.mark.parametrize("agent", AGENTS)
@FUZZ
@given(data=st.data())
def test_fast_hook_matches_the_full_cli(
    agent: str, data: st.DataObject, workers: tuple[Worker, Worker], project: Path
) -> None:
    fast, full = workers
    kind, values, server, must_refuse = data.draw(tool_call())
    cwd = data.draw(st.sampled_from([str(project), "", "relative/dir"]))
    as_text = data.draw(st.booleans())
    raw, intact = data.draw(mutated(payload(agent, kind, values, server, cwd, as_text)))
    argv = data.draw(
        st.sampled_from(
            [["hook", "--agent", agent], ["hook", f"--agent={agent}"]]
            + [["hook"], ["hook", "--ag", agent], ["hook", "--agent", "nobody"]]
        )
    )
    env = {"JOINERY_AGENT_ROLE": data.draw(st.sampled_from(["", "", "reviewer"]))}
    short, _agent = _hook_agent(argv)
    # Any other shape goes to the full command line on both ways (entry.main calls
    # cli.main), and would leave it imported in the short way's worker.
    start = time.perf_counter()
    one = (fast if short else full).call(argv, raw, env)
    # Agents run the hook with a 30 s time-out, and a timed-out hook lets the call run.
    assert time.perf_counter() - start < 10, "the gate took too long"
    other = full.call(argv, raw, env)
    assert not short or not one["cli"], "the short way imported the full command line"
    assert (one["code"], one["out"], one["err"]) == (
        other["code"],
        other["out"],
        other["err"],
    )
    assert one["code"] in {0, 2}, one["err"]
    assert "Traceback" not in one["err"], one["err"]
    if must_refuse and intact:
        assert refused(one), (agent, kind, values, server, one)
