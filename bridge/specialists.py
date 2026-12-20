"""Bounded, cancellable inspection agents behind a read-only gateway endpoint."""

from __future__ import annotations

import asyncio
from collections.abc import Awaitable, Callable

from bridge.host import Bridge
from bridge.models import Selection
from bridge.protocol import Done, Execution, Message, MessageDelta, Prompt, Usage
from bridge.reviewer import record_turn
from joinery import metrics
from joinery.gateway import ProjectGateway
from joinery.gateway_rpc import GatewayRPC

#: The longest answer one specialist gives back to the agent that asked.
ANSWER_CHARS = 8000
#: How long one specialist may take.
SECONDS = 90


class Specialists:
    def __init__(
        self,
        gateway: ProjectGateway,
        agent: str,
        profile: str,
        on_stop: Callable[[str], Awaitable[None]] | None = None,
    ) -> None:
        self.gateway = gateway
        self.agent = agent
        self.profile = profile
        self.tasks: set[asyncio.Task[dict[str, str]]] = set()
        self.limit = asyncio.Semaphore(2)
        self.on_stop = on_stop

    async def inspect(self, tasks: list[dict[str, str]]) -> list[dict[str, str]]:
        if not 1 <= len(tasks) <= 2:
            raise ValueError("Delegate at most two independent inspection questions.")
        jobs = [asyncio.create_task(self._run(job)) for job in tasks]
        self.tasks.update(jobs)
        try:
            return await asyncio.gather(*jobs)
        finally:
            for job in jobs:
                if not job.done():
                    job.cancel()
            await asyncio.gather(*jobs, return_exceptions=True)
            self.tasks.difference_update(jobs)

    async def _run(self, job: dict[str, str]) -> dict[str, str]:
        """One question, answered. What the specialist found is kept however it ends:
        an answer past ``ANSWER_CHARS`` is cut there and one that runs out of time is
        given as far as it got, each saying so, rather than thrown away with the work
        that went into it. Its tokens are recorded with the change's other agents."""
        async with self.limit:
            child = Bridge(self.agent, inspection_only=True)
            endpoint = GatewayRPC(self.gateway, self.on_stop, inspection_only=True)
            parts: list[str] = []
            model = ""
            usage: Usage | None = None
            clock = metrics.Clock()

            def found(note: str = "") -> str:
                text = "".join(parts)[:ANSWER_CHARS]
                return text + ("\n" + note if text and note else note)

            try:
                async with asyncio.timeout(SECONDS):
                    self.gateway.progress("Inspecting in parallel…")
                    await endpoint.start()
                    child.bind_gateway(endpoint.path)
                    await child.connect(self.gateway.project, self.profile)
                    success = False
                    cut = False
                    prompt = Prompt(
                        text="Read-only inspection. Return concise findings and evidence. Never make changes or delegate. Question:\n"
                        + job["question"],
                        project_dir=str(self.gateway.project),
                        editor_context=self.gateway.editor_context,
                        selection=Selection(mode="fast"),
                    )
                    async for event in child.send(prompt):
                        if isinstance(event, Execution):
                            model = event.name or event.model
                        elif isinstance(event, Usage):
                            usage = event
                        elif isinstance(event, (Message, MessageDelta)):
                            parts.append(event.text)
                            if sum(len(part) for part in parts) > ANSWER_CHARS:
                                cut = True
                                break
                        elif isinstance(event, Done):
                            success = event.ok
                    if cut:
                        return {
                            "name": job["name"],
                            "status": "cut",
                            "text": found(
                                f"(Cut here: the answer passed {ANSWER_CHARS} characters. "
                                "Ask a narrower question for the rest.)"
                            ),
                        }
                    return {
                        "name": job["name"],
                        "status": "done" if success else "failed",
                        "text": found(),
                    }
            except TimeoutError:
                return {
                    "name": job["name"],
                    "status": "failed",
                    "text": found(f"(Stopped here: it ran out of its {SECONDS} seconds.)"),
                }
            except (OSError, RuntimeError, ValueError) as exc:
                return {"name": job["name"], "status": "failed", "text": found(str(exc))}
            finally:
                await child.close()
                await endpoint.close()
                record_turn(
                    self.gateway, "specialist", self.agent, model, usage, clock, "light"
                )

    async def close(self) -> None:
        for task in self.tasks:
            task.cancel()
        await asyncio.gather(*self.tasks, return_exceptions=True)
        self.tasks.clear()
