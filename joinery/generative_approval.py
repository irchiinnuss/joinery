"""The user's own approval for the one generative call no tool can make.

Rule Zero's last resort is not the agent's to take: when no tool in this
project can do the work, `joinery hook` stops the call, the stop tells the
agent to say so plainly and ask, and only the user's own
`joinery approve generation <target> --by <name>` records what releases that
one target (this file). The record names the exact target the stop named, it
expires after a day, and it refuses to be written from an agent's shell, so an
approval is a decision and never the model's.

Asset sites are not here at all: fetching an asset stops with no target and no
way on (joinery.policy), because assets are never fetched from the internet.
"""

from __future__ import annotations

import datetime
import json
from pathlib import Path

from joinery.art_approval import owner
from joinery.catalog import generative_tools, load_catalog
from joinery.policy import (
    NATIVE_GENERATIVE,
    Severity,
    Verdict,
    generative_names,
    load_denylist,
    normalise,
)
from joinery.transactions import atomic_json

#: How long one approval lasts: a decision about this work, not a setting.
HOURS = 24
#: Where a project's approvals live, beside the art approval record.
RECORD = ".joinery/generative-approval.json"


def _now() -> datetime.datetime:
    return datetime.datetime.now(datetime.UTC)


def _canon(target: str) -> str:
    """The target as a stop would name it, so grant and stop compare as one.

    A host matches its denylisted form (``api.meshy.ai`` -> ``meshy.ai``), a
    package its PEP 503 normalisation, a service its leading label; anything
    else (``server/tool``) is normalised as written and must match exactly.
    """
    text = target.strip().lower()
    if not text:
        return ""
    denylist = load_denylist()
    for host in (*denylist.hosts, *denylist.assets):
        if text == host or text.endswith("." + host):
            return host
    name = normalise(text)
    if name in denylist.packages or name in generative_names(denylist):
        return name
    server, sep, tool = text.partition("/")
    if sep and tool:
        return _canon(server) + "/" + tool
    return name


def _covers(grant: str, target: str) -> bool:
    """A grant covers its own target, or a service's grant its tools'."""
    if not grant or not target:
        return False
    return grant == target or target.startswith(grant + "/")


def _grants(project: Path) -> list[dict[str, str]]:
    try:
        raw = json.loads((owner(project) / RECORD).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return []
    grants = raw.get("grants") if isinstance(raw, dict) else None
    return [g for g in grants if isinstance(g, dict)] if isinstance(grants, list) else []


def _unexpired(grant: dict[str, str], now: datetime.datetime) -> bool:
    if not str(grant.get("approved_by", "")).strip():
        return False
    try:
        expires = datetime.datetime.fromisoformat(str(grant.get("expires", "")))
    except ValueError:
        return False
    if expires.tzinfo is None:
        expires = expires.replace(tzinfo=datetime.UTC)
    return expires > now


def granted(project: Path, target: str) -> bool:
    """Whether the user's own, still-valid approval covers this stopped target."""
    if not target:
        return False
    want = _canon(target)
    if not want:
        return False
    now = _now()
    return any(
        _covers(_canon(str(grant.get("target", ""))), want)
        and _unexpired(grant, now)
        for grant in _grants(project)
    )


def released(project: Path, verdict: Verdict | None) -> bool:
    """Whether this stop is released by the user's approval: a generative STOP
    on exactly a target they approved. Anything else stays stopped."""
    return (
        verdict is not None
        and verdict.severity is Severity.STOP
        and granted(project, verdict.target)
    )


def _addon_known(project: Path, target: str) -> bool:
    """A target an installed generative add-on's stop names: one of its declared
    hosts, or ``server/tool`` for a tool it declares as generating (ADR 0097)."""
    from joinery import addons

    if target in {_canon(host) for host in addons.generative_hosts(project)}:
        return True
    server, sep, tool = target.partition("/")
    return bool(sep and tool) and tool in {
        name.lower() for name in addons.generative_tools(project, server)
    }


def _known(target: str, project: Path | None = None) -> bool:
    """Whether a stop in this project could have named this target (a typo must
    not record an approval that never releases anything)."""
    if project is not None and _addon_known(owner(project), target):
        return True
    denylist = load_denylist()
    if target in denylist.hosts or target in denylist.packages:
        return True
    if target in NATIVE_GENERATIVE.values():
        return True
    labels = {normalise(host.split(".", 1)[0]) for host in denylist.hosts}
    if target in labels:
        return True
    server, sep, tool = target.partition("/")
    if sep and tool:
        return tool in {name.lower() for name in generative_tools(load_catalog(), server)}
    return False


def approve(project: Path, target: str, approved_by: str) -> dict[str, str]:
    """Record the user's approval for one target. Only their own
    `joinery approve generation` command calls this; it refuses under an agent
    (joinery.agents.running_agent, the same signals the hook goes by)."""
    from joinery.agents import running_agent

    if running_agent():
        raise ValueError(
            "Agents never approve. Only the user can: run `joinery approve "
            f"generation {target} --by <your name>` in their own terminal."
        )
    if not approved_by.strip():
        raise ValueError("Identify the person approving with --by YOUR_NAME.")
    if not target.strip():
        raise ValueError(
            "Name the target the stop named: a blocked host, a denied package, "
            "or a server/tool."
        )
    canon = _canon(target)
    if not _known(canon, project):
        raise ValueError(
            f"{target!r} is not something this project's policy stops. Approve "
            "the target the stop named: a blocked generative host (meshy.ai), a "
            "denied package (diffusers), or a generative server/tool "
            "(audacity/transcribe_audio). Asset sites have no approval."
        )
    now = _now()
    expires = now + datetime.timedelta(hours=HOURS)
    stamp = now.isoformat(timespec="seconds")
    until = expires.isoformat(timespec="seconds")
    grants = [g for g in _grants(project) if _canon(str(g.get("target", ""))) != canon]
    grants.append({"target": canon, "approved_by": approved_by.strip(), "expires": until})
    atomic_json(
        owner(project) / RECORD,
        {"version": 1, "grants": sorted(grants, key=lambda g: str(g.get("target", "")))},
    )
    return {
        "target": canon,
        "approved_by": approved_by.strip(),
        "approved_at": stamp,
        "expires": until,
        "note": (
            "The stop's target is released for a day. Record the service as a "
            "custom tool in the project (/setup) so its output is "
            "origin: custom-tool, never tool-created."
        ),
    }
