# 0097: Add-ons

Status: proposed (2026-11-30). The user made the three open decisions
(§ Decisions made by the user); the rest still needs review.
Amended 2026-12-01 by the user's decision: installing a generative add-on is
the user's approval for that project (§2, decision 10). Per-call approval
(ADR 0095) now covers only generation that is not part of an active add-on.

## Context

People want to plug more into Joinery than the vetted tools in
`policy/preferred_tools.toml`. That includes generative services (a generative
3D service, a pixel-art generator), FOSS asset libraries (textures, HDRIs,
sounds) and other local programs. Today two mechanisms cover part of this:

- **Custom tools** (`[[tools.custom]]` in `joinery.toml`, `joinery setup`): the
  user's own program or MCP. This is a standing exception, per project, and its
  outputs are recorded `origin: custom-tool`. The hub can't list or share one,
  and the manifest says nothing about what it reaches.
- **Per-target approval** (ADR 0095): a generative call stops, and only the
  user's `joinery approve generation <target> --by <name>` in their own
  terminal releases that one target, for a day.

Neither gives the community a way to package an integration, describe what it
touches, or have the user review it before anything is installed. Asset
libraries have no path at all today. Agents may never fetch assets, and the
only user path is a manual import.

A community add-on system must fit Rule Zero, not reopen it:

- Only the user installs or enables an add-on.
- A generative add-on stays a last resort, never a first choice.
- Agents never fetch from the internet for assets.
- The hook is never loosened globally. The same gate covers Claude Code,
  Codex, Gemini CLI and opencode (ADR 0006).

## Decision

### 1. Four kinds, each mapped onto an existing rule

| Kind | What it is | Rule it falls under | Recorded as |
|---|---|---|---|
| `tool` | A local program run as a command | The standing custom-tool exception | `custom-tool` |
| `mcp` | A non-generative MCP server | The standing custom-tool exception | `custom-tool` |
| `generative` | Anything that runs a generative model | **The user's install is their approval for this project**: its declared tools and hosts pass while it is active; off, removed or edited, they stop for ADR 0095's per-target approval | `custom-tool` |
| `library` | A FOSS asset library | The user's own import (`human-import`); agents can't reach it | `human-import` |

Nothing an add-on makes is ever `tool-created`. The schema refuses it, and
`problems()` in `joinery/addons.py` refuses any manifest that tries.

### 2. Where an installed generative add-on falls: the install is the approval

Decided by the user on 2026-12-01: "if someone installed it then this is
automatically enabled". Installing a generative add-on is the user saying
"Journeyman may use this service to generate in this project". It is a
standing, per-project, per-add-on permission:

- The add-on's MCP server joins the project's allowed servers, exactly like a
  custom tool.
- Every tool the manifest lists in `generative.tools`, on that add-on's own
  server, **passes without a stop** while the add-on is *active*: installed,
  turned on, and its stored manifest's SHA-256 matching the hash recorded at
  install (`addons.allowed_generative_tools`).
- An agent's direct shell or fetch call to **exactly** a host the active
  add-on declares passes too (`addons.allowed_generative_hosts`,
  `hook.without_addon_hosts`, `hook.addon_allows_url`). Only that exact host is
  taken out of the command: a subdomain, a longer name, any other generative
  host or package, and any asset site in the same command are still judged and
  still stop. An asset site is never released, whatever a manifest says.
- **Turning it off, removing it, or any change to its manifest ends the
  permission at once.** Its declared tools stop again on every call (also when
  its server is no longer enabled, so the stop names the target rather than
  reading as a configuration gap), and its declared hosts stop with the host
  as the target. Those stops take ADR 0095's per-target approval like any other.
- A generative MCP add-on must list its generating tools. A manifest that
  hides generation under `kind: tool`, or lists none, is refused. The
  permission covers exactly what was declared and reviewed.
- Outputs stay `origin: custom-tool`, never `tool-created`, with the add-on's
  id as `tool` and `addon`, and `generative = true` in `joinery.lock`, so the
  asset keeps its "Generative" label after the add-on is gone.

