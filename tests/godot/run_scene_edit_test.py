"""Native integration: live editor scene previews, review, undo and empty scene."""

from __future__ import annotations

import argparse
import os
import re
import shutil
import subprocess
from pathlib import Path

from run_startup_test import (
    crash,
    isolated_editor,
    isolated_environment,
    scratch_folder,
)

from joinery.distribution import engine_binary

ROOT = Path(__file__).resolve().parents[2]
#: The editor test a mode runs and the line it prints once it passes.
SCRIPTS = {
    "import": ("accept_import_editor_test.gd", "editor accept import: ok"),
    "disk": ("disk_reload_editor_test.gd", "editor disk reload: ok"),
}
#: The GL renderer's report of a texture still alive as the editor quits (an editor
#: thumbnail rendered a moment before): engine teardown, never the checks' concern.
TEARDOWN_LEAK = re.compile(r"ERROR: Texture with GL ID of \d+: leaked \d+ bytes\.")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--live",
        action="store_true",
        help="One real Codex inference in an isolated scene",
    )
    parser.add_argument(
        "--mode",
        choices=["existing", "empty", "import", "disk"],
        action="append",
        help="Run only these modes (all by default)",
    )
    args = parser.parse_args()
    # The level open, no scene open, a fresh editor for the accepted-import order and a
    # Revert that replaces a model open scenes use, and one where files a change wrote come
    # back without Godot's "modified outside Godot" dialog.
    for mode in args.mode or ("existing", "empty", "import", "disk"):
        empty = mode == "empty"
        script, passed = SCRIPTS.get(
            mode, ("scene_edit_editor_test.gd", "editor scene edits: ok")
        )
        with scratch_folder("joinery-scene-edit-") as directory:
            temporary = Path(directory)
            project = temporary / "scene-project"
            project.mkdir()
            shutil.copytree(ROOT / "godot_addon/joinery", project / "addons/joinery")
            addon = project / "addons/edit_check"
            addon.mkdir()
            shutil.copyfile(ROOT / "tests/godot" / script, addon / "test.gd")
            (addon / "plugin.cfg").write_text(
                '[plugin]\nname="Edit Check"\ndescription="Test"\nauthor="Joinery"\nversion="1"\nscript="test.gd"\n'
            )
            # Only the open-level mode plays the game: Godot opens a project's main scene
            # when it starts with none, so the empty-editor mode must not name one.
            main_scene = (
                'run/main_scene="res://main.tscn"\n' if mode == "existing" else ""
            )
            (project / "project.godot").write_text(
                'config_version=5\n[application]\nconfig/name="Scene edit check"\n'
                + main_scene
                + '[rendering]\nrenderer/rendering_method="gl_compatibility"\n[editor_plugins]\nenabled=PackedStringArray("res://addons/joinery/plugin.cfg", "res://addons/edit_check/plugin.cfg")\n'
            )
            (project / "joinery.toml").write_text('[tools]\nenabled=["godot"]\n')
            from joinery.wiring import write_agent_wiring

            write_agent_wiring(project)
            (project / "main.tscn").write_text(
                '[gd_scene format=3]\n[node name="Scene" type="Node3D"]\n[node name="Existing" type="Node3D" parent="."]\nposition=Vector3(2,3,4)\n'
            )
            if mode == "existing":
                (project / "main.tscn").write_text(
                    '[gd_scene format=3]\n[ext_resource type="Script" path="res://preview_probe.gd" id="1"]\n'
                    '[node name="Scene" type="Node3D"]\nscript = ExtResource("1")\n'
                    '[node name="Existing" type="Node3D" parent="."]\nposition=Vector3(2,3,4)\n'
                )
                (project / "preview_probe.gd").write_text(
                    "extends Node3D\n\n"
                    "func _ready() -> void:\n"
                    '\tvar marker := OS.get_environment("JOINERY_PREVIEW_TEST_MARKER")\n'
                    "\tvar file := FileAccess.open(marker, FileAccess.WRITE)\n"
                    '\tfile.store_string("played" if has_node("ReviewBox") else "missing box")\n'
                    "\tfile.close()\n"
                    "\tget_tree().quit()\n"
                )
            if args.live:
                # One real inference needs the signed-in agent from the real profile.
                env = os.environ.copy()
                binary = engine_binary()
            else:
                # Otherwise a throwaway home and editor profile: settings such as Focus
                # mode or the dock layout never carry over between runs.
                capture = Path(
                    os.environ.get("JOINERY_CAPTURE_DIR", temporary / "captures")
                )
                env = isolated_environment(temporary, ROOT, capture)
                binary = isolated_editor(engine_binary(), temporary)
            env.update(
                JOINERY_BACKGROUND="1",
                JOINERY_HOME=str(ROOT),
                JOINERY_PREVIEW_TEST_MARKER=str(temporary / "review-play.txt"),
                JOINERY_AGENT="codex",
                JOINERY_EMPTY_SCENE="1" if empty else "0",
                JOINERY_SCENE_EDIT_LIVE="1" if args.live and empty else "0",
                JOINERY_SCENE_EDIT_LIVE_CRUD="1"
                if args.live and mode == "existing"
                else "0",
                JOINERY_STARTUP_PROMPT="create box 1 by 1 matre"
                if args.live and empty
                else "",
            )
            cmd = [
                str(binary),
                "--audio-driver",
                "Dummy",
                "--editor",
                "--path",
                str(project),
            ]
            if os.environ.get("JOINERY_RENDERING_DRIVER"):
                cmd += ["--rendering-driver", os.environ["JOINERY_RENDERING_DRIVER"]]
            if not empty:
                cmd.append("res://main.tscn")
            try:
                result = subprocess.run(
                    cmd,
                    check=False,
                    env=env,
                    capture_output=True,
                    text=True,
                    timeout=180 if args.live else 120,
                )
            except subprocess.TimeoutExpired as exc:
                print(
                    (exc.stdout or b"").decode(errors="replace")
                    if isinstance(exc.stdout, bytes)
                    else exc.stdout
                )
                print(
                    (exc.stderr or b"").decode(errors="replace")
                    if isinstance(exc.stderr, bytes)
                    else exc.stderr
                )
                return 1
            print(result.stdout)
            print(result.stderr)
            if reason := crash(result.returncode, result.stdout + result.stderr):
                print(f"Scene edits: {reason}.")
                return 1
            if (
                result.returncode
                or passed not in result.stdout
                or "SCRIPT ERROR" in result.stderr
                or any(
                    "ERROR:" in line and not TEARDOWN_LEAK.search(line)
                    for line in result.stderr.splitlines()
                )
            ):
                return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
