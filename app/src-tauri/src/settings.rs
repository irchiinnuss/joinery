//! The Settings page's project and Remote rows. Each row reads and writes
//! through the `joinery` CLI, as the addon's settings page does
//! (godot_addon/joinery/journeyman_settings.gd and the `*_setting.gd` rows).
//!
//! The webview never sends argv: it names one of a fixed set of operations
//! (`Read`, `Write`) with a typed value, and each maps to a fixed command line
//! here, after its value is checked.

use std::path::Path;

use serde::Deserialize;
use serde_json::{json, Value};
use tauri::State;

use crate::cli::run_json;
use crate::commands::{resolve_project, AppState};
use crate::error::AppError;
use crate::tools::repo_for;

/// What a row reads (`joinery <…> --json`).
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "key", content = "value", rename_all = "snake_case")]
pub enum Read {
    AutoAccept,
    TodoGo,
    Timeline,
    History,
    Team,
    Reviewer,
    ComplexModels,
    FixErrors,
    Playtester,
    Design,
    Remote,
    RemoteLog,
    /// Pairing requests waiting for a pairing id.
    RemoteRequests(String),
    /// What `update` last found, without asking GitHub (a source checkout never does).
    UpdateStatus,
    /// Ask GitHub now ("Check for updates").
    Update,
    /// The project's own slash commands (`.joinery/commands/*.toml`, ADR 0077).
    Commands,
    /// The request a project command makes with these `name=value` words.
    CommandRender { name: String, params: Vec<String> },
}

/// The remote's unpair-after choices: (unused days, days after pairing).
pub const EXPIRY: [(u32, u32); 3] = [(7, 30), (30, 90), (90, 365)];
/// What a paired device may do (remote_devices.gd CHOICES).
pub const SCOPES: [&str; 3] = ["watch", "watch,chat", "watch,chat,decide"];
const TODO_GO: [&str; 4] = ["auto", "multi", "always", "never"];

/// What a row changes.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "key", content = "value", rename_all = "snake_case")]
pub enum Write {
    AutoAccept(bool),
    /// true: reviewer warnings hold a change too ("warn"); false: only blocks.
    AutoAcceptHoldWarnings(bool),
    TodoGo(String),
    TimelineAutoCommit(bool),
    /// A dry run of a history policy: what it would remove.
    HistoryPolicyCheck { keep: u32, max_mb: u32 },
    HistoryPolicy { keep: u32, max_mb: u32 },
    HistoryCompact,
    TeamConnect(String),
    Reviewer(bool),
    ReviewerModel(String),
    /// true: Blender; false: Godot placeholder shapes.
    ComplexModels(bool),
    /// true: fix console errors automatically; false: ask first.
    FixErrors(bool),
    Playtester(bool),
    DesignEvery(u32),
    Remote(bool),
    RemoteTailscale,
    RemoteHelper(bool),
    RemoteKeepAwake(bool),
    RemotePair,
    RemoteConfirm { request: String, allow: bool },
    RemoteExpiry { unused_days: u32, absolute_days: u32 },
    RemoteScopes { device: String, scopes: String },
    RemoteRevoke(String),
    /// An empty list is every project again.
    RemoteProjects { device: String, projects: Vec<String> },
    RemoteForgetAll,
    UpdatePrereleases(bool),
}

fn bad(text: &str) -> AppError {
    AppError::Project(text.to_owned())
}

fn on_off(on: bool) -> &'static str {
    if on {
        "on"
    } else {
        "off"
    }
}

/// An id the CLI made (device, request, pairing, project): letters, digits, `_` and `-`.
fn id(value: &str, what: &str) -> Result<String, AppError> {
    let ok = !value.is_empty()
        && value.len() <= 64
        && !value.starts_with('-')
        && value.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if ok {
        Ok(value.to_owned())
    } else {
        Err(AppError::Project(format!("That isn't a {what} Joinery knows.")))
    }
}

/// The reviewer's model: empty (same as Journeyman), at most 120 characters, no
/// quote, backslash or line break (reviewer_setting.gd).
pub fn check_model(text: &str) -> Result<String, AppError> {
    let text = text.trim();
    if text.chars().count() > 120 {
        return Err(bad("Use a model name of 120 characters or fewer."));
    }
    if text.chars().any(|c| c == '"' || c == '\\' || c == '\n' || c == '\r') {
        return Err(bad("A model name can't have quotes, backslashes or line breaks."));
    }
    Ok(text.to_owned())
}

