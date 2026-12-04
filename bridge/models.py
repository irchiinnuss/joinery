"""Account-discovered models and deterministic, provider-neutral turn routing."""

from __future__ import annotations

import re
from typing import Literal

from pydantic import BaseModel, ConfigDict


class ModelChoice(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    id: str
    name: str
    efforts: tuple[str, ...] = ()
    default_effort: str = ""
    is_default: bool = False
    #: One short line on what the model is good for ("" = none).
    hint: str = ""


class Selection(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    mode: Literal["auto", "fast", "thorough"] = "auto"
    model: str = ""
    effort: str = ""
    #: The highest effort this prompt runs at ("" = no limit): Joinery sets it on a
    #: routine to-do step (joinery.routing.step_effort_cap), never the sidebar.
    effort_cap: str = ""


#: Reasoning efforts from least to most, across providers.
EFFORT_ORDER = ("none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra")
#: What the editor calls each effort, whatever the provider names it (the
#: composer's EFFORT_NAMES says the same).
EFFORT_NAMES = {
    "none": "None",
    "minimal": "Minimal",
    "low": "Low",
    "medium": "Medium",
    "high": "High",
    "xhigh": "Extra high",
    "max": "Max",
    "ultra": "Ultra",
}


def capped(effort: str, cap: str, efforts: tuple[str, ...]) -> str:
    """``effort``, lowered to ``cap`` when it is above it and the model offers it."""
    if cap not in efforts or not {effort, cap} <= set(EFFORT_ORDER):
        return effort
    return cap if EFFORT_ORDER.index(effort) > EFFORT_ORDER.index(cap) else effort


def find(model: str, choices: list[ModelChoice]) -> ModelChoice | None:
    """The choice ``model`` names: its exact id, else, for a bare family alias such as
    "opus" or "haiku" (older settings, ``light_model``), the first choice whose id has
    it as a part ("claude-opus-5-5")."""
    exact = next((c for c in choices if c.id == model), None)
    if exact is not None or not re.fullmatch(r"[a-z]+", model):
        return exact
    return next(
        (c for c in choices if model in re.split(r"[-_/.:]", c.id.lower())), None
    )


def unavailable(selection: Selection, choices: list[ModelChoice]) -> bool:
    """True when the chosen model is not among the connected provider's choices."""
    return bool(selection.model) and find(selection.model, choices) is None


def effort_unavailable(selection: Selection, model: ModelChoice) -> bool:
    """True when the chosen effort is not among ``model``'s levels (`route` then
    falls back to Automatic for the turn, and the caller says so once)."""
    return bool(selection.effort) and selection.effort not in model.efforts


def route(
    selection: Selection,
    text: str,
    choices: list[ModelChoice],
    *,
    family_hints: bool = True,
) -> tuple[ModelChoice, str, str]:
    """Never invent a model or effort absent from the connected provider catalog.

    A chosen effort overrides the mode's; one the model doesn't offer falls back to
    Automatic for this turn, the same way an unavailable model does. Auto only treats short, single-purpose edits/questions as fast. Ambiguous
    requests retain the provider default; creative and multi-step work is thorough.
    Model family hints rank *discovered* choices, never establish entitlement.
    ``family_hints=False`` (``Agent.model_family_hints``) keeps the provider's
    default model for every mode and varies only the effort.
    """
    default = next((c for c in choices if c.is_default), None)
    default = default or (
        choices[0] if choices else ModelChoice(id="", name="Provider default")
    )
    mode = selection.mode
    if mode == "auto":
        words = text.lower().split()
        if (
            re.search(
                r"\b(debug|implement|design|model|hammer|texture|rig|animate|material|compose|refactor|sculpt)\b",
                text.lower(),
            )
            or len(words) > 45
        ):
            mode = "thorough"
        elif (
            len(words) <= 18
            and re.match(
                r"^(hello|hi\b|hey\b|what\b|where\b|list\b|show\b|rename\b|move\b|delete\b|remove\b|rotate\b|scale\b|duplicate\b)",
                text.lower(),
            )
            and not re.search(r"\b(and|then|all|every)\b", text.lower())
        ):
            mode = "fast"
    explicit = find(selection.model, choices) if selection.model else None
    if selection.model and explicit is None:
        # Chosen for another agent, or no longer offered: the provider's own choice, as
        # Automatic. The caller says so once (see `unavailable`).
        selection = selection.model_copy(update={"model": ""})
    model = explicit or default
    if not family_hints:
        pass  # The provider's default model; the mode still sets the effort.
    elif explicit is None and mode == "fast":
        model = next(
            (
                c
                for c in choices
                # "mini" as a word: every "gemini" id holds it.
                if re.search(
                    r"luna|(?<![a-z])mini(?![a-z])|flash|haiku|small",
                    c.id,
                    re.IGNORECASE,
                )
            ),
            default,
        )
    elif explicit is None and mode == "thorough":
        # Deep reasoning first; the most capable tier (Fable) when no such model is
        # offered: it is slower and dearer than thorough work needs.
        model = next(
            (
                c
                for pattern in (r"sol|opus|pro(?!vider)", r"fable")
                for c in choices
                if re.search(pattern, c.id, re.IGNORECASE)
            ),
            default,
        )
    if effort_unavailable(selection, model):
        selection = selection.model_copy(update={"effort": ""})
    effort = selection.effort or (
        model.default_effort if model.default_effort in model.efforts else ""
    )
    if not selection.effort and model.efforts:
        supported = [e for e in EFFORT_ORDER if e in model.efforts]
        if supported and mode == "fast":
            effort = supported[0]
        elif mode == "thorough":
            effort = (
                "high"
                if "high" in supported
                else supported[-1]
                if supported
                else effort
            )
    return model, capped(effort, selection.effort_cap, model.efforts), mode
