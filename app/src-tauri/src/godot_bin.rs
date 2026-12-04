//! Which Godot editor binary opens and plays a project.
//!
//! In this order (joinery/distribution.py `editor_choice` follows the same):
//! 1. `JOINERY_GODOT_BIN`;
//! 2. the path set in Settings › Advanced › Godot editor (`editor.json` in the
//!    app's config folder, shared with the CLI);
//! 3. the install's own built editor (`bin/`, `godot_patches/godot-src/bin/`);
//! 4. the editor bundled with a release (`Joinery.app/Contents/MacOS/Godot`);
//! 5. another Joinery install's built editor: an install beside this one
//!    (`~/joinery*`, a worktree's main tree) or in `/Applications` — run from
//!    where it is, never changed;
//! 6. a stock Godot 4.7 found by the system (LaunchServices on macOS, PATH
//!    elsewhere), with a warning: Joinery's editor patches are missing there.

use std::path::{Path, PathBuf};
use std::process::Command;

use serde::{Deserialize, Serialize};

use crate::error::AppError;

/// Where the chosen editor came from.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Source {
    Env,
    Setting,
    Install,
    Bundled,
    OtherInstall,
    Stock,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Choice {
    pub path: PathBuf,
    pub source: Source,
    /// Said to the user when the editor works but isn't Joinery's own ("" otherwise).
    pub warning: String,
}

pub const STOCK_WARNING: &str = "Using a stock Godot 4.7: Joinery's editor patches are missing, so the Journeyman sidebar and the review panels won't be there. Build the Joinery editor (godot_patches/fork.sh build) or pick it in Settings › Advanced › Godot editor.";

/// The editor the app would use for an install at `root`, and why.
pub fn choose(root: &Path) -> Result<Choice, AppError> {
    let env = std::env::var_os("JOINERY_GODOT_BIN").filter(|v| !v.is_empty()).map(PathBuf::from);
    let home = std::env::var_os("HOME").map(PathBuf::from);
    choose_from(root, &Inputs { env, setting: setting_path(), siblings: true, home, stock: stock_godot })
}

/// The editor for "Open in Godot": respects `JOINERY_GODOT_BIN` and the user's explicit
/// Settings override, then prefers normal stock Godot (e.g. `/Applications/Godot*.app`)
/// over a Joinery-forked editor binary, falling back to `choose` if no stock Godot is installed.
pub fn choose_external(root: &Path) -> Result<Choice, AppError> {
    let env = std::env::var_os("JOINERY_GODOT_BIN").filter(|v| !v.is_empty()).map(PathBuf::from);
    if let Some(bin) = env.as_deref().and_then(runnable) {
        return Ok(Choice { path: bin, source: Source::Env, warning: String::new() });
    }
    if let Some(bin) = setting_path().as_deref().and_then(runnable) {
        return Ok(Choice { path: bin, source: Source::Setting, warning: String::new() });
    }
    if let Some(bin) = stock_godot() {
        return Ok(Choice { path: bin, source: Source::Stock, warning: String::new() });
    }
    choose(root)
}

/// What `choose` looks at, so tests can hand in their own.
pub struct Inputs {
    pub env: Option<PathBuf>,
    pub setting: Option<PathBuf>,
    /// Look for other installs beside `root` and in /Applications.
    pub siblings: bool,
    /// The home folder, also searched for `joinery*` installs.
    pub home: Option<PathBuf>,
    pub stock: fn() -> Option<PathBuf>,
}

pub fn choose_from(root: &Path, inputs: &Inputs) -> Result<Choice, AppError> {
    let pick = |path: PathBuf, source: Source| Choice { path, source, warning: String::new() };
    if let Some(bin) = inputs.env.as_deref().and_then(runnable) {
        return Ok(pick(bin, Source::Env));
    }
    if let Some(bin) = inputs.setting.as_deref().and_then(runnable) {
        let stock = !is_joinery_editor(&bin);
        return Ok(Choice { warning: if stock { STOCK_WARNING.into() } else { String::new() }, ..pick(bin, Source::Setting) });
    }
    if let Some(bin) = built_in(root) {
        return Ok(pick(bin, Source::Install));
    }
    if let Some(bin) = bundled(root) {
        return Ok(pick(bin, Source::Bundled));
    }
    if inputs.siblings {
        for other in other_installs(root, inputs.home.as_deref()) {
            if let Some(bin) = built_in(&other).or_else(|| bundled(&other)) {
                return Ok(pick(bin, Source::OtherInstall));
            }
        }
    }
    if let Some(bin) = (inputs.stock)() {
        return Ok(Choice { warning: STOCK_WARNING.into(), ..pick(bin, Source::Stock) });
    }
    Err(AppError::Project(
        "No Godot editor found. Build the Joinery editor with godot_patches/fork.sh build, or pick a Godot editor in Settings › Advanced › Godot editor.".into(),
    ))
}

