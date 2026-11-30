"""Journeyman settles what a merge leaves open; the user reviews it (ADR 0100 §11).

After a Pull or an Accept into main, git's own text merge, the scene merge
(``scene_merge``) and the ``joinery.lock`` union run first, with no agent. What
they leave open is kept here: the user's version stays in the project and the
teammate's waits in Review as the 0071 choice (the *conflict* change). That
choice is the manual path ("Resolve myself") and keeps Push blocked.

When an agent is connected it is asked to settle those files first:

* ``team_conflicts`` (a typed, read-only tool) answers base, mine and theirs per
  open file, both sides' change titles and each asset's record (its recipe);
* ``team_settle`` takes one pick per file, with a one-line reason, and stages the
  result in the agent's own change: ``keep-mine``, ``keep-theirs``, ``merged``
  (text and scenes only, the merged text given) or ``replayed`` (binaries only:
  the other side's recipe replayed on the kept version in the owning tool, through
  its typed ops, before this call). Binary files are never blended byte-wise.

The result is one ordinary pending change with ``team.json`` ``{kind: "settle"}``:
per file Yours / Theirs / Result, the agent's reason and the checks run. Accept
commits it and closes the conflict change; Discard drops it and the per-file
choice takes over. The art bible and the game brief are never the agent's: they
stay with the user's own approval (0071 §6). Nothing here commits, merges or
pushes, and agents are refused those git commands by the shared hook
(``joinery.git_guard``).
"""

from __future__ import annotations

import contextlib
import json
import shutil
import time
import tomllib
from collections.abc import Callable, Sequence
from pathlib import Path, PurePosixPath
from typing import Any

from joinery import team
from joinery.timeline import _git, _text
from joinery.transactions import FileTransaction, atomic_json, list_transactions

#: The current settle: one merge's open files at a time.
SETTLE_FILE = f"{team.TEAM_DIR}/settle.json"
SETTLE_DIR = f"{team.TEAM_DIR}/settle"
OUTCOMES = ("keep-mine", "keep-theirs", "merged", "replayed")
#: Text larger than this goes to the agent as a size only: keep one side.
MAX_TEXT = 200_000
SCENE_SUFFIXES = frozenset({"tscn", "tres"})
MARKERS = ("<<<<<<< ", ">>>>>>> ", "\n=======\n")
NEXT = (
    "Decide every file in one team_settle call: keep-mine, keep-theirs, merged (text "
    "and scenes: give the whole merged text) or replayed (binaries: first replay the "
    "other side's recipe on the kept version in its owning tool, through its typed "
    "ops). Give each a one-line reason naming what you kept from whom. Never blend "
    "a binary, never commit, merge or push: the user accepts the result in Review."
)

AgentPicks = Callable[[dict[str, Any]], Sequence[dict[str, Any]] | None]


class SettleError(ValueError):
    """The picks can't be staged; the message is for the agent or the user."""


def _project(project: Path) -> Path:
    return project.resolve()


def current(project: Path) -> dict[str, Any]:
    """The settle the last merge left, or {} when there is none."""
    path = _project(project) / SETTLE_FILE
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def _save(project: Path, data: dict[str, Any]) -> None:
    atomic_json(_project(project) / SETTLE_FILE, data)


def _update(project: Path, **values: Any) -> dict[str, Any]:
    data = current(project)
    if not data:
        return {}
    data.update(values)
    _save(project, data)
    return data


def _kind(project: Path, conflict: team.Conflict) -> str:
    if conflict.path in team.SHARED_DOCUMENTS:
        return "document"
    if conflict.path == team.LOCK_FILE:
        return "lock"
    if conflict.kind == "binary":
        return "binary"
    if PurePosixPath(conflict.path).suffix.lower().lstrip(".") in SCENE_SUFFIXES:
        return "scene"
    return "text"


def _titles(project: Path, base: str, tip: str, path: str) -> list[str]:
    if not base or not tip:
        return []
    got = _git(
        project,
        "log",
        "--no-merges",
        "--format=%s",
        f"{base}..{tip}",
        "--",
        path,
        check=False,
    )
    return [line for line in _text(got).splitlines() if line][:5]


