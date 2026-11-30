"""The agents' ``team_conflicts`` and ``team_settle`` (gateway RPC, every provider).

``team_conflicts`` reads what a merge left open (``team_settle.conflicts``);
``team_settle`` stages Journeyman's picks in the session's own change, like any
write, so the result reaches the user as one ordinary pending change. Binary
replays are real tool work done before the call, through the owning tool's typed
ops in the same change (Rule Zero intact). See ``joinery.team_settle``.
"""

from __future__ import annotations

from typing import Any

from joinery import team_settle
from joinery.gateway import ProjectGateway


async def call(
    gateway: ProjectGateway, method: str, params: dict[str, Any]
) -> dict[str, Any]:
    if method == "team_conflicts":
        return team_settle.conflicts(gateway.project)
    picks = params.get("picks")
    if not isinstance(picks, list):
        raise ValueError("picks is a list of {path, outcome, reason, text?}.")  # noqa: TRY004 - said to the agent
    if gateway.turn is not None:
        gateway.turn.admit_mutation()
    async with gateway.call_lock:
        tx = gateway.staging()
        result = team_settle.tool_settle(gateway.project, tx, picks)
        if gateway.claims.contended():
            gateway.claim_stage(strict=True)
    return result
