"""Recorded play sessions as regression tests (ADR 0059).

The game core records a session (``res://core/replays/replays.gd``): every input on its
physics frame, the random seed, the start scene, the build and a state checkpoint every
second. A replay file is JSON lines: a header, ``{"f", "e": [events]}`` and
``{"f", "check": {hash, state}}`` lines, and an ``{"end"}`` line.

    joinery replay add <file> --project P [--name N]   # keep it in tests/replays/ (reviewed)
    joinery replay run --project P [NAME…|--all]        # replay headless, report divergence
    joinery replay rerecord --project P [NAME…]         # new checkpoints, same input (reviewed)
    joinery replay list --project P

A replay runs headless at the recorded physics rate (``--fixed-fps``), with the recorded
seed, settings and window size, an empty save folder and a HOME of its own, and compares
what the player experiences at each checkpoint (the scene, the player's place and health,
the level time and what the game saves) with tolerance, looser on another build than the
one that recorded it. A staged change is also judged against what the same replay did on
the worker's build before the change. ``add`` and ``rerecord`` change ``tests/`` through
a transaction the user reviews, like any other change; Journeyman re-records with its
``rerecord_replay`` tool, into the change it is making.

Every staged change that touches the game runs the project's replays when
``[checks] replays`` is on (the default once ``tests/replays/`` has any): a replay that
now diverges or errors sends the change back with the frame and what differed.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
from collections import deque
from collections.abc import Awaitable, Callable, Iterable
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

from joinery import console_errors as expected_noise
from joinery.runner import Result

FORMAT = "joinery-replay"
FOLDER = Path("tests") / "replays"
SUFFIX = ".replay"
BOOT_SCRIPT = "res://core/replays/replay_boot.gd"
RESULT_PREFIX = "JOINERY_REPLAY "
#: Real seconds a replay may take per recorded game second, plus start-up.
SECONDS_PER_GAME_SECOND = 2.0
STARTUP_SECONDS = 60.0
#: Where staged-change checks keep what each replay did before the change.
BASELINES = Path(".joinery") / "replays"
#: Godot console lines that mean the game broke.
_ERROR = re.compile(
    r"^(SCRIPT ERROR|USER SCRIPT ERROR|ERROR:|USER ERROR)", re.MULTILINE
)
_NAME = re.compile(r"[^A-Za-z0-9._-]+")


@dataclass
class Replay:
    """A replay file, read: its header, how long it is and what it holds."""

    path: Path
    header: dict[str, Any]
    frames: int
    events: int
    checks: int
    end: dict[str, Any]

    @property
    def name(self) -> str:
        return self.path.stem

    @property
    def ticks(self) -> int:
        return int(self.header.get("physics_ticks") or 60)

    @property
    def seconds(self) -> float:
        return self.frames / max(self.ticks, 1)

    @property
    def build(self) -> str:
        return str(self.header.get("build", ""))

    @property
    def steady(self) -> bool:
        """Recorded at a fixed frame rate, so it replays frame for frame."""
        return bool(self.end.get("steady", True))

    def summary(self) -> dict[str, Any]:
        start = self.header.get("start") or {}
        return {
            "name": self.name,
            "path": str(self.path),
            "seconds": round(self.seconds, 2),
            "frames": self.frames,
            "events": self.events,
            "checks": self.checks,
            "seed": self.header.get("seed"),
            "scene": start.get("scene", ""),
            "build": self.build,
            "joinery": self.header.get("joinery", ""),
            "created": self.header.get("created", ""),
            "steady": self.steady,
            "partial": bool(self.header.get("partial", False)),
        }


@dataclass
class Outcome:
    """What one replay did: ``passed``, ``diverged``, ``errors`` or ``failed`` (didn't run)."""

    name: str
    status: str
    detail: str = ""
    frame: int | None = None
    seconds: float | None = None
    differs: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    final_hash: str = ""
    checks: int = 0
    build: str = ""
    recorded_build: str = ""
    note: str = ""
    trace: dict[str, Any] = field(default_factory=dict)
    probe: list[dict[str, Any]] = field(default_factory=list)
    through: int | None = None

    @property
    def ok(self) -> bool:
        return self.status in {"passed", "passed_through"}

    def line(self) -> str:
        """One sentence for a person or an agent."""
        if self.status == "passed_through":
            return f"{self.name}: passed through frame {self.through} ({self.checks} checkpoints)."
        if self.ok:
            return f"{self.name}: passed ({self.checks} checkpoints)."
        where = (
            f" at frame {self.frame} ({self.seconds:g} s)"
            if self.frame is not None and self.seconds is not None
            else (f" at frame {self.frame}" if self.frame is not None else "")
        )
        text = f"{self.name}: {self.status}{where}: {self.detail}"
        if self.differs:
            text += " Differs: " + "; ".join(self.differs[:6]) + "."
        if self.errors:
            text += " Errors: " + "; ".join(self.errors[:3]) + "."
        return text

    def as_dict(self) -> dict[str, Any]:
        data = asdict(self)
        for key in ("trace", "probe", "through"):
            if not data[key] and data[key] != 0:
                data.pop(key)
        data["ok"] = self.ok
        return data


def read(path: Path) -> Replay:
    """Read a replay file; raises ValueError in words when it isn't one."""
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise ValueError(f"{path} can't be read: {exc}") from None
    header: dict[str, Any] | None = None
    frames = events = checks = 0
    end: dict[str, Any] = {}
    for raw in text.splitlines():
        if not raw.strip():
            continue
        try:
            line = json.loads(raw)
        except ValueError:
            raise ValueError(f"{path.name} has a line that isn't JSON.") from None
        if not isinstance(line, dict):
            continue
        if header is None:
            header = line
            continue
        if isinstance(line.get("end"), dict):
            end = line["end"]
            frames = max(frames, int(end.get("frame", 0)))
            continue
        frames = max(frames, int(line.get("f", 0)))
        if "check" in line:
            checks += 1
        elif isinstance(line.get("e"), list):
            events += len(line["e"])
    if header is None or header.get("format") != FORMAT:
        raise ValueError(f"{path.name} is not a Joinery replay.")
    return Replay(path, header, frames, events, checks, end)


def folder(project: Path) -> Path:
    return project / FOLDER


def project_replays(project: Path) -> list[Path]:
    where = folder(project)
    return sorted(where.glob("*" + SUFFIX)) if where.is_dir() else []


def config(project: Path) -> dict[str, Any]:
    """``[checks] replays``: on by default once the project keeps any replay."""
    try:
        raw = tomllib.loads((project / "joinery.toml").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        raw = {}
    checks = raw.get("checks", {})
    checks = checks if isinstance(checks, dict) else {}
    setting = checks.get("replays")
    have = bool(project_replays(project))
    return {"replays": have if not isinstance(setting, bool) else setting and have}


def add(project: Path, source: Path, name: str = "") -> Path:
    """Copy a replay into ``tests/replays/`` (a bug report's folder works too)."""
    if source.is_dir():
        source = source / "replay.replay"
    replay = read(source)
    if replay.header.get("partial"):
        raise ValueError(
            f"{source.name} starts in the middle of a session, so it can't replay exactly. "
            "Record a shorter session."
        )
    base = _NAME.sub("-", name or source.stem).strip("-.") or "replay"
    target = folder(project) / (base.removesuffix(SUFFIX) + SUFFIX)
    target.parent.mkdir(parents=True, exist_ok=True)
    if target.exists() and target.resolve() != source.resolve():
        raise ValueError(
            f"tests/replays/{target.name} already exists; pick another --name."
        )
    if target.resolve() != source.resolve():
        shutil.copyfile(source, target)
    return target


def godot_binary() -> Path:
    """The Godot that replays: ``JOINERY_REPLAY_GODOT``, else the one playtests use."""
    value = os.environ.get("JOINERY_REPLAY_GODOT")
    if value and Path(value).is_file():
        return Path(value)
    from joinery import playtest

    return playtest.godot_binary()


def command(
    replay: Replay, project_arg: str, replay_arg: str, *, godot: str, work: str
) -> list[str]:
    """The Godot command that replays ``replay`` (``work`` holds its settings and saves)."""
    header = replay.header
    start = header.get("start") or {}
    args = [
        godot,
        "--headless",
        "--path",
        project_arg,
        "--fixed-fps",
        str(replay.ticks),
    ]
    if header.get("boot") == "script":
        args += ["--script", BOOT_SCRIPT]
    else:
        scene = str(start.get("scene", ""))
        if scene and scene != start.get("main_scene") and scene.startswith("res://"):
            args.append(scene)
    args += [
        "--",
        f"--joinery-replay={replay_arg}",
        f"--settings-path={work}/settings.cfg",
        f"--saves-dir={work}/saves",
        *[str(a) for a in start.get("args", []) if isinstance(a, str)],
    ]
    return args


def outcome(name: str, console: str, code: int | None, replay: Replay) -> Outcome:
    """Judge one run from its console: the replay's result line and Godot's errors."""
    data: dict[str, Any] | None = None
    for line in console.splitlines():
        if line.startswith(RESULT_PREFIX):
            try:
                parsed = json.loads(line[len(RESULT_PREFIX) :])
            except ValueError:
                continue
            if isinstance(parsed, dict):
                data = parsed
    console_errors = expected_noise.error_lines(console, _ERROR)
    if data is None:
        tail = "\n".join(console.strip().splitlines()[-8:])
        return Outcome(
            name,
            "failed",
            "The game stopped before the replay finished"
            + (f" (exit code {code})" if code else "")
            + (f": {tail}" if tail else "."),
            errors=console_errors[:10],
            build=replay.build,
            recorded_build=replay.build,
        )
    ticks = replay.ticks
    divergence = data.get("divergence") or {}
    game_errors = [
        e
        for e in data.get("errors", [])
        if isinstance(e, dict)
        and not expected_noise.expected(str(e.get("message", "")), console)
    ]
    errors = [
        f"{e.get('message', '')} ({e.get('where', '')}, frame {e.get('frame', '?')})"
        for e in game_errors
    ] or console_errors[:10]
    result = Outcome(
        name,
        "passed",
        checks=int(data.get("checks", 0)),
        final_hash=str(data.get("final_hash", "")),
        build=str(data.get("build", "")),
        recorded_build=str(data.get("recorded_build", "")),
    )
    if not replay.steady:
        result.note = (
            "Recorded without a fixed frame rate: frame-rate-dependent logic may not "
            "replay exactly."
        )
    if divergence:
        frame = int(divergence.get("frame", 0))
        result.status = "diverged"
        result.frame = frame
        result.seconds = round(frame / max(ticks, 1), 2)
        result.differs = [str(d) for d in divergence.get("differs", [])]
        if "recorded" in divergence and "replayed" in divergence:
            result.trace = _failure_trace(
                replay,
                frame,
                divergence["recorded"],
                divergence["replayed"],
                divergence.get("logs", []),
                result.differs,
                "Recording",
            )
        result.detail = str(divergence.get("error", "")) or (
            "The game's state no longer matches the recording."
        )
        if (
            result.build
            and result.recorded_build
            and result.build != result.recorded_build
        ):
            result.note = (
                f"Recorded on {result.recorded_build}, replayed on {result.build}: "
                "another build can differ by itself."
            )
    if errors and result.status == "passed" and int(replay.end.get("errors", 0)) == 0:
        result.status = "errors"
        result.detail = "The replay hit errors the recording didn't."
        result.frame = _first_frame(game_errors)
        if result.frame is not None:
            result.seconds = round(result.frame / max(ticks, 1), 2)
    result.errors = errors[:10]
    probe = data.get("probe", [])
    if isinstance(probe, list):
        result.probe = [
            {
                "frame": row["frame"],
                "node": str(row.get("node", ""))[:220],
                "vertical_velocity": row["vertical_velocity"],
                **{
                    key: row[key]
                    for key in (
                        "grounded",
                        "jump_held",
                        "jump_pressed",
                        "jump_accepted",
                    )
                    if type(row.get(key)) is bool
                },
            }
            for row in probe[:25]
            if isinstance(row, dict)
            and type(row.get("frame")) is int
            and isinstance(row.get("vertical_velocity"), (int, float))
            and abs(row["vertical_velocity"]) < math.inf
        ]
    through = data.get("through")
    if type(through) is int and result.status == "passed" and through < replay.frames:
        result.status, result.through = "passed_through", through
    return result


def _failure_trace(
    replay: Replay,
    frame: int,
    expected: dict[str, Any],
    actual: dict[str, Any],
    logs: list[dict[str, Any]],
    differences: list[str],
    reference: str,
) -> dict[str, Any]:
    """Bound evidence carried by Review events. Prioritize the reported differences."""
    nearby: deque[dict[str, Any]] = deque(maxlen=8)
    last_press: dict[str, Any] = {}
    try:
        with replay.path.open(encoding="utf-8") as stream:
            for raw in stream:
                try:
                    line = json.loads(raw)
                    if not isinstance(line, dict) or not isinstance(
                        line.get("e"), list
                    ):
                        continue
                    at = int(line.get("f", 0))
                except (TypeError, ValueError):
                    continue
                # Godot checks the checkpoint before dispatching that frame's input.
                if at >= frame:
                    continue
                for event in line["e"]:
                    if isinstance(event, dict):
                        row = {"frame": at, "event": _trace_input(event)}
                        nearby.append(row)
                        if event.get("d") is True and not event.get("e"):
                            last_press = row
    except OSError:
        pass
    fields = []
    for difference in differences[:12]:
        if difference.startswith("saved "):
            key = difference.removeprefix("saved ").rsplit(": ", 1)[0]
            before = (expected.get("saveable") or {}).get(key)
            after = (actual.get("saveable") or {}).get(key)
        else:
            key = difference.split(":", 1)[0]
            state_key = "player" if key in {"players", "health"} else key
            before, after = expected.get(state_key), actual.get(state_key)
        fields.append(
            {
                "field": key[:160],
                "expected": _trace_text(before),
                "actual": _trace_text(after),
            }
        )
    return {
        "name": replay.name,
        "scene": str(
            actual.get("scene")
            or expected.get("scene")
            or (replay.header.get("start") or {}).get("scene", "")
        )[:200],
        "frame": frame,
        "seconds": round(frame / max(replay.ticks, 1), 2),
        "reference": reference,
        "states": fields,
        "inputs": list(nearby),
        "last_press": last_press,
        "logs": [
            {
                "frame": line.get("frame", frame),
                "kind": str(line.get("kind", ""))[:32],
                "message": str(line.get("message", ""))[:360],
                "where": str(line.get("where", ""))[:160],
            }
            for line in logs[-8:]
            if isinstance(line, dict)
        ],
    }


def _trace_input(event: dict[str, Any]) -> str:
    kind = str(event.get("t", ""))
    transition = "pressed" if event.get("d") else "released"
    if kind == "act":
        return f"{event.get('a', 'Action')} {transition}"[:240]
    if kind == "key":
        return f"Key {event.get('k') or event.get('p') or 'unknown'} {transition}"[:240]
    if kind in {"mb", "jb"}:
        device = "Mouse" if kind == "mb" else "Controller"
        return f"{device} button {event.get('b', '?')} {transition}"[:240]
    if kind == "call":
        return f"{event.get('node', '')}.{event.get('method', '')}()"[:240]
    return _trace_text(event, 240)


def _trace_text(value: Any, limit: int = 480) -> str:
    text = json.dumps(
        value, ensure_ascii=False, sort_keys=True, separators=(", ", ": ")
    )
    return text if len(text) <= limit else text[: limit - 1] + "…"


def _first_frame(errors: Iterable[Any]) -> int | None:
    for entry in errors:
        if isinstance(entry, dict) and "frame" in entry:
            return int(entry["frame"])
    return None


def _env(home: Path) -> dict[str, str]:
    from joinery import playtest

    return playtest._env(home, {})


def run(project: Path, path: Path, *, godot: Path | None = None) -> Outcome:
    """Replay one file headless on this machine and judge it."""
    project = project.resolve()
    try:
        replay = read(path)
    except ValueError as exc:
        return Outcome(path.stem, "failed", str(exc))
    if replay.header.get("partial"):
        return Outcome(
            replay.name, "failed", "It starts mid-session, so it can't replay."
        )
    binary = godot or godot_binary()
    with tempfile.TemporaryDirectory(prefix="joinery-replay-") as temp:
        work = Path(temp)
        (work / "saves").mkdir()
        (work / "settings.cfg").write_text(str(replay.header.get("settings", "")))
        env = _env(work)
        from joinery import playtest

        playtest._ensure_imported(binary, project, env)
        argv = command(
            replay, str(project), str(path.resolve()), godot=str(binary), work=str(work)
        )
        limit = STARTUP_SECONDS + replay.seconds * SECONDS_PER_GAME_SECOND
        try:
            done = subprocess.run(
                argv,
                env=env,
                capture_output=True,
                text=True,
                timeout=limit,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            out = exc.stdout if isinstance(exc.stdout, str) else ""
            return Outcome(
                replay.name,
                "failed",
                f"The replay didn't finish in {limit:.0f} s; the game may be frozen.",
                errors=expected_noise.error_lines(out, _ERROR, 5),
            )
    return outcome(replay.name, done.stdout + done.stderr, done.returncode, replay)


def run_all(project: Path, names: Iterable[str] = ()) -> list[Outcome]:
    wanted = {n.removesuffix(SUFFIX) for n in names}
    paths = [p for p in project_replays(project) if not wanted or p.stem in wanted]
    missing = wanted - {p.stem for p in paths}
    found = [
        Outcome(n, "failed", f"There is no tests/replays/{n}{SUFFIX}.")
        for n in sorted(missing)
    ]
    return found + [run(project, p) for p in paths]


# --- Re-recording ------------------------------------------------------------------------

#: The game's flag: play the input, compare nothing, return fresh checkpoints.
RERECORD_ARG = "--joinery-rerecord"


def rewrite(text: str, recaptured: list[dict[str, Any]], build: str, when: str) -> str:
    """The replay ``text`` with its checkpoints taken from ``recaptured`` (the same
    input's state on the game as it is now): header, inputs and end line kept, the
    header naming the build and time it was re-recorded."""
    out: list[str] = []
    checks = sorted(
        (
            c
            for c in recaptured
            if isinstance(c, dict) and isinstance(c.get("check"), dict)
        ),
        key=lambda c: int(c.get("f", 0)),
    )
    header_done = False
    end: dict[str, Any] | None = None
    for raw in text.splitlines():
        if not raw.strip():
            continue
        line = json.loads(raw)
        if not header_done:
            header = dict(line)
            header["build"] = build or header.get("build", "")
            header["rerecorded"] = when
            out.append(json.dumps(header))
            header_done = True
        elif isinstance(line, dict) and isinstance(line.get("end"), dict):
            end = dict(line["end"])
        elif isinstance(line, dict) and "check" in line:
            continue
        else:
            out.append(raw)
    # Inputs and checkpoints in frame order, a frame's inputs before its checkpoint.
    events = [(int(json.loads(r).get("f", 0)), 0, r) for r in out[1:]]
    events += [
        (int(c["f"]), 1, json.dumps({"f": int(c["f"]), "check": c["check"]}))
        for c in checks
    ]
    events.sort(key=lambda item: (item[0], item[1]))
    lines = [out[0], *(r for _, _, r in events)]
    if end is not None:
        if checks:
            end["check_frame"] = int(checks[-1]["f"])
            end["hash"] = str(checks[-1]["check"].get("hash", ""))
        lines.append(json.dumps({"end": end}))
    return "\n".join(lines) + "\n"


def rerecord(root: Path, path: Path, *, godot: Path | None = None) -> Replay:
    """Play ``path``'s recorded input on the game in ``root`` and write its checkpoints
    afresh, in place: for a change that is meant to alter what the replay sees. Raises
    ValueError in words when the replay can't play, or hits errors its recording didn't."""
    root = root.resolve()
    replay = read(path)
    if replay.header.get("partial"):
        raise ValueError(
            f"{replay.name} starts mid-session, so it can't be re-recorded."
        )
    binary = godot or godot_binary()
    with tempfile.TemporaryDirectory(prefix="joinery-rerecord-") as temp:
        work = Path(temp)
        (work / "saves").mkdir()
        (work / "settings.cfg").write_text(str(replay.header.get("settings", "")))
        env = _env(work)
        from joinery import import_cache

        import_cache.ensure(binary, root, env)
        argv = command(
            replay, str(root), str(path.resolve()), godot=str(binary), work=str(work)
        )
        argv.append(RERECORD_ARG)
        limit = STARTUP_SECONDS + replay.seconds * SECONDS_PER_GAME_SECOND
        try:
            done = subprocess.run(
                argv,
                env=env,
                capture_output=True,
                text=True,
                timeout=limit,
                check=False,
            )
        except subprocess.TimeoutExpired:
            raise ValueError(
                f"{replay.name} didn't finish in {limit:.0f} s; the game may be frozen."
            ) from None
    console = done.stdout + done.stderr
    data: dict[str, Any] | None = None
    for line in console.splitlines():
        if line.startswith(RESULT_PREFIX):
            try:
                parsed = json.loads(line[len(RESULT_PREFIX) :])
            except ValueError:
                continue
            data = parsed if isinstance(parsed, dict) else data
    if data is None or not isinstance(data.get("recaptured"), list):
        detail = (
            outcome(replay.name, console, done.returncode, replay).detail
            if data is None
            else "the game's core is older than re-recording (core/replays/replays.gd)."
        )
        raise ValueError(f"{replay.name} couldn't be re-recorded: {detail}")
    judged = outcome(replay.name, console, done.returncode, replay)
    if judged.status == "errors":
        raise ValueError(
            f"{replay.name} hits errors on the game as it is now, so it wasn't re-recorded: "
            + "; ".join(judged.errors[:3])
        )
    if isinstance(data.get("divergence"), dict) and data["divergence"].get("error"):
        raise ValueError(
            f"{replay.name} couldn't be re-recorded: {data['divergence']['error']}"
        )
    from datetime import UTC, datetime

    text = rewrite(
        path.read_text(encoding="utf-8"),
        data["recaptured"],
        str(data.get("recaptured_build", "")),
        datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ"),
    )
    path.write_text(text, encoding="utf-8")
    return read(path)


def stage_add(project: Path, source: Path, name: str = "") -> tuple[Any, Path]:
    """``add`` as a change waiting for the user's review."""
    from joinery.transactions import stage_change

    label = name or source.stem
    tx, target = stage_change(
        project,
        f"Keep replay {label}",
        "joinery replay",
        lambda stage: add(stage, source, name),
    )
    return tx, project / target.relative_to(tx.stage)


def stage_rerecord(
    project: Path, names: Iterable[str], *, godot: Path | None = None
) -> tuple[Any, list[Replay]]:
    """Re-record the named replays (default: all) as a change waiting for review."""
    from joinery.transactions import stage_change

    wanted = [n.removesuffix(SUFFIX) for n in names]

    def write(stage: Path) -> list[Replay]:
        paths = project_replays(stage)
        if wanted:
            missing = sorted(set(wanted) - {p.stem for p in paths})
            if missing:
                raise ValueError(f"There is no tests/replays/{missing[0]}{SUFFIX}.")
            paths = [p for p in paths if p.stem in wanted]
        if not paths:
            raise ValueError("There are no replays in tests/replays/ to re-record.")
        return [rerecord(stage, p, godot=godot) for p in paths]

    words = ", ".join(wanted) if wanted else "every replay"
    return stage_change(project, f"Re-record {words}", "joinery replay", write)


#: What the agent hears after re-recording into its change.
NEXT_RERECORDED = (
    "Re-recorded into your change. Call submit_for_review; tell the user which replays "
    "you re-recorded and why, so they can check the new recording with the change."
)


async def rerecord_tool(gateway: Any, params: dict[str, Any]) -> dict[str, Any]:
    """The agents' ``rerecord_replay``: re-record kept replays into the turn's change
    (the stage), so the new recordings are reviewed with the change that needs them."""
    import asyncio

    names = params.get("names") or []
    if not isinstance(names, list) or any(
        not isinstance(n, str) or not 1 <= len(n) <= 80 for n in names
    ):
        raise ValueError("names is a list of replay names in tests/replays/.")
    if gateway.turn is not None:
        gateway.turn.admit_mutation()
    async with gateway.call_lock:
        tx = gateway.staging()
        paths = project_replays(tx.stage)
        wanted = {n.removesuffix(SUFFIX) for n in names}
        missing = sorted(wanted - {p.stem for p in paths})
        if missing:
            raise ValueError(f"There is no tests/replays/{missing[0]}{SUFFIX}.")
        paths = [p for p in paths if not wanted or p.stem in wanted]
        if not paths:
            raise ValueError("There are no replays in tests/replays/ to re-record.")
        tx.note_tool("joinery")
        again = [await asyncio.to_thread(rerecord, tx.stage, p) for p in paths]
        if gateway.claims.contended():
            gateway.claim_stage(strict=True)
    return {
        "status": "staged",
        "rerecorded": [
            {"name": r.name, "seconds": r.seconds, "checkpoints": r.checks}
            for r in again
        ],
        "next": NEXT_RERECORDED,
    }


# --- The staged-change check -----------------------------------------------------------

OfflineRun = Callable[[list[str], Path, int], Awaitable[Result]]


def _quote(text: str) -> str:
    return "'" + text.replace("'", "'\\''") + "'"


def _script(
    replays: list[Replay],
    tag: str,
    *,
    rerecord: bool = False,
    through: int | None = None,
    probe_frame: int | None = None,
) -> str:
    """One shell script that replays each file in the worker, each result marked.
    With ``rerecord`` each run also hands back its checkpoints (``recaptured``) for the
    whole run, compared afterwards by :func:`compare_runs`."""
    parts = []
    for replay in replays:
        work = f"/tmp/{tag}-{replay.name}"
        argv = command(
            replay,
            "/work",
            f"/work/{FOLDER.as_posix()}/{replay.path.name}",
            godot="godot",
            work=work,
        )
        if rerecord:
            argv.append(RERECORD_ARG)
        if through is not None:
            argv.append(f"--joinery-through-frame={through}")
        if probe_frame is not None:
            argv.append(f"--joinery-probe-frame={probe_frame}")
        settings = str(replay.header.get("settings", ""))
        parts.append(
            f"mkdir -p {_quote(work + '/saves')}; "
            f"printf '%s' {_quote(settings)} > {_quote(work + '/settings.cfg')}; "
            f"echo {_quote('REPLAY_BEGIN ' + replay.name)}; "
            + " ".join(_quote(a) for a in argv)
            + f" 2>&1; echo {_quote('REPLAY_END ' + replay.name)}"
        )
    return "; ".join(parts)


def split_runs(output: str) -> dict[str, str]:
    """Each replay's console from a worker run of ``_script``."""
    runs: dict[str, str] = {}
    current: str | None = None
    lines: list[str] = []
    for line in output.splitlines():
        if line.startswith("REPLAY_BEGIN "):
            current, lines = line.split(" ", 1)[1].strip(), []
        elif line.startswith("REPLAY_END ") and current is not None:
            runs[current] = "\n".join(lines)
            current = None
        elif current is not None:
            lines.append(line)
    return runs


def fingerprint(root: Path) -> str:
    """What the game is made of, so a baseline knows when it is stale."""
    digest = hashlib.sha256()
    for path in sorted(root.rglob("*")):
        rel = path.relative_to(root)
        if not path.is_file() or rel.parts[0] in {
            ".godot",
            ".joinery",
            ".git",
            "tests",
        }:
            continue
        if path.suffix in {
            ".gd",
            ".tscn",
            ".tres",
            ".gdshader",
            ".godot",
            ".cfg",
            ".json",
        }:
            digest.update(rel.as_posix().encode() + b"\0" + path.read_bytes())
    return digest.hexdigest()[:16]


#: Brings a worker copy's import cache up to date before replaying.
IMPORT = "godot --headless --path /work --editor --import >/dev/null 2>&1; "


async def check_stage(
    project: Path,
    stage: Path,
    runner: OfflineRun,
    timeout: int = 600,
    *,
    imported: bool = False,
) -> list[Outcome]:
    """Replay the project's replays on the staged change, in the offline worker.

    The worker's Godot is another build than the editor that recorded them, so each
    replay is judged against what it did on the worker before the change (cached under
    ``.joinery/replays/``), or against its own recording when that build made it.
    """
    files = project_replays(stage)
    if not files:
        return []
    replays: list[Replay] = []
    outcomes: list[Outcome] = []
    for path in files:
        try:
            replays.append(read(path))
        except ValueError as exc:
            outcomes.append(Outcome(path.stem, "failed", str(exc)))
    if not replays:
        return outcomes
    script = ("" if imported else IMPORT) + _script(replays, "after", rerecord=True)
    got = await runner(["sh", "-c", script], stage, timeout)
    after = split_runs(got.output)
    baseline = await _baseline(project, replays, runner, timeout)
    for replay in replays:
        console = after.get(replay.name)
        if console is None:
            outcomes.append(
                Outcome(
                    replay.name, "failed", "The replay didn't run: " + got.output[-600:]
                )
            )
            continue
        result = outcome(replay.name, console, None, replay)
        before = baseline.get(replay.name)
        run = recaptured(console)
        if run is not None and result.status == "passed":
            # The whole run's checkpoints: held to the recording when the worker made
            # it, else to what the same input did on the worker before the change, so
            # a change after the first frame another build drifts at is still seen.
            same_build = bool(result.build) and result.build == replay.build
            reference = (
                recorded_checks(replay.path)
                if same_build
                else (before or {}).get("recaptured")
            )
            if isinstance(reference, list):
                result = _against_run(result, replay, reference, run, same_build)
            else:
                result.note = (
                    "Not compared: it didn't run on this build before the change."
                )
        elif result.status == "diverged" and before is not None:
            # A game core from before re-recording compares only to its recording.
            result = _against_baseline(result, before)
        outcomes.append(result)
    return outcomes


def recaptured(console: str) -> list[dict[str, Any]] | None:
    """The checkpoints a re-recording run handed back (``recaptured``), or None when the
    game's core doesn't re-record."""
    found: list[dict[str, Any]] | None = None
    for line in console.splitlines():
        if not line.startswith(RESULT_PREFIX):
            continue
        try:
            data = json.loads(line[len(RESULT_PREFIX) :])
        except ValueError:
            continue
        if isinstance(data, dict) and isinstance(data.get("recaptured"), list):
            found = [
                c
                for c in data["recaptured"]
                if isinstance(c, dict) and isinstance(c.get("check"), dict)
            ]
    return found


def recorded_checks(path: Path) -> list[dict[str, Any]]:
    """The checkpoints in a replay file, as ``{"f", "check"}``."""
    found: list[dict[str, Any]] = []
    for raw in path.read_text(encoding="utf-8").splitlines():
        try:
            line = json.loads(raw) if raw.strip() else None
        except ValueError:
            continue
        if isinstance(line, dict) and isinstance(line.get("check"), dict):
            found.append({"f": int(line.get("f", 0)), "check": line["check"]})
    return found


#: Tolerances of ``core/replays/replay_state.gd``, for the same build.
_POSITION_3D = 0.25
_POSITION_2D = 4.0
_TIME = 0.1
_NUMBER = 0.001
_MAX_SAVED = 12


def _close(a: Any, b: Any) -> bool:
    if isinstance(a, int | float) and isinstance(b, int | float):
        x, y = float(a), float(b)
        return abs(x - y) <= _NUMBER * max(1.0, abs(x), abs(y))
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(_close(p, q) for p, q in zip(a, b, strict=True))
    if isinstance(a, dict) and isinstance(b, dict):
        return a.keys() == b.keys() and all(_close(a[k], b[k]) for k in a)
    return str(a) == str(b)


def _places(state: dict[str, Any]) -> list[list[float]]:
    people = state.get("player") or []
    if people:
        return [
            [float(v) for v in one.get("at", [])] if isinstance(one, dict) else []
            for one in people
        ]
    places = []
    for text in state.get("players") or []:
        parts = str(text).strip("()").split(",")
        places.append([float(p) for p in parts if p.strip()])
    return places


def state_differences(before: dict[str, Any], after: dict[str, Any]) -> list[str]:
    """What differs between two checkpoint states of the same build, the way the game
    words it (``ReplayState.differences``): "players: 1 -> 2", "saved drudge1: changed"."""
    found: list[str] = []
    for key in ("scene", "paused"):
        if (key in before or key in after) and str(before.get(key)) != str(
            after.get(key)
        ):
            found.append(f"{key}: {before.get(key)} -> {after.get(key)}")
    if "level_time" in before and "level_time" in after:
        then, now = float(before["level_time"]), float(after["level_time"])
        if abs(then - now) > _TIME:
            found.append(f"level_time: {then} -> {now}")
    places_before, places_after = _places(before), _places(after)
    if len(places_before) != len(places_after):
        found.append(f"players: {len(places_before)} -> {len(places_after)}")
    else:
        for a, b in zip(places_before, places_after, strict=True):
            limit = _POSITION_2D if len(a) == 2 else _POSITION_3D
            far = sum((p - q) ** 2 for p, q in zip(a, b, strict=False)) ** 0.5
            if len(a) != len(b) or far > limit:
                text_a = ", ".join(f"{v:.2f}" for v in a)
                text_b = ", ".join(f"{v:.2f}" for v in b)
                found.append(f"players: ({text_a}) -> ({text_b})")
        for one, other in zip(
            before.get("player") or [], after.get("player") or [], strict=False
        ):
            if (
                isinstance(one, dict)
                and isinstance(other, dict)
                and "health" in one
                and not _close(one.get("health"), other.get("health"))
            ):
                found.append(f"health: {one.get('health')} -> {other.get('health')}")
    saved_before, saved_after = before.get("saveable"), after.get("saveable")
    if isinstance(saved_before, dict) and isinstance(saved_after, dict):
        for key, value in saved_before.items():
            if len(found) >= _MAX_SAVED:
                break
            if key not in saved_after:
                found.append(f"saved {key}: gone")
            elif not _close(value, saved_after[key]):
                found.append(f"saved {key}: changed")
    return found


def compare_runs(
    reference: list[dict[str, Any]], run: list[dict[str, Any]]
) -> tuple[int, list[str]] | None:
    """The first checkpoint where ``run`` differs from ``reference`` (same input, same
    build), as (frame, what differs), or None when it plays the same throughout."""
    by_frame = {int(c.get("f", 0)): c["check"] for c in reference}
    seen: set[int] = set()
    for check in sorted(run, key=lambda c: int(c.get("f", 0))):
        frame = int(check.get("f", 0))
        then = by_frame.get(frame)
        seen.add(frame)
        if then is None or then.get("hash") == check["check"].get("hash"):
            continue
        differs = state_differences(
            then.get("state") or {}, check["check"].get("state") or {}
        )
        if differs:
            return frame, differs
    missing = sorted(set(by_frame) - seen)
    if missing:
        return missing[0], [f"the run stopped before frame {missing[0]}"]
    return None


def _against_run(
    result: Outcome,
    replay: Replay,
    reference: list[dict[str, Any]],
    run: list[dict[str, Any]],
    same_build: bool,
) -> Outcome:
    """Judge a re-recorded run against its recording (same build) or against the same
    input's run on this build before the change."""
    result.checks = len(run)
    differs = compare_runs(reference, run)
    if differs is None:
        if not same_build:
            result.note = (
                f"Plays exactly as it did on {result.build or 'this build'} before the "
                f"change (recorded on {replay.build})."
            )
        return result
    frame, what = differs
    result.status = "diverged"
    result.frame = frame
    result.seconds = round(frame / max(replay.ticks, 1), 2)
    result.differs = what
    expected: dict[str, Any] = next(
        (row["check"].get("state", {}) for row in reference if row["f"] == frame), {}
    )
    actual = next((row for row in run if row["f"] == frame), {})
    if actual:
        result.trace = _failure_trace(
            replay,
            frame,
            expected,
            actual["check"].get("state", {}),
            actual.get("logs", []),
            what,
            "Recording" if same_build else "Before the change",
        )
    result.detail = (
        "The game's state no longer matches the recording."
        if same_build
        else "It played differently on this build before this change: the change did it."
    )
    return result


def _against_baseline(after: Outcome, before: dict[str, Any]) -> Outcome:
    """A replay that diverged from its recording on this build before the change too,
    at the same frame with the same state: the change didn't do it."""
    if (
        before.get("status") == "diverged"
        and before.get("frame") == after.frame
        and before.get("differs") == after.differs
    ):
        after.status = "passed"
        after.trace = {}
        after.note = (
            "Differs from its recording on this build, exactly as before the change "
            f"(frame {after.frame})."
        )
    elif before.get("status") == "passed" and after.status == "diverged":
        after.detail = (
            "It played like the recording before this change and doesn't now."
        )
    return after


async def _baseline(
    project: Path, replays: list[Replay], runner: OfflineRun, timeout: int
) -> dict[str, dict[str, Any]]:
    """What each replay does on the worker without the change (cached per game state)."""
    cache = project / BASELINES / f"baseline-{fingerprint(project)}.json"
    try:
        stored = json.loads(cache.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        stored = {}
    stored = stored if isinstance(stored, dict) else {}
    # Keyed by the file and the way it is run (re-recording, its whole run kept).
    keys = {
        r.name: "rr-" + hashlib.sha256(r.path.read_bytes()).hexdigest()[:16]
        for r in replays
    }
    missing = [
        r for r in replays if (stored.get(r.name) or {}).get("key") != keys[r.name]
    ]
    if missing:
        from joinery.transactions import clone_tree

        scratch = Path(tempfile.mkdtemp(prefix="joinery-replay-base-"))
        try:
            copy = scratch / "project"
            clone_tree(project, copy)
            shutil.rmtree(copy / ".godot", ignore_errors=True)
            target = folder(copy)
            target.mkdir(parents=True, exist_ok=True)
            for replay in missing:
                shutil.copyfile(replay.path, target / replay.path.name)
            prepared = [
                Replay(
                    target / r.path.name, r.header, r.frames, r.events, r.checks, r.end
                )
                for r in missing
            ]
            got = await runner(
                ["sh", "-c", IMPORT + _script(prepared, "before", rerecord=True)],
                copy,
                timeout,
            )
        finally:
            shutil.rmtree(scratch, ignore_errors=True)
        runs = split_runs(got.output)
        for replay in missing:
            console = runs.get(replay.name)
            if console is None:
                continue
            stored[replay.name] = {
                "key": keys[replay.name],
                **outcome(replay.name, console, None, replay).as_dict(),
                "recaptured": recaptured(console),
            }
        cache.parent.mkdir(parents=True, exist_ok=True)
        for old in cache.parent.glob("baseline-*.json"):
            if old != cache:
                old.unlink(missing_ok=True)
        cache.write_text(json.dumps(stored, indent=2), encoding="utf-8")
    return stored


def problems_text(outcomes: list[Outcome]) -> str:
    """The send-back message for replays that failed a staged change."""
    failed = [o for o in outcomes if not o.ok]
    lines = [o.line() + (f" {o.note}" if o.note else "") for o in failed]
    return (
        "A recorded play session no longer plays the same: "
        + " ".join(lines)
        + " If the change is meant to alter this, re-record it with rerecord_replay and"
        " say so; the user reviews the new recording with the change."
    )


# --- CLI -----------------------------------------------------------------------------


def _staged(args: argparse.Namespace, project: Path) -> int:
    """``add`` and ``rerecord``: the files change through a reviewed transaction."""
    from joinery.transactions import review_line

    try:
        if args.action == "add":
            tx, target = stage_add(project, args.file, args.name)
            words = [f"Keep {target.relative_to(project).as_posix()}"]
            summaries = [read(tx.stage / FOLDER / target.name).summary()]
        else:
            tx, again = stage_rerecord(project, args.names)
            words = [f"Re-recorded {r.name}" for r in again]
            summaries = [r.summary() for r in again]
        if args.yes:
            tx.accept()
    except (OSError, ValueError) as exc:
        print(str(exc), file=sys.stderr)
        return 2
    if args.json:
        print(
            json.dumps(
                {"transaction_id": tx.id, "state": tx.state, "replays": summaries},
                indent=2,
            )
        )
        return 0
    for line, summary in zip(words, summaries, strict=True):
        print(
            f"{line}: {summary['seconds']:g} s, {summary['events']} inputs, "
            f"{summary['checks']} checkpoints."
        )
    print("Accepted." if tx.state == "accepted" else review_line(project, tx))
    return 0


def add_arguments(parser: argparse.ArgumentParser) -> None:
    actions = parser.add_subparsers(dest="action", required=True)
    add_cmd = actions.add_parser(
        "add", help="keep a recorded play as a test in tests/replays/"
    )
    add_cmd.add_argument(
        "file", type=Path, help="a .replay file, or a bug report folder"
    )
    add_cmd.add_argument("--project", type=Path, required=True)
    add_cmd.add_argument(
        "--name", default="", help="the replay's name in tests/replays/"
    )
    add_cmd.add_argument("--yes", action="store_true", help="accept the change at once")
    add_cmd.add_argument("--json", action="store_true")
    again = actions.add_parser(
        "rerecord",
        help="play a replay's input on the game as it is and keep its new checkpoints "
        "(for a change meant to alter the level), as a change for review",
    )
    again.add_argument(
        "names", nargs="*", help="replays in tests/replays/ (default: all)"
    )
    again.add_argument("--project", type=Path, required=True)
    again.add_argument("--yes", action="store_true", help="accept the change at once")
    again.add_argument("--json", action="store_true")
    run_cmd = actions.add_parser(
        "run", help="replay headless and report where it diverges"
    )
    run_cmd.add_argument(
        "names", nargs="*", help="replays in tests/replays/ (default: all)"
    )
    run_cmd.add_argument("--project", type=Path, required=True)
    run_cmd.add_argument(
        "--all", action="store_true", help="every replay (the default)"
    )
    run_cmd.add_argument("--file", type=Path, help="replay this file instead")
    run_cmd.add_argument("--json", action="store_true")
    list_cmd = actions.add_parser("list", help="list the project's replays")
    list_cmd.add_argument("--project", type=Path, required=True)
    list_cmd.add_argument("--json", action="store_true")


def main(args: argparse.Namespace) -> int:
    project: Path = args.project.resolve()
    if not (project / "project.godot").is_file():
        print(f"{project} is not a Godot project.", file=sys.stderr)
        return 2
    if args.action in {"add", "rerecord"}:
        return _staged(args, project)
    if args.action == "list":
        listed = []
        for path in project_replays(project):
            try:
                listed.append(read(path).summary())
            except ValueError as exc:
                listed.append({"name": path.stem, "error": str(exc)})
        if args.json:
            print(json.dumps(listed, indent=2))
        elif not listed:
            print("No replays yet. Record a play, then: joinery replay add <file>.")
        for entry in [] if args.json else listed:
            print(
                f"- {entry['name']}: "
                + (
                    entry["error"]
                    if "error" in entry
                    else f"{entry['seconds']:g} s, seed {entry['seed']}"
                )
            )
        return 0
    if args.file is not None:
        outcomes = [run(project, args.file)]
    else:
        outcomes = run_all(project, args.names)
    if args.json:
        print(json.dumps([o.as_dict() for o in outcomes], indent=2))
    elif not outcomes:
        print("No replays in tests/replays/.")
    for item in [] if args.json else outcomes:
        print(item.line() + (f" ({item.note})" if item.note else ""))
    return 0 if all(o.ok for o in outcomes) else 1
