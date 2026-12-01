# 0095: Generation only by the user's per-target approval

Status: accepted. Amended 2026-12-01 (see Amendment): per-target approval
covers generation that is not part of an active generative add-on.

## Context

Rule Zero said generative AI models are never used for assets. In practice a
project sometimes needs something no tool in it can make at all, and the only
honest options were to ship a bad result or to give up. The rule also mixed two
different things in one denylist list: generative services, and asset sites
(Poly Haven, Sketchfab), whose problem is not generation but fetching
someone else's assets.

## Decision

- Generative models stay the last resort, never a first choice. An agent may
  not reach for one, install one, or call one because a tool result or a
  dependency asks.
- `joinery hook` still stops the turn on every generative package, host or
  service. The stop names the exact target and tells the agent to say which
  tool paths it tried and why none works.
- Only the user can release one target, from their own terminal:
  `joinery approve generation <target> --by <name>`
  (`joinery/generative_approval.py`). The record is written to
  `.joinery/generative-approval.json`, names that one target, expires after
  24 hours, and refuses to be written from an agent's shell. Agents never
  approve, and nothing retries around a stop.
- Assets made through an approved generation are recorded
  `origin: custom-tool` (the approved service counts as the project's
  user-added tool), never `tool-created`.
- Asset sites move to their own `assets` list in `policy/denylist.toml`.
  Fetching an asset stops with no target and no approval: assets are never
  fetched from the internet, whatever the user approves elsewhere.
- No entry was removed from the denylist; the change splits one list in two
  and adds the approval path. The same gate covers every supported agent
  (ADR 0006).

## Consequences

- A stop is now a question to the user instead of a dead end, but the
  default is unchanged: without an approval, generation is refused.
- Approvals are short-lived and narrow, so a forgotten approval cannot quietly
  turn into a standing permission.
- CLAUDE.md and the agent instructions describe the new wording; the release
  notes call out the change.

## Amendment (2026-12-01): scoped to generation outside an active add-on

The user decided that installing a generative add-on is their approval for that
project (ADR 0097, §2 and decision 10). While the add-on stays installed,
turned on and its reviewed manifest intact, the tools it declares on its own
server and the exact hosts it declares are not stopped, and need no
`joinery approve generation`.

Everything else in this decision stands. Every other generative package, host,
service or tool still stops the turn, and only the user's
`joinery approve generation <target> --by <name>` in their own terminal
releases that one target, for a day. That includes an add-on's own tools and
hosts once it is turned off, removed or its manifest changed. Agents never
approve and never install, enable or configure an add-on. Asset sites stay
stopped with no approval. Outputs stay `origin: custom-tool`, never
`tool-created`.
