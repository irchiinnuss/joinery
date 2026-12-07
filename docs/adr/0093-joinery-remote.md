# 0093. Remote: follow and direct Journeyman from a phone

Status: accepted (2026-11-21)

## Context

Users want to keep a session going away from the desk: watch the steps, send the next
request, press Go, look at the before and after, then Accept or Discard. Claude Code Remote
Control and Codex's remote do this too. Both keep the session on the user's machine and make
the phone a window onto it. Both pair by QR code, use per-device credentials that can be
revoked, and go through the vendor's relay.

Joinery has no vendor and no service. Collaboration is git only (ADR 0071) and Joinery holds
no accounts (ADR 0006). One chat host owns a project (`ProjectLease`). Where the vendor
remotes apply at all, they show the agent's session rather than Joinery's review, and they
cover two of the four agents.

## Decision

1. **The user's machine serves it.** `joinery remote serve` is a per-user server and the only
   piece facing the network. It binds to 127.0.0.1 only. `tailscale serve --bg --https=443
   http://127.0.0.1:<port>` carries it to the phone with a real certificate, over WireGuard,
   with no internet port opened (`joinery remote tailscale` prints that command, or runs it
   when asked). There is no relay, no Joinery account and no LAN mode.
2. **Attach, never duplicate.** While Remote is on (`devices.json` `config.enabled`, checked
   every 3 s), each chat host opens a local channel (`bridge/remote_channel.py`). The channel
   uses the `gateway_rpc` pattern: a unix socket in a fresh 0700 directory, or on Windows a
   loopback port. Either way a 32-byte token is required. The host advertises the channel in
   `<remote home>/hosts/<project id>.json` (0600). The server only attaches to hosts that run.
3. **One input loop.** A device's action joins the host's own loop (`Inputs`: the editor's
   lines first, then the channel's). The loop is `bridge/stdio.py`'s `while` loop, so the
   dispatch code is the editor's.
   - With an editor attached, the actions the sidebar owns go to the sidebar as
     `remote_action`: send, Stop, Go and Cancel on a to-do, and Accept and Discard on the
     change in its own review. `remote_relay.gd` does each one through the sidebar's own
     handlers and answers `remote_ack`.
   - Everything else is dispatched by the host, as is everything when no editor is attached.
   - The device's answer goes to the device. A refusal is not a warning in the sidebar.
4. **Closed action set** (`joinery/remote/actions.py`), checked by the server and again by
   the host before dispatch. Only the listed fields pass, with their types and sizes checked.

   | Action | Host kind | Scope | Route |
   |---|---|---|---|
   | send in the open chat | `prompt` {text, chat_id?} | chat | relay |
   | send to another chat | `chat_task` {text, chat_id?, ref?} | chat | direct |
   | Stop, Stop all, Stop a task | `cancel` {all?, task_id?} | chat | relay (task: direct) |
   | Stop this chat's tasks | `cancel_tasks` | chat | direct |
   | Go / Cancel on a to-do | `todo_go` / `todo_cancel` {todo_id} | chat | relay |
   | Accept / Discard | `decision` {transaction_id, accept} | decide | relay for the sidebar's review, else direct |
   | continue with another agent after a limit | `provider_switch` {agent?} | chat | direct |
   | read the art direction | `art_review` | watch | reply to the device only |
   | approve the look | `art_approval` {sha256, allow_open?} | decide | direct |
   | list files with no recorded origin | `origin_review` | watch | reply to the device only |
   | record where files came from | `origin_record` {paths, sha256, note?, reference?} | decide | direct |

   Everything else is refused with "Not available remotely. Use the editor." and audited.
   Editor-only kinds say where to do them.
5. **Pairing.** The machine makes a 10-character code (no I, L, O, U, 0 or 1; about 49
   bits). It is single use, lasts 5 minutes, and is shown as a QR code of
   `<origin>/#pair=<code>`. The code sits in the URL fragment, so it never reaches a log.
   - The phone posts the code with its name. The device exists only after the machine
     answers: Settings → Remote asks "Pair “Ana's iPhone” (iOS)? It can …" in place with
     Cancel focused, or `joinery remote pair` asks in the terminal. The question also says
     the tailnet login the request came with ("Signed in to Tailscale as …"), or that it
     had none, since anyone can type a phone's name.
   - Settings' QR picture is written in the per-user directory (`qr/`, 0700, the file
     0600, renamed into place) and deleted as soon as it is shown; never a shared temp
     folder.
   - Five wrong codes within 10 minutes stop every code still waiting, and Settings (or
     the terminal) says so; a new code works at once. No one is locked out, so wrong
     guesses can't keep the owner from pairing. Pairing posts are also limited per
     peer.
   - The device token is 256 random bits, delivered once and set as an `HttpOnly; Secure;
     SameSite=Strict` cookie. Only its SHA-256 is stored, in the per-user directory and never
     in a project.
   - `joinery remote projects <device> --allow <project>…` limits a device to some
     projects (`--all` lifts it; `joinery remote projects` lists them), and `joinery
     remote expiry --unused-days N --absolute-days N` sets how long devices last, paired
     ones included (at most 365 days). Both stay at the machine: Settings → Remote has a
     projects menu under each device and "Unpair a device after" (7, 30 or 90 days
     unused, with 30, 90 or 365 in all).
   - Scopes are watch, chat and decide. A device expires after 30 days unused and 90 in all,
     and revoking takes effect on its next request. An open stream looks at the device
     file every half second and asks again as soon as it changed: a revoke, losing
     watch, or a project restriction that leaves this project out ends it at once
     (`gone` with the reason).
