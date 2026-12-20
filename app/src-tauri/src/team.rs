//! The Team tab (ADR 0100, docs-rs/collab.md). Python owns every git operation:
//! this module runs `joinery team … --json` on the user's clicks, streams the long
//! ones (fetch, pull, push, accept into main, share) as `team://progress` events,
//! watches the project's refs (`team://refs`) and fetches in the background every
//! few minutes while the app is focused (`team://fetched`).
//!
//! The webview never sends argv: it names one [`Action`] with a typed value, and
//! each maps to one fixed command line here. **Nothing can force a push**: there
//! is no action for it, names that could read as an option or a forced refspec are
//! refused, and [`forces`] is checked on every command line before it runs.

use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Runtime};
use tokio::io::{AsyncBufReadExt, BufReader};

use crate::cli::{command_line, failure, run_json};
use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::{joinery_command, repo_for};

pub const PROGRESS_EVENT: &str = "team://progress";
pub const REFS_EVENT: &str = "team://refs";
pub const FETCHED_EVENT: &str = "team://fetched";
/// How often the background fetch runs while the app is focused (ADR 0100 §2).
pub const FETCH_EVERY: Duration = Duration::from_secs(5 * 60);
/// How often the refs are looked at.
const WATCH_EVERY: Duration = Duration::from_secs(2);
/// A pull or push of large art can take a while.
const RUN_TIMEOUT: Duration = Duration::from_secs(15 * 60);
/// Branch names Joinery keeps for its own records.
const RESERVED: [&str; 3] = ["HEAD", "joinery-claims", "joinery-reviews"];
const LOCK_CHOICES: [&str; 3] = ["ask", "always", "never"];

/// One thing the Team tab asks for.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "kind", content = "value", rename_all = "snake_case")]
pub enum Action {
    Fetch,
    Pull,
    Push,
    /// "Accept into main": merge a teammate's branch (`--no-ff`, never rebased).
    AcceptBranch(String),
    /// "Work on a branch": start one here.
    StartBranch(String),
    SwitchBranch(String),
    /// Push the current branch and ask for a review.
    Share { reviewers: Vec<String>, note: String },
    Lock(String),
    Unlock(String),
    BranchPerChat(bool),
    LockBinaries(String),
    /// "Stop and resolve myself" (or no agent to ask): the per-file choice; the
    /// value says why when it wasn't the user's stop.
    SettleStop(String),
    /// The scene resolver's picks for one scene in a waiting change: each
    /// `"<section>\u{1f}<key>"` is `mine` or `theirs`.
    ScenePick { id: String, path: String, choices: std::collections::BTreeMap<String, String> },
    /// A comment on a branch shared for review, optionally on one file.
    Comment { branch: String, text: String, path: Option<String> },
    /// "Open both": read-only copies of each version, for the owning tool.
    OpenBoth { id: String, path: Option<String> },
    /// `[team] branch_per_chat`: the branch a chat works on.
    ChatBranch { chat: String, branch: String },
}

fn bad(message: &str) -> AppError {
    AppError::Cli(message.to_owned())
}

fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|s| (*s).to_owned()).collect()
}

/// A branch name safe to hand to git: never an option, a forced refspec or a range.
pub fn check_branch(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    let refused = name.is_empty()
        || name.len() > 200
        || name.starts_with(['-', '+', '/', '.'])
        || name.ends_with(['/', '.'])
        || name.ends_with(".lock")
        || name.contains("..")
        || name.contains("//")
        || name.contains("@{")
        || name.chars().any(|c| c.is_whitespace() || c.is_control() || "~^:?*[\\".contains(c))
        || RESERVED.contains(&name);
    if refused {
        return Err(bad(&format!("“{name}” can't be a branch name.")));
    }
    Ok(name.to_owned())
}

/// A project file for a lock: relative, inside the project, not an option.
pub fn check_path(path: &str) -> Result<String, AppError> {
    let path = path.trim().trim_start_matches("res://");
    let refused = path.is_empty()
        || path.len() > 1000
        || path.starts_with(['-', '+', '/', '\\'])
        || path.contains(':')
        || path.split(['/', '\\']).any(|part| part == "..")
        || path.chars().any(char::is_control);
    if refused {
        return Err(bad("Choose a file inside the project."));
    }
    Ok(path.to_owned())
}

