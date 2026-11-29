"""Model availability, turn overrides and privacy of performance evidence."""

import asyncio
import json
from pathlib import Path

import pytest

from bridge.acp_session import ACPSession
from bridge.codex_session import CodexSession
from bridge.host import Bridge
from bridge.models import (
    EFFORT_NAMES,
    EFFORT_ORDER,
    ModelChoice,
    Selection,
    effort_unavailable,
    route,
    unavailable,
)
from bridge.protocol import Done, Execution, Message, Models, Prompt
from joinery.timing import TurnTiming

CHOICES = [
    ModelChoice(
        id="available-sol",
        name="Strong",
        efforts=("low", "medium", "high"),
        default_effort="medium",
        is_default=True,
    ),
    ModelChoice(
        id="available-luna",
        name="Quick",
        efforts=("low", "high"),
        default_effort="high",
    ),
]


@pytest.mark.parametrize(
    "text,model,effort,mode",
    [
        ("hello", "available-luna", "low", "fast"),
        ("rename this box", "available-luna", "low", "fast"),
        ("move the selected object 2 metres", "available-luna", "low", "fast"),
        ("create a low poly hammer", "available-sol", "high", "thorough"),
        ("debug this script", "available-sol", "high", "thorough"),
        ("delete everything and rebuild it", "available-sol", "medium", "auto"),
        ("make this better", "available-sol", "medium", "auto"),
    ],
)
def test_auto_routes_only_recognized_simple_requests_to_the_discovered_fast_model(
    text, model, effort, mode
):
    choice, selected_effort, selected_mode = route(Selection(), text, CHOICES)
    assert (choice.id, selected_effort, selected_mode) == (model, effort, mode)


def test_explicit_model_and_effort_override_automatic_routing():
    choice, effort, _ = route(
        Selection(model="available-sol", effort="high", mode="fast"), "hello", CHOICES
    )
    assert choice.id == "available-sol" and effort == "high"


def test_a_routine_step_runs_at_medium_at_most():
    routine = Selection(model="available-sol", effort="high", effort_cap="medium")
    assert route(routine, "wire the door", CHOICES)[1] == "medium"
    # Thorough picks high for a request; its routine steps are still capped.
    thorough = Selection(mode="thorough", effort_cap="medium")
    assert route(thorough, "wire the door", CHOICES)[1] == "medium"
    assert route(Selection(mode="thorough"), "wire the door", CHOICES)[1] == "high"
    # A cap only lowers, and only to an effort the model offers.
    low = Selection(model="available-sol", effort="low", effort_cap="medium")
    assert route(low, "wire the door", CHOICES)[1] == "low"
    quick = Selection(model="available-luna", effort="high", effort_cap="medium")
    assert route(quick, "wire the door", CHOICES)[1] == "high"


#: Antigravity CLI's catalog (agy 1.5.17 `agy models`), in its own order.
AGY_CHOICES = [
    ModelChoice(id="gemini-4-neon-high", name="Gemini 4 Neon (High)", is_default=True),
    ModelChoice(id="gemini-4-argon-high", name="Gemini 4 Argon (High)"),
    ModelChoice(id="gemini-pro-orchestrator-neon", name="Gemini Pro Orchestrator Neon"),
    ModelChoice(id="gemini-3.8-flash-high", name="Gemini 3.8 Flash (High)"),
    ModelChoice(id="claude-opus-5-5-high", name="Claude Opus 5.5 (High)"),
]


def test_without_family_hints_automatic_keeps_the_agents_default_model():
    # By family name a thorough turn would take the orchestrator ("pro"), and a
    # quick one Flash: Antigravity CLI keeps the model it offers as its default
    # instead.
    thorough = Selection(mode="thorough")
    assert route(thorough, "hello", AGY_CHOICES)[0].id == "gemini-pro-orchestrator-neon"
    for text in ("hello", "implement a door that opens and closes"):
        for mode in ("auto", "fast", "thorough"):
            choice, _effort, _mode = route(
                Selection(mode=mode), text, AGY_CHOICES, family_hints=False
            )
            assert choice.id == "gemini-4-neon-high", (text, mode)
    # The user's own choice still wins.
    chosen = Selection(model="gemini-3.8-flash-high")
    assert (
        route(chosen, "hello", AGY_CHOICES, family_hints=False)[0].id
        == "gemini-3.8-flash-high"
    )


