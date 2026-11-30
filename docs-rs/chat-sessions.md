# Chats at work: several at once, their statuses, to-dos and helpers

## One host, several chats

A project has one chat host (`joinery chat`): it holds the project's lease
(`joinery/transactions.py` `ProjectLease`), so a second host on the same project waits
ten seconds and gives up. Chats run at once *inside* that host instead (ADR 0036):

- The chat a request is sent from runs it as the host's **main turn** (`prompt`) when
  no other chat's main turn is working.
- Otherwise it runs **beside it as a chat task** (`chat_task`, `bridge/crew.py`
  `start_chat`), its own lane and staged change, its events tagged `task_id` and
  `chat_id`. A new chat's task carries `ref` (the app's key for it) until the host
  names the chat.
- There is no limit on chats at once: every chat the user starts works at once, and
  none waits for another. A project may set one (`[agents] parallel = n` in
  joinery.toml; Settings → Agent → Limit chats at once, off by default; 0 or absent
  is no limit, 1 is one chat at a time). Only then, over it, the host answers
  `chat_wait` with `full: true`: the request waits in the app (the chat shows
  "Waiting for a free turn") and is sent again when a turn ends.
- Tool workers are not limited by this: the Docker worker pool and the apps that take
  turns in one worker image (`SERIAL_TOOLS`) behave as they always have.
- Stop is per chat: a chat task's `cancel {task_id}`, else the main turn's `cancel`.

`app/src/lib/sessions.svelte.ts` keeps one session per chat at work: its live items,
working / queued, and what it needs from the user when it ends (`attention`: a change
to review, an answer, a Go, a policy stop, an error). The store
(`app/src/lib/store.svelte.ts` `send`, `listen`) routes every host event to its
session; the open chat's session is `app.live` / `app.busy`.

## For other views

- `chatState(chatId)`: `{working, queued, attention, line}` (the sidebar's row).
- `chatActivity(chatId)`: `{working, queued, startedAt, todo, helpers}`: the newest
  to-do's items (`text`, `state`: "" / "started" / "done" / "skipped") and the helpers
  (subagents) with their state and times. Read-only.
- The Whiteboard's own API is used the other way round: `chatHasLiveWork(chatId)`
  lights the "On the Whiteboard" badge (sidebar row, chat view), `focusChat(chatId)`
  opens the board on that chat's tiles.

## A turn's to-do and helpers

- Joinery's to-do (`todo` events: the whole list, a step's state, the to-do's state)
  shows as a checklist in the turn; one waiting for Go has Go and Cancel
  (`todo_decide` → `todo_go` / `todo_cancel`).
- The agent's own plan comes on its plan call's trail line (`Trail.todos`: Claude's
  TodoWrite, Codex's update_plan, Gemini's write_todos) and shows the same way, the
  step at work highlighted.
- A helper (subagent) call (`Trail.work == "helper"`, "Asking a helper: …") is a group
  with its status and time; lines the helper made carry `Trail.parent` (its call's id;
  Claude Code's `parent_tool_use_id`) and go inside it. A helper's own words never
  reach the reply.

## Names

A chat is named after its first request by the host (`title_from`, up to 80
characters). The app shows a few words instead (`app/src/lib/chatTitle.ts`:
"Enemy ideas", "Raccoon remake"), and renames a new chat to them once the host names
it (`joinery chats rename`). Double-click a chat in the sidebar to rename it.

## Models and a custom endpoint

The picker lists what the agent reports, with friendly names and a hint; Claude's
current models come from a maintained table (`app/src/lib/models.ts`, and the host's
`bridge/claude_session.py` `CLAUDE_MODELS`). A custom endpoint (ADR 0101) replaces the
list with its one model.
