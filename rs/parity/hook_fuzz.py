"""Python's gate as the reference for the Rust gate's random-input test.

    uv run --frozen python rs/parity/hook_fuzz.py < cases.json

Reads ``{"project": dir, "cases": [{"payload": text, "agent": id|null, "env": {...}}]}``
on stdin and prints one ``{"code": int, "stdout": str}`` per case, in order, as a JSON
list: ``hook.main`` run in-process, as rs/parity/hook_corpus.py does. Driven by
crates/joinery-policy/tests/gate_fuzz.rs; the cases (and any denylisted names in them)
only ever pass through the pipe, never a file.
"""

from __future__ import annotations

import contextlib
import io
import json
import os
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from joinery import hook

STRIPPED = ("CLAUDE_PROJECT_DIR", "CODEX_PROJECT_DIR", "JOINERY_POLICY_ENDPOINT")


def run(
    payload: str, agent: str | None, env: dict[str, str], project: Path
) -> dict[str, object]:
    saved, old = dict(os.environ), os.getcwd()
    for name in list(os.environ):
        if name in STRIPPED or name.startswith("JOINERY_"):
            del os.environ[name]
    os.environ.update(env)
    os.chdir(project)
    out, err = io.StringIO(), io.StringIO()
    try:
        sys.stdin = io.StringIO(payload)
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = hook.main(agent)
    finally:
        sys.stdin = sys.__stdin__
        os.chdir(old)
        os.environ.clear()
        os.environ.update(saved)
    return {"code": code, "stdout": out.getvalue()}


def main() -> int:
    job = json.load(sys.stdin)
    project = Path(job["project"])
    results = [run(c["payload"], c["agent"], c["env"], project) for c in job["cases"]]
    json.dump(results, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
