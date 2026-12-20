# Joinery Remote audit — 2026-12-04

Audited commit `9c73fb26b3279e45e0b54979dc5b0ee60b0657ad`, macOS 27.0.1 arm64, Python 3.12.11, Node 24.7.0. Audit only: no production changes. Reproduction code: [`tests/remote_page/audit_probe.py`](../tests/remote_page/audit_probe.py).

## Findings

### R1 — High: pending reviews disappear after ring eviction; the open-first check fails open

**Trigger:** leave a review pending, emit another 2,000 events (normal streamed text counts), then restart the Remote server. The host retains only its newest 2,000 events (`bridge/remote_channel.py:46`, `:348`). Its subscription carries a gap marker but no snapshot of pending changes. `RemoteServer._watch` reconstructs previews solely from that event suffix (`joinery/remote/server.py:408`). A newly connected phone has the analogous missing-review-card problem even if the existing server still has its cache: the phone reloads saved transcript text on a gap (`static/js/app.js:462`), which does not restore actionable review cards (`static/js/state.js:304`).

**Reproduced:** a blocking `file_preview` followed by exactly `RING` message deltas leaves `oldest_seq=2`, `pending_previews=[]`; authenticated GET of the waiting review returns **404**. A second paired device that never opened it sends Accept: the server dispatches it and returns **200**. `server.py:933` checks notes only when a cached preview exists. This demonstration clears server caches and starts its real `_watch` subscription, exercising restart reconstruction without restarting a process. It uses a real Unix host channel with a scripted action consumer; it proves the Remote server dispatch, not acceptance by a real creative-tool transaction. The new-phone UI consequence is source-supported rather than an extra browser reproduction.

**Impact:** a new/reconnecting phone cannot review still-pending work, and a direct API client can bypass Remote's requirement to open warnings before accepting if the preview fell outside the ring. At 30 events/second, 2,000 events cover only about 67 seconds; actual event rates vary.

**Fix direction:** send a host snapshot containing all pending reviews/to-dos and current execution state before incremental catch-up. Refuse Accept until the current pending preview is available and the device opened its current revision. Do not rely on making the ring larger.

### R2 — Medium: opening a change before late notes permanently satisfies open-first

**Trigger:** POST a change's `/open`, receive a subsequent `review_notes` with a warning/block, then Accept without opening again. Tracking updates the preview (`server.py:448`) but never invalidates `opened[device]`, which stores only transaction IDs (`:732`, `:932`).

**Reproduced:** opening returned **200**; a later blocking review note was tracked; Accept returned **200** and reached the fixture host. The server tracking function and HTTP ASGI action route were exercised; timing was controlled rather than relying on a race. Existing test `test_accept_needs_the_change_opened` covers notes present before opening, not this ordering.

**Impact:** a reviewer/check finishing after the phone first opened a preview can add information the user never reads, while Accept remains enabled by the old open marker.

**Fix direction:** version review content and bind the open acknowledgement to project, host instance, transaction, and revision; invalidate when new required notes/check failures arrive.

### R3 — Low: malformed notification preferences produce HTTP 500

**Trigger:** authenticated POST `/api/push/subscribe` with a valid subscription and `"kinds": null` (or a number). `server.py:680` assumes an iterable outside its validation exception handler.

**Reproduced:** the ASGI probe raises `TypeError: 'NoneType' object is not iterable`. A second probe through a real uvicorn loopback HTTP listener confirms **HTTP 500 Internal Server Error**. The server process continues running; no push is sent. Evidence: [HTTP log](audit-2026-12-04/remote/http-probe.log).

**Fix direction:** validate that kinds is a list of supported strings, returning structured 400 for malformed preferences; add malformed-type API tests.

## Test evidence and speed

| Check | Result | Scope |
|---|---|---|
| `.venv/bin/python -m pytest tests/test_remote*.py --durations=20 -q` | **173 passed, 1 skipped, 75.53 s** | Pairing, scopes, Host/Origin/Funnel boundaries, helper lifecycle, host handover, reconnect/revocation, asset/media confinement, push safety/encryption, service integration; includes existing real Chrome page test. Opt-in phone UI test initially skipped. |
| `.venv/bin/python tests/remote_page/audit_probe.py` | Three bugs reproduced; 100 successful actions | Real Unix channel; ASGI HTTP boundary; temporary project/home. |
| `.venv/bin/python tests/remote_page/audit_probe.py --http` | **HTTP 500**, reproduced | Real uvicorn HTTP listener; authenticated malformed notification preferences. |
| `JOINERY_REMOTE_UI=1 .venv/bin/python -m pytest tests/test_remote_ui.py -q --basetemp=/tmp/joinery-remote-audit-ui` | **1 pytest test failed; 113/114 browser cases passed; 466.40 s** | iPhone 15/light/motion: 56/57; Pixel 7/dark/reduced-motion: 57/57. See UI observation below. |
| `.venv/bin/python tests/remote_ui/run.py --only iphone-15:light:no-preference --out /tmp/joinery-remote-iphone-repeat` | **57/57 browser cases passed**, process exit 0 | Bounded repeat of the failing device/theme/motion configuration. 154.514 s summed case time; teardown warnings below. |
| `.venv/bin/ruff check tests/remote_page/audit_probe.py` | Passed | Audit reproduction script. |

