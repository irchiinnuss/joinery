"""Keeps the open chat's saved file (joinery.chats) in step with the conversation.

The sidebar names the chat each prompt belongs to ("" for a new one). Before the turn,
:meth:`ChatRecorder.switch` makes it the open chat: the provider's own session is resumed
when it is the same provider and connection that saved it and the provider still has
it; otherwise a fresh session starts and the first prompt carries a compact summary of
the old chat; a resumed session's first prompt carries a digest of what changed in the
project since its last turn instead (chats.since_digest). A session grown big is not
continued for a new request: the request starts a fresh session whose first prompt
carries a short digest (joinery.request_digest), unless it is a follow-up of a turn
that finished; a turn that stopped is always carried on from the digest. A chat rewound or branched from the sidebar (joinery.chats, ADR 0080)
always continues in a fresh session from its summary: a rewound chat's ``epoch``
changed, and a branch has no provider handle. Everything the host then shows the
sidebar is recorded as it goes.
Recording never stops a turn: a chat that can't be saved only stops being saved.
"""

from __future__ import annotations

import contextlib
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any, Protocol

from joinery import chats, request_digest
from joinery.session_summary import FileSummaryStore, SessionSummary

#: Task states worth a line in the saved chat.
TASK_OUTCOMES = frozenset(
    {"in_review", "accepted", "discarded", "done", "failed", "stopped"}
)


class Sessions(Protocol):
    """What the recorder needs from the bridge."""

    @property
    def handle(self) -> str: ...

    async def resume(self, handle: str) -> bool: ...

    async def new_session(self) -> None: ...