6. **Requests.** The server checks the `Host` header against loopback and the tailnet
   origin, which stops DNS rebinding. Changing requests need a matching `Origin` and an
   `X-Joinery-Remote: 1` header (CSRF).
   - The tailnet origin is what `tailscale serve status --json` says serves
     `127.0.0.1:<port>` at `/`: a `Web` key `"<name>:<https port>"` whose `/` handler proxies
     to the port, and not in `AllowFunnel`. It is read by `joinery remote status` (which
     Settings → Remote runs when shown), `pair`, `tailscale` and the server itself every
     30 s, stored in `devices.json`
     when seen and cleared when no longer served, however serve was set up.
   - Settings offers "Put it on my tailnet" until then, and "Copy address" after. Pairing
     waits for it too: a QR code carries only a served address (`joinery remote pair
     --local` pairs a browser on the machine itself).
   - `tailscale serve` passes the browser's `Host` on unchanged and leaves `Origin` alone
     (see "How `tailscale serve` forwards a request" below), so the server accepts exactly
     `Host: <name>` (or `<name>:<port>` off 443) and `Origin: https://<name>[:<port>]`.
   - A request carrying `Tailscale-Funnel-Request` (serve's mark on a public one) is
     refused, as is a serve config with Funnel on for Remote's address.
   - `joinery remote owner <login>` (optional) lets only devices signed in to Tailscale as
     that login through the tailnet name (serve's `Tailscale-User-Login`; tagged devices
     get none, so they're refused). Loopback on the machine itself isn't affected.
   - Cookies aren't kept apart by port: another site served under the same tailnet name
     (another `tailscale serve` port) or on 127.0.0.1 would receive the device cookie.
     Don't serve untrusted sites beside Remote on the same name. Moving the token out of a
     cookie would leave the event stream and pictures without credentials.
   - Every answer carries a CSP of `default-src 'self'`, `frame-ancestors 'none'`,
     `no-referrer`, `nosniff` and `no-store`.
   - Accept is refused (409) for a change with something to read until the device has opened
     it (`actions.needs_opening`): a reviewer's warn or block, a failed check, a crossed
     Keep/Avoid line, an unmet "done when", an art gate, or a departure from the request.
7. **No paths.** Events reach devices without the editor's bookkeeping (`editor_action`,
   `editor_view`, `remote_action`, `quiet`), and with every absolute path made
   project-relative or dropped.
   - Pictures and sounds are served only as `media/<transaction>/<index>/<before|after>`. The
     path is resolved from the host's own `file_preview` or `review_media` items, inside
     `.joinery/transactions/<transaction>/`, with no symlink anywhere along it, and only for
     images and audio. The host and the server both check it.
   - A project's assets are listed read-only (`watch` is enough) from the same workspace
     index the desktop shows, and each one's picture, sound or waveform is served only by an
     opaque key (`assets/<key>/<picture|sound|waveform>`), never by a path the device sends.
     The file is one the index names for that item (the file itself, its recipe's renders,
     its parts, or the copy a waiting change keeps), inside the project, with no symlink
     along it, and only an image or WAV/OGG (`joinery.remote.assets`).
   - There is no file browser, no shell and no settings endpoint.
8. **Editor-only.** Brief approval, auto-accept and every other setting,
   pairing, tool setup, and anything that answers the editor (`editor_result`, `mixer_save`,
   `cut_write`, `tidy_remove`, `shutdown`).
9. **Record.** Every action, refusal, pairing and revoke goes to `<remote home>/audit.jsonl`,
   and project actions also to `.joinery/remote/audit.jsonl`. Message bodies are not logged.
   - A decision made from a device carries the device name and id. The transaction's
     history keeps both (`from` for the name, `decided_via: remote:<device id>`, which a
     reused or changed name can't blur), and the Timeline entry gets a `Decided-From:`
     git trailer with the name. Both are set for that one decision only.
   - The sidebar's transcript says "Sent from …", "Accepted from …" or "Stopped from …".
10. **Vendor remotes stay off** for the sessions Joinery starts. Otherwise a phone on the
    vendor's app could steer the agent around the sidebar's review.
    - Claude Code: `disableRemoteControl: true` and `remoteControlAtStartup: false` in the
      session's `--settings` (Joinery already sets `DISABLE_TELEMETRY`, which also stops
      auto-connect).
    - Codex: `CODEX_INTERNAL_APP_SERVER_REMOTE_CONTROL_DISABLED=1` for the app-server, which
      the Codex daemon sets itself for a disabled one, and `-c features.remote_control=false`
      for older versions that had it as a feature. Codex 0.167 lists that feature as
      removed and ignores the flag.
    - Gemini CLI and opencode: no remote control of their own is known for the ACP sessions
      Joinery runs, so nothing is set.
11. **Kept out of git.** `joinery check remote` (part of `check all`) fails when a
    project's `.joinery/remote/` or a per-user Remote file is staged or committed, when a
    project with its own repository doesn't ignore `.joinery/*`, or when the per-user
    folder sits inside the project or the checkout. A test also holds that only
    `push.py` imports anything that reaches the network and every socket is loopback.
12. **Policy unchanged.** A device reaches no tool, every agent call still passes `joinery
    hook`, and a Rule Zero stop reaches every device as the sidebar shows it. Remote adds no
    MCP server, tool or provider flag.

## Spike findings

- A second input source can feed the host's loop without touching its dispatch. The editor's
  pipe and the channel are merged per line, so lines cannot interleave inside one another.
  Remote turning on while a read already waits is noticed (`Inputs.channel`); turning it off
  ends every stream.
- Most sidebar cards cope poorly with a turn or decision they did not start (`chat_bridge.gd`,
  `journeyman_dock.gd`, `plugin.gd`):
  - a turn the sidebar didn't send leaves it not busy: no Stop, steps and trail dropped, and a
    review opening on the previous card;
  - a Discard from elsewhere leaves the live scene preview on screen and never sends
    `live_decision`;
  - an Accept from elsewhere skips the unsaved-scene and stale-preview checks.

  A plain `file_decision` alone does settle the card correctly. That is why, with an editor
  attached, the sidebar carries out what it owns, as if clicked. A headless host
  (`joinery run`) has no sidebar state, so it dispatches everything itself.

## API for the phone page

All routes are on the server:

- `POST /api/pair` with `{code, name, platform?}` returns `{request_id, secret}`. Poll
  `POST /api/pair/status` with `{request_id, secret}`, which returns `waiting`, `denied`,
  `expired` or `allowed`. `allowed` sets the HttpOnly cookie once; the token is never
  in a body.
- `GET /api/me` returns the device (scopes, expiry, last seen).
- `GET /api/projects` returns `[{id, name, agent, editor, started, working, waiting, todo,
  last, open}]`. Projects a host served here before follow with `open: false` and
  `can_open`, which is true only under the always-on helper.
- `POST /api/projects/{id}/open` starts a closed project's headless host (chat scope). It
  returns 409 without the helper.
- `GET /api/projects/{id}/chats` returns the saved chats (id, title, provider, dates), and
  `GET /api/projects/{id}/chats/{chat}` returns a chat's last 100 turns.
- `GET /api/push` returns `{public_key, subscribed, kinds}`. `POST /api/push/subscribe`
  takes `{subscription, kinds?}` and `POST /api/push/unsubscribe` takes `{endpoint}`.
- `GET /api/projects/{id}/events?since=N&started=T` is a Server-Sent Events stream:
  - `hello` gives `{seq, oldest, gap, editor, started}`;
  - `event` has `id` = seq and data = one host event (`message_delta`, `message`,
    `progress`, `trail`, `todo`, `file_preview`, `review_media`, `file_decision`, `done`,
    `art_gate`, `provider_switch`, …);
  - `notice` carries a notification (below), and `gone` says the stream ended (revoked or
    host closed);
  - send `since` with the host's `started` to resume. A different `started` (a new host)
    replays from its start.
- `POST /api/projects/{id}/actions` takes `{kind, …}` and returns `{ok, text, event?}`.
  Refusals return 403, Accept before opening 409, and a host that can't be reached 502.
- `GET /api/projects/{id}/changes/{tx}` returns the review with `needs_opening`.
  `POST /api/projects/{id}/changes/{tx}/open` returns it too and marks it opened; only that
  POST (with the Origin and header checks) lets Accept through.
- `GET /api/projects/{id}/media/{tx}/{index}/{before|after}` returns the picture or sound.
- `GET /api/projects/{id}/assets` returns `{assets: [{key, path, name, folder, kind, tool,
  origin, recorded, pending, parts, changed, picture, sound}]}`, newest first (at most 300).
  `GET /api/projects/{id}/assets/{key}/picture|sound` returns the file and `…/waveform`
  returns `{peaks, seconds}` for a WAV.

## The phone page

`joinery/remote/static` is plain HTML, CSS and ES modules. It loads nothing from elsewhere,
and its CSP has no `unsafe-inline`.
- It installs as a web app: a manifest, icons, and a service worker that keeps only the
  page's own files and never `/api`.
- It uses the sidebar's palette and is laid out for phones (360–430 px), in dark and light.
- Screens: pairing, projects (open, and closed ones the helper can open), the live chat and
  saved chats, and settings (notifications).
- The chat is the main screen. A swipe from the left (or the Chats button) brings out the
  chats drawer: the project switcher, New chat, search, each chat's agent and an unread dot
  kept on the phone. A swipe the other way (or the Assets button) brings out the project's
  assets, newest first, with a full-screen preview and "Ask about this", which names the
  asset at the end of the next message (a device still sends text only).
- The chat shows:
  - the steps and replies;
  - the change card with facts, the checks line, reviewer notes worst first, a before and
    after compare (dragged, or with a slider), sounds A/B and the changed lines;
  - Accept only once a change with notes has been opened;
  - the to-do with Go and Cancel;
  - task Stops and the provider offer;
  - the Rule Zero banner, read and dismissed with no retry, and the art-gate notice.
- The message box is never redrawn, so an event arriving while the user types costs
  nothing.
- After a drop the page reconnects from its last event and says when the Mac was last seen.
  A message that couldn't go stays in the box.
- Events replayed on connect are shown but never announced.
- The page's state model is tested in node (`tests/remote_page/state.test.mjs`). The page is
  tested in headless Chrome over its DevTools protocol, with no extra package
  (`tests/remote_page/browse.py`, 30 checks in dark and light, with screenshots).

## The always-on helper

`joinery remote serve --helper` is the same server given a `HeadlessLauncher`
(`joinery/remote/helper.py`, implementing the `HostLauncher` seam). It is installed as a
login item by `joinery remote install-helper` and removed by `uninstall-helper`: a
LaunchAgent on macOS, a `systemd --user` unit on Linux, a logon task on Windows. Settings →
Remote offers it as "When Joinery is closed".

- While Remote is off nothing listens: `serve` exits at once (status 0, so the login item
  doesn't start it again), a running server answers 503 and ends itself on its next look.

- When a phone opens a closed project, the helper starts the host `joinery run` uses
  (`joinery chat --keep-reviews`) with the agent of the project's last chat. That host takes
  the project's lease like any other, answers editor-only calls with "No editor is open",
  and keeps changes for review.
- The helper stops that host after 15 minutes with nothing running, nothing waiting, no
  to-do and no phone watching. It holds no lease of itself.
- **Handover** (`joinery/remote/handoff.py`): an editor opening such a project first asks
  that host to let go (channel `op: release`, which only hosts with no editor accept). The
  host lets go at once when quiet, else when its request finishes.
  - The editor's host reads the editor's input from the start, so it is never deaf while
    it waits for the lease: lines that come meanwhile are kept for its loop in order, and
    the editor closing ends the wait.
  - The sidebar shows "A request from your phone is still running…" with "Stop it now" and
    "Wait" (`handover` event, `remote_relay.gd`). Stop sends `handover_stop`; the helper's
    host stops the request as the phone's Stop would (`op: release, stop: true`) and lets
    go. Wait waits as long as the request runs; there is no time limit that would end in a
    lease error.
  - Once asked to let go, the helper's host refuses new work from a phone (send, a chat
    task, Go, another agent), so a phone can't hold the project; Stop, Accept and Discard
    still work.
  - Changes waiting for review appear in the editor's Review tab.

## Web Push

`joinery/remote/push.py` implements the `NotificationSink` seam. It is the only thing Remote
sends off the machine, and only to phones that turned notifications on.

- The browser's subscription is accepted only for HTTPS endpoints on the known push
  services (Apple, Google, Mozilla, Microsoft), with a valid P-256 key and a 16-byte secret.
  A device can't make the machine post anywhere else. A push follows no redirect and
  uses no proxy from the environment (`HTTPS_PROXY` and the like).
- Each push is encrypted for that phone (RFC 8291 `aes128gcm`; the test checks the RFC's
  worked example byte for byte) and signed with this machine's VAPID key (RFC 8292, ES256,
  kept in the per-user directory at 0600).
