"""Every chat command Joinery names to the user is one the desktop app's chat runs.

The agent is told the exact list (bridge/instructions.py); the app's slash menu
(app/src/lib/slash.svelte.ts) must have each one, and every command the Godot
sidebar had, except the few that only make sense inside the editor's own dock.
"""

from __future__ import annotations

import re
from pathlib import Path

from bridge import instructions

ROOT = Path(__file__).resolve().parents[1]
#: The sidebar's own layout toggles and tour: nothing to do in the app.
EDITOR_DOCK_ONLY = {"/focus", "/toolbar", "/tour"}


def app_commands() -> set[str]:
    text = (ROOT / "app/src/lib/slash.svelte.ts").read_text()
    return set(re.findall(r'name: "(/[a-z-]+)"', text))


def sidebar_commands() -> set[str]:
    text = (ROOT / "godot_addon/joinery/slash_commands.gd").read_text()
    block = text.split("const COMMANDS := {", 1)[1].split("\n}", 1)[0]
    return set(re.findall(r'"(/[a-z-]+)":', block))


def told_to_agent() -> set[str]:
    text = " ".join(str(v) for v in vars(instructions).values() if isinstance(v, str))
    found = re.search(r"commands the user can type in the chat are exactly: (.*?)\.", text)
    assert found, "the agent is no longer told which commands exist"
    return set(re.findall(r"/[a-z-]+", found.group(1)))


def test_every_command_the_agent_may_name_exists_in_the_app() -> None:
    assert told_to_agent() - app_commands() == set()


def test_every_sidebar_command_exists_in_the_app() -> None:
    assert sidebar_commands() - EDITOR_DOCK_ONLY - app_commands() == set()
