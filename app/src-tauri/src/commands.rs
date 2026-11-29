//! Tauri commands: what the UI can ask of the app.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use joinery_protocol::{UiMessage, UiPrompt};
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};
use tokio::sync::Mutex;

use crate::cli::run_json;
use crate::error::AppError;
use crate::host::{Host, HostSink, HostStatus};
use crate::tools::{agent_ids, repo_for, RepoSource};

/// App state: at most one chat host at a time (phase 1).
#[derive(Default)]
pub struct AppState {
    pub host: Mutex<Option<Host>>,
}

#[derive(Debug, Serialize)]
pub struct ProjectInfo {
    pub path: String,
    pub name: String,
    pub agents: Vec<String>,
    /// The Joinery install the app runs for this project, and why.
    pub repo: String,
    pub repo_source: RepoSource,
}

/// A project folder: an existing directory holding `project.godot` or `joinery.toml`.
pub fn resolve_project(path: &str) -> Result<PathBuf, AppError> {
    let dir = Path::new(path)
        .canonicalize()
        .map_err(|e| AppError::Project(format!("{path}: {e}")))?;
    if !dir.is_dir() {
        return Err(AppError::Project(format!("{} isn't a folder.", dir.display())));
    }
    if !dir.join("project.godot").is_file() && !dir.join("joinery.toml").is_file() {
        return Err(AppError::Project(format!(
            "{} has no project.godot or joinery.toml.",
            dir.display()
        )));
    }
    Ok(dir)
}

/// The game's name from project.godot (`config/name="..."`), else the folder's.
pub fn project_name(dir: &Path) -> String {
    let from_config = std::fs::read_to_string(dir.join("project.godot"))
        .ok()
        .and_then(|text| {
            text.lines()
                .find_map(|l| l.trim().strip_prefix("config/name=").map(str::to_owned))
        })
        .map(|v| v.trim().trim_matches('"').to_owned())
        .filter(|v| !v.is_empty());
    from_config.unwrap_or_else(|| {
        dir.file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default()
    })
}

fn path_str(dir: &Path) -> String {
    dir.to_string_lossy().into_owned()
}

/// A project and the install to run `joinery` from for it.
fn project_and_repo(project: &str, agent: Option<&str>) -> Result<(String, PathBuf), AppError> {
    let dir = resolve_project(project)?;
    let (repo, _) = repo_for(Some(&dir), agent);
    Ok((path_str(&dir), repo))
}

#[tauri::command]
pub async fn open_project(path: String) -> Result<ProjectInfo, AppError> {
    let dir = resolve_project(&path)?;
    let (repo, repo_source) = repo_for(Some(&dir), None);
    Ok(ProjectInfo {
        name: project_name(&dir),
        path: path_str(&dir),
        agents: agent_ids(),
        repo: path_str(&repo),
        repo_source,
    })
}

