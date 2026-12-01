# Export: how Godot does it, and what the app needs

Checked on this Mac on 2026-12-01 against the editor the app resolves
(`~/joinery/godot_patches/godot-src/bin/godot.macos.editor.arm64`,
`--version` → `4.7.2.stable.custom_build.ba6e08c89`) and a scratch project.
Yard Day was only read.

## What Godot's Export dialog offers

- A list of **presets** (add per platform, duplicate, remove, rename, "Runnable").
- Per preset: export path, **Resources** (export all / selected scenes / selected
  resources / all but selected / as dedicated server, plus include and exclude
  glob filters), **Features** (custom feature tags), **Encryption**, **Scripts**
  (text, binary tokens, compressed), **Patches**, and the platform's **Options**.
- Buttons: Export project… (with a "Export with debug" tick), Export PCK/ZIP…,
  Export all… (debug or release), and Manage export templates.
- Errors and missing requirements show as red text under the preset.

## `export_presets.cfg`

A Godot `ConfigFile` at the project root.

- `[preset.N]`: `name`, `platform` ("macOS", "Linux", "Windows Desktop", "Web",
  "Android", "iOS"), `runnable`, `dedicated_server`, `custom_features`,
  `export_filter` (`all_resources`, `scenes`, `resources`, `exclude`,
  `customized`), `include_filter`, `exclude_filter`, `export_path` (relative to
  the project), `patches`, encryption keys, `seed`, `script_export_mode`.
- `[preset.N.options]`: the platform's own keys (`binary_format/architecture`,
  `codesign/*`, `application/*`, `custom_template/debug|release`, …).
- Numbers must be contiguous from 0: Godot stops at the first gap.
- Values are Godot variants: strings can span lines (deploy scripts do), and
  there are `PackedStringArray(...)` values. Keys can be quoted.
- A preset with a missing or empty `.options` section still loads; Godot prints
  `Cannot get keys from nonexistent section` and uses defaults.
- Headless export does not rewrite the file. The editor rewrites it whenever the
  Export dialog changes something, filling every option with its default.
- Godot's docs suggest keeping it out of git when it holds secrets (keystore
  passwords live in `.godot/export_credentials.cfg` since 4.x, which is ignored).

Yard Day has the file: two presets, "Linux Dedicated Server" (Linux, excludes
`tests/*`) and "Windows Desktop" (excludes the Joinery addon, recipes, design,
tests), plus a `[runnable_presets]` section. Its `.gitignore` ignores `out/`,
not `build/`. Its Windows preset's `export_path` is a placeholder name that
should be changed before anyone shares a build.

## Export templates

The engine without the editor, one set per platform; a release or debug export
copies the game into one.

| System | Folder |
|---|---|
| macOS | `~/Library/Application Support/Godot/export_templates/<version>/` |
| Linux | `${XDG_DATA_HOME:-~/.local/share}/godot/export_templates/<version>/` |
| Windows | `%APPDATA%\Godot\export_templates\<version>\` |
| Self-contained editor (`_sc_` or `._sc_` beside it) | `editor_data/export_templates/<version>/` beside the editor |

- `<version>` is the editor's number and status, plus `.mono` for the C# build:
  `4.7.2.stable`. It must match exactly; a custom build's hash is not part of it.
- Files: `macos.zip`, `ios.zip`, `linux_{debug,release}.<arch>`,
  `windows_{debug,release}_<arch>.exe`, `web[_dlink][_nothreads]_{debug,release}.zip`,
  `android_{debug,release}.apk`, `android_source.zip` (Gradle builds),
  and `version.txt`.
- A preset's `custom_template/debug|release` replaces the installed one.
- They come as one `.tpz` (a zip with a `templates/` folder, about 1 GB), from
  the editor's Manage export templates or godotengine.org.
- Missing: the export exits 1 and prints
  `No export template found at the expected path:` and the path, once per file.
- `--export-pack` needs none.

**Joinery's editor is a custom build.** The stock 4.7.2 templates are the stock
engine: a game exported with them runs without Joinery's engine patches. That is
right if the patches are editor-only; if any change the runtime, Joinery has to
build and ship its own templates. To be decided.

## Command line

```
godot --headless --path <project> --export-release <preset> <path>
                                  --export-debug   <preset> <path>
                                  --export-pack    <preset> <path>   (.pck or .zip)
                                  --export-patch   <preset> <path>  --patches <list>
      --install-android-build-template   (with an Android export)
```

- `<path>` is absolute or relative to the project and names the file; its folder
  must exist.
- `--headless` already means `--display-driver headless --audio-driver Dummy`.
- It imports first, then exports. Progress goes to stdout as
  `[  16% ] savepack | Storing File: res://…` and `[ DONE ] savepack`; errors to
  stderr as `ERROR: …` followed by an `at: file.cpp:123` line.
- Exit codes seen here: 0 for a pack; 1 for missing templates, an unknown preset
  ("Invalid export preset name") and a configuration error. Older 4.x versions
  returned 0 on some failures, so the app also checks that the build was written
  and that Godot did not say `Project export for preset … failed.`
- A pack of the scratch project took about 2.5 s.

## Per platform