Everything else in Rule Zero is unchanged. Agents never install, enable,
configure or remove an add-on (the user-only refusals and the record guard,
§6). Generation that is not part of an active add-on still stops the turn and
takes `joinery approve generation <target> --by <name>` from the user's own
terminal (ADR 0095). Asset sites stay stopped with no approval.

The option first chosen (2026-11-30) was per-call approval: every generating
call stopped until the user approved it in their terminal. The user replaced
it: installing an add-on is already a deliberate, reviewed act by the user
alone, and a stop on every call after it added friction without adding a
decision.

### 3. Library add-ons: the user's own import

- The user searches a library in the Add-ons hub and presses Import on
  chosen items. **The app downloads them, on that click, outside any agent's
  process.** No MCP server, no CLI verb an agent could run, no tool call.
- Each file gets a `joinery.lock` entry with `origin: human-import`,
  `imported_by`, `licence` (the item's own SPDX id), and the new optional
  fields `source` (the item's page, https only), `addon` (the add-on id) and
  `attribution` (the credit line). A CC-BY item, or any item whose licence asks
  for credit, gets a line in the project's `CREDITS.md`, created on first
  need. The licence is shown on the item before import and stored after.
- **Installing a library add-on adds its hosts to the project's asset-site
  stop.** An agent's shell or fetch call to one stops with no target and no
  approval, the same as `policy/denylist.toml`'s `assets` list. This only
  tightens. It closes finding 3 below for any library the user has installed.
- A library's API is read by an importer adapter that ships with Joinery and
  is reviewed with it (`entry.api.adapter`). A library manifest never ships
  code.

### 4. Trust model

Permissions every manifest declares, all shown before install:

| Permission | Meaning | Enforced by |
|---|---|---|
| `network.hosts` | Exact hosts it contacts (no wildcards, no IPs) | The hook's per-project stops (generative and library hosts); the registry review for tools |
| `mcp` | Registers an MCP server agents can call | Allowlist: only active add-ons' servers, and only when the reviewed manifest is intact |
| `writes` | Project-relative globs it may write; never `.joinery/` or `.git/` | The schema today; the transaction's write check later |
| `generative` | Runs a generative model; must equal `kind == generative` | Schema; the hook allows its declared tools and hosts only while the add-on is active |
| `imports_assets` | Brings outside files into the project | Schema; only libraries |

- **Pinning.** An add-on's code is a pinned package (`entry.package`: registry,
  name, exact version, sha256). The manifest itself is pinned by SHA-256 in
  the registry index and again in `joinery.toml` at install.
- **Integrity at use.** The reviewed manifest is copied to
  `.joinery/addons/<id>/addon.json`, and `joinery.toml` records its hash. An
  add-on is active only while both agree. A manifest edited after install
  grants nothing, and it can't remove a stop. The stops a manifest adds
  (generative tools and hosts, library hosts) are read even from an edited or
  disabled manifest, so a broken install never lifts one. Only an active
  add-on's install counts as the user's approval of its generation.
- **Per machine.** `.joinery/` is local. A teammate who pulls a project
  sees the add-on "installed by Ada, not set up on this computer" and must
  review and install it themselves. A `git pull` never enables a generative
  service on someone else's machine. Secrets are per machine too.
- **Registry signing.** See `docs/addons/registry.md`. The index is signed in
  CI with Sigstore keyless signing, verified like the updater (ADR 0083).
  Joinery refuses an index without a valid bundle, and refuses any manifest
  whose bytes don't match the hash in the index.

### 5. Lifecycle

1. **Discover.** The hub lists the signed registry index (and local manifest
   files). Generative add-ons carry the "Generative" label, with what they
   send where and their cost, on the card and the detail page. Assets a
   generative add-on made carry the same label in their preview details.
2. **Review permissions.** The detail page shows every permission, the
   licence, the author, the pinned version and hash, and what the outputs are
   recorded as.
3. **Install.** Only from the user's own act: the hub's Install button (which
   runs `joinery addons install <file> --project P --by <name> --yes --json`),
   or the same command in their terminal, where it asks them to type the id.
   It refuses under any agent (`running_agent`). The shared hook also refuses
   the command in every agent's shell (`policy.user_only_violation`). For a
   generative add-on the review states, before the one Install button:
   "Installing lets Journeyman use <name> to generate in this project without
   asking each time", what it sends where, and its cost.
4. **Configure.** `joinery addons configure <id>` reads one JSON object on
   stdin, never argv. Secrets go to the **OS keychain**
   (`joinery/secret_store.py`):
   - macOS Keychain, through `security`. The secret is sent hex-encoded on
     stdin to `security -i`, never in argv.
   - Linux Secret Service, through libsecret's `secret-tool`, which reads the
     secret from stdin.

   No new Python dependency is added: both are the platform's own tools, so no
   new pinned and hashed package is needed. Every write is read back before it
   counts. With no keychain available (Windows, a headless Linux machine, a
   locked or refusing keychain), secrets fall back to
   `~/.config/joinery/addon-secrets.json`, created 0600 through
   `platform_support.private_file` (ACLs on Windows). An entry still in that
   file moves to the keychain the first time it is read where one exists.
   API connection keys (`api_profiles`) follow the same path: the
   `connections.json` row keeps `key: ""` and `key_store: "keychain"`, and an
   older row's key moves on first read. `JOINERY_SECRET_STORE=file` forces the
   file, and the test suite sets it so no test touches a real keychain.

   Plain settings go to `.joinery/addons/<id>/config.json`. Nothing goes to
   `joinery.toml`. An entry receives settings only as its declared environment
   variables (`entry_env`).
5. **Use.** Agents may see and say that an add-on is installed
   (`joinery addons list|info` stay open to them), and may call a tool or MCP
   add-on. They never install, enable or suggest one. An active generative
   add-on's declared tools and hosts work without a stop (§2).
6. **Update.** A new version is a new manifest hash, so it goes through review
   and install again. Permissions that grew are highlighted. Nothing updates
   by itself.
7. **Disable or remove.** Disable keeps the record. Remove drops the record,
   the local copy and its secrets. Files it made keep their lock entries:
   provenance is never rewritten.

### 6. Enforcement changes in the shared core (every agent)

All in `joinery/hook.py`, `joinery/policy.py`, `joinery/generative_approval.py`.
None is agent-specific.

- `mcp_violation` allows the servers of active add-ons
  (`addons.mcp_servers`). This is the reviewed, explicit mechanism, and it
  takes effect only after the user's install.
- **Gap closed (finding 2).** `mcp_violation` used to skip the generative-name
  check for any enabled server, so a generative MCP registered as a plain
  custom tool never stopped. The generative check now runs on every enabled
  server: preferred, custom or add-on. Any tool an installed generative add-on
  declares on that server stops unless that add-on is active (§2), so a custom
  MCP can't use a disabled, edited or pulled-but-not-installed add-on's tools.
- **The user's install releases its own generation (2026-12-01).**
  `mcp_violation` lets an active generative add-on's declared tools through;
  `rule_zero` takes an active add-on's exact declared hosts out of a shell
  command (`without_addon_hosts`) and passes a fetch to exactly one
  (`addon_allows_url`), then judges the rest as before. The gateway records an
  active add-on's outputs under its id (`addon_for_server`).
- `addon_host_violation` adds per-project stops: hosts of generative add-ons
  that are not active (with a target) and library add-on hosts (no target). It
  is checked after the global denylist and only ever adds stops.
- `policy.user_only_violation` refuses
  `joinery addons install|remove|enable|disable|configure` in any agent's
  shell. `list` and `info` pass.
- `generative_approval.approve` accepts an installed generative add-on's
  `<server>/<tool>` and declared hosts as targets (needed only while the add-on
  is off or changed). It still accepts nothing else new, and still refuses
  under an agent.
- **No agent writes the record** (`joinery/addon_guard.py`, called from
  `hook.addon_record_violation` for every agent and role). The hook refuses
  (DENY):
  - a provider file tool (Write, Edit, apply_patch, write_file, replace…)
    whose arguments name `.joinery/addons`;
  - a file tool that touches `joinery.toml` with an `[addons]` table,
    `[[addons.installed]]` or an `addons =` key;
  - a shell command that names either and isn't a plain reader;
  - an MCP call that names either and isn't a read.

  Reading stays open. The guard covers Claude Code, Codex, Gemini CLI and
  opencode payloads alike.
- **`policy/denylist.toml` gains 20 FOSS asset libraries** under `assets`
  (§8). That only tightens: an agent's shell or fetch call to one stops with
  no target and no approval.
- **Unchanged:** every generative host and package outside an active add-on,
  every existing stop and deny, the 24-hour expiry.

### 8. FOSS asset libraries on the global asset-site list

The 20 libraries added:

- Textures, materials and HDRIs: `3dtextures.me`, `ambientcg.com`,
  `cc0textures.com`, `cgbookcase.com`, `sharetextures.com`, `texturecan.com`.
- Models, sprites and icons: `game-icons.net`, `kenney.nl`,
  `openclipart.org`, `opengameart.org`, `poly.pizza`, `quaternius.com`.
- Sound and music: `freepd.com`, `freesound.org`, `incompetech.com`,
  `mixkit.co`, `pixabay.com`, `sonniss.com`, `soundbible.com`,
  `zapsplat.com`.

They join `polyhaven.com` and `sketchfab.com`. The user still gets the assets
through a library add-on: their own import in the hub, run by the app, outside
any agent. The manifest check allows these hosts only for `kind: library`.

### 7. Provenance

- Tool, MCP and generative outputs go through `locking.record_custom_outputs`
  with `tool = <add-on id>` and `addon = <add-on id>` (`origin: custom-tool`);
  a generative add-on's also get `generative = true`. The lock check accepts an
  installed add-on's id as a custom tool.
- Library imports become `HumanImport` entries with `source`, `addon`,
  `licence` and `attribution`. The fields are optional, so older locks still
  load.
- A shared kit already refuses `custom-tool` assets unless the user ticks the
  box (`shared_kits.py`). Generative add-on outputs inherit that.

## Findings that shaped this

1. The hook stops on any mention of a denylisted host in an agent's shell
   text, including a heredoc that only writes documentation. Contributors
   write manifests and docs with file tools. Examples use made-up services
   (`api.example-3d.invalid`).
2. An enabled custom MCP skipped the generative check. Closed above.
3. The asset-site list named only two sites, so many FOSS libraries were never
   stopped for agents. Now closed twice: globally for 20 common libraries
   (§8), and per project for any library add-on the user installs.
4. `HumanImport` had no source. It now has optional `source`, `addon` and
   `attribution` fields.
5. DESIGN.md forbids generative-AI affordances in the UI, and "Approve" in the
   app's wording. Proposal: `design/proposals/addons-hub-b.DESIGN.md`, which
   amends Do's and Don'ts for the hub only and adds the hub's components (lint
   0 errors, 0 warnings; diff in `addons-hub-b.diff.json`). Only the user
   accepts it. In the hub there is no approve button. (Until 2026-12-01 a
   generative add-on showed the terminal command for one call; the install is
   now the approval, so the sheet shows no command. The amendment to the
   proposal is `design/proposals/addons-install-approves.DESIGN.md`.)
