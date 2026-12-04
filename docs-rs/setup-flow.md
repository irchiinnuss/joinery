# The start flow in the app

The app's start flow is a port of the Godot fork's project manager (`godot_patches`
0009, 0012–0018, 0020, 0024–0026, 0035–0038, 0042) and the addon's connect screen
(`godot_addon/joinery/agent_connect.gd`, `api_connection_form.gd`). It shows the same
steps in the same order, with the same wording, and calls the same `joinery` commands.

## Where each screen went

| Godot / addon | App | Commands (both) |
|---|---|---|
| Connect an agent (`agent_connect.gd`), shown first, before any project | `app/src/start/ConnectScreen.svelte` | `connect status` (polled every 3 s), `connect login --agent <id>` |
| API key page (`api_connection_form.gd`) | `app/src/start/ApiKeyForm.svelte` | `connect configure` (one JSON line on stdin, so the key never goes on argv), `connect use-key --agent <id>` |
| Auto-continue for an agent that's already ready; "Change agent…" turns it off | `store.svelte.ts` `connected()` / `changeAgent()` (the chosen agent is kept like EditorSettings `joinery/agent`) | — |
| Projects list: wordmark header, agent chip menu ("Change agent…", "Check for updates") | `ProjectsScreen.svelte`, `AgentChip.svelte` | `update --check --force --json` |
| Empty state: "Make your first game", three starting-point pictures, "New project", "Open…" | `ProjectsScreen.svelte` | — |
| Top bar: Create (⌘N), Open existing project (⌘I), Open (needs a selection), Filter projects | `ProjectsScreen.svelte` | — |
| Row menu: Open in Editor, Show in File Manager, Copy Path, Remove from Project List (asks first; deletes no files) | `ProjectsScreen.svelte` | — |
| Import Existing Project (file picker, then the dialog: Project Path, Browse, status, Edit Now, Import) | `ImportDialog.svelte` | Rust `import_check` (same messages) |
| New project wizard, "Step N of M" with a dot stepper | `NewProjectWizard.svelte`, `lib/wizard-state.svelte.ts`, `lib/wizard.ts` | catalogue: `blueprints --json`, `tools --json`, `bible --project <home> --questions`, `brief --project <home> --questions` |
| Step 1 "What are you making?": Name, Folder (Saved in · Change…), starting-point cards, message line, one-sentence pitch, Advanced → Renderer | same | Rust `check_new_project_folder` (the project manager's folder rules and messages) |
| Catalogue failure banners and "Create plain project" | same | Rust `create_plain_project` (stock project.godot with `joinery/setup_pending=true`) |
| Step 2 "Features and apps": feature switches with "Adds: …", requires/conflicts notes, Steam app ID and its three errors, "Players connect through", Apps summary, readiness, Docker row with "Check again", grouped app list, Advanced connectors with "Use my own…" (Command / Arguments), "Keep older versions" | same | `tools --json` again for "Check again" |
| Step 3 "The look" (Optional): reference images with "What to take", palette with "Pick from references", Look and sound, Game brief with design documents, "Answer N short questions", Starting rules, footer summary | same | — |
| Creating page: six rows, progress bar, warnings, error banner with Details, "Try again" resumes from the failed step, "Your project is ready" + "Open project" on a warning | same | Rust `create_project`, which runs the wizard's own sequence: write project.godot/icon/.editorconfig → copy the addon → git metadata → `game apply --project P --blueprint B --no-addon --features=<…> [--steam-app-id N] [--connect …] --history H` (JSON lines; a failed line is the step's warning) → `setup --project P --tools … --custom-mcps-file F` → `brief` → `bible`, with the same answer files |

Both the wizard and the connect screen use the same argv forms as the originals: the
wizard runs `uv run --project <home> joinery …`, and the connect screen runs
`uv run --frozen --quiet --project <home> joinery …`. The app's tests cover every step
(`app/tests/e2e/start.spec.ts`). `app/src-tauri/tests/real_backend.rs` creates a real
project through the wizard's steps and then accepts, discards and reverts changes in it.

## Gaps

- **Projects list source.** Godot keeps its list in `projects.cfg`. The app keeps its own
  list, and existing Godot lists aren't imported yet. Rows show a placeholder instead of
  the project icon, and favourites, tags and version warnings aren't shown. The row menu
  doesn't have Verbose/Recovery Mode, Run Project, Rename, Manage Tags or Duplicate.
- **Open.** Opening a project opens it in the app, not in a separate Godot editor. The
  editor isn't docked yet; see `embedding.md`.
- **Import from .zip.** Not supported yet: the dialog says so, and there's no "Create
  Folder" for a zip.
- **Wizard folder default.** The default folder is `~/Documents`, else `~`. Godot uses its
  `filesystem/directories/default_project_path` setting instead. The folder name always
  uses Godot 4.7's default kebab-case; the naming-convention setting isn't read.
- **Renderer.** All three renderers can be chosen. The app doesn't check the GPU, so it
  never shows "This computer's graphics can't run it."
- **Drag and drop.** You can't drag reference images or documents onto the wizard yet.
  "Drop images" and "Add documents…" open file pickers.
- **Starting points without a picture.** The app shows the dimension ("2D", "3D") where
  Godot draws a greybox sketch.
- **Motion.** On "Connected", the check-mark pulse is a short delay instead of an animation.
- **Updates.** "Check for updates" reports the result in a toast. The update dialog's
  install and restart aren't ported.
- **Shell characters.** Paths containing `"`, `$`, a backtick or `\` are still refused
  (with the same message) to match Godot, even though the app passes argv straight to
  the process, without a shell.
