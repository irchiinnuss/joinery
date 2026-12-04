//! The start flow: connect an agent, the projects list, opening an existing
//! project, and the new-project wizard. A port of the Godot fork's project
//! manager (godot_patches 0009, 0012-0018, 0020, 0024-0026, 0035-0038, 0042),
//! calling the same `joinery` commands in the same order.

use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};

use crate::cli::run_json;
use crate::error::AppError;
use crate::tools::{repo_for, uv_path};

/// The Joinery install the start flow runs (no project yet): `JOINERY_HOME`,
/// else `JOINERY_REPO`, else the tree this app was built in.
pub fn home() -> PathBuf {
    if let Some(dir) = std::env::var_os("JOINERY_HOME").filter(|v| !v.is_empty()) {
        return PathBuf::from(dir);
    }
    repo_for(None, None).0
}

// ---------------------------------------------------------------------------
// Connect an agent (agent_connect.gd): `uv run --frozen --quiet --project <home> joinery connect …`
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn connect_overview() -> Result<Value, AppError> {
    run_json(&home(), &["connect", "status"]).await
}

/// Opens the provider's own sign-in in a terminal.
#[tauri::command]
pub async fn connect_login(agent: String) -> Result<Value, AppError> {
    check_agent(&agent)?;
    run_json(&home(), &["connect", "login", "--agent", &agent]).await
}

/// Use the API key already set for this agent in the environment.
#[tauri::command]
pub async fn connect_use_key(agent: String) -> Result<Value, AppError> {
    check_agent(&agent)?;
    run_json(&home(), &["connect", "use-key", "--agent", &agent]).await
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ProfileForm {
    #[serde(default)]
    pub id: String,
    pub driver: String,
    pub endpoint: String,
    pub model: String,
    #[serde(default)]
    pub key: String,
}

/// Save an API connection: one JSON line on stdin, so the key never goes on argv.
#[tauri::command]
pub async fn connect_configure(form: ProfileForm) -> Result<Value, AppError> {
    if form.driver != "codex" && form.driver != "opencode" {
        return Err(AppError::Cli("Choose a provider.".into()));
    }
    let line = serde_json::to_string(&form).map_err(|e| AppError::Cli(e.to_string()))? + "\n";
    let mut command = crate::tools::joinery_command(&home(), &["connect", "configure"]);
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|e| AppError::Cli(format!("Couldn't run uv: {e}")))?;
    if let Some(mut stdin) = child.stdin.take() {
        stdin
            .write_all(line.as_bytes())
            .await
            .map_err(|e| AppError::Cli(e.to_string()))?;
    }
    let output = tokio::time::timeout(Duration::from_secs(120), child.wait_with_output())
        .await
        .map_err(|_| AppError::Cli("Checking the key took too long.".into()))?
        .map_err(|e| AppError::Cli(e.to_string()))?;
    let value = last_object(&String::from_utf8_lossy(&output.stdout));
    match value {
        Some(v) if v.get("error").is_some() => Err(AppError::Cli(
            v["error"].as_str().unwrap_or("The key couldn't be saved.").to_owned(),
        )),
        Some(v) => Ok(v),
        None => Err(AppError::Cli(first_line(&String::from_utf8_lossy(&output.stderr)))),
    }
}

fn check_agent(agent: &str) -> Result<(), AppError> {
    if joinery_protocol::agents::get(agent).is_some() {
        Ok(())
    } else {
        Err(AppError::Cli(format!("Unknown agent: {agent}")))
    }
}

/// "Check for updates" (the agent chip's menu): `joinery update --check --force --json`.
#[tauri::command]
pub async fn check_updates() -> Result<Value, AppError> {
    run_json(&home(), &["update", "--check", "--force", "--json"]).await
}

/// Open a web page ("Get ›", "Get it") or show a folder ("Show in File Manager")
/// with the system's own handler. Only https links and existing folders.
#[tauri::command]
pub fn open_external(target: String) -> Result<(), AppError> {
    let ok = target.starts_with("https://") || Path::new(&target).is_dir();
    if !ok {
        return Err(AppError::Project("Only web links and folders can be opened.".into()));
    }
    let program = if cfg!(target_os = "macos") {
        "open"
    } else if cfg!(windows) {
        "explorer"
    } else {
        "xdg-open"
    };
    std::process::Command::new(program)
        .arg(&target)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map(|_| ())
        .map_err(|e| AppError::Project(e.to_string()))
}

// ---------------------------------------------------------------------------
// Projects list
// ---------------------------------------------------------------------------

#[derive(Debug, Serialize, PartialEq)]
pub struct ProjectRow {
    pub path: String,
    pub name: String,
    pub exists: bool,
    /// Seconds since the epoch of project.godot's last change, 0 if missing.
    pub modified: u64,
    /// Relative path to the project's icon inside the project folder, if present.
    pub icon: Option<String>,
    /// Current git branch (or short commit hash when detached), if inside a git repo.
    pub branch: Option<String>,
}

/// Detailed metadata for a project in the projects list, read without opening it.
#[derive(Debug, Serialize, PartialEq)]
pub struct ProjectDetails {
    pub path: String,
    pub name: String,
    pub exists: bool,
    pub modified: u64,
    pub icon: Option<String>,
    pub branch: Option<String>,
    pub description: Option<String>,
    pub godot_version: Option<String>,
    pub renderer: Option<String>,
    pub main_scene: Option<String>,
    pub tools: Vec<String>,
    pub plugins: Vec<String>,
    pub has_joinery: bool,
    pub has_art_bible: bool,
    pub chat_count: usize,
    pub git_dirty: Option<usize>,
    pub git_last_commit: Option<String>,
    pub git_last_commit_time: Option<u64>,
    pub git_remote: Option<String>,
}

/// What the projects list shows for each remembered path.
#[tauri::command]
pub fn project_rows(paths: Vec<String>) -> Vec<ProjectRow> {
    paths.into_iter().map(|p| project_row(Path::new(&p))).collect()
}