/// A change's id: 32 lower-case hex characters, never an option.
fn check_tx(id: &str) -> Result<String, AppError> {
    if id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase()) {
        Ok(id.to_owned())
    } else {
        Err(bad("That change isn't waiting any more."))
    }
}

/// A short note passed as one `--x=…` value: one line, never control characters.
fn one_line(text: &str, max: usize) -> Result<String, AppError> {
    let text = text.trim();
    if text.len() > max || text.chars().any(char::is_control) {
        return Err(bad("Keep it to one short line."));
    }
    Ok(text.to_owned())
}

fn check_email(text: &str) -> Result<String, AppError> {
    let text = text.trim();
    if text.is_empty() || text.len() > 200 || text.starts_with('-') || !text.contains('@') || text.chars().any(|c| c.is_whitespace() || c.is_control()) {
        return Err(bad("Give each reviewer's email address."));
    }
    Ok(text.to_owned())
}

impl Action {
    /// The step name the UI shows while it runs.
    pub fn name(&self) -> &'static str {
        match self {
            Action::Fetch => "fetch",
            Action::Pull => "pull",
            Action::Push => "push",
            Action::AcceptBranch(_) => "accept-branch",
            Action::StartBranch(_) | Action::SwitchBranch(_) => "branch",
            Action::Share { .. } => "share",
            Action::Lock(_) => "lock",
            Action::Unlock(_) => "unlock",
            Action::BranchPerChat(_) | Action::LockBinaries(_) => "settings",
            Action::SettleStop(_) => "settle",
            Action::ScenePick { .. } => "scene-pick",
            Action::Comment { .. } => "comment",
            Action::OpenBoth { .. } => "open-both",
            Action::ChatBranch { .. } => "chat-branch",
        }
    }

    /// The `joinery` command line for this action in `project`.
    pub fn argv(&self, project: &str) -> Result<Vec<String>, AppError> {
        let p = project;
        let mut argv = match self {
            Action::Fetch => strings(&["team", "fetch"]),
            Action::Pull => strings(&["team", "pull"]),
            Action::Push => strings(&["team", "push"]),
            Action::AcceptBranch(name) => strings(&["team", "accept-branch", &check_branch(name)?]),
            Action::StartBranch(name) => strings(&["team", "branch", &check_branch(name)?, "--new"]),
            Action::SwitchBranch(name) => strings(&["team", "branch", &check_branch(name)?]),
            Action::Share { reviewers, note } => {
                let mut argv = strings(&["team", "share"]);
                for r in reviewers {
                    argv.extend(strings(&["--reviewer", &check_email(r)?]));
                }
                let note = note.trim();
                if note.len() > 2000 || note.chars().any(|c| c.is_control() && c != '\n') {
                    return Err(bad("Keep the note to a few lines."));
                }
                if !note.is_empty() {
                    // `--note=…` keeps a note starting with "-" a value, never an option.
                    argv.push(format!("--note={note}"));
                }
                argv
            }
            Action::Lock(path) => strings(&["team", "lock", "--path", &check_path(path)?]),
            Action::Unlock(path) => strings(&["team", "unlock", "--path", &check_path(path)?]),
            Action::BranchPerChat(on) => strings(&["team", "settings", "--branch-per-chat", if *on { "on" } else { "off" }]),
            Action::LockBinaries(choice) => {
                if !LOCK_CHOICES.contains(&choice.as_str()) {
                    return Err(bad("Choose when files are locked."));
                }
                strings(&["team", "settings", "--lock-binaries", choice])
            }
            Action::ScenePick { id, path, choices } => {
                if choices.len() > 500 || choices.iter().any(|(k, v)| k.len() > 400 || k.starts_with('-') || !matches!(v.as_str(), "mine" | "theirs")) {
                    return Err(bad("Choose mine or theirs for each property."));
                }
                let json = serde_json::to_string(choices).map_err(|_| bad("Choose mine or theirs for each property."))?;
                vec!["team".into(), "scene-pick".into(), check_tx(id)?, "--path".into(), check_path(path)?, format!("--choices={json}")]
            }
            Action::Comment { branch, text, path } => {
                let text = text.trim();
                if text.is_empty() || text.len() > 4000 || text.chars().any(|c| c.is_control() && c != '\n') {
                    return Err(bad("Keep a comment to a few paragraphs."));
                }
                // `--note=…` keeps a comment starting with "-" a value, never an option.
                let mut argv = vec!["team".into(), "comment".into(), check_branch(branch)?, format!("--note={text}")];
                if let Some(path) = path.as_deref().filter(|p| !p.is_empty()) {
                    argv.extend(strings(&["--path", &check_path(path)?]));
                }
                argv
            }
            Action::ChatBranch { chat, branch } => {
                if chat.is_empty() || chat.len() > 100 || chat.starts_with(['-', '.']) || !chat.chars().all(|c| c.is_ascii_alphanumeric() || "_.-".contains(c)) {
                    return Err(bad("That chat can't be named."));
                }
                vec!["team".into(), "chat-branch".into(), chat.clone(), format!("--branch={}", check_branch(branch)?)]
            }
            Action::OpenBoth { id, path } => {
                let mut argv = vec!["team".into(), "open-both".into(), check_tx(id)?];
                if let Some(path) = path.as_deref().filter(|p| !p.is_empty()) {
                    argv.extend(strings(&["--path", &check_path(path)?]));
                }
                argv
            }
            Action::SettleStop(why) => {
                let mut argv = strings(&["team", "settle", "--stop"]);
                let why = one_line(why, 300)?;
                if !why.is_empty() {
                    argv.push(format!("--why={why}"));
                }
                argv
            }
        };
        argv.extend(strings(&["--project", p, "--json"]));
        if forces(&argv) {
            return Err(bad("Joinery never forces a push."));
        }
        Ok(argv)
    }
}

