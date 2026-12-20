//! Play: run the game from the app.
//!
//! The Joinery editor plays a game through its run bar (patch 0032: Play, with
//! a menu for this scene, another scene and Movie Maker), so the debugger and
//! the addon's `played_watch.gd` hear it. The app has no editor peer yet
//! (`editor_link` is a stub), so it can't ask an open editor to play. It runs
//! the game itself instead: the project's own engine binary — resolved the way
//! the CLI does (joinery/distribution.py `engine_binary`) — on
//! `--path P [res://scene.tscn]`, as a child process the app owns. No audio or
//! background flags: this is the user's own play. Without the editor's
//! debugger, a play from here isn't recorded as "played" by `played_watch`.
//!
//! One game runs at a time; Play again restarts it. Its stdout and stderr are
//! kept (the last lines) for the "View log" sheet when it crashes, and its end
//! is sent to the UI as `play://exit`.

use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter, Runtime};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::sync::oneshot;

use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::repo_for;

/// The event the UI listens for when a game ends.
pub const EXIT_EVENT: &str = "play://exit";
/// The event emitted for each live stdout/stderr line while the game runs.
pub const LOG_EVENT: &str = "play://log";
/// The most output lines kept for the log sheet.
const LOG_LINES: usize = 400;
/// Folders that hold no scenes of the game's own.
const SKIP_DIRS: &[&str] = &[".godot", ".joinery", "addons", ".git", "node_modules"];

/// The engine binary the CLI would run for the install at `root`
/// (joinery/distribution.py `engine_binary`): `JOINERY_GODOT_BIN` when it is a
/// file, the binary in a macOS bundle the install sits in, else the newest-named
/// `godot.*.editor.*` in `root/bin` or the fork's build folder.
pub fn engine_binary(root: &Path, override_bin: Option<&Path>) -> Result<PathBuf, AppError> {
    if let Some(bin) = override_bin.filter(|b| b.is_file()) {
        return Ok(bin.canonicalize().unwrap_or_else(|_| bin.to_path_buf()));
    }
    let parent = root.parent();
    if parent.and_then(Path::file_name).is_some_and(|n| n == "Resources")
        && parent.and_then(Path::parent).and_then(Path::file_name).is_some_and(|n| n == "Contents")
    {
        let bundled = parent.and_then(Path::parent).map(|c| c.join("MacOS/Godot"));
        if let Some(bundled) = bundled.filter(|b| b.is_file()) {
            return Ok(bundled);
        }
    }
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
            return Ok(found);
        }
    }
    Err(AppError::Project(
        "The Joinery Godot editor isn't built yet. Build it with godot_patches/fork.sh build, or set JOINERY_GODOT_BIN.".into(),
    ))
}

#[cfg(unix)]
fn executable(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    std::fs::metadata(path).is_ok_and(|m| m.permissions().mode() & 0o111 != 0)
}

#[cfg(not(unix))]
fn executable(_path: &Path) -> bool {
    true
}

// ---------- scenes ----------

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct Scenes {
    /// The main scene (`application/run/main_scene`), project-relative; None when unset.
    pub main: Option<String>,
    /// Every `.tscn` of the game's own, project-relative and sorted.
    pub scenes: Vec<String>,
}

/// The project's `.tscn` files, skipping `.godot/`, `.joinery/`, `addons/` and hidden folders.
pub fn list_scenes(project: &Path) -> Vec<String> {
    let mut out = Vec::new();
    let mut stack = vec![project.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_dir() {
                if !SKIP_DIRS.contains(&name.as_str()) && !name.starts_with('.') {
                    stack.push(path);
                }
            } else if kind.is_file() && name.ends_with(".tscn") {
                if let Ok(rel) = path.strip_prefix(project) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
            }
        }
    }
    out.sort();
    out
}

/// `run/main_scene` under `[application]` in project.godot, as written.
fn main_scene_setting(project_godot: &str) -> Option<String> {
    let mut section = "";
    for line in project_godot.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            section = line;
        } else if section == "[application]" {
            if let Some(value) = line.strip_prefix("run/main_scene=") {
                let value = value.trim().trim_matches('"');
                return (!value.is_empty()).then(|| value.to_owned());
            }
        }
    }
    None
}

