"""Claude Code offers the current Claude models, and a chosen one reaches its --model."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from bridge.claude_session import (
    ClaudeSession,
    ClaudeUsage,
    claude_configured_model,
    claude_efforts,
    claude_model_choices,
)
from bridge.host import Bridge
from bridge.instructions import time_budget_note
from bridge.models import Selection, route, unavailable
from bridge.protocol import Done, Execution, Prompt
from joinery.wiring import decoded

CURRENT = [
    "claude-fable-5-2",
    "claude-opus-5-5",
    "claude-sonnet-5-5",
    "claude-haiku-5-5",
]


def test_the_configured_family_is_the_default() -> None:
    choices = claude_model_choices("claude-sonnet-4-5", ("low", "high"))
    assert [c.id for c in choices] == CURRENT
    assert [c.name for c in choices] == [
        "Fable 5.2",
        "Opus 5.5",
        "Sonnet 5.5",
        "Haiku 5.5",
    ]
    assert all(c.hint for c in choices)
    assert [c.id for c in choices if c.is_default] == ["claude-sonnet-5-5"]
    assert all(c.efforts == ("low", "high") for c in choices)


@pytest.mark.parametrize(
    ("configured", "default"),
    [
        ("opus", "claude-opus-5-5"),
        ("sonnet", "claude-sonnet-5-5"),
        ("haiku", "claude-haiku-5-5"),
        ("fable", "claude-fable-5-2"),
        ("claude-opus-5-5", "claude-opus-5-5"),
        ("claude-fable-5-2", "claude-fable-5-2"),
    ],
)
def test_old_aliases_and_full_ids_both_name_the_default(
    configured: str, default: str
) -> None:
    choices = claude_model_choices(configured, ())
    assert [c.id for c in choices if c.is_default] == [default]


def test_the_hint_is_part_of_the_model_list() -> None:
    dumped = claude_model_choices("opus", ())[0].model_dump()
    assert dumped["hint"] == "Most capable, for the hardest work"


def test_nothing_configured_keeps_claude_codes_own_default() -> None:
    choices = claude_model_choices("", ())
    assert choices[0].id == "" and choices[0].is_default
    assert [c.id for c in choices[1:]] == CURRENT


def test_another_configured_model_comes_first() -> None:
    choices = claude_model_choices("my-proxy-model", ())
    assert choices[0].id == "my-proxy-model" and choices[0].is_default


def test_modes_route_to_haiku_and_opus() -> None:
    choices = claude_model_choices("sonnet", ())
    assert route(Selection(), "hello", choices)[0].id == "claude-haiku-5-5"
    assert route(Selection(), "debug this script", choices)[0].id == "claude-opus-5-5"
    assert route(Selection(), "make this better", choices)[0].id == "claude-sonnet-5-5"
    assert route(Selection(mode="fast"), "x", choices)[0].id == "claude-haiku-5-5"
    assert route(Selection(mode="thorough"), "x", choices)[0].id == "claude-opus-5-5"


def test_thorough_takes_fable_when_no_opus_is_offered() -> None:
    choices = [c for c in claude_model_choices("sonnet", ()) if "opus" not in c.id]
    assert route(Selection(mode="thorough"), "x", choices)[0].id == "claude-fable-5-2"


def test_an_old_alias_selection_still_picks_its_model() -> None:
    """``light_model = "haiku"`` and saved selections name a family, not an id."""
    choices = claude_model_choices("", ())
    assert not unavailable(Selection(model="haiku"), choices)
    assert route(Selection(model="haiku"), "debug it", choices)[0].id == (
        "claude-haiku-5-5"
    )
    assert unavailable(Selection(model="gpt-5"), choices)


@pytest.mark.parametrize(
    ("selection", "routed"),
    [
        (Selection(), ("claude-haiku-5-5", "low", "fast")),
        # A chosen model keeps the quick request's effort, not the thorough one's.
        (Selection(model="claude-sonnet-5-5"), ("claude-sonnet-5-5", "low", "fast")),
    ],
)
def test_joinerys_notes_ahead_of_a_request_never_route_it(
    monkeypatch: pytest.MonkeyPatch,
    selection: Selection,
    routed: tuple[str, str, str],
) -> None:
    """A headless run's time limit (or the chat's digest) goes ahead of the request:
    the request alone is routed, so a quick edit stays quick and keeps its effort."""
    bridge = Bridge("claude")
    bridge.model_choices = claude_model_choices("sonnet", ("low", "medium", "high"))
    sent: list[Prompt] = []

    async def run(message: Prompt) -> Any:
        sent.append(message)
        yield Done()

    monkeypatch.setattr(bridge._adapter, "run", run)
    request = "rename the player node to Hero"
    prompt = Prompt(
        text=time_budget_note(600) + "\n\n" + request,
        request=request,
        project_dir="/fixture",
        selection=selection,
    )

    async def turn() -> list[Any]:
        return [event async for event in bridge.send(prompt)]

    execution = next(e for e in asyncio.run(turn()) if isinstance(e, Execution))
    assert (execution.model, execution.effort, execution.mode) == routed
    assert sent[0].text == prompt.text
    # A later prompt of the turn whose text replaced the request is judged whole.
    fix = prompt.model_copy(update={"text": "Fix this: " + "word " * 50})
    assert fix.routed_text() == fix.text


def test_configured_model_reads_env_then_settings(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path))
    monkeypatch.delenv("ANTHROPIC_MODEL", raising=False)
    assert claude_configured_model() == ""
    (tmp_path / "settings.json").write_text(json.dumps({"model": "opus"}))
    assert claude_configured_model() == "opus"
    monkeypatch.setenv("ANTHROPIC_MODEL", "haiku")
    assert claude_configured_model() == "haiku"


class Started(Exception):
    """Stops the session at its process launch, with the arguments it had."""


def launch_args(
    monkeypatch: pytest.MonkeyPatch, prompt: Prompt, sources: bool = False
) -> list[str]:
    session = ClaudeSession()
    session.setting_sources = sources
    session.executable = "claude"
    session.gateway_socket = Path("gateway.sock")
    seen: list[str] = []

    async def spawn(*argv: Any, **_kw: Any) -> Any:
        seen.extend(str(a) for a in argv)
        raise Started

    monkeypatch.setattr("bridge.claude_session.asyncio.create_subprocess_exec", spawn)
    monkeypatch.setattr("bridge.claude_session.readonly_command", lambda argv, _p: argv)

    async def go() -> None:
        async for _ in session.send(prompt):
            pass

    with pytest.raises(Started):
        asyncio.run(go())
    return seen


def test_a_chosen_model_is_passed(monkeypatch: pytest.MonkeyPatch) -> None:
    args = launch_args(monkeypatch, Prompt(text="hi", project_dir="/p", model="opus"))
    assert args[args.index("--model") + 1] == "opus"
    assert "--model" not in launch_args(
        monkeypatch, Prompt(text="hi", project_dir="/p", model="")
    )


def test_a_session_skips_the_users_own_settings_but_signs_in_as_before(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path))
    (tmp_path / "settings.json").write_text(
        json.dumps(
            {
                "model": "opus",
                "env": {"ANTHROPIC_BASE_URL": "https://proxy.example"},
                "apiKeyHelper": "~/bin/key",
                "hooks": {"PreToolUse": [{"matcher": "Bash", "hooks": []}]},
                "enabledPlugins": {"caveman": True},
            }
        )
    )
    prompt = Prompt(text="hi", project_dir="/p")
    args = launch_args(monkeypatch, prompt, sources=True)
    assert args[args.index("--setting-sources") + 1] == "project,local"
    settings = json.loads(args[args.index("--settings") + 1])
    assert settings["env"] == {"ANTHROPIC_BASE_URL": "https://proxy.example"}
    assert settings["apiKeyHelper"] == "~/bin/key" and settings["model"] == "opus"
    assert "enabledPlugins" not in settings
    # Only Joinery's gate among the hooks: the user's own don't reach the session.
    # On Windows the gate is an encoded PowerShell command; decoded, it reads the same.
    assert "joinery" in decoded(json.dumps(settings["hooks"]))
    assert '"Bash"' not in json.dumps(settings["hooks"])
    # An older CLI without the flag runs as before.
    old = launch_args(monkeypatch, prompt)
    assert "--setting-sources" not in old
    assert "env" not in json.loads(old[old.index("--settings") + 1])


def test_a_session_is_never_reachable_through_claudes_own_remote_control(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Joinery Remote is the way in (ADR 0093): a user's "Enable Remote Control for
    all sessions" must not open a Joinery session around the sidebar's review."""
    monkeypatch.setenv("CLAUDE_CONFIG_DIR", str(tmp_path))
    (tmp_path / "settings.json").write_text(
        json.dumps({"remoteControlAtStartup": True, "disableRemoteControl": False})
    )
    for sources in (True, False):
        args = launch_args(monkeypatch, Prompt(text="hi", project_dir="/p"), sources)
        settings = json.loads(args[args.index("--settings") + 1])
        assert settings["disableRemoteControl"] is True
        assert settings["remoteControlAtStartup"] is False


