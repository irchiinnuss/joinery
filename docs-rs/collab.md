# Team collaboration in the app

The design is in [ADR 0100](../docs/adr/0100-team-collaboration.md), which builds on
[0071](../docs/adr/0071-collaboration-over-git.md). The UI mocks are on the board in
`design/collab/` (version A with a branch graph), and the tokens and prose are in
`design/proposals/collab-a.DESIGN.md`.

## Python and Rust: who does what

- **Python core (`joinery/`)** owns every git operation and every rule, as it does today:
  `team.py`, `team_activity.py`, and the new `scene_merge.py` and `team_reviews.py`. It
  works the same from the CLI, the Godot addon and every agent's hook. The rules are:
  - sync, never force;
  - settling files;
  - lock merging;
  - provenance;
  - claims and locks;
  - review requests and comments.
- **Rust (`app/src-tauri`)** runs `joinery team … --json` through the existing `cli.rs`
  runner, the way `settings.rs` already runs `team status`. On top of that it:
  - streams long operations (fetch, pull, push, lfs) as progress events;
  - watches `.git/refs`, `.git/FETCH_HEAD` and `.joinery/team/` to refresh the Team view;
  - schedules the background fetch;
  - reads git blobs for before/after (`diff.rs` already does `cat-file blob`).

  Rust never calls `git push` or `git merge` itself, so the rules live in one place.
- **Svelte (`app/src`)** has the Team tab, the sync bar, the graph feed, the teammates
  column, the shared-branch inspector, the scene resolver and the asset chooser. The asset
  chooser reuses the preview pane from ADR 0096.

## Work items, in order

Each item is one commit with its tests. Tests use local bare repositories in `tmp_path`,
never the network (pattern: `tests/test_team.py`, `tests/test_team_activity.py`).

1. **`team activity --json`** (Python). **Done** as a prototype: `joinery/team_activity.py`
   and `tests/test_team_activity.py` (7 tests). It reports state, ahead/behind, branches
   with tip author/time, change titles, files, overlaps, and people. Remaining: an
   `offline` state from `state.json`'s last `fetch_error`, and the lock and claim lists in
   the same payload.
2. **Commit trailers** (Python, `timeline.message_for`): `Joinery-Change: <txid>` and
   `Joinery-Tools: blender, krita`. These amend ADR 0034. `team_activity` already reads
   `Joinery-Change`.
3. **Team tab, read-only** (Svelte + Rust):
   - the Team tab (only when `team activity` reports a remote; otherwise "Share with a team…" in the project menu and Settings → Sharing), the sync bar (state words, Fetch), the graph feed from item 1, and the
     teammates column;
   - a Rust `team_activity` command, a refs watcher and the background fetch (every 5 min
     while focused, never on battery saver);
   - graph layout: lanes assigned newest-first, forks curving into the parent lane, merges
     curving out. This is pure TypeScript with unit tests.
4. **Pull and Push in the app** (Rust streaming + existing `team pull|push`): progress
   events, the overlap forecast before Pull, the `Pull first, then push` state, and auth
   errors that point at git's own credential setup. Add a test asserting that no code
   path passes `--force`, `--force-with-lease` or `+refspec`.
5. **Start a branch / switch branch** (Python `team branch start|switch`, guarded by
   `ProjectLease` and pending changes; Svelte chat menu and branch picker). Also
   `[team] branch_per_chat` (default `false`).
6. **Review requests and comments** (Python `team_reviews.py`):
   - `team share` (push branch + request), `team reviews --json`, `team comment`;
   - JSON on `joinery-reviews` via plumbing, reusing the claims writer (factor out
     `_write_side_branch` from `team.py`);
   - tests: two clones racing on comments; a request survives the branch gaining commits.
7. **Shared-branch inspector** (Svelte + Python):
   - `team preview <branch> --json`: `git merge-tree --write-tree` forecast, files, before
     and after pictures, and the author's checks from the request;
   - an optional "Run checks here" in a throwaway worktree;
   - Accept into main = `team accept-branch <branch>`, which reuses `_merge`/`_settle`.
8. **Scene merge** (Python `scene_merge.py`):
   - parser and writer for `.tscn`/`.tres`, round-trip tested on the testbed's scenes;
   - three-way merge per node, resource and connection;
   - id collision renumbering;
   - a Godot `--check-only` load of the result in the scene tests.

   Wire it into `team._settle`, and stage `kind: "scene"` reviews.
9. **Scene resolver UI** (Svelte): node tree, property table, Yours / Mira's / Mix, two
   pictures (captured by the native check worker), and Journeyman's suggestion as text
   only.
10. **Git merge drivers** (Python `joinery merge-driver scene|lock`; `team connect` writes
    the local `.git/config` and the `.gitattributes` lines). Tests: plain
    `git merge` with the driver configured; and without it, falling back to the text
    merge.
11a. **Journeyman settles conflicts** (Python, item 11b depends on it):
    - after `_merge`, start a settle task through the chat host with the typed
      `team_conflicts` tool (base, mine and theirs per open item, plus titles, requests and
      recipes);
    - per-kind checks: tests or compile for code, Godot load for scenes, provenance gate;
      replay through `recipe.py` for binaries;
    - the result is one pending FileTransaction with `team.json` `{kind: "settle", files:
      [{path, kind, outcome: keep-mine|keep-theirs|replayed|merged, reason}]}`;
    - shared hook: deny `git commit|merge|push|reset` to agents;
    - push refuses while a settle change is pending;
    - tests: a fake agent that returns fixed picks; a failing check is surfaced; no agent
      means manual fallback; and the hook denial.
11b. **"Journeyman resolved this" in the app** (Svelte): the settle change in Team and in
    Review, Yours / Theirs / Result pictures per file, reasons, checks, and Accept /
    Discard / Resolve myself. While being made it shows per-file progress and "Stop and
    resolve myself".
11. **Asset chooser UI** (Svelte): the preview pane for both versions, Use theirs / Keep
    mine / Open both. The Python side already exists (0071 `kind: "conflict"`). Add
    `team open-both <txid>`.
12. **LFS lock hints** (Python):
    - probe support, `team locks --json` cached on fetch;
    - gateway refusal on another person's lock;
    - `[team] lock_binaries` (default `ask`): ask, lock and unlock around a change.

    Tests use a fake `git-lfs` on PATH that answers `locks --json`, since a real lock
    server would need the network.
13. **Policy change notices** (Python, after Pull): flag changes to agent wiring or
    `.joinery/rules/`. Add a `joinery check all` test that a pulled weakening still fails.
14. **Addon parity** (GDScript, degraded): the addon keeps its Timeline Pull and Push. It
    shows "Shared for review" rows in Review, using `team reviews --json`. No graph.

## Decided by the user (2026-11-30)

- Verbs: Pull / Push / Fetch. Taking a shared branch: "Accept into main".
- Branch per chat is opt-in (item 5): `[team] branch_per_chat = false` by default; a chat chooses "Work on a branch".
- LFS locks ask each time (item 12): `[team] lock_binaries = "ask"` by default.
- The Team tab shows only once the project has a remote (item 3). Before that, "Share with a team…" in the project menu and Settings → Sharing opens the add-a-remote dialog (`team connect`).
