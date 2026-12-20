//! Tauri commands: what the UI can ask of the app.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use joinery_protocol::{Selection, UiMessage, UiPrompt};
use serde::Serialize;
use serde_json::{Map, Value};
use tauri::{AppHandle, Emitter, State};

use crate::cli::run_json;
use crate::error::AppError;
use crate::host::{Host, HostSink, HostStatus};
use crate::tools::{agent_ids, repo_for, RepoSource};

/// App state: the project's chat host. One host serves every chat of the
/// project: the chat on screen runs its turn as the host's main turn, and a
/// message from another chat while that one works runs beside it as a chat task
/// (`chat_task`, bridge/crew.py), up to the project's `[agents] parallel`.
/// The host holds the project's lease, so a second host on it can't start.
#[derive(Default)]
pub struct AppState {
    pub host: tokio::sync::Mutex<Option<Host>>,
    /// The chat the host's main turn runs in ("" for a new chat until it is named).
    pub main_chat: Arc<std::sync::Mutex<String>>,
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

/// A project folder: an existing directory holding `project.godot` or `joinery.toml`,
/// or a `.joinery` / `project.godot` file inside one.
pub fn resolve_project(path: &str) -> Result<PathBuf, AppError> {
    let raw = Path::new(path);
    let target = if let Some(dir) = crate::setup::resolve_joinery_file(raw) {
        dir
    } else if raw.file_name().is_some_and(|f| f == "project.godot") {
        raw.parent().map(Path::to_path_buf).unwrap_or_else(|| raw.to_path_buf())
    } else {
        raw.to_path_buf()
    };
    let dir = target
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
    /// Running for tests, never taking focus (JOINERY_BACKGROUND or `--background`):
    /// no desktop notifications.
    pub background: bool,
    /// Show the zero-projects empty state without touching saved recent projects.
    pub empty_projects: bool,
}

fn env(name: &str) -> Option<String> {
    std::env::var(name).ok().filter(|v| !v.is_empty())
}

#[tauri::command]
pub fn launch_options() -> Launch {
    // Skips option values (`--repo <path>`), so only the project is taken as one.
    let project = crate::tools::launch_project(std::env::args()).or_else(|| env("JOINERY_OPEN_PROJECT"));
    Launch {
        project,
        view: env("JOINERY_START_VIEW"),
        theme: env("JOINERY_THEME"),
        chat: env("JOINERY_OPEN_CHAT"),
        change: env("JOINERY_SELECT_CHANGE"),
        palette: env("JOINERY_OPEN_PALETTE").is_some(),
        preview_path: env("JOINERY_PREVIEW"),
        background: env("JOINERY_BACKGROUND").is_some() || std::env::args().any(|a| a == "--background"),
        empty_projects: env("JOINERY_EMPTY_PROJECTS").is_some() || std::env::args().any(|a| a == "--empty-projects"),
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
/// an event); otherwise through `joinery transactions accept|reject`. `key`
/// (the chat that made it) is accepted for callers that know it. `decided_from`
/// and `decided_via` name the paired device a relayed decision came from
/// (Joinery Remote, ADR 0093), for the change's history and Timeline entry.
#[tauri::command]
pub async fn decide(
    state: State<'_, AppState>,
    project: String,
    transaction_id: String,
    accept: bool,
    key: Option<String>,
    decided_from: Option<String>,
    decided_via: Option<String>,
) -> Result<Value, AppError> {
    let _ = key;
    let device = Device::new(decided_from.as_deref(), decided_via.as_deref());
    {
        // Over the pipe while this project's host runs (it owns every chat's
        // changes, its chat tasks' too); the lock isn't held for a CLI call.
        let host = state.host.lock().await;
        let dir = path_str(&resolve_project(&project)?);
        if let Some(h) = host.as_ref().filter(|h| h.project == dir && h.is_alive()) {
            return decide_with(Some(h), &project, &transaction_id, accept, &device).await;
        }
    }
    decide_with(None, &project, &transaction_id, accept, &device).await
}

/// The paired device a decision was relayed from; empty for the user's own click.
#[derive(Debug, Default, Clone, PartialEq, Eq)]
pub struct Device {
    /// Its name, for the Timeline ("Ana's iPhone").
    pub from: String,
    /// `remote:<device id>`.
    pub via: String,
}

impl Device {
    /// As the host reads them (bridge/stdio.py `decided_from`, `decided_via`): the
    /// name on one line, at most 60 characters; `via` only in its own shape.
    pub fn new(from: Option<&str>, via: Option<&str>) -> Self {
        let via = via.unwrap_or_default();
        let id = via.strip_prefix("remote:").unwrap_or_default();
        let known = !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        let from: String = from.unwrap_or_default().split_whitespace().collect::<Vec<_>>().join(" ").chars().take(60).collect();
        Self { from, via: if known { via.to_owned() } else { String::new() } }
    }
}

/// `decide`, given the running host (if any).
pub async fn decide_with(
    host: Option<&Host>,
    project: &str,
    transaction_id: &str,
    accept: bool,
    device: &Device,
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
                decided_from: device.from.clone(),
                decided_via: device.via.clone(),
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
/// The window, the host's id for the live channel (its project folder), and
/// the chat its main turn runs in.
pub struct WindowSink {
    app: AppHandle,
    project: String,
    main_chat: Arc<std::sync::Mutex<String>>,
}

#[derive(Serialize, Clone)]
struct LogLine {
    stream: &'static str,
    line: String,
}

/// The event as the live channel files it: a main-turn event (no `chat_id`, no
/// `task_id`) under the chat the main turn runs in, so the Whiteboard groups each
/// chat's work apart while several chats work at once.
pub fn with_main_chat(event: &Value, main_chat: &str) -> Option<Value> {
    let has = |k: &str| event.get(k).and_then(Value::as_str).is_some_and(|v| !v.is_empty());
    if main_chat.is_empty() || has("chat_id") || has("task_id") {
        return None;
    }
    let mut owned = event.clone();
    owned["chat_id"] = Value::String(main_chat.to_owned());
    Some(owned)
}

impl HostSink for WindowSink {
    fn event(&self, event: Value) {
        let kind = event.get("kind").and_then(Value::as_str).unwrap_or_default();
        let task = event.get("task_id").and_then(Value::as_str).unwrap_or_default();
        if kind == "chat" && task.is_empty() {
            if let Some(id) = event.get("chat_id").and_then(Value::as_str).filter(|s| !s.is_empty()) {
                *self.main_chat.lock().unwrap() = id.to_owned();
            }
        }
        // The Whiteboard's live channel reads every host's work (src/live.rs).
        use tauri::Manager;
        if let Some(hub) = self.app.try_state::<Arc<crate::live::LiveHub>>() {
            let main = self.main_chat.lock().unwrap().clone();
            match with_main_chat(&event, &main) {
                Some(filed) => hub.ingest(&self.project, &filed),
                None => hub.ingest(&self.project, &event),
            }
        }
        let _ = self.app.emit("host://event", event);
    }
    fn status(&self, status: HostStatus) {
        let _ = self.app.emit("host://status", status);
    }
    fn log(&self, stream: &'static str, line: String) {
        let _ = self.app.emit("host://log", LogLine { stream, line });
    }
    fn editor_request(&self, event: Value) {
        let _ = self.app.emit("editor://action", event);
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
    // A custom endpoint (Settings → Agent) is read by the host itself (joinery/custom_endpoint.py).
    let mut slot = state.host.lock().await;
    if let Some(old) = slot.take() {
        old.stop().await;
    }
    state.main_chat.lock().unwrap().clear();
    let command = Host::chat_command(&repo, &dir, &agent);
    let sink = Arc::new(WindowSink { app, project: dir.clone(), main_chat: state.main_chat.clone() });
    *slot = Some(Host::spawn(dir, command, sink)?);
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

/// The prompt line for a request: the reply mode ("auto" unless it is one the host
/// knows) and the model chosen for this project's agent ("" = Automatic), as the
/// addon sends its `selection`. The mode decides the effort, so effort stays "".
/// `targets` are the context chips in the addon's shape (`flat_targets`).
fn prompt_message(
    text: String,
    chat_id: Option<String>,
    mode: Option<String>,
    model: Option<String>,
    targets: Vec<Map<String, Value>>,
) -> UiMessage {
    let mode = mode
        .filter(|m| matches!(m.as_str(), "auto" | "fast" | "thorough"))
        .unwrap_or_else(|| "auto".to_owned());
    UiMessage::Prompt(UiPrompt {
        text,
        chat_id: chat_id.unwrap_or_default(),
        selection: Selection {
            mode,
            model: model.map(|m| m.trim().to_owned()).unwrap_or_default(),
            ..Default::default()
        },
        targets: flat_targets(targets),
        ..Default::default()
    })
}

/// The reasoning efforts a request may ask for, least first (`bridge.models.EFFORT_ORDER`).
const EFFORTS: [&str; 8] = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"];

/// The effort chosen in the composer's model menu, on a line that carries a
/// `selection` (a request, a to-do's Go, `/variants`, `/debug`). "" or a level the
/// host doesn't know is Automatic: the mode decides it (ADR 0098).
pub fn with_effort(message: UiMessage, effort: Option<String>) -> UiMessage {
    let effort = effort.map(|e| e.trim().to_lowercase()).filter(|e| EFFORTS.contains(&e.as_str()));
    let Some(effort) = effort else { return message };
    match message {
        UiMessage::Prompt(mut prompt) => {
            prompt.selection.effort = effort;
            UiMessage::Prompt(prompt)
        }
        UiMessage::Raw(mut line) => {
            if let Some(selection) = line.get_mut("selection").and_then(Value::as_object_mut) {
                selection.insert("effort".into(), Value::String(effort));
            }
            UiMessage::Raw(line)
        }
        other => other,
    }
}

/// The chips as the Godot addon sends them (target_chip.gd, joinery/parts.py
/// `Part.target`): flat dicts of strings, each with a non-empty `id`. Numbers and
/// booleans become their text, as the host would make them; anything nested is
/// dropped, and a chip without an id isn't sent.
fn flat_targets(targets: Vec<Map<String, Value>>) -> Vec<Map<String, Value>> {
    targets
        .into_iter()
        .map(|t| {
            t.into_iter()
                .filter_map(|(k, v)| match v {
                    Value::String(s) => Some((k, Value::String(s))),
                    Value::Number(n) => Some((k, Value::String(n.to_string()))),
                    Value::Bool(b) => Some((k, Value::String(b.to_string()))),
                    _ => None,
                })
                .collect::<Map<String, Value>>()
        })
        .filter(|t| t.get("id").and_then(Value::as_str).is_some_and(|id| !id.trim().is_empty()))
        .collect()
}

/// A message from a chat that isn't the main turn's, while that one works: it runs
/// beside it as that chat's own turn (`chat_task`; bridge/stdio.py). `reference`
/// names a new chat's view until the host names the chat (`task` and `chat_wait`
/// events carry it back as `ref`).
pub fn chat_task_message(prompt: UiMessage, reference: &str) -> Result<UiMessage, AppError> {
    let mut line = serde_json::to_value(prompt).map_err(|e| AppError::Host(e.to_string()))?;
    line["kind"] = Value::String("chat_task".into());
    line["ref"] = Value::String(reference.to_owned());
    Ok(UiMessage::Raw(line))
}

/// Send a request. `task`: run it as a chat task beside the main turn (another
/// chat is working); otherwise it is the main turn, in `chat_id`.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn send_message(
    state: State<'_, AppState>,
    text: String,
    chat_id: Option<String>,
    mode: Option<String>,
    model: Option<String>,
    targets: Option<Vec<Map<String, Value>>>,
    task: Option<bool>,
    reference: Option<String>,
    effort: Option<String>,
) -> Result<(), AppError> {
    if text.trim().is_empty() {
        return Err(AppError::Host("Write what to change first.".into()));
    }
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    let chat = chat_id.clone().unwrap_or_default();
    let prompt = with_effort(prompt_message(text, chat_id, mode, model, targets.unwrap_or_default()), effort);
    if task.unwrap_or(false) {
        let reference = reference.unwrap_or_default();
        if reference.len() > 64 || reference.chars().any(|c| c.is_control()) {
            return Err(AppError::Host("Unknown chat.".into()));
        }
        return host.send(&chat_task_message(prompt, &reference)?);
    }
    *state.main_chat.lock().unwrap() = chat;
    host.send(&prompt)
}

/// The Stop line: a chat task's own (`task_id`), else the main turn's (`all`: its
/// tasks too, a paired device's "Stop all").
pub fn cancel_message(task_id: Option<&str>, all: bool) -> UiMessage {
    match task_id.filter(|t| !t.is_empty()) {
        Some(task) => UiMessage::Raw(serde_json::json!({"kind": "cancel", "task_id": task})),
        None => UiMessage::Cancel { all },
    }
}

/// Stop a turn: a chat task's (`task_id`), or the main turn.
#[tauri::command]
pub async fn cancel_turn(state: State<'_, AppState>, task_id: Option<String>, all: Option<bool>) -> Result<(), AppError> {
    let host = state.host.lock().await;
    match host.as_ref() {
        Some(host) => host.send(&cancel_message(task_id.as_deref(), all.unwrap_or(false))),
        None => Ok(()),
    }
}

/// The answer to a paired device's `remote_action` (Joinery Remote, ADR 0093): what
/// came of it, for the device. `reference` is the action's `ref`, as the host sent it.
pub fn remote_ack_message(reference: &str, ok: bool, text: &str) -> Result<UiMessage, AppError> {
    if reference.is_empty() || reference.len() > 64 || !reference.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(AppError::Host("Unknown remote action.".into()));
    }
    // One line of plain words, as the device shows it.
    let text: String = text.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect();
    Ok(UiMessage::RemoteAck { reference: reference.to_owned(), ok, text })
}

/// Tell the host what the app did with a device's action. Without a host there is
/// nobody waiting for the answer.
#[tauri::command]
pub async fn remote_ack(state: State<'_, AppState>, reference: String, ok: bool, text: Option<String>) -> Result<(), AppError> {
    let message = remote_ack_message(&reference, ok, text.as_deref().unwrap_or_default())?;
    let host = state.host.lock().await;
    match host.as_ref() {
        Some(host) => host.send(&message),
        None => Ok(()),
    }
}

/// "Stop it now" on a hand-over offer: the phone's request that still holds the
/// project is stopped, and this app's host takes over (joinery/remote/handoff.py).
#[tauri::command]
pub async fn handover_stop(state: State<'_, AppState>) -> Result<(), AppError> {
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&UiMessage::HandoverStop)
}

/// The look's approval as the host reads it (bridge/stdio.py `art_approval`): bound to
/// the exact bytes the user saw, by their hash. Only the user's click sends it.
pub fn art_approval_message(sha256: &str, allow_open: bool) -> Result<UiMessage, AppError> {
    if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::Host("Review the look before approving it.".into()));
    }
    let mut line = serde_json::json!({"kind": "art_approval", "sha256": sha256.to_ascii_lowercase()});
    if allow_open {
        // The user chose to approve it with sections still open (the sheet lists them).
        line["allow_open"] = Value::Bool(true);
    }
    Ok(UiMessage::Raw(line))
}

/// The user's record of where files with no recorded origin came from
/// (joinery/origin_record.py): the files they confirmed, the list's hash, a note.
pub fn origin_record_message(paths: &[String], sha256: &str, note: &str, reference: bool) -> Result<UiMessage, AppError> {
    let bad = |p: &String| p.is_empty() || p.len() > 1000 || p.starts_with('/') || p.split('/').any(|part| part == "..");
    if paths.is_empty() || paths.len() > 1000 || paths.iter().any(bad) {
        return Err(AppError::Host("Choose the files to record.".into()));
    }
    if sha256.len() != 64 || !sha256.chars().all(|c| c.is_ascii_hexdigit()) {
        return Err(AppError::Host("Look at the list of files again before recording them.".into()));
    }
    let note: String = note.split_whitespace().collect::<Vec<_>>().join(" ").chars().take(300).collect();
    Ok(UiMessage::Raw(serde_json::json!({
        "kind": "origin_record",
        "paths": paths,
        "sha256": sha256.to_ascii_lowercase(),
        "note": note,
        "reference": reference,
    })))
}

/// Ask the host for the look as it is now: it answers with an `art_review` event.
#[tauri::command]
pub async fn art_review(state: State<'_, AppState>) -> Result<(), AppError> {
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&UiMessage::Raw(serde_json::json!({"kind": "art_review"})))
}

