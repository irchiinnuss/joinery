"""Transactions parity: `joinery transactions list|show|reject` in Python vs Rust.

    uv run --frozen python rs/parity/tx_parity.py [--write]

Fixture projects are built with the Python library itself (every journal state,
review notes, reviewer, guesses, carried records, metrics, played stamps, team
files, approved and pending art bibles, more than 20 files), then each command
runs through the shipped Python CLI (`uv run joinery ...`) and the Rust binary.
stdout and exit codes must match byte for byte. `reject` runs on twin copies and
also compares the journals (decision times normalised) and the resulting trees.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

RS = Path(__file__).resolve().parents[1]
ROOT = RS.parent
sys.path.insert(0, str(ROOT))

from joinery.transactions import FileTransaction

BINARY = Path(os.environ.get("JOINERY_RS_BINARY", RS / "target" / "release" / "joinery"))
GOLDEN = RS / "parity" / "golden" / "tx.json"
AT_CREATION = "user (at project creation)"


def write(path: Path, text: str) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


def base_project(root: Path) -> Path:
    write(root / "project.godot", "config_version=5\n")
    write(root / "script.gd", "extends Node\n")
    write(root / "art/bible.md", "# Look\nFlat colours.\n")
    write(root / "scenes/main.tscn", '[gd_scene format=3]\n[ext_resource type="Texture2D" path="res://art/new.png" id="1"]\n')
    return root


def staged(project: Path, summary: str, files: dict[str, str], **fields: Any) -> FileTransaction:
    tx = FileTransaction(project)
    tx.begin(summary)
    for rel, text in files.items():
        write(tx.stage / rel, text)
    for key, value in fields.items():
        setattr(tx, key, value)
    return tx


def build(root: Path) -> dict[str, str]:
    project = base_project(root)
    ids: dict[str, str] = {}
    tx = staged(project, "Edit the script — accepted", {"script.gd": "extends Node2D\n", "levels/one.tscn": "[gd_scene]\n"},
                review_notes=[{"severity": "minor", "text": "Name the node.", "file": "script.gd"}],
                reviewer={"model": "m", "rounds": 1, "verdict": "pass"},
                guessed=["A 2D node was meant."], not_as_asked=["Kept the old name."], tools=["godot", "joinery"],
                request="Make it 2D", chat_id="chat-1")
    tx.review()
    tx.accept()
    ids["accepted"] = tx.id
    metrics = project / ".joinery/metrics" / f"{tx.id}.jsonl"
    spans = [
        {"attributes": {"joinery.span.kind": "change"}, "start_time_unix_nano": 1_000_000_000, "end_time_unix_nano": 3_500_500_000},
        {"attributes": {"joinery.span.kind": "agent_turn", "joinery.usage.reported": True,
                        "gen_ai.usage.input_tokens": 1200, "gen_ai.usage.output_tokens": 340},
         "start_time_unix_nano": 1_000_000_000, "end_time_unix_nano": 2_000_000_000},
        {"attributes": {"joinery.span.kind": "agent_turn"}, "start_time_unix_nano": 2, "end_time_unix_nano": 3},
    ]
    write(metrics, "\n".join(json.dumps(s) for s in spans) + "\nnot json\n")
    write(project / ".joinery/played.json", json.dumps({"version": 1, "unplayed": [{"id": tx.id, "commit": ""}], "last_played": 0.0}))
    many = {f"art/tiles/tile_{i:02d}.txt": f"tile {i}\n" for i in range(25)}
    tx = staged(project, "Add tiles", many, unchecked=True, auto_notes=["Kept automatically."])
    tx.review()
    write(tx.directory / "team.json", json.dumps({"author": "Ana", "files": ["art/tiles/tile_00.txt"]}))
    ids["review_many"] = tx.id
    tx = staged(project, "Discarded idea", {"idea.txt": "no\n"})
    tx.review()
    tx.reject()
    ids["rejected"] = tx.id
    tx = staged(project, "", {"wip.gd": "pass\n"})
    ids["staging"] = tx.id
    tx = staged(project, "Make a texture", {"art/new.png": "png bytes\n", "art/new.png.import": "[remap]\n"})
    tx.review()
    ids["review_texture"] = tx.id
    digest = hashlib.sha256((project / "art/bible.md").read_bytes()).hexdigest()
    write(project / ".joinery/art-approval.json", json.dumps({"bible_sha256": digest, "approved_by": AT_CREATION}))
    return ids


def build_pending(root: Path) -> None:
    project = base_project(root)
    write(project / ".joinery/team/documents.json", json.dumps({"art/bible.md": {"author": "Ben", "commit": "abc"}}))
    tx = staged(project, "One change", {"a.txt": "a\n"})
    tx.review()


def python_cli(args: list[str]) -> tuple[int, str]:
    done = subprocess.run(["uv", "run", "--frozen", "--quiet", "--project", str(ROOT), "joinery", *args],
                          capture_output=True, text=True, env=clean_env(), check=False)
    return done.returncode, done.stdout


def rust_cli(args: list[str]) -> tuple[int, str]:
    done = subprocess.run([str(BINARY), *args], capture_output=True, text=True, env=clean_env(), check=False)
    return done.returncode, done.stdout


def clean_env() -> dict[str, str]:
    return {k: v for k, v in os.environ.items() if not k.startswith("JOINERY_")} | {"JOINERY_PY": f"uv run --frozen --quiet --project {ROOT} joinery"}


DECIDED = re.compile(r'("(?:decided|at)": )[0-9.e+-]+')


def journal_shape(path: Path) -> str:
    return DECIDED.sub(r"\1<time>", path.read_text())


def tree(root: Path) -> list[str]:
    found = []
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root).as_posix()
        if rel.endswith("history.lock") or "/.write-" in rel:
            continue
        found.append(rel + ("/" if path.is_dir() else ""))
    return found


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--write", action="store_true")
    args = parser.parse_args()
    results: list[dict[str, Any]] = []
    passed = failed = 0

    def compare(name: str, py: tuple[int, str], rs: tuple[int, str], normalise: Any = None) -> None:
        nonlocal passed, failed
        a, b = (py, rs) if normalise is None else (normalise(py), normalise(rs))
        ok = a == b
        passed += ok
        failed += not ok
        results.append({"name": name, "ok": ok, "python": py, "rust": rs})
        if not ok:
            print(f"--- {name}\n python: {py}\n rust:   {rs}")

    with tempfile.TemporaryDirectory() as tmp:
        main_project = Path(tmp) / "game"
        ids = build(main_project)
        pending = Path(tmp) / "pending"
        build_pending(pending)
        empty = Path(tmp) / "empty"
        empty.mkdir()
        p = str(main_project)
        for name, argv in [
            ("list", ["transactions", "list", "--project", p]),
            ("list-pending-bible", ["transactions", "list", "--project", str(pending)]),
            ("list-not-a-project", ["transactions", "list", "--project", str(empty)]),
            *[(f"show/{k}", ["transactions", "show", "--project", p, "--id", v]) for k, v in ids.items()],
            *[(f"show-text/{k}", ["transactions", "show", "--project", p, "--id", v, "--text"]) for k, v in ids.items()],
            ("list-one", ["transactions", "list", "--project", p, "--id", ids["accepted"]]),
            ("show-no-id", ["transactions", "show", "--project", p]),
            ("show-bad-id", ["transactions", "show", "--project", p, "--id", "nope"]),
            ("show-missing", ["transactions", "show", "--project", p, "--id", "0" * 32]),
            ("show-not-a-project", ["transactions", "show", "--project", str(empty), "--id", "0" * 32]),
            ("reject-no-id", ["transactions", "reject", "--project", p]),
            ("reject-accepted", ["transactions", "reject", "--project", p, "--id", ids["accepted"]]),
            ("reject-not-a-project", ["transactions", "reject", "--project", str(empty), "--id", "0" * 32]),
            ("bad-args", ["transactions", "list"]),
        ]:
            compare(name, python_cli(argv), rust_cli(argv))
        for key in ("review_texture", "review_many", "staging"):
            twin_py, twin_rs = Path(tmp) / f"py-{key}", Path(tmp) / f"rs-{key}"
            shutil.copytree(main_project, twin_py)
            shutil.copytree(main_project, twin_rs)
            argv = lambda root, key=key: ["transactions", "reject", "--project", str(root), "--id", ids[key]]
            py, rs = python_cli(argv(twin_py)), rust_cli(argv(twin_rs))
            compare(f"reject/{key}", py, rs, lambda r, a=twin_py, b=twin_rs: (r[0], r[1].replace(str(a), "P").replace(str(b), "P")))
            journal = Path(".joinery/transactions") / ids[key] / "journal.json"
            compare(f"reject-journal/{key}", (0, journal_shape(twin_py / journal)), (0, journal_shape(twin_rs / journal)))
            compare(f"reject-tree/{key}", (0, "\n".join(tree(twin_py))), (0, "\n".join(tree(twin_rs))))
            compare(f"list-after-reject/{key}", python_cli(["transactions", "list", "--project", str(twin_py)]),
                    rust_cli(["transactions", "list", "--project", str(twin_rs)]),
                    lambda r: (r[0], DECIDED.sub(r"\1<time>", r[1])))
    print(f"transactions parity: {passed} passed, {failed} failed")
    if args.write:
        GOLDEN.write_text(json.dumps({"generated": time.strftime("%Y-%m-%d"), "results": results}, indent=1) + "\n")
    return 0 if not failed else 1


if __name__ == "__main__":
    raise SystemExit(main())
