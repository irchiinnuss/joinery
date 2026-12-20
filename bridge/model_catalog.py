"""Every installed agent's models, for the composer's model picker.

The connected agent reports its own models (``Bridge.model_choices``). The picker
also lists the other agents' models, grouped under each, so choosing one switches
the chat to that agent. Each comes from the agent's own listing where its CLI has
one, without starting a session or making a model call:

- Claude Code: the current Claude models (``CLAUDE_MODELS``) with the effort levels
  its ``--help`` lists.
- Codex CLI: ``codex debug models``, its model catalog as JSON.
- opencode: ``opencode models``, one ``provider/model`` a line.
- Antigravity CLI: ``agy models``, one model per effort ("gemini-4-neon-high").
- Gemini CLI has no listing: a maintained list (GEMINI_MODELS).

An agent whose CLI is missing or whose listing fails is left out; the app shows its
own maintained list for it.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tomllib
from collections.abc import Callable, Iterable
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from bridge.claude_session import (
    claude_configured_model,
    claude_efforts,
    claude_model_choices,
)
from bridge.models import EFFORT_ORDER, ModelChoice
from joinery.agents import AGENTS, get
from joinery.platform_support import launch_argv

#: How long one agent's listing may take, seconds.
LIST_SECONDS = 15.0

#: Gemini CLI's models; it prints no list of its own. Shown until it connects and
#: reports the account's own.
GEMINI_MODELS = (
    ("gemini-4-neon", "Gemini 4 Neon", "Deep reasoning for complex changes"),
    ("gemini-4-carbon", "Gemini 4 Carbon", "Balanced speed and quality"),
    ("gemini-4-hydrogen", "Gemini 4 Hydrogen", "Strong reasoning, lighter weight"),
    ("gemini-3.8-flash", "Gemini 3.8 Flash", "Fastest, for quick edits"),
)

#: What runs a listing: (argv, seconds) -> its standard output ("" when it failed).
Run = Callable[[list[str], float], str]


def run_listing(argv: list[str], seconds: float) -> str:
    """The listing command's output; "" when it fails, times out or isn't there."""
    try:
        done = subprocess.run(
            launch_argv(argv[0], argv[1:]),
            capture_output=True,
            stdin=subprocess.DEVNULL,
            timeout=seconds,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return ""
    return done.stdout.decode(errors="replace") if done.returncode == 0 else ""


def codex_default() -> str:
    """The model Codex uses when none is passed (``model`` in its config.toml)."""
    home = Path(os.environ.get("CODEX_HOME") or Path.home() / ".codex")
    try:
        config = tomllib.loads((home / "config.toml").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return ""
    model = config.get("model")
    return model.strip() if isinstance(model, str) else ""


def codex_listing(text: str, default: str = "") -> list[ModelChoice]:
    """``codex debug models``: the models the picker lists (visibility "list"), in
    Codex's own order, each with its reasoning levels."""
    try:
        raw = json.loads(text)
    except ValueError:
        return []
    entries = raw.get("models") if isinstance(raw, dict) else raw
    listed = [
        e
        for e in (entries if isinstance(entries, list) else [])
        if isinstance(e, dict)
        and e.get("slug")
        and e.get("visibility", "list") == "list"
    ]
    listed.sort(
        key=lambda e: e.get("priority", 0) if isinstance(e.get("priority"), int) else 0
    )
    choices: list[ModelChoice] = []
    for entry in listed:
        slug = str(entry["slug"])
        levels = {
            str(level.get("effort"))
            for level in entry.get("supported_reasoning_levels") or []
            if isinstance(level, dict)
        }
        efforts = tuple(e for e in EFFORT_ORDER if e in levels)
        named = str(entry.get("default_reasoning_level") or "")
        choices.append(
            ModelChoice(
                id=slug,
                name=str(entry.get("display_name") or slug),
                efforts=efforts,
                default_effort=named if named in efforts else "",
                is_default=slug == default,
                hint=str(entry.get("description") or "")[:120],
            )
        )
    if choices and not any(c.is_default for c in choices):
        choices[0] = choices[0].model_copy(update={"is_default": True})
    return choices


