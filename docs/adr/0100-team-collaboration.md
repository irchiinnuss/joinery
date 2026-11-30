# 0100. Team collaboration in the app: teammates, sync, shared branches and merging

Status: accepted in part (2026-11-30). Builds on [0071](0071-collaboration-over-git.md),
which stays in force, and amends [0034](0034-timeline.md) (commit trailers). Built so
far: the Team view and its actions, Journeyman settling merges (11), scene merge with
its git drivers and resolver (6), comments and the author's checks (5), Open both (7),
branch per chat (3), lock hints and refusals (8), and Accept into main's Undo window
(4). Still proposed: scene pictures in the resolver, the 0096 preview pane in the
chooser, policy change notices (10) and the addon's review rows; see
`docs-rs/collab.md` for each item's status. (Numbered 0100 because 0099 is taken by durable work frames.)

## Decided by the user (2026-11-30)

- Verbs are git's own: **Pull**, **Push**, **Fetch**. Taking a shared branch is **Accept into main**.
- Branch per chat is **opt-in**: `[team] branch_per_chat = false` by default; a chat can choose "Work on a branch" (3).
- LFS locks **ask each time**: `[team] lock_binaries = "ask"` is the default (8).
- The **Team tab appears only once the project has a remote**. Until then "Share with a team…" sits in the project menu and Settings → Sharing and opens the add-a-remote dialog.
- **Journeyman resolves merge conflicts first; the user reviews the result** as an ordinary
  pending change, with Accept / Discard / Resolve myself (11). Push stays blocked until
  the user accepts.
- The number stays 0100.

## Context

ADR 0071 made git the only way to work together, and `joinery/team.py` implements it:
`team connect|clone|status|pull|push|claim|release|claims|recent|approve`. In detail:

- One `origin`, with the user's own git credentials (prompts off; Joinery never stores
  credentials).
- LFS for art and audio.
- Pull fast-forwards, or merges with "Bring in Ana's changes", and never touches changes
  waiting for review.
- Push refuses when behind and while a teammate's version waits in Review.
- `joinery.lock` merges entry by entry (`rebase.merge_lock`).
- When both sides changed a binary, the merge keeps the user's file, and the teammate's
  file waits in Review as a change ("Use Ana's" / "Keep mine").
- When both changed a text file, the user's lines stay and the teammate's version waits
  the same way.
- Advisory claims live on a `joinery-claims` branch.
- Agents see recent-change warnings in the gateway.
- A teammate's change to the bible or brief needs this user's re-approval.

The Godot addon shows Pull and Push in its Timeline tab and Review items for conflicts. The
new desktop app (`app/`, Tauri and Svelte) has only Settings → Sharing (connect, teammates).
It has no sync, no view of what teammates are doing, and no way to share work for review.

The gaps the user named are these. The decision for each is in the matching item below.

- **Presence.** Who is working on what, from git only (1).
- **Sync states.** Clear sync states in the app (2).
- **Sharing for review.** A chat's work can go to a branch and be shared for review, and
  teammates review it like their own changes (3, 4).
- **Comments.** Comments on a shared change need a home without a server (5).
- **Scene merging.** Scenes merge per node instead of per line (6).
- **Binary conflicts.** A real chooser for binary conflicts, with previews (7).
- **File locks.** Lock hints for binaries where the host supports file locking (8).
- **Provenance.** Provenance must survive all of it (9).
- **Shared rules.** Shared policy with approvals kept on each machine (10).

Constraints: no sync server, no accounts, no live real-time sync, never force-push, plain
Godot projects that open in stock Godot, agent-agnostic enforcement (ADR 0006), no network
in tests.

## Decision

### 1. Teammates and presence come from refs, not a server

`joinery team activity --json` (built: `joinery/team_activity.py`) reads only local refs:
the remote-tracking branches as of the last fetch. It never fetches; `team status --fetch`,
Fetch, Pull and the app's background fetch refresh the refs. For each remote branch it
reports:

- the tip's author and time;
- commits ahead of and behind the base (origin's HEAD, else `main`);
- the titles of the branch's own commits. Each accepted change is one commit titled with
  the change, so these are the change titles;
- the files the branch touched since it left the base;
- `overlaps`: which of those files the user also changed in commits not on origin yet.
  This is the conflict seen before it happens.

People are branches grouped by tip author email. The bookkeeping branches
(`joinery-claims`, `joinery-reviews`) are hidden.

Presence is as fresh as the last push. The UI says "pushed 12 min ago", never "online". No
heartbeat ref is written: it would make every teammate's fetch noisy for little gain.

### 2. Sync states and actions

The states are `no-remote`, `offline` (last fetch failed), `up-to-date`, `ahead`, `behind`,
`diverged`, `unpublished` (branch not on origin), `detached`, and `waiting` (a teammate's
version or a scene pick still open).

- Fetch runs in the background every few minutes while the app is focused, and on demand.
  It is never required.
- Pull and Push are 0071's, unchanged in meaning. Push is never `--force`, in any form or
  any code path. A rejected push means "Pull first, then push".
- When behind, the `overlaps` list is shown before the user pulls ("Mira changed yard.tscn
  and beehive.blend, which you also changed"). The user knows what Pull will ask of them.
- Credentials stay with git. Calls run with `GIT_TERMINAL_PROMPT=0`. An auth failure says
  "git couldn't sign in to origin; check your ssh key or credential helper", with nothing
  to type into Joinery.
- LFS: Pull runs `git lfs pull` for the checked-out branch. Push relies on git-lfs's
  pre-push hook, which `team connect` installs. A missing `git-lfs` is reported by
  `joinery doctor` and in the sync bar.

### 3. Branches: main by default, a branch per chat when asked

The working tree has one branch checked out at a time. Git worktrees per chat would
duplicate LFS assets and Godot's import cache, and Godot can open only one project folder.

- The default stays as today: accepted changes commit to the current branch.
- A chat can **start a branch** ("Work on a branch": `chat/<slug>` or `<user>/<slug>`).
  Joinery checks it out after the chat's pending changes are settled, and that chat's
  accepted changes land there.
- Switching to a chat on another branch asks first and switches only when nothing is
  pending or being made. This is the same guard Pull uses (`ProjectLease`).
- `[team] branch_per_chat` in `joinery.toml` defaults to `false` (decided: opt-in). Set
  to `true`, every new chat starts a branch. The setting is committed, so the whole team
  gets it.

### 4. Share for review = push the branch plus a review request

**Share for review** pushes the branch (`push -u origin HEAD:refs/heads/<branch>`, no
force) and appends a request to `joinery-reviews` (see 5). The request records:

- the branch and its tip;
- the base;
- the reviewers asked (optional, by email);
- the titles of the change commits;
- the checks the author's machine ran. As built: from each accepted change's journal
  (Joinery's checks ran or not, the reviewer agent's warnings), plus the provenance gate
  and the scene read-back on the branch's files at share time (`team.author_checks`). Shown as "Checks on Mira's computer", they are never
  trusted as the reviewer's own.

A teammate sees the branch in Team under "Shared for review". Opening it shows the inspector
the user already knows:

- before and after, built from git blobs and the same pictures `team.py` makes for
  conflicts;
- files, tools and the asset records;
- a dry-run merge forecast: `git merge-tree --write-tree` against the reviewer's base, with
  no checkout. It says what merges cleanly and which scenes or binaries will need a pick.

The reviewer can run the local checks again on a throwaway worktree before accepting.
**Accept into main** waits for the same Undo window as every other decision (nothing is
merged while Undo is offered), then merges with `--no-ff`, as the user, keeping the author's commits, and
settles files exactly as 0071 Pull does. Nothing is rebased and history is never rewritten.

### 5. Comments live on a `joinery-reviews` branch, not in git notes and not in the game tree

`refs/heads/joinery-reviews` holds `reviews/<branch-slug>.json`. Each file is an
append-only list of `{id, kind: request|comment|accepted|withdrawn, branch, tip, path?,
node?, author, email, time, text}`. It is written with plumbing: `hash-object`, `mktree`,
`commit-tree`, then push, retried on a race. This is the same code shape as
`joinery-claims`, and nothing is checked out.

Two alternatives were rejected:

- **Git notes.** They aren't fetched or pushed by default; each clone needs refspecs.
  Concurrent notes edits merge awkwardly (`git notes merge`). They are attached to commit
  ids, so comments on a branch that gains commits scatter. Hosts don't show them.
- **A committed review file on the feature branch.** It would merge comments into `main`
  and into the game tree. Plain-Godot output and the Timeline would carry review chatter,
  and two reviewers would conflict on one file.

A dedicated branch keeps the game tree clean and travels with an ordinary fetch. It is
readable by anyone with `git show origin/joinery-reviews:reviews/x.json`, and it works on
any host, including a shared folder.

### 6. Scene-aware merge for .tscn and .tres

A new `joinery/scene_merge.py` does a three-way merge of Godot's text resources.

- **Parsing.** It splits a file into `[gd_scene]`/`[gd_resource]` headers, `[ext_resource]`,
  `[sub_resource]`, `[node]` and `[connection]` sections, keyed by:
  - resource `id`;
  - node path, which is `parent` + `name`;
  - connection signal, from, to and method.
- **Merging.** Properties merge per key:
  - if only one side changed, take that side;
  - if both changed to the same value, take it;
  - if both changed to different values, it is a pick.
- **Added nodes.** New nodes from both sides are kept, in order, after their siblings.
- **Resource ids.** A new resource whose `id` collides with the other side's gets a fresh
  one, and its references are rewritten. A `uid=` collision keeps the existing uid.
- **Order.** Output keeps Godot's section order, so `godot --check-only`, or the native
  check worker (ADR 0091), loads it.

It runs in two places:

1. Inside `team._settle` for every `.tscn`/`.tres` both sides changed, during Pull and
   Accept into main. Settled nodes are written. Open picks keep the user's value in the
   working file (0071's rule) and travel in 0071's conflict change as a file of kind
   `scene`: `team.json` files → `{path, kind: "scene", picks: [{section, label, key,
   base, mine, theirs}], blobs}` (the three sides are kept beside it). The change's
   staged side holds the merge with every pick the teammate's, so "Use theirs" still
   means what it says.
   The Team view's resolver writes the picks (Yours / Mira's / Mix per property) back
   through that change.
2. As a git merge driver, so a teammate merging from the plain git CLI gets the same
   result. `.gitattributes` gets `*.tscn merge=godot-scene` and `*.tres merge=godot-scene`.
   `team connect` (and `team clone`) set `merge.godot-scene.driver` in the local
   `.git/config` to `<python> -m joinery.merge_driver scene %O %A %B %P` (the
   interpreter Joinery runs on, so `joinery` need not be on PATH; `joinery merge-driver`
   is the same command), and `merge.joinery-lock.driver` likewise. Git falls back to its text merge for anyone without the
   driver, so the project still works in stock git. The driver exits non-zero when picks
   remain, which leaves a normal conflict for git users.

Open picks are first decided by Journeyman (11). The resolver below is the "Resolve
myself" path. It opens on Journeyman's picks, so the user changes only what they disagree
with.

### 7. Binary assets: Use theirs / Keep mine / Open both

Journeyman proposes first (11): keep one, or replay the other side's recipe on top of the
kept version. "Resolve myself" falls back to 0071's mechanism: the merge keeps the user's
file, and the teammate's version waits as a Review change. The app gives that fallback a
chooser:

- two previews from ADR 0096's preview pane (orbiting model, zoomable painting, sound on
  demand);
- each version's author, change title, origin and size;
- **Use Mira's** / **Keep mine**;
- **Open both**, which copies each version, read-only, to
  `.joinery/team/merge/<id>/mine/<name>` and `…/theirs/<name>` and opens both copies in
  the owning tool (the project's own file is never opened for this).

The version not kept stays in history. Its recipe can be replayed on top of the kept one
("Ask Journeyman to redo mine on Mira's"). That runs as a normal change, through Rule Zero.

### 8. Lock hints with Git LFS file locking, when origin supports it

- **Detection.** `team connect` and background fetch try `git lfs locks --json --limit 1`.
  Success means locking is supported, cached in `.joinery/team/state.json`. Failure or no
  LFS leaves claims (0071) as the only hint, without an error.
- **Display.** The lock list (`git lfs locks --json`, cached with each fetch) appears in
  Team → Teammates as "Locked by a teammate". The gateway warns on it like a claim: an agent
  refuses to write a file another person locked, and says who.
- **Taking a lock.** When the user opens a binary in its owning tool, or Journeyman first
  edits one through a tool call (the gateway sends `lock_ask` to the app), Joinery asks
  for the lock (`git lfs lock <path>`) if `[team] lock_binaries = "ask" | "always" | "never"`
  allows. The default is `ask` (decided): the user is asked each time. The lock is released (`git lfs unlock`) after the change is
  pushed or discarded.
- **No `lockable`.** The files are not marked `lockable` in `.gitattributes`. That makes
  them read-only until locked, which breaks Blender, Krita and Godot saving outside Joinery.
- **Offline.** Locking needs the network. Offline, the hint is the cached list plus claims.

### 9. Rule Zero and provenance across teammates

- **`joinery.lock` merging.** It also gets a git merge driver (`merge=joinery-lock`), using
  the same `rebase.merge_lock`. Merging is a union by entry `path`:
  - an entry only one side changed: take it;
  - both sides added the same path with the same sha256: take one;
  - same path with different sha256: no choice is made in the lock. The entry follows the
    binary the user keeps in 7, and the pair is flagged in that Review change.
  - `[[extensions]]` merge the same way, by `name`.
- **Recipes and sources.** A recipe and its native source (the `.blend`, `.kra`, op log)
  are committed with the asset in the same change, so they travel together. The merge
  treats an asset, its recipe and its lock entry as one unit: keeping a version keeps all
  three.
- **Origin.** A teammate's assets keep their `origin` (`tool-created`, `custom-tool`,
  `human-import`, `kit`). Merging never rewrites origin or tool. The provenance gate runs on
  the merged tree before Accept into main and after Pull. A branch that brings in an asset
  without a lock entry is held like any local change, with "Mira's branch adds
  art/x.png with no record of how it was made".
- **Generation approvals.** An approved generation's asset arrives as `custom-tool` with
  its recorded approval target. The approval itself does not travel (see 10).

### 10. Shared policy, local approvals

| What | Where | Shared |
|---|---|---|
| `joinery.toml`, `.joinery/rules/`, `.joinery/commands/`, agent wiring (`.claude/`, `.codex/`, `.gemini/`, `.opencode/`) | committed | yes: every teammate's agents run the same `joinery hook` gate |
| repo `policy/` denylist and allowlist | Joinery install | same for everyone on a version |
| `.joinery/generative-approval.json` | ignored | no: approvals are per machine and per user, a day long |
| `.joinery/art-approval.json` | committed but set aside on pull (0071 §6) | the approval never counts for another user |
| `.joinery/team/` (state, lock cache, pictures) | ignored | no |

- **A teammate changes the gate.** If a Pull changes the agent wiring or
  `.joinery/rules/`, it is announced like a bible change. The art gate is not closed, but
  the user sees "Mira changed how agents are checked" with the diff.
- **`joinery check all`.** It still fails on any change that weakens the allowlist or
  denylist, on whoever's machine it runs.

### 11. Journeyman resolves conflicts first; the user decides

After a Pull or Accept into main leaves files both sides changed, Joinery starts a
**settle task** with the connected agent (any of Claude Code, Codex, Gemini CLI or
opencode). The task runs through the same `joinery hook` gate and gateway as every other
task. It produces **one ordinary pending change**, "Settle Mira's beehive remake with
yours", in Team and in Review. The user accepts it, discards it, or chooses **Resolve
myself**.

**Order of work.** Git's own text merge, the scene merge (6) and the lock union (9) run
first, with no agent. Journeyman sees only what they leave open. The agent gets a typed
tool, `team_conflicts`, returning base, mine and theirs per open item, plus both sides'
change titles, requests and recipes. Its writes go through the transaction's stage like
any change.

**By kind:**

- **Text and code.** Three-way merge with the agent's resolution of the clashing hunks.
  Then the affected tests and lint, or the compile or `--check-only` load for GDScript,
  C# and shaders. A resolution that fails its checks comes back as failed, with the
  output; it is never hidden.
- **Scenes (.tscn/.tres).** The node-level merge settles what it can. The agent decides
  each open pick with a one-line reason per node ("Mira's position, your scale").
  Godot then loads the merged scene (ADR 0091 worker) before the change is offered.
- **`joinery.lock`.** Union by path. Clashes on one asset are not decided in the lock: the
  entry follows the binary decision below, so the asset, its recipe and its record stay
  one unit.
- **Binary assets (.blend, .kra, .wav, .png…).** Never blended byte-wise. The agent
  proposes one of two outcomes:
  - **Keep one side**, with the reason.
  - **Replay the other side's recipe on top of the kept version.** It uses the owning tool
    through its typed ops, for example re-applying "Warmer beehive wood" to Mira's
    hex-cell model in Blender. Recipes are replayable (`joinery rebuild`), so this is real
    tool work in the normal transaction. Rule Zero holds: no generative call, the new
    recipe steps are appended, and the result is recorded `tool-created`.

  Review shows three pictures per asset: Yours, Mira's and Result.
- **Bible or brief.** Never resolved by the agent. They stay with 0071 §6: the user
  approves.

**What the user sees.** Per file, the pictures of each side and the result (or a three-way
diff for text), the agent's explanation in one or two sentences, and the checks run
(scene load, tests, provenance gate, art bible). The footer offers:

- **Accept**: commits the resolution as the merge result.
- **Discard**: drops it. 0071's per-file Review items take over.
- **Resolve myself**: opens the scene resolver (6) and the asset chooser (7), pre-filled
  with Journeyman's picks.

**As built.** What the merge leaves open is kept in `.joinery/team/settle.json` (with the
base, mine and theirs blobs). 0071's conflict change is still staged: it is the manual
path, it keeps Push blocked, and it is closed when the settle change is accepted. The
app starts the task by sending the settle request to the chat host; the agent reads
`team_conflicts`, stages its picks with `team_settle` in its own change and submits it.
A pick whose checks fail goes back to the agent as failed, with the output; Accept is not
offered on a result with a failing check. The settle change carries `team.json`
`{kind: "settle", conflict, files: [{path, kind, outcome, reason, *_picture}], checks,
kept_for_you}`.

**Limits.**

- **Never commits or pushes.** Agents are denied `git commit`, `git merge`, `git push`,
  `git reset`, `git rebase`, `git checkout` and the other history-changing git commands,
  the user's own `joinery team` actions, and writes into `.git`, by the shared hook
  (`joinery/git_guard.py`, a deny, in game projects only). Only Accept in Joinery commits, and **Push stays blocked
  until the user has accepted** (or settled every file by hand).
- **No agent connected, or it stops.** If no agent is connected, or the agent stops, fails
  or times out, the change is not offered. The user gets the manual resolvers with "Journeyman
  couldn't settle this: …". Nothing retries around a Rule Zero stop: if a replay would need
  a tool this project lacks, the agent says so and proposes keep-one.
- **Pending changes elsewhere.** Changes waiting for review elsewhere are untouched (0071
  §3). The settle task waits for the project lease like any task.

## Consequences

- The app gets a **Team** tab, shown once the project has a remote (design version A: `design/collab/`,
  `design/proposals/collab-a.DESIGN.md`). It holds the teammates list, sync bar, a
  git-graph feed (branches as lanes, newest on top), shared branches reviewed in the
  inspector, the scene resolver and the asset chooser.
- **Plain git keeps working.** The two merge drivers degrade to git's defaults for anyone
  without Joinery, and the bookkeeping branches are plain JSON.
- **More hidden branches.** There are two bookkeeping branches. Hosts will list them; their
  names say what they are.
- **One branch at a time.** Switching chats can ask to switch branches.
- **Weaker review.** Review of a teammate's branch runs checks on the reviewer's machine
  only if asked; by default it shows the author's checks, labelled as theirs.
- **Lock and fetch frequency.** Lock hints depend on the host. A teammate on a host without
  LFS locking still has claims. Presence is only as fresh as fetches, and background fetch
  costs one request per few minutes per open project.
- **Agent conflict resolution.** Merges need an agent connected for the AI-first path. Without
  one they still work by hand, exactly as in 0071. Replaying a recipe can take minutes for
  heavy assets; the change shows as "being made" meanwhile.
- **Not done:**
  - rebasing;
  - partial picks inside one binary;
  - three-way merge of Material Maker `.ptex` graphs and other JSON sources. These stay
    whole-file picks for now; the same per-key merge could follow.

## Alternatives considered

- **A sync server or CRDT live editing.** Ruled out by the user: accounts, hosting and
  credentials.
- **Git notes for comments.** See 5.
- **Worktree per chat.** See 3.
- **Git's `union` merge for `joinery.lock`.** It produces duplicate or invalid TOML on
  same-path edits.
- **Lane colour per person (design version C).** Rejected for DESIGN.md's grey chrome;
  avatars carry identity.