/// An executable file, or a macOS `.app` bundle's executable.
pub fn runnable(path: &Path) -> Option<PathBuf> {
    if path.extension().is_some_and(|e| e == "app") && path.is_dir() {
        return bundle_executable(path);
    }
    (path.is_file() && executable(path)).then(|| path.canonicalize().unwrap_or_else(|_| path.to_path_buf()))
}

/// The executable a `.app` names in its Info.plist (CFBundleExecutable), else `Godot`.
fn bundle_executable(app: &Path) -> Option<PathBuf> {
    let plist = std::fs::read_to_string(app.join("Contents/Info.plist")).unwrap_or_default();
    let name = crate::app_icons::plist_string(&plist, "CFBundleExecutable").unwrap_or_else(|| "Godot".into());
    let exe = app.join("Contents/MacOS").join(name);
    (exe.is_file() && executable(&exe)).then_some(exe)
}

/// Joinery's own editor builds are named `godot.<platform>.editor.<arch>` or live in a Joinery.app.
pub fn is_joinery_editor(bin: &Path) -> bool {
    let name = bin.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    (name.starts_with("godot.") && name.contains(".editor.")) || bin.to_string_lossy().contains("Joinery.app/Contents/MacOS/")
}

/// The newest-named `godot.*.editor.*` in an install's `bin/` or the fork's build folder.
pub fn built_in(root: &Path) -> Option<PathBuf> {
    for folder in [root.join("bin"), root.join("godot_patches/godot-src/bin")] {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        let mut names: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                let name = p.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
                name.starts_with("godot.") && name.contains(".editor.") && !name.ends_with(".console.exe")
            })
            .collect();
        names.sort();
        if let Some(found) = names.into_iter().find(|p| p.is_file() && executable(p)) {
            return Some(found);
        }
    }
    None
}

/// A release's editor: the install sits in `Joinery.app/Contents/Resources/<root>`.
pub fn bundled(root: &Path) -> Option<PathBuf> {
    let parent = root.parent()?;
    if parent.file_name()? != "Resources" || parent.parent()?.file_name()? != "Contents" {
        return None;
    }
    let bin = parent.parent()?.join("MacOS/Godot");
    bin.is_file().then_some(bin)
}

/// Other Joinery installs: this worktree's main tree, `joinery*` folders beside
/// `root` and in the home folder, and a Joinery.app in /Applications.
pub fn other_installs(root: &Path, home: Option<&Path>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    let mut push = |p: PathBuf| {
        let p = p.canonicalize().unwrap_or(p);
        if p != root && !out.contains(&p) && p.join("joinery").is_dir() {
            out.push(p);
        }
    };
    // A git worktree's `.git` file names its main tree's git folder.
    if let Ok(text) = std::fs::read_to_string(root.join(".git")) {
        if let Some(dir) = text.trim().strip_prefix("gitdir:").map(|d| PathBuf::from(d.trim())) {
            // <main>/.git/worktrees/<name> → <main>
            if let Some(main) = dir.ancestors().nth(3) {
                push(main.to_path_buf());
            }
        }
    }
    let mut dirs: Vec<PathBuf> = Vec::new();
    if let Some(parent) = root.parent() {
        dirs.push(parent.to_path_buf());
    }
    if let Some(home) = home {
        dirs.push(home.to_path_buf());
    }
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        let mut found: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.is_dir() && p.file_name().is_some_and(|n| n.to_string_lossy().to_lowercase().starts_with("joinery")))
            .collect();
        found.sort();
        found.into_iter().for_each(&mut push);
    }
    push(PathBuf::from("/Applications/Joinery.app/Contents/Resources/joinery"));
    out
}

/// A stock Godot 4.7 the system knows: LaunchServices (bundle id org.godotengine.godot) on macOS, PATH elsewhere.
pub fn stock_godot() -> Option<PathBuf> {
    if cfg!(target_os = "macos") {
        let out = Command::new("/usr/bin/mdfind").arg("kMDItemCFBundleIdentifier == 'org.godotengine.godot'").output().ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let mut apps: Vec<PathBuf> = text
            .lines()
            .map(PathBuf::from)
            // The fork's own build templates aren't editors.
            .filter(|p| !p.to_string_lossy().contains("/godot-src/") && p.extension().is_some_and(|e| e == "app"))
            .filter(|p| godot_47(p))
            .collect();
        // /Applications first.
        apps.sort_by_key(|p| !p.starts_with("/Applications"));
        return apps.into_iter().find_map(|a| bundle_executable(&a));
    }
    for name in ["godot4", "godot"] {
        let path = std::env::var_os("PATH")?;
        if let Some(bin) = std::env::split_paths(&path).map(|d| d.join(name)).find(|p| p.is_file() && executable(p)) {
            return Some(bin);
        }
    }
    None
}

