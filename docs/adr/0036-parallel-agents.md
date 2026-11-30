# 0036. Parallel agents

Status: accepted (2026-11-11)

## Context

One chat ran one agent turn at a time (ADR 0035). A request with independent parts, such as
"a chair, a lamp and a rug", was made one part after another, and while Journeyman worked the
user could only queue the next message. The gateway held one `FileTransaction`, so two changes
could not be staged at once, and nothing said which agent was changing which file.

ADR 0035 already kept the turn controller free of globals so that a scheduler could run several.

## Decision

1. **Tasks.** Beside the chat's own request (the *lead*), Joinery runs parallel *tasks*. A task
   is one more turn run exactly like the lead's (`run_turn`): its own `TurnController`, its
   own provider session (the chat's provider, model and effort), its own staged change and its
   own review. `bridge/crew.py` schedules them. `[agents] parallel` in `joinery.toml` is the
   number of turns at once, the lead included; `1` turns tasks off. There is no limit by
   default (amended below).
2. **Two ways to start one.** The user presses *Run alongside* in the composer while Journeyman
   works (the host message `task_start`). The lead agent calls `start_task(title, request,
   targets?)`, one tool on the `joinery-registry` proxy backed by the gateway RPC method
   `start_task`, the same for Codex, Claude Code, Gemini CLI and opencode; `task_status(id)`
   reports on it. A task's endpoint refuses `start_task`: tasks are one level deep. The agent
   instructions (`TASK_GUIDE`) say when to split (independent assets or scenes) and when not
   (dependent steps, the same files, small requests).
3. **Gateway lanes.** The chat's `ProjectGateway` owns the project: the lease, recovery and the
   app connections. Each task works through a *lane* (`ProjectGateway.lane`): the same project
   and connections, its own transaction, staged apps, turn and call lock. A lane closes when its
   task ends or its change is decided. The lead's gateway is unchanged, so one agent alone
   behaves exactly as before.
4. **Claims, never silent merges.** While more than one turn works, each claims the files its
   stage changes (`joinery/claims.py`). A call whose arguments name a file another task holds
   is refused before it runs; a call that wrote one anyway has that file put back. Both read
   "`<path>` is being changed by another task: `<title>`. Work on something else or wait."
   Claims last until the change is decided or dropped. After each call the files it names
   and those in folders whose listing changed are hashed against a stat snapshot of the stage
   (`joinery/stage_watch.py`); the whole stage is hashed only when an agent joins and at
   submit, where a file rewritten in place behind every call is put back and reported as a
   fixable `conflict`. `joinery.lock` is never claimed: it is
   shared bookkeeping, merged entry by entry. Folders are never claimed. Game features are one
   claim for the whole project: a stage that rewrites `.joinery/game-manifest.json` holds it,
   and so does `joinery feature add|remove` (the sidebar's `/feature`) while it applies, through
   an OS lock other processes see. Anyone else touching game features meanwhile is refused with
   "Game features are being changed by another task: `<title>`. Wait until that change is
   decided, then try again." Accepting a change merges its manifest edits on top of the
   project's, feature by feature, like the lock.
5. **Following the project.** Accepting a change bumps a counter. A stage that is behind it
   follows the project before its next write and at submit (`joinery/rebase.py`): files it did
   not touch are brought in, the lock is merged, a folder both made is the same folder. A file
   changed on both sides is a fixable `conflict` problem at submit: the stage gets the accepted
   version and the agent redoes its part on top. A change in review that is accepted after
   another one only has its lock and folders refreshed, so the files the user saw are exactly
   what is applied. Each accepted change is still one timeline commit.
6. **One live scene owner.** One agent at a time changes the scene on screen live
   (`scene_route`): the first live edit makes it the owner (`PathClaims.live`) until the user
   decides the preview (`live_decision`, which says whether it was accepted). The lead may
   while it works; a task may only while the lead is idle (nothing running, nothing in
   review). Anyone else's live edit, or staged write to a scene that routes live, is refused
   and names the owner. A task's live preview is reviewed when its turn reaches review,
   never over the lead's file review, and decided on its own.
7. **Shared workers.** Blender, Krita and Material Maker document operators take turns per
   worker image (`WorkerSlots`). Each native operation declares every app it runs
   (`OP_APPS` in the gateway: `paint_map` is Blender and Krita, `make_map_editable` Blender
   and its editor) and holds all their slots for the whole call, taken in one global order
   so no two operations wait on each other, and given back on any exit (error or Stop).
   The waiting task's step names the app it waits for. Other apps run side by side, each
   task in its own staged worker.
8. **Policy.** A task's provider is launched the same way as the lead's, so the same policy
   hook judges every call and reports a Rule Zero stop to the task's own endpoint. Any Rule
   Zero stop stops every agent of the chat, so no task routes around it.
9. **What the user sees.** Each task has a card above the footer: its title, the apps at
   work, its step ("Starting `<provider>`…" first, then its own steps, including its own
   "Connecting project tools…"), a timer and its own Stop. The header says "3 agents working" while two or
   more work. Each task's change is its own row in the Review tab with the same full
   before/after review as the lead's (`review_tasks.gd`), decided through the chat (the host
   runs the task, so the CLI never decides it behind its back). One review panel shows at a
   time; a task's never opens by itself, so the lead's review keeps priority. Stop on the lead's request
   offers, in one line, to stop the tasks too. A finished task leaves one line in the
   transcript, and saved chats record each task's start and outcome (`type: task`).
10. **A message from another chat.** While a turn works in one chat, a message sent from another
    chat (host message `chat_task`, with that chat's id, "" for a new one) starts at once as a
    *chat task* (`Crew.start_chat`) when a turn is free: the same lane, claims, live-scene rule,
    worker slots and policy as any task, and the same Rule Zero stop. It is that chat's own
    turn, not a side task: a `ChatRecorder` of its own resumes the chat's provider session (or
    primes a fresh one with the chat's summary, as switching chats does), records the request,
    replies, steps, change and timing in that chat's saved file, never the open chat's, and
    keeps the session's handle there, so the chat goes on from it whichever way it continues
    next. Its agent hears `CHAT_TASK_RULES` instead of a task brief and can't start tasks. Its
    events carry `task_id`, `chat_id` and the sidebar's `ref`; the sidebar (`chat_turns.gd`)
    shows them in that chat's own view, with its own Stop, kept out of sight like a working
    chat with its own dot on the Chats page, and no task card. Its change is its own row in the
    Review tab, decided like any task's. With every turn taken (or `parallel = 1`) the host
    answers `chat_wait` and the message waits in its chat's queue ("Sends when the other chat
    finishes") until one is free; a message in a chat whose own turn still works waits in that
    chat's queue as before. Stop all on one chat's request stops that chat's tasks, never
    another chat's turn.

## Consequences

- Independent parts of a request are made at the same time and reviewed one by one; accepting
  one never touches another's stage.
- Every task costs a provider session and its own context; a task's context use is in its
  status. Tasks are single turns, so they never need a session summary.
- Two chats can work at once without waiting for each other, and each keeps its own history.
  A chat task's session is resumed by the chat's next turn as the lead's would be, so the two
  roles share one provider conversation per chat.
- Claims are checked by path. A tool that writes a file its arguments don't name is caught
  after the call, so it may have done other work first; one rewritten in place in a folder
  whose listing didn't change is caught at submit.

## Amendment (2026-12-01): no limit on chats at once

The user decided there is no cap: if the agent itself has no limit on parallel agents,
Joinery doesn't add one.

- `[agents] parallel` is absent or `0` by default, which is **no limit** (`NO_LIMIT` in
  `joinery/claims.py`); the old default (3) and ceiling (6) are gone. Every chat the user
  starts works at once and none waits; the lead may start as many tasks as it needs.
- A limit is optional: any whole number the user sets (Settings → Agent → *Limit chats at
  once*, off by default, then *Chats at once*). Only then does `Crew.capacity` run out and
  the host answer `chat_wait` with `full: true`, queueing the message as in decision 10.
  `1` still turns tasks off.
- Batch passes that queue their own tasks (sounds, checks, match fixes) keep their pace
  without a limit (`BATCH_AT_ONCE`, 2 at a time, `bridge/crew.py` `batch_room`); under a set
  limit they use it, the lead's turn kept, as before.
- Tool workers are not limited by this: the Docker worker pool and the per-image turns of
  Blender, Krita and Material Maker (decision 7) are unchanged.