def opencode_listing(text: str) -> list[ModelChoice]:
    """``opencode models``: one ``provider/model`` a line, named by the model and
    hinted with its provider."""
    choices: list[ModelChoice] = []
    for line in text.splitlines():
        identifier = line.strip()
        if not re.fullmatch(r"[\w.-]+/[\w.:/-]+", identifier):
            continue
        provider, _, model = identifier.partition("/")
        choices.append(ModelChoice(id=identifier, name=model, hint=provider))
    return choices


#: agy's effort suffixes: its ids end in one ("-xhigh"), its names in "(XHigh)".
_AGY_EFFORT = re.compile(r"-(low|medium|high|xhigh)$")


def antigravity_listing(text: str) -> list[ModelChoice]:
    """``agy models``: an id and a name a line, one line per effort. Each model once,
    with the efforts its lines name; ids as agy reports them over ACP (no suffix)."""
    found: dict[str, tuple[str, set[str]]] = {}
    for line in text.splitlines():
        identifier, _, name = line.strip().partition("\t")
        if not identifier or not name or " " in identifier:
            continue
        effort = _AGY_EFFORT.search(identifier)
        base = identifier[: effort.start()] if effort else identifier
        title = re.sub(r"\s*\([^()]*\)$", "", name.strip()) if effort else name.strip()
        entry = found.setdefault(base, (title, set()))
        if effort:
            entry[1].add(effort.group(1))
    return [
        ModelChoice(
            id=base,
            name=title,
            efforts=tuple(e for e in EFFORT_ORDER if e in levels),
            is_default=i == 0,
        )
        for i, (base, (title, levels)) in enumerate(found.items())
    ]


def gemini_listing() -> list[ModelChoice]:
    return [
        ModelChoice(id=identifier, name=name, hint=hint, is_default=i == 0)
        for i, (identifier, name, hint) in enumerate(GEMINI_MODELS)
    ]


def agent_models(agent_id: str, run: Run = run_listing) -> list[ModelChoice]:
    """``agent_id``'s models from its own listing; [] when its CLI is missing or the
    listing fails."""
    try:
        program = get(agent_id).program
    except KeyError:
        return []
    executable = shutil.which(program)
    if executable is None:
        return []
    if agent_id == "claude":
        efforts = claude_efforts(run([executable, "--help"], LIST_SECONDS).encode())
        return claude_model_choices(claude_configured_model(), efforts)
    if agent_id == "codex":
        text = run([executable, "debug", "models"], LIST_SECONDS)
        return codex_listing(text, codex_default())
    if agent_id == "opencode":
        return opencode_listing(run([executable, "models"], LIST_SECONDS))
    if agent_id == "antigravity":
        return antigravity_listing(run([executable, "models"], LIST_SECONDS))
    if agent_id == "gemini":
        return gemini_listing()
    return []


def catalog(
    agent_ids: Iterable[str], run: Run = run_listing
) -> dict[str, list[ModelChoice]]:
    """Each of ``agent_ids``' models, listed side by side; agents with none are left
    out."""
    ids = list(dict.fromkeys(agent_ids))
    with ThreadPoolExecutor(max_workers=max(1, len(ids))) as pool:
        listed = list(pool.map(lambda agent: agent_models(agent, run), ids))
    return {agent: models for agent, models in zip(ids, listed, strict=True) if models}


def catalog_event(current: str, run: Run = run_listing) -> dict[str, object]:
    """The ``model_catalog`` event: every other supported agent's models (the
    connected one's are in its ``models`` event)."""
    others = [agent.id for agent in AGENTS if agent.id != current]
    return {
        "kind": "model_catalog",
        "agents": {
            agent: [m.model_dump() for m in models]
            for agent, models in catalog(others, run).items()
        },
    }
