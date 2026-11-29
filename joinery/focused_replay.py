"""Run one saved gameplay reproduction on a disposable, offline snapshot."""

from __future__ import annotations

import asyncio
import hashlib
import os
import re
import tempfile
import time
from contextlib import ExitStack
from pathlib import Path
from typing import TYPE_CHECKING, Any

from joinery import bug_reports, import_cache, replays, submission
from joinery.transactions import EXCLUDED, clone_tree, seed_import_cache

if TYPE_CHECKING:
    from joinery.gateway import ProjectGateway

_BUDGET = 60
_CACHE_SIZE = 8


def snapshot_key(root: Path) -> str:
    """Fingerprint the saved snapshot using file metadata, without reading asset bytes."""
    stamp = hashlib.sha256()
    for directory, folders, names in os.walk(root):
        folders[:] = sorted(name for name in folders if name not in EXCLUDED)
        for name in sorted(names):
            path = Path(directory) / name
            stat = path.stat()
            relative = path.relative_to(root).as_posix()
            stamp.update(
                f"{relative}\0{stat.st_size}\0{stat.st_mtime_ns}\0{stat.st_ctime_ns}\n".encode()
            )
    return stamp.hexdigest()[:16]


def _snapshot(source: Path, copy: Path, key: str) -> None:
    clone_tree(source, copy)
    seed_import_cache(source, copy)
    if snapshot_key(source) != key:
        raise ValueError(
            "Files changed while taking the replay snapshot. Run it again."
        )


