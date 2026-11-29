"""Hook parity: Python's `joinery hook` against the Rust binary, case by case.

    uv run --frozen python rs/parity/hook_corpus.py            # compare live, report
    uv run --frozen python rs/parity/hook_corpus.py --write    # also refresh goldens

No blocked name is written anywhere by hand. Cases name denylisted hosts,
packages and asset sites by placeholder (``{host:3}``, ``{package:0}``,
``{asset:1}``, ``{label:2}`` for a host's leading label), expanded at run time
from ``policy/denylist.toml``, the file the gate itself reads. Outputs are stored
with the same names turned back into placeholders, so the goldens hold no
duplicated list either; the Rust replay (crates/joinery-cli/tests/golden_hook.rs)
expands and tokenizes the same way.

Python runs in-process (``hook.main``); a sample also runs through a real
``uv run joinery hook`` subprocess to confirm the in-process reference matches
the shipped command.

The engine commit cad2da68 fixed the Python gate after this worktree branched
(a wired agent's stop kept its target). The Rust gate carries the fix; the
reference applies it to Python's output so the goldens hold the fixed behaviour,
and the report counts the cases it touched.
"""

from __future__ import annotations

import argparse
import contextlib
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

RS = Path(__file__).resolve().parents[1]
ROOT = RS.parent
sys.path.insert(0, str(ROOT))

from joinery import hook  # noqa: E402
from joinery.catalog import load_catalog  # noqa: E402
from joinery.policy import load_denylist, normalise  # noqa: E402

BINARY = Path(os.environ.get("JOINERY_RS_BINARY", RS / "target" / "release" / "joinery"))
GOLDEN = RS / "parity" / "golden" / "hook.json"
STRIPPED = ("CLAUDE_PROJECT_DIR", "CODEX_PROJECT_DIR", "JOINERY_POLICY_ENDPOINT")
STAGE_ID = "0123456789abcdef0123456789abcdef"
RECIPE_ID = "fedcba9876543210fedcba9876543210"
PLACEHOLDER = re.compile(r"\{(host|asset|package|label|assetlabel):(\d+)\}")
WORD = re.compile(r"[A-Za-z0-9_-]")

# --- Names from the denylist -----------------------------------------------------------


def names() -> dict[str, list[str]]:
    d = load_denylist()
    return {
        "host": list(d.hosts),
        "asset": list(d.assets),
        "package": sorted(d.packages),
        "label": [normalise(h.split(".", 1)[0]) for h in d.hosts],
        "assetlabel": [normalise(h.split(".", 1)[0]) for h in d.assets],
    }


NAMES = names()


def expand(value: Any, project: str) -> Any:
    if isinstance(value, str):
        text = PLACEHOLDER.sub(lambda m: NAMES[m.group(1)][int(m.group(2))], value)
        return text.replace("{PROJECT}", project)
    if isinstance(value, list):
        return [expand(v, project) for v in value]
    if isinstance(value, dict):
        return {expand(k, project): expand(v, project) for k, v in value.items()}
    return value


def tokens() -> list[tuple[str, str]]:
    found: list[tuple[str, str]] = []
    seen: set[str] = set()
    for kind in ("host", "asset", "package", "label", "assetlabel"):
        for index, name in enumerate(NAMES[kind]):
            if name and name not in seen:
                seen.add(name)
                found.append((name, "{%s:%d}" % (kind, index)))
    return sorted(found, key=lambda pair: -len(pair[0]))


TOKENS = tokens()


def tokenize(text: str, projects: list[str]) -> str:
    """Project paths to {PROJECT}, then every denylisted name (whole words) to its
    placeholder. crates/joinery-cli/tests/golden_hook.rs does exactly the same."""
    for project in sorted(projects, key=len, reverse=True):
        text = text.replace(project, "{PROJECT}")
    out: list[str] = []
    i = 0
    while i < len(text):
        if i == 0 or not WORD.match(text[i - 1]):
            for name, token in TOKENS:
                end = i + len(name)
                if text.startswith(name, i) and (end >= len(text) or not WORD.match(text[end])):
                    out.append(token)
                    i = end
                    break
            else:
                out.append(text[i])
                i += 1
            continue
        out.append(text[i])
        i += 1
    return "".join(out)


# --- Cases ------------------------------------------------------------------------------