def test_the_bridge_routes_antigravity_by_its_default_model(monkeypatch):
    bridge = Bridge("antigravity")
    bridge.model_choices = AGY_CHOICES
    sent = []

    class Ready:
        ready = True

        async def run(self, message):
            sent.append(message)
            yield Done(ok=True)

    monkeypatch.setattr(bridge, "_adapter", Ready())

    async def run():
        return [
            event
            async for event in bridge.send(
                Prompt(
                    text="implement a door that opens",
                    project_dir="/fixture",
                    selection=Selection(),
                )
            )
        ]

    events = asyncio.run(run())
    assert sent[0].model == "gemini-4-neon-high"
    assert (
        next(e for e in events if e.kind == "execution").model == "gemini-4-neon-high"
    )


def test_an_effort_the_model_lacks_falls_back_to_automatic_for_the_turn():
    # The model changed, or the provider's list did: no error mid-turn, the mode's
    # own effort instead. The caller says so once (see `effort_unavailable`).
    stale = Selection(model="available-luna", effort="ultra", mode="thorough")
    luna = CHOICES[1]
    assert effort_unavailable(stale, luna)
    assert not effort_unavailable(Selection(effort="high"), luna)
    assert not effort_unavailable(Selection(), luna)
    choice, effort, mode = route(stale, "hello", CHOICES)
    assert (choice.id, effort, mode) == ("available-luna", "high", "thorough")
    fast = stale.model_copy(update={"mode": "fast"})
    assert route(fast, "hello", CHOICES)[1] == "low"


def test_an_explicit_effort_overrides_the_mode_and_keeps_the_routine_cap():
    xhigh = ModelChoice(
        id="neon",
        name="Neon",
        efforts=("low", "medium", "high", "xhigh"),
        is_default=True,
    )
    for mode in ("auto", "fast", "thorough"):
        chosen = Selection(mode=mode, effort="xhigh")
        assert route(chosen, "hello", [xhigh])[1] == "xhigh", mode
    routine = Selection(effort="xhigh", effort_cap="medium")
    assert route(routine, "hello", [xhigh])[1] == "medium"
    # A model this agent lacks: its effort still applies to the default model.
    other = Selection(model="other-agents-model", effort="xhigh")
    assert route(other, "hello", [xhigh])[:2] == (xhigh, "xhigh")


def test_effort_names_cover_every_level():
    assert set(EFFORT_NAMES) == set(EFFORT_ORDER)
    assert EFFORT_NAMES["xhigh"] == "Extra high"


def test_a_model_this_provider_lacks_falls_back_to_automatic():
    # Chosen under another agent (Codex's model, now on Claude Code): the provider's
    # own routing, and its effort goes with it.
    stale = Selection(model="other-agents-model", effort="ultra", mode="thorough")
    assert unavailable(stale, CHOICES) and not unavailable(Selection(), CHOICES)
    assert not unavailable(Selection(model="available-luna"), CHOICES)
    choice, effort, mode = route(stale, "hello", CHOICES)
    assert (choice.id, effort, mode) == ("available-sol", "high", "thorough")


def test_the_bridge_says_once_that_a_chosen_model_is_unavailable(monkeypatch):
    bridge = Bridge("claude")
    bridge.model_choices = CHOICES
    sent: list[Prompt] = []

    async def run(message):
        sent.append(message)
        yield Done()

    monkeypatch.setattr(bridge._adapter, "run", run)
    prompt = Prompt(
        text="hello", project_dir="/fixture", selection=Selection(model="gpt-old")
    )

    async def turn():
        return [event async for event in bridge.send(prompt)]

    first, second = asyncio.run(turn()), asyncio.run(turn())
    notes = [e for e in first if isinstance(e, Message)]
    assert len(notes) == 1 and "Claude Code doesn't offer gpt-old" in notes[0].text
    assert not any(isinstance(e, Message) for e in second)
    assert first[-1].ok and sent[0].model in {c.id for c in CHOICES}