pub fn project_row(dir: &Path) -> ProjectRow {
    let file = dir.join("project.godot");
    let exists = file.is_file();
    let modified = std::fs::metadata(&file)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    let text = if exists {
        std::fs::read_to_string(&file).ok().unwrap_or_default()
    } else {
        String::new()
    };
    let name = if exists {
        let n = crate::commands::project_name(dir);
        if n.is_empty() { "Unnamed Project".to_owned() } else { n }
    } else {
        dir.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
    };
    let icon = if exists { project_icon(dir, &text) } else { None };
    let branch = if exists || dir.is_dir() { git_branch(dir) } else { None };
    ProjectRow {
        path: dir.to_string_lossy().into_owned(),
        name,
        exists,
        modified,
        icon,
        branch,
    }
}

/// Read rich metadata for a project without opening it.
#[tauri::command]
pub async fn project_details(path: String) -> Result<ProjectDetails, AppError> {
    let dir = PathBuf::from(&path);
    let row = project_row(&dir);
    let text = if row.exists {
        std::fs::read_to_string(dir.join("project.godot")).unwrap_or_default()
    } else {
        String::new()
    };

    let description = godot_string(&text, "application", "config/description");
    let features = godot_packed_strings(&text, "application", "config/features");
    let godot_version = features
        .iter()
        .find(|f| f.chars().next().is_some_and(|c| c.is_ascii_digit()))
        .cloned();
    let renderer = godot_string(&text, "rendering", "renderer/rendering_method")
        .map(|m| match m.as_str() {
            "forward_plus" => "Forward+".to_owned(),
            "mobile" => "Mobile".to_owned(),
            "gl_compatibility" => "Compatibility".to_owned(),
            other => other.to_owned(),
        })
        .or_else(|| {
            features
                .iter()
                .find(|f| !f.chars().next().is_some_and(|c| c.is_ascii_digit()))
                .cloned()
        });
    let main_scene = godot_string(&text, "application", "run/main_scene");

    let joinery_toml = dir.join("joinery.toml");
    let has_joinery = joinery_toml.is_file();
    let parsed_toml = if has_joinery {
        std::fs::read_to_string(&joinery_toml)
            .ok()
            .and_then(|s| toml::from_str::<toml::Value>(&s).ok())
    } else {
        None
    };
    let tools = parsed_toml
        .as_ref()
        .and_then(|v| v.get("tools")?.get("enabled")?.as_array().cloned())
        .map(|arr| {
            arr.into_iter()
                .filter_map(|x| x.as_str().map(str::to_owned))
                .collect()
        })
        .unwrap_or_default();
    let mut plugins = project_plugins(&dir, &text);
    if let Some(installed) = parsed_toml
        .as_ref()
        .and_then(|v| v.get("addons")?.get("installed")?.as_array())
    {
        for entry in installed {
            if entry.get("enabled").and_then(|v| v.as_bool()) == Some(true) {
                let label = entry
                    .get("name")
                    .or_else(|| entry.get("id"))
                    .and_then(|v| v.as_str())
                    .map(str::trim)
                    .filter(|s| !s.is_empty());
                if let Some(name) = label {
                    if !plugins.iter().any(|p| p.eq_ignore_ascii_case(name)) {
                        plugins.push(name.to_owned());
                    }
                }
            }
        }
    }
    let has_art_bible = dir.join("art/bible.md").is_file();
    let chat_count = std::fs::read_dir(dir.join(".joinery/chats"))
        .ok()
        .map(|entries| {
            entries
                .flatten()
                .filter(|e| e.path().extension().and_then(|x| x.to_str()) == Some("jsonl"))
                .count()
        })
        .unwrap_or(0);

    let (git_dirty, git_last_commit, git_last_commit_time, git_remote) = if row.branch.is_some() {
        let (status_out, log_out, remote_out) = tokio::join!(
            git_output(&dir, &["status", "--porcelain"]),
            git_output(&dir, &["log", "-1", "--format=%h%x00%s%x00%ct"]),
            git_output(&dir, &["remote", "get-url", "origin"]),
        );
        let dirty = status_out.map(|out| out.lines().filter(|l| !l.trim().is_empty()).count());
        let (commit, commit_time) = match log_out {
            Some(out) => {
                let mut parts = out.trim().splitn(3, '\0');
                let hash = parts.next().unwrap_or("").trim();
                let subject = parts.next().unwrap_or("").trim();
                let ts = parts.next().and_then(|s| s.trim().parse::<u64>().ok());
                let summary = if !hash.is_empty() && !subject.is_empty() {
                    Some(format!("{hash} {subject}"))
                } else if !hash.is_empty() {
                    Some(hash.to_owned())
                } else {
                    None
                };
                (summary, ts)
            }
            None => (None, None),
        };
        let remote = remote_out
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        (dirty, commit, commit_time, remote)
    } else {
        (None, None, None, None)
    };

    Ok(ProjectDetails {
        path: row.path,
        name: row.name,
        exists: row.exists,
        modified: row.modified,
        icon: row.icon,
        branch: row.branch,
        description,
        godot_version,
        renderer,
        main_scene,
        tools,
        plugins,
        has_joinery,
        has_art_bible,
        chat_count,
        git_dirty,
        git_last_commit,
        git_last_commit_time,
        git_remote,
    })
}

async fn git_output(dir: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = tokio::process::Command::new("git");
    cmd.arg("-C")
        .arg(dir)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    let output = tokio::time::timeout(Duration::from_secs(3), cmd.output())
        .await
        .ok()?
        .ok()?;
    if !output.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&output.stdout).into_owned())
}