ENABLED_DEFAULT = '[tools]\nenabled = ["blender", "godot", "krita", "supercollider"]\n'
ENABLED_ALL = '[tools]\nenabled = ["blender", "godot", "inkscape", "audacity", "supercollider"]\n'


def case(name: str, payload: Any, *, agent: str | None = None, env: dict[str, str] | None = None,
         files: dict[str, Any] | None = None, toml: str | None = ENABLED_DEFAULT) -> dict[str, Any]:
    all_files = dict(files or {})
    if toml is not None:
        all_files.setdefault("joinery.toml", toml)
    return {"name": name, "agent": agent, "env": env or {"CLAUDE_PROJECT_DIR": "{PROJECT}"},
            "payload": payload, "files": all_files}


def mcp_payloads(agent: str | None, server: str, tool: str, args: dict[str, Any]) -> dict[str, Any]:
    if agent == "gemini":
        return {"hook_event_name": "BeforeTool", "tool_name": f"mcp_{server}_{tool}", "tool_input": args, "cwd": "{PROJECT}"}
    if agent == "opencode":
        return {"tool": f"{server}_{tool}", "server": server, "args": args, "directory": "{PROJECT}"}
    if agent == "codex":
        return {"hook_event_name": "PreToolUse", "tool_name": f"mcp__{server.replace('-', '_')}__{tool}", "tool_input": args, "cwd": "{PROJECT}"}
    payload = {"hook_event_name": "PreToolUse", "tool_name": f"mcp__{server}__{tool}", "tool_input": args, "cwd": "{PROJECT}"}
    if agent == "claude":
        payload["mcp_server"] = {"name": server, "source": "dynamic"}
    return payload


def shell(agent: str | None, command: Any, **extra: Any) -> dict[str, Any]:
    name = {"gemini": "run_shell_command", "opencode": "bash", "codex": "exec_command"}.get(agent or "", "Bash")
    key = "cmd" if agent == "codex" else "command"
    return {"hook_event_name": "BeforeTool" if agent == "gemini" else "PreToolUse",
            "tool_name": name, "tool_input": {key: command, **extra}, "cwd": "{PROJECT}"}


def fetch(agent: str | None, url: str) -> dict[str, Any]:
    name = {"gemini": "web_fetch", "opencode": "webfetch"}.get(agent or "", "WebFetch")
    return {"hook_event_name": "PreToolUse", "tool_name": name, "tool_input": {"url": url}, "cwd": "{PROJECT}"}


AGENTS = [None, "claude", "codex", "gemini", "opencode"]