def _lock_entry(project: Path, commit: str, path: str) -> dict[str, Any] | None:
    """``path``'s asset record in ``commit``'s joinery.lock (its recipe), or None."""
    if not commit:
        return None
    got = _git(project, "cat-file", "blob", f"{commit}:{team.LOCK_FILE}", check=False)
    if got.returncode != 0:
        return None
    try:
        data = tomllib.loads(got.stdout.decode("utf-8"))
    except (UnicodeDecodeError, tomllib.TOMLDecodeError):
        return None
    for entry in data.get("asset", []):
        if isinstance(entry, dict) and entry.get("path") == path:
            return entry
    return None


def record(
    project: Path,
    conflict_tx: FileTransaction,
    conflicts: Sequence[team.Conflict],
    theirs_name: str,
) -> dict[str, Any]:
    """Keep what the merge left open, for ``team_conflicts`` and the Team view.

    Called right after the merge commit: its first parent is the user's side,
    its second the teammate's.
    """
    project = _project(project)
    mine = team._rev(project, "HEAD^1")
    theirs = team._rev(project, "HEAD^2")
    base = _text(_git(project, "merge-base", mine, theirs, check=False)).strip()
    folder = project / SETTLE_DIR / conflict_tx.id
    shutil.rmtree(project / SETTLE_DIR, ignore_errors=True)
    folder.mkdir(parents=True, exist_ok=True)
    info = team._read_json(conflict_tx.directory / team.CONFLICT_FILE)
    pictures = {f["path"]: f for f in info.get("files", []) if isinstance(f, dict)}
    items: list[dict[str, Any]] = []
    for index, conflict in enumerate(conflicts):
        kind = _kind(project, conflict)
        blobs = folder / str(index)
        blobs.mkdir()
        sides = conflict.originals or (conflict.base, conflict.mine, conflict.theirs)
        for side, blob in zip(("base", "mine", "theirs"), sides, strict=True):
            if blob is not None:
                (blobs / side).write_bytes(blob)
        shown = pictures.get(conflict.path, {})
        items.append(
            {
                "path": conflict.path,
                "kind": kind,
                # The bible and the brief are the user's to approve, never the agent's.
                "agent": kind != "document",
                "blobs": str(index),
                "mine_titles": _titles(project, base, mine, conflict.path),
                "theirs_titles": _titles(project, base, theirs, conflict.path),
                "mine_record": _lock_entry(project, mine, conflict.path),
                "theirs_record": _lock_entry(project, theirs, conflict.path),
                "picks": conflict.picks or [],
                **{k: v for k, v in shown.items() if k.endswith("_picture")},
            }
        )
    who = team.first_name(theirs_name)
    data = {
        "id": conflict_tx.id,
        "state": "open",
        "theirs": theirs_name,
        "commit": theirs,
        "mine_commit": mine,
        "base": base,
        "summary": f"Settle {who}'s changes with yours",
        "items": items,
        "picks": [],
        "settle_tx": "",
        "message": "",
        "time": time.time(),
    }
    _save(project, data)
    return public(data)


def public(data: dict[str, Any]) -> dict[str, Any]:
    """What the app needs: the files, which ones the agent settles, the state."""
    if not data:
        return {}
    return {
        "id": data.get("id", ""),
        "state": data.get("state", ""),
        "summary": data.get("summary", ""),
        "theirs": data.get("theirs", ""),
        "settle_tx": data.get("settle_tx", ""),
        "message": data.get("message", ""),
        "picks": data.get("picks", []),
        "checks": data.get("checks", []),
        "files": [
            {"path": item["path"], "kind": item["kind"], "agent": item["agent"]}
            for item in data.get("items", [])
        ],
        "agent_files": sum(1 for item in data.get("items", []) if item["agent"]),
    }


def _blob(
    project: Path, data: dict[str, Any], item: dict[str, Any], side: str
) -> bytes | None:
    path = project / SETTLE_DIR / str(data.get("id", "")) / str(item["blobs"]) / side
    return path.read_bytes() if path.is_file() else None


def _as_text(blob: bytes | None) -> str | None:
    if blob is None or len(blob) > MAX_TEXT:
        return None
    try:
        return blob.decode("utf-8")
    except UnicodeDecodeError:
        return None


def _open(project: Path) -> dict[str, Any]:
    data = current(project)
    if not data or data.get("state") not in {"open", "settling"}:
        raise SettleError("No merge is waiting to be settled.")
    conflict = _conflict_tx(project, str(data.get("id", "")))
    if conflict is None:
        raise SettleError("The files were settled by hand already.")
    return data


