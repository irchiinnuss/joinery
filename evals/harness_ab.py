"""Compare harness cost between this checkout and an earlier commit, without an agent.

    uv run python evals/harness_ab.py --before 13dca80f \
        --project /Users/ninjacornix/yard-day --out evals/results/harness-ab.md

The measurements are the mechanisms that make checks and tokens expensive: scene-test
cache-key size, how many keys one test edit invalidates, the time to key the selected
tests, and the model labels recorded in the project's traces. Nothing is written to the
game project and no agent is run, so the benchmark spends no tokens.
"""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from typing import cast

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

PROBE = '''
import json, sys, time
from collections import Counter
from pathlib import Path
from joinery import metrics, scene_tests, submission

project = Path(sys.argv[2])
version = sys.argv[1]
scripts = submission.scene_tree_tests(project)
tree = scene_tests.Tree(project)
started = time.perf_counter()
base = [tree.key(s, []) for s in scripts]
key_seconds = time.perf_counter() - started
deps = [tree.dependencies(s) for s in scripts]
common = len(set.intersection(*[{f for f in d if f.startswith("tests/")} for d in deps])) if deps else 0
original = scene_tests.file_hash
edited_name = next((s.split("/")[-1] for s in scripts if s.startswith("tests/")), "none")
def edited(path):
    if path.name == edited_name:
        return b"EDITED"
    return original(path)
scene_tests.file_hash = edited
invalidated = sum(tree.key(s, []) != old for s, old in zip(scripts, base))
scene_tests.file_hash = original
labels = Counter(m["model"] for c in metrics.changes(project) for m in c["models"])
print("RESULT " + json.dumps({
    "version": version,
    "tests": len(scripts),
    "avg_dependencies": round(sum(len(d) for d in deps) / len(deps), 1) if deps else 0,
    "test_files_common_to_all": common,
    "keys_invalidated_by_one_edit": invalidated,
    "seconds_to_key_tests": round(key_seconds, 4),
    "model_labels": dict(labels),
}))
'''


def probe(
    code: Path, version: str, project: Path, script: Path
) -> dict[str, object]:
    env = os.environ.copy()
    env["PYTHONPATH"] = str(code)
    got = subprocess.run(
        [sys.executable, str(script), version, str(project)],
        capture_output=True,
        text=True,
        check=True,
        env=env,
    )
    for line in got.stdout.splitlines():
        if line.startswith("RESULT "):
            data: dict[str, object] = json.loads(line.removeprefix("RESULT "))
            return data
    raise RuntimeError(f"The probe did not report in {code}: {got.stdout}\n{got.stderr}")


def render(before: dict[str, object], after: dict[str, object]) -> str:
    rows = [
        ("SceneTree tests selected", "tests"),
        ("Dependencies per test", "avg_dependencies"),
        ("`tests/` files shared by every test", "test_files_common_to_all"),
        ("Keys invalidated by one test edit", "keys_invalidated_by_one_edit"),
        ("Seconds to key the selected tests", "seconds_to_key_tests"),
    ]
    lines = [
        "# Harness A/B, no agent tokens",
        "",
        (
            f"Before: `{before['version']}`. After: `{after['version']}`. "
            f"Project: `{before.get('project', '')}`."
        ),
        "",
        "| Measure | Before | After |",
        "| --- | ---: | ---: |",
    ]
    for label, key in rows:
        lines.append(f"| {label} | {before[key]} | {after[key]} |")
    for name, data in (("before", before), ("after", after)):
        labels = cast(dict[str, int], data["model_labels"])
        lines.append(
            f"Model labels ({name}): "
            + ", ".join(f"`{k}` ×{v}" for k, v in sorted(labels.items()))
            + "."
        )
    lines.append("")
    lines.append("Measured against the same read-only project tree; no agent ran.")
    return "\n".join(lines)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--before", required=True, help="commit to compare with")
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--out", type=Path)
    parser.add_argument("--json", action="store_true", help="print the two measurements as JSON")
    args = parser.parse_args()
    project = args.project.resolve()
    if not project.is_dir():
        print(f"No project at {project}", file=sys.stderr)
        return 1
    with tempfile.TemporaryDirectory(prefix="joinery-ab-") as temporary:
        work = Path(temporary)
        before = work / "before"
        subprocess.run(
            ["git", "worktree", "add", "--detach", str(before), args.before],
            cwd=ROOT,
            check=True,
            capture_output=True,
        )
        try:
            script = work / "probe.py"
            script.write_text(PROBE, encoding="utf-8")
            old = probe(before, args.before, project, script)
            new = probe(ROOT, "working tree", project, script)
        finally:
            subprocess.run(
                ["git", "worktree", "remove", str(before), "--force"],
                cwd=ROOT,
                check=False,
                capture_output=True,
            )
    old["project"] = str(project)
    if args.json:
        print(json.dumps({"before": old, "after": new}, sort_keys=True))
        return 0
    report = render(old, new)
    if args.out:
        args.out.parent.mkdir(parents=True, exist_ok=True)
        args.out.write_text(report + "\n", encoding="utf-8")
        print(f"Wrote {args.out}")
    else:
        print(report)
    return 0


if __name__ == "__main__":
    sys.exit(main())
