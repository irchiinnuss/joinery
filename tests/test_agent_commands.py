"""The agent's own slash commands and skills, as the app's slash menu lists them."""

from __future__ import annotations

from bridge.acp_session import acp_commands
from bridge.claude_session import claude_commands
from bridge.protocol import AgentCommands, SlashCommand


def test_claude_init_names_custom_commands_and_skills() -> None:
    event = {
        "type": "system",
        "subtype": "init",
        "slash_commands": ["compact", "context", "ship-it", "/lint", "ship-it"],
        "skills": ["pdf", {"name": "lint"}],
    }
    offered = claude_commands(event)
    assert offered == AgentCommands(
        commands=[
            SlashCommand(name="ship-it", description="Command"),
            SlashCommand(name="lint", description="Command"),
            SlashCommand(name="pdf", description="Skill"),
        ]
    )
    assert offered.model_dump()["kind"] == "agent_commands"


def test_claude_other_events_name_nothing() -> None:
    assert claude_commands({"type": "assistant"}) is None
    assert claude_commands({"type": "system", "subtype": "init"}) == AgentCommands(
        commands=[]
    )


def test_acp_available_commands_keep_description_and_hint() -> None:
    update = {
        "sessionUpdate": "available_commands_update",
        "availableCommands": [
            {
                "name": "web",
                "description": "Search the web",
                "input": {"hint": "query"},
            },
            {"name": "plan", "description": "Plan first"},
            {"name": ""},
            "junk",
        ],
    }
    assert acp_commands(update) == AgentCommands(
        commands=[
            SlashCommand(name="web", description="Search the web", hint="query"),
            SlashCommand(name="plan", description="Plan first"),
        ]
    )
    assert acp_commands({"sessionUpdate": "agent_message_chunk"}) is None