class ChatRecorder:
    def __init__(self, project: Path, provider: str, profile: str = "") -> None:
        self.project = project
        self.provider = provider
        self.profile = profile
        #: The open chat ("" until the first prompt of a new chat).
        self.chat_id = ""
        #: The old chat's summary, sent ahead of the next prompt.
        self._prime = ""
        #: The provider session already holds a conversation (a turn ran or one resumed).
        self._used = False
        self._reply: list[str] = []
        self._steps: list[str] = []
        self._model = ""
        self._broken = False
        #: Where a session summary goes when no chat can be saved.
        self._summaries = FileSummaryStore(project)
        #: The last state recorded for each parallel task.
        self._tasks: dict[str, str] = {}
        #: The last state recorded for each variant group.
        self._groups: dict[str, str] = {}
        #: The open chat's rewind count when it was opened.
        self._epoch = 0
        #: How the open chat's last turn ended ("done", "failed", "stopped"…).
        self._outcome = ""

    async def switch(
        self,
        chat_id: str,
        sessions: Sessions,
        *,
        follow_up: bool = False,
        context: int = 0,
        build: bool = False,
    ) -> dict[str, Any] | None:
        """Open [chat_id] before a prompt ("" starts a new chat). Returns the event that
        tells the sidebar how it continued, or None when nothing changed.

        ``context`` is how many tokens the open provider session holds now; a big one
        is not continued for a new request unless it is a ``follow_up`` (the digest,
        joinery.request_digest). The ``build`` of a planned to-do starts fresh."""
        if chat_id == self.chat_id and not chat_id and not self._used:
            return None
        try:
            meta = chats.read(self.project, chat_id)[0] if chat_id else None
        except (OSError, ValueError):
            meta = None
        epoch = int((meta or {}).get("epoch", 0) or 0)
        rewound = chat_id == self.chat_id and meta is not None
        if rewound and epoch == self._epoch:
            if self._used and request_digest.starts_fresh(
                context,
                request_digest.fresh_at(self.project),
                follow_up=follow_up,
                stalled=request_digest.is_stalled(self._outcome),
                build=build,
            ):
                return await self._fresh(chat_id, sessions)
            return None
        if meta is None:
            # A new chat, or one that is gone: the provider starts over.
            if self._used:
                await sessions.new_session()
            self.chat_id, self._prime, self._used = "", "", False
            self._broken = False
            return None
        mode = "summary"
        same = (
            str(meta.get("provider", "")) == self.provider
            and str(meta.get("profile", "")) == self.profile
        )
        handle = str(meta.get("handle", ""))
        if not rewound and same and handle and self._too_big(meta, follow_up):
            # The saved session is big: this request starts fresh from the digest.
            return await self._fresh(chat_id, sessions, meta)
        if not rewound and same and handle and await sessions.resume(handle):
            mode = "resumed"
            # The session remembers the talk, not what the user decided or edited
            # since: the first prompt carries a digest of that (chats.since_digest).
            with contextlib.suppress(OSError, ValueError):
                self._prime = chats.since_digest(self.project, chats.turn_ended(meta))
        else:
            if self._used:
                await sessions.new_session()
            _, entries = chats.read(self.project, chat_id)
            self._prime = chats.summary(self.project, meta, entries)
        self.chat_id = chat_id
        self._epoch = epoch
        self._used = mode == "resumed"
        self._broken = False
        self._save(
            lambda: chats.append(
                self.project,
                chat_id,
                {"type": "session", "provider": self.provider, "mode": mode},
            )
        )
        if mode == "summary":
            self._save(
                lambda: chats.update(
                    self.project,
                    chat_id,
                    provider=self.provider,
                    profile=self.profile,
                    handle="",
                )
            )
        return {
            "kind": "chat",
            "chat_id": chat_id,
            "mode": mode,
            "message": (chats.REWOUND_NOTE if rewound else chats.SUMMARY_NOTE)
            if mode == "summary"
            else chats.RESUMED_NOTE,
        }

    def _too_big(self, meta: dict[str, Any], follow_up: bool) -> bool:
        """A saved chat whose session is too big to resume for this request."""
        try:
            context = int(float(meta.get("context") or 0))
        except (TypeError, ValueError):
            context = 0
        outcome = ""
        if context:
            with contextlib.suppress(OSError, ValueError):
                outcome = request_digest.last_outcome(
                    chats.read(self.project, str(meta.get("id", "")))[1]
                )
        return request_digest.starts_fresh(
            context,
            request_digest.fresh_at(self.project),
            follow_up=follow_up,
            stalled=request_digest.is_stalled(outcome),
        )

    async def _fresh(
        self,
        chat_id: str,
        sessions: Sessions,
        meta: dict[str, Any] | None = None,
    ) -> dict[str, Any]:
        """Go on with [chat_id] in a fresh provider session whose first prompt carries
        the digest (joinery.request_digest), not the old conversation."""
        if self._used:
            await sessions.new_session()
        digest = ""
        with contextlib.suppress(OSError, ValueError):
            saved, entries = chats.read(self.project, chat_id)
            # A reopened chat also hears what changed since its last turn; an open
            # one's own turns already say it.
            since = chats.turn_ended(saved) if meta is not None else 0.0
            digest = request_digest.build(
                self.project, chat=(saved, entries), since=since
            )
        self._prime = digest
        self.chat_id = chat_id
        self._epoch = int((meta or {}).get("epoch", self._epoch) or 0)
        self._used = False
        self._broken = False
        self._outcome = ""
        self._save(
            lambda: chats.append(
                self.project,
                chat_id,
                {"type": "session", "provider": self.provider, "mode": "fresh"},
            )
        )
        return {"kind": "chat", "chat_id": chat_id, "mode": "fresh", "message": ""}

    def begin(
        self, data: dict[str, Any], attachments: tuple[str, ...]
    ) -> tuple[str, dict[str, Any] | None]:
        """Record the user's request. Returns the text for the agent (with the old chat's
        summary ahead of it, once) and, for a new chat, the event naming it."""
        text = str(data.get("text", ""))
        event: dict[str, Any] | None = None
        if not self.chat_id:
            if not self._prime and request_digest.fresh_at(self.project) > 0:
                # A new chat starts from Joinery's record of the project.
                with contextlib.suppress(OSError, ValueError):
                    self._prime = request_digest.for_new_chat(self.project)
            try:
                self.chat_id = chats.create(
                    self.project, text, self.provider, self.profile
                )
                self._epoch = 0
                event = {
                    "kind": "chat",
                    "chat_id": self.chat_id,
                    "mode": "new",
                    "message": chats.NEW_NOTE,
                }
            except (OSError, ValueError):
                self._broken = True
        targets = data.get("targets", [])
        self._save(
            lambda: chats.append(
                self.project,
                self.chat_id,
                {
                    "type": "user",
                    "text": text,
                    "targets": [t for t in targets if isinstance(t, dict)]
                    if isinstance(targets, list)
                    else [],
                    "attachments": list(attachments),
                },
            )
        )
        self._reply, self._steps = [], []
        if self._prime:
            return self._prime + "\n\n" + text, event
        return text, event

    def observe(self, event: dict[str, Any]) -> None:
        """Record one event the host shows the sidebar."""
        if not self.chat_id or self._broken:
            return
        kind = event.get("kind")
        if kind == "variants":
            self._observe_variants(event)
            return
        if event.get("task_id") and "chat_id" in event:
            # A turn running in another chat beside this one (a chat task): that
            # chat's own recorder keeps it, so it is never this chat's.
            return
        if event.get("task_id"):
            self._observe_task(event)
            return
        if kind == "message_delta":
            if event.get("new_message") and self._reply:
                self._flush()
            self._reply.append(str(event.get("text", "")))
        elif kind == "message":
            self._flush()
            text = str(event.get("text", ""))
            level = str(event.get("level", "info"))
            entry: dict[str, Any] = (
                {"type": "agent", "text": text}
                if level == "info"
                else {"type": "notice", "text": text, "level": level}
            )
            self._save(lambda: chats.append(self.project, self.chat_id, entry))
        elif kind in {"progress", "trail", "tests"}:
            # Each step on the work trail as it starts, so a reopened chat shows it;
            # a test run by its summary once it is done.
            state = event.get("state", "running")
            if kind == "trail" and state == "skipped":
                # A call the agent's own permission layer skipped: a quiet step
                # when the chat reopens, as it was shown (never a refusal).
                skipped: dict[str, Any] = {
                    "type": "step",
                    "text": str(event.get("text", "")),
                    "skipped": True,
                }
                self._flush()
                self._save(lambda: chats.append(self.project, self.chat_id, skipped))
                return
            if kind == "trail" and state != "running":
                return
            if kind == "tests" and not event.get("done"):
                return
            text = str(event.get("summary" if kind == "tests" else "text", "")).strip()
            if text and text not in self._steps:
                # The words before a step are a message of their own, saved before
                # it: a reopened chat reads in the order the turn was shown, and
                # the words after the step are never glued to these.
                self._flush()
                self._steps.append(text)
                self._save(
                    lambda: chats.append(
                        self.project, self.chat_id, {"type": "step", "text": text}
                    )
                )
        elif kind == "tool_activity" and not event.get("allowed", True):
            # A call the gate refused: a reopened chat says it, as the turn did.
            refusal = {"type": "refusal"} | {
                key: str(event.get(key, ""))
                for key in ("server", "tool", "reason", "call_id")
            }
            self._save(lambda: chats.append(self.project, self.chat_id, refusal))
        elif kind == "notice":
            # Joinery's own line ("didn't pass its checks", "fresh session").
            self._flush()
            notice = {
                "type": "notice",
                "text": str(event.get("text", "")),
                "level": str(event.get("level", "info")),
            }
            self._save(lambda: chats.append(self.project, self.chat_id, notice))
        elif kind == "execution":
            self._model = str(event.get("name") or event.get("model") or "")
        elif kind in {"file_preview", "file_decision"}:
            change: dict[str, Any] = {
                "type": "change",
                "transaction_id": str(event.get("transaction_id", "")),
                "summary": str(event.get("summary", "")),
                "state": "review"
                if kind == "file_preview"
                else "accepted"
                if event.get("accepted")
                else "rejected",
            }
            for key in ("guessed", "not_as_asked"):
                # What the agent guessed and where it departed, shown again on reopen.
                lines = [str(n) for n in event.get(key) or [] if str(n).strip()]
                if lines:
                    change[key] = lines
            if event.get("auto_accepted"):
                change["auto"] = True
                # Shown under "Accepted automatically" when the chat is reopened.
                notes = [str(n) for n in event.get("notes") or [] if str(n).strip()]
                if notes:
                    change["notes"] = notes
            self._flush()
            self._save(lambda: chats.append(self.project, self.chat_id, change))
        elif kind == "done":
            self._flush()
            # The agent has the summary now; later prompts go without it.
            self._prime = ""
        elif kind == "timing":
            self._flush()
            self._outcome = str(event.get("outcome", ""))
            turn: dict[str, Any] = {
                "type": "turn",
                "outcome": str(event.get("outcome", "")),
                "total_ms": int(event.get("total_ms", 0) or 0),
                "model": self._model,
            }
            self._save(lambda: chats.append(self.project, self.chat_id, turn))

    def _observe_task(self, event: dict[str, Any]) -> None:
        """A parallel task's events: only its start, its change and its outcome are kept;
        its own words stay on its card."""
        if event.get("kind") != "task":
            return
        state = str(event.get("state", ""))
        task_id = str(event.get("task_id", ""))
        started = state == "working" and task_id not in self._tasks
        if not started and state not in TASK_OUTCOMES:
            return
        if state == "in_review" and self._tasks.get(task_id) == "in_review":
            return
        self._tasks[task_id] = state
        entry: dict[str, Any] = {
            "type": "task",
            "task_id": task_id,
            "title": str(event.get("title", "")),
            "state": "started" if started else state,
            "origin": str(event.get("origin", "")),
        }
        if started:
            entry["request"] = str(event.get("request", ""))
        for key in (
            "transaction_id",
            "summary",
            "message",
            "variant_group",
            "direction",
        ):
            if event.get(key):
                entry[key] = str(event[key])
        # Not flushed: the chat's own reply may still be streaming beside it.
        self._save(lambda: chats.append(self.project, self.chat_id, entry))

    def _observe_variants(self, event: dict[str, Any]) -> None:
        """A variant group (ADR 0042): its ways when it starts, and the pick."""
        group = str(event.get("group_id", ""))
        state = str(event.get("state", ""))
        if not group or self._groups.get(group) == state:
            return
        started = group not in self._groups
        self._groups[group] = state
        ways = [w for w in event.get("ways", []) if isinstance(w, dict)]
        entry: dict[str, Any] = {
            "type": "variants",
            "group_id": group,
            "title": str(event.get("title", "")),
            "state": "started" if started and state == "working" else state,
            "ways": [str(w.get("direction", "")) for w in ways],
        }
        if started:
            entry["request"] = str(event.get("request", ""))
        picked = next(
            (w for w in ways if w.get("task_id") == event.get("picked")), None
        )
        if picked is not None:
            entry["picked"] = {
                "task_id": str(picked.get("task_id", "")),
                "variant": int(picked.get("variant", 0) or 0),
                "direction": str(picked.get("direction", "")),
                "transaction_id": str(picked.get("transaction_id", "")),
            }
        self._save(lambda: chats.append(self.project, self.chat_id, entry))

    def finish(self, sessions: Sessions, context: int = 0) -> None:
        """After a turn: remember the provider's handle so the chat can be resumed,
        and how big its session is (``context`` tokens) to judge whether to."""
        self._flush()
        if not self.chat_id or self._broken:
            return
        self._used = True
        fields = {
            "handle": sessions.handle,
            "updated": chats.now(),
            "turn_end": f"{time.time():.3f}",
        }
        if context > 0:
            fields["context"] = str(context)
        if self._model:
            fields["model"] = self._model
        self._save(lambda: chats.update(self.project, self.chat_id, **fields))

    def save(self, summary: SessionSummary) -> None:
        """Keep a session summary in the open chat (a session_summary.SummaryStore);
        without a saved chat it goes to .joinery/summaries.

        The provider session it summarises is about to be replaced, so the chat
        forgets its handle: reopened later, it continues from the summary rather
        than resuming the nearly full session."""
        if not self.chat_id or self._broken:
            self._summaries.save(summary)
            return
        entry = {
            "type": "summary",
            "id": summary.id,
            "agent": summary.agent,
            "text": summary.text,
            "facts": summary.facts,
            "pinned": summary.pinned,
        }
        self._save(lambda: chats.append(self.project, self.chat_id, entry))
        self._save(lambda: chats.update(self.project, self.chat_id, handle=""))

    def latest(self) -> SessionSummary | None:
        """The open chat's newest session summary."""
        if not self.chat_id or self._broken:
            return self._summaries.latest()
        try:
            _, entries = chats.read(self.project, self.chat_id)
        except (OSError, ValueError):
            return None
        for entry in reversed(entries):
            if entry.get("type") == "summary":
                return SessionSummary(
                    id=str(entry.get("id", "")) or SessionSummary(text="").id,
                    agent=str(entry.get("agent", "")),
                    text=str(entry.get("text", "")),
                    facts=[str(f) for f in entry.get("facts", [])],
                    pinned=[str(f) for f in entry.get("pinned", [])],
                )
        return None

    def _flush(self) -> None:
        text = "".join(self._reply)
        self._reply = []
        if text.strip() and self.chat_id and not self._broken:
            self._save(
                lambda: chats.append(
                    self.project, self.chat_id, {"type": "agent", "text": text}
                )
            )

    def _save(self, write: Callable[[], object]) -> None:
        if not self.chat_id or self._broken:
            return
        with contextlib.suppress(OSError, ValueError):
            write()