- The payload is `{kind, project, project_id, text}` with no content, for example "A change
  waits in Harbour.".
- By default only `needs_you`, `change_ready` and `error` are sent. A push service that says
  a subscription is gone (404/410) drops it.
- Nothing is pushed while the user is at that project's editor: the sidebar reports focus,
  and the host passes it on as `presence`. Nothing is shown while the page itself is in
  front.

## Keep-awake

`joinery remote keep-awake on|off` (Settings → Remote → "Keep this Mac awake") is off by
default. While on, the server holds the machine awake:
- macOS: `caffeinate -s`, which holds only on AC power;
- Linux: `systemd-inhibit`, held only while on mains power (`/sys/class/power_supply`);
- Windows: `SetThreadExecutionState`.

## Consequences

- It works with Claude Code, Codex, Gemini CLI and opencode alike. The channel sits above
  `Bridge`, and the end-to-end test drives each agent id through it.
- Use away from home needs Tailscale. The machine must be awake. A phone shows the stream
  dropping and reconnects with `since`.
- A stolen device token is as strong as the sidebar within its scopes until it is revoked.
  Scopes, expiry, revocation, the audit log and the Accept-after-opening rule limit it.
  Step-up with Face ID or Touch ID (WebAuthn) for Accept is later work.
- New direct dependencies are starlette, uvicorn and sse-starlette (already resolved through
  mcp) and segno (pure-Python QR), all pinned in `uv.lock` with hashes. Web Push uses
  `cryptography`, already resolved through mcp and sigstore.