/// Read enabled Godot editor plugins from `project.godot` (`[editor_plugins] enabled`),
/// resolving human-readable names from each plugin's `plugin.cfg` when present.
pub fn project_plugins(dir: &Path, project_godot: &str) -> Vec<String> {
    let entries = godot_packed_strings(project_godot, "editor_plugins", "enabled");
    let mut out = Vec::new();
    for raw in entries {
        let rel = raw.strip_prefix("res://").unwrap_or(&raw);
        let rel_path = Path::new(rel);
        let safe = !rel.is_empty()
            && rel_path.components().all(|c| matches!(c, std::path::Component::Normal(_)));
        let cfg_name = if safe {
            std::fs::read_to_string(dir.join(rel_path))
                .ok()
                .and_then(|cfg| godot_string(&cfg, "plugin", "name"))
        } else {
            None
        };
        let fallback = rel_path
            .parent()
            .and_then(|p| p.file_name())
            .or_else(|| rel_path.file_stem())
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| raw.clone());
        let name = cfg_name.unwrap_or(fallback);
        if !name.is_empty() && !out.iter().any(|p: &String| p.eq_ignore_ascii_case(&name)) {
            out.push(name);
        }
    }
    out
}

/// Resolve a project's icon relative to `dir` from `project.godot` (`config/icon`),
/// falling back to `icon.svg` / `icon.png` in the project root.
pub fn project_icon(dir: &Path, project_godot: &str) -> Option<String> {
    if let Some(raw) = godot_string(project_godot, "application", "config/icon") {
        if let Some(rel) = raw.strip_prefix("res://") {
            let rel_path = Path::new(rel);
            let safe = !rel.is_empty()
                && rel_path.components().all(|c| matches!(c, std::path::Component::Normal(_)));
            if safe && dir.join(rel_path).is_file() {
                return Some(rel.to_owned());
            }
        }
    }
    for fallback in ["icon.svg", "icon.png"] {
        if dir.join(fallback).is_file() {
            return Some(fallback.to_owned());
        }
    }
    None
}

/// Read the current git branch (or short commit hash when detached) directly from `.git/HEAD`.
pub fn git_branch(dir: &Path) -> Option<String> {
    for ancestor in dir.ancestors() {
        let dot_git = ancestor.join(".git");
        let head_path = if dot_git.is_dir() {
            dot_git.join("HEAD")
        } else if dot_git.is_file() {
            let content = std::fs::read_to_string(&dot_git).ok()?;
            let gitdir = content
                .lines()
                .find_map(|l| l.trim().strip_prefix("gitdir:"))
                .map(str::trim)?;
            let resolved = Path::new(gitdir);
            if resolved.is_absolute() {
                resolved.join("HEAD")
            } else {
                ancestor.join(resolved).join("HEAD")
            }
        } else {
            continue;
        };
        let head = std::fs::read_to_string(&head_path).ok()?;
        let head = head.trim();
        if let Some(branch) = head.strip_prefix("ref: refs/heads/") {
            return if branch.is_empty() { None } else { Some(branch.to_owned()) };
        }
        if let Some(r) = head.strip_prefix("ref: ") {
            return if r.is_empty() { None } else { Some(r.to_owned()) };
        }
        if head.len() >= 7 && head.chars().all(|c| c.is_ascii_hexdigit()) {
            return Some(head[..7].to_owned());
        }
        return None;
    }
    None
}

fn godot_raw_value<'a>(text: &'a str, section: &str, key: &str) -> Option<&'a str> {
    let mut current = "";
    for line in text.lines() {
        let t = line.trim();
        if t.is_empty() || t.starts_with(';') {
            continue;
        }
        if let Some(sec) = t.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            current = sec.trim();
            continue;
        }
        if current == section {
            if let Some((k, v)) = t.split_once('=') {
                if k.trim() == key {
                    return Some(v.trim());
                }
            }
        }
    }
    None
}

fn godot_string(text: &str, section: &str, key: &str) -> Option<String> {
    let raw = godot_raw_value(text, section, key)?;
    let inner = raw.strip_prefix('"')?.strip_suffix('"')?;
    let unescaped = inner.replace("\\\"", "\"").replace("\\\\", "\\").replace("\\n", "\n");
    if unescaped.is_empty() { None } else { Some(unescaped) }
}

fn godot_packed_strings(text: &str, section: &str, key: &str) -> Vec<String> {
    let Some(raw) = godot_raw_value(text, section, key) else {
        return Vec::new();
    };
    let Some(inner) = raw
        .strip_prefix("PackedStringArray(")
        .and_then(|s| s.strip_suffix(')'))
    else {
        return Vec::new();
    };
    inner
        .split(',')
        .filter_map(|item| {
            let s = item.trim().strip_prefix('"')?.strip_suffix('"')?;
            if s.is_empty() { None } else { Some(s.to_owned()) }
        })
        .collect()
}

/// The Import Existing Project check (project_dialog.cpp:221-305): the project
/// folder when the path is valid, else the message to show.
#[derive(Debug, Serialize, PartialEq)]
pub struct ImportCheck {
    pub ok: bool,
    pub message: String,
    pub folder: String,
}

#[tauri::command]
pub fn import_check(path: String) -> ImportCheck {
    check_import(Path::new(path.trim()))
}

/// Resolve a `.joinery` launcher file to its project folder.
/// A `.joinery` file is plain TOML sitting beside `project.godot` (optionally naming
/// `project = "relative/path/to/project.godot"`).
pub fn resolve_joinery_file(file: &Path) -> Option<PathBuf> {
    if !file.extension().is_some_and(|e| e.eq_ignore_ascii_case("joinery")) {
        return None;
    }
    let parent = file.parent()?;
    if let Ok(text) = std::fs::read_to_string(file) {
        if let Ok(val) = toml::from_str::<toml::Value>(&text) {
            if let Some(rel) = val.get("project").and_then(|v| v.as_str()).filter(|s| !s.is_empty()) {
                let target = parent.join(rel);
                if target.file_name().is_some_and(|f| f == "project.godot") {
                    if let Some(dir) = target.parent() {
                        return Some(dir.to_path_buf());
                    }
                } else if target.is_dir() {
                    return Some(target);
                }
            }
        }
    }
    Some(parent.to_path_buf())
}