async def tool(gateway: ProjectGateway, params: dict[str, Any]) -> dict[str, Any]:
    name = str(params.get("name", "")).removesuffix(replays.SUFFIX)
    capture = name.startswith("capture:")
    report_id = name.removeprefix("capture:") if capture else ""
    safe_name = "capture-" + report_id if capture else name
    source = params.get("source", "auto")
    frame = params.get("frame")
    probe = params.get("probe", False)
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}", safe_name) or (
        capture and not report_id
    ):
        raise ValueError("Name one replay kept in tests/replays/.")
    if source not in ("auto", "current", "staged"):
        raise ValueError("Choose auto, current or staged.")
    if frame is not None and (type(frame) is not int or frame < 0):
        raise ValueError("The replay frame must be a nonnegative integer.")
    if type(probe) is not bool or (probe and frame is None):
        raise ValueError("A runtime probe needs a target frame.")

    now = time.monotonic()
    # Calls serialize so concurrent requests for identical evidence can reuse the result.
    async with gateway.focused_replay_lock:
        with ExitStack() as scratch:
            async with gateway.read_lock:
                tx = gateway.transaction
                staged = tx is not None and tx.state in {"staging", "review"}
                if source == "staged" and not staged:
                    raise ValueError("There is no staged change to replay yet.")
                use_stage = staged and source != "current"
                root = tx.stage if use_stage and tx is not None else gateway.project
                side = "staged" if use_stage else "current"
                report = (
                    await asyncio.to_thread(
                        bug_reports.find, gateway.project, report_id
                    )
                    if capture
                    else None
                )
                path = (
                    report.replay
                    if report is not None
                    else replays.folder(root) / (name + replays.SUFFIX)
                )
                observed = (
                    {
                        "capture": report.id,
                        "scene": report.data.get("scene", ""),
                        "frame": report.data.get("frame"),
                        "note": report.note[:2000],
                        "captured_state": replays._trace_text(
                            report.data.get("state", {}), 1800
                        ),
                        "log_tail": report.log()[-1200:],
                    }
                    if report is not None
                    else {}
                )
                if path is None and report is not None:
                    return {
                        **observed,
                        "status": "captured",
                        "detail": "This capture has no recording. Start play with /record to replay inputs.",
                    }
                if path is None or not path.is_file():
                    raise ValueError(
                        f"No replay named {name} in the {side} project's tests/replays/."
                    )
                key = await asyncio.to_thread(snapshot_key, root)
                if capture:
                    # Report replays live outside the snapshot. Include their bytes in the cache key.
                    evidence = await asyncio.to_thread(path.read_bytes)
                    key_name = name + ":" + hashlib.sha256(evidence).hexdigest()[:16]
                else:
                    evidence, key_name = b"", name
                cache_key = (str(root), key, key_name, frame, probe)
                hit = gateway.focused_replay_cache.get(cache_key)
                if hit is not None:
                    return {
                        **hit,
                        "cached": True,
                        "elapsed_ms": round((time.monotonic() - now) * 1000),
                    }
                recording = await asyncio.to_thread(replays.read, path)
                trace: dict[str, Any] = {}
                if capture:
                    trace = await asyncio.to_thread(
                        replays._failure_trace,
                        recording,
                        recording.frames + 1,
                        {},
                        {},
                        [],
                        [],
                        "",
                    )
                    observed["captured_inputs"] = trace["inputs"]
                if not recording.end or recording.header.get("partial"):
                    if report is not None:
                        return {
                            **observed,
                            "status": "captured",
                            "trace": trace,
                            "detail": "The input buffer no longer contains the start of this session.",
                        }
                    raise ValueError(
                        "This replay has no complete session to reproduce."
                    )
                if not recording.steady and not capture:
                    raise ValueError(
                        "Use a complete replay recorded at a fixed frame rate."
                    )
                if frame is not None and frame > recording.frames:
                    raise ValueError(f"This replay ends at frame {recording.frames}.")
                copy = Path(
                    scratch.enter_context(
                        tempfile.TemporaryDirectory(prefix="joinery-focused-replay-")
                    )
                )
                await asyncio.to_thread(_snapshot, root, copy, key)
            recording.path = replays.folder(copy) / (safe_name + replays.SUFFIX)
            if capture:
                recording.path.parent.mkdir(parents=True, exist_ok=True)
                recording.path.write_bytes(evidence)
            # The extra frames let the controller respond to input at the selected frame.
            through = (
                min(frame + (13 if probe else 0), recording.frames)
                if frame is not None
                else None
            )
            image = await asyncio.to_thread(submission.check_image, copy)
            needs_import = await asyncio.to_thread(import_cache.stale, copy, 1)
            script = (replays.IMPORT if needs_import else "") + replays._script(
                [recording],
                "focused",
                through=through,
                probe_frame=frame if probe else None,
            )
            with gateway.ticking(f"Replaying {name} on the {side} game"):
                got = await submission.worker_run(
                    ["sh", "-c", script],
                    copy,
                    _BUDGET,
                    image=image,
                    warm=False,
                )
            submission.worker_ready(got)
            console = replays.split_runs(got.output).get(safe_name, got.output)
            outcome = replays.outcome(name, console, None, recording)
            if outcome.status == "passed" and outcome.checks != recording.checks:
                outcome.status = "failed"
                outcome.detail = "The run did not verify every recorded checkpoint."
            result = outcome.as_dict()
            for field in ("errors", "differs"):
                result[field] = [str(value)[:400] for value in result[field][:6]]
            result["detail"] = str(result["detail"])[:900]
            answer = {
                **observed,
                **result,
                "source": side,
                "snapshot": key,
                **({"recording_steady": recording.steady} if capture else {}),
                "cached": False,
                "requested_frame": frame,
                "scene": observed.get("scene")
                or str((recording.header.get("start") or {}).get("scene", "")),
                **(
                    {"probe_seconds": round(frame / recording.ticks, 2)}
                    if probe and frame is not None
                    else {}
                ),
                **({"probe_available": bool(outcome.probe)} if probe else {}),
                "elapsed_ms": round((time.monotonic() - now) * 1000),
            }
            if result["status"] in {"passed", "passed_through", "diverged", "errors"}:
                if len(gateway.focused_replay_cache) >= _CACHE_SIZE:
                    gateway.focused_replay_cache.pop(
                        next(iter(gateway.focused_replay_cache))
                    )
                gateway.focused_replay_cache[cache_key] = answer
            return answer


async def review_samples(gateway: ProjectGateway, stage: Path) -> list[dict[str, Any]]:
    """Attach samples only when they came from the exact snapshot in Review."""
    measured = [
        (key, result)
        for key, result in reversed(gateway.focused_replay_cache.items())
        if key[0] == str(stage) and result.get("probe")
    ]
    if not measured:
        return []
    current = str(gateway.project)
    baselines = {
        key: result
        for key, result in gateway.focused_replay_cache.items()
        if key[0] == current and result.get("probe")
    }
    try:
        snapshot = await asyncio.to_thread(snapshot_key, stage)
        baseline_key = (
            await asyncio.to_thread(snapshot_key, gateway.project) if baselines else ""
        )
    except OSError:
        return []
    traces = []
    for key, result in measured:
        if key[1] != snapshot:
            continue
        baseline = baselines.get((current, baseline_key, *key[2:]))
        traces.append(
            {
                **result.get("trace", {}),
                "name": result["name"],
                "frame": key[3],
                "seconds": result.get("probe_seconds", 0.0),
                "scene": result["scene"],
                "probe": result["probe"],
                **({"baseline_probe": baseline["probe"]} if baseline else {}),
            }
        )
        if len(traces) == 2:
            break
    return traces