def test_the_bridge_says_once_that_a_chosen_effort_is_unavailable(monkeypatch):
    bridge = Bridge("claude")
    bridge.model_choices = CHOICES
    sent: list[Prompt] = []

    async def run(message):
        sent.append(message)
        yield Done()

    monkeypatch.setattr(bridge._adapter, "run", run)
    prompt = Prompt(
        text="hello",
        project_dir="/fixture",
        selection=Selection(model="available-luna", effort="xhigh", mode="thorough"),
    )

    async def turn():
        return [event async for event in bridge.send(prompt)]

    first, second = asyncio.run(turn()), asyncio.run(turn())
    notes = [e for e in first if isinstance(e, Message)]
    assert len(notes) == 1 and notes[0].level == "warn"
    assert "Quick doesn't offer Extra high effort" in notes[0].text
    assert not any(isinstance(e, Message) for e in second)
    # Automatic for the turn: the mode's own effort.
    assert sent[0].effort == "high" and first[-1].ok


def test_the_bridge_judges_the_effort_by_the_model_the_agent_switched_to(monkeypatch):
    # Antigravity CLI lists the levels of its current model only: Argon lacks Extra
    # high, Neon has it. The bridge waits for the agent's own route after the
    # switch before it says anything.
    argon = ModelChoice(
        id="argon", name="Argon", efforts=("low", "medium", "high"), is_default=True
    )
    neon = ModelChoice(id="neon", name="Neon", efforts=("low", "medium", "high"))
    switched = [
        argon.model_copy(
            update={"is_default": False, "efforts": neon.efforts + ("xhigh",)}
        ),
        neon.model_copy(update={"efforts": neon.efforts + ("xhigh",)}),
    ]
    for after, said in ((switched, False), ([argon, neon], True)):
        bridge = Bridge("antigravity")
        bridge.model_choices = [argon, neon]

        async def run(message, after=after):
            effort = "xhigh" if any("xhigh" in c.efforts for c in after) else "high"
            yield Models(models=after)
            yield Execution(model="neon", name="Neon", effort=effort, mode="auto")
            yield Done()

        monkeypatch.setattr(bridge._adapter, "run", run)
        prompt = Prompt(
            text="hello",
            project_dir="/fixture",
            selection=Selection(model="neon", effort="xhigh"),
        )

        async def turn(bridge=bridge, prompt=prompt):
            return [event async for event in bridge.send(prompt)]

        events = asyncio.run(turn())
        notes = [e for e in events if isinstance(e, Message)]
        assert bool(notes) == said, after
        if said:
            # Said before the reply, after the agent's own route.
            assert events.index(notes[0]) == len(events) - 2


def test_single_model_endpoints_and_missing_inventory_keep_provider_defaults():
    for choices in [[], [ModelChoice(id="custom", name="Custom", is_default=True)]]:
        choice, effort, _ = route(Selection(mode="fast"), "hello", choices)
        assert choice.id == ("custom" if choices else "") and effort == ""


def test_routing_preserves_original_prompt_and_selection_snapshot():
    prompt = Prompt(
        text="rename this", project_dir="/fixture", selection=Selection(mode="fast")
    )
    choice, effort, _ = route(prompt.selection, prompt.text, CHOICES)
    routed = prompt.model_copy(update={"model": choice.id, "effort": effort})
    assert prompt.model == "" and routed.selection == prompt.selection


def test_codex_models_read_all_pages_and_exclude_hidden_duplicates(monkeypatch):
    session = CodexSession()
    pages = iter(
        [
            {
                "data": [
                    {
                        "model": "one",
                        "displayName": "One",
                        "isDefault": True,
                        "supportedReasoningEfforts": [{"reasoningEffort": "low"}],
                    }
                ],
                "nextCursor": "second",
            },
            {
                "data": [
                    {"model": "hidden", "hidden": True},
                    {"model": "one"},
                    {"model": "two"},
                ]
            },
        ]
    )
    calls = []

    async def request(method, args):
        calls.append((method, args))
        return next(pages)

    monkeypatch.setattr(session, "request", request)
    models = asyncio.run(session.models())
    assert [m.id for m in models] == ["one", "two"]
    assert models[0].efforts == ("low",) and models[0].is_default
    assert calls[1][1]["cursor"] == "second"