/// A scene's `uid="uid://…"` from its header line.
fn scene_uid(header: &str) -> Option<&str> {
    let start = header.find("uid=\"")? + 5;
    let len = header[start..].find('"')?;
    Some(&header[start..start + len])
}

/// The main scene, project-relative: a `res://` path as it is, a `uid://` one
/// looked up in the scenes' headers.
pub fn main_scene(project: &Path, scenes: &[String]) -> Option<String> {
    let setting = main_scene_setting(&std::fs::read_to_string(project.join("project.godot")).ok()?)?;
    if let Some(path) = setting.strip_prefix("res://") {
        return Some(path.to_owned());
    }
    scenes.iter().find(|s| {
        std::fs::read_to_string(project.join(s))
            .ok()
            .and_then(|t| t.lines().next().and_then(scene_uid).map(|u| u == setting))
            .unwrap_or(false)
    }).cloned()
}

/// The project's scenes and its main scene (the Play menu's list).
#[tauri::command]
pub async fn play_scenes(project: String) -> Result<Scenes, AppError> {
    let dir = resolve_project(&project)?;
    tauri::async_runtime::spawn_blocking(move || {
        let scenes = list_scenes(&dir);
        Scenes { main: main_scene(&dir, &scenes), scenes }
    })
    .await
    .map_err(|e| AppError::Project(e.to_string()))
}

// ---------- the running game ----------

/// What is playing now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Playing {
    pub project: String,
    /// The scene, project-relative; None for the main scene.
    pub scene: Option<String>,
    pub pid: Option<u32>,
    /// When it started, in ms since the epoch (the button's elapsed time).
    pub started_ms: u64,
}

/// How a game ended (`play://exit`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Exit {
    pub project: String,
    pub scene: Option<String>,
    pub code: Option<i32>,
    /// Stopped from the app (Stop, ⌘., a restart): never a crash.
    pub stopped: bool,
    /// Ended on its own with a failure: a non-zero code, or killed by a signal.
    pub crashed: bool,
    /// The command, for the log sheet.
    pub command: String,
    /// The last lines it printed, stdout and stderr interleaved.
    pub log: String,
}

struct Running {
    id: u64,
    playing: Playing,
    stop: Option<oneshot::Sender<()>>,
}

fn slot() -> &'static Mutex<Option<Running>> {
    static SLOT: OnceLock<Mutex<Option<Running>>> = OnceLock::new();
    SLOT.get_or_init(Default::default)
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

type Log = Arc<Mutex<VecDeque<String>>>;

/// One live line printed by the running game (`play://log`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct LogLine {
    pub stream: String,
    pub text: String,
    /// "error" | "warn" | "info"
    pub level: String,
    /// Parsed project-relative file path if the line references a `res://` location.
    pub file: Option<String>,
    /// 1-based line number if parsed from `res://path.gd:42`.
    pub line: Option<u32>,
    pub ts_ms: u64,
}

/// Parse a Godot stdout/stderr line for severity and optional `res://file:line` location.
pub fn parse_log_line(stream: &str, text: &str) -> LogLine {
    let trimmed = text.trim();
    let lower = trimmed.to_ascii_lowercase();
    let level = if stream == "stderr"
        || trimmed.starts_with("ERROR:")
        || trimmed.starts_with("SCRIPT ERROR:")
        || lower.contains("script error:")
        || lower.contains("parse error:")
        || lower.contains("runtime error:")
    {
        "error"
    } else if trimmed.starts_with("WARNING:") || lower.contains("warning:") {
        "warn"
    } else {
        "info"
    };
    let (file, line) = extract_res_location(trimmed);
    LogLine {
        stream: stream.to_owned(),
        text: text.to_owned(),
        level: level.to_owned(),
        file,
        line,
        ts_ms: now_ms(),
    }
}