/// What to open at launch. The project comes from the first argument or
/// `JOINERY_OPEN_PROJECT`; the rest (`JOINERY_START_VIEW`, `JOINERY_THEME`,
/// `JOINERY_OPEN_CHAT`, `JOINERY_SELECT_CHANGE`, `JOINERY_OPEN_PALETTE`) put
/// the window in a given state, for screenshots and checks.
#[derive(Debug, Serialize)]
pub struct Launch {
    pub project: Option<String>,
    pub view: Option<String>,
    pub theme: Option<String>,
    pub chat: Option<String>,
    pub change: Option<String>,
    pub palette: bool,
    /// An asset to preview at launch: JOINERY_PREVIEW.
    pub preview_path: Option<String>,
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

#[tauri::command]
pub fn launch_options() -> Launch {
    let project = std::env::args()
        .skip(1)
        .find(|a| !a.starts_with('-'))
        .or_else(|| env("JOINERY_OPEN_PROJECT"));
    Launch {
        project,
        view: env("JOINERY_START_VIEW"),
        theme: env("JOINERY_THEME"),
        chat: env("JOINERY_OPEN_CHAT"),
        change: env("JOINERY_SELECT_CHANGE"),
        palette: env("JOINERY_OPEN_PALETTE").is_some(),
        preview_path: env("JOINERY_PREVIEW"),
    }
}

/// `joinery chats list`, read natively from the chat files (crate::chats).
#[tauri::command]
pub async fn list_chats(project: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    Ok(Value::Array(tokio::task::spawn_blocking(move || crate::chats::listing(&dir)).await.unwrap_or_default()))
}

/// One chat's record: `{chat, entries}`, read natively (crate::chats).
#[tauri::command]
pub async fn chat_history(project: String, chat_id: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    tokio::task::spawn_blocking(move || crate::chats::read(&dir, &chat_id))
        .await
        .map_err(|e| AppError::Project(e.to_string()))?
        .map_err(AppError::Project)
}

#[tauri::command]
pub async fn list_transactions(project: String) -> Result<Value, AppError> {
    let (dir, repo) = project_and_repo(&project, None)?;
    let value = run_json(&repo, &["transactions", "list", "--project", &dir]).await?;
    crate::cache::put("transactions", Path::new(&dir), &value);
    Ok(value)
}

/// What a listing showed last time (transactions, timeline, assets), or null.
#[tauri::command]
pub fn cached_listing(kind: String, project: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    if !matches!(kind.as_str(), "transactions" | "timeline") {
        return Err(AppError::Project(format!("No cached {kind}.")));
    }
    Ok(crate::cache::get(&kind, &dir).unwrap_or(Value::Null))
}

/// Start the listing worker for this project's install, so the first listing is quick.
#[tauri::command]
pub async fn warm_up(project: Option<String>) -> Result<(), AppError> {
    let dir = project.as_deref().and_then(|p| resolve_project(p).ok());
    let (repo, _) = repo_for(dir.as_deref(), None);
    crate::worker::warm(&repo).await;
    Ok(())
}

/// Accepted changes on the project's timeline, newest first (`joinery timeline list`).
#[tauri::command]
pub async fn list_timeline(project: String, limit: Option<u32>) -> Result<Value, AppError> {
    let (dir, repo) = project_and_repo(&project, None)?;
    let limit = limit.unwrap_or(50).clamp(1, 500).to_string();
    let value = run_json(
        &repo,
        &["timeline", "list", "--project", &dir, "--json", "--limit", &limit],
    )
    .await?;
    crate::cache::put("timeline", Path::new(&dir), &value);
    Ok(value)
}

/// The project's assets and tools (`joinery workspace`). Without `refresh`, the
/// listing the last run kept in `.joinery/cache/workspace.json` is returned
/// when there is one, so opening Assets runs nothing.
#[tauri::command]
pub async fn list_assets(project: String, refresh: Option<bool>) -> Result<Value, AppError> {
    let (dir, repo) = project_and_repo(&project, None)?;
    if !refresh.unwrap_or(false) {
        let cached = Path::new(&dir).join(".joinery/cache/workspace.json");
        if let Ok(text) = std::fs::read_to_string(&cached) {
            if let Ok(mut value @ Value::Object(_)) = serde_json::from_str::<Value>(&text) {
                value["cached"] = Value::Bool(true);
                return Ok(value);
            }
        }
    }
    run_json(&repo, &["workspace", "--project", &dir]).await
}

/// Every agent and whether it is installed and signed in (`joinery connect status`).
#[tauri::command]
pub async fn connect_status(project: String) -> Result<Value, AppError> {
    let (dir, repo) = project_and_repo(&project, None)?;
    run_json(&repo, &["connect", "status", "--project", &dir]).await
}

/// The tools enabled for the project: `[tools] enabled` in its joinery.toml.
#[tauri::command]
pub fn project_tools(project: String) -> Result<Vec<String>, AppError> {
    let dir = resolve_project(&project)?;
    Ok(enabled_tools(&dir))
}

pub fn enabled_tools(dir: &Path) -> Vec<String> {
    let Ok(text) = std::fs::read_to_string(dir.join("joinery.toml")) else {
        return Vec::new();
    };
    let Ok(doc) = text.parse::<toml::Table>() else {
        return Vec::new();
    };
    doc.get("tools")
        .and_then(|t| t.get("enabled"))
        .and_then(|e| e.as_array())
        .map(|list| list.iter().filter_map(|v| v.as_str().map(str::to_owned)).collect())
        .unwrap_or_default()
}

/// Accept or reject a change. While this project's host runs, the decision
/// goes over its pipe, as the editor's click does (the outcome comes back as
/// an event); otherwise through `joinery transactions accept|reject`.
#[tauri::command]
pub async fn decide(
    state: State<'_, AppState>,
    project: String,
    transaction_id: String,
    accept: bool,
) -> Result<Value, AppError> {
    {
        // Over the pipe while this project's host runs; the lock isn't held for a CLI call.
        let host = state.host.lock().await;
        let dir = path_str(&resolve_project(&project)?);
        if let Some(h) = host.as_ref().filter(|h| h.project == dir && h.is_alive()) {
            return decide_with(Some(h), &project, &transaction_id, accept).await;
        }
    }
    decide_with(None, &project, &transaction_id, accept).await
}

/// `decide`, given the running host (if any).
pub async fn decide_with(
    host: Option<&Host>,
    project: &str,
    transaction_id: &str,
    accept: bool,
) -> Result<Value, AppError> {
    let transaction_id = transaction_id.to_owned();
    let (dir, repo) = project_and_repo(project, None)?;
    if !valid_tx(&transaction_id) {
        return Err(AppError::Project("Choose the change to decide.".into()));
    }
    {
        if let Some(host) = host.filter(|h| h.project == dir && h.is_alive()) {
            host.send(&UiMessage::Decision {
                transaction_id: transaction_id.clone(),
                accept,
            })?;
            return Ok(serde_json::json!({"transaction_id": transaction_id, "sent": true}));
        }
    }
    let action = if accept { "accept" } else { "reject" };
    run_json(&repo, &["transactions", action, "--project", &dir, "--id", &transaction_id]).await
}

/// Undo an accepted change (`joinery transactions revert`): its files go back,
/// recorded on the timeline. A discarded change has nothing to undo.
#[tauri::command]
pub async fn revert_change(project: String, transaction_id: String) -> Result<Value, AppError> {
    let (dir, repo) = project_and_repo(&project, None)?;
    if !valid_tx(&transaction_id) {
        return Err(AppError::Project("Choose the change to undo.".into()));
    }
    run_json(&repo, &["transactions", "revert", "--project", &dir, "--id", &transaction_id]).await
}

fn valid_tx(id: &str) -> bool {
    id.len() == 32 && id.chars().all(|c| c.is_ascii_hexdigit())
}

/// Tauri events: `host://event` (every host line as JSON), `host://status`,
/// `host://log` (stderr and non-JSON stdout), `editor://action`.
struct WindowSink(AppHandle);

#[derive(Serialize, Clone)]
struct LogLine {
    stream: &'static str,
    line: String,
}

impl HostSink for WindowSink {
    fn event(&self, event: Value) {
        let _ = self.0.emit("host://event", event);
    }
    fn status(&self, status: HostStatus) {
        let _ = self.0.emit("host://status", status);
    }
    fn log(&self, stream: &'static str, line: String) {
        let _ = self.0.emit("host://log", LogLine { stream, line });
    }
    fn editor_request(&self, event: Value) {
        let _ = self.0.emit("editor://action", event);
    }
}

#[tauri::command]
pub async fn start_chat(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    agent: String,
) -> Result<(), AppError> {
    if !agent_ids().contains(&agent) {
        return Err(AppError::Host(format!("Unknown agent: {agent}")));
    }
    // The install the project's hooks run, so the host never rewires them.
    let (dir, repo) = project_and_repo(&project, Some(&agent))?;
    let mut slot = state.host.lock().await;
    if let Some(old) = slot.take() {
        old.stop().await;
    }
    let command = Host::chat_command(&repo, &dir, &agent);
    *slot = Some(Host::spawn(dir, command, Arc::new(WindowSink(app)))?);
    Ok(())
}

#[tauri::command]
pub async fn stop_chat(app: AppHandle, state: State<'_, AppState>) -> Result<(), AppError> {
    let host = state.host.lock().await.take();
    match host {
        Some(host) => host.stop().await,
        None => {
            let _ = app.emit("host://status", HostStatus::Stopped);
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn host_status(state: State<'_, AppState>) -> Result<HostStatus, AppError> {
    Ok(state
        .host
        .lock()
        .await
        .as_ref()
        .map(Host::status)
        .unwrap_or(HostStatus::Stopped))
}

#[tauri::command]
pub async fn send_message(
    state: State<'_, AppState>,
    text: String,
    chat_id: Option<String>,
) -> Result<(), AppError> {
    if text.trim().is_empty() {
        return Err(AppError::Host("Write what to change first.".into()));
    }
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&UiMessage::Prompt(UiPrompt {
        text,
        chat_id: chat_id.unwrap_or_default(),
        ..Default::default()
    }))
}

#[tauri::command]
pub async fn cancel_turn(state: State<'_, AppState>) -> Result<(), AppError> {
    let host = state.host.lock().await;
    match host.as_ref() {
        Some(host) => host.send(&UiMessage::Cancel { all: false }),
        None => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn project_needs_a_marker_file() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().to_string_lossy().into_owned();
        assert!(resolve_project(&path).is_err());
        std::fs::write(
            dir.path().join("project.godot"),
            "[application]\nconfig/name=\"Yard Day\"\n",
        )
        .unwrap();
        let found = resolve_project(&path).unwrap();
        assert_eq!(project_name(&found), "Yard Day");
        assert!(resolve_project("/definitely/not/here").is_err());
    }

    #[test]
    fn name_falls_back_to_the_folder() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("joinery.toml"), "").unwrap();
        let found = resolve_project(&dir.path().to_string_lossy()).unwrap();
        assert_eq!(
            project_name(&found),
            found.file_name().unwrap().to_string_lossy()
        );
    }

    #[test]
    fn enabled_tools_come_from_joinery_toml() {
        let dir = tempfile::tempdir().unwrap();
        assert!(enabled_tools(dir.path()).is_empty());
        std::fs::write(
            dir.path().join("joinery.toml"),
            "[tools]\nenabled = [\"blender\", \"godot\", \"krita\"]\n\n[game]\nblueprint = \"x\"\n",
        )
        .unwrap();
        assert_eq!(enabled_tools(dir.path()), ["blender", "godot", "krita"]);
        std::fs::write(dir.path().join("joinery.toml"), "not = [toml").unwrap();
        assert!(enabled_tools(dir.path()).is_empty());
    }

    #[test]
    fn asset_info_reads_the_lock_and_refuses_paths_outside() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("project.godot"), "").unwrap();
        std::fs::create_dir_all(dir.path().join("art")).unwrap();
        std::fs::write(dir.path().join("art/a.png"), b"12345").unwrap();
        std::fs::write(
            dir.path().join("joinery.lock"),
            "version = 1\n\n[[asset]]\npath = \"art/a.png\"\nsha256 = \"x\"\norigin = \"tool-created\"\ntool = \"krita\"\nrecipe = \"recipes/r.toml\"\n",
        )
        .unwrap();
        let p = dir.path().to_string_lossy().into_owned();
        let info = asset_info(p.clone(), "art/a.png".into()).unwrap();
        assert_eq!(info["size"], 5);
        assert_eq!(info["lock"]["tool"], "krita");
        assert_eq!(info["lock"]["recipe"], "recipes/r.toml");
        assert!(asset_info(p.clone(), "art/none.png".into()).unwrap()["lock"].is_null());
        assert_eq!(read_text(p.clone(), "art/a.png".into()).unwrap(), "12345");
        assert!(read_text(p.clone(), "../../etc/hosts".into()).is_err());
        assert!(read_text(p, "/etc/hosts".into()).is_err());
    }

    #[test]
    fn transaction_ids_are_checked() {
        assert!(valid_tx("f47324e8a2fc4951af65d49cde7c2846"));
        assert!(!valid_tx("f47324e8"));
        assert!(!valid_tx("--project /etc/f47324e8a2fc4951af65d49c"));
    }
}

