"""A small record/pick-up/open scenario shared by focused replay evaluations."""

from __future__ import annotations

import re
import subprocess
import tempfile
from pathlib import Path

from joinery import import_cache, playtest, replays


def install(project: Path) -> tuple[Path, Path]:
    config = project / "project.godot"
    original = config.read_text()
    config.write_text(
        re.sub(
            r"^run/main_scene=.*$",
            'run/main_scene="res://game/door.tscn"',
            original,
            flags=re.MULTILINE,
        )
    )
    (project / "game/door.tscn").write_text(
        '[gd_scene format=3]\n[ext_resource type="Script" path="res://game/door.gd" id="1"]\n'
        '[node name="Door" type="Node" groups=["saveable"]]\nscript = ExtResource("1")\n'
    )
    script = project / "game/door.gd"
    script.write_text((Path(__file__).parent / "fixtures/vault.gd").read_text())
    binary = playtest.godot_binary()
    with tempfile.TemporaryDirectory(prefix="joinery-vault-fixture-") as temporary:
        work = Path(temporary)
        recording = work / "vault.replay"
        env = playtest._env(work, {})
        import_cache.run_import(binary, project, env)
        subprocess.run(
            [
                str(binary),
                "--headless",
                "--path",
                str(project),
                "--fixed-fps",
                "60",
                "--quit-after",
                "240",
                "--",
                f"--joinery-record={recording}",
            ],
            env=env,
            capture_output=True,
            check=True,
            timeout=20,
        )
        return script, replays.add(project, recording)