/// Whether a command line could force a push or a ref update: `--force` in any
/// form, `--mirror`, `-f` (alone or in a cluster) or a `+refspec`.
pub fn forces(argv: &[String]) -> bool {
    argv.iter().any(|a| {
        let a = a.as_str();
        a.starts_with("--force") || a.starts_with("--mirror") || a.starts_with('+') || (a.starts_with('-') && !a.starts_with("--") && a.contains('f'))
    })
}

/// One line the CLI printed while running.
#[derive(Debug, Clone, PartialEq)]
pub enum Line {
    Progress { step: String, text: String },
    Object(Value),
    Noise,
}

pub fn parse_line(line: &str) -> Line {
    let line = line.trim();
    if !line.starts_with('{') {
        return Line::Noise;
    }
    match serde_json::from_str::<Value>(line) {
        Ok(Value::Object(map)) => match map.get("progress") {
            Some(Value::Object(p)) if map.len() == 1 => Line::Progress {
                step: p.get("step").and_then(Value::as_str).unwrap_or_default().to_owned(),
                text: p.get("text").and_then(Value::as_str).unwrap_or_default().to_owned(),
            },
            _ => Line::Object(Value::Object(map)),
        },
        _ => Line::Noise,
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct Progress {
    pub project: String,
    pub action: &'static str,
    pub step: String,
    pub text: String,
}

/// One team action at a time (Python's sync lock says the same; this keeps the UI honest).
fn running() -> &'static tokio::sync::Mutex<()> {
    static RUNNING: OnceLock<tokio::sync::Mutex<()>> = OnceLock::new();
    RUNNING.get_or_init(|| tokio::sync::Mutex::new(()))
}

/// The Team view's data: `joinery team activity --json` (local refs only, no network).
#[tauri::command]
pub async fn team_activity(project: String) -> Result<Value, AppError> {
    let project = resolve_project(&project)?;
    let (repo, _) = repo_for(Some(&project), None);
    let p = project.to_string_lossy().into_owned();
    run_json(&repo, &["team", "activity", "--project", &p, "--json"]).await
}

/// Run one action, streaming its steps as `team://progress`; its JSON result.
#[tauri::command]
pub async fn team_run<R: Runtime>(app: AppHandle<R>, project: String, action: Action) -> Result<Value, AppError> {
    let project = resolve_project(&project)?;
    let p = project.to_string_lossy().into_owned();
    let mut argv = action.argv(&p)?;
    argv.push("--progress".into());
    let _one = running().lock().await;
    let (repo, _) = repo_for(Some(&project), None);
    let name = action.name();
    let on_progress = |step: String, text: String| {
        let _ = app.emit(PROGRESS_EVENT, Progress { project: p.clone(), action: name, step, text });
    };
    let result = run_streamed(&repo, &argv, on_progress).await;
    let _ = app.emit(PROGRESS_EVENT, Progress { project: p.clone(), action: name, step: "done".into(), text: String::new() });
    result
}

/// Run `joinery <argv>`, calling `on_progress` for each progress line; the last JSON object.
pub async fn run_streamed(repo: &Path, argv: &[String], on_progress: impl Fn(String, String)) -> Result<Value, AppError> {
    if forces(argv) {
        return Err(bad("Joinery never forces a push."));
    }
    let args: Vec<&str> = argv.iter().map(String::as_str).collect();
    let typed = command_line(&args);
    let mut command = joinery_command(repo, &args);
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true);
    let mut child = command
        .spawn()
        .map_err(|e| AppError::failed("Couldn't run Joinery's command line (uv).", &typed, None, &e.to_string()))?;
    let stdout = child.stdout.take().expect("stdout is piped");
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let err_task = tokio::spawn(async move {
        let mut text = String::new();
        let _ = tokio::io::AsyncReadExt::read_to_string(&mut stderr, &mut text).await;
        text
    });
    let read = async {
        let mut lines = BufReader::new(stdout).lines();
        let mut last: Option<Value> = None;
        while let Ok(Some(line)) = lines.next_line().await {
            match parse_line(&line) {
                Line::Progress { step, text } => on_progress(step, text),
                Line::Object(v) => last = Some(v),
                Line::Noise => {}
            }
        }
        let status = child.wait().await;
        (last, status)
    };
    let (last, status) = tokio::time::timeout(RUN_TIMEOUT, read)
        .await
        .map_err(|_| AppError::failed(format!("`joinery {}` took too long.", argv.get(1).map_or("team", String::as_str)), &typed, None, ""))?;
    let stderr = err_task.await.unwrap_or_default();
    if let Some(Value::String(error)) = last.as_ref().and_then(|v| v.get("error")) {
        return Err(AppError::Cli(error.clone()));
    }
    let code = status.as_ref().ok().and_then(std::process::ExitStatus::code);
    match (last, status) {
        (Some(v), Ok(s)) if s.success() => Ok(v),
        _ => Err(failure(&args, code, &stderr)),
    }
}