[Full Python test log](audit-2026-12-04/remote/python-tests.log), [probe observations](audit-2026-12-04/remote/probe.json).

The 100 sequential prompt actions measured **4.256 ms median, 18.336 ms p95, 140.402 ms max** across ASGI validation, a real Unix socket, scripted host acknowledgement, audit recording and store touch. Other agents were running tests concurrently. This is diagnostic local overhead, **not** phone/network/LLM latency or a stable isolated performance baseline. No per-request correctness failures occurred. These measurements do not explain desktop rendering stutter.

## Phone UI observation and stress coverage

One iPhone/light/motion case failed at `tests/remote_ui/suite.mjs:700`: **"the drawer didn't open"** when trying to open Chats. This follows the motion-settle case. The screenshot confirms the app remained on the chat screen; it does not establish a root cause. The equivalent Pixel/dark/reduced-motion case passed. A bounded repeat of all 57 iPhone/light/motion cases passed, including this drawer case (3.216 s). Treat the original as an **intermittent unresolved interaction failure under concurrent test load**, not a proven unread-dot logic bug or a clean overall pass.

Evidence: [case results including timings](audit-2026-12-04/remote/phone-ui-results.json), [pytest failure log](audit-2026-12-04/remote/phone-ui-tests.log), [failure screenshot](audit-2026-12-04/remote/iphone-15-light-unread-failure.png), [representative review screen](audit-2026-12-04/remote/iphone-15-light-chat.png), [600-message phone chat](audit-2026-12-04/remote/pixel-7-dark-long-chat.png).

Repeat evidence: [all 57 case results](audit-2026-12-04/remote/phone-ui-iphone-repeat.json), [full repeat log](audit-2026-12-04/remote/phone-ui-iphone-repeat.log). The repeat exits successfully but logs a **test-harness cleanup bug**: `Task was destroyed but it is pending!` for `Harness._host`, followed by `RuntimeError: Event loop is closed` at `tests/remote_ui/harness.py:611`. `Harness.close()` stops its loop without settling that waiting host task. Cancel/await all harness tasks before stopping the loop; this is a low-severity test-infrastructure issue, separate from the product drawer failure.

Both phones passed the 600-message stress case: at most 70 list nodes initially rendered, lazy loading earlier messages, reading-position preservation within 3 px during prepends and 2 px on an incoming message, and Jump to Latest without later drift. Case durations were 7.331 s (iPhone) and 5.737 s (Pixel); these include deliberate waits and gesture checks and are **not render-duration benchmarks**. Both also passed pairing, accept/discard confirmations, send/stop, media/3D/sound preview, touch/pinch/drag interactions, scope restrictions, keyboard/safe-area checks, offline recovery, control naming/contrast/touch-target checks and the no-script/CSP-error case. The loopback server logged twelve "ASGI callable returned without completing response" messages while the suite deliberately stopped/restarted it; this remains a shutdown/logging observation, not proof of normal-operation transport failure.

## Coverage limits

- Host integration tests use real local transports and exercise Claude/Codex/Gemini/opencode host paths with scripted provider processes. No paid provider turn or creative-tool mutation was performed.
- Tailnet tests exercise mocked Tailscale status/serve responses and request headers. No real phone, tailnet link, sleep/wake hardware cycle, public Funnel or login-item installation was used.
- Push validation/encryption and network restrictions run locally with controlled endpoints/transports. No actual Apple/Google/Mozilla notification delivery was requested.
- The existing browser test launches headless Chrome against a real loopback Remote server and a scripted host. Chromium phone emulation does not prove Safari/WebKit rendering or iOS installed-PWA behavior.
- Source review included desktop `app/src/lib/remote.svelte.ts`, Remote settings, Rust CLI routing, `bridge/remote_channel.py`, server/store/actions/hosts and the phone client reconnect/state paths. Desktop full E2E and Rust workspace runs are recorded in the main audit.