fn extract_res_location(text: &str) -> (Option<String>, Option<u32>) {
    let Some(idx) = text.find("res://") else {
        return (None, None);
    };
    let rest = &text[idx + 6..];
    let end = rest
        .find(|c: char| c.is_whitespace() || matches!(c, ')' | ']' | '"' | '\'' | ',' | ';'))
        .unwrap_or(rest.len());
    let token = &rest[..end];
    if token.is_empty() {
        return (None, None);
    }
    if let Some((path_part, rest_after_colon)) = token.split_once(':') {
        let digits: String = rest_after_colon.chars().take_while(|c| c.is_ascii_digit()).collect();
        let line_no = digits.parse::<u32>().ok().filter(|n| *n > 0);
        let clean = path_part.trim_end_matches(':');
        if !clean.is_empty() && !clean.contains("..") {
            return (Some(clean.to_owned()), line_no);
        }
    }
    if !token.contains("..") {
        return (Some(token.to_owned()), None);
    }
    (None, None)
}

fn keep_lines<R: AsyncRead + Unpin + Send + 'static>(
    pipe: Option<R>,
    stream: &'static str,
    log: Log,
    on_line: Option<Arc<dyn Fn(LogLine) + Send + Sync>>,
) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let Some(pipe) = pipe else { return };
        let mut lines = BufReader::new(pipe).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Some(cb) = &on_line {
                cb(parse_log_line(stream, &line));
            }
            if let Ok(mut l) = log.lock() {
                if l.len() == LOG_LINES {
                    l.pop_front();
                }
                l.push_back(line);
            }
        }
    })
}

// ---------- the import cache: the game plays what was imported ----------

/// Files Godot imports (joinery/staged_assets.py IMPORTED_SUFFIXES).
const IMPORTED: &[&str] = &[
    "glb", "gltf", "fbx", "obj", "blend", "dae", "png", "jpg", "jpeg", "webp", "svg", "tga", "bmp", "exr", "hdr", "ktx", "wav", "ogg", "mp3",
    "ttf", "otf", "woff", "woff2",
];
/// Seconds an import may take (joinery/import_cache.py TIMEOUT).
const IMPORT_SECONDS: u64 = 600;

fn mtime(path: &Path) -> Option<std::time::SystemTime> {
    std::fs::metadata(path).and_then(|m| m.modified()).ok()
}

/// An imported file the game would load an old copy of: newer than its `.import`,
/// or its imported copy missing (joinery/import_cache.py `_asset_stale`).
fn asset_stale(project: &Path, path: &Path) -> bool {
    let mut record = path.as_os_str().to_owned();
    record.push(".import");
    let record = PathBuf::from(record);
    let (Some(made), Some(imported)) = (mtime(path), mtime(&record)) else { return true };
    if made > imported {
        return true;
    }
    let Ok(text) = std::fs::read_to_string(&record) else { return true };
    if text.contains("valid=false") {
        return false; // Godot keeps it unimported on purpose.
    }
    let Some(dests) = text.lines().find(|l| l.starts_with("dest_files=")) else { return false };
    dests
        .split('"')
        .filter_map(|d| d.strip_prefix("res://.godot/"))
        .any(|d| !project.join(".godot").join(d).is_file())
}

/// What the import cache is behind on (project-relative, at most `limit`): an accepted
/// change's models, pictures or sounds Godot hasn't imported yet. Empty when current.
pub fn stale_imports(project: &Path, limit: usize) -> Vec<String> {
    if !project.join(".godot").is_dir() {
        return vec![".godot".into()];
    }
    let mut found = Vec::new();
    let mut stack = vec![project.to_path_buf()];
    while let Some(dir) = stack.pop() {
        if dir != project && dir.join(".gdignore").exists() {
            continue;
        }
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() {
                if !name.starts_with('.') && name != "node_modules" && name != "__pycache__" {
                    stack.push(path);
                }
                continue;
            }
            let ext = path.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
            if kind.is_file() && IMPORTED.contains(&ext.as_str()) && asset_stale(project, &path) {
                if let Ok(rel) = path.strip_prefix(project) {
                    found.push(rel.to_string_lossy().replace('\\', "/"));
                }
                if found.len() >= limit {
                    return found;
                }
            }
        }
    }
    found
}

/// Whether Godot is importing `project` now (the chat host's import after an accept).
#[cfg(unix)]
fn importing(project: &Path) -> bool {
    let pattern = format!("--path {} --import", project.display());
    std::process::Command::new("pgrep")
        .arg("-f")
        .arg("--")
        .arg(pattern)
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .is_ok_and(|s| s.success())
}
#[cfg(not(unix))]
fn importing(_project: &Path) -> bool {
    false
}

