"""`joinery edit`: the user's own edit of a text file, saved as a change.

    joinery edit save --project P --path F [--expect SHA256]   # new text on stdin
    joinery edit save --project P --path F --create            # a file that isn't there yet
    joinery edit save --project P --path F --summary S         # the Timeline's words for it
    joinery edit check --project P --path F                    # Godot's check of it

The desktop app's Files view lets the user edit code and other text files by hand.
Saving goes through the change system like everything else: the edit becomes a
transaction titled "You edited <path>", accepted at once because the user made it
themselves, so it lands on the Timeline and can be reverted like any change.

Only the user saves this way. An agent edits through its own reviewed tools, so an
agent's shell is refused here (``agents.running_agent``) and by the hook
(``policy.user_only_violation``). ``--expect`` is the file's hash when the editor
opened it: a file changed on disk since then is refused with ``"conflict": true``,
never overwritten. ``--create`` lets the save make a file that doesn't exist yet
(the app's Export tab writes the first ``export_presets.cfg`` this way); a file
that appeared meanwhile is a conflict too.

``check`` asks Godot about the saved file in the offline worker (``write_check``,
never on the host: a project's ``@tool`` scripts run when Godot opens it). It never
blocks a save; when the worker isn't available it says the file wasn't checked.
"""

from __future__ import annotations

import argparse
import asyncio
import hashlib
import json
import sys
from pathlib import Path, PurePosixPath
from typing import Any

from joinery.transactions import EXCLUDED, FileTransaction, transactions_in

#: The most a hand edit may be: the Files view edits text, not data dumps.
MAX_BYTES = 8 * 1024 * 1024
#: Files Joinery or Godot write themselves: shown, never edited by hand.
GENERATED_SUFFIXES = (".import", ".uid")
GENERATED_NAMES = frozenset({"joinery.lock"})
AGENT_REFUSAL = (
    "Only the user edits files by hand, in the Files view. An agent changes files "
    "with its own tools, as a change the user reviews."
)


class EditError(ValueError):
    """A save that was refused; ``conflict`` when the file changed on disk."""

    def __init__(self, message: str, *, conflict: bool = False) -> None:
        super().__init__(message)
        self.conflict = conflict


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def editable_reason(path: str) -> str:
    """Why ``path`` can't be edited by hand ("" when it can)."""
    pure = PurePosixPath(path)
    if not path or pure.is_absolute() or ".." in pure.parts:
        return f"{path} isn't in the project."
    if pure.parts[0] in EXCLUDED:
        return (
            f"{pure.parts[0]}/ is Joinery's and Godot's own; it isn't edited by hand."
        )
    if pure.name in GENERATED_NAMES or pure.name.endswith(GENERATED_SUFFIXES):
        return f"{pure.name} is written by Joinery or Godot; it isn't edited by hand."
    return ""


def _target(project: Path, path: str, *, create: bool = False) -> Path:
    reason = editable_reason(path)
    if reason:
        raise EditError(reason)
    target = project / path
    missing = create and not target.exists() and not target.is_symlink()
    if not missing and (target.is_symlink() or not target.is_file()):
        raise EditError(f"{path} isn't a file in the project.")
    if not target.resolve().is_relative_to(project):
        raise EditError(f"{path} isn't in the project.")
    return target


def pending_changes(project: Path, path: str) -> list[dict[str, str]]:
    """Changes waiting for review that touch ``path``: saving now makes them stale."""
    found = []
    for tx in transactions_in(project, "review"):
        if any(c.get("path") == path for c in tx.changes):
            found.append({"id": tx.id, "summary": tx.summary})
    return found