pub fn check_import(path: &Path) -> ImportCheck {
    let bad = |message: &str| ImportCheck {
        ok: false,
        message: message.to_owned(),
        folder: String::new(),
    };
    let folder = if let Some(dir) = resolve_joinery_file(path) {
        dir
    } else if path.file_name().is_some_and(|f| f == "project.godot") {
        path.parent().map(Path::to_path_buf).unwrap_or_default()
    } else {
        path.to_path_buf()
    };
    if path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip")) {
        return bad("Opening a game from a \".zip\" file isn't in Joinery yet. Unzip it, then choose its folder.");
    }
    if folder.is_dir() && folder.join("project.godot").is_file() {
        return ImportCheck {
            ok: true,
            message: "Valid project found at path.".into(),
            folder: folder.to_string_lossy().into_owned(),
        };
    }
    bad("Please choose a \".joinery\" file, a \"project.godot\", a directory with one, or a \".zip\" file.")
}

// ---------------------------------------------------------------------------
// New project wizard: catalogue
// ---------------------------------------------------------------------------

/// `uv run --project <home> joinery <args>`: the wizard's own form (no
/// --frozen/--quiet), stdout and stderr together, the reply from the first `{`
/// to the last `}` (project_dialog.cpp:692-716, 1346-1367).
async fn wizard_json(args: &[&str]) -> Result<Value, WizardError> {
    let home = home();
    if !home.join("godot_addon/joinery").is_dir() {
        return Err(WizardError::NoHome);
    }
    let mut command = tokio::process::Command::new(uv_path());
    command
        .arg("run")
        .arg("--project")
        .arg(&home)
        .arg("joinery")
        .args(args)
        .env("JOINERY_BACKGROUND", "1")
        .stdin(Stdio::null())
        .kill_on_drop(true);
    let output = match tokio::time::timeout(Duration::from_secs(300), command.output()).await {
        Ok(Ok(o)) => o,
        Ok(Err(e)) => {
            return Err(WizardError::Failed {
                helper_missing: e.kind() == std::io::ErrorKind::NotFound,
                reason: "uv couldn't be started".into(),
                details: e.to_string(),
            })
        }
        Err(_) => {
            return Err(WizardError::Failed {
                helper_missing: false,
                reason: "it took too long".into(),
                details: String::new(),
            })
        }
    };
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    let code = output.status.code().unwrap_or(-1);
    let parsed = match (text.find('{'), text.rfind('}')) {
        (Some(a), Some(b)) if b > a => serde_json::from_str::<Value>(&text[a..=b]).ok(),
        _ => None,
    };
    match parsed {
        Some(v) if code == 0 => Ok(v),
        _ => {
            let helper_missing = code == 127
                || text.contains("uv: command not found")
                || text.contains("uv: not found")
                || text.contains("'uv' is not recognized");
            let reason = if text.trim().is_empty() {
                if code == 0 { "it sent no data".into() } else { format!("it stopped with code {code}") }
            } else if code == 0 {
                "its reply couldn't be read".into()
            } else {
                let line = first_line(&text);
                if line.chars().count() > 120 {
                    line.chars().take(120).collect::<String>() + "…"
                } else {
                    line
                }
            };
            Err(WizardError::Failed {
                helper_missing,
                reason,
                details: text,
            })
        }
    }
}

#[derive(Debug, Serialize)]
#[serde(tag = "kind", rename_all = "kebab-case")]
pub enum WizardError {
    NoHome,
    Failed {
        helper_missing: bool,
        reason: String,
        details: String,
    },
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Loaded {
    Ok(Value),
    Error(WizardError),
}

impl From<Result<Value, WizardError>> for Loaded {
    fn from(r: Result<Value, WizardError>) -> Self {
        match r {
            Ok(v) => Loaded::Ok(v),
            Err(e) => Loaded::Error(e),
        }
    }
}

/// The wizard's catalogue (project_dialog.cpp:1369-1410): starting points,
/// apps, and the look and brief questions. The four run side by side.
#[derive(Debug, Serialize)]
pub struct Catalogue {
    pub home: String,
    pub blueprints: Loaded,
    pub tools: Loaded,
    pub bible: Loaded,
    pub brief: Loaded,
}

#[tauri::command]
pub async fn wizard_catalogue() -> Catalogue {
    let home = home();
    let h = home.to_string_lossy().into_owned();
    let bible_args = ["bible", "--project", h.as_str(), "--questions"];
    let brief_args = ["brief", "--project", h.as_str(), "--questions"];
    let (blueprints, tools, bible, brief) = tokio::join!(
        wizard_json(&["blueprints", "--json"]),
        wizard_json(&["tools", "--json"]),
        wizard_json(&bible_args),
        wizard_json(&brief_args),
    );
    Catalogue {
        home: h.clone(),
        blueprints: blueprints.into(),
        tools: tools.into(),
        bible: bible.into(),
        brief: brief.into(),
    }
}

/// "Check again": the app list only, choices kept.
#[tauri::command]
pub async fn wizard_tools() -> Loaded {
    wizard_json(&["tools", "--json"]).await.into()
}

/// Where new projects go by default: ~/Documents, else home.
#[tauri::command]
pub fn default_projects_dir() -> String {
    let home = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("."));
    let docs = home.join("Documents");
    let dir = if docs.is_dir() { docs } else { home };
    dir.to_string_lossy().into_owned()
}

/// Step 1's folder check (project_dialog.cpp:174-379): "" when the folder can
/// take a new project, else the message.
#[tauri::command]
pub fn check_new_project_folder(path: String) -> String {
    folder_problem(Path::new(&path)).unwrap_or_default()
}