- On iOS, notifications need the page added to the Home Screen (Safari's rule).

## How `tailscale serve` forwards a request

Checked against Tailscale's source (`ipn/ipnlocal/serve.go`, the `reverseProxy` that
`tailscale serve` uses for a `Proxy` handler, and `ipn/serve.go` for the config) and the
Serve guide (https://tailscale.com/kb/1312/serve, "Identity headers"):

- `Host`: the proxy's `Rewrite` sets `r.Out.Host = r.In.Host` for a TCP backend, so the
  server sees the name the phone opened (`mac.tail1234.ts.net`, with `:<port>` only off
  443). Only a unix-socket backend gets the backend's own host.
- `Origin`: not read or changed; the browser's `https://<name>` arrives as sent.
- Added: `X-Forwarded-Host` (the incoming Host), `X-Forwarded-Proto: https`, and
  `X-Forwarded-For` (the peer's tailnet address). Remote doesn't rely on them; uvicorn runs
  with `proxy_headers=False`.
- Identity: `Tailscale-User-Login`, `-Name`, `-Profile-Pic`, `Tailscale-Headers-Info` and
  `Tailscale-Funnel-Request` are always deleted from the incoming request first, so a peer
  can't spoof them through serve. The identity ones are then set for a signed-in user's
  device, and not for a tagged device or a request from outside the tailnet.
- Funnel: a request that came through Funnel instead gets `Tailscale-Funnel-Request: ?1`
  and no identity headers.
- The connection to the server comes from loopback either way, so a local process can send
  any of these headers itself; they say who a tailnet request is from, never that it is
  allowed.

## Amendment: chats are chats, on every client

The first phone page showed "the chat open at the editor" plus saved chats beside it, and
the desktop app never answered the host's `remote_action`. A message sent from the phone
with the app open was therefore handed to an app that ignored it (the phone heard "The
editor hasn't answered yet"), and with no app open it landed in whatever chat the helper's
host happened to have, a new one after every restart. What changed:

- **One model for all clients.** A project has chats; each has its saved record and, while
  a host runs, what it has done since that host started. The phone builds that per chat
  from the events: the main turn's belong to the chat the host names (`chat`, `request`), a
  chat running beside it carries `task_id` and `chat_id` (`task` with `origin: "chat"`).
  The chat on screen is its record followed by its live turns, the turns both hold shown
  once. The phone always names the chat it sends to (`chat_id`, `""` for a new one).
- **The desktop app carries out what a phone asks**, as the Godot sidebar did: it answers
  `remote_action` through its own send, Stop, Go and decide paths and replies `remote_ack`
  (`app/src/lib/remote.svelte.ts`). The chat appears in its sidebar marked as from the
  phone, and the transcript says "Sent from …". It shows the `handover` offer ("Stop it
  now" sends `handover_stop`) and follows `.joinery/chats` for chats another host writes.
- **Who owns the host.** One host per project (the lease). With the app open on the
  project its host serves the phone through its channel. With no host, the helper starts
  one when a phone opens the project or sends. When the app opens, the helper's host lets
  go (as before); the helper then leaves that project alone for 20 s
  (`YIELD_SECONDS`), so a phone reconnecting can't start a second host that races the
  app's for the lease. The phone, told `gone`, asks the server what is there and attaches
  to the new host; it never starts one in that moment.
- **Reading needs no host.** `chats`, `chats/{id}`, `assets` and the asset files are read
  from the project's folder for any project on the list (a host's, or one the known list
  holds), under the same device and per-project checks. Only `events` and `actions` need
  the host. A closed project opens on the phone at once; its host starts beside that.
- **The list holds only real projects.** A known entry counts only while its folder holds
  `project.godot`, and in the user's own Remote home never when it sits under a system
  temporary folder (a test run's project). `POST /api/projects/{id}/forget` (scope chat,
  closed projects only, audited) is the page's "Remove from this list"; the project itself
  is untouched.
- **Models by key.** `assets/{key}/model/{name}` serves the item's `.glb`/`.gltf`, and for
  a `.gltf` only the buffers and pictures that file itself names, beside or under it:
  `name` is compared with that closed set, never joined to a folder as sent, and the file
  is reached through no link. `assets/{key}` adds what the desktop's preview shows (source,
  tool, recipe, origin and the Generative mark, the changes that touched it, its parts).
  The viewer is three.js at the app's pinned version, built into one file of this page
  (`joinery/remote/vendor/`); the CSP gains only `connect-src 'self' blob:` (a model's
  embedded textures).
- **The screen's edges are the system's.** The drawer and the assets panel open from a
  drag that starts inside the chat (or their buttons), never within 20 px of either edge:
  that swipe is iOS's back and forward.

## Not verified

- A real `tailscale serve` against this server (the forwarding above is from the source and
  docs; the tests use a stand-in `tailscale` program).
- Claude Code Remote Control against a `-p` stream-json session. It is turned off either way.
- A real push through Apple's, Google's or Mozilla's service, a real `tailscale serve`, and
  loading the login item: none was run on the development machine. The encryption, the
  signature, the subscription checks and the login item files are tested.

## Amendment: the user's own acts from a paired device

The user is often away from the Mac when the chat asks for one of the two things only they
may do: approve the look (the art bible) after an edit, and say where files with no
recorded origin came from. Both are now actions a paired device does as the user.

- **Scope.** Both need `decide`, the scope that already accepts changes. A new scope would
  have to be granted at the Mac, which is the one place the user can't reach; `decide`
  already means "this device acts as me". A device with watch or chat sees the card and the
  line "Only a device allowed to decide can approve; ask on the Mac", never a button.
- **Bound to what was shown.** `art_approval` carries the sha256 of the bytes the phone
  showed (`art_review`, with the diff against the last approved version and why it waits:
  edited, never approved, or a waiting change that edits it). The host approves only those
  bytes, so an edit made after the phone read it is never approved unseen. Open sections
  are approved only with `allow_open` (the user's "Approve with open sections"); template
  placeholders never are. When the waiting version is a change's (the art gate kept it),
  approving it keeps the change.
- `origin_record` carries the paths and the sha256 of the listing shown, or `subset` when
  the user unticked some (each file is still checked to have no recorded origin now). The
  files are recorded `origin: human-import` with the user's note, as references not shipped
  (the default) or as the user's own, in a transaction of their own.
- **Confirmation.** Each opens a sheet with the diff or the file list, then a confirm row
  with Cancel focused.
- **Who.** The host records the device: the approval's `approved_by` is
  `<user> (from <device name>)`, with `approved_via: remote:<device id>` and
  `approved_from: <device name>`; an origin record's `imported_by` is the same
  `<user> (from <device name>)`. Both go to the audit.
- **Only the user's device.** The server admits these only for a paired device's session
  (cookie or bearer, `Origin`, `X-Joinery-Remote`), with `decide`; the host checks the
  scope again. An agent can't reach them: its shell's `joinery bible --approve`,
  `joinery origin record` and `joinery remote pair|confirm|scopes` are refused by the
  `joinery hook` gate (`joinery/policy.py`, `rs/crates/joinery-policy`), for every wired
  agent.
- **Not here.** Rule Zero's generation approval stays at the user's own terminal (ADR 0095);
  the phone and the app show the exact command with Copy and no button.
