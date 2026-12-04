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
#: Trailer naming the tools a change used ("Joinery-Tools: blender, krita").
TOOLS_TRAILER = "Joinery-Tools:"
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


def base_branch(project: Path, branch: str) -> str:
    """The branch teammates' work is measured against (origin's default, else main)."""
    return _base(project, branch, {item["name"] for item in _remote_branches(project)})


#: Rows the Team view's graph draws at most.
GRAPH_LIMIT = 80
#: Files listed per graph row (enough for the tool marks and the overlap warning).
GRAPH_FILES = 24


def _graph(
    project: Path, refs: list[str], remote_names: set[str], branch: str
) -> list[dict[str, Any]]:
    """The commits the graph draws, newest first, with parents and branch tips."""
    if not refs:
        return []
    got = _git(
        project,
        "log",
        "--date-order",
        f"--max-count={GRAPH_LIMIT}",
        "--name-only",
        f"--format={_END}%H{_SEP}%P{_SEP}%an{_SEP}%ae{_SEP}%at{_SEP}%s{_SEP}%b{_SEP}",
        *refs,
        "--",
        check=False,
    )
    if not _ok(got):
        return []
    tips: dict[str, list[str]] = {}
    listed = _git(
        project,
        "for-each-ref",
        f"--format=%(objectname){_SEP}%(refname)",
        "refs/heads/",
        f"refs/remotes/{REMOTE}/",
        check=False,
    )
    for line in _text(listed).splitlines():
        sha, _sep, ref = line.partition(_SEP)
        if ref.startswith("refs/heads/"):
            name = ref.removeprefix("refs/heads/")
            if name == branch:
                tips.setdefault(sha, []).append(name)
        else:
            name = ref.removeprefix(f"refs/remotes/{REMOTE}/")
            if name in remote_names:
                tips.setdefault(sha, []).append(f"{REMOTE}/{name}")
    commits: list[dict[str, Any]] = []
    for record in _text(got).split(_END):
        if not record.strip():
            continue
        fields = record.split(_SEP)
        if len(fields) < 8:
            continue
        sha, parents, name, email, when, subject, body = fields[:7]
        files = [line for line in fields[7].splitlines() if line.strip()]
        change = ""
        tools = ""
        for line in body.splitlines():
            if line.startswith(CHANGE_TRAILER):
                change = line[len(CHANGE_TRAILER) :].strip()
            elif line.startswith(TOOLS_TRAILER):
                tools = line[len(TOOLS_TRAILER) :].strip()
        commits.append(
            {
                "commit": sha,
                "parents": parents.split(),
                "title": subject,
                "author": name,
                "email": email,
                "time": int(when) if when.isdigit() else 0,
                "refs": tips.get(sha, []),
                "files": files[:GRAPH_FILES],
                "more_files": max(0, len(files) - GRAPH_FILES),
                "tools": [t.strip() for t in tools.split(",") if t.strip()],
                "change": change,
                "joinery": ACCEPTED_MARK in body or bool(change),
            }
        )
    return commits


def _set(project: Path, *args: str) -> set[str]:
    got = _git(
        project, "rev-list", f"--max-count={GRAPH_LIMIT * 4}", *args, check=False
    )
    return set(_text(got).split()) if _ok(got) else set()


def _team_extras(project: Path) -> dict[str, Any]:
    """What the app adds from team.py: saved fetch state, waiting choices, locks."""
    from joinery import team  # Late: team imports this module for `fetch`.

    saved = team._state(project)
    try:
        conflicts = team._conflicts(project)
    except (OSError, ValueError):
        conflicts = []
    try:
        claims = team.active_claims(project)
    except (OSError, ValueError):
        claims = []
    from joinery import team_settle

    try:
        settle = team_settle.view(project)
    except (OSError, ValueError):
        settle = {}
    return {
        "settle": settle,
        "remote": team.remote_url(project),
        "last_fetch": float(saved.get("last_fetch", 0) or 0),
        "fetch_error": str(saved.get("fetch_error", "") or ""),
        "last_pull": saved.get("last_pull")
        if isinstance(saved.get("last_pull"), dict)
        else None,
        "conflicts": conflicts,
        "claims": claims,
        "reviews": team.reviews(project),
        "settings": team.team_settings(project),
        "local_branches": team.local_branches(project),
        "chat_branches": team.chat_branches(project),
        **team.cached_locks(project),
    }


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
        return {
            "state": "no-remote",
            "sync": "no-remote",
            "branch": branch,
            "branches": [],
            "people": [],
            "graph": [],
        }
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
    refs = (["HEAD"] if _rev(project, "HEAD") else []) + [
        f"refs/remotes/{REMOTE}/{item['name']}" for item in remote
    ]
    graph = _graph(project, refs, names, branch)
    # Where each row sits: not pulled yet, only here, on the base (or the user's
    # own pushed branch), or on a teammate's branch.
    incoming = _set(project, "HEAD.." + upstream) if upstream and behind else set()
    has_head = refs[:1] == ["HEAD"]
    local = _set(project, "HEAD", "--not", f"--remotes={REMOTE}") if has_head else set()
    on_base = _set(project, f"{REMOTE}/{base}") if base else set()
    if upstream and upstream != f"{REMOTE}/{base}":
        on_base |= _set(project, upstream)
    for commit in graph:
        sha = commit["commit"]
        if sha in incoming:
            commit["where"] = "incoming"
        elif sha in local:
            commit["where"] = "local"
        elif sha in on_base:
            commit["where"] = "base"
        else:
            commit["where"] = "branch"
        commit["branch"] = ""
    for entry in reversed(branches):  # The newest branch names a shared commit.
        if entry["name"] == base or not base:
            continue
        own = _set(project, f"{REMOTE}/{entry['name']}", "--not", f"{REMOTE}/{base}")
        for commit in graph:
            if commit["where"] == "branch" and commit["commit"] in own:
                commit["branch"] = entry["name"]
    extras = _team_extras(project)
    sync = state
    if extras["conflicts"]:
        state = "waiting"
    elif extras["fetch_error"]:
        state = "offline"
    name_raw = _text(_git(project, "config", "--get", "user.name", check=False)).strip()
    return {
        "state": state,
        "sync": sync,
        "branch": branch,
        "base": base,
        "upstream": upstream,
        "ahead": ahead,
        "behind": behind,
        "me": {"name": name_raw, "email": me_email.strip()},
        "unpushed_files": sorted(mine_unpushed),
        "branches": branches,
        "people": sorted(people.values(), key=lambda p: -int(p["last"])),
        "graph": graph,
        **extras,
    }