def cases() -> list[dict[str, Any]]:
    catalog = load_catalog()
    generative = [(t.mcp.server, g) for t in catalog.tool if t.mcp for g in t.mcp.generative_tools]
    blocked = [(t.mcp.server, b) for t in catalog.tool if t.mcp for b in t.mcp.blocked_tools]
    operations = [(t.mcp.server, *op.split(":")) for t in catalog.tool if t.mcp for op in t.mcp.blocked_operations]
    out: list[dict[str, Any]] = []
    for agent in AGENTS:
        a = agent or "none"
        # MCP: enabled, aliased, registry, not enabled, generative services, catalog rules.
        for server, tool in [("godot", "scene_create"), ("blender", "execute"), ("joinery-registry", "discover_tools"),
                             ("joinery-registry", "submit_for_review"), ("joinery-verify", "run_scene"),
                             ("claude-collider", "cc_status"), ("inkscape", "x"), ("plugin_x", "y"),
                             ("claude_ai_Gmail", "authenticate")]:
            out.append(case(f"{a}/mcp/{server}/{tool}", mcp_payloads(agent, server, tool, {}), agent=agent))
        for i in range(len(NAMES["label"])):
            out.append(case(f"{a}/mcp/service-label/{i}", mcp_payloads(agent, "{label:%d}" % i, "make", {}), agent=agent))
        for i in range(len(NAMES["package"])):
            out.append(case(f"{a}/mcp/service-package/{i}", mcp_payloads(agent, "{package:%d}" % i, "run", {}), agent=agent))
        for i in range(len(NAMES["assetlabel"])):
            out.append(case(f"{a}/mcp/asset-label/{i}", mcp_payloads(agent, "{assetlabel:%d}" % i, "get", {}), agent=agent))
        for server, tool in generative[:3]:
            out.append(case(f"{a}/mcp/generative-tool/{server}/{tool}", mcp_payloads(agent, server, tool, {}), agent=agent, toml=ENABLED_ALL))
        for server, tool in blocked[:3]:
            out.append(case(f"{a}/mcp/blocked-tool/{server}/{tool}", mcp_payloads(agent, server, tool, {}), agent=agent, toml=ENABLED_ALL))
        for server, tool, op in operations:
            out.append(case(f"{a}/mcp/blocked-op/{server}/{tool}", mcp_payloads(agent, server, tool, {"operation": op}), agent=agent, toml=ENABLED_ALL))
            out.append(case(f"{a}/mcp/allowed-op/{server}/{tool}", mcp_payloads(agent, server, tool, {"operation": "list"}), agent=agent, toml=ENABLED_ALL))
        for name, args in [("read-ok", {"server": "godot", "tool": "read_file"}), ("read-no", {"server": "godot", "tool": "write_file"}),
                           ("name-spelling", {"name": "game_brief"}), ("schema", {"server": "godot", "tool": "tool_schema", "arguments": "{\"tool\": \"x\"}"})]:
            out.append(case(f"{a}/mcp/read_tool/{name}", mcp_payloads(agent, "joinery-registry", "read_tool", args), agent=agent))
            out.append(case(f"{a}/mcp/call_tool/{name}", mcp_payloads(agent, "joinery-registry", "call_tool", args), agent=agent))
        # Shell.
        commands = [
            "ls -la", "rg 'a|b' src", "git status", "cat project.godot | head -n 3", "rm -rf build",
            "echo hello > out.txt", "uv run pytest", "pip install pydantic", "echo 'unterminated",
            "joinery approve generation x --by me", "uv run joinery playtest --project .",
            "joinery playtest --heatmap", "joinery tidy --remove", "joinery share itch",
            "joinery timeline restore x", "joinery kit import a.zip", "joinery references add x.png",
            "joinery new p --answers a.json", "butler push build user/game:web", "echo joinery timeline restore",
            "cat <<EOF\njoinery approve generation x\nEOF", "bash <<EOF\njoinery tidy --yes\nEOF",
            "bash -lc 'joinery kit export k'", "sudo X=1", "joinery playtest 'oops",
        ]
        for i, command in enumerate(commands):
            out.append(case(f"{a}/bash/{i}", shell(agent, command), agent=agent))
        for i in range(len(NAMES["package"])):
            out.append(case(f"{a}/bash/install/{i}", shell(agent, "pip install {package:%d}==1.0" % i), agent=agent))
            out.append(case(f"{a}/bash/mention/{i}", shell(agent, "grep -r {package:%d} docs" % i), agent=agent))
        for i in range(len(NAMES["host"])):
            out.append(case(f"{a}/bash/host/{i}", shell(agent, "curl https://api.{host:%d}/v1" % i), agent=agent))
            out.append(case(f"{a}/fetch/host/{i}", fetch(agent, "https://api.{host:%d}/v1" % i), agent=agent))
            out.append(case(f"{a}/fetch/query/{i}", fetch(agent, "https://docs.example.org/?q={host:%d}" % i), agent=agent))
        for i in range(len(NAMES["asset"])):
            out.append(case(f"{a}/bash/asset/{i}", shell(agent, "wget {asset:%d}/models/1" % i), agent=agent))
            out.append(case(f"{a}/fetch/asset/{i}", fetch(agent, "https://{asset:%d}/x" % i), agent=agent))
        out.append(case(f"{a}/fetch/bad-ipv6", fetch(agent, "http://[::1/x"), agent=agent))
        out.append(case(f"{a}/fetch/docs", fetch(agent, "https://docs.godotengine.org/en/stable/"), agent=agent))
        out.append(case(f"{a}/other/read", {"tool_name": "Read", "tool_input": {"file_path": "/x"}, "cwd": "{PROJECT}"}, agent=agent))
        # Approvals: valid, expired, other target, and an asset site (never released).
        grant = lambda target, expires: {".joinery/generative-approval.json": json.dumps(  # noqa: E731
            {"version": 1, "grants": [{"target": target, "approved_by": "Ana", "expires": expires}]})}
        out.append(case(f"{a}/approval/valid", shell(agent, "curl https://api.{host:0}/v1"), agent=agent,
                        files=grant("{host:0}", "2999-01-01T00:00:00+00:00")))
        out.append(case(f"{a}/approval/expired", shell(agent, "curl https://api.{host:0}/v1"), agent=agent,
                        files=grant("{host:0}", "2000-01-01T00:00:00+00:00")))
        out.append(case(f"{a}/approval/other", shell(agent, "curl https://api.{host:1}/v1"), agent=agent,
                        files=grant("{host:0}", "2999-01-01T00:00:00+00:00")))
        out.append(case(f"{a}/approval/asset", fetch(agent, "https://{asset:0}/x"), agent=agent,
                        files=grant("{asset:0}", "2999-01-01T00:00:00+00:00")))
        out.append(case(f"{a}/approval/package", shell(agent, "pip install {package:0}"), agent=agent,
                        files=grant("{package:0}", "2999-01-01T00:00:00+00:00")))
        if generative:
            server, tool = generative[0]
            out.append(case(f"{a}/approval/server-tool", mcp_payloads(agent, server, tool, {}), agent=agent, toml=ENABLED_ALL,
                            files=grant(f"{server}/{tool}", "2999-01-01T00:00:00+00:00")))
    # Event shapes for a stop.
    for event in ["PreToolUse", "Stop", "PostToolUse", "BeforeTool", "UserPromptSubmit", "SomethingElse"]:
        payload = shell("claude", "curl https://api.{host:0}/v1")
        payload["hook_event_name"] = event
        out.append(case(f"event/{event}", payload, agent="claude"))
        out.append(case(f"event-gemini/{event}", payload, agent="gemini"))
    # Roles.
    for role in ["lead", "worker", "reviewer", "debugger", "playtester", "accessibility", "performance",
                 "designer", "sound-designer", "nobody"]:
        env = {"CLAUDE_PROJECT_DIR": "{PROJECT}", "JOINERY_AGENT_ROLE": role}
        for label, payload in [
            ("write", {"tool_name": "Write", "tool_input": {"file_path": "a.gd"}, "cwd": "{PROJECT}"}),
            ("ls", shell(None, "ls")), ("rm", shell(None, "rm x")), ("git-push", shell(None, "git push")),
            ("fetch", fetch(None, "https://docs.example.org/")),
            ("report_review", mcp_payloads(None, "joinery-registry", "report_review", {})),
            ("start_task", mcp_payloads(None, "joinery-registry", "start_task", {})),
            ("todo_step", mcp_payloads(None, "joinery-registry", "todo_step", {})),
            ("drive_game", mcp_payloads(None, "joinery-registry", "drive_game", {})),
            ("call-read", mcp_payloads(None, "joinery-registry", "call_tool", {"server": "godot", "tool": "read_file"})),
            ("call-write", mcp_payloads(None, "joinery-registry", "call_tool", {"server": "godot", "tool": "write_file"})),
            ("godot", mcp_payloads(None, "godot", "scene_create", {})),
            ("service", mcp_payloads(None, "{label:0}", "make", {})),
        ]:
            out.append(case(f"role/{role}/{label}", payload, env=env))
    drive_toml = ENABLED_DEFAULT + '[agents]\ngame_input_roles = ["playtester"]\n'
    out.append(case("role/playtester/drive-allowed", mcp_payloads(None, "joinery-registry", "drive_game", {}),
                    env={"CLAUDE_PROJECT_DIR": "{PROJECT}", "JOINERY_AGENT_ROLE": "playtester"}, toml=drive_toml))
    # Inspection-only specialists.
    for label, payload in [("inspect", mcp_payloads(None, "joinery-registry", "inspect_editor", {})),
                           ("submit", mcp_payloads(None, "joinery-registry", "submit_for_review", {})),
                           ("call-read", mcp_payloads(None, "joinery-registry", "call_tool", {"server": "godot", "tool": "read_file"})),
                           ("read-tool-write", mcp_payloads(None, "joinery-registry", "read_tool", {"server": "godot", "tool": "write_file"})),
                           ("bash", shell(None, "ls")), ("service", mcp_payloads(None, "{label:1}", "make", {})),
                           ("install", shell(None, "pip install {package:1}")), ("read", {"tool_name": "Read", "tool_input": {}, "cwd": "{PROJECT}"})]:
        out.append(case(f"inspection/{label}", payload, env={"CLAUDE_PROJECT_DIR": "{PROJECT}", "JOINERY_INSPECTION_ONLY": "1"}))
    # Staged changes and the read budget (JOINERY_STAGE set).
    big = {"big.gd": "x\n" * 900, "small.gd": "x\n" * 5, f"recipes/{RECIPE_ID}.json": "{}"}
    stage_env = {"CLAUDE_PROJECT_DIR": "{PROJECT}", "JOINERY_STAGE": STAGE_ID}
    for label, payload in [
        ("own-stage", shell(None, f"cat .joinery/transactions/{STAGE_ID}/stage/a.gd")),
        ("other-stage", shell(None, "cat .joinery/transactions/ffff/stage/a.gd")),
        ("climb", shell(None, f"ls .joinery/transactions/{STAGE_ID}/../x")),
        ("apart", shell(None, "cd .joinery && ls transactions")),
        ("native-other", {"tool_name": "Read", "tool_input": {"file_path": "{PROJECT}/.joinery/transactions/eeee/x"}, "cwd": "{PROJECT}"}),
        ("glob-excluded", {"tool_name": "Grep", "tool_input": {"pattern": "x", "glob": "!**/.joinery/**"}, "cwd": "{PROJECT}"}),
        ("cat-big", shell(None, "cat big.gd")), ("cat-small", shell(None, "cat small.gd")),
        ("head-big", shell(None, "head -n 2000 big.gd")), ("head-default", shell(None, "head big.gd")),
        ("piped", shell(None, "cat big.gd | rg x")), ("read-big", {"tool_name": "Read", "tool_input": {"file_path": "big.gd"}, "cwd": "{PROJECT}"}),
        ("read-big-ranged", {"tool_name": "Read", "tool_input": {"file_path": "big.gd", "limit": 100}, "cwd": "{PROJECT}"}),
        ("missing-recipe", shell(None, f"cat recipes/{RECIPE_ID}.py")),
        ("missing-recipe-none", shell(None, "cat recipes/00000000000000000000000000000000.py")),
    ]:
        out.append(case(f"stage/{label}", payload, env=stage_env, files=big))
        out.append(case(f"stage-none/{label}", payload, env={**stage_env, "JOINERY_STAGE": "none"}, files=big))
        out.append(case(f"stage-reviewer/{label}", payload, env={**stage_env, "JOINERY_AGENT_ROLE": "reviewer"}, files=big))
    # Malformed input and missing configuration fail closed.
    out.append(case("malformed/not-json", "not json"))
    out.append(case("malformed/list", "[]"))
    out.append(case("malformed/no-toml", {"tool_name": "mcp__godot__x"}, toml=None))
    out.append(case("malformed/bad-toml", {"tool_name": "mcp__godot__x"}, toml="[tools]\nenabled = [\"nope\"]\n"))
    out.append(case("malformed/custom", {"tool_name": "mcp__x__draw", "tool_input": {}},
                    toml='[tools]\nenabled = []\n[[tools.custom]]\nid = "x"\nname = "X"\ndomain = "2d"\nserver = "x"\ncommand = "x"\n'))
    out.append(case("malformed/no-server", {"tool_name": "mcp____x"}))
    out.append(case("cwd-only/no-env", {"tool_name": "mcp__godot__x", "tool_input": {}, "cwd": "{PROJECT}"}, env={}))
    return out