| Platform | Output | Needs |
|---|---|---|
| macOS | `.zip`, `.app`, `.dmg` (on a Mac) | arm64 or universal needs "Import ETC2 ASTC" on in the project settings (seen here as a configuration error). Signing is ad-hoc by default; a Developer ID and notarisation (Xcode's `notarytool` or `rcodesign`) are needed for a build that opens without a warning on other Macs. |
| Linux | binary + `.pck` (or embedded) | Nothing. Architecture by option. |
| Windows | `.exe` + `.pck` | Nothing to run. The icon and file details need `rcedit` (and Wine off Windows); signing needs `osslsigncode` or `signtool`. Paths are in Godot's Editor Settings. |
| Web | `index.html` + `.js`, `.wasm`, `.pck` | Must be served over HTTP, not opened as a file. The threads variant needs cross-origin isolation headers. |
| Android | `.apk` / `.aab` | Java (OpenJDK 17), the Android SDK, a debug keystore, and for release a release keystore; `.aab` needs a Gradle build. Paths are in Editor Settings. |
| iOS | Xcode project (+ `.ipa`) | A Mac with Xcode, a team id and a bundle identifier. |

## On this Mac

- Templates: the folder `export_templates/4.7.2.stable/` exists and is **empty**.
  No platform can be exported as a release or debug build. Packs work.
- Not installed or not set in Godot's Editor Settings: `rcedit`, Wine, the
  Android SDK, a Java path, a keystore, `rcodesign`.
- Present: `/usr/bin/xcodebuild`, `/usr/bin/codesign`, `/usr/bin/java`.
- Playwright's Chromium was already installed; nothing was downloaded.

## What the backend does (app/src-tauri)

- `export_presets.rs` keeps the file as text and changes only the lines it is
  asked to: add, duplicate, remove (renumbering the rest), set a key. A hash from
  the last read guards against overwriting what Godot wrote meanwhile.
- `export.rs` finds the templates the editor's version needs (per platform and
  per preset), reads what each platform still needs from Godot's Editor Settings,
  runs exports one after another with `--headless --audio-driver Dummy` and
  `JOINERY_BACKGROUND=1`, streams lines and progress as events, cancels the
  exporter and what it started, and reports the build, its size and time.
- A build folder the app makes inside the project gets a `.gdignore` and a
  `.gitignore`, so neither Godot nor git picks the build up. A folder that was
  already there is left alone.

## Changes or plain edits?

**Recommendation: a plain user edit, recorded like a file saved in the Files
view — not a change to accept or discard.**

- DESIGN.md already says it for files: "a save is the user's own change …
  accepted at once because the user made it, on the Timeline and revertible".
  A preset is the same thing: the user typed it.
- Accept/Discard is for work Journeyman did. Asking the user to accept their own
  output folder would be noise.
- So the UI should send the new text through `joinery edit save` (as
  `files_save` does) once per edit session, not per keystroke: one Timeline entry
  "You edited export_presets.cfg". `export_presets_apply` does this now.
- `joinery edit save --create` makes the first file (`joinery/user_edit.py`).
- Agents keep changing the file only as reviewed changes.
- Builds are never changes or assets: they are output, with no `joinery.lock`
  entry.

## As built (version A, the Export tab)

- Export is the eighth tab, after Team (⌘8; ⌘9 stays the last tab). No right pane.
  ⌘K has "Export…", "Export all" and, while one runs, "Stop the export".
- Preset changes go through `joinery edit save` (one "You edited
  export_presets.cfg" per change, on the Timeline). `--create` was added there for
  the first preset; a project wired to an older Joinery gets the first file
  written directly.
- Templates: "Install from file…" takes a `.tpz` the user picks, checks every
  name is `templates/<file>` and that its `version.txt` is exactly the editor's
  version, and unpacks with the system's `unzip`. "Show folder" opens the folder.
  Nothing is downloaded.
- A cancelled export removes the files that run created; files that were already
  in the folder stay.
- macOS presets warn when "Import ETC2 ASTC" is off; "Turn on" writes
  `project.godot` as a recorded user edit.
- "Chosen scenes" and "Chosen resources" write Godot's `export_files` list.

### Engine patches and stock templates

Of the 44 patches in `godot_patches/patches`, six touch files that are also
compiled into export templates:

| Patch | What | In an exported game |
|---|---|---|
| 0010 fix(windows): initialize WGL before pixel formats | OpenGL start-up order on Windows | A general fix; stock templates lack it |
| 0011 fix(windows): treat broken output pipes as EOF | Process pipes on Windows | A general fix; stock templates lack it |
| 0044 fix(unix): keep piped process ends out of later children | `OS.execute_with_pipe` on Unix | A general fix; stock templates lack it |
| 0021 test(platform): keep test editors in the background | Only with `JOINERY_BACKGROUND=1` | No effect |
| 0022 test(windows): trace fail-fast exits | Only with `JOINERY_CRASH_TRACE=1` | No effect |
| 0027 feat(editor): wear Joinery's icon | Editor icon and splash; games keep Godot's | No effect |

So stock 4.7.2 templates fit and behave as stock Godot. Three general fixes are
missing from them; the templates notice says so. Building Joinery's own templates
would only be needed to carry those three.