/// A timing mark from the UI ("first-frame", "project-ready"), written as
/// `PERF <name> <unix ms>` to the file in `JOINERY_PERF_LOG` when it is set.
#[tauri::command]
pub fn perf_mark(name: String) {
    let Some(path) = std::env::var_os("JOINERY_PERF_LOG") else { return };
    let ms = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_millis());
    use std::io::Write;
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(path) {
        let _ = writeln!(f, "PERF {name} {ms}");
    }
}

/// A cached, downscaled copy of a project image for the Assets grid (its path), or null.
#[tauri::command]
pub async fn thumbnail(project: String, path: String) -> Result<Option<String>, AppError> {
    let dir = resolve_project(&project)?;
    let source = dir.join(&path);
    // Only files inside the project.
    let Ok(source) = source.canonicalize() else { return Ok(None) };
    if !source.starts_with(&dir) {
        return Ok(None);
    }
    Ok(tokio::task::spawn_blocking(move || crate::cache::thumbnail(&source))
        .await
        .ok()
        .flatten()
        .map(|p| p.to_string_lossy().into_owned()))
}

/// A project file inside the project (no traversal or links out of it).
fn project_file(project: &str, path: &str) -> Result<PathBuf, AppError> {
    let dir = resolve_project(project)?;
    let full = dir.join(path).canonicalize().map_err(|_| AppError::Project(format!("{path} isn't in the project.")))?;
    if !full.starts_with(&dir) || Path::new(path).is_absolute() {
        return Err(AppError::Project(format!("{path} isn't in the project.")));
    }
    Ok(full)
}

