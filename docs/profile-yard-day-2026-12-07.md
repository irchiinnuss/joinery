# Profile: the last Yard Day session in the desktop app — 2026-12-07

The session: chat `20261206-145044-615964` in the Joinery 1.0.1 desktop app
(Tauri app → chat host → Claude Code), Dec 6 14:50 to Dec 7 00:31 UTC. The user
asked to rebuild the props from 18 reference sheets in `art/newart/`. Nothing was
built.

Sources, all read-only: the chat record (`.joinery/chats`), the app's span files
(`.joinery/metrics/*.jsonl`, one per change), and the agent's own session logs
(Claude Code transcripts: tool calls, hook runs with their durations, and each
session's API and tool time). Measurements outside the session ran on a
copy-on-write clone of the project, never the project itself. No app log files
exist for this app on the machine, so app start-up, project open and history
loading are not covered here.

## Timeline (UTC)

| Time | User | What happened | Wall time |
|---|---|---|---:|
| 14:50:44 | "take … models … combine … reduce polycount" | Answer: AI-made sources can't be brought in; offers a Blender rebuild | 34 s |
| 14:51:52 | "all of them, yes gemini can guide the look" | 8-step plan (78 s), tools connected (12 s), step 1: art gate refuses Blender (238 s); steps 2–5 each say the same (48 s); step 1 shown **done** | 377 s |
| 15:01:38 | "do it" | Explains the look is not approved | 38 s |
| 15:36:25 | "approved" | Plan (33 s), tools connected (16 s); step 1 builds the rifle, export refused for images with no origin (37 s Blender); **steps 2–7 rediscover the same refusal, 5–10 min each**; reviewer reads the leftovers and sends them back (88 s); a change of leftovers goes up for review | 2,880 s |
| 23:03:47 | accepts it: "is it done?" | "No, nothing was rebuilt" | 11 s |
| 23:04:45 | "can you do it" | Retries one Blender export (31 s), refused again | 58 s |
| 23:32:20 | "I added newart" | Plan (131 s to first reply), tools connected (16 s); step 1 refused by the art gate; steps 2–8 say the same (77 s) | 505 s |
| 23:53:07 | "I added newart" | Fills the bible's reference rows; that edit un-approves the look; Blender refused twice (29 s); steps 3–8 say the same (44 s); turn fails | 668 s |
| 00:31:06 | "it is already approved" | Explains the approval covers only the saved bible | 39 s |

Message to first agent output stayed under 2 s every time (the chat host and the
gateway answered at once). The user waited on the agent for 76 minutes in all,
paid about $20 of model use (333k output tokens, 15.1M cached input tokens), and
got no model.

## Where the agent's time went

Across the 16 agent sessions: 4,457 s in all, **3,279 s (74%) on the model**,
938 s in tools, 240 s elsewhere.

| Rank | Time sink | Measured | User-visible time lost |
|---:|---|---|---:|
| 1 | A to-do kept sending steps after one met a refusal only the user could clear (the art gate; images under `art/` with no recorded origin). Each later step re-read the project and rediscovered it; three steps were marked done that built nothing; the reviewer read the leftovers | steps after the first refusal: 2,256 s + 88 s review, 48 s, 77 s, 44 s | **≈ 2,500 s (42 min)** |
| 2 | The per-call gate (`uv run … joinery hook`) on every tool call, Read/Grep/Glob included: ≈ 460 calls. Importing the whole CLI was 0.55 s of each 0.65 s run | hook median 1,061 ms in the session (busy machine), 0.59–0.88 s idle | **≈ 7 min** |
| 3 | Blender ran each export in full, then the lock refused it for files the export never touched | 10 exports, 17–80 s each | **≈ 330 s** |
| 4 | Writing `joinery.lock` decompressed every texture of all 122 models on every operation, precheck and submit | 6.6 s each time | ≈ 6.6 s per Blender call, precheck and submit |
| 5 | `art_direction` sent eight 2048 px reference sheets in full on each of ≈ 25 calls | 16.6 MB per call, 1.2–1.8 s in the gateway (1.5–9.5 s in the session), and the same bytes in every later model request | ≈ 100 s plus upload time |
| 6 | Connecting the ten tool servers at the start of each planned build | 12–16 s, three times | ≈ 44 s |

Not slow, checked: the project search (40–150 ms), recipe lookups (10–30 ms),
`find_recipe` by request (70–180 ms), game brief and setup (30 ms). Their long
durations in the transcripts are an artefact: a tool call's timestamp is taken
when the model starts writing it, so calls sent beside a long generated script
look as long as the script took to write.

The annoyances, in the user's words from the chat: they said the look was
approved four times, added the images twice, accepted an empty change and had
to ask whether it was done, and read the same "skipped, same reason" message up
to seven times in a row.

## Fixes (before → after)

| Fix | Commit | Before | After |
|---|---|---:|---:|
| A to-do stops at the step that meets a refusal only the user can clear (the art gate, an origin refusal for files the call didn't name, a precheck that needs the user); that step is marked skipped, never done; the user hears once what to do; the reviewer doesn't read what such a turn leaves | `67542f98` | 6 more steps, 37.6 min, + 88 s review (worst to-do) | 0 more steps; 1 notice |
| `joinery hook` goes straight to the gate; every other command loads the full CLI. Same verdicts on 370 real calls from the session | `147a3f2c` | 0.59–0.88 s per call | 0.16–0.20 s per call |
| A Blender operation is refused before Blender starts when the lock would refuse it after (files no recipe makes, outside its outputs and its own texture folder) | `9ea06fcf` | 17–80 s, then refused | 0.47–1.05 s, the same words |
| Each model's signature is measured once per file content (cached in the owning project's `.joinery/cache`, shared with a change's working copy); the lock text is the same | `11e44c47` | 6,636 ms | 362–369 ms |
| Reference pictures go at the size the model sees (1092 px JPEG, made once per picture content with macOS `sips`, cached); `pictures=false` leaves them out | `e531e5a4` | 16.6 MB, 1.15–1.77 s per call | 0.88 MB, 69–70 ms (1.4 s once) |
| Proposing a plan connects the tools in the background, quietly | `db45231d` | 9.3–10.1 s at the build's start | 2.0–4.0 s (with a 7 s head start) |

Applied to this session, these remove about 42 minutes of steps, about 5 minutes
of gate start-up, about 5 minutes of refused Blender runs, and most of the
reference-picture traffic: roughly 55 of the 76 minutes the user waited.

## Not fixed, and why

- **The approval itself.** Editing `art/bible.md` (adding the reference rows)
  makes the saved approval stop covering it, by design: the user approves a
  version. The chat now says so once and stops, but the user still has to
  approve again. Whether Joinery should send the request again after approval is
  being changed separately.
- **Model time (74%).** Each step's session re-read the project (0.7–1.3M input
  tokens a step) and wrote long Blender scripts (30–56k characters). Stopping
  futile steps removes most of it here; the rest is the model's own work.
- **Images the user hasn't declared.** Joinery can't record where outside
  pictures came from; only the user can (/setup). The refusal now says which
  files, once, and points there.
- **App start-up, project open, history loading.** No logs from this session
  exist; the start-up marks are being fixed separately.
- **Reference pictures on Linux** still go at full size (no resizer without a
  new dependency).