def conflicts(project: Path) -> dict[str, Any]:
    """``team_conflicts``: base, mine and theirs per open file, for the agent."""
    project = _project(project)
    data = _open(project)
    items = []
    for item in data["items"]:
        if not item["agent"]:
            continue
        entry: dict[str, Any] = {
            "path": item["path"],
            "kind": item["kind"],
            "mine_titles": item["mine_titles"],
            "theirs_titles": item["theirs_titles"],
            "outcomes": (
                ["keep-mine", "keep-theirs", "replayed"]
                if item["kind"] == "binary"
                else ["keep-mine", "keep-theirs", "merged"]
            ),
        }
        if item["kind"] == "binary":
            for side in ("mine", "theirs"):
                blob = _blob(project, data, item, side)
                entry[f"{side}_size"] = len(blob) if blob is not None else -1
                entry[f"{side}_record"] = item.get(f"{side}_record")
        else:
            for side in ("base", "mine", "theirs"):
                text = _as_text(_blob(project, data, item, side))
                entry[side] = text
            if item["kind"] == "scene":
                # The node merge settled the rest; these properties both sides changed.
                entry["picks"] = item.get("picks", [])
                entry["choices"] = (
                    'merged may give "choices": {"<section>\\u001f<key>": "mine" | '
                    '"theirs"} instead of text; a pick left out keeps yours.'
                )
            if entry["mine"] is None or entry["theirs"] is None:
                entry["outcomes"] = ["keep-mine", "keep-theirs"]
                entry["note"] = "Too large or not text: keep one side."
        items.append(entry)
    kept = [i["path"] for i in data["items"] if not i["agent"]]
    return {
        "summary": data["summary"],
        "theirs": data["theirs"],
        "files": items,
        **(
            {"not_yours": kept, "why": "The user approves the look and brief."}
            if kept
            else {}
        ),
        "next": NEXT,
    }


def _conflict_tx(project: Path, identifier: str) -> FileTransaction | None:
    for tx in list_transactions(project):
        if tx.id == identifier and tx.state == "review":
            return tx
    return None


# --- Staging the agent's picks ---------------------------------------------------------


def _write(stage: Path, path: str, data: bytes | None) -> None:
    target = stage.joinpath(*PurePosixPath(path).parts)
    if data is None:
        target.unlink(missing_ok=True)
        return
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(data)


def _lock_follows(stage: Path, path: str, entry: dict[str, Any] | None) -> None:
    """``path``'s record in the staged lock becomes ``entry`` (the kept side's)."""
    lock = stage / team.LOCK_FILE
    if not lock.is_file():
        return
    from joinery.rebase import LOCK_HEAD, _block

    try:
        data = tomllib.loads(lock.read_text(encoding="utf-8"))
    except tomllib.TOMLDecodeError as exc:
        raise SettleError(f"joinery.lock can't be read: {exc}") from None
    assets = {
        str(e.get("path", "")): e for e in data.get("asset", []) if isinstance(e, dict)
    }
    if entry is None:
        assets.pop(path, None)
    else:
        assets[path] = entry
    text = LOCK_HEAD
    for name in sorted(assets):
        text += "\n" + _block("asset", assets[name])
    for extension in data.get("extensions", []):
        text += "\n" + _block("extensions", extension)
    tomllib.loads(text)
    lock.write_text(text, encoding="utf-8")


def _check(
    path: str, kind: str, result: bytes | None, stage: Path | None = None
) -> list[dict[str, Any]]:
    """The checks one settled file gets before the change is offered."""
    checks: list[dict[str, Any]] = []
    if result is None or kind == "binary":
        return checks
    text = result.decode("utf-8", "replace")
    left = [m.strip() for m in MARKERS if m in text]
    checks.append(
        {
            "name": f"No conflict markers left in {path}",
            "ok": not left,
            "detail": "" if not left else f"Still holds {left[0]!r}.",
        }
    )
    suffix = PurePosixPath(path).suffix.lower().lstrip(".")
    if suffix in SCENE_SUFFIXES:
        from joinery import scene_merge  # Late: only scenes need it.

        problem = scene_merge.check_text(text)
        checks.append(
            {
                "name": f"{PurePosixPath(path).name} reads as a Godot scene",
                "ok": not problem,
                "detail": problem,
            }
        )
        if not problem and stage is not None:
            loads, why = scene_merge.godot_loads(stage, path, text)
            if why != "no Godot":
                checks.append(
                    {
                        "name": f"Godot loads {PurePosixPath(path).name}",
                        "ok": loads,
                        "detail": why,
                    }
                )
    elif suffix in {"json", "toml"}:
        problem = ""
        try:
            json.loads(text) if suffix == "json" else tomllib.loads(text)
        except ValueError as exc:
            problem = str(exc)
        checks.append(
            {"name": f"{path} reads back", "ok": not problem, "detail": problem}
        )
    return checks