// ---------- watching the refs and the background fetch ----------

#[derive(Debug, Default)]
struct Watch {
    project: Option<PathBuf>,
    focused: bool,
    last_print: u64,
    last_fetch: Option<Instant>,
    started: bool,
}

fn watch() -> &'static Mutex<Watch> {
    static WATCH: OnceLock<Mutex<Watch>> = OnceLock::new();
    WATCH.get_or_init(|| Mutex::new(Watch::default()))
}

/// A fingerprint of everything that moves when refs change: HEAD, FETCH_HEAD,
/// packed refs, every loose ref, and Joinery's team state (last fetch, locks).
pub fn fingerprint(project: &Path) -> u64 {
    let git = project.join(".git");
    let mut files: Vec<PathBuf> = ["HEAD", "FETCH_HEAD", "packed-refs", "MERGE_HEAD"].iter().map(|f| git.join(f)).collect();
    files.push(project.join(".joinery/team/state.json"));
    let mut stack = vec![git.join("refs")];
    while let Some(dir) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                stack.push(path);
            } else {
                files.push(path);
            }
        }
    }
    files.sort();
    let mut hasher = DefaultHasher::new();
    for file in files {
        if let Ok(meta) = std::fs::metadata(&file) {
            file.hash(&mut hasher);
            meta.len().hash(&mut hasher);
            meta.modified().ok().and_then(|t| t.duration_since(SystemTime::UNIX_EPOCH).ok()).map(|d| d.as_nanos()).hash(&mut hasher);
            if meta.len() <= 256 {
                std::fs::read(&file).ok().hash(&mut hasher);
            }
        }
    }
    hasher.finish()
}