6. There was no keychain code. Now there is (`secret_store.py`), with the old
   private file as the fallback.

## Decisions made by the user (2026-11-30)

1. Generative add-ons use **per-call approval** (§2), and the custom-MCP gap
   is closed in the shared core. *Superseded on 2026-12-01 by decision 10.*
2. Library add-ons: **the app downloads on the user's click**. Records are
   `human-import` with source, add-on, licence and attribution. Library hosts
   join the project's asset-site stop.
3. The hub **shows generative add-ons, clearly labelled** with what each sends
   where and its cost. The DESIGN.md amendment is a proposal file. There is
   no approve button. (The one-call terminal command was removed from the
   sheet by decision 10.)
4. Hub layout: **version B** (list in the centre, add-on details in the right
   column) from `design/addons/index.html`.
5. **A hook guard on the add-on record**: no agent writes `[addons]` in
   `joinery.toml` or anything under `.joinery/addons/` (§6). It lives in the
   shared core and covers all four agents.
6. **Maintainers review registry submissions**: one approval for library,
   tool and MCP add-ons, and two for generative ones. Details are in
   `docs/addons/registry.md`. Templates for CODEOWNERS, the review checklist
   and the PR form are in `addons/registry/template/`.
7. **The hub may show a cached, signed list offline.** The cached signature is
   re-verified before showing, the list's age is shown, and it refreshes once
   the machine is back online (`docs/addons/registry.md`, "Offline").