def _provenance(stage: Path, paths: set[str]) -> list[dict[str, Any]]:
    """Every settled asset keeps its record (the provenance gate on those files)."""
    if not (stage / team.LOCK_FILE).is_file():
        return []
    from joinery import lockfile
    from joinery.catalog import load_catalog

    errors = lockfile.check_assets(stage, load_catalog(), paths)
    return [
        {
            "name": "Every settled asset keeps its record",
            "ok": not errors,
            "detail": "; ".join(errors[:3]),
        }
    ]


def stage_picks(
    project: Path, stage: Path, picks: Sequence[dict[str, Any]]
) -> dict[str, Any]:
    """Write the agent's picks into ``stage``; the per-file entries and checks.

    Raises SettleError for picks that can't stand: a file not open, the bible or
    brief, a missing file, a blended binary, a replay with no tool work.
    """
    project = _project(project)
    data = _open(project)
    items = {item["path"]: item for item in data["items"]}
    wanted = {path for path, item in items.items() if item["agent"]}
    seen: dict[str, dict[str, Any]] = {}
    for pick in picks:
        if not isinstance(pick, dict):
            raise SettleError("Each pick is {path, outcome, reason, text?}.")
        path = str(pick.get("path", "")).removeprefix("res://")
        if path not in items:
            raise SettleError(f"{path or 'A pick'} isn't one of the files to settle.")
        if not items[path]["agent"]:
            raise SettleError(
                f"{path} is the user's to approve, never settled by an agent."
            )
        if path in seen:
            raise SettleError(f"{path} was picked twice.")
        seen[path] = pick
    missing = sorted(wanted - seen.keys())
    if missing:
        raise SettleError(f"Decide every file: {', '.join(missing)} has no pick.")
    files: list[dict[str, Any]] = []
    checks: list[dict[str, Any]] = []
    for path, pick in seen.items():
        item = items[path]
        outcome = str(pick.get("outcome", ""))
        reason = str(pick.get("reason", "")).strip()[:400]
        if outcome not in OUTCOMES:
            raise SettleError(f"{path}: outcome is one of {', '.join(OUTCOMES)}.")
        if not reason:
            raise SettleError(f"{path}: say in one line why.")
        mine = _blob(project, data, item, "mine")
        theirs = _blob(project, data, item, "theirs")
        binary = item["kind"] == "binary"
        result: bytes | None
        if outcome == "keep-mine":
            result = mine
        elif outcome == "keep-theirs":
            result = theirs
        elif outcome == "merged":
            if binary:
                raise SettleError(
                    f"{path} is a binary asset: never blended. Keep one side, or "
                    "replay the other side's recipe on it in its owning tool."
                )
            text = pick.get("text")
            choices = pick.get("choices")
            if (
                item["kind"] == "scene"
                and isinstance(choices, dict)
                and not isinstance(text, str)
            ):
                from joinery import scene_merge

                sides = [
                    (_blob(project, data, item, side) or b"").decode("utf-8", "replace")
                    for side in ("base", "mine", "theirs")
                ]
                choose: dict[tuple[str, str], str] = {}
                for key, side in choices.items():
                    section, _sep, prop = str(key).partition("\x1f")
                    if side not in {"mine", "theirs"} or not prop:
                        raise SettleError(f"{path}: each choice is mine or theirs.")
                    choose[(section, prop)] = side
                text = scene_merge.merge(sides[0], sides[1], sides[2], choose=choose).text
            if not isinstance(text, str):
                raise SettleError(f"{path}: give the whole merged text.")
            result = text.encode("utf-8")
        else:
            if not binary:
                raise SettleError(f"{path}: replayed is for binary assets.")
            staged = stage.joinpath(*PurePosixPath(path).parts)
            result = staged.read_bytes() if staged.is_file() else None
            if result is None or result in (mine, theirs):
                raise SettleError(
                    f"{path}: replay the other side's recipe on the kept version in its "
                    "owning tool first (its typed ops); the file is unchanged."
                )
        if outcome != "replayed":
            _write(stage, path, result)
        if binary and outcome in {"keep-mine", "keep-theirs"}:
            # The asset, its recipe and its record stay one unit (ADR 0100 §9).
            side = "mine" if outcome == "keep-mine" else "theirs"
            _lock_follows(stage, path, item.get(f"{side}_record"))
        entry: dict[str, Any] = {
            "path": path,
            "kind": item["kind"],
            "outcome": outcome,
            "reason": reason,
            **(
                {"choices": pick["choices"]}
                if item["kind"] == "scene" and isinstance(pick.get("choices"), dict)
                else {}
            ),
            **{k: v for k, v in item.items() if k.endswith("_picture")},
        }
        shown = team.picture(result, path)
        if shown is not None:
            image, suffix = shown
            target = (
                project
                / team.PICTURES
                / str(data["id"])
                / "result"
                / (PurePosixPath(path).stem + "." + suffix)
            )
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(image)
            entry["result_picture"] = str(target)
        files.append(entry)
        checks.extend(_check(path, item["kind"], result, stage))
    checks.extend(_provenance(stage, set(seen)))
    return {"files": files, "checks": checks}