pub fn folder_problem(path: &Path) -> Option<String> {
    let msg = |m: &str| Some(m.to_owned());
    if !path.is_absolute() {
        return msg("The path specified is invalid.");
    }
    let name = path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
    if name.is_empty()
        || name != name.trim_end()
        || name.chars().any(|c| matches!(c, '<' | '>' | ':' | '|' | '?' | '*' | '"') || c.is_control())
    {
        return msg("The directory name specified contains invalid characters or trailing whitespace.");
    }
    if let Some(home) = std::env::var_os("HOME").map(PathBuf::from) {
        if path == home || path == home.join("Documents") {
            return msg("You cannot save a project at the selected path. Please create a subfolder or choose a new path.");
        }
    }
    if !path.parent().is_some_and(Path::is_dir) {
        return msg("The parent directory of the path specified doesn't exist.");
    }
    if path.is_dir() {
        if path.join("project.godot").is_file() {
            return msg("This folder already has a Godot project. Open it from the project list, or pick an empty folder.");
        }
        let busy = std::fs::read_dir(path).ok()?.flatten().any(|e| {
            let n = e.file_name().to_string_lossy().into_owned();
            !n.starts_with('.') || matches!(n.as_str(), ".gitignore" | ".gitattributes" | ".editorconfig")
        });
        if busy {
            return msg("This folder isn't empty. Pick an empty folder for a new game, so nothing already in it gets overwritten.");
        }
    } else if path.exists() {
        return msg("The path specified is invalid.");
    }
    if path.to_string_lossy().chars().any(|c| matches!(c, '"' | '$' | '`' | '\\')) {
        return msg("Choose a folder whose path has no quotes, $, ` or \\ in it.");
    }
    None
}

// ---------------------------------------------------------------------------
// New project wizard: create
// ---------------------------------------------------------------------------

/// Everything the wizard gathered (project_dialog.cpp:3798-3836).
#[derive(Debug, Deserialize, Clone)]
pub struct NewProject {
    pub name: String,
    pub path: String,
    pub renderer: String,
    pub blueprint: Option<String>,
    #[serde(default)]
    pub features: Vec<String>,
    #[serde(default)]
    pub tools: Vec<String>,
    #[serde(default)]
    pub custom_mcps: Vec<Value>,
    pub steam_app_id: Option<String>,
    pub connect: Option<String>,
    pub history: String,
    pub bible: Option<Value>,
    pub brief: Option<Value>,
    #[serde(default)]
    pub references: Vec<Value>,
    #[serde(default)]
    pub documents: Vec<String>,
}

/// The six rows of the creating page.
pub const STEPS: [&str; 6] = [
    "Copying Joinery into the project",
    "Setting up git",
    "Copying the starting point",
    "Saving your apps",
    "Writing the game brief",
    "Writing the art direction",
];

const FAILURES: [&str; 6] = [
    "Couldn't copy Joinery into the project.",
    "Couldn't set up git for the project.",
    "Couldn't copy the starting point.",
    "Couldn't save your apps.",
    "Couldn't write the game brief.",
    "Couldn't write the art direction.",
];

#[derive(Debug, Serialize, Clone)]
pub struct StepEvent {
    pub index: usize,
    /// running | done | failed | skipped
    pub state: &'static str,
    pub warning: String,
    pub failure: String,
    pub details: String,
}

/// Where the creating page is up to, reported as `setup://step` events.
pub trait StepSink: Send + Sync {
    fn step(&self, event: StepEvent);
}

impl StepSink for AppHandle {
    fn step(&self, event: StepEvent) {
        let _ = self.emit("setup://step", event);
    }
}

/// Create the project, from step `from` (a retry resumes at the failed step).
/// Returns the project folder once every step has run.
#[tauri::command]
pub async fn create_project(app: AppHandle, spec: NewProject, from: Option<usize>) -> Result<String, AppError> {
    create_with(&app, &home(), &spec, from.unwrap_or(0)).await
}

pub async fn create_with(sink: &dyn StepSink, home: &Path, spec: &NewProject, from: usize) -> Result<String, AppError> {
    let dir = PathBuf::from(&spec.path);
    if from == 0 {
        if let Some(problem) = folder_problem(&dir) {
            return Err(AppError::Project(problem));
        }
        std::fs::create_dir_all(&dir).map_err(|_| {
            AppError::Project("Couldn't create the project folder. Check that you can write there.".into())
        })?;
        // project.godot, the icon and .editorconfig go first: `game apply`
        // merges the starting point's settings into project.godot.
        write_project_file(&dir, &spec.name, &spec.renderer, true)
            .map_err(|e| AppError::Project(format!("Couldn't create project.godot in project path. {e}")))?;
    }
    let mcps = std::env::temp_dir().join(format!("joinery-mcps-{}.json", std::process::id()));
    std::fs::write(&mcps, serde_json::to_string(&spec.custom_mcps).unwrap_or_else(|_| "[]".into()))
        .map_err(|_| AppError::Project("Couldn't prepare a temporary file for your connector choices.".into()))?;
    let project = dir.to_string_lossy().into_owned();
    #[allow(clippy::needless_range_loop)] // the index is also the step's number in events
    for index in from..STEPS.len() {
        sink.step(StepEvent { index, state: "running", warning: String::new(), failure: String::new(), details: String::new() });
        let outcome = run_step(index, home, &dir, &project, spec, &mcps).await;
        match outcome {
            Ok(StepOutcome { skipped, warning }) => sink.step(StepEvent {
                index,
                state: if skipped { "skipped" } else { "done" },
                warning,
                failure: String::new(),
                details: String::new(),
            }),
            Err(details) => {
                let failure = if index == 2 && details.contains("GodotSteam") {
                    "Couldn't download GodotSteam.".to_owned()
                } else {
                    FAILURES[index].to_owned()
                };
                sink.step(StepEvent { index, state: "failed", warning: String::new(), failure: failure.clone(), details: details.clone() });
                let _ = std::fs::remove_file(&mcps);
                return Err(AppError::Cli(format!("{failure}\n{details}")));
            }
        }
    }
    let _ = std::fs::remove_file(&mcps);
    Ok(project)
}

