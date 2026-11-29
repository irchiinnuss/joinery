"""Run an undecided review in a disposable Godot project."""

from __future__ import annotations

import argparse
import os
import re
import subprocess
import sys
import tempfile
import threading
import time
from collections.abc import Callable, Sequence
from pathlib import Path

from joinery import import_cache, playtest
from joinery.transactions import FileTransaction, clone_tree, seed_import_cache

SNAPSHOTS = Path(".joinery/review-play")


def run(
    project: Path,
    godot: Path,
    scene: str,
    change: str,
    snapshot: str,
    *,
    prepare: Callable[[Path], None] | None = None,
    user_args: Sequence[str] = (playtest.QUIET_NOTICES,),
) -> int:
    project = project.resolve()
    source = project
    if change:
        tx = FileTransaction(project, change)
        if not tx.stage.is_dir():
            raise ValueError("This change's staged files are no longer available.")
        source = tx.stage
    relative = None
    if scene != "main":
        if not scene.startswith("res://") or not scene.endswith((".tscn", ".scn")):
            raise ValueError("Choose a scene to play.")
        relative = Path(scene.removeprefix("res://"))
        if relative.is_absolute() or ".." in relative.parts or "\\" in scene:
            raise ValueError("The scene must be inside the project.")
    if relative is None and snapshot:
        raise ValueError("A live scene snapshot needs a scene path.")
    if snapshot and not re.fullmatch(r"[a-f0-9]{32}", snapshot):
        raise ValueError("Invalid review snapshot.")
    packed = project / SNAPSHOTS / (snapshot + ".tscn")
    stop = threading.Event()
    began = time.monotonic()

    def trace(line: str) -> None:
        # Each step on stdout (the editor keeps it, and shows it only when a test asks), so a
        # preview that never opens says how far it got.
        try:
            print(f"review-play {time.monotonic() - began:5.1f}s: {line}", flush=True)
        except (OSError, ValueError):
            pass  # The editor stopped listening.

    def watch_editor() -> None:
        try:
            os.read(sys.stdin.fileno(), 1)
        except OSError as exc:
            trace(f"could not read from the editor: {exc}")
        trace("the editor closed the preview")
        stop.set()

    threading.Thread(target=watch_editor, daemon=True).start()
    with tempfile.TemporaryDirectory(prefix="joinery-review-") as directory:
        work = Path(directory)
        copy = work / "game"
        scene_bytes = packed.read_bytes() if snapshot else None
        if snapshot:
            packed.unlink(missing_ok=True)
        clone_tree(source, copy)
        seed_import_cache(source, copy)
        if scene_bytes is not None and relative is not None:
            destination = copy / relative
            destination.parent.mkdir(parents=True, exist_ok=True)
            destination.write_bytes(scene_bytes)
        if relative is not None and not (copy / relative).is_file():
            raise ValueError(f"Could not find {scene} in the review.")
        if prepare is not None:
            prepare(copy)
        env = playtest._env(work, {})
        trace(f"copied the review to {copy}")
        # Godot imports with the editor executable. Do not start its editor add-ons.
        if not stop.is_set():
            import_cache.ensure(godot, copy, env, trace)
        if stop.is_set():
            return 0
        argv = [str(godot), "--path", str(copy)]
        if relative is not None:
            argv.append(scene)
        argv.extend(
            [
                "--",
                *user_args,
                f"--settings-path={work / 'settings.cfg'}",
                f"--saves-dir={work / 'saves'}",
            ]
        )
        # Never the editor's pipe as the game's stdin: watch_editor is blocked reading it,
        # and on Windows a child's start-up query of an inherited handle with a pending
        # synchronous read waits for that read, so the game would hang until the editor quit.
        trace("starting " + subprocess.list2cmdline(argv))
        with subprocess.Popen(argv, env=env, stdin=subprocess.DEVNULL) as game:
            while game.poll() is None:
                if stop.wait(0.15):
                    game.terminate()
                    try:
                        game.wait(timeout=3)
                    except subprocess.TimeoutExpired:
                        game.kill()
                    return 0
            trace(f"the game exited with {game.returncode}")
            return game.returncode


def main(args: argparse.Namespace) -> int:
    try:
        return run(args.project, args.godot, args.scene, args.change, args.snapshot)
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
