"""Project art direction is approved by content hash, never inferred from existence.

Two acts record an approval, both the user's: the Approve button in /art (or
`joinery bible --approve`), and making the project from the user's own answers.
A bible drafted from those answers counts as approved at creation, so art and
audio work can start at once. Any later change to the bible's bytes lapses the
approval and the user approves again with one click. Neither act is a model
tool: the gateway and registry have no approval operation.

The look the user is asked about is not always the one on disk: a change waiting
for review (or the turn's own stage) can carry an edited ``art/bible.md``, and the
asset gate judges the stage's bytes (``submission.approved_in``). :func:`pending`
finds that version, so /art shows and approves exactly the bytes the gate wants;
the record then keeps those bytes' hash too (``also``), and the change's bible is
approved once the user accepts it. A copy of every approved version is kept
(``.joinery/art-approved/<sha256>.md``) so the next review shows what changed.
A paired phone (Joinery Remote, ADR 0093) approves with the same record, naming
the device (``approved_via: remote:<device id>``).
"""

from __future__ import annotations

import datetime
import difflib
import hashlib
import json
import subprocess
from pathlib import Path
from typing import Any

from joinery.transactions import atomic_json


def fingerprint(project: Path) -> str:
    path = project / "art/bible.md"
    if not path.is_file():
        raise ValueError("The project has no look.")
    return hashlib.sha256(path.read_bytes()).hexdigest()


def approved(project: Path) -> bool:
    """The bible is approved as it is now, and no teammate's change to the bible
    or the brief waits for the local user (``team.pending_documents``)."""
    from joinery import team  # Late: team reads the timeline.

    if team.documents_waiting(project):
        return False
    return _bible_approved(project)


def owner(project: Path) -> Path:
    """The project a change's stage belongs to, or ``project`` itself.

    A stage (``<project>/.joinery/transactions/<id>/stage``) copies the project
    without ``.joinery``, so the approval record lives only in its owner. The
    registry reads a turn's change through its stage once the change has begun.
    """
    parts = project.parts
    if (
        len(parts) >= 4
        and parts[-1] == "stage"
        and parts[-3] == "transactions"
        and parts[-4] == ".joinery"
    ):
        return project.parents[3]
    return project


RECORD = ".joinery/art-approval.json"
#: Copies of the approved versions, by hash, for the next review's diff.
COPIES = ".joinery/art-approved"
#: How many other approved versions (a change's bible) the record keeps.
ALSO_KEPT = 8