/// A Godot.app whose version is 4.7.x.
fn godot_47(app: &Path) -> bool {
    let plist = std::fs::read_to_string(app.join("Contents/Info.plist")).unwrap_or_default();
    crate::app_icons::plist_string(&plist, "CFBundleShortVersionString").is_some_and(|v| v == "4.7" || v.starts_with("4.7."))
}

#[cfg(unix)]
fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn executable(path: &Path) -> bool {
    path.is_file()
}

// ---------- the setting (Settings › Advanced › Godot editor) ----------

/// The app's config folder, shared with the CLI (joinery/distribution.py `config_dir`).
pub fn config_dir() -> Option<PathBuf> {
    if let Some(dir) = std::env::var_os("JOINERY_CONFIG_DIR").filter(|v| !v.is_empty()) {
        return Some(PathBuf::from(dir));
    }
    let home = PathBuf::from(std::env::var_os("HOME")?);
    if cfg!(target_os = "macos") {
        return Some(home.join("Library/Application Support/Joinery"));
    }
    let base = std::env::var_os("XDG_CONFIG_HOME").filter(|v| !v.is_empty()).map(PathBuf::from).unwrap_or_else(|| home.join(".config"));
    Some(base.join("joinery"))
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct EditorFile {
    #[serde(default)]
    godot_editor: String,
}

fn setting_file() -> Option<PathBuf> {
    config_dir().map(|d| d.join("editor.json"))
}

/// The path set in Settings, if any.
pub fn setting_path() -> Option<PathBuf> {
    let text = std::fs::read_to_string(setting_file()?).ok()?;
    let file: EditorFile = serde_json::from_str(&text).ok()?;
    Some(PathBuf::from(file.godot_editor)).filter(|p| !p.as_os_str().is_empty())
}

fn save_setting(path: &str) -> Result<(), AppError> {
    let file = setting_file().ok_or_else(|| AppError::Project("No folder for the app's settings.".into()))?;
    if let Some(dir) = file.parent() {
        std::fs::create_dir_all(dir).map_err(|e| AppError::Project(e.to_string()))?;
    }
    let text = serde_json::to_string_pretty(&EditorFile { godot_editor: path.to_owned() }).unwrap_or_default();
    std::fs::write(&file, text + "\n").map_err(|e| AppError::Project(e.to_string()))
}

#[derive(Debug, Serialize)]
pub struct EditorSetting {
    /// What the user set ("" for automatic).
    pub setting: String,
    /// The editor that would open the project now, or why none can.
    pub choice: Option<Choice>,
    pub error: String,
}

fn describe(root: &Path) -> EditorSetting {
    let setting = setting_path().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    match choose(root) {
        Ok(choice) => EditorSetting { setting, choice: Some(choice), error: String::new() },
        Err(e) => EditorSetting { setting, choice: None, error: e.to_string() },
    }
}

fn root_for(project: &str) -> PathBuf {
    let dir = (!project.is_empty()).then(|| PathBuf::from(project));
    crate::tools::repo_for(dir.as_deref().filter(|d| d.is_dir()), None).0
}

/// Settings › Advanced › Godot editor: what is set and what would be used.
#[tauri::command]
pub async fn godot_editor_setting(project: String) -> EditorSetting {
    let root = root_for(&project);
    tauri::async_runtime::spawn_blocking(move || describe(&root)).await.unwrap_or(EditorSetting { setting: String::new(), choice: None, error: "Couldn't look for the editor.".into() })
}

/// Set (or with "" clear) the Godot editor the app uses.
#[tauri::command]
pub async fn set_godot_editor(project: String, path: String) -> Result<EditorSetting, AppError> {
    let path = path.trim();
    if !path.is_empty() && runnable(Path::new(path)).is_none() {
        return Err(AppError::Project(format!("{path} isn't a program that can run. Pick the Godot editor itself (a Godot .app, or a godot.*.editor.* file).")));
    }
    save_setting(path)?;
    Ok(godot_editor_setting(project).await)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn exe(path: &Path) {
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
        }
    }
    fn none() -> Option<PathBuf> {
        None
    }
    fn inputs(env: Option<PathBuf>, setting: Option<PathBuf>) -> Inputs {
        Inputs { env, setting, siblings: false, home: None, stock: none }
    }

    #[test]
    fn the_order_is_env_setting_install_bundled() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("joinery");
        std::fs::create_dir_all(root.join("joinery")).unwrap();
        // Nothing: a clear error naming the setting.
        let err = choose_from(&root, &inputs(None, None)).unwrap_err().to_string();
        assert!(err.contains("Settings › Advanced › Godot editor"), "{err}");
        let built = root.join("godot_patches/godot-src/bin/godot.macos.editor.arm64");
        exe(&built);
        let c = choose_from(&root, &inputs(None, None)).unwrap();
        assert_eq!((c.source, c.path.clone()), (Source::Install, built.clone()));
        assert!(c.warning.is_empty());
        let mine = d.path().join("custom/godot.linuxbsd.editor.x86_64");
        exe(&mine);
        let c = choose_from(&root, &inputs(None, Some(mine.clone()))).unwrap();
        assert_eq!(c.source, Source::Setting);
        assert!(c.warning.is_empty());
        let env = d.path().join("env/Godot");
        exe(&env);
        assert_eq!(choose_from(&root, &inputs(Some(env.clone()), Some(mine))).unwrap().source, Source::Env);
        // A setting that no longer exists is passed over.
        assert_eq!(choose_from(&root, &inputs(None, Some(d.path().join("gone")))).unwrap().source, Source::Install);
    }

    #[test]
    fn a_setting_that_is_stock_godot_warns() {
        let d = tempfile::tempdir().unwrap();
        let app = d.path().join("Godot.app");
        std::fs::create_dir_all(app.join("Contents")).unwrap();
        std::fs::write(app.join("Contents/Info.plist"), "<plist><dict><key>CFBundleExecutable</key><string>Godot</string></dict></plist>").unwrap();
        exe(&app.join("Contents/MacOS/Godot"));
        let c = choose_from(d.path(), &inputs(None, Some(app))).unwrap();
        assert_eq!(c.source, Source::Setting);
        assert!(c.path.ends_with("Contents/MacOS/Godot"));
        assert_eq!(c.warning, STOCK_WARNING);
    }

    #[test]
    fn another_install_beside_this_one_then_stock_godot() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("joinery-rs");
        std::fs::create_dir_all(root.join("joinery")).unwrap();
        let other = d.path().join("joinery");
        std::fs::create_dir_all(other.join("joinery")).unwrap();
        let theirs = other.join("godot_patches/godot-src/bin/godot.macos.editor.arm64");
        exe(&theirs);
        let all = Inputs { env: None, setting: None, siblings: true, home: None, stock: none };
        let c = choose_from(&root, &all).unwrap();
        assert_eq!(c.source, Source::OtherInstall);
        assert_eq!(c.path.canonicalize().unwrap(), theirs.canonicalize().unwrap());
        // Without it, the stock editor, with its warning.
        std::fs::remove_file(&theirs).unwrap();
        fn stock() -> Option<PathBuf> {
            Some(PathBuf::from("/Applications/Godot.app/Contents/MacOS/Godot"))
        }
        let c = choose_from(&root, &Inputs { stock, ..all }).unwrap();
        assert_eq!(c.source, Source::Stock);
        assert_eq!(c.warning, STOCK_WARNING);
    }

    #[test]
    fn a_worktree_finds_its_main_tree() {
        let d = tempfile::tempdir().unwrap();
        let main = d.path().join("src/joinery");
        std::fs::create_dir_all(main.join(".git/worktrees/rs")).unwrap();
        std::fs::create_dir_all(main.join("joinery")).unwrap();
        let wt = d.path().join("elsewhere/rs");
        std::fs::create_dir_all(wt.join("joinery")).unwrap();
        std::fs::write(wt.join(".git"), format!("gitdir: {}\n", main.join(".git/worktrees/rs").display())).unwrap();
        let found = other_installs(&wt, None);
        assert_eq!(found.first().unwrap(), &main.canonicalize().unwrap());
    }

    #[test]
    fn a_release_bundle_has_its_editor() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("Joinery.app/Contents/Resources/joinery");
        std::fs::create_dir_all(&root).unwrap();
        exe(&d.path().join("Joinery.app/Contents/MacOS/Godot"));
        assert_eq!(choose_from(&root, &inputs(None, None)).unwrap().source, Source::Bundled);
    }
}