struct StepOutcome {
    skipped: bool,
    warning: String,
}

async fn run_step(index: usize, home: &Path, dir: &Path, project: &str, spec: &NewProject, mcps: &Path) -> Result<StepOutcome, String> {
    let done = |warning: String| Ok(StepOutcome { skipped: false, warning });
    let skip = || Ok(StepOutcome { skipped: true, warning: String::new() });
    match index {
        0 => {
            let from = home.join("godot_addon/joinery");
            let to = dir.join("addons/joinery");
            copy_dir(&from, &to).map_err(|e| e.to_string())?;
            if !to.join("LICENSE").is_file() {
                return Err("The copied addon has no LICENSE.".into());
            }
            done(String::new())
        }
        1 => {
            // Godot's own git metadata, before setup appends its LFS rules.
            write_if_missing(&dir.join(".gitignore"), "# Godot 4+ specific ignores\n.godot/\n/android/\n")?;
            write_if_missing(&dir.join(".gitattributes"), "# Normalize EOL for all files that Git considers text files.\n* text=auto eol=lf\n")?;
            done(String::new())
        }
        2 => {
            let Some(blueprint) = &spec.blueprint else { return skip() };
            write_answers(dir, spec)?;
            let features = format!("--features={}", spec.features.join(","));
            let mut args: Vec<String> = vec![
                "game".into(), "apply".into(), "--project".into(), project.into(),
                "--blueprint".into(), blueprint.clone(), "--no-addon".into(), features,
            ];
            if let Some(id) = spec.steam_app_id.as_ref().filter(|s| !s.is_empty()) {
                args.extend(["--steam-app-id".into(), id.clone()]);
            }
            if let Some(c) = &spec.connect {
                args.extend(["--connect".into(), c.clone()]);
            }
            args.extend(["--history".into(), spec.history.clone()]);
            run_lines(home, &args).await.map(|warning| StepOutcome { skipped: false, warning })
        }
        3 => {
            let mut args: Vec<String> = vec![
                "setup".into(), "--project".into(), project.into(),
                "--tools".into(), spec.tools.join(","),
                "--custom-mcps-file".into(), mcps.to_string_lossy().into_owned(),
            ];
            if spec.blueprint.is_none() {
                args.extend(["--history".into(), spec.history.clone()]);
            }
            run_plain(home, &args).await.map(|_| StepOutcome { skipped: false, warning: String::new() })
        }
        4 => {
            if dir.join("design/brief.md").is_file() || (spec.brief.is_none() && spec.documents.is_empty()) {
                return skip();
            }
            write_answers(dir, spec)?;
            run_plain(home, &["brief".into(), "--project".into(), project.into()]).await?;
            done(String::new())
        }
        5 => {
            if dir.join("art/bible.md").is_file() || (spec.bible.is_none() && spec.references.is_empty()) {
                return skip();
            }
            write_answers(dir, spec)?;
            run_plain(home, &["bible".into(), "--project".into(), project.into()]).await?;
            done(String::new())
        }
        _ => skip(),
    }
}

/// The answer files the CLI reads (and deletes): brief, bible, references, design docs.
fn write_answers(dir: &Path, spec: &NewProject) -> Result<(), String> {
    let put = |name: &str, value: &Value| std::fs::write(dir.join(name), value.to_string()).map_err(|e| e.to_string());
    if let Some(b) = &spec.brief {
        if !dir.join("design/brief.md").is_file() {
            put(".joinery-brief-answers.json", b)?;
        }
    }
    if let Some(b) = &spec.bible {
        if !dir.join("art/bible.md").is_file() {
            put(".joinery-bible-answers.json", b)?;
        }
    }
    if !spec.references.is_empty() {
        put(".joinery-references.json", &Value::Array(spec.references.clone()))?;
    }
    if !spec.documents.is_empty() {
        put(".joinery-design-docs.json", &json!(spec.documents))?;
    }
    Ok(())
}

fn wizard_command(home: &Path, args: &[String]) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(uv_path());
    command
        .arg("run")
        .arg("--project")
        .arg(home)
        .arg("joinery")
        .args(args)
        .env("JOINERY_BACKGROUND", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    command
}

async fn run_plain(home: &Path, args: &[String]) -> Result<String, String> {
    let output = wizard_command(home, args).output().await.map_err(|e| e.to_string())?;
    let mut text = String::from_utf8_lossy(&output.stdout).into_owned();
    text.push_str(&String::from_utf8_lossy(&output.stderr));
    if output.status.success() { Ok(text) } else { Err(text) }
}

/// `game apply`'s JSON lines: a "failed" line is the step's warning (exit 0),
/// a non-zero exit fails the step.
async fn run_lines(home: &Path, args: &[String]) -> Result<String, String> {
    let mut child = wizard_command(home, args).spawn().map_err(|e| e.to_string())?;
    let stdout = child.stdout.take().expect("piped");
    let mut lines = BufReader::new(stdout).lines();
    let mut all = String::new();
    let mut warning = String::new();
    while let Ok(Some(line)) = lines.next_line().await {
        if let Ok(v) = serde_json::from_str::<Value>(&line) {
            if v["state"] == "failed" && v["step"] != "error" {
                warning = v["message"].as_str().unwrap_or_default().to_owned();
            }
        }
        all.push_str(&line);
        all.push('\n');
    }
    let output = child.wait_with_output().await.map_err(|e| e.to_string())?;
    all.push_str(&String::from_utf8_lossy(&output.stderr));
    if output.status.success() { Ok(warning) } else { Err(all) }
}