/// Bring the import cache up to date before the game plays: a change accepted a moment
/// ago is imported in the background, and a game started meanwhile played the old
/// models. Waits for an import already running; otherwise imports itself. Says so in
/// the game's log. Never stops the game from starting.
async fn import_first(binary: &Path, project: &Path, say: &(dyn Fn(LogLine) + Send + Sync)) {
    let behind = || {
        let dir = project.to_path_buf();
        tauri::async_runtime::spawn_blocking(move || !stale_imports(&dir, 1).is_empty())
    };
    if !behind().await.unwrap_or(false) {
        return;
    }
    say(parse_log_line("stdout", "Importing what changed since the last import, so the game plays it…"));
    let deadline = std::time::Instant::now() + std::time::Duration::from_secs(IMPORT_SECONDS);
    // An import already running (after an accept): wait for it to finish.
    while importing(project) && std::time::Instant::now() < deadline {
        tokio::time::sleep(std::time::Duration::from_millis(500)).await;
    }
    if !behind().await.unwrap_or(false) {
        return;
    }
    let mut import = tokio::process::Command::new(binary);
    // The user argument keeps Joinery's editor plugin unbuilt: it only imports.
    import
        .arg("--headless")
        .arg("--path")
        .arg(project)
        .arg("--import")
        .args(["--", "--joinery-import-only"])
        .env_remove("JOINERY_BACKGROUND")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let done = tokio::time::timeout(std::time::Duration::from_secs(IMPORT_SECONDS), import.status()).await;
    if !matches!(done, Ok(Ok(s)) if s.success()) {
        say(parse_log_line("stderr", "WARNING: Godot's import didn't finish; the game may show what was there before."));
    }
}

/// The command that runs `scene` (or the main scene) of `project` with `binary`.
pub fn game_command(binary: &Path, project: &Path, scene: Option<&str>) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(binary);
    command.arg("--path").arg(project);
    if let Some(scene) = scene {
        command.arg(format!("res://{}", scene.trim_start_matches("res://")));
    }
    // The user's own play: never the background, muted mode Joinery's tools use.
    command.env_remove("JOINERY_BACKGROUND");
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    command
}