def record(project: Path) -> dict[str, Any]:
    """The approval record of ``project`` (its owner's, for a stage); {} if none."""
    try:
        data = json.loads((owner(project) / RECORD).read_text())
    except (OSError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def approved_hashes(project: Path) -> set[str]:
    """Every bible version the user approved and that still counts: the project's
    own, and the versions a waiting change carries that the user approved."""
    data = record(project)
    if not data.get("approved_by"):
        return set()
    found = {str(data.get("bible_sha256") or "")}
    also = data.get("also")
    if isinstance(also, list):
        found |= {str(h) for h in also if isinstance(h, str)}
    return {h for h in found if h}


def _bible_approved(project: Path) -> bool:
    try:
        return fingerprint(project) in approved_hashes(project)
    except (OSError, ValueError):
        return False


def approved_bytes(project: Path, digest: str) -> bool:
    """Whether the bible with hash ``digest`` is approved for ``project`` and no
    teammate's change to the bible or brief waits for the user."""
    from joinery import team  # Late: team reads the timeline.

    if team.documents_waiting(owner(project)):
        return False
    return digest in approved_hashes(project)


def status(project: Path) -> dict[str, str]:
    """The bible's approval at a glance, for the editor's Review tab.

    ``state`` is "missing" (no bible), "needs_approval" or "approved"; an
    approved bible also says ``by``: "creation" when it was drafted from the
    user's answers as the project was made, otherwise "you". A bible a
    teammate changed needs this user's approval again: ``by_teammate`` names who.
    """
    from joinery import team  # Late: team reads the timeline.

    if not (project / "art/bible.md").is_file():
        return {"state": "missing"}
    changed = next(
        (d for d in team.pending_documents(project) if d["path"] == team.BIBLE), None
    )
    if changed is not None:
        # A teammate changed it: approved again by this user, not by the file.
        return {
            "state": "needs_approval",
            "by_teammate": str(changed.get("author", "")),
        }
    data = record(project)
    if not _bible_approved(project):
        # Never approved, or approved for other bytes (an older hash: edited since).
        return {"state": "needs_approval", "reason": "edited" if data else "never"}
    waiting = pending(project)
    if waiting is not None:
        # The file on disk is approved, but a change waiting for review (or the turn
        # working now) edits it: the asset gate judges that version.
        return {
            "state": "needs_approval",
            "reason": "change",
            "transaction_id": str(waiting["transaction_id"]),
        }
    by = "creation" if data.get("approved_by") == AT_CREATION else "you"
    via = str(data.get("approved_via") or "")
    shown: dict[str, str] = {"state": "approved", "by": by}
    if via.startswith("remote:") and data.get("approved_from"):
        shown["from"] = str(data["approved_from"])
    return shown


def pending(project: Path) -> dict[str, Any] | None:
    """The newest bible a change still in progress or waiting for review carries,
    when it differs from the file on disk and isn't approved: {transaction_id,
    summary, sha256, path}. None when there is none."""
    from joinery.transactions import TRANSACTIONS, peek_state  # Late: imports us.

    root = owner(project)
    try:
        current = fingerprint(root)
    except (OSError, ValueError):
        current = ""
    approved_now = approved_hashes(root)
    best: tuple[float, dict[str, Any]] | None = None
    for journal in (root / TRANSACTIONS).glob("*/journal.json"):
        if peek_state(journal) not in {"staging", "review"}:
            continue
        bible = journal.parent / "stage" / "art/bible.md"
        try:
            digest = hashlib.sha256(bible.read_bytes()).hexdigest()
            data = json.loads(journal.read_text())
        except (OSError, ValueError):
            continue
        if digest in {current, *approved_now}:
            continue
        when = float(data.get("created") or 0) if isinstance(data, dict) else 0.0
        found = {
            "transaction_id": journal.parent.name,
            "summary": str(data.get("summary") or "") if isinstance(data, dict) else "",
            "sha256": digest,
            "path": bible,
        }
        if best is None or when > best[0]:
            best = (when, found)
    return best[1] if best else None


def approved_text(project: Path) -> str | None:
    """The text of the version approved last (the record's own hash): the copy kept
    when it was approved, else the version in git history with that hash, else None."""
    digest = str(record(project).get("bible_sha256") or "")
    if not digest:
        return None
    root = owner(project)
    copy = root / COPIES / f"{digest}.md"
    try:
        data = copy.read_bytes()
        if hashlib.sha256(data).hexdigest() == digest:
            return data.decode()
    except (OSError, UnicodeDecodeError):
        pass
    return _from_history(root, digest)


def _from_history(project: Path, digest: str) -> str | None:
    """The bible's text at the last commit whose bytes hash to ``digest``."""
    try:
        listed = subprocess.run(
            [
                "git",
                "-C",
                str(project),
                "log",
                "--format=%H",
                "-n",
                "50",
                "--",
                "art/bible.md",
            ],
            capture_output=True,
            timeout=10,
            check=False,
        )
        for commit in listed.stdout.decode().split():
            shown = subprocess.run(
                ["git", "-C", str(project), "show", f"{commit}:art/bible.md"],
                capture_output=True,
                timeout=10,
                check=False,
            )
            if (
                shown.returncode == 0
                and hashlib.sha256(shown.stdout).hexdigest() == digest
            ):
                return shown.stdout.decode()
    except (OSError, subprocess.SubprocessError, UnicodeDecodeError):
        return None
    return None


#: The most diff lines a review carries (the whole text is shown below it anyway).
DIFF_LINES = 400


def diff(before: str | None, after: str) -> dict[str, Any]:
    """What changed from the approved text to ``after``, for the review: ``lines``
    as [op, text] ("+" added, "-" removed, " " context, "@" a gap), with counts.
    ``known`` is False when no approved text is known (nothing approved before, or
    an old approval whose version wasn't kept): every line is then new to review."""
    if before is None:
        return {
            "known": False,
            "added": len(after.splitlines()),
            "removed": 0,
            "lines": [],
        }
    lines: list[list[str]] = []
    added = removed = 0
    for line in difflib.unified_diff(
        before.splitlines(), after.splitlines(), lineterm="", n=2
    ):
        if line.startswith(("---", "+++")):
            continue
        if line.startswith("@@"):
            lines.append(["@", ""])
        elif line.startswith("+"):
            added += 1
            lines.append(["+", line[1:]])
        elif line.startswith("-"):
            removed += 1
            lines.append(["-", line[1:]])
        else:
            lines.append([" ", line[1:]])
    return {
        "known": True,
        "added": added,
        "removed": removed,
        "lines": lines[:DIFF_LINES],
        "cut": len(lines) > DIFF_LINES,
    }


def review(project: Path) -> dict[str, Any]:
    """Bind the approval button to precisely the content displayed to the user.

    The content is the version the asset gate judges: a waiting change's edited
    bible when there is one (``source: "change"``), else the file on disk. It
    carries why it waits (``reason``), who approved last, and what changed since
    (``diff``)."""
    waiting = pending(project)
    path = Path(waiting["path"]) if waiting else project / "art/bible.md"
    content = path.read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    text = content.decode()
    state = status(project)
    data = record(project)
    event: dict[str, Any] = {
        "kind": "art_review",
        "text": text,
        "sha256": digest,
        "approved": waiting is None and approved(project),
        "source": "change" if waiting else "project",
        "reason": "change" if waiting else str(state.get("reason", "")),
        "approved_by": str(data.get("approved_by") or ""),
        "approved_from": str(data.get("approved_from") or ""),
    }
    if state.get("by_teammate"):
        event["reason"] = "teammate"
        event["by_teammate"] = state["by_teammate"]
    if waiting:
        event["transaction_id"] = waiting["transaction_id"]
        event["summary"] = waiting["summary"]
    event["diff"] = (
        diff(approved_text(project), text)
        if not event["approved"]
        else {"known": True, "added": 0, "removed": 0, "lines": []}
    )
    return event


def approved_on(project: Path) -> str:
    """The day the bible was last approved (ISO date, local time), or "" when unknown."""
    try:
        stamp = (project / ".joinery/art-approval.json").stat().st_mtime
    except OSError:
        return ""
    return datetime.date.fromtimestamp(stamp).isoformat()


def approve(
    project: Path,
    approved_by: str,
    expected_sha256: str = "",
    *,
    allow_open: bool = False,
    via: str = "",
    device: str = "",
) -> None:
    """Called only by an explicit user approval action, not a model tool.

    ``allow_open`` lets a bible with sections still to fill be approved: project
    creation, and the user's own Approve in /art when they chose to approve it
    with sections still open (the sheet lists them). Template placeholders are
    never approved. ``expected_sha256`` binds the approval to the version shown:
    the file on disk, or the bible a waiting change carries (:func:`pending`).
    ``via``/``device``: a paired phone's approval (``remote:<id>``, its name).
    """
    if not approved_by.strip():
        raise ValueError("Identify the person approving the art direction.")
    waiting = pending(project)
    content = (project / "art/bible.md").read_bytes()
    digest = hashlib.sha256(content).hexdigest()
    staged = (
        waiting is not None
        and expected_sha256 == waiting["sha256"]
        and expected_sha256 != digest
    )
    if staged:
        assert waiting is not None
        content = Path(waiting["path"]).read_bytes()
        digest = hashlib.sha256(content).hexdigest()
    if expected_sha256 and expected_sha256 != digest:
        raise ValueError(
            "The look changed while being reviewed. Open its current version before approving."
        )
    text = content.decode()
    if "{{" in text or (not allow_open and "Not set yet" in text):
        from joinery.bible_lint import completeness, fill_hint

        look = completeness(project)
        missing = ", ".join(look["missing"])
        raise ValueError(
            "Finish the art direction before approving it"
            + (f" (still to fill: {missing})" if missing else "")
            + ". "
            + fill_hint(project)
        )
    previous = record(project)
    also = [
        str(h)
        for h in (previous.get("also") or [])
        if isinstance(h, str) and h != digest
    ]
    if staged:
        # The change's bible: approved as shown, on disk once the change is accepted.
        # The file on disk keeps its own approval.
        entry = {k: v for k, v in previous.items() if k != "also"}
        if not entry.get("approved_by"):
            entry = {
                "version": 1,
                "bible_sha256": "",
                "approved_by": approved_by.strip(),
            }
        also = [*also, digest][-ALSO_KEPT:]
    else:
        entry = {
            "version": 1,
            "bible_sha256": digest,
            "approved_by": approved_by.strip(),
        }
        if via:
            entry["approved_via"] = via
            entry["approved_from"] = device.strip()
    if also:
        entry["also"] = also
    _keep_copy(project, digest, content)
    atomic_json(project / RECORD, entry)
    from joinery import team  # Late: team reads the timeline.

    # A teammate's change to the bible is now approved by this user too.
    team.clear_document(project, team.BIBLE)


#: Who keeps a look edit the art gate stopped (``keep_look_edit``).
LOOK_EDIT_HELD_BY = "the art gate"
#: The summary of that kept change.
LOOK_EDIT_SUMMARY = (
    "Journeyman's edit to the look (art/bible.md), waiting for your approval"
)
#: What the gate says when it kept the agent's edit to the look.
LOOK_EDIT_MESSAGE = (
    "Journeyman's change edits the look, so it needs your approval first. "
    "Review the new look: Approve and keep it, then the request picks up again."
)


def keep_look_edit(project: Path, stage: Path) -> str:
    """The art gate stopped a change that edits the look: keep that edit (and only
    it) as its own change waiting for review, so the user can see and approve the
    exact bytes the gate judged instead of losing them with the dropped change.
    Returns the kept change's id, or "" when the stage doesn't edit the look."""
    from joinery.transactions import FileTransaction  # Late: heavy.

    staged = stage / "art/bible.md"
    current = project / "art/bible.md"
    try:
        content = staged.read_bytes()
        if current.is_file() and current.read_bytes() == content:
            return ""
    except OSError:
        return ""
    tx = FileTransaction(project)
    tx.note_tool("joinery")
    tx.begin(LOOK_EDIT_SUMMARY)
    try:
        target = tx.stage / "art/bible.md"
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)
        tx.review()
        tx.hold(LOOK_EDIT_HELD_BY)
    except BaseException:
        if tx.state in {"staging", "review"}:
            tx.reject()
        raise
    return tx.id