/// "Create plain project": a stock Godot project flagged for setup on first open.
#[tauri::command]
pub fn create_plain_project(name: String, path: String, renderer: String) -> Result<String, AppError> {
    let dir = PathBuf::from(&path);
    if let Some(problem) = folder_problem(&dir) {
        return Err(AppError::Project(problem));
    }
    std::fs::create_dir_all(&dir)
        .map_err(|_| AppError::Project("Couldn't create the project folder. Check that you can write there.".into()))?;
    write_project_file(&dir, &name, &renderer, false).map_err(|e| AppError::Project(e.to_string()))?;
    write_if_missing(&dir.join(".gitignore"), "# Godot 4+ specific ignores\n.godot/\n/android/\n").map_err(AppError::Project)?;
    write_if_missing(&dir.join(".gitattributes"), "# Normalize EOL for all files that Git considers text files.\n* text=auto eol=lf\n").map_err(AppError::Project)?;
    Ok(path)
}

/// project.godot as the project manager writes it (project_dialog.cpp:4372-4447),
/// plus icon.svg and .editorconfig.
pub fn write_project_file(dir: &Path, name: &str, renderer: &str, joinery_ready: bool) -> std::io::Result<()> {
    let feature = match renderer {
        "mobile" => "Mobile",
        "gl_compatibility" => "GL Compatibility",
        _ => "Forward Plus",
    };
    let method = match renderer {
        "mobile" | "gl_compatibility" => renderer,
        _ => "forward_plus",
    };
    let mut features = ["4.7", feature];
    features.sort();
    let escaped = name.trim().replace('\\', "\\\\").replace('"', "\\\"");
    let mut text = String::from(
        "; Engine configuration file.\n; It's best edited using the editor UI and not directly,\n; since the parameters that go here are not all obvious.\n;\n; Format:\n;   [section] ; section goes between []\n;   param=value ; assign values to parameters\n\nconfig_version=5\n\n",
    );
    text += &format!(
        "[application]\n\nconfig/name=\"{escaped}\"\nconfig/features=PackedStringArray(\"{}\", \"{}\")\nconfig/icon=\"res://icon.svg\"\n\n",
        features[0], features[1]
    );
    text += "[display]\n\nwindow/stretch/mode=\"canvas_items\"\nwindow/stretch/aspect=\"expand\"\n\n";
    if joinery_ready {
        text += "[editor_plugins]\n\nenabled=PackedStringArray(\"res://addons/joinery/plugin.cfg\")\n\n";
    } else {
        text += "[joinery]\n\nsetup_pending=true\n\n";
    }
    text += "[physics]\n\n3d/physics_engine=\"Jolt Physics\"\n\n";
    text += &format!("[rendering]\n\nrendering_device/driver.windows=\"d3d12\"\nrenderer/rendering_method=\"{method}\"\n");
    if method == "gl_compatibility" {
        text += "renderer/rendering_method.mobile=\"gl_compatibility\"\n";
    }
    std::fs::write(dir.join("project.godot"), text)?;
    let joinery_file = format!(
        "# Joinery project file — opens this Godot project in Joinery.\n# The project itself stays a plain Godot project (project.godot).\nformat = 1\nname = \"{escaped}\"\nproject = \"project.godot\"\n"
    );
    std::fs::write(dir.join("project.joinery"), joinery_file)?;
    std::fs::write(dir.join("icon.svg"), include_str!("../resources/default_project_icon.svg"))?;
    std::fs::write(dir.join(".editorconfig"), "root = true\n\n[*]\ncharset = utf-8\n")?;
    Ok(())
}

fn write_if_missing(path: &Path, text: &str) -> Result<(), String> {
    if path.exists() {
        return Ok(());
    }
    std::fs::write(path, text).map_err(|e| e.to_string())
}

fn copy_dir(from: &Path, to: &Path) -> std::io::Result<()> {
    std::fs::create_dir_all(to)?;
    for entry in std::fs::read_dir(from)? {
        let entry = entry?;
        let target = to.join(entry.file_name());
        if entry.file_type()?.is_dir() {
            copy_dir(&entry.path(), &target)?;
        } else {
            std::fs::copy(entry.path(), target)?;
        }
    }
    Ok(())
}

fn last_object(text: &str) -> Option<Value> {
    text.lines().rev().find_map(|l| serde_json::from_str::<Value>(l).ok().filter(Value::is_object))
}

fn first_line(text: &str) -> String {
    text.lines().find(|l| !l.trim().is_empty()).unwrap_or("").trim().to_owned()
}