/// A git remote to share with: one word, not an option.
fn check_remote(text: &str) -> Result<String, AppError> {
    let text = text.trim();
    if text.is_empty() {
        return Err(bad("Enter the address of a git remote."));
    }
    if text.len() > 500 || text.starts_with('-') || text.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(bad("That doesn't look like a git remote address."));
    }
    Ok(text.to_owned())
}

/// One `name=value` for a project command: a known-shaped name, a value without
/// control characters, never an option.
fn command_param(text: &str) -> Result<String, AppError> {
    let (name, value) = text.split_once('=').ok_or_else(|| bad("Give each value as name=value."))?;
    id(name, "parameter")?;
    if value.len() > 500 || value.chars().any(char::is_control) {
        return Err(bad("That value is too long or has a line break in it."));
    }
    Ok(format!("{name}={value}"))
}

fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|s| (*s).to_owned()).collect()
}

impl Read {
    pub fn argv(&self, project: &str) -> Result<Vec<String>, AppError> {
        let p = project;
        Ok(match self {
            Read::AutoAccept => strings(&["auto-accept", "--project", p, "--json"]),
            Read::TodoGo => strings(&["todo-go", "--project", p, "--json"]),
            Read::Timeline => strings(&["timeline", "status", "--project", p, "--json"]),
            Read::History => strings(&["history", "usage", "--json", "--project", p]),
            Read::Team => strings(&["team", "status", "--project", p, "--json"]),
            Read::Reviewer => strings(&["reviewer", "--project", p, "--json"]),
            Read::ComplexModels => strings(&["complex-models", "--project", p, "--json"]),
            Read::FixErrors => strings(&["fix-errors", "--project", p, "--json"]),
            Read::Playtester => strings(&["playtester", "--project", p, "--json"]),
            Read::Design => strings(&["design", "--project", p, "--settings", "--json"]),
            Read::Remote => strings(&["remote", "status", "--json"]),
            Read::RemoteLog => strings(&["remote", "log", "--json", "--limit", "20"]),
            Read::RemoteRequests(pairing) => {
                let pairing = id(pairing, "pairing code")?;
                strings(&["remote", "requests", "--pairing", &pairing, "--json"])
            }
            Read::UpdateStatus => strings(&["update", "--check", "--json"]),
            Read::Update => strings(&["update", "--check", "--force", "--json"]),
            Read::Commands => strings(&["command", "list", "--project", p, "--json"]),
            Read::CommandRender { name, params } => {
                let name = id(name, "command")?;
                let mut argv = strings(&["command", "render", &name, "--project", p, "--json"]);
                for param in params.iter().take(32) {
                    argv.push("--param".into());
                    argv.push(command_param(param)?);
                }
                argv
            }
        })
    }
}