def kept_look_edit(project: Path, transaction_id: str) -> Any:
    """The change ``keep_look_edit`` made, still waiting, or None: a held change
    that only edits art/bible.md."""
    from joinery.transactions import HELD, FileTransaction  # Late: heavy.

    try:
        tx = FileTransaction.load(project, transaction_id)
        held = json.loads((tx.directory / HELD).read_text())
    except (OSError, ValueError, KeyError, TypeError):
        return None
    paths = {str(c.get("path")) for c in tx.changes}
    if tx.state != "review" or paths != {"art/bible.md"}:
        return None
    if not isinstance(held, dict) or held.get("by") != LOOK_EDIT_HELD_BY:
        return None
    return tx


def _keep_copy(project: Path, digest: str, content: bytes) -> None:
    """Keep the approved bytes for the next review's diff (best effort)."""
    folder = project / COPIES
    try:
        folder.mkdir(parents=True, exist_ok=True)
        (folder / f"{digest}.md").write_bytes(content)
        kept = sorted(folder.glob("*.md"), key=lambda p: p.stat().st_mtime)
        for old in kept[: max(0, len(kept) - ALSO_KEPT - 1)]:
            old.unlink(missing_ok=True)
    except OSError:
        pass


#: Who approved a bible drafted from the user's answers when the project was made.
AT_CREATION = "user (at project creation)"
#: What the user is told when that happens.
APPROVED_AT_CREATION = (
    "Wrote the look from your answers. It counts as approved, so art and "
    "audio work can start. Fill in any open sections in /art; if it changes later, "
    "approve it again there."
)
#: The same, when the user skipped every question and the preset filled it.
APPROVED_FROM_PRESET = (
    "Wrote the look from the starting point (no answers were given). It counts "
    "as approved, so art and audio work can start. Fill in the open sections in "
    "/art; if it changes later, approve it again there."
)