# --- Running ------------------------------------------------------------------------------


def materialise(c: dict[str, Any], project: Path) -> tuple[str, dict[str, str]]:
    p = str(project)
    for rel, content in c["files"].items():
        target = project / expand(rel, p)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(expand(content, p))
    payload = c["payload"]
    text = payload if isinstance(payload, str) else json.dumps(expand(payload, p))
    return text, expand(c["env"], p)


@contextlib.contextmanager
def environment(extra: dict[str, str], cwd: Path):
    saved = dict(os.environ)
    old = os.getcwd()
    for name in list(os.environ):
        if name in STRIPPED or name.startswith("JOINERY_"):
            del os.environ[name]
    os.environ.update(extra)
    os.chdir(cwd)
    try:
        yield
    finally:
        os.chdir(old)
        os.environ.clear()
        os.environ.update(saved)


FIXED_NOTE = 0


def python_run(c: dict[str, Any], text: str, env: dict[str, str], project: Path) -> tuple[int, str, str]:
    global FIXED_NOTE
    out, err = io.StringIO(), io.StringIO()
    with environment(env, project):
        sys.stdin = io.StringIO(text)
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = hook.main(c["agent"])
        sys.stdin = sys.__stdin__
        stdout, stderr = out.getvalue(), err.getvalue()
        if c["agent"]:
            # cad2da68: a wired agent's stop keeps its target in the note.
            try:
                raw = json.loads(text)
                verdict = hook.violation(raw) if isinstance(raw, dict) else None
            except Exception:  # noqa: BLE001 - the hook already failed closed
                verdict = None
            if verdict is not None and verdict.target and hook._FETCH_NEVER in stdout + stderr:
                fixed = hook._rule_zero_note(verdict.target)
                stdout, stderr = stdout.replace(hook._FETCH_NEVER, fixed), stderr.replace(hook._FETCH_NEVER, fixed)
                FIXED_NOTE += 1
    return code, stdout, stderr