impl Write {
    pub fn argv(&self, project: &str) -> Result<Vec<String>, AppError> {
        let p = project;
        Ok(match self {
            Write::AutoAccept(on) => strings(&["auto-accept", "--project", p, "--json", "--set", on_off(*on)]),
            Write::AutoAcceptHoldWarnings(warn) => {
                strings(&["auto-accept", "--project", p, "--json", "--hold-on", if *warn { "warn" } else { "block" }])
            }
            Write::TodoGo(mode) => {
                if !TODO_GO.contains(&mode.as_str()) {
                    return Err(bad("Choose when a to-do waits for Go."));
                }
                strings(&["todo-go", "--project", p, "--json", "--set", mode])
            }
            Write::TimelineAutoCommit(on) => {
                strings(&["timeline", "settings", "--project", p, "--json", "--auto-commit", on_off(*on)])
            }
            Write::HistoryPolicyCheck { keep, max_mb } | Write::HistoryPolicy { keep, max_mb } => {
                if *keep < 1 || *keep > 100_000 {
                    return Err(bad("Enter a whole number, 1 or more"));
                }
                if *max_mb < 1 || *max_mb > 10_000_000 {
                    return Err(bad("Enter the space in GB, for example 1.5"));
                }
                let (k, m) = (keep.to_string(), max_mb.to_string());
                let mut argv = strings(&["history", "policy", "--json", "--keep", &k, "--max-mb", &m]);
                if matches!(self, Write::HistoryPolicyCheck { .. }) {
                    argv.push("--dry-run".into());
                }
                argv.extend(strings(&["--project", p]));
                argv
            }
            Write::HistoryCompact => strings(&["history", "compact", "--json", "--project", p]),
            Write::TeamConnect(remote) => {
                let remote = check_remote(remote)?;
                strings(&["team", "connect", &remote, "--project", p, "--json"])
            }
            Write::Reviewer(on) => strings(&["reviewer", "--project", p, "--json", "--set", on_off(*on)]),
            Write::ReviewerModel(text) => {
                let model = check_model(text)?;
                strings(&["reviewer", "--project", p, "--json", "--model", &model])
            }
            Write::ComplexModels(blender) => strings(&[
                "complex-models",
                "--project",
                p,
                "--json",
                "--set",
                if *blender { "blender" } else { "placeholders" },
            ]),
            Write::FixErrors(auto) => {
                strings(&["fix-errors", "--project", p, "--json", "--set", if *auto { "auto" } else { "ask" }])
            }
            Write::Playtester(on) => strings(&["playtester", "--project", p, "--json", "--set", on_off(*on)]),
            Write::DesignEvery(n) => {
                if *n > 1000 {
                    return Err(bad("Choose how often the design is checked."));
                }
                strings(&["design", "--project", p, "--every", &n.to_string(), "--json"])
            }
            Write::Remote(on) => strings(&["remote", if *on { "start" } else { "stop" }, "--json"]),
            Write::RemoteTailscale => strings(&["remote", "tailscale", "--run", "--yes", "--json"]),
            Write::RemoteHelper(on) => {
                strings(&["remote", if *on { "install-helper" } else { "uninstall-helper" }, "--json"])
            }
            Write::RemoteKeepAwake(on) => strings(&["remote", "keep-awake", on_off(*on), "--json"]),
            Write::RemotePair => strings(&["remote", "pair", "--json", "--no-wait", "--qr"]),
            Write::RemoteConfirm { request, allow } => {
                let request = id(request, "pairing request")?;
                strings(&["remote", "confirm", &request, if *allow { "--allow" } else { "--deny" }, "--json"])
            }
            Write::RemoteExpiry { unused_days, absolute_days } => {
                if !EXPIRY.contains(&(*unused_days, *absolute_days)) {
                    return Err(bad("Choose when devices are unpaired."));
                }
                let (u, a) = (unused_days.to_string(), absolute_days.to_string());
                strings(&["remote", "expiry", "--unused-days", &u, "--absolute-days", &a, "--json"])
            }
            Write::RemoteScopes { device, scopes } => {
                let device = id(device, "device")?;
                if !SCOPES.contains(&scopes.as_str()) {
                    return Err(bad("Choose what the device may do."));
                }
                strings(&["remote", "scopes", &device, scopes, "--json"])
            }
            Write::RemoteRevoke(device) => {
                let device = id(device, "device")?;
                strings(&["remote", "revoke", &device, "--json"])
            }
            Write::RemoteProjects { device, projects } => {
                let device = id(device, "device")?;
                if projects.is_empty() {
                    strings(&["remote", "projects", &device, "--all", "--json"])
                } else {
                    if projects.len() > 200 {
                        return Err(bad("Choose fewer projects."));
                    }
                    let mut argv = strings(&["remote", "projects", &device, "--allow"]);
                    for project in projects {
                        argv.push(id(project, "project")?);
                    }
                    argv.push("--json".into());
                    argv
                }
            }
            Write::RemoteForgetAll => strings(&["remote", "forget-all", "--yes", "--json"]),
            Write::UpdatePrereleases(on) => strings(&["update", "--prereleases", on_off(*on), "--json"]),
        })
    }
}

fn parse<T: for<'de> Deserialize<'de>>(key: &str, value: Option<Value>) -> Result<T, AppError> {
    let mut op = json!({ "key": key });
    if let Some(v) = value.filter(|v| !v.is_null()) {
        op["value"] = v;
    }
    serde_json::from_value(op).map_err(|_| AppError::Project(format!("Settings has no row called {key}.")))
}

async fn run(project: &str, argv: Vec<String>) -> Result<Value, AppError> {
    let dir = resolve_project(project)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let args: Vec<&str> = argv.iter().map(String::as_str).collect();
    run_json(&repo, &args).await
}

fn project_arg(project: &str) -> Result<String, AppError> {
    Ok(resolve_project(project)?.to_string_lossy().into_owned())
}

/// A small standard base64 encoder (the QR picture as a data URL).
fn base64(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = (u32::from(b[0]) << 16) | (u32::from(b[1]) << 8) | u32::from(b[2]);
        for i in 0..4 {
            if i <= chunk.len() {
                out.push(T[((n >> (18 - 6 * i)) & 63) as usize] as char);
            } else {
                out.push('=');
            }
        }
    }
    out
}