def save(
    project: Path,
    path: str,
    content: bytes,
    expect: str = "",
    *,
    by_agent: str = "",
    create: bool = False,
    summary: str = "",
) -> dict[str, Any]:
    """Save the user's new text of ``path`` as an accepted change.

    Returns the change's id and summary, the file's new hash, and the changes waiting
    for review that touch the same file. Raises :class:`EditError` when it is refused.
    With ``create`` a file that isn't there yet is made (an empty ``expect`` then
    means "still not there": one that appeared meanwhile is a conflict).
    ``summary`` is what the Timeline calls the change ("You moved Grill along X in
    game/yard.tscn", from the scene view); one line, at most 160 characters.
    """
    if by_agent:
        raise EditError(AGENT_REFUSAL)
    project = project.resolve()
    if not (project / "project.godot").is_file():
        raise EditError(f"{project} is not a Godot project.")
    target = _target(project, path, create=create)
    if len(content) > MAX_BYTES:
        raise EditError(f"{path} is too big to save from the Files view.")
    exists = target.is_file()
    current = target.read_bytes() if exists else b""
    if expect and (not exists or sha256_bytes(current) != expect):
        raise EditError(f"{path} changed on disk since you opened it.", conflict=True)
    if create and exists and not expect:
        raise EditError(f"{path} appeared on disk meanwhile.", conflict=True)
    pending = pending_changes(project, path)
    if exists and current == content:
        return {"unchanged": True, "sha256": sha256_bytes(current), "pending": pending}
    tx = FileTransaction(project)
    tx.note_tool("code")
    tx.begin(_summary(summary) or f"You edited {path}")
    try:
        staged = tx.stage / path
        staged.parent.mkdir(parents=True, exist_ok=True)
        # Write in place: the stage's clone keeps the file's mode.
        staged.write_bytes(content)
        tx.review()
        changes = tx.accept()
    except BaseException:
        if tx.state in {"staging", "review"}:
            tx.reject()
        raise
    return {
        "transaction_id": tx.id,
        "summary": tx.summary,
        "state": tx.state,
        "sha256": sha256_bytes(content),
        "changes": [c["path"] for c in changes],
        "pending": pending,
    }


def _summary(text: str) -> str:
    """One line of the caller's words for the change, cut to 160 characters."""
    line = " ".join(text.split())
    return line if len(line) <= 160 else line[:159].rstrip() + "…"


def check(project: Path, path: str) -> dict[str, Any]:
    """Godot's problems in the saved ``path`` (GDScript, shaders, scenes' built-in
    scripts), from the offline worker. ``checked`` is false when it couldn't run."""
    from joinery import write_check

    project = project.resolve()
    if not write_check.checked(path):
        return {
            "checked": False,
            "problems": [],
            "note": "Godot doesn't check this kind of file.",
        }
    target = _target(project, path)
    text = target.read_text(encoding="utf-8", errors="replace")

    async def run() -> write_check.Outcome:
        checker = write_check.WriteCheck(project)
        try:
            return await checker.check(path, None, text)
        finally:
            await checker.close()

    try:
        outcome = asyncio.run(run())
    except Exception as error:  # noqa: BLE001 - a check never fails the save
        return {
            "checked": False,
            "problems": [],
            "note": str(error) or type(error).__name__,
        }
    return {
        "checked": bool(outcome.backend),
        "backend": outcome.backend,
        "note": outcome.note,
        "problems": [
            {"line": d.line, "severity": d.severity, "message": d.message}
            for d in outcome.new
        ],
    }


def add_arguments(parser: argparse.ArgumentParser) -> None:
    parser.add_argument("action", choices=["save", "check"])
    parser.add_argument("--project", type=Path, required=True)
    parser.add_argument("--path", required=True, help="the file, from the project root")
    parser.add_argument(
        "--expect", default="", help="save: the file's sha256 when it was opened"
    )
    parser.add_argument(
        "--create",
        action="store_true",
        help="save: make the file when it isn't there yet",
    )
    parser.add_argument(
        "--summary", default="", help="save: what the Timeline calls the change"
    )


def main(args: argparse.Namespace) -> int:
    from joinery.agents import running_agent

    path = str(args.path).removeprefix("res://")
    try:
        if args.action == "check":
            print(json.dumps(check(args.project, path)))
            return 0
        content = sys.stdin.buffer.read(MAX_BYTES + 1)
        data = save(
            args.project,
            path,
            content,
            args.expect,
            by_agent=running_agent(),
            create=args.create,
            summary=args.summary,
        )
    except EditError as error:
        print(json.dumps({"error": str(error), "conflict": error.conflict}))
        return 1
    print(json.dumps(data))
    return 0