fn shown(command: &tokio::process::Command) -> String {
    let std = command.as_std();
    std::iter::once(std.get_program())
        .chain(std.get_args())
        .map(|a| a.to_string_lossy().into_owned())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Start the game (stopping one already running); `on_exit` hears how it ended.
pub fn start(
    command: tokio::process::Command,
    project: &str,
    scene: Option<String>,
    on_exit: impl FnOnce(Exit) + Send + 'static,
) -> Result<Playing, AppError> {
    start_with_logs(command, project, scene, None, on_exit)
}

/// Start the game with live line streaming via `on_line`.
pub fn start_with_logs(
    mut command: tokio::process::Command,
    project: &str,
    scene: Option<String>,
    on_line: Option<Arc<dyn Fn(LogLine) + Send + Sync>>,
    on_exit: impl FnOnce(Exit) + Send + 'static,
) -> Result<Playing, AppError> {
    stop();
    let typed = shown(&command);
    let mut child = command
        .spawn()
        .map_err(|e| AppError::failed("Couldn't start the game.", &typed, None, &e.to_string()))?;
    let log: Log = Arc::default();
    let readers = [
        keep_lines(child.stdout.take(), "stdout", log.clone(), on_line.clone()),
        keep_lines(child.stderr.take(), "stderr", log.clone(), on_line),
    ];
    let (tx, rx) = oneshot::channel();
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
    let playing = Playing { project: project.to_owned(), scene: scene.clone(), pid: child.id(), started_ms: now_ms() };
    if let Ok(mut s) = slot().lock() {
        *s = Some(Running { id, playing: playing.clone(), stop: Some(tx) });
    }
    let project = project.to_owned();
    tokio::spawn(async move {
        let mut stopped = false;
        let status = tokio::select! {
            status = child.wait() => status,
            _ = rx => {
                stopped = true;
                let _ = child.start_kill();
                child.wait().await
            }
        };
        for reader in readers {
            let _ = tokio::time::timeout(std::time::Duration::from_secs(2), reader).await;
        }
        if let Ok(mut s) = slot().lock() {
            if s.as_ref().is_some_and(|r| r.id == id) {
                *s = None;
            }
        }
        let code = status.as_ref().ok().and_then(|s| s.code());
        let log = log.lock().map(|l| l.iter().cloned().collect::<Vec<_>>().join("\n")).unwrap_or_default();
        on_exit(Exit { project, scene, code, stopped, crashed: !stopped && code != Some(0), command: typed, log });
    });
    Ok(playing)
}

/// Stop the running game, if any (its exit is still reported, as stopped).
pub fn stop() -> bool {
    let sender = slot().lock().ok().and_then(|mut s| s.as_mut().and_then(|r| r.stop.take()));
    sender.is_some_and(|tx| tx.send(()).is_ok())
}

/// What is playing now.
pub fn playing() -> Option<Playing> {
    slot().lock().ok().and_then(|s| s.as_ref().map(|r| r.playing.clone()))
}

/// Play the project's main scene, or `scene` (project-relative).
#[tauri::command]
pub async fn play_start<R: Runtime>(app: AppHandle<R>, project: String, scene: Option<String>) -> Result<Playing, AppError> {
    let dir = resolve_project(&project)?;
    if let Some(s) = scene.as_deref() {
        let rel = s.trim_start_matches("res://");
        if rel.contains("..") || !dir.join(rel).is_file() {
            return Err(AppError::Project(format!("{rel} isn't a scene in this project.")));
        }
    }
    let (repo, _) = repo_for(Some(&dir), None);
    // The same editor Open in Godot uses (godot_bin: env, Settings, this install,
    // the bundle, another install, stock Godot).
    let root = repo.clone();
    let binary = tauri::async_runtime::spawn_blocking(move || crate::godot_bin::choose(&root))
        .await
        .map_err(|e| AppError::Project(e.to_string()))??
        .path;
    let scene = scene.map(|s| s.trim_start_matches("res://").to_owned());
    let app_log = app.clone();
    let on_line: Arc<dyn Fn(LogLine) + Send + Sync> = Arc::new(move |entry| {
        let _ = app_log.emit(LOG_EVENT, entry);
    });
    import_first(&binary, &dir, &*on_line).await;
    let command = game_command(&binary, &dir, scene.as_deref());
    start_with_logs(command, &project, scene, Some(on_line), move |exit| {
        let _ = app.emit(EXIT_EVENT, exit);
    })
}

/// Stop the running game.
#[tauri::command]
pub async fn play_stop() -> Result<bool, AppError> {
    Ok(stop())
}

/// What is playing now (the button after a reload).
#[tauri::command]
pub async fn play_state() -> Result<Option<Playing>, AppError> {
    Ok(playing())
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;

    #[test]
    fn a_model_newer_than_its_import_is_behind_until_imported() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path();
        std::fs::create_dir_all(p.join(".godot/imported")).unwrap();
        std::fs::create_dir_all(p.join("art/props")).unwrap();
        let dest = "res://.godot/imported/a.glb-0123456789abcdef0123456789abcdef.scn";
        std::fs::write(p.join(".godot/imported/a.glb-0123456789abcdef0123456789abcdef.scn"), "x").unwrap();
        std::fs::write(p.join("art/props/a.glb"), "old").unwrap();
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(p.join("art/props/a.glb.import"), format!("[remap]\ndest_files=[\"{dest}\"]\n")).unwrap();
        assert!(stale_imports(p, 5).is_empty());
        // An accepted change rewrites the model: the game would play the old copy.
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(p.join("art/props/a.glb"), "new").unwrap();
        assert_eq!(stale_imports(p, 5), vec!["art/props/a.glb".to_owned()]);
        // Imported again; then its imported copy goes missing.
        std::thread::sleep(Duration::from_millis(20));
        std::fs::write(p.join("art/props/a.glb.import"), format!("[remap]\ndest_files=[\"{dest}\"]\n")).unwrap();
        assert!(stale_imports(p, 5).is_empty());
        std::fs::remove_file(p.join(".godot/imported/a.glb-0123456789abcdef0123456789abcdef.scn")).unwrap();
        assert_eq!(stale_imports(p, 5).len(), 1);
        // Folders Godot never imports don't count.
        std::fs::create_dir_all(p.join("art/ref")).unwrap();
        std::fs::write(p.join("art/ref/.gdignore"), "").unwrap();
        std::fs::write(p.join("art/ref/sheet.png"), "x").unwrap();
        assert_eq!(stale_imports(p, 5).len(), 1);
    }

    #[tokio::test]
    async fn play_imports_first_when_the_cache_is_behind() {
        let d = tempfile::tempdir().unwrap();
        let game = project(d.path());
        std::fs::create_dir_all(game.join(".godot")).unwrap();
        std::fs::write(game.join("m.glb"), "new").unwrap();
        let bin = fake_godot(d.path(), "echo \"$@\" >> \"$(dirname \"$0\")/calls.txt\"; exit 0");
        let said = Arc::new(Mutex::new(Vec::<String>::new()));
        let s = said.clone();
        import_first(&bin, &game, &move |l: LogLine| s.lock().unwrap().push(l.text)).await;
        let calls = std::fs::read_to_string(d.path().join("calls.txt")).unwrap();
        assert!(calls.contains("--headless --path") && calls.contains("--import -- --joinery-import-only"), "{calls}");
        assert!(said.lock().unwrap()[0].starts_with("Importing what changed"));
    }
    use std::os::unix::fs::PermissionsExt;
    use std::time::Duration;

    /// The game slot is one per process: the tests that run a game take turns.
    static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    /// A fake godot: records its arguments and environment, then runs `body`.
    fn fake_godot(dir: &Path, body: &str) -> PathBuf {
        let path = dir.join("godot.macos.editor.arm64");
        let script = format!(
            "#!/bin/sh\necho \"$@\" > \"{args}\"\necho \"bg=${{JOINERY_BACKGROUND:-}}\" >> \"{args}\"\n{body}\n",
            args = dir.join("args.txt").display()
        );
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    fn project(dir: &Path) -> PathBuf {
        let p = dir.join("game");
        for f in ["main.tscn", "levels/one.tscn", "addons/joinery/dock.tscn", ".godot/imported/x.tscn", ".joinery/review-play/s.tscn", "player.gd"] {
            let path = p.join(f);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, "[gd_scene format=3 uid=\"uid://b1\"]\n").unwrap();
        }
        std::fs::write(p.join("levels/one.tscn"), "[gd_scene load_steps=2 format=3 uid=\"uid://c7level\"]\n").unwrap();
        std::fs::write(p.join("project.godot"), "[application]\n\nconfig/name=\"Game\"\nrun/main_scene=\"res://main.tscn\"\n").unwrap();
        p
    }

    async fn ended(rx: tokio::sync::oneshot::Receiver<Exit>) -> Exit {
        tokio::time::timeout(Duration::from_secs(10), rx).await.expect("the game should end").unwrap()
    }

    fn run(bin: &Path, game: &Path, scene: Option<&str>) -> (Playing, tokio::sync::oneshot::Receiver<Exit>) {
        let (tx, rx) = tokio::sync::oneshot::channel();
        let playing = start(game_command(bin, game, scene), "p", scene.map(str::to_owned), move |e| {
            let _ = tx.send(e);
        })
        .unwrap();
        (playing, rx)
    }

    #[test]
    fn scenes_skip_the_engine_and_joinery_folders() {
        let d = tempfile::tempdir().unwrap();
        let game = project(d.path());
        let scenes = list_scenes(&game);
        assert_eq!(scenes, ["levels/one.tscn", "main.tscn"]);
        assert_eq!(main_scene(&game, &scenes).as_deref(), Some("main.tscn"));
        // A uid:// main scene is found by its header.
        std::fs::write(game.join("project.godot"), "[application]\nrun/main_scene=\"uid://c7level\"\n").unwrap();
        assert_eq!(main_scene(&game, &scenes).as_deref(), Some("levels/one.tscn"));
        std::fs::write(game.join("project.godot"), "[application]\nconfig/name=\"x\"\n[other]\nrun/main_scene=\"res://no.tscn\"\n").unwrap();
        assert_eq!(main_scene(&game, &scenes), None);
    }

    #[test]
    fn the_binary_is_found_the_way_the_cli_finds_it() {
        let d = tempfile::tempdir().unwrap();
        let root = d.path().join("joinery");
        std::fs::create_dir_all(root.join("bin")).unwrap();
        assert!(engine_binary(&root, None).is_err());
        let bin = fake_godot(&root.join("bin"), "exit 0");
        assert_eq!(engine_binary(&root, None).unwrap(), bin);
        // The override wins when it is a file, and is ignored when it isn't.
        let other = fake_godot(d.path(), "exit 0");
        assert_eq!(engine_binary(&root, Some(&other)).unwrap(), other.canonicalize().unwrap());
        assert_eq!(engine_binary(&root, Some(&d.path().join("nope"))).unwrap(), bin);
    }

    #[tokio::test]
    async fn the_main_scene_plays_with_no_audio_flags_and_a_clean_exit_is_no_crash() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let game = project(d.path());
        let bin = fake_godot(d.path(), "echo started; exit 0");
        let (started, rx) = run(&bin, &game, None);
        assert_eq!(started.scene, None);
        let exit = ended(rx).await;
        assert!(!exit.crashed && !exit.stopped);
        assert_eq!(exit.log, "started");
        let args = std::fs::read_to_string(d.path().join("args.txt")).unwrap();
        assert_eq!(args.lines().next().unwrap(), format!("--path {}", game.display()));
        assert!(!args.contains("audio-driver"));
        assert!(args.contains("bg=\n"), "the game must not run muted: {args}");
        assert_eq!(playing(), None);
    }

    #[tokio::test]
    async fn a_chosen_scene_plays_by_its_res_path() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let game = project(d.path());
        let bin = fake_godot(d.path(), "exit 0");
        let (_, rx) = run(&bin, &game, Some("levels/one.tscn"));
        ended(rx).await;
        let args = std::fs::read_to_string(d.path().join("args.txt")).unwrap();
        assert!(args.starts_with(&format!("--path {} res://levels/one.tscn", game.display())));
    }

    #[tokio::test]
    async fn stop_kills_the_game_and_is_no_crash() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let game = project(d.path());
        let bin = fake_godot(d.path(), "echo running; exec sleep 30");
        let (_, rx) = run(&bin, &game, None);
        tokio::time::sleep(Duration::from_millis(200)).await;
        assert!(playing().is_some());
        assert!(stop());
        let exit = ended(rx).await;
        assert!(exit.stopped && !exit.crashed);
        assert_eq!(playing(), None);
        assert!(!stop());
    }

    #[tokio::test]
    async fn a_crash_reports_its_code_and_the_end_of_its_log() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let game = project(d.path());
        let bin = fake_godot(d.path(), "echo 'loading level'; echo 'SCRIPT ERROR: Invalid call' >&2; exit 3");
        let (_, rx) = run(&bin, &game, None);
        let exit = ended(rx).await;
        assert!(exit.crashed && !exit.stopped);
        assert_eq!(exit.code, Some(3));
        assert!(exit.log.contains("loading level") && exit.log.contains("SCRIPT ERROR: Invalid call"));
        assert!(exit.command.ends_with(&format!("--path {}", game.display())));
    }

    #[test]
    fn parse_log_line_extracts_gdscript_location_and_severity() {
        let err = parse_log_line("stderr", "SCRIPT ERROR: Invalid call at: res://scripts/player.gd:42");
        assert_eq!(err.level, "error");
        assert_eq!(err.file.as_deref(), Some("scripts/player.gd"));
        assert_eq!(err.line, Some(42));
        let warn = parse_log_line("stdout", "WARNING: Unused variable in res://levels/main.gd:7");
        assert_eq!(warn.level, "warn");
        assert_eq!(warn.file.as_deref(), Some("levels/main.gd"));
        assert_eq!(warn.line, Some(7));
        let info = parse_log_line("stdout", "Game started");
        assert_eq!(info.level, "info");
        assert_eq!(info.file, None);
        assert_eq!(info.line, None);
    }
}

