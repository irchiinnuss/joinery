"""Who is working on what, read from the project's git refs only (ADR 0100).

``joinery team activity`` answers the Team view's questions without a server
and without the network: the remote-tracking refs from the last fetch say which
branches teammates pushed, who pushed them and when, and the commit subjects
say what changed (every accepted change is one commit titled with the change,
``timeline.py``). Nothing here fetches; ``joinery team status --fetch`` or a
pull refreshes the refs first.

For every branch on the shared remote it reports the tip's author and time, how
far it is ahead of and behind the base branch, the titles of its own changes,
the files it touched since it left the base, and which of those files the local
user also changed in commits not yet on the remote (a conflict seen before it
happens). People are the branches grouped by the tip author's email.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

from joinery.timeline import _git, _split_z, _text

REMOTE = "origin"
#: Remote branches that hold Joinery bookkeeping, not work.
HIDDEN = frozenset({"HEAD", "joinery-claims", "joinery-reviews"})
#: The body line every accepted change's commit ends with (timeline.message_for).
ACCEPTED_MARK = "Accepted in Joinery"
#: Trailer the design adds to name the change behind a commit.
CHANGE_TRAILER = "Joinery-Change:"
MAX_TITLES = 5
_SEP = "\x1f"
_END = "\x1e"


def _ok(result: Any) -> bool:
    return bool(result.returncode == 0)


def _rev(project: Path, ref: str) -> str:
    got = _git(project, "rev-parse", "--verify", "-q", ref + "^{commit}", check=False)
    return _text(got).strip() if _ok(got) else ""


def _current_branch(project: Path) -> str:
    got = _git(project, "symbolic-ref", "--short", "-q", "HEAD", check=False)
    return _text(got).strip() if _ok(got) else ""


def _counts(project: Path, left: str, right: str) -> tuple[int, int]:
    got = _git(
        project, "rev-list", "--left-right", "--count", f"{left}...{right}", check=False
    )
    parts = _text(got).split()
    if not _ok(got) or len(parts) != 2:
        return 0, 0
    return int(parts[0]), int(parts[1])


def _files(project: Path, base: str, tip: str) -> list[str]:
    """Files changed on ``tip`` since it left ``base`` (three-dot diff)."""
    got = _git(project, "diff", "--name-only", "-z", f"{base}...{tip}", check=False)
    return sorted(set(_split_z(got.stdout))) if _ok(got) else []


def _changes(project: Path, base: str, tip: str) -> list[dict[str, Any]]:
    """The commits on ``tip`` that ``base`` lacks, newest first."""
    got = _git(
        project,
        "log",
        "--no-merges",
        f"--max-count={MAX_TITLES}",
        f"--format=%H{_SEP}%an{_SEP}%ae{_SEP}%at{_SEP}%s{_SEP}%b{_END}",
        f"{base}..{tip}",
        check=False,
    )
    found: list[dict[str, Any]] = []
    for record in _text(got).split(_END):
        fields = record.strip("\n").split(_SEP)
        if len(fields) != 6:
            continue
        commit, name, email, when, subject, body = fields
        change = ""
        for line in body.splitlines():
            if line.startswith(CHANGE_TRAILER):
                change = line[len(CHANGE_TRAILER) :].strip()
        found.append(
            {
                "commit": commit,
                "title": subject,
                "author": name,
                "email": email,
                "time": int(when) if when.isdigit() else 0,
                "joinery": ACCEPTED_MARK in body or bool(change),
                "change": change,
            }
        )
    return found


def _remote_branches(project: Path) -> list[dict[str, Any]]:
    got = _git(
        project,
        "for-each-ref",
        f"--format=%(refname:strip=3){_SEP}%(objectname){_SEP}%(authorname)"
        f"{_SEP}%(authoremail:trim){_SEP}%(committerdate:unix)",
        f"refs/remotes/{REMOTE}/",
        check=False,
    )
    branches = []
    for line in _text(got).splitlines():
        fields = line.split(_SEP)
        if len(fields) != 5 or fields[0] in HIDDEN:
            continue
        name, tip, author, email, when = fields
        branches.append(
            {
                "name": name,
                "tip": tip,
                "author": author,
                "email": email,
                "time": int(when) if when.isdigit() else 0,
            }
        )
    return branches


def _base(project: Path, branch: str, names: set[str]) -> str:
    """The branch others are measured against: the remote's default, else main."""
    got = _git(
        project,
        "symbolic-ref",
        "--short",
        "-q",
        f"refs/remotes/{REMOTE}/HEAD",
        check=False,
    )
    head = _text(got).strip().removeprefix(f"{REMOTE}/")
    for candidate in (head, "main", "master", branch):
        if candidate and candidate in names:
            return candidate
    return ""


def sync_state(ahead: int, behind: int) -> str:
    if ahead and behind:
        return "diverged"
    if ahead:
        return "ahead"
    if behind:
        return "behind"
    return "up-to-date"


def activity(project: Path) -> dict[str, Any]:
    """The Team view's data from local refs only. Never touches the network."""
    project = project.resolve()
    me_email = _text(_git(project, "config", "--get", "user.email", check=False))
    me = me_email.strip().lower()
    branch = _current_branch(project)
    has_remote = _ok(_git(project, "remote", "get-url", REMOTE, check=False))
    if not has_remote:
        return {"state": "no-remote", "branch": branch, "branches": [], "people": []}
    remote = _remote_branches(project)
    names = {item["name"] for item in remote}
    base = _base(project, branch, names)
    upstream = f"{REMOTE}/{branch}" if branch in names else ""
    if upstream:
        ahead, behind = _counts(project, "HEAD", upstream)
        state = sync_state(ahead, behind)
        mine_unpushed = set(_files(project, upstream, "HEAD")) if ahead else set()
    else:
        ahead, behind = 0, 0
        state = "unpublished" if branch else "detached"
        base_ref = f"{REMOTE}/{base}" if base else ""
        mine_unpushed = set(_files(project, base_ref, "HEAD")) if base_ref else set()
    branches: list[dict[str, Any]] = []
    for item in remote:
        ref = f"{REMOTE}/{item['name']}"
        base_ref = f"{REMOTE}/{base}" if base else ""
        if base_ref and item["name"] != base:
            on_top, missing = _counts(project, ref, base_ref)
            files = _files(project, base_ref, ref)
            changes = _changes(project, base_ref, ref)
        else:
            on_top, missing = 0, 0
            files = (
                _files(project, "HEAD", ref)
                if behind and item["name"] == branch
                else []
            )
            changes = _changes(project, "HEAD", ref) if item["name"] == branch else []
        branches.append(
            {
                **item,
                "base": base,
                "mine": item["email"].lower() == me,
                "ahead": on_top,
                "behind": missing,
                "changes": changes,
                "files": files,
                "overlaps": sorted(mine_unpushed & set(files)),
            }
        )
    branches.sort(key=lambda entry: -int(entry["time"]))
    people: dict[str, dict[str, Any]] = {}
    for entry in branches:
        key = entry["email"].lower()
        person = people.setdefault(
            key,
            {
                "name": entry["author"],
                "email": entry["email"],
                "me": key == me,
                "last": 0,
                "branches": [],
            },
        )
        person["branches"].append(entry["name"])
        if entry["time"] > person["last"]:
            person["last"] = entry["time"]
            person["name"] = entry["author"]
    return {
        "state": state,
        "branch": branch,
        "base": base,
        "ahead": ahead,
        "behind": behind,
        "unpushed_files": sorted(mine_unpushed),
        "branches": branches,
        "people": sorted(people.values(), key=lambda p: -int(p["last"])),
    }