def _team_json(data: dict[str, Any], staged: dict[str, Any]) -> dict[str, Any]:
    return {
        "kind": "settle",
        "conflict": data["id"],
        "theirs": data["theirs"],
        "commit": data.get("commit", ""),
        "files": staged["files"],
        "checks": staged["checks"],
        "kept_for_you": [i["path"] for i in data["items"] if not i["agent"]],
    }


def failed_checks(checks: Sequence[dict[str, Any]]) -> list[dict[str, Any]]:
    return [check for check in checks if not check.get("ok")]


def tool_settle(
    project: Path, tx: FileTransaction, picks: Sequence[dict[str, Any]]
) -> dict[str, Any]:
    """``team_settle`` in an agent's session: stage the picks in its change ``tx``.

    A failing check comes back to the agent as failed, with its output; the
    change is marked a settle only once its checks pass.
    """
    project = _project(project)
    data = _open(project)
    staged = stage_picks(project, tx.stage, picks)
    failing = failed_checks(staged["checks"])
    if failing:
        _update(project, state="settling", message=failing[0]["name"])
        return {
            "status": "failed",
            "checks": staged["checks"],
            "next": "Fix what failed and call team_settle again, or keep one side.",
        }
    atomic_json(tx.directory / team.CONFLICT_FILE, _team_json(data, staged))
    tx.note_tool("joinery")
    _update(
        project,
        state="settling",
        settle_tx=tx.id,
        picks=[
            {
                "path": f["path"],
                "outcome": f["outcome"],
                "reason": f["reason"],
                **({"choices": f["choices"]} if "choices" in f else {}),
            }
            for f in staged["files"]
        ],
    )
    return {
        "status": "staged",
        "files": [{k: f[k] for k in ("path", "outcome")} for f in staged["files"]],
        "checks": staged["checks"],
        "next": (
            f"Call submit_for_review with the summary “{data['summary']}”. Never "
            "commit, merge or push: the user accepts it in Review."
        ),
    }


def settle(project: Path, agent: AgentPicks | None) -> dict[str, Any]:
    """Ask ``agent`` for the picks and offer one pending change, or fall back.

    ``agent`` takes the ``team_conflicts`` payload and returns the picks; None
    (no agent connected), an exception or nothing back leaves the user the
    per-file choice with "Journeyman couldn't settle this: …".
    """
    project = _project(project)
    data = _open(project)
    if agent is None:
        return _manual(project, "no agent is connected")
    _update(project, state="settling", message="")
    try:
        picks = agent(conflicts(project))
    except Exception as exc:  # noqa: BLE001 - any agent failure falls back to the user
        return _manual(project, str(exc) or type(exc).__name__)
    if not picks:
        return _manual(project, "it stopped without settling")
    tx = FileTransaction(project)
    tx.note_tool("joinery")
    tx.begin(str(data["summary"]))
    try:
        staged = stage_picks(project, tx.stage, picks)
        failing = failed_checks(staged["checks"])
        if failing:
            tx.reject()
            detail = failing[0]["name"] + (
                f": {failing[0]['detail']}" if failing[0].get("detail") else ""
            )
            return _manual(
                project, f"a check failed ({detail})", checks=staged["checks"]
            )
        tx.review()
        atomic_json(tx.directory / team.CONFLICT_FILE, _team_json(data, staged))
    except SettleError as exc:
        if tx.state in {"staging", "review"}:
            tx.reject()
        return _manual(project, str(exc))
    except BaseException:
        if tx.state in {"staging", "review"}:
            tx.reject()
        raise
    saved = _update(
        project,
        state="offered",
        settle_tx=tx.id,
        picks=[
            {
                "path": f["path"],
                "outcome": f["outcome"],
                "reason": f["reason"],
                **({"choices": f["choices"]} if "choices" in f else {}),
            }
            for f in staged["files"]
        ],
        checks=staged["checks"],
    )
    return public(saved)


