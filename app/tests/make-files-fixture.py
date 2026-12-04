"""Snapshot yard-day's file tree and a few real files for the Files view prototypes.

Run from app/: python3 tests/make-files-fixture.py [/path/to/yard-day]
Reads the project only (git ls-files and plain reads); writes
tests/fixtures/yard-tree.json and tests/fixtures/yard-files/<path>.
"""
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

SRC = Path(sys.argv[1] if len(sys.argv) > 1 else os.path.expanduser("~/yard-day"))
OUT = Path(__file__).parent / "fixtures"
# Hidden by default in the view; a sample of each is kept for the toggle.
HIDDEN = (".godot", ".joinery")
HIDDEN_SAMPLE = 240
FILES = [
    "game/fire/fire_field.gd",
    "game/fire/fire_steam.gd",
    "game/fire/fire_effects.gd",
    "game/fire/flammable.gd",
    "game/ui/hud.gd",
    "game/critters/raccoon.gd",
    "game/critters/raccoon.tscn",
    "game/grass/grass.gdshader",
    "recipes/f1be3c63c0774461bf85543b1481b3df.toml",
    "joinery.toml",
    "project.godot",
    "NOTES.md",
]


def git_files() -> list[str]:
    out = subprocess.run(
        ["git", "-C", str(SRC), "ls-files", "-z", "--cached", "--others", "--exclude-standard"],
        check=True, capture_output=True,
    ).stdout.decode()
    return sorted({p for p in out.split("\0") if p})


def hidden_files() -> list[str]:
    found: list[str] = []
    for top in HIDDEN:
        picked: list[str] = []
        for root, dirs, names in os.walk(SRC / top):
            dirs.sort()
            for n in sorted(names):
                picked.append(str(Path(root, n).relative_to(SRC)))
                if len(picked) >= HIDDEN_SAMPLE:
                    break
            if len(picked) >= HIDDEN_SAMPLE:
                break
        found += picked
    return found


def main() -> None:
    listed = git_files()
    extra = [p for p in hidden_files() if p not in set(listed)]
    rows = []
    for p in listed + extra:
        f = SRC / p
        if f.is_file():
            rows.append([p, f.stat().st_size])
    rows.sort(key=lambda r: r[0])
    (OUT / "yard-tree.json").write_text(json.dumps({"files": rows}, separators=(",", ":")) + "\n")
    dest = OUT / "yard-files"
    shutil.rmtree(dest, ignore_errors=True)
    for p in FILES:
        (dest / p).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(SRC / p, dest / p)
    (dest / "index.json").write_text(json.dumps(FILES, indent=1) + "\n")
    print(f"{len(rows)} entries ({len(extra)} hidden), {len(FILES)} files")


main()
