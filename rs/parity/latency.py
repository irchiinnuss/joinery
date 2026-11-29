"""Hook latency: the wired Python command vs the Rust binary, same payloads.

    uv run --frozen python rs/parity/latency.py [--runs 50]

Each payload is a typical Claude Code PreToolUse call. The denied-install payload
takes its package name from policy/denylist.toml at run time.
"""

from __future__ import annotations

import argparse
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time
from pathlib import Path

RS = Path(__file__).resolve().parents[1]
ROOT = RS.parent
sys.path.insert(0, str(ROOT))

from joinery.policy import load_denylist  # noqa: E402

BINARY = RS / "target" / "release" / "joinery"
VENV = ROOT / ".venv" / "bin" / "joinery"


def payloads(project: str) -> dict[str, dict[str, object]]:
    package = sorted(load_denylist().packages)[0]
    base = {"session_id": "s", "cwd": project, "permission_mode": "default", "hook_event_name": "PreToolUse"}
    return {
        "mcp-allowed": {**base, "tool_name": "mcp__godot__scene_create", "tool_input": {"path": "res://a.tscn"},
                        "mcp_server": {"name": "godot", "source": "project"}},
        "bash-read-only": {**base, "tool_name": "Bash", "tool_input": {"command": "git status && rg -n TODO src"}},
        "bash-denied-install": {**base, "tool_name": "Bash", "tool_input": {"command": f"pip install {package}"}},
    }


def measure(argv: list[str], payload: str, env: dict[str, str], runs: int) -> list[float]:
    times = []
    for _ in range(runs):
        start = time.perf_counter()
        subprocess.run(argv, input=payload, capture_output=True, text=True, env=env)
        times.append((time.perf_counter() - start) * 1000)
    return times


def summary(times: list[float]) -> str:
    times = sorted(times)
    p95 = times[min(len(times) - 1, int(len(times) * 0.95))]
    return f"median {statistics.median(times):7.1f} ms  p95 {p95:7.1f} ms  mean {statistics.mean(times):7.1f} ms"


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--runs", type=int, default=50)
    args = parser.parse_args()
    with tempfile.TemporaryDirectory() as tmp:
        project = Path(tmp)
        (project / "project.godot").write_text("config_version=5\n")
        (project / "joinery.toml").write_text('[tools]\nenabled = ["blender", "godot", "supercollider"]\n')
        base_env = {k: v for k, v in os.environ.items() if not k.startswith("JOINERY_") and k != "CLAUDE_PROJECT_DIR"}
        commands = {
            "python (uv run, as wired)": ["uv", "run", "--frozen", "--quiet", "--project", str(ROOT), "joinery", "hook", "--agent", "claude"],
            "python (venv entry point)": [str(VENV), "hook", "--agent", "claude"],
            "rust": [str(BINARY), "hook", "--agent", "claude"],
        }
        for name, payload in payloads(str(project)).items():
            text = json.dumps(payload)
            print(f"\n{name}")
            for label, argv in commands.items():
                for mode, env in [("CLAUDE_PROJECT_DIR set", {**base_env, "CLAUDE_PROJECT_DIR": str(project)}),
                                  ("cwd only (git lookup)", base_env)]:
                    runs = args.runs if label == "rust" else max(10, args.runs // 2)
                    print(f"  {label:28} {mode:22} {summary(measure(argv, text, env, runs))}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