/// Seconds since the epoch (for the projects list's "opened" stamp).
pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn folder_rules_match_the_project_manager() {
        let base = tempfile::tempdir().unwrap();
        let p = |s: &str| base.path().join(s);
        assert_eq!(folder_problem(Path::new("relative/x")).unwrap(), "The path specified is invalid.");
        assert!(folder_problem(&p("missing/parent/game")).unwrap().starts_with("The parent directory"));
        assert!(folder_problem(&p("new-game")).is_none());
        std::fs::create_dir(p("empty")).unwrap();
        std::fs::create_dir(p("empty/.git")).unwrap();
        assert!(folder_problem(&p("empty")).is_none(), "a .git folder is allowed");
        std::fs::write(p("empty/.gitignore"), "").unwrap();
        assert!(folder_problem(&p("empty")).unwrap().starts_with("This folder isn't empty."));
        std::fs::create_dir(p("busy")).unwrap();
        std::fs::write(p("busy/notes.txt"), "").unwrap();
        assert!(folder_problem(&p("busy")).unwrap().starts_with("This folder isn't empty."));
        std::fs::create_dir(p("game")).unwrap();
        std::fs::write(p("game/project.godot"), "").unwrap();
        assert!(folder_problem(&p("game")).unwrap().starts_with("This folder already has a Godot project."));
        assert!(folder_problem(&p("bad name ")).unwrap().contains("invalid characters"));
        assert!(folder_problem(&p("dollar$game")).unwrap().contains("no quotes, $"));
    }

    #[test]
    fn import_check_finds_a_project() {
        let base = tempfile::tempdir().unwrap();
        let none = check_import(base.path());
        assert!(!none.ok);
        assert!(none.message.starts_with("Please choose a \".joinery\" file"));
        std::fs::write(base.path().join("project.godot"), "").unwrap();
        let by_dir = check_import(base.path());
        assert!(by_dir.ok);
        assert_eq!(by_dir.message, "Valid project found at path.");
        let by_file = check_import(&base.path().join("project.godot"));
        assert_eq!(by_file.folder, base.path().to_string_lossy());
        std::fs::write(base.path().join("project.joinery"), "format = 1\nproject = \"project.godot\"\n").unwrap();
        let by_joinery = check_import(&base.path().join("project.joinery"));
        assert!(by_joinery.ok);
        assert_eq!(by_joinery.folder, base.path().to_string_lossy());
    }

    #[test]
    fn project_file_has_the_renderer_and_plugin() {
        let base = tempfile::tempdir().unwrap();
        write_project_file(base.path(), "My \"Game\"", "gl_compatibility", true).unwrap();
        let text = std::fs::read_to_string(base.path().join("project.godot")).unwrap();
        assert!(text.contains("config/name=\"My \\\"Game\\\"\""));
        assert!(text.contains("config/features=PackedStringArray(\"4.7\", \"GL Compatibility\")"));
        assert!(text.contains("renderer/rendering_method.mobile=\"gl_compatibility\""));
        assert!(text.contains("res://addons/joinery/plugin.cfg"));
        assert!(base.path().join("icon.svg").is_file());
        write_project_file(base.path(), "Plain", "forward_plus", false).unwrap();
        let text = std::fs::read_to_string(base.path().join("project.godot")).unwrap();
        assert!(text.contains("setup_pending=true"));
        assert!(text.contains("PackedStringArray(\"4.7\", \"Forward Plus\")"));
        assert_eq!(project_row(base.path()).name, "Plain");
    }

    #[test]
    fn missing_projects_are_marked() {
        let row = project_row(Path::new("/definitely/not/here/game"));
        assert!(!row.exists);
        assert_eq!(row.name, "game");
        assert!(row.icon.is_none());
        assert!(row.branch.is_none());
    }

    #[test]
    fn project_row_reads_icon_and_git_branch() {
        let base = tempfile::tempdir().unwrap();
        let dir = base.path();
        std::fs::create_dir_all(dir.join("assets")).unwrap();
        std::fs::write(dir.join("assets/logo.png"), b"png").unwrap();
        std::fs::write(
            dir.join("project.godot"),
            "[application]\nconfig/name=\"Yard Day\"\nconfig/icon=\"res://assets/logo.png\"\n",
        )
        .unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join(".git/HEAD"), "ref: refs/heads/feat/yard\n").unwrap();

        let row = project_row(dir);
        assert!(row.exists);
        assert_eq!(row.name, "Yard Day");
        assert_eq!(row.icon.as_deref(), Some("assets/logo.png"));
        assert_eq!(row.branch.as_deref(), Some("feat/yard"));

        // Detached HEAD returns 7-char short hash.
        std::fs::write(dir.join(".git/HEAD"), "0123456789abcdef0123456789abcdef01234567\n").unwrap();
        assert_eq!(git_branch(dir).as_deref(), Some("0123456"));
    }

    #[tokio::test]
    async fn project_details_reads_godot_and_joinery_metadata() {
        let base = tempfile::tempdir().unwrap();
        let dir = base.path();
        write_project_file(dir, "Yard Day", "forward_plus", true).unwrap();
        let mut pg = std::fs::read_to_string(dir.join("project.godot")).unwrap();
        pg = pg.replace(
            "config/name=\"Yard Day\"",
            "config/name=\"Yard Day\"\nconfig/description=\"A cozy yard game\"\nrun/main_scene=\"res://main.tscn\"",
        );
        std::fs::write(dir.join("project.godot"), pg).unwrap();
        std::fs::write(
            dir.join("joinery.toml"),
            "[tools]\nenabled = [\"blender\", \"godot\"]\n\n[[addons.installed]]\nid = \"kenney\"\nname = \"Kenney Assets\"\nenabled = true\n",
        )
        .unwrap();
        std::fs::create_dir_all(dir.join("addons/joinery")).unwrap();
        std::fs::write(dir.join("addons/joinery/plugin.cfg"), "[plugin]\nname=\"Joinery\"\n").unwrap();
        std::fs::create_dir_all(dir.join("art")).unwrap();
        std::fs::write(dir.join("art/bible.md"), "# Bible\n").unwrap();
        std::fs::create_dir_all(dir.join(".joinery/chats")).unwrap();
        std::fs::write(dir.join(".joinery/chats/c1.jsonl"), "{}\n").unwrap();
        std::fs::create_dir_all(dir.join(".git")).unwrap();
        std::fs::write(dir.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();

        let details = project_details(dir.to_string_lossy().into_owned()).await.unwrap();
        assert_eq!(details.name, "Yard Day");
        assert_eq!(details.icon.as_deref(), Some("icon.svg"));
        assert_eq!(details.branch.as_deref(), Some("main"));
        assert_eq!(details.description.as_deref(), Some("A cozy yard game"));
        assert_eq!(details.godot_version.as_deref(), Some("4.7"));
        assert_eq!(details.renderer.as_deref(), Some("Forward+"));
        assert_eq!(details.main_scene.as_deref(), Some("res://main.tscn"));
        assert_eq!(details.tools, vec!["blender", "godot"]);
        assert_eq!(details.plugins, vec!["Joinery", "Kenney Assets"]);
        assert!(details.has_joinery);
        assert!(details.has_art_bible);
        assert_eq!(details.chat_count, 1);
    }
}