#: Claude Code 2.1's help: the levels in brackets, wrapped onto the next line.
HELP = b"""Options:
  --disallowedTools, --disallowed-tools <tools...>
      Comma or space-separated list of tool names to deny
  --effort <level>                      Effort level for the current session
                                        (low, medium, high, xhigh, max)
  --environment <environment_id>        Create a new cloud session
"""


def test_the_effort_levels_are_the_ones_the_cli_lists() -> None:
    assert claude_efforts(HELP) == ("low", "medium", "high", "xhigh", "max")
    # A help that names the flag without its levels: the three every version takes.
    assert claude_efforts(b"  --effort <level>  Effort level\n  --model <m>\n") == (
        "low",
        "medium",
        "high",
    )
    assert claude_efforts(b"  --model <model>  Model for the session\n") == ()
    # An unknown word in the list is no level the picker offers.
    assert claude_efforts(b"  --effort <level>  (low, turbo, max)\n") == ("low", "max")


def test_every_model_offers_every_level_and_a_chosen_one_reaches_effort(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    choices = claude_model_choices("opus", claude_efforts(HELP))
    assert all(c.efforts == ("low", "medium", "high", "xhigh", "max") for c in choices)
    for effort in ("xhigh", "max"):
        model, routed, _ = route(
            Selection(model="claude-opus-5-5", effort=effort), "hi", choices
        )
        assert (model.id, routed) == ("claude-opus-5-5", effort)
        args = launch_args(
            monkeypatch,
            Prompt(text="hi", project_dir="/p", model=model.id, effort=routed),
        )
        assert args[args.index("--effort") + 1] == effort
    # Automatic passes no level of its own choosing beyond the model's default.
    assert "--effort" not in launch_args(
        monkeypatch, Prompt(text="hi", project_dir="/p")
    )


def test_the_session_offers_the_levels_its_help_listed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        "bridge.claude_session.claude_configured_model", lambda: "sonnet"
    )
    session = ClaudeSession()
    session.efforts = claude_efforts(HELP)
    choices = asyncio.run(session.models())
    assert all(c.efforts == ("low", "medium", "high", "xhigh", "max") for c in choices)