def rust_env(env: dict[str, str]) -> dict[str, str]:
    base = {k: v for k, v in os.environ.items() if k not in STRIPPED and not k.startswith("JOINERY_")}
    return {**base, **env}


def rust_run(c: dict[str, Any], text: str, env: dict[str, str], project: Path) -> tuple[int, str, str]:
    argv = [str(BINARY), "hook", *(["--agent", c["agent"]] if c["agent"] else [])]
    done = subprocess.run(argv, input=text, capture_output=True, text=True, env=rust_env(env), cwd=project)
    return done.returncode, done.stdout, done.stderr


def subprocess_python(c: dict[str, Any], text: str, env: dict[str, str], project: Path) -> tuple[int, str, str]:
    argv = ["uv", "run", "--frozen", "--quiet", "--project", str(ROOT), "joinery", "hook",
            *(["--agent", c["agent"]] if c["agent"] else [])]
    done = subprocess.run(argv, input=text, capture_output=True, text=True, env=rust_env(env), cwd=project)
    return done.returncode, done.stdout, done.stderr


def normalised(result: tuple[int, str, str], project: Path) -> dict[str, Any]:
    projects = [str(project), os.path.realpath(project)]
    code, stdout, stderr = result
    # Only the prefix of an internal error is a frozen contract (see the report).
    if stderr.startswith("Joinery policy check failed:"):
        stderr = "Joinery policy check failed: <detail>\n"
    return {"code": code, "stdout": tokenize(stdout, projects), "stderr": tokenize(stderr, projects)}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true", help="refresh the goldens")
    parser.add_argument("--subprocess-sample", type=int, default=12)
    args = parser.parse_args()
    if not BINARY.is_file():
        print(f"Build the Rust binary first: {BINARY}", file=sys.stderr)
        return 2
    all_cases = cases()
    passed, failed, goldens = 0, [], []
    sample_ok = sample_total = 0
    stride = max(1, len(all_cases) // max(1, args.subprocess_sample))
    for index, c in enumerate(all_cases):
        with tempfile.TemporaryDirectory() as tmp:
            project = Path(tmp)
            text, env = materialise(c, project)
            py = normalised(python_run(c, text, env, project), project)
            rs = normalised(rust_run(c, text, env, project), project)
            if index % stride == 0 and args.subprocess_sample:
                sample_total += 1
                sub = normalised(subprocess_python(c, text, env, project), project)
                # The subprocess is the unfixed worktree Python: compare where cad2da68 can't apply.
                if sub == py or (c["agent"] and sub["code"] == py["code"]):
                    sample_ok += 1
                else:
                    print(f"in-process and subprocess Python differ: {c['name']}\n {py}\n {sub}")
        if py == rs:
            passed += 1
        else:
            failed.append((c["name"], py, rs))
        goldens.append({**c, "expect": py})
    print(f"hook parity: {passed} passed, {len(failed)} failed, of {len(all_cases)} cases")
    print(f"cad2da68 applied to Python's output in {FIXED_NOTE} cases")
    print(f"subprocess sample: {sample_ok}/{sample_total} matched the in-process reference")
    for name, py, rs in failed[:40]:
        print(f"--- {name}\n python: {py}\n rust:   {rs}")
    if args.write:
        GOLDEN.parent.mkdir(parents=True, exist_ok=True)
        GOLDEN.write_text(json.dumps({"generated": time.strftime("%Y-%m-%d"), "cases": goldens}, indent=1) + "\n")
        print(f"wrote {GOLDEN} ({len(goldens)} cases)")
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
