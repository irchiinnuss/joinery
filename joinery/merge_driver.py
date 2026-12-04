"""git merge drivers for Godot scenes and ``joinery.lock`` (ADR 0100 §6, §9).

``team connect`` registers them in the project's own ``.git/config`` only, and
adds ``*.tscn``/``*.tres merge=godot-scene`` and ``joinery.lock merge=joinery-lock``
to ``.gitattributes``. Anyone without that config (plain git, another machine)
gets git's own text merge, so the project still works in stock git.

* ``scene``: the per-node three-way merge (``scene_merge``). Exit 1 while picks
  remain: the user's values are in the file and git reports a conflict.
* ``lock``: the union by entry path (``rebase.merge_lock``): each side's own
  entries kept, the user's entry kept where both changed one (it follows the
  binary the user keeps in Review).

Run as ``python -m joinery.merge_driver scene %O %A %B %P`` (what the config
holds, so it works without ``joinery`` on PATH) or ``joinery merge-driver …``.
"""

from __future__ import annotations

import argparse
import shlex
import sys
import tomllib
from pathlib import Path

from joinery import scene_merge

SCENE_DRIVER = "godot-scene"
LOCK_DRIVER = "joinery-lock"
ATTRIBUTES = (
    f"*.tscn merge={SCENE_DRIVER}",
    f"*.tres merge={SCENE_DRIVER}",
    f"joinery.lock merge={LOCK_DRIVER}",
)
MARKER = "# Joinery merge drivers (ADR 0100)"


def command(kind: str) -> str:
    """The driver line for ``.git/config``: this Python, this package."""
    return f"{shlex.quote(sys.executable)} -m joinery.merge_driver {kind} %O %A %B %P"


def lock_driver(base: Path, mine: Path, theirs: Path) -> int:
    from joinery.rebase import merge_lock

    def assets(path: Path) -> dict[str, object]:
        if not path.is_file():
            return {}
        data = tomllib.loads(path.read_text(encoding="utf-8"))
        return {
            str(e.get("path", "")): e
            for e in data.get("asset", [])
            if isinstance(e, dict)
        }

    try:
        before, ours = assets(base), assets(mine)
        touched = {
            p for p in before.keys() | ours.keys() if before.get(p) != ours.get(p)
        }
        merged = merge_lock(
            theirs.read_text(encoding="utf-8"),
            mine.read_text(encoding="utf-8"),
            touched,
        )
    except (OSError, ValueError) as exc:
        print(f"joinery lock merge: {exc}", file=sys.stderr)
        return 2
    mine.write_text(merged, encoding="utf-8")
    return 0


def run(kind: str, base: str, mine: str, theirs: str, label: str = "") -> int:
    if kind == "scene":
        return scene_merge.merge_driver(Path(base), Path(mine), Path(theirs), label)
    if kind == "lock":
        return lock_driver(Path(base), Path(mine), Path(theirs))
    print(f"Unknown merge driver {kind}.", file=sys.stderr)
    return 2


def register(subparsers: argparse._SubParsersAction[argparse.ArgumentParser]) -> None:
    parser = subparsers.add_parser(
        "merge-driver",
        help="git merge driver for Godot scenes and joinery.lock (git runs it)",
    )
    _arguments(parser)


def _arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("kind", choices=["scene", "lock"])
    parser.add_argument("base")
    parser.add_argument("mine")
    parser.add_argument("theirs")
    parser.add_argument("label", nargs="?", default="")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="joinery merge-driver")
    _arguments(parser)
    args = parser.parse_args(argv)
    return run(args.kind, args.base, args.mine, args.theirs, args.label)


if __name__ == "__main__":
    sys.exit(main())