/// Whether the project has a shared remote, from `.git/config` (no git process).
pub fn has_origin(project: &Path) -> bool {
    std::fs::read_to_string(project.join(".git/config")).is_ok_and(|c| c.contains("[remote \"origin\"]"))
}

/// Whether the background fetch is due: focused, shared, not on low power, and
/// the last one (or the start) was at least [`FETCH_EVERY`] ago.
pub fn fetch_due(last: Option<Instant>, now: Instant, focused: bool, shared: bool, low_power: bool) -> bool {
    focused && shared && !low_power && last.is_none_or(|t| now.duration_since(t) >= FETCH_EVERY)
}

/// macOS Low Power Mode (battery saver): the background fetch waits.
fn low_power() -> bool {
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("/usr/bin/pmset")
            .arg("-g")
            .output()
            .map(|o| String::from_utf8_lossy(&o.stdout).lines().any(|l| l.trim().starts_with("lowpowermode") && l.trim().ends_with('1')))
            .unwrap_or(false)
    }
    #[cfg(not(target_os = "macos"))]
    {
        false
    }
}

/// Watch `project`'s refs (None: stop), and fetch in the background while `focused`.
#[tauri::command]
pub async fn team_watch<R: Runtime>(app: AppHandle<R>, project: Option<String>, focused: bool) -> Result<(), AppError> {
    let project = match project {
        Some(p) => Some(resolve_project(&p)?),
        None => None,
    };
    let start = {
        let mut w = watch().lock().unwrap_or_else(|e| e.into_inner());
        if w.project != project {
            w.last_print = project.as_deref().map(fingerprint).unwrap_or_default();
            // A project just opened gets its first background fetch one period later.
            w.last_fetch = Some(Instant::now());
        }
        w.project = project;
        w.focused = focused;
        let start = !w.started;
        w.started = true;
        start
    };
    if start {
        tauri::async_runtime::spawn(watch_loop(app));
    }
    Ok(())
}