/// "Approve look": the host records the approval and answers `art_approved`.
#[tauri::command]
pub async fn art_approve(state: State<'_, AppState>, sha256: String, allow_open: Option<bool>) -> Result<(), AppError> {
    let message = art_approval_message(&sha256, allow_open.unwrap_or(false))?;
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&message)
}

/// The files under art/ or audio/ with no recorded origin: the host answers `origin_review`.
#[tauri::command]
pub async fn origin_review(state: State<'_, AppState>) -> Result<(), AppError> {
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&UiMessage::Raw(serde_json::json!({"kind": "origin_review"})))
}

/// "Record": the host records the files as the user's import and answers `origin_recorded`.
#[tauri::command]
pub async fn origin_record(
    state: State<'_, AppState>,
    paths: Vec<String>,
    sha256: String,
    note: Option<String>,
    reference: Option<bool>,
) -> Result<(), AppError> {
    let message = origin_record_message(&paths, &sha256, note.as_deref().unwrap_or(""), reference.unwrap_or(true))?;
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&message)
}

/// Go or Cancel on a to-do waiting for Go: `todo_go` (the work starts as a request
/// of its own, with the reply mode and model) or `todo_cancel`.
pub fn todo_message(todo_id: &str, go: bool, mode: Option<String>, model: Option<String>) -> Result<UiMessage, AppError> {
    if todo_id.is_empty() || todo_id.len() > 64 || !todo_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(AppError::Host("That to-do is no longer waiting for Go.".into()));
    }
    if !go {
        return Ok(UiMessage::Raw(serde_json::json!({"kind": "todo_cancel", "todo_id": todo_id})));
    }
    let UiMessage::Prompt(prompt) = prompt_message("Go".into(), None, mode, model, vec![]) else { unreachable!() };
    Ok(UiMessage::Raw(serde_json::json!({"kind": "todo_go", "todo_id": todo_id, "selection": prompt.selection})))
}