def test_codex_custom_api_profile_never_substitutes_subscription_catalog(monkeypatch):
    session = CodexSession()
    session.profile_model = "verified-endpoint-model"

    async def forbidden(*_):
        pytest.fail("Custom profile must keep its verified endpoint model")

    monkeypatch.setattr(session, "request", forbidden)
    assert asyncio.run(session.models())[0].id == "verified-endpoint-model"


def test_timing_records_monotonic_spans_first_response_and_bounds_history(
    tmp_path: Path, monkeypatch
):
    clock = [10.0]
    monkeypatch.setattr("joinery.timing.time.monotonic", lambda: clock[0])
    trace = TurnTiming()
    clock[0] = 10.25
    trace.response()
    with trace.span("tools"):
        clock[0] = 10.5
    trace.response()
    report = trace.save(tmp_path, "done")
    assert report["total_ms"] == 500 and report["first_response_ms"] == 250
    assert report["phases_ms"] == {"tools": 250}
    assert set(report) == {
        "kind",
        "id",
        "outcome",
        "model",
        "effort",
        "mode",
        "total_ms",
        "first_response_ms",
        "phases_ms",
        "nested_ms",
        "within",
    }
    for _ in range(205):
        trace.save(tmp_path, "cancelled")
    history = (tmp_path / ".joinery/latency.jsonl").read_text().splitlines()
    assert len(history) == 200 and json.loads(history[-1])["outcome"] == "cancelled"


def test_codex_turn_model_override_does_not_restart_or_replace_the_thread(monkeypatch):
    session = CodexSession()
    session.thread_id = "existing-thread"
    calls = []

    async def request(method, params):
        calls.append((method, params))
        await session._events.put(
            {
                "method": "turn/completed",
                "params": {
                    "threadId": "existing-thread",
                    "turn": {"id": "turn-one", "status": "completed"},
                },
            }
        )
        return {"turn": {"id": "turn-one"}}

    monkeypatch.setattr(session, "request", request)

    async def run():
        return [
            event
            async for event in session.send(
                Prompt(
                    text="hello",
                    project_dir="/fixture",
                    model="available-luna",
                    effort="low",
                )
            )
        ]

    assert asyncio.run(run())[-1].ok
    assert len(calls) == 1 and calls[0][0] == "turn/start"
    assert calls[0][1]["threadId"] == "existing-thread"
    assert calls[0][1]["model"] == "available-luna" and calls[0][1]["effort"] == "low"


def acp_config(model="quick", effort="medium", levels=("low", "medium", "high")):
    return [
        {
            "id": "provider-model",
            "category": "model",
            "type": "select",
            "currentValue": model,
            "options": [
                {
                    "group": "available",
                    "options": [
                        {"value": "quick", "name": "Quick"},
                        {"value": "strong", "name": "Strong"},
                    ],
                }
            ],
        },
        {
            "id": "provider-thinking",
            "category": "thought_level",
            "type": "select",
            "currentValue": effort,
            "options": [{"value": level, "name": level} for level in levels],
        },
    ]


def test_acp_preferred_config_models_and_model_dependent_efforts_are_revalidated(
    monkeypatch,
):
    session = ACPSession("gemini")
    session.session_id = "existing"
    session.load_config(acp_config())
    assert [m.id for m in session.model_choices] == ["quick", "strong"]
    calls = []

    async def request(method, params, *args):
        calls.append((method, params))
        if method == "session/set_config_option":
            # Changing the model removes low effort; automatic routing must use
            # the newly reported levels instead of sending the stale value.
            return {"configOptions": acp_config("strong", "high", ("high",))}
        return {"stopReason": "end_turn"}

    monkeypatch.setattr(session, "request", request)

    async def run():
        return [
            event
            async for event in session.send(
                Prompt(
                    text="hello",
                    project_dir="/fixture",
                    model="strong",
                    effort="low",
                    selection=Selection(mode="fast", model="strong"),
                )
            )
        ]

    events = asyncio.run(run())
    assert events[-1].ok
    assert [m for m, _ in calls] == ["session/set_config_option", "session/prompt"]
    assert next(e for e in events if e.kind == "execution").effort == "high"
    assert calls[0][1] == {
        "sessionId": "existing",
        "configId": "provider-model",
        "value": "strong",
    }


