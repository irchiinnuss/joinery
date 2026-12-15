"""Problems an agent reports about its task or its environment (``report_problem``).

An agent that finds something broken it can't fix from inside its change (a file
the request names that isn't there, a tool that fails or returns nothing, a check
that can't run, a setting that contradicts the request) says so with
``report_problem`` instead of working around it in silence. An unattended run
(``joinery run``, idle runs, the benchmark) has nobody to ask, so these reports are
how a broken project or a broken harness comes to light.

Each report is one line appended to ``.joinery/problems/problems.jsonl``:
appending keeps parallel tasks from overwriting one another. The folder ignores
itself for git and Godot, like the chats folder. Reading groups the same problem into
one entry with a count, and ``joinery run`` prints those reported during its run.
Nothing here answers the agent: the tool's reply is the same acknowledgment every
time.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any

#: Where the reports are kept, under the project; the folder ignores itself.
FOLDER = Path(".joinery") / "problems"
PROBLEMS = FOLDER / "problems.jsonl"
WHAT_CHARS = 600
WHERE_CHARS = 200
#: What the agent hears back, every time: recorded, and nobody answers now.
ACKNOWLEDGED = (
    "Recorded for the people who run Joinery; nobody will answer during this run. "
    "Carry on with what you can do, or end your turn if nothing can be done."
)


@dataclass
class Problem:
    """One problem, the same reports grouped."""

    what: str
    where: str
    role: str
    first: float
    last: float
    count: int = 1

    def as_dict(self) -> dict[str, Any]:
        return {
            "what": self.what,
            "where": self.where,
            "role": self.role,
            "count": self.count,
            "first": self.first,
            "last": self.last,
        }


def _tidy(text: object, limit: int) -> str:
    return " ".join(str(text or "").split())[:limit]


def record(project: Path, what: str, where: str = "", role: str = "lead") -> None:
    """Append one report. ``what`` must say something."""
    what = _tidy(what, WHAT_CHARS)
    if not what:
        raise ValueError("Say what is broken.")
    folder = project / FOLDER
    folder.mkdir(parents=True, exist_ok=True)
    for marker, text in ((".gitignore", "*\n"), (".gdignore", "")):
        if not (folder / marker).exists():
            (folder / marker).write_text(text)
    path = project / PROBLEMS
    line = {
        "what": what,
        "where": _tidy(where, WHERE_CHARS),
        "role": _tidy(role, 40) or "lead",
        "at": time.time(),
    }
    with path.open("a", encoding="utf-8") as handle:
        handle.write(json.dumps(line) + "\n")


def problems(project: Path, since: float = 0.0) -> list[Problem]:
    """The problems reported at or after ``since``, the same one grouped, oldest
    first. A line that doesn't parse is skipped."""
    path = project / PROBLEMS
    try:
        lines = path.read_text(encoding="utf-8").splitlines()
    except OSError:
        return []
    grouped: dict[tuple[str, str], Problem] = {}
    for raw in lines:
        try:
            entry = json.loads(raw)
            at = float(entry["at"])
            what = _tidy(entry["what"], WHAT_CHARS)
        except (ValueError, KeyError, TypeError):
            continue
        if at < since or not what:
            continue
        where = _tidy(entry.get("where", ""), WHERE_CHARS)
        key = (what.casefold(), where.casefold())
        found = grouped.get(key)
        if found is None:
            grouped[key] = Problem(what, where, str(entry.get("role", "")), at, at)
        else:
            found.count += 1
            found.last = max(found.last, at)
    return sorted(grouped.values(), key=lambda p: p.first)


def line(problem: Problem) -> str:
    """One plain line for a person reading a run's output."""
    where = f" ({problem.where})" if problem.where else ""
    times = f" ×{problem.count}" if problem.count > 1 else ""
    return f"Agent reported a problem{where}{times}: {problem.what}"
