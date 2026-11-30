"""Agents never commit, merge, push or rewrite a game project's history (ADR 0100 §11).

Only the user's own Accept in Joinery commits, and only the user's Pull, Push
and Accept into main touch origin. So in a Godot project (a folder with
``project.godot``) the shared hook refuses, for every agent and role:

* git commands that change history, the index, the checked-out branch or origin:
  ``commit``, ``merge``, ``push``, ``pull``, ``reset``, ``rebase``, ``checkout``,
  ``switch``, ``restore``, ``cherry-pick``, ``revert``, ``am``, ``stash``,
  ``clean``, ``rm``, ``mv``, ``add``, ``update-ref``, ``commit-tree``, ``tag``,
  ``branch`` with a name, and ``fetch``. Reading (``status``, ``log``, ``diff``,
  ``show``) stays open;
* ``joinery team`` actions that are the user's: ``pull``, ``push``,
  ``accept-branch``, ``branch``, ``share``, ``connect``;
* writing inside ``.git`` with the shell or the provider's own file tools.

The refusal is a ``DENY``: nothing was generated, the call is simply the user's.
A settle of a teammate's merge is staged as an ordinary change instead
(``team_settle``), and Push stays blocked until the user accepts it.
"""

from __future__ import annotations

import itertools
import re
from collections.abc import Iterator, Mapping
from pathlib import Path
from typing import Any

from joinery.policy import Severity, Verdict
from joinery.shell_words import ShellParseError, invocations, program_name

MESSAGE = (
    "Only the user commits, merges, pushes or moves the project's history: their "
    "Accept, Pull, Push and Accept into main in Joinery. Stage your work as a change "
    "(a merge with a teammate: team_conflicts, then team_settle) and the user accepts "
    "it in Review. Reading git (status, log, diff, show) is fine."
)
GIT_DIR_MESSAGE = (
    "The project's .git folder is git's own: no agent writes in it. Stage your work "
    "as a change and the user accepts it in Review."
)
_WRITES = frozenset(
    {
        "commit",
        "merge",
        "push",
        "pull",
        "reset",
        "rebase",
        "checkout",
        "switch",
        "restore",
        "cherry-pick",
        "revert",
        "am",
        "apply",
        "stash",
        "clean",
        "rm",
        "mv",
        "add",
        "update-ref",
        "symbolic-ref",
        "commit-tree",
        "update-index",
        "read-tree",
        "write-tree",
        "tag",
        "fetch",
        "notes",
        "replace",
        "filter-branch",
        "gc",
        "worktree",
        "lfs",
        "config",
        "remote",
        "init",
    }
)
#: ``git <word>`` reads that take a flag or argument which writes.
_READ_TAKING_WRITE = {
    "branch": (
        "-d",
        "-D",
        "-m",
        "-M",
        "-c",
        "-C",
        "-f",
        "--delete",
        "--move",
        "--copy",
        "--force",
        "--set-upstream-to",
        "-u",
    ),
}
_TEAM_USER = frozenset({"pull", "push", "accept-branch", "branch", "share", "connect"})
#: Options git takes before the subcommand, with a value.
_GIT_VALUE_OPTIONS = frozenset(
    {
        "-C",
        "-c",
        "--git-dir",
        "--work-tree",
        "--namespace",
        "--exec-path",
        "--config-env",
    }
)
_GIT_DIR = re.compile(r"(?:^|[\s\"'=:/\\(])\.git(?:[\\/]|\s|$|[\"'])")
_FILE_WRITERS = frozenset(
    {
        "write",
        "edit",
        "multiedit",
        "notebookedit",
        "apply_patch",
        "write_file",
        "replace",
        "patch",
    }
)


def applies(project: Path) -> bool:
    """Only in a game project: the engine's own repository keeps its developers' git."""
    return (project / "project.godot").is_file()


def _subcommand(args: tuple[str, ...]) -> tuple[str, tuple[str, ...]]:
    index = 0
    while index < len(args):
        arg = args[index]
        if arg in _GIT_VALUE_OPTIONS:
            index += 2
            continue
        if arg.startswith("-"):
            index += 1
            continue
        return arg, args[index + 1 :]
    return "", ()


def _git_write(argv: tuple[str, ...]) -> bool:
    name = program_name(argv[0])
    if name == "git":
        sub, rest = _subcommand(argv[1:])
        if sub in _WRITES:
            return True
        flags = _READ_TAKING_WRITE.get(sub)
        if flags is not None:
            if any(
                a in flags
                or a.startswith(tuple(f + "=" for f in flags if f.startswith("--")))
                for a in rest
            ):
                return True
            # `git branch <name>` makes a branch; listing has no bare names.
            return any(not a.startswith("-") for a in rest)
        return False
    if name in {"joinery", "joinery.cli"} or argv[0].replace("\\", "/").endswith(
        "joinery/cli.py"
    ):
        args = argv[1:]
        return any(a == "team" and b in _TEAM_USER for a, b in itertools.pairwise(args))
    return False


def shell_violation(command: str, project: Path, read_only: bool) -> Verdict | None:
    if not applies(project):
        return None
    try:
        found = invocations(command)
    except ShellParseError:
        found = []
        if re.search(
            r"\bgit\s+(?:-\S+\s+)*(?:"
            + "|".join(map(re.escape, sorted(_WRITES)))
            + r")\b",
            command,
        ):
            return Verdict(Severity.DENY, MESSAGE)
    if any(argv and _git_write(argv) for argv in found):
        return Verdict(Severity.DENY, MESSAGE)
    if not read_only and _GIT_DIR.search(command):
        return Verdict(Severity.DENY, GIT_DIR_MESSAGE)
    return None


def _strings(value: Any) -> Iterator[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, Mapping):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, list | tuple):
        for item in value:
            yield from _strings(item)


def _path_values(arguments: Any) -> Iterator[str]:
    if isinstance(arguments, Mapping):
        for key, value in arguments.items():
            if isinstance(value, str) and (
                "path" in key.lower() or key in {"file", "filename"}
            ):
                yield value
            elif isinstance(value, Mapping | list | tuple):
                yield from _path_values(value)
    elif isinstance(arguments, list | tuple):
        for item in arguments:
            yield from _path_values(item)


def _in_git_dir(path: str) -> bool:
    parts = re.split(r"[\\/]+", path)
    return ".git" in parts


def file_tool_violation(native: str, arguments: Any, project: Path) -> Verdict | None:
    """A provider's own file tool writing inside ``.git``."""
    if not applies(project) or native.lower() not in _FILE_WRITERS:
        return None
    if any(_in_git_dir(path) for path in _path_values(arguments)):
        return Verdict(Severity.DENY, GIT_DIR_MESSAGE)
    if native.lower() in {"apply_patch", "patch"}:
        for text in _strings(arguments):
            for match in re.finditer(
                r"^\*\*\* (?:Add|Update|Delete) File: (.+)$", text, re.MULTILINE
            ):
                if _in_git_dir(match.group(1)):
                    return Verdict(Severity.DENY, GIT_DIR_MESSAGE)
    return None