def test_usage_carries_the_plan_limits_and_the_cost() -> None:
    usage = ClaudeUsage()
    usage.read(
        {
            "type": "rate_limit_event",
            "rate_limit_info": {
                "status": "allowed",
                "unifiedWindows": {
                    "five_hour": {"utilization": 0.06, "resetsAt": 1797190800},
                    "seven_day": {"utilization": 0.01, "resetsAt": 1797732000},
                    "broken": {"utilization": "lots"},
                },
            },
        }
    )
    usage.read(
        {
            "type": "assistant",
            "message": {"model": "claude-haiku-5-5", "usage": {"input_tokens": 900}},
        }
    )
    result = {
        "type": "result",
        "total_cost_usd": 0.0176,
        "usage": {"input_tokens": 900, "output_tokens": 43},
        "modelUsage": {"claude-haiku-5-5": {"contextWindow": 1000000}},
    }
    first = usage.read(result)
    assert first is not None
    assert (first.context_used, first.context_window) == (900, 1000000)
    assert first.cost_usd == pytest.approx(0.0176)
    assert [(lim.window, lim.used, lim.resets_at) for lim in first.limits] == [
        ("five_hour", 0.06, 1797190800),
        ("seven_day", 0.01, 1797732000),
    ]
    # Each result carries its own turn's cost (ClaudeSession._turn_cost): the
    # chat's cost adds up.
    second = usage.read(result)
    assert second is not None and second.cost_usd == pytest.approx(0.0352)