/// A slash command the chat host runs itself, as the addon's sidebar sent it
/// (godot_addon/joinery/chat_bridge.gd): `/playtest [focus]`, `/design`,
/// `/sound-pass [focus]`, `/remember <text>`, `/idle [now|clear]`, and
/// `/variants [N] <request>` (a prompt line of kind `variants_start`). The webview
/// names the command; the line is built here, never taken from it.
pub fn host_command_message(command: &str, words: &str, mode: Option<String>, model: Option<String>) -> Result<UiMessage, AppError> {
    let words = words.trim();
    if words.len() > 4000 {
        return Err(AppError::Host("That is too long for a command.".into()));
    }
    let need = |what: &str| -> Result<(), AppError> {
        if words.is_empty() {
            Err(AppError::Host(format!("Add {what} after the command.")))
        } else {
            Ok(())
        }
    };
    Ok(UiMessage::Raw(match command {
        "playtest" => serde_json::json!({"kind": "playtest_start", "focus": words}),
        "design" => serde_json::json!({"kind": "design_start", "deep": true}),
        "sound-pass" => serde_json::json!({"kind": "sound_pass_start", "focus": words, "scene": ""}),
        "remember" => {
            need("the rule to remember")?;
            serde_json::json!({"kind": "remember", "text": words})
        }
        "idle" => {
            let action = words.to_lowercase();
            if !["", "now", "clear"].contains(&action.as_str()) {
                return Err(AppError::Host("Use /idle, /idle now or /idle clear.".into()));
            }
            serde_json::json!({"kind": "idle", "action": action})
        }
        "variants" => {
            need("the request to try a few ways")?;
            let prompt = prompt_message(format!("/variants {words}"), None, mode, model, vec![]);
            let mut line = serde_json::to_value(prompt).map_err(|e| AppError::Host(e.to_string()))?;
            line["kind"] = Value::String("variants_start".into());
            line
        }
        // /debug [what goes wrong], or /debug report <id> for a player's bug report.
        "debug" => {
            let mut line = match words.strip_prefix("report ") {
                Some(id) if !id.trim().is_empty() => serde_json::json!({"kind": "debug_start", "report": id.trim()}),
                _ => serde_json::json!({"kind": "debug_start", "error": words}),
            };
            let UiMessage::Prompt(prompt) = prompt_message("/debug".into(), None, mode, model, vec![]) else { unreachable!() };
            line["selection"] = serde_json::to_value(prompt.selection).map_err(|e| AppError::Host(e.to_string()))?;
            line
        }
        // A check's follow-up, as the sidebar's buttons sent it: /match's Fix all,
        // /tidy's Remove (every sure finding), /cut's Write (the polish list).
        "match-fix" => serde_json::json!({"kind": "match_fix", "areas": [], "findings": []}),
        "tidy-remove" => serde_json::json!({"kind": "tidy_remove", "ids": []}),
        "cut-write" => serde_json::json!({"kind": "cut_write", "cuts": []}),
        "models" => serde_json::json!({"kind": "models_request"}),
        _ => return Err(AppError::Host(format!("/{command} isn't a command Joinery knows."))),
    }))
}