async fn watch_loop<R: Runtime>(app: AppHandle<R>) {
    loop {
        tokio::time::sleep(WATCH_EVERY).await;
        let (project, changed, fetch) = {
            let mut w = watch().lock().unwrap_or_else(|e| e.into_inner());
            let Some(project) = w.project.clone() else { continue };
            let print = fingerprint(&project);
            let changed = print != w.last_print;
            w.last_print = print;
            let due = fetch_due(w.last_fetch, Instant::now(), w.focused, has_origin(&project), false);
            if due {
                w.last_fetch = Some(Instant::now());
            }
            (project, changed, due)
        };
        let p = project.to_string_lossy().into_owned();
        if changed {
            let _ = app.emit(REFS_EVENT, json!({ "project": p }));
        }
        if fetch && !low_power() {
            // A pull or push already running fetches by itself.
            let Ok(_one) = running().try_lock() else { continue };
            let (repo, _) = repo_for(Some(&project), None);
            let out = run_json(&repo, &["team", "fetch", "--project", &p, "--json"]).await;
            let payload = match out {
                Ok(data) => json!({ "project": p, "data": data }),
                Err(e) => json!({ "project": p, "error": e.to_string() }),
            };
            let _ = app.emit(FETCHED_EVENT, payload);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn every_action(name: &str) -> Vec<Action> {
        vec![
            Action::Fetch,
            Action::Pull,
            Action::Push,
            Action::AcceptBranch(name.into()),
            Action::StartBranch(name.into()),
            Action::SwitchBranch(name.into()),
            Action::Share { reviewers: vec!["ana@example.com".into()], note: "Kept the size.".into() },
            Action::Lock("art/beehive.blend".into()),
            Action::Unlock("art/beehive.blend".into()),
            Action::BranchPerChat(true),
            Action::BranchPerChat(false),
            Action::LockBinaries("ask".into()),
            Action::SettleStop("no agent is connected".into()),
            Action::SettleStop(String::new()),
            Action::OpenBoth { id: "0123456789abcdef0123456789abcdef".into(), path: Some("art/beehive.blend".into()) },
            Action::ChatBranch { chat: "chat-1".into(), branch: name.into() },
            Action::Comment { branch: name.into(), text: "--force looks fine".into(), path: Some("game/yard.tscn".into()) },
            Action::ScenePick { id: "0123456789abcdef0123456789abcdef".into(), path: "game/yard.tscn".into(), choices: [("node:Hive\u{1f}position".to_owned(), "theirs".to_owned())].into() },
        ]
    }

    /// The rule the user set: no command line the app can produce forces a push.
    #[test]
    fn no_action_can_force_a_push() {
        let force = ["--", "force"].concat();
        for action in every_action("mira/beehive-remake") {
            let argv = action.argv("/games/yard").unwrap();
            assert!(!forces(&argv), "{argv:?}");
            assert!(argv.iter().all(|a| !a.starts_with(&force) && !a.starts_with('+')), "{argv:?}");
            assert!(!argv.iter().any(|a| a == "-f"), "{argv:?}");
        }
        // Names that would read as a force, an option or a forced refspec are refused.
        for name in ["+main", "+HEAD:refs/heads/main", "-f", "--force", "--force-with-lease", "main:+x", "HEAD", "joinery-claims", "a..b", ""] {
            assert!(Action::AcceptBranch(name.into()).argv("/p").is_err(), "{name}");
            assert!(Action::StartBranch(name.into()).argv("/p").is_err(), "{name}");
            assert!(Action::SwitchBranch(name.into()).argv("/p").is_err(), "{name}");
        }
        for path in ["--force", "-f", "+x", "../x", "/etc/x", "a:b"] {
            assert!(Action::Lock(path.into()).argv("/p").is_err(), "{path}");
            assert!(Action::Unlock(path.into()).argv("/p").is_err(), "{path}");
        }
        assert!(Action::Share { reviewers: vec!["--force".into()], note: String::new() }.argv("/p").is_err());
        // A note is one `--note=…` value, whatever it says.
        let argv = Action::Share { reviewers: vec![], note: "--force".into() }.argv("/p").unwrap();
        assert!(argv.contains(&"--note=--force".to_owned()));
    }

    #[test]
    fn the_force_check_catches_every_form() {
        let f = |v: &[&str]| forces(&v.iter().map(|s| (*s).to_owned()).collect::<Vec<_>>());
        for bad in [
            &["push", "--force"][..],
            &["push", "--force-with-lease"],
            &["push", "--force-if-includes"],
            &["push", "-f"],
            &["push", "-qf"],
            &["push", "--mirror"],
            &["push", "origin", "+main"],
            &["fetch", "origin", "+refs/heads/x:refs/remotes/origin/x"],
        ] {
            assert!(f(bad), "{bad:?}");
        }
        assert!(!f(&["team", "push", "--project", "/p", "--json", "--progress"]));
    }

    /// The other Rust sources build no push of their own (Rust never calls `git push`;
    /// only `joinery team push` here does) and no forced git ref update.
    /// (`joinery update --check --force` re-checks for an app update; it is not git.)
    #[test]
    fn the_app_never_runs_git_push_itself() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let words = [
            ["\"", "push", "\""].concat(),
            ["--", "force-with-lease"].concat(),
            ["--", "force-if-includes"].concat(),
            ["--", "mirror"].concat(),
            ["\"", "+refs/"].concat(),
            ["\"", "+HEAD"].concat(),
        ];
        // Every source, in subfolders too.
        let mut files = Vec::new();
        let mut todo = vec![dir];
        while let Some(folder) = todo.pop() {
            for entry in std::fs::read_dir(folder).unwrap().flatten() {
                if entry.file_type().unwrap().is_dir() { todo.push(entry.path()) } else { files.push(entry) }
            }
        }
        for entry in files {
            let name = entry.file_name().to_string_lossy().into_owned();
            if name == "team.rs" {
                // This file names them only inside its own checks and tests.
                continue;
            }
            let text = std::fs::read_to_string(entry.path()).unwrap();
            for word in &words {
                assert!(!text.contains(word.as_str()), "{name} contains {word}");
            }
            let force = ["--", "force"].concat();
            for line in text.lines().filter(|l| l.contains(&force)) {
                assert!(line.contains("\"update\"") || line.contains("update --check"), "{name}: {line}");
            }
        }
    }

    #[test]
    fn each_action_is_one_fixed_command_line() {
        let p = "/games/yard day";
        assert_eq!(Action::Pull.argv(p).unwrap(), ["team", "pull", "--project", p, "--json"]);
        assert_eq!(
            Action::AcceptBranch("mira/beehive-remake".into()).argv(p).unwrap(),
            ["team", "accept-branch", "mira/beehive-remake", "--project", p, "--json"]
        );
        assert_eq!(Action::StartBranch(" chat/day-night-sky ".into()).argv(p).unwrap()[2], "chat/day-night-sky");
        assert_eq!(Action::Lock("res://art/beehive.blend".into()).argv(p).unwrap()[3], "art/beehive.blend");
        assert!(Action::LockBinaries("sometimes".into()).argv(p).is_err());
        let action: Action = serde_json::from_value(json!({ "kind": "accept_branch", "value": "theo/gate-swing" })).unwrap();
        assert_eq!(action, Action::AcceptBranch("theo/gate-swing".into()));
        let action: Action = serde_json::from_value(json!({ "kind": "push" })).unwrap();
        assert_eq!(action, Action::Push);
        // There is no action that names a force.
        assert!(serde_json::from_value::<Action>(json!({ "kind": "force_push" })).is_err());
    }

    #[test]
    fn progress_lines_are_told_from_the_result() {
        assert_eq!(
            parse_line(r#"{"progress": {"step": "fetch", "text": "Fetching from origin"}}"#),
            Line::Progress { step: "fetch".into(), text: "Fetching from origin".into() }
        );
        assert!(matches!(parse_line(r#"{"state": "pushed", "progress": 1}"#), Line::Object(_)));
        assert_eq!(parse_line("Syncing uv env..."), Line::Noise);
        assert_eq!(parse_line("{not json"), Line::Noise);
    }

    #[test]
    fn the_fingerprint_moves_with_the_refs() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path();
        std::fs::create_dir_all(p.join(".git/refs/remotes/origin")).unwrap();
        std::fs::write(p.join(".git/HEAD"), "ref: refs/heads/main\n").unwrap();
        let a = fingerprint(p);
        assert_eq!(a, fingerprint(p));
        std::fs::write(p.join(".git/refs/remotes/origin/main"), "1111111111111111111111111111111111111111\n").unwrap();
        let b = fingerprint(p);
        assert_ne!(a, b);
        std::fs::write(p.join(".git/refs/remotes/origin/main"), "2222222222222222222222222222222222222222\n").unwrap();
        assert_ne!(b, fingerprint(p));
        std::fs::create_dir_all(p.join(".joinery/team")).unwrap();
        let c = fingerprint(p);
        std::fs::write(p.join(".joinery/team/state.json"), "{\"last_fetch\": 1}").unwrap();
        assert_ne!(c, fingerprint(p));
    }

    #[test]
    fn the_background_fetch_waits_for_focus_a_remote_and_power() {
        let now = Instant::now();
        let long_ago = now.checked_sub(FETCH_EVERY + Duration::from_secs(1));
        assert!(fetch_due(None, now, true, true, false));
        assert!(fetch_due(long_ago, now, true, true, false));
        assert!(!fetch_due(Some(now), now, true, true, false));
        assert!(!fetch_due(long_ago, now, false, true, false));
        assert!(!fetch_due(long_ago, now, true, false, false));
        assert!(!fetch_due(long_ago, now, true, true, true));
    }

    #[test]
    fn origin_is_read_from_the_git_config() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(dir.path().join(".git")).unwrap();
        assert!(!has_origin(dir.path()));
        std::fs::write(dir.path().join(".git/config"), "[remote \"origin\"]\n\turl = git@host:team/game.git\n").unwrap();
        assert!(has_origin(dir.path()));
    }
}
