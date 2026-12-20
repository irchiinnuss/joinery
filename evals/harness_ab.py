"""Compare harness cost between this checkout and an earlier commit, without an agent.

    uv run python evals/harness_ab.py --before 13dca80f \
        --project /Users/ninjacornix/yard-day --out evals/results/harness-ab.md

The measurements are the mechanisms that make checks and tokens expensive: scene-test
cache-key size, how many keys one test edit invalidates, the time to key the selected
tests, the model labels recorded in the project's traces, and what every request
carries (the fixed instructions, the tools offered, what a turn adds, and whether two
turns share every byte before the turn, which is all a prompt cache reads). Nothing is written to the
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


def prompt_measures():
    """What every request carries before the user's words, measured on a scene of 300
    nodes: the fixed instructions, the tools offered to the lead, what a turn adds, and
    whether two turns of one chat share every byte before the turn (the provider's
    prompt cache reads only an unchanged start)."""
    import asyncio
    from bridge.protocol import Prompt
    from bridge.provider_process import INSTRUCTIONS, stable_text, turn_part
    from servers.joinery_registry.proxy import make_server

    nodes = [
        {"id": f"res://level.tscn::Props/Crate{i}", "name": f"Crate{i}", "type": "Node3D"}
        for i in range(300)
    ]

    def turn(number, unsaved):
        ids = {row["id"]: str(4_000_000 + number * 1000 + i) for i, row in enumerate(nodes)}
        # No project folder: the project's map would be built and kept in it, and
        # this benchmark writes nothing there.
        return Prompt(
            text="Make the door red",
            project_dir="",
            target_context=({"id": "res://level.tscn::Props/Crate1"},),
            editor_context={
                "scene_path": "res://level.tscn",
                "nodes": json.dumps(nodes),
                "node_manifest_count": str(len(nodes)),
                "scene_revision": str(number),
                "scene_instance": str(9_000_000 + number),
                "selection_instances": json.dumps(ids),
                "unsaved_scenes": json.dumps(unsaved),
            },
        )

    first, second = turn(1, []), turn(2, ["res://level.tscn"])
    tools = asyncio.run(make_server(Path("g.sock"), None).list_tools())
    schema = json.dumps(
        [t.model_dump(mode="json") for t in tools], sort_keys=True, default=str
    )
    return {
        "instruction_chars": len(INSTRUCTIONS),
        "tools_offered": len(tools),
        "tool_schema_chars": len(schema),
        "turn_chars_300_nodes": len(turn_part(second)),
        "prefix_stable": stable_text(first) == stable_text(second),
    }


try:
    prompts = prompt_measures()
except Exception as exc:  # An older checkout may lack a part: say so, compare the rest.
    prompts = {"prompt_measures_error": f"{type(exc).__name__}: {exc}"}
print("RESULT " + json.dumps({
    **prompts,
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
    rows += [
        ("Fixed instructions, characters", "instruction_chars"),
        ("Tools offered to the lead", "tools_offered"),
        ("Their names, descriptions and schemas, characters", "tool_schema_chars"),
        ("What a turn adds on a 300-node scene, characters", "turn_chars_300_nodes"),
        ("Two turns share every byte before the turn", "prefix_stable"),
    ]
    for label, key in rows:
        lines.append(
            f"| {label} | {before.get(key, 'n/a')} | {after.get(key, 'n/a')} |"
        )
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