8. **Common FOSS asset libraries join `policy/denylist.toml` as asset sites**
   (§8). There is no approval; only the user's own import through a library
   add-on gets their assets.
9. **Secrets move to the OS keychain** (macOS Keychain, Linux Secret Service),
   with migration from the 0600 files and the file as the fallback (§5,
   Configure).

## Decision made by the user (2026-12-01)

10. **Installing a generative add-on is the approval for that project** ("if
    someone installed it then this is automatically enabled"). While it stays
    installed, turned on and its reviewed manifest intact, its declared tools
    and hosts are allowed for agents in that project, with no per-call stop and
    no terminal approval. Turning it off, removing it or a manifest change
    revokes it at once. Agents still never install, enable, configure or
    remove one; generation outside an active add-on still stops and takes ADR
    0095's per-target approval; asset sites stay stopped with no approval;
    outputs stay `custom-tool` with the add-on id. The hub's review says
    "Installing lets Journeyman use <name> to generate in this project without
    asking each time", with what it sends where and its cost, above one
    Install button, and shows no terminal command.

## Still open

- Custom tools in `[[tools.custom]]` have the same exposure the add-on record
  had: an agent could write them. The add-on guard could cover them the same
  way, as a separate change.
- Windows has no keychain backend yet (Credential Manager). It uses the
  ACL-protected file.

## Risks

- **A malicious add-on.** Pinning, the signed index, the permission review and
  a two-reviewer rule reduce it. They don't remove it, because a tool add-on
  runs local code. The hub says "not vetted by Joinery" on every community
  add-on, as the setup menu does for custom tools.
- **Hidden generation.** A tool or MCP add-on could call a generative service
  from inside its own process, where the hook can't see. The registry review
  checks declared hosts against the code. The denylist check refuses a
  non-generative manifest naming a known generative host or package. The
  sandbox (`--network none`) is the backstop for rebuilds.
- **A standing permission.** Since 2026-12-01 an active generative add-on
  generates without asking each time, so an agent may reach for it where a
  tool would do. Rule Zero's wording (a last resort, never a first choice)
  still binds agents, the review says plainly what installing allows, the
  label stays on everything it made, and turning it off ends the permission
  at once.
- **Licence errors in libraries.** Joinery records what the library says. The
  user is shown the licence and stays responsible for it.

## Consequences

- The community can package integrations without new exceptions to Rule Zero.
  Each kind lands on a rule that already exists.
- The gate gets stricter in four places (the custom-MCP gap, library hosts
  per project, 20 libraries globally, the record guard) and looser in two,
  both only after the user's own install and only while the add-on is active:
  an active add-on's MCP server is allowed, and (2026-12-01) an active
  generative add-on's declared tools and exact hosts pass without a stop.
- New: `joinery/addons.py`, `joinery/addons_cli.py` (`joinery addons`),
  `joinery/addon_guard.py`, `joinery/secret_store.py`,
  `addons/schema/addon.schema.json`, `docs/addons/`,
  `addons/registry/template/`. Tests: `tests/test_addons.py`,
  `tests/test_addon_guard.py`, `tests/test_secret_store.py`. Network install
  from the registry, the hub UI and the importer adapters come later.
