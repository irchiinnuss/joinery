"""Agents never write an add-on's record (ADR 0097).

An add-on is installed only by the user's own act, and two things record it:
the ``[addons]`` section of ``joinery.toml`` and the reviewed manifest copy under
``.joinery/addons/``. If an agent could write either, it could fake an install
the user never made. So the shared hook refuses, for every agent and role:

* a provider's own file tool (Write, Edit, apply_patch, write_file, replace…)
  whose arguments name ``.joinery/addons``, or that touch ``joinery.toml`` with
  an ``[addons]`` table, an ``[[addons.installed]]`` block or an ``addons =`` key
  in what they write or replace;
* a shell command that names either and is not a plain reader
  (``joinery.roles.read_only_command``): ``cat`` and ``rg`` pass, ``sed -i``,
  ``>`` and ``cp`` don't;
* an MCP call that names either and is not a read (``joinery.read_access``).

Reading stays open: an agent may say an add-on is installed. The refusal is a
``DENY``, not a Rule Zero stop: nothing was generated, the call is the user's.
"""

from __future__ import annotations

import re
from collections.abc import Iterator, Mapping
from typing import Any

from joinery.policy import Severity, Verdict

#: A path into the add-on store, written with either separator.
STORE = re.compile(r"\.joinery[\\/]+addons(?![\w-])", re.IGNORECASE)
#: The add-on record inside joinery.toml: a table, an array of tables, or a key.
SECTION = re.compile(
    r"\[\[?\s*[\"']?addons[\"']?\s*(?:\.|\]|\s)|^\s*[\"']?addons[\"']?\s*=",
    re.IGNORECASE | re.MULTILINE,
)
CONFIG = re.compile(r"(?:^|[\\/\s\"'=])joinery\.toml(?![\w.-])", re.IGNORECASE)

#: Provider file tools that write (the delegating Task/Agent tools are judged by
#: what their own calls do, not by the words of their prompt).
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

MESSAGE = (
    "Add-ons are installed, configured and removed only by the user, in the "
    "Add-ons hub: their record in joinery.toml and .joinery/addons/ is not an "
    "agent's to write. You may read them and say which add-ons are installed. "
    "To change other settings in joinery.toml, edit those lines only."
)


def _strings(value: Any) -> Iterator[str]:
    if isinstance(value, str):
        yield value
    elif isinstance(value, Mapping):
        for item in value.values():
            yield from _strings(item)
    elif isinstance(value, list | tuple):
        for item in value:
            yield from _strings(item)


def names_record(arguments: Any) -> bool:
    """Some argument names the add-on store, or joinery.toml together with the
    ``[addons]`` record (in the same call's text)."""
    texts = list(_strings(arguments))
    if any(STORE.search(text) for text in texts):
        return True
    return any(CONFIG.search(t) for t in texts) and any(
        SECTION.search(t) for t in texts
    )


def file_tool_violation(native: str, arguments: Any) -> Verdict | None:
    """A provider's own file tool writing the add-on record."""
    if native.lower() not in _FILE_WRITERS:
        return None
    return Verdict(Severity.DENY, MESSAGE) if names_record(arguments) else None


def shell_violation(command: str, read_only: bool) -> Verdict | None:
    """A shell command that names the record and isn't a plain reader. In a
    command, joinery.toml with the word ``addons`` anywhere is enough (a
    ``sed '/addons/d'`` doesn't look like a TOML header)."""
    if read_only:
        return None
    hit = names_record(command) or (
        bool(CONFIG.search(command)) and re.search(r"addons", command, re.IGNORECASE) is not None
    )
    return Verdict(Severity.DENY, MESSAGE) if hit else None


def mcp_violation(arguments: Any, read_only: bool) -> Verdict | None:
    """An MCP call (the gateway's write tools included) aimed at the record."""
    if read_only:
        return None
    return Verdict(Severity.DENY, MESSAGE) if names_record(arguments) else None
