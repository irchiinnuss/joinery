"""Files under art/ or audio/ with no recorded origin, and the user's own record of them.

The asset gate (``lockfile.check_assets``) refuses to save any model while a file
under art/ or audio/ has no ``joinery.lock`` entry: no recipe made it, so only the
user can say where it came from (``gateway.origin_blocker``). Before this module the
only ways were /setup, which copies a picked file in as a new reference and leaves
the one already in art/ unrecorded, or moving the file out of art/.

Here the user records the files that are already there, in place, as their own
import (``origin: human-import``, CLAUDE.md Rule Zero): either as references (never
shipped, like /setup's) or as their own files, with an optional note on where they
really came from ("made with Gemini", "from my sketchbook"). The record is a change
accepted at once, like a hand edit (``joinery.user_edit``), so it lands on the
Timeline and can be reverted.

Only the user does this: the desktop app's "Record where they came from", a paired
phone with the decide scope (Joinery Remote, ADR 0093), or ``joinery origin record``
in their own terminal. An agent's shell is refused here (``agents.running_agent``)
and by the hook (``policy.user_only_violation``); no model tool records an origin.
The list the user confirmed is bound by its hash (``expected``), so a file that
appeared, vanished or changed since is never recorded unseen.
"""

from __future__ import annotations

import hashlib
from pathlib import Path, PurePosixPath
from typing import Any

from joinery.lockfile import (
    HumanImport,
    asset_files,
    read_assets,
    record_imports,
)

#: What a record of only some of the listed files binds to (not the whole list's hash).
SUBSET = "subset"
#: The most files one record takes (and one listing shows).
MAX_FILES = 1000
#: The longest note kept.
MAX_NOTE = 300
#: What the lock says of a file recorded as a reference: never shipped.
REFERENCE_LICENCE = "reference only, not shipped"
#: What the lock says of a file recorded as the user's own.
OWN_LICENCE = "the user's own (recorded in place)"
AGENT_REFUSAL = (
    "Only the user records where a file came from: in the app (Record where they "
    "came from), from their paired phone, or `joinery origin record` in their own "
    "terminal. Tell the user which files have no recorded origin."
)


def unrecorded(project: Path) -> list[str]:
    """Asset files on disk with no ``joinery.lock`` entry, sorted."""
    try:
        locked = {entry.path for entry in read_assets(project)}
    except ValueError:
        locked = set()
    return sorted(asset_files(project) - locked)


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


def fingerprint(project: Path, paths: list[str]) -> str:
    """One hash over ``paths`` and their bytes: what the user was shown."""
    lines = []
    for rel in sorted(set(paths)):
        try:
            lines.append(f"{rel}\0{_sha256(project / rel)}\n")
        except OSError:
            lines.append(f"{rel}\0missing\n")
    return hashlib.sha256("".join(lines).encode()).hexdigest()


def listing(project: Path) -> dict[str, Any]:
    """The files with no recorded origin, for the app and a phone: path, size and
    folder, with the hash that binds a record to exactly this list."""
    files = unrecorded(project)
    shown = files[:MAX_FILES]
    rows = []
    for rel in shown:
        try:
            size = (project / rel).stat().st_size
        except OSError:
            size = 0
        rows.append(
            {
                "path": rel,
                "bytes": size,
                "folder": str(PurePosixPath(rel).parent),
            }
        )
    return {
        "kind": "origin_review",
        "files": rows,
        "count": len(files),
        "cut": len(files) > len(shown),
        "sha256": fingerprint(project, shown),
    }


def record(
    project: Path,
    paths: list[str],
    by: str,
    *,
    note: str = "",
    reference: bool = True,
    expected: str = "",
    by_agent: str = "",
) -> dict[str, Any]:
    """Record ``paths`` (files with no recorded origin) as the user's own import, as
    one change accepted at once. ``expected`` is :func:`fingerprint` of the list the
    user confirmed. Returns the change and what was recorded; raises ValueError."""
    if by_agent:
        raise ValueError(AGENT_REFUSAL)
    if not by.strip():
        raise ValueError("Say who records where the files came from.")
    chosen = sorted({str(p) for p in paths})
    if not chosen:
        raise ValueError("Choose the files to record.")
    if len(chosen) > MAX_FILES:
        raise ValueError(f"Record at most {MAX_FILES} files at once.")
    open_now = set(unrecorded(project))
    stray = [p for p in chosen if p not in open_now]
    if stray:
        raise ValueError(
            f"{stray[0]} isn't a file without a recorded origin any more. "
            "Look at the list again."
        )
    # "subset": the user chose some of the files shown, not the whole list; each one is
    # still checked to be without a recorded origin now (above).
    if expected and expected != SUBSET and fingerprint(project, chosen) != expected:
        raise ValueError(
            "The files changed since you looked at them. Look at the list again."
        )
    note = " ".join(note.split())[:MAX_NOTE]
    from joinery.transactions import FileTransaction  # Late: heavy.

    count = len(chosen)
    tx = FileTransaction(project)
    tx.note_tool("joinery")
    tx.begin(
        f"You recorded where {count} file{'s' if count != 1 else ''} came from"
        + (" (references)" if reference else "")
    )
    try:
        added = record_imports(
            tx.stage,
            [
                HumanImport(
                    path=rel,
                    sha256=_sha256(project / rel),
                    origin="human-import",
                    imported_by=by.strip(),
                    licence=REFERENCE_LICENCE if reference else OWN_LICENCE,
                    note=note,
                )
                for rel in chosen
            ],
        )
        tx.review()
        tx.accept()
    except BaseException:
        if tx.state in {"staging", "review"}:
            tx.reject()
        raise
    return {
        "kind": "origin_recorded",
        "transaction_id": tx.id,
        "recorded": added,
        "paths": chosen,
        "reference": reference,
        "left": len(unrecorded(project)),
    }