#[tauri::command]
pub async fn host_command(
    state: State<'_, AppState>,
    command: String,
    words: Option<String>,
    mode: Option<String>,
    model: Option<String>,
    effort: Option<String>,
) -> Result<(), AppError> {
    let message = with_effort(host_command_message(&command, words.as_deref().unwrap_or_default(), mode, model)?, effort);
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&message)
}

#[tauri::command]
pub async fn todo_decide(
    state: State<'_, AppState>,
    todo_id: String,
    go: bool,
    mode: Option<String>,
    model: Option<String>,
    effort: Option<String>,
) -> Result<(), AppError> {
    let message = with_effort(todo_message(&todo_id, go, mode, model)?, effort);
    let host = state.host.lock().await;
    let host = host
        .as_ref()
        .ok_or_else(|| AppError::Host("Connect to the chat host first.".into()))?;
    host.send(&message)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_todo_gets_its_go_or_cancel() {
        let go = serde_json::to_value(todo_message("a1b2", true, Some("thorough".into()), Some("claude-opus-5-5".into())).unwrap()).unwrap();
        assert_eq!(go["kind"], "todo_go");
        assert_eq!(go["todo_id"], "a1b2");
        assert_eq!(go["selection"]["mode"], "thorough");
        assert_eq!(go["selection"]["model"], "claude-opus-5-5");
        let no = serde_json::to_value(todo_message("a1b2", false, None, None).unwrap()).unwrap();
        assert_eq!(no, serde_json::json!({"kind": "todo_cancel", "todo_id": "a1b2"}));
        assert!(todo_message("", true, None, None).is_err());
        assert!(todo_message("x\"y", true, None, None).is_err());
    }

    #[test]
    fn the_chosen_effort_rides_on_every_line_with_a_selection() {
        let effort = |e: &str| Some(e.to_owned());
        let prompt = with_effort(prompt_message("Hi".into(), None, None, Some("claude-opus-5-5".into()), vec![]), effort("Max"));
        assert_eq!(serde_json::to_value(prompt).unwrap()["selection"]["effort"], "max");
        let go = with_effort(todo_message("a1b2", true, None, None).unwrap(), effort("xhigh"));
        assert_eq!(serde_json::to_value(go).unwrap()["selection"]["effort"], "xhigh");
        let debug = with_effort(host_command_message("debug", "it crashes", None, None).unwrap(), effort("high"));
        assert_eq!(serde_json::to_value(debug).unwrap()["selection"]["effort"], "high");
        // Automatic, or a level the host doesn't know: the mode decides.
        for e in [None, effort(""), effort("turbo")] {
            let line = serde_json::to_value(with_effort(prompt_message("Hi".into(), None, None, None, vec![]), e)).unwrap();
            assert_eq!(line["selection"]["effort"], "");
        }
        // A line without a selection is left as it is.
        let plain = with_effort(host_command_message("playtest", "", None, None).unwrap(), effort("max"));
        assert!(serde_json::to_value(plain).unwrap().get("selection").is_none());
    }

    #[test]
    fn a_prompt_carries_the_mode_and_model() {
        let line = serde_json::to_value(prompt_message(
            "Make it red".into(),
            Some("c1".into()),
            Some("thorough".into()),
            Some("claude-opus-4".into()),
            vec![],
        ))
        .unwrap();
        assert_eq!(line["kind"], "prompt");
        assert_eq!(line["chat_id"], "c1");
        assert_eq!(line["selection"]["mode"], "thorough");
        assert_eq!(line["selection"]["model"], "claude-opus-4");
        assert_eq!(line["selection"]["effort"], "");
        // An unknown mode is Auto; no model is Automatic.
        let line = serde_json::to_value(prompt_message("Hi".into(), None, Some("turbo".into()), None, vec![])).unwrap();
        assert_eq!(line["selection"]["mode"], "auto");
        assert_eq!(line["selection"]["model"], "");
        // No chips: the line still carries an empty list, as the addon's does.
        assert_eq!(line["targets"], serde_json::json!([]));
    }

    fn chip(v: Value) -> Map<String, Value> {
        v.as_object().unwrap().clone()
    }

    #[test]
    fn a_prompt_carries_the_chips_as_the_addon_sends_them() {
        let targets = vec![
            chip(serde_json::json!({
                "id": "res://art/sources/alligator.blend", "label": "Alligator", "kind": "Object",
                "resource": "res://art/sources/alligator.blend", "source": "res://art/sources/alligator.blend",
                "owner": "blender", "tool": "Blender", "recipe": "res://recipes/a.toml"
            })),
            chip(serde_json::json!({
                "id": "res://game/ui/hud.gd:328-343", "label": "hud.gd", "kind": "Resource",
                "resource": "res://game/ui/hud.gd", "lines": "328-343"
            })),
            chip(serde_json::json!({
                "id": "change:f47324e8", "label": "Cigarette", "kind": "Change", "transaction_id": "f47324e8"
            })),
            // A registry part with non-string values: made text, nested values dropped.
            chip(serde_json::json!({
                "id": "res://art/props/alligator.glb#object=Body&material=Belly", "part_kind": "material",
                "object": "Body", "material": "Belly", "slot": 2, "in_game": true, "extra": {"x": 1}
            })),
            // No id: not sent.
            chip(serde_json::json!({ "label": "nothing" })),
        ];
        let line = serde_json::to_value(prompt_message("Make it lighter".into(), Some("c1".into()), None, None, targets)).unwrap();
        let sent = line["targets"].as_array().unwrap();
        assert_eq!(sent.len(), 4);
        assert_eq!(sent[0]["owner"], "blender");
        assert_eq!(sent[0]["source"], "res://art/sources/alligator.blend");
        assert_eq!(sent[1]["lines"], "328-343");
        assert_eq!(sent[2]["transaction_id"], "f47324e8");
        assert_eq!(sent[3]["slot"], "2");
        assert_eq!(sent[3]["in_game"], "true");
        assert!(sent[3].get("extra").is_none());
        // Every value is a string, as bridge/stdio.py makes them.
        assert!(sent.iter().all(|t| t.as_object().unwrap().values().all(Value::is_string)));
        // The line parses back as the protocol's prompt.
        let back: UiMessage = serde_json::from_value(line).unwrap();
        assert!(matches!(back, UiMessage::Prompt(p) if p.targets.len() == 4));
    }

    #[test]
    fn another_chat_runs_beside_the_main_turn() {
        let prompt = prompt_message("Make the hive".into(), Some("20261130-101500-a1b2c3".into()), Some("fast".into()), None, vec![]);
        let UiMessage::Raw(line) = chat_task_message(prompt, "new:7").unwrap() else { panic!("raw") };
        assert_eq!(line["kind"], "chat_task");
        assert_eq!(line["chat_id"], "20261130-101500-a1b2c3");
        assert_eq!(line["ref"], "new:7");
        assert_eq!(line["text"], "Make the hive");
        assert_eq!(line["selection"]["mode"], "fast");
        assert_eq!(line["targets"], serde_json::json!([]));
        // Stop: a chat task's own, else the main turn.
        let stop = serde_json::to_value(cancel_message(Some("t1"), false)).unwrap();
        assert_eq!(stop, serde_json::json!({"kind": "cancel", "task_id": "t1"}));
        let stop = serde_json::to_value(cancel_message(None, false)).unwrap();
        assert_eq!(stop["kind"], "cancel");
        assert!(stop.get("task_id").is_none());
        assert_eq!(serde_json::to_value(cancel_message(Some(""), false)).unwrap()["kind"], "cancel");
        // A paired device's "Stop all": the main turn and its tasks.
        assert_eq!(serde_json::to_value(cancel_message(None, true)).unwrap(), serde_json::json!({"kind": "cancel", "all": true}));
        let raw = |c: &str, w: &str| {
            let UiMessage::Raw(v) = host_command_message(c, w, None, None).unwrap() else { panic!("raw") };
            v
        };
        assert_eq!(raw("playtest", " the jump "), serde_json::json!({"kind": "playtest_start", "focus": "the jump"}));
        assert_eq!(raw("design", ""), serde_json::json!({"kind": "design_start", "deep": true}));
        assert_eq!(raw("idle", "NOW"), serde_json::json!({"kind": "idle", "action": "now"}));
        assert_eq!(raw("remember", "metres"), serde_json::json!({"kind": "remember", "text": "metres"}));
        let v = raw("variants", "3 a red door");
        assert_eq!(v["kind"], "variants_start");
        assert_eq!(v["text"], "/variants 3 a red door");
        assert!(host_command_message("remember", " ", None, None).is_err());
        assert!(host_command_message("idle", "sometimes", None, None).is_err());
        assert!(host_command_message("rm", "", None, None).is_err());
    }

    #[test]
    fn a_device_action_is_answered_by_its_ref() {
        let ack = serde_json::to_value(remote_ack_message("9f1c2ab34d5e6f70", true, "Sent.").unwrap()).unwrap();
        assert_eq!(ack, serde_json::json!({"kind": "remote_ack", "ref": "9f1c2ab34d5e6f70", "ok": true, "text": "Sent."}));
        let no = serde_json::to_value(remote_ack_message("r1", false, "Not available remotely.\n Use the editor.").unwrap()).unwrap();
        assert_eq!(no["ok"], false);
        assert_eq!(no["text"], "Not available remotely. Use the editor.");
        assert!(remote_ack_message("", true, "").is_err());
        assert!(remote_ack_message("a b", true, "").is_err());
        assert!(remote_ack_message(&"a".repeat(65), true, "").is_err());
        assert_eq!(serde_json::to_value(UiMessage::HandoverStop).unwrap(), serde_json::json!({"kind": "handover_stop"}));
    }

    #[test]
    fn a_look_approval_names_the_hash_it_was_shown() {
        let sha = "AB".repeat(32);
        let line = serde_json::to_value(art_approval_message(&sha, false).unwrap()).unwrap();
        assert_eq!(line, serde_json::json!({"kind": "art_approval", "sha256": "ab".repeat(32)}));
        assert!(art_approval_message("", false).is_err());
        assert!(art_approval_message(&"g".repeat(64), false).is_err());
        assert!(art_approval_message(&"a".repeat(63), false).is_err());
        let open = serde_json::to_value(art_approval_message(&sha, true).unwrap()).unwrap();
        assert_eq!(open["allow_open"], true);
        // Origins: the files named, bound to the list's hash; nothing outside the project.
        let files = vec!["art/newart/a.jpg".to_string()];
        let line = serde_json::to_value(origin_record_message(&files, &sha, "  made  with\nGemini ", true).unwrap()).unwrap();
        assert_eq!(line["kind"], "origin_record");
        assert_eq!(line["note"], "made with Gemini");
        assert!(origin_record_message(&[], &sha, "", true).is_err());
        assert!(origin_record_message(&["/etc/passwd".to_string()], &sha, "", true).is_err());
        assert!(origin_record_message(&["art/../x".to_string()], &sha, "", true).is_err());
        assert!(origin_record_message(&files, "x", "", true).is_err());
    }

    #[test]
    fn a_device_decision_names_the_device_as_the_host_reads_it() {
        let d = Device::new(Some("  Ana's \n iPhone "), Some("remote:d_4f2a"));
        assert_eq!(d, Device { from: "Ana's iPhone".into(), via: "remote:d_4f2a".into() });
        // Anything but `remote:<id>` isn't a way a decision comes.
        assert_eq!(Device::new(Some("x"), Some("remote:../etc")).via, "");
        assert_eq!(Device::new(Some("x"), Some("editor")).via, "");
        assert_eq!(Device::new(Some(&"n".repeat(90)), Some("remote:d1")).from.len(), 60);
        assert_eq!(Device::new(None, None), Device::default());
    }

    #[test]
    fn main_turn_work_is_filed_under_its_chat() {
        let e = serde_json::json!({"kind": "trail", "id": "c1"});
        assert_eq!(with_main_chat(&e, "chat-a").unwrap()["chat_id"], "chat-a");
        assert!(with_main_chat(&e, "").is_none());
        // A chat task's or a task's event keeps its own.
        assert!(with_main_chat(&serde_json::json!({"kind": "trail", "chat_id": "b"}), "chat-a").is_none());
        assert!(with_main_chat(&serde_json::json!({"kind": "trail", "task_id": "t"}), "chat-a").is_none());
    }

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
        assert_eq!(info["lock"]["generative"], false);
        assert!(asset_info(p.clone(), "art/none.png".into()).unwrap()["lock"].is_null());
        // A generative add-on's output keeps its label (ADR 0097).
        std::fs::write(dir.path().join("art/g.glb"), b"glTF").unwrap();
        std::fs::write(
            dir.path().join("joinery.lock"),
            "version = 1\n\n[[asset]]\npath = \"art/g.glb\"\nsha256 = \"x\"\norigin = \"custom-tool\"\ntool = \"example.generative-3d\"\naddon = \"example.generative-3d\"\ngenerative = true\n",
        )
        .unwrap();
        let made = asset_info(p.clone(), "art/g.glb".into()).unwrap();
        assert_eq!(made["lock"]["origin"], "custom-tool");
        assert_eq!(made["lock"]["addon"], "example.generative-3d");
        assert_eq!(made["lock"]["generative"], true);
        assert_eq!(read_text(p.clone(), "art/a.png".into()).unwrap(), "12345");
        assert!(read_text(p.clone(), "../../etc/hosts".into()).is_err());
        assert!(read_text(p, "/etc/hosts".into()).is_err());
    }

    #[test]
    fn godot_paths_name_the_project_file() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("project.godot"), "").unwrap();
        std::fs::create_dir_all(dir.path().join("art")).unwrap();
        std::fs::write(dir.path().join("art/a.png"), b"12345").unwrap();
        std::fs::write(dir.path().join("joinery.lock"), "version = 1\n\n[[asset]]\npath = \"art/a.png\"\ntool = \"krita\"\n").unwrap();
        // A folder literally named "res:" (a script saved to "res://…" relative to the project).
        std::fs::create_dir_all(dir.path().join("res:/art")).unwrap();
        std::fs::write(dir.path().join("res:/art/a.png"), b"stray").unwrap();
        let p = dir.path().to_string_lossy().into_owned();
        // res://art/a.png is art/a.png, never res:/art/a.png.
        assert_eq!(read_text(p.clone(), "res://art/a.png".into()).unwrap(), "12345");
        assert_eq!(asset_info(p.clone(), "res://art/a.png".into()).unwrap()["lock"]["tool"], "krita");
        assert!(read_text(p.clone(), "res:/art/a.png".into()).is_err());
        assert!(read_text(p.clone(), "user://save.cfg".into()).is_err());
        assert_eq!(project_relative("res://art/a.png").unwrap(), "art/a.png");
        assert_eq!(project_relative("art/a.png").unwrap(), "art/a.png");
        assert!(project_relative("uid://c8x1").is_err());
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
    let Ok(path) = project_relative(&path) else { return Ok(None) };
    let source = dir.join(path);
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