def test_acp_falls_back_when_the_model_change_removes_the_explicit_effort(
    monkeypatch,
):
    session = ACPSession("opencode")
    session.session_id = "existing"
    session.load_config(acp_config())

    async def request(method, params, *args):
        if method == "session/prompt":
            return {"stopReason": "end_turn"}
        assert method == "session/set_config_option"
        return {"configOptions": acp_config("strong", "high", ("high",))}

    monkeypatch.setattr(session, "request", request)

    async def run():
        return [
            event
            async for event in session.send(
                Prompt(
                    text="hello",
                    project_dir="/fixture",
                    model="strong",
                    selection=Selection(model="strong", effort="low"),
                )
            )
        ]

    # Automatic for this turn, by the new model's own levels; the bridge says so.
    events = asyncio.run(run())
    assert next(e for e in events if e.kind == "execution").effort == "high"
    assert events[-1].ok


def test_latency_evidence_refuses_symlinks_outside_the_project(tmp_path: Path):
    project = tmp_path / "project"
    (project / ".joinery").mkdir(parents=True)
    protected = tmp_path / "existing.txt"
    protected.write_text("untouched")
    (project / ".joinery/latency.jsonl").symlink_to(protected)
    with pytest.raises(ValueError):
        TurnTiming().save(project, "done")
    assert protected.read_text() == "untouched"


def test_acp_api_profile_filters_other_configured_provider_models():
    session = ACPSession("opencode")
    session.profile_model = "verified-model"
    session.load_config(
        [
            {
                "id": "model",
                "category": "model",
                "type": "select",
                "currentValue": "joinery/verified-model",
                "options": [
                    {"value": "joinery/verified-model", "name": "Verified API model"},
                    {"value": "other-provider/model", "name": "Other account"},
                ],
            }
        ]
    )
    assert [choice.id for choice in session.model_choices] == ["joinery/verified-model"]


def test_a_quick_turn_finds_mini_as_a_word_never_inside_gemini():
    # "gemini" holds "mini": a fast turn must take Flash, not the first Gemini id.
    choice, _effort, mode = route(Selection(mode="fast"), "hello", AGY_CHOICES)
    assert (choice.id, mode) == ("gemini-3.8-flash-high", "fast")
    minis = [
        ModelChoice(id="gpt-big", name="Big", is_default=True),
        ModelChoice(id="gpt-6-mini", name="Mini"),
    ]
    assert route(Selection(mode="fast"), "hello", minis)[0].id == "gpt-6-mini"


def test_acp_automatic_effort_returns_to_the_agents_own_level(monkeypatch):
    # Antigravity CLI keeps the last level set for the whole session, so its current
    # value stops being its own choice once Joinery sets one. Automatic goes back to
    # the level the agent had before, never stays on an explicit Extra high.
    levels = ("low", "medium", "high", "xhigh")
    session = ACPSession("antigravity")
    session.session_id = "existing"
    session.load_config(acp_config("quick", "medium", levels))
    calls = []

    async def request(method, params, *args):
        calls.append((method, params))
        if method == "session/set_config_option":
            return {"configOptions": acp_config("quick", params["value"], levels)}
        return {"stopReason": "end_turn"}

    monkeypatch.setattr(session, "request", request)

    async def turn(selection):
        prompt = Prompt(
            text="make the lamp a little brighter",
            project_dir="/fixture",
            model="quick",
            selection=selection,
        )
        return [event async for event in session.send(prompt)]

    async def both():
        return await turn(Selection(model="quick", effort="xhigh")), await turn(
            Selection(model="quick")
        )

    first, second = asyncio.run(both())
    assert next(e for e in first if e.kind == "execution").effort == "xhigh"
    assert session.model_choices[0].efforts == levels
    assert next(e for e in second if e.kind == "execution").effort == "medium"
    values = [p["value"] for m, p in calls if m == "session/set_config_option"]
    assert values == ["xhigh", "medium"]
