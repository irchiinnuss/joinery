# Releasing the desktop app

From 1.0.0 a release archive carries the desktop app (Tauri, `app/` and `rs/`)
next to the patched Godot editor and the Python backend. The pipeline is the
existing one (`.github/workflows/release.yml`, ADR 0083) with the app added to
each step; nothing about tags, Sigstore or the updater changed.

## What a tag runs

`v1.0.0` (or a push to a `release/**` branch, which runs the same gates without
publishing):

1. **version** (Linux, minutes): the tag must equal `pyproject.toml`'s version,
   and `release/app_version.py --check` requires the same version in
   `app/package.json`, `app/package-lock.json`, `app/src-tauri/tauri.conf.json`,
   `rs/Cargo.toml` (`[workspace.package]`) and `rs/Cargo.lock`. Release notes
   must exist in `docs/releases/<version>.md`.
2. **checks** (`ci.yml`, three systems): the Python suite as before, plus the
   **app** job on Linux: `npm ci`, `npm run tokens:check`, `npm run build`,
   `npx playwright test --ignore-snapshots` (Chromium), `cargo clippy --workspace
   --all-targets --locked -- -D warnings` and `cargo test --workspace --locked`.
3. **native** (`native.yml`, three systems): the patched editor build and every
   editor gate as before. Then, once those have passed, **Build the desktop
   app** runs `npm ci && npm run build:app` in `app/`, which is `npm run build`
   followed by `cargo build --profile release-app --locked -p joinery-app
   --features tauri/custom-protocol` (pages embedded in the binary; without the
   feature the binary would load them from the Vite dev server). `joinery package
   --desktop --app rs/target/release-app/joinery-app[.exe]` puts it in the
   archive and `release/verify_bundle.py --require-app --start-app` checks it
   from a clean extraction (Linux under `xvfb-run`).
4. **signing / macos-sign / windows-sign** (tags, only when the accounts exist):
   on macOS `release/platform_sign.py macos` signs `Contents/MacOS/joinery-app`
   (hardened runtime, no entitlements) before sealing `Joinery.app`, then
   notarizes and staples as before. On Windows `bin\joinery-app.exe` is signed
   with the editor executables (Azure Trusted Signing or signtool) and the job
   fails if the app is missing.
5. **publish** (tags): the candidate set check also requires every archive's
   manifest to name the app (`release/app_version.py --bundles`), then Sigstore,
   build provenance and the GitHub release, unchanged.

The Rust build adds about ten minutes per system to the native job, built last so
a failed editor gate costs none of it, and reuses `rs/target` through a cache
keyed on `rs/Cargo.lock`. A hand-started `native.yml` can skip it with
`-f app=false`; such an archive has no app and its launcher behaves as before 1.0.
Quick runs (a push to `main`, a pull request) add only the Linux **app** job.

## Archive layout

| | macOS (`.zip`) | Linux (`.tar.gz`) | Windows (`.zip`) |
|---|---|---|---|
| Launcher (double-click) | `Joinery.app/Contents/MacOS/Joinery` | `joinery/Joinery` | `joinery/Joinery.cmd` |
| Desktop app | `Joinery.app/Contents/MacOS/joinery-app` | `joinery/bin/joinery-app` | `joinery/bin/joinery-app.exe` |
| Godot editor | `Joinery.app/Contents/MacOS/Godot` | `joinery/bin/godot.linuxbsd.editor.x86_64` | `joinery/bin/godot.windows.editor.x86_64.exe` |
| Python backend + `uv.lock` | `Joinery.app/Contents/Resources/joinery/` | `joinery/` | `joinery/` |

`manifest.json` gains an `app` key naming the app's member. The app's sources
(`app/`, `rs/`) are not in the archive; the binary is.

## The launcher

The launcher sets `JOINERY_HOME` to the bundled backend, puts uv's environment in
the user's cache (`UV_PROJECT_ENVIRONMENT`, never inside the signed bundle) and
then:

- no arguments, or a path (a project, as the Linux `.desktop` file passes): opens
  the desktop app;
- `--editor`: the Godot-first launch from before 1.0 (`--project-manager`, or the
  given arguments, so the updater's `--editor --path <project>` relaunch still
  works);
- any other option (`--version`, `--path …`): goes to the editor, as before.

`joinery launch` does the same from the CLI: the app by default, `joinery launch
--editor` for the editor first. Without a built app both fall back to the editor.

## Needed in the app's source (not done here)

The pipeline leaves `app/src` and `app/src-tauri/src` alone. Two small changes are
needed there before the bundle works away from the build machine:

1. **The bundled backend for unwired projects.** `tools::build_tree()` returns
   `env!("CARGO_MANIFEST_DIR")/../..`, the CI runner's checkout, which does not
   exist on a user's machine. `setup::home()` already prefers `JOINERY_HOME`, but
   `repo_for()` falls back to `build_tree()` for a project with no wiring.
   Suggested: `build_tree()` returns `JOINERY_HOME` when it is set (the launcher
   always sets it), else the compile-time path.
2. **`--version`.** The app has no command-line flags, so `verify_bundle.py
   --start-app` runs `joinery-app --version`, and today that opens the start
   window, which the check counts as started after 20 s and then closes. A
   `--version` that prints `joinery-app <CARGO_PKG_VERSION>` and exits before
   `tauri::Builder` would make the check fast and windowless; `verify_bundle.py`
   already accepts that answer when it contains the package version.

## Locally

```sh
cd app && npm ci && npm run build:app        # rs/target/release-app/joinery-app
uv run joinery package --desktop --binary <godot editor> --app rs/target/release-app/joinery-app \
  --notifier <JoineryNotifier.app> --output out/Joinery-1.0.0-macos-arm64.zip
uv run python release/verify_bundle.py out/Joinery-1.0.0-macos-arm64.zip --require-app
```

Leave out `--start-app` locally: it opens a window.