/// A model's cached thumbnail, if the webview rendered one for its current content.
#[tauri::command]
pub fn model_thumb(project: String, path: String) -> Result<Option<String>, AppError> {
    let Ok(source) = project_file(&project, &path) else { return Ok(None) };
    Ok(crate::cache::model_thumb_path(&source).filter(|p| p.is_file()).map(|p| p.to_string_lossy().into_owned()))
}

/// Keep a model thumbnail the webview rendered (PNG bytes, at most 2 MB).
#[tauri::command]
pub fn save_model_thumb(project: String, path: String, png: Vec<u8>) -> Result<Option<String>, AppError> {
    let source = project_file(&project, &path)?;
    if png.len() > 2_000_000 || !png.starts_with(b"\x89PNG") {
        return Err(AppError::Project("That isn't a small PNG.".into()));
    }
    let Some(out) = crate::cache::model_thumb_path(&source) else { return Ok(None) };
    if let Some(parent) = out.parent() {
        std::fs::create_dir_all(parent).map_err(|e| AppError::Project(e.to_string()))?;
    }
    std::fs::write(&out, png).map_err(|e| AppError::Project(e.to_string()))?;
    Ok(Some(out.to_string_lossy().into_owned()))
}

/// `path` as a path in the project folder: Godot's `res://art/x.png` is
/// `art/x.png`. Joined on as it is, it would name a folder literally called
/// `res:`, whose files Godot can't open ("Cannot open file from path …").
/// Other schemes (`user://`, `uid://`) and paths through such a folder are refused.
pub(crate) fn project_relative(path: &str) -> Result<&str, AppError> {
    let rel = path.strip_prefix("res://").unwrap_or(path);
    let first = rel.split(['/', '\\']).next().unwrap_or_default();
    if rel.contains("://") || (first.len() > 2 && first.ends_with(':')) {
        return Err(AppError::Project(format!("{path} isn't a file in the project.")));
    }
    Ok(rel)
}