/// The pairing answer with its QR picture inlined as `qr_data` (and the
/// private file removed, as `remote pair --qr` asks).
fn inline_qr(mut answer: Value) -> Value {
    let path = answer.get("qr").and_then(Value::as_str).unwrap_or_default().to_owned();
    let file = Path::new(&path);
    if file.is_absolute() && file.extension().is_some_and(|e| e == "png") {
        if let Ok(bytes) = std::fs::read(file) {
            answer["qr_data"] = Value::String(format!("data:image/png;base64,{}", base64(&bytes)));
            let _ = std::fs::remove_file(file);
        }
    }
    answer
}

/// Read one settings row: `key` names a `Read`, `value` its argument if any.
#[tauri::command]
pub async fn settings_read(project: String, key: String, value: Option<Value>) -> Result<Value, AppError> {
    let op: Read = parse(&key, value)?;
    let argv = op.argv(&project_arg(&project)?)?;
    run(&project, argv).await
}

/// Change one settings row: `key` names a `Write`, `value` is its typed value.
#[tauri::command]
pub async fn settings_write(project: String, key: String, value: Option<Value>) -> Result<Value, AppError> {
    let op: Write = parse(&key, value)?;
    let argv = op.argv(&project_arg(&project)?)?;
    let answer = run(&project, argv).await?;
    Ok(if op == Write::RemotePair { inline_qr(answer) } else { answer })
}