/// What the preview shows beside the asset: its size and change time, and its
/// joinery.lock entry (origin, owning tool, recipe).
#[tauri::command]
pub fn asset_info(project: String, path: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let full = project_file(&project, &path).ok();
    let meta = full.as_ref().and_then(|f| std::fs::metadata(f).ok());
    let modified = meta
        .as_ref()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map_or(0, |d| d.as_secs());
    let lock = std::fs::read_to_string(dir.join("joinery.lock"))
        .ok()
        .and_then(|t| t.parse::<toml::Table>().ok())
        .and_then(|doc| {
            doc.get("asset")?.as_array()?.iter().find_map(|a| {
                let t = a.as_table()?;
                (t.get("path")?.as_str()? == path).then(|| {
                    let s = |k: &str| t.get(k).and_then(|v| v.as_str()).unwrap_or_default().to_owned();
                    serde_json::json!({"origin": s("origin"), "tool": s("tool"), "recipe": s("recipe"), "sha256": s("sha256")})
                })
            })
        });
    Ok(serde_json::json!({
        "exists": meta.is_some(),
        "size": meta.as_ref().map_or(0, |m| m.len()),
        "modified": modified,
        "lock": lock,
    }))
}

/// A text file for the preview (scenes, scripts, materials), at most 400 KB.
#[tauri::command]
pub fn read_text(project: String, path: String) -> Result<String, AppError> {
    let full = project_file(&project, &path)?;
    let bytes = std::fs::read(&full).map_err(|e| AppError::Project(e.to_string()))?;
    let cut = &bytes[..bytes.len().min(400_000)];
    Ok(String::from_utf8_lossy(cut).into_owned())
}
