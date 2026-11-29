"""Compare small, reversible changes to the 2D platformer controller."""

from __future__ import annotations

import argparse
import json
import math
import re
import shutil
import subprocess
import tempfile
from collections.abc import Mapping
from pathlib import Path
from typing import TYPE_CHECKING, Any

from joinery import import_cache, playtest, review_play
from joinery.catalog import ROOT
from joinery.transactions import clone_tree, seed_import_cache

if TYPE_CHECKING:
    from joinery.gateway import ProjectGateway

PLAYER = "game/player/player.gd"
SCRIPT = ROOT / "joinery" / "tuning_probe.gd"
PARAMETERS = {
    "coyote_time": ("Coyote time", 0.0, 0.35, 0.01, "s"),
    "jump_velocity": ("Jump speed", 100.0, 600.0, 5.0, "px/s"),
    "look_ahead": ("Camera look-ahead", 0.0, 100.0, 1.0, "px"),
}
USER_ARGS = ("--autostart", "--joinery-seed=4242", "--joinery-quiet-notices")


def _pattern(key: str) -> re.Pattern[str]:
    return re.compile(
        rf"^(@export var {key}: float = )([-+0-9.eE]+)(?=\s*(?:#|$))", re.MULTILINE
    )


def values(project: Path) -> dict[str, float]:
    try:
        text = (project / PLAYER).read_text(encoding="utf-8")
    except OSError:
        raise ValueError(
            "Open a 2D platformer project with the Joinery player controller."
        ) from None
    scene = project / "game/player/player.tscn"
    overrides = scene.read_text(encoding="utf-8") if scene.is_file() else ""
    found = {}
    for key in PARAMETERS:
        match = _pattern(key).search(text)
        if match is None:
            raise ValueError(f"The controller must expose a numeric default for {key}.")
        if re.search(rf"^{key}\s*=", overrides, re.MULTILINE):
            raise ValueError(
                f"The player scene overrides {key}. Tune it in the Inspector."
            )
        found[key] = float(match[2])
        if not math.isfinite(found[key]):
            raise ValueError(f"The controller has a nonfinite default for {key}.")
    return found


def checked(params: object) -> dict[str, float]:
    if not isinstance(params, Mapping):
        raise TypeError("Send tuning settings as names and numeric values.")
    result = {}
    for key, value in params.items():
        if key not in PARAMETERS or type(value) not in {int, float}:
            raise ValueError(f"That is not a numeric tuning setting: {key}.")
        label, minimum, maximum, _, unit = PARAMETERS[key]
        if not minimum <= value <= maximum:
            raise ValueError(f"{label} must be within {minimum:g}–{maximum:g} {unit}.")
        result[key] = float(value)
    return result


def apply(
    project: Path, before: Mapping[str, float], after: Mapping[str, float]
) -> None:
    if values(project) != before:
        raise ValueError(
            "The controller changed after the comparison. Reopen Tune gameplay."
        )
    if after:
        path = project / PLAYER
        path.write_text(_tuned_text(path, after), encoding="utf-8")


def _tuned_text(path: Path, after: Mapping[str, float]) -> str:
    text = path.read_text(encoding="utf-8")
    for key, value in after.items():
        text = _pattern(key).sub(r"\g<1>" + repr(value), text, count=1)
    return text


def inspect(project: Path) -> dict[str, Any]:
    before = values(project)
    return {
        "values": before,
        "parameters": [
            {
                "key": key,
                "label": label,
                "min": min(low, before[key]),
                "max": max(high, before[key]),
                "step": step,
                "unit": unit,
            }
            for key, (label, low, high, step, unit) in PARAMETERS.items()
        ],
    }


def _measure(binary: Path, project: Path, home: Path) -> dict[str, float]:
    env = playtest._env(home, {})
    result = subprocess.run(
        [
            str(binary),
            "--headless",
            "--path",
            str(project),
            "--fixed-fps",
            "60",
            "--script",
            str(SCRIPT),
            "--",
            *USER_ARGS,
            f"--settings-path={home / 'settings.cfg'}",
            f"--saves-dir={home / 'saves'}",
        ],
        env=env,
        text=True,
        capture_output=True,
        timeout=12,
        check=False,
    )
    for line in result.stdout.splitlines():
        if line.startswith("JOINERY_TUNING ") and result.returncode == 0:
            data: dict[str, float] = json.loads(line.removeprefix("JOINERY_TUNING "))
            return data
    raise ValueError(
        "The tuning probe could not finish in the starting level. "
        + result.stderr[-450:]
    )