def _manual(
    project: Path, why: str, checks: Sequence[dict[str, Any]] = ()
) -> dict[str, Any]:
    saved = _update(
        project,
        state="manual",
        message=f"Journeyman couldn't settle this: {why}. Choose each file yourself.",
        checks=list(checks),
    )
    return public(saved)


def view(project: Path) -> dict[str, Any]:
    """The settle as it stands now, for the Team view (``team settle --json``)."""
    project = _project(project)
    data = current(project)
    if not data:
        return {}
    state = data.get("state")
    states = {tx.id: tx.state for tx in list_transactions(project)}
    if (
        state in {"open", "settling", "offered", "manual"}
        and states.get(str(data.get("id", ""))) != "review"
    ):
        # The per-file choice was made (or the settle accepted) elsewhere.
        data = _update(project, state="resolved", settle_tx="")
    elif state == "settling" and states.get(str(data.get("settle_tx", ""))) == "review":
        settle_tx = FileTransaction.load(project, str(data["settle_tx"]))
        info = team._read_json(settle_tx.directory / team.CONFLICT_FILE)
        if info.get("kind") == "settle":
            data = _update(project, state="offered", checks=info.get("checks", []))
    elif state == "offered" and states.get(str(data.get("settle_tx", ""))) != "review":
        data = _manual_by_user(project)
    return public(data)


def stop(project: Path, why: str = "") -> dict[str, Any]:
    """ "Stop and resolve myself" (or no agent to ask): the per-file choice, keeping
    any picks made so far. ``why`` is said to the user when it wasn't their stop."""
    project = _project(project)
    data = current(project)
    if not data:
        raise SettleError("No merge is waiting to be settled.")
    settle_tx = str(data.get("settle_tx", ""))
    for tx in list_transactions(project):
        if tx.id == settle_tx and tx.state in {"staging", "review"}:
            tx.reject()
    if why.strip():
        return _manual(project, why.strip()[:300])
    return _manual_by_user(project)


def _manual_by_user(project: Path) -> dict[str, Any]:
    saved = _update(project, state="manual", settle_tx="", message="")
    return public(saved)


def after_decision(project: Path, tx: FileTransaction, accepted: bool) -> None:
    """Team follow-ups of any decision. A discard releases the user's locks on its
    binaries. A decision on a settle change: Accept closes the conflict change (the merge
    is settled); Discard leaves it, and the per-file choice takes over."""
    info = team._read_json(tx.directory / team.CONFLICT_FILE)
    project = _project(project)
    if not accepted:
        # Discarded: the user's LFS locks on its binaries are released (ADR 0100 §8).
        binaries = [
            str(change.get("path", ""))
            for change in tx.changes
            if PurePosixPath(str(change.get("path", ""))).suffix.lower().lstrip(".")
            in team.BINARY_SUFFIXES
        ]
        if binaries:
            with contextlib.suppress(OSError, ValueError):
                team.unlock_mine(project, binaries)
    data = current(project)
    if info.get("kind") == "settle":
        if accepted:
            conflict = _conflict_tx(project, str(info.get("conflict", "")))
            if conflict is not None:
                conflict.reject()
            if data.get("id") == info.get("conflict"):
                _update(project, state="accepted", settle_tx=tx.id)
        elif data.get("id") == info.get("conflict"):
            _manual_by_user(project)
        return
    if info.get("kind") == "conflict" and data.get("id") == tx.id:
        # Settled by hand: whatever Journeyman was making for it is not needed.
        settle_tx = str(data.get("settle_tx", ""))
        for other in list_transactions(project):
            if other.id == settle_tx and other.state in {"staging", "review"}:
                with contextlib.suppress(OSError, ValueError):
                    other.reject()
        _update(project, state="resolved", settle_tx="")