/// A project file inside the project (no traversal or links out of it).
fn project_file(project: &str, path: &str) -> Result<PathBuf, AppError> {
    let dir = resolve_project(project)?;
    let path = project_relative(path)?;
    let full = dir.join(path).canonicalize().map_err(|_| AppError::Project(format!("{path} isn't in the project.")))?;
    if !full.starts_with(&dir) || Path::new(path).is_absolute() {
        return Err(AppError::Project(format!("{path} isn't in the project.")));
    }
    Ok(full)
}

/// A model's selectable parts as the registry knows them (`joinery parts <asset>
/// --json`): its source document, owning tool, and one `Part.target()` dict per
/// object, material, map or region. Not on the long-lived worker: an asset whose
/// parts aren't cached yet is inspected in its tool (Blender), which takes a while
/// and writes the cache, so it runs as its own process.
#[tauri::command]
pub async fn asset_parts(project: String, asset: String) -> Result<Value, AppError> {
    let (dir, repo) = project_and_repo(&project, None)?;
    let asset = project_relative(&asset)?.to_owned();
    project_file(&project, &asset)?;
    run_json(&repo, &["parts", &asset, "--project", &dir, "--json"]).await
}

/// What the preview shows beside the asset: its size and change time, and its
/// joinery.lock entry (origin, owning tool, recipe).
#[tauri::command]
pub fn asset_info(project: String, path: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let path = project_relative(&path).unwrap_or(&path).to_owned();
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
                    // An add-on's output names the add-on, and a generative one says so,
                    // so the preview keeps its "Generative" label (ADR 0097).
                    let generative = t.get("generative").and_then(toml::Value::as_bool).unwrap_or(false);
                    serde_json::json!({"origin": s("origin"), "tool": s("tool"), "recipe": s("recipe"), "sha256": s("sha256"), "addon": s("addon"), "generative": generative})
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
    use std::io::Read;
    let full = project_file(&project, &path)?;
    let file = std::fs::File::open(&full).map_err(|e| AppError::Project(e.to_string()))?;
    let mut bytes = Vec::new();
    file.take(400_000).read_to_end(&mut bytes).map_err(|e| AppError::Project(e.to_string()))?;
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// The project folder named on the command line (`joinery-app <folder>`), once per launch:
/// the projects screen opens it at once. None when there is none, or it isn't a Godot project.
#[tauri::command]
pub fn launch_project() -> Option<String> {
    static TAKEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if TAKEN.swap(true, std::sync::atomic::Ordering::SeqCst) {
        return None;
    }
    launch_arg(std::env::args().skip(1))
}

fn launch_arg(mut args: impl Iterator<Item = String>) -> Option<String> {
    let arg = args.find(|a| !a.starts_with('-'))?;
    let dir = Path::new(&arg).canonicalize().ok()?;
    dir.join("project.godot").is_file().then(|| dir.to_string_lossy().into_owned())
}

#[cfg(test)]
mod launch_tests {
    use super::*;

    #[test]
    fn only_a_godot_project_folder_is_opened_at_launch() {
        let d = tempfile::tempdir().unwrap();
        assert_eq!(launch_arg([d.path().to_string_lossy().into_owned()].into_iter()), None);
        std::fs::write(d.path().join("project.godot"), "").unwrap();
        let p = d.path().canonicalize().unwrap().to_string_lossy().into_owned();
        assert_eq!(launch_arg(["--flag".to_owned(), d.path().to_string_lossy().into_owned()].into_iter()), Some(p));
        assert_eq!(launch_arg(std::iter::empty()), None);
    }
}