def compare(
    project: Path, before: dict[str, float], after: dict[str, float]
) -> dict[str, Any]:
    if values(project) != before:
        raise ValueError(
            "The controller changed after the comparison. Reopen Tune gameplay."
        )
    binary = playtest.godot_binary()
    with tempfile.TemporaryDirectory(prefix="joinery-tune-") as temporary:
        work = Path(temporary)
        copy = work / "game"
        clone_tree(project, copy)
        seed_import_cache(project, copy)
        old_home = work / "original"
        old_home.mkdir()
        import_cache.ensure(binary, copy, playtest._env(old_home, {}))
        original = _measure(binary, copy, old_home)
        if not after:
            return {"before": original, "after": original}
        apply(copy, before, after)
        new_home = work / "candidate"
        new_home.mkdir()
        return {"before": original, "after": _measure(binary, copy, new_home)}


def register(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("action", choices=("inspect", "compare", "play"))
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--before", default="{}")
    parser.add_argument("--after", default="{}")
    parser.add_argument("--godot", type=Path)


def main(args: argparse.Namespace) -> int:
    try:
        if args.action == "inspect":
            print(json.dumps(inspect(args.project)))
        else:
            before = json.loads(args.before)
            after = checked(json.loads(args.after))
            if args.action == "compare":
                print(json.dumps(compare(args.project, before, after)))
            else:
                return review_play.run(
                    args.project,
                    args.godot or playtest.godot_binary(),
                    "main",
                    "",
                    "",
                    prepare=lambda root: apply(root, before, after),
                    user_args=USER_ARGS,
                )
        return 0
    except (
        OSError,
        TypeError,
        AttributeError,
        ValueError,
        subprocess.TimeoutExpired,
    ) as exc:
        print(json.dumps({"error": str(exc)}))
        return 1


def _stage_pair(
    project: Path, scratch: Path, after: dict[str, float]
) -> dict[str, float]:
    copy = scratch / "game"
    clone_tree(project, copy)
    seed_import_cache(project, copy)
    before = values(copy)
    shutil.copyfile(SCRIPT, copy / "joinery_tuning_probe.gd")
    (scratch / "tuned-player.gd").write_text(
        _tuned_text(copy / PLAYER, after), encoding="utf-8"
    )
    return before


async def tool(gateway: ProjectGateway, params: dict[str, Any]) -> dict[str, Any]:
    """Try parameter overrides in offline copies of the current or staged project."""
    import asyncio

    from joinery import replays, submission

    after = checked(params.get("after", {}))
    if not after:
        raise ValueError("Name at least one tuning parameter.")
    with tempfile.TemporaryDirectory(prefix="joinery-tuning-worker-") as temporary:
        scratch = Path(temporary)
        async with gateway.read_lock:
            tx = gateway.transaction
            staged = tx is not None and tx.state == "staging"
            project = tx.stage if staged and tx is not None else gateway.project
            before = await asyncio.to_thread(_stage_pair, project, scratch, after)
        copy = scratch / "game"
        image = await asyncio.to_thread(submission.check_image, copy)
        path = "/work/game"
        commands = []
        if await asyncio.to_thread(import_cache.stale, copy, 1):
            commands.append(
                f"godot --headless --path {path} --import -- --joinery-import-only >/dev/null"
            )
        for name in ("original", "tuned"):
            if name == "tuned":
                commands.append(f"cp /work/tuned-player.gd {path}/{PLAYER}")
            commands.append(f"mkdir -p /tmp/joinery-tune-{name}")
            commands.append(
                " ".join(
                    replays._quote(arg)
                    for arg in [
                        "godot",
                        "--headless",
                        "--path",
                        path,
                        "--fixed-fps",
                        "60",
                        "--script",
                        "res://joinery_tuning_probe.gd",
                        "--",
                        *USER_ARGS,
                        f"--settings-path=/tmp/joinery-tune-{name}/settings.cfg",
                        f"--saves-dir=/tmp/joinery-tune-{name}/saves",
                    ]
                )
            )
        with gateway.ticking("Measuring two versions of the same platformer jump"):
            result = await submission.worker_run(
                ["sh", "-ec", "; ".join(commands)],
                scratch,
                60,
                image=image,
                warm=False,
            )
        submission.worker_ready(result)
        if not result.ok:
            raise ValueError(
                "The tuning probe did not finish: " + result.output.strip()[-500:]
            )
        measured = [
            json.loads(line.removeprefix("JOINERY_TUNING "))
            for line in result.output.splitlines()
            if line.startswith("JOINERY_TUNING ")
        ]
        if len(measured) != 2:
            raise ValueError("The worker did not report both measurements.")
        return {
            "source": "staged" if staged else "current",
            "settings": {"before": before, "after": before | after},
            "before": measured[0],
            "after": measured[1],
        }
