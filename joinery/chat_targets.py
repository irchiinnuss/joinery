"""What a prompt's chips say beyond their dicts: picked lines and named changes.

The chips (``Prompt.target_context``) reach the agent verbatim under "Selection:".
Two kinds carry keys the Godot addon never sent, and this module makes them useful
to the turn. Every agent's turn goes through the same core (ADR 0006).

- A chip with ``lines`` ("328-343") on a ``resource`` (res://) quotes those lines,
  numbered. A chip that also names a change (``transaction_id``: a hunk of its diff)
  quotes them from that change's staged copy while the change waits for review.
- A chip with ``transaction_id`` names a change: its state, summary and files.

Both are per turn and bounded. A chip that names nothing readable is skipped
quietly: the request is never refused because of a chip.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from pathlib import Path

#: Lines quoted per chip, and in all.
MAX_LINES = 200
MAX_TOTAL = 400
MAX_FILES = 12

_LINES = re.compile(r"^\s*(\d+)\s*(?:-\s*(\d+))?\s*$")
_TX = re.compile(r"^[0-9a-f]{32}$")


def paths(targets: Iterable[Mapping[str, str]]) -> list[str]:
    """The paths the chips name, for the nearby files and scoped rules: each id, then
    resource and source. A res:// id loses its line range (":328-343") and part
    ("#object=…"); a change chip's id ("change:…", "commit:…") names no file."""
    found: list[str] = []
    for entry in targets:
        ident = str(entry.get("id", ""))
        if ident.startswith("res://"):
            found.append(re.sub(r":\d+(?:-\d+)?$", "", ident.split("#", 1)[0]))
        elif not ident.startswith(("change:", "commit:")):
            found.append(ident)
        found.extend(str(entry.get(key, "")) for key in ("resource", "source"))
    return [p for p in found if p]


def _inside(project: Path, resource: str) -> Path | None:
    """A res:// (or project-relative) path as a file inside the project, else None."""
    rel = resource.removeprefix("res://").lstrip("/")
    if not rel or "://" in rel:
        return None
    root = project.resolve()
    try:
        full = (root / rel).resolve()
    except OSError:
        return None
    return full if full.is_relative_to(root) and full.is_file() else None


def _span(text: str) -> tuple[int, int] | None:
    found = _LINES.match(text)
    if not found:
        return None
    start = int(found.group(1))
    end = int(found.group(2) or start)
    if start < 1 or end < 1:
        return None
    return (start, end) if start <= end else (end, start)


def _staged(project: Path, tx_id: str, rel: str) -> Path | None:
    """The change's staged copy of a file while it waits for review."""
    from joinery.transactions import FileTransaction

    try:
        tx = FileTransaction.load(project, tx_id)
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if tx.state != "review":
        return None
    staged = _inside(tx.stage, rel)
    return staged


def picked_lines(project: Path, targets: Iterable[Mapping[str, str]]) -> str:
    """The lines the user picked, quoted and numbered ("" when none can be read)."""
    blocks: list[str] = []
    left = MAX_TOTAL
    for entry in targets:
        span = _span(str(entry.get("lines", "")))
        resource = str(entry.get("resource", ""))
        if span is None or not resource or left <= 0:
            continue
        rel = resource.removeprefix("res://").lstrip("/")
        tx_id = str(entry.get("transaction_id", ""))
        where = ""
        path = _staged(project, tx_id, rel) if _TX.match(tx_id) else None
        if path is not None:
            where = f" (as change {tx_id[:7]} would leave it)"
        else:
            path = _inside(project, resource)
        if path is None:
            continue
        try:
            text = path.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            continue
        start, end = span
        end = min(end, len(text), start + MAX_LINES - 1, start + left - 1)
        if start > len(text) or end < start:
            continue
        width = len(str(end))
        body = "\n".join(f"{n:>{width}}| {text[n - 1]}" for n in range(start, end + 1))
        cut = "" if end >= span[1] else f"\n(cut at line {end} of {span[1]})"
        blocks.append(f"res://{rel}:{start}-{end}{where}\n{body}{cut}")
        left -= end - start + 1
    return "Lines the user picked:\n" + "\n\n".join(blocks) if blocks else ""


def named_changes(project: Path, targets: Iterable[Mapping[str, str]]) -> str:
    """The changes the chips name: state, summary and files ("" when none)."""
    from joinery.transactions import FileTransaction

    lines: list[str] = []
    seen: set[str] = set()
    for entry in targets:
        tx_id = str(entry.get("transaction_id", ""))
        if not _TX.match(tx_id) or tx_id in seen:
            continue
        seen.add(tx_id)
        try:
            tx = FileTransaction.load(project, tx_id)
        except (OSError, ValueError, KeyError, TypeError):
            continue
        files = [str(c.get("path", "")) for c in tx.changes if c.get("path")]
        shown = ", ".join(files[:MAX_FILES]) + (
            f" and {len(files) - MAX_FILES} more" if len(files) > MAX_FILES else ""
        )
        state = "waiting for review" if tx.state == "review" else tx.state
        lines.append(
            f"- {tx_id[:7]} ({state}): {tx.summary or 'no summary'}"
            + (f"; files: {shown}" if shown else "")
        )
    return "Changes the user named:\n" + "\n".join(lines) if lines else ""


def turn_block(project: Path | None, targets: Iterable[Mapping[str, str]]) -> str:
    """Both blocks, each after a blank line, for the turn's own part ("" when none)."""
    if project is None:
        return ""
    chips = list(targets)
    parts = [named_changes(project, chips), picked_lines(project, chips)]
    return "".join("\n\n" + p for p in parts if p)
