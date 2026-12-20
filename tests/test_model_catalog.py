"""The model picker lists every installed agent's models, from each CLI's own listing."""

from __future__ import annotations

import json

import pytest

from bridge import model_catalog
from bridge.model_catalog import (
    agent_models,
    antigravity_listing,
    catalog_event,
    codex_listing,
    opencode_listing,
)

CODEX = json.dumps(
    {
        "models": [
            {
                "slug": "gpt-6.2-sol",
                "display_name": "GPT-6.2-Sol",
                "description": "Fast, go-to model for coding and everyday work.",
                "default_reasoning_level": "low",
                "supported_reasoning_levels": [
                    {"effort": "low"},
                    {"effort": "high"},
                    {"effort": "persistent"},
                ],
                "visibility": "list",
                "priority": 2,
            },
            {
                "slug": "gpt-6.3-astra",
                "display_name": "GPT-6.3-Astra",
                "supported_reasoning_levels": [{"effort": "xhigh"}, {"effort": "low"}],
                "visibility": "list",
                "priority": 1,
            },
            {"slug": "codex-auto-review", "visibility": "hide", "priority": 3},
        ]
    }
)

AGY = (
    "gemini-4-neon-high\tGemini 4 Neon (High)\n"
    "gemini-4-neon-xhigh\tGemini 4 Neon (XHigh)\n"
    "gemini-4-neon-low\tGemini 4 Neon (Low)\n"
    "gemini-pro-orchestrator\tOrchestrator (Carbon)\n"
    "Fetching available models...\n"
)


def test_codex_lists_its_shown_models_in_its_order_with_their_levels() -> None:
    choices = codex_listing(CODEX, default="gpt-6.2-sol")
    assert [c.id for c in choices] == ["gpt-6.3-astra", "gpt-6.2-sol"]
    sol = choices[1]
    assert sol.name == "GPT-6.2-Sol" and sol.is_default
    # Least first; a level the picker has no name for ("persistent") is left out.
    assert sol.efforts == ("low", "high") and sol.default_effort == "low"
    assert choices[0].efforts == ("low", "xhigh")
    assert sol.hint.startswith("Fast")
    # No configured model: the first is Codex's default.
    assert codex_listing(CODEX)[0].is_default
    assert codex_listing("not json") == []


def test_opencode_names_each_model_and_hints_its_provider() -> None:
    choices = opencode_listing(
        "opencode-go/glm-5.3\nanthropic/claude-opus-5-5\n\nnoise"
    )
    assert [(c.id, c.name, c.hint) for c in choices] == [
        ("opencode-go/glm-5.3", "glm-5.3", "opencode-go"),
        ("anthropic/claude-opus-5-5", "claude-opus-5-5", "anthropic"),
    ]


def test_antigravity_lists_each_model_once_with_the_levels_its_lines_name() -> None:
    choices = antigravity_listing(AGY)
    assert [(c.id, c.name, c.efforts) for c in choices] == [
        ("gemini-4-neon", "Gemini 4 Neon", ("low", "high", "xhigh")),
        ("gemini-pro-orchestrator", "Orchestrator (Carbon)", ()),
    ]
    assert choices[0].is_default


def test_a_missing_cli_or_a_failed_listing_lists_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("bridge.model_catalog.shutil.which", lambda _p: None)
    assert agent_models("codex", lambda _a, _s: CODEX) == []
    monkeypatch.setattr("bridge.model_catalog.shutil.which", lambda p: f"/bin/{p}")
    assert agent_models("codex", lambda _a, _s: "") == []
    assert agent_models("nobody", lambda _a, _s: CODEX) == []


def test_the_catalog_holds_every_other_agent_from_its_own_listing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr("bridge.model_catalog.shutil.which", lambda p: f"/bin/{p}")
    monkeypatch.setattr(model_catalog, "codex_default", lambda: "")
    monkeypatch.setattr(model_catalog, "claude_configured_model", lambda: "opus")
    ran: list[list[str]] = []

    def run(argv: list[str], _seconds: float) -> str:
        ran.append(argv)
        listings = {
            "codex": CODEX,
            "opencode": "opencode-go/glm-5.3\n",
            "agy": AGY,
            "claude": "  --effort <level>  (low, medium, high, xhigh, max)\n",
        }
        return listings[argv[0].removeprefix("/bin/")]

    event = catalog_event("codex", run)
    assert event["kind"] == "model_catalog"
    agents = event["agents"]
    assert isinstance(agents, dict)
    # The connected agent's own models come in its `models` event.
    assert set(agents) == {"claude", "gemini", "opencode", "antigravity"}
    assert ["/bin/codex", "debug", "models"] not in ran
    opus = next(m for m in agents["claude"] if m["id"] == "claude-opus-5-5")
    assert opus["is_default"] and opus["efforts"] == (
        "low",
        "medium",
        "high",
        "xhigh",
        "max",
    )
    # Gemini CLI prints no list: its maintained one.
    assert agents["gemini"][0]["id"] == "gemini-4-neon"