/// Ask the connected agent for its model list again (a `models` event follows).
#[tauri::command]
pub async fn request_models(state: State<'_, AppState>) -> Result<(), AppError> {
    let host = state.host.lock().await;
    match host.as_ref() {
        Some(host) => host.send(&joinery_protocol::UiMessage::ModelsRequest),
        None => Err(AppError::Host("Connect to the agent first.".into())),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const P: &str = "/p";

    fn w(key: &str, value: Value) -> Result<Vec<String>, AppError> {
        parse::<Write>(key, Some(value))?.argv(P)
    }

    fn r(key: &str) -> Vec<String> {
        parse::<Read>(key, None).unwrap().argv(P).unwrap()
    }

    #[test]
    fn reads_map_to_fixed_commands() {
        assert_eq!(r("auto_accept"), ["auto-accept", "--project", P, "--json"]);
        assert_eq!(r("history"), ["history", "usage", "--json", "--project", P]);
        assert_eq!(r("design"), ["design", "--project", P, "--settings", "--json"]);
        assert_eq!(r("remote"), ["remote", "status", "--json"]);
        assert_eq!(r("remote_log"), ["remote", "log", "--json", "--limit", "20"]);
        assert_eq!(r("update"), ["update", "--check", "--force", "--json"]);
        assert_eq!(r("update_status"), ["update", "--check", "--json"]);
        let req: Read = parse("remote_requests", Some(json!("p_0ab98a065a7a"))).unwrap();
        assert_eq!(req.argv(P).unwrap(), ["remote", "requests", "--pairing", "p_0ab98a065a7a", "--json"]);
        let bad: Read = parse("remote_requests", Some(json!("--all"))).unwrap();
        assert!(bad.argv(P).is_err());
        assert!(parse::<Read>("rm_rf", None).is_err());
    }

    #[test]
    fn project_commands_list_and_render() {
        assert_eq!(r("commands"), ["command", "list", "--project", P, "--json"]);
        let render = |v: Value| parse::<Read>("command_render", Some(v)).unwrap().argv(P);
        assert_eq!(
            render(json!({"name": "new-enemy", "params": ["name=Bat", "speed=2.5"]})).unwrap(),
            ["command", "render", "new-enemy", "--project", P, "--json", "--param", "name=Bat", "--param", "speed=2.5"]
        );
        assert!(render(json!({"name": "--all", "params": []})).is_err());
        assert!(render(json!({"name": "a", "params": ["--x=1"]})).is_err());
        assert!(render(json!({"name": "a", "params": ["novalue"]})).is_err());
        assert!(render(json!({"name": "a", "params": ["k=line\nbreak"]})).is_err());
    }

    #[test]
    fn writes_map_to_fixed_commands() {
        assert_eq!(w("auto_accept", json!(true)).unwrap(), ["auto-accept", "--project", P, "--json", "--set", "on"]);
        assert_eq!(
            w("auto_accept_hold_warnings", json!(false)).unwrap(),
            ["auto-accept", "--project", P, "--json", "--hold-on", "block"]
        );
        assert_eq!(w("todo_go", json!("multi")).unwrap(), ["todo-go", "--project", P, "--json", "--set", "multi"]);
        assert!(w("todo_go", json!("sometimes")).is_err());
        assert_eq!(
            w("history_policy_check", json!({"keep": 10, "max_mb": 1024})).unwrap(),
            ["history", "policy", "--json", "--keep", "10", "--max-mb", "1024", "--dry-run", "--project", P]
        );
        assert_eq!(
            w("history_policy", json!({"keep": 1, "max_mb": 1536})).unwrap(),
            ["history", "policy", "--json", "--keep", "1", "--max-mb", "1536", "--project", P]
        );
        assert!(w("history_policy", json!({"keep": 0, "max_mb": 10})).is_err());
        assert_eq!(w("complex_models", json!(false)).unwrap()[5], "placeholders");
        assert_eq!(w("fix_errors", json!(false)).unwrap()[5], "ask");
        assert_eq!(w("design_every", json!(5)).unwrap(), ["design", "--project", P, "--every", "5", "--json"]);
        assert_eq!(w("remote", json!(false)).unwrap(), ["remote", "stop", "--json"]);
        assert_eq!(w("remote_helper", json!(true)).unwrap(), ["remote", "install-helper", "--json"]);
        assert_eq!(parse::<Write>("remote_pair", None).unwrap().argv(P).unwrap(), ["remote", "pair", "--json", "--no-wait", "--qr"]);
        assert_eq!(
            w("remote_confirm", json!({"request": "r_1", "allow": false})).unwrap(),
            ["remote", "confirm", "r_1", "--deny", "--json"]
        );
        assert_eq!(
            w("remote_expiry", json!({"unused_days": 90, "absolute_days": 365})).unwrap(),
            ["remote", "expiry", "--unused-days", "90", "--absolute-days", "365", "--json"]
        );
        assert!(w("remote_expiry", json!({"unused_days": 1, "absolute_days": 2})).is_err());
        assert_eq!(
            w("remote_scopes", json!({"device": "d_1", "scopes": "watch,chat"})).unwrap(),
            ["remote", "scopes", "d_1", "watch,chat", "--json"]
        );
        assert!(w("remote_scopes", json!({"device": "d_1", "scopes": "root"})).is_err());
        assert_eq!(
            w("remote_projects", json!({"device": "d_1", "projects": []})).unwrap(),
            ["remote", "projects", "d_1", "--all", "--json"]
        );
        assert_eq!(
            w("remote_projects", json!({"device": "d_1", "projects": ["a1", "b2"]})).unwrap(),
            ["remote", "projects", "d_1", "--allow", "a1", "b2", "--json"]
        );
        assert!(w("remote_revoke", json!("d 1; rm")).is_err());
        assert_eq!(w("team_connect", json!("git@host:team/game.git")).unwrap()[2], "git@host:team/game.git");
        assert!(w("team_connect", json!("--upload-pack=x")).is_err());
        assert!(w("team_connect", json!("a b")).is_err());
        assert!(w("remote", json!("yes")).is_err());
    }

    #[test]
    fn the_reviewer_model_is_checked() {
        assert_eq!(w("reviewer_model", json!("")).unwrap(), ["reviewer", "--project", P, "--json", "--model", ""]);
        assert_eq!(w("reviewer_model", json!(" opus ")).unwrap()[5], "opus");
        assert!(w("reviewer_model", json!("a\"b")).is_err());
        assert!(w("reviewer_model", json!("a\\b")).is_err());
        assert!(w("reviewer_model", json!("a\nb")).is_err());
        assert!(w("reviewer_model", json!("x".repeat(121))).is_err());
        assert!(w("reviewer_model", json!("x".repeat(120))).is_ok());
    }

    #[test]
    fn base64_matches_the_standard() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }

    #[test]
    fn the_qr_picture_is_inlined_and_removed() {
        let d = tempfile::tempdir().unwrap();
        let file = d.path().join("p_1.png");
        std::fs::write(&file, b"foo").unwrap();
        let out = inline_qr(json!({"code": "123", "qr": file.to_string_lossy()}));
        assert_eq!(out["qr_data"], "data:image/png;base64,Zm9v");
        assert!(!file.exists());
        let none = inline_qr(json!({"qr": "relative.png"}));
        assert!(none.get("qr_data").is_none());
    }
}