#: What setup says when an agent ran it: the look is drafted, not approved.
DRAFTED_BY_AGENT = (
    "Wrote a draft of the look. An agent ran this setup, so the look isn't "
    "approved: agents never approve. Review it and click Approve in /art before "
    "art and audio work."
)
#: What setup says when the drafted look still needs the user's approval.
DRAFTED = "Wrote a draft of the look. Finish and approve it before asset work."


def drafted_note() -> str:
    """Why a bible drafted at creation was left unapproved."""
    from joinery.agents import running_agent

    return DRAFTED_BY_AGENT if running_agent() else DRAFTED


def approve_at_creation(project: Path) -> bool:
    """Approve the bible drafted when the project is made.

    Called only by project setup right after it writes the bible, never by a
    model tool. Records what the Approve button records. Sections the user
    skipped stay open to fill in later; the bible counts as approved as drafted
    (the user's decision, 2026-11-10). Returns whether it is approved.

    Only when the user runs setup: answers an agent passes (an answers file and
    `joinery game apply`, or `joinery bible`) are the agent's words, and agents
    never approve (agents.running_agent, the hook's own signals). The bible is
    then left drafted for the user's Approve in /art.
    """
    from joinery.agents import running_agent

    if running_agent():
        return False
    try:
        approve(project, AT_CREATION, allow_open=True)
    except (OSError, ValueError):
        return False
    return True
