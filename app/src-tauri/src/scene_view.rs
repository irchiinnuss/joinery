//! The scene view's renderer: a hidden Godot process that draws a project's scenes.
//!
//! `resources/scene_view.gd` runs in Joinery's own editor build with
//! `JOINERY_BACKGROUND=1` and `--audio-driver Dummy`: no focus taken, no Dock icon,
//! no window on any screen, no sound. The app talks to it over a local socket: one
//! JSON line per request, one JSON line back and then that reply's bytes (a frame).
//!
//! It starts on first use, stays while a scene is open in the app (`scene_hold`),
//! and stops after `IDLE` with nothing asked of it. Two can run for a project: one
//! showing scenes as saved (no game code runs), one with scripts running, which
//! gets a HOME of its own so the game's saves and settings are never touched.
//!
//! Stock Godot can't stay hidden (no background switch, and `--headless` draws
//! nothing): `scene_renderer` says so and the app shows its own draft instead.

use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};

use crate::commands::resolve_project;
use crate::error::AppError;
use crate::scene_tscn::{self, SceneInfo, SceneRow};

const SCRIPT: &str = include_str!("../resources/scene_view.gd");
/// How long a renderer nobody holds or asks anything of stays up.
pub const IDLE: Duration = Duration::from_secs(90);
const START_TIMEOUT: Duration = Duration::from_secs(60);
const REPLY_TIMEOUT: Duration = Duration::from_secs(120);
/// The largest reply taken (a 4096×4096 PNG is well under it).
const MAX_PAYLOAD: usize = 96 * 1024 * 1024;

// ---------- the protocol ----------

/// A request as it goes down the socket: one line of JSON.
pub fn encode(request: &Value) -> Vec<u8> {
    let mut line = serde_json::to_vec(request).unwrap_or_else(|_| b"{}".to_vec());
    line.push(b'\n');
    line
}

/// Read one reply: its JSON line, then the `bytes` it announces. `pending` holds what
/// was read past the end of the last reply.
pub fn read_reply(reader: &mut impl Read, pending: &mut Vec<u8>) -> Result<(Value, Vec<u8>), AppError> {
    let mut chunk = [0u8; 64 * 1024];
    let newline = loop {
        if let Some(at) = pending.iter().position(|b| *b == b'\n') {
            break at;
        }
        if pending.len() > 1024 * 1024 {
            return Err(AppError::Host("The scene renderer sent something that isn't a reply.".into()));
        }
        let n = reader.read(&mut chunk).map_err(gone)?;
        if n == 0 {
            return Err(AppError::Host("The scene renderer stopped.".into()));
        }
        pending.extend_from_slice(&chunk[..n]);
    };
    let head: Value = serde_json::from_slice(&pending[..newline]).map_err(|_| AppError::Host("The scene renderer sent something that isn't a reply.".into()))?;
    pending.drain(..=newline);
    let need = head.get("bytes").and_then(Value::as_u64).unwrap_or(0) as usize;
    if need > MAX_PAYLOAD {
        return Err(AppError::Host("The scene renderer's reply is too large.".into()));
    }
    while pending.len() < need {
        let n = reader.read(&mut chunk).map_err(gone)?;
        if n == 0 {
            return Err(AppError::Host("The scene renderer stopped.".into()));
        }
        pending.extend_from_slice(&chunk[..n]);
    }
    let payload: Vec<u8> = pending.drain(..need).collect();
    Ok((head, payload))
}

fn gone(error: std::io::Error) -> AppError {
    if matches!(error.kind(), std::io::ErrorKind::WouldBlock | std::io::ErrorKind::TimedOut) {
        AppError::Host("The scene renderer took too long to answer.".into())
    } else {
        AppError::Host(format!("The scene renderer stopped: {error}"))
    }
}

/// A reply's head and payload as one buffer for the webview: the head's length
/// (4 bytes, little-endian), the head as JSON, then the payload.
pub fn pack(head: &Value, payload: &[u8]) -> Vec<u8> {
    let text = serde_json::to_vec(head).unwrap_or_else(|_| b"{}".to_vec());
    let mut out = Vec::with_capacity(4 + text.len() + payload.len());
    out.extend_from_slice(&(text.len() as u32).to_le_bytes());
    out.extend_from_slice(&text);
    out.extend_from_slice(payload);
    out
}

/// One connection to a renderer: requests go one at a time.
pub struct Link {
    stream: TcpStream,
    pending: Vec<u8>,
}

impl Link {
    pub fn new(stream: TcpStream) -> Self {
        let _ = stream.set_nodelay(true);
        let _ = stream.set_read_timeout(Some(REPLY_TIMEOUT));
        Self { stream, pending: Vec::new() }
    }

    /// Ask and wait for the answer. A reply with `ok: false` is an error with its own words.
    pub fn ask(&mut self, request: &Value) -> Result<(Value, Vec<u8>), AppError> {
        self.stream.write_all(&encode(request)).map_err(gone)?;
        let (head, payload) = read_reply(&mut self.stream, &mut self.pending)?;
        if head.get("ok").and_then(Value::as_bool) != Some(true) {
            let why = head.get("error").and_then(Value::as_str).unwrap_or("The scene renderer couldn't do that.");
            return Err(AppError::Project(why.to_owned()));
        }
        Ok((head, payload))
    }
}

// ---------- the process ----------

/// How the renderer is started. `home`: a HOME of its own (the scripts-running one).
pub fn command(binary: &Path, project: &Path, script: &Path, port: u16, mode: &str, home: Option<&Path>) -> Command {
    let mut command = Command::new(binary);
    command
        .arg("--path")
        .arg(project)
        .args(["--audio-driver", "Dummy", "--disable-vsync", "--resolution", "64x64", "--position", "-30000,-30000", "--script"])
        .arg(script)
        .arg("--")
        .arg(format!("--port={port}"))
        .arg(format!("--mode={mode}"))
        // Never in front, never key, no Dock icon (godot_patches 0021).
        .env("JOINERY_BACKGROUND", "1")
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    if let Some(home) = home {
        command.env("HOME", home);
    }
    for agent in &joinery_protocol::agents::AGENTS {
        for name in agent.shell_env {
            command.env_remove(name);
        }
    }
    command
}

struct Server {
    child: Child,
    link: Link,
    used: Instant,
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.link.stream.write_all(&encode(&json!({"op": "quit"})));
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

type Key = (PathBuf, String);

#[derive(Default)]
struct Pool {
    servers: HashMap<Key, Arc<Mutex<Option<Server>>>>,
    /// Projects with a scene open in the app: their renderers stay.
    held: HashMap<PathBuf, usize>,
    sweeping: bool,
}

fn pool() -> &'static Mutex<Pool> {
    static POOL: OnceLock<Mutex<Pool>> = OnceLock::new();
    POOL.get_or_init(Mutex::default)
}

fn script_file() -> Result<PathBuf, AppError> {
    let dir = crate::cache::dir().ok_or_else(|| AppError::Project("No folder to keep the scene renderer's script in.".into()))?.join("scene");
    std::fs::create_dir_all(&dir).map_err(|e| AppError::Project(e.to_string()))?;
    let file = dir.join("scene_view.gd");
    if std::fs::read_to_string(&file).ok().as_deref() != Some(SCRIPT) {
        std::fs::write(&file, SCRIPT).map_err(|e| AppError::Project(e.to_string()))?;
    }
    Ok(file)
}

/// Which editor draws scenes for this project, and whether it can stay hidden.
#[derive(Debug, Clone, Serialize)]
pub struct Renderer {
    /// True when Joinery's own editor build is there: scenes are drawn by Godot.
    pub available: bool,
    pub editor: String,
    /// Why not, in words for the draft view's banner.
    pub reason: String,
}

pub fn renderer_for(project: &Path) -> Renderer {
    let (repo, _) = crate::tools::repo_for(Some(project), None);
    match crate::godot_bin::choose(&repo) {
        Ok(choice) if crate::godot_bin::is_joinery_editor(&choice.path) => Renderer { available: true, editor: choice.path.to_string_lossy().into_owned(), reason: String::new() },
        Ok(choice) => Renderer {
            available: false,
            editor: choice.path.to_string_lossy().into_owned(),
            reason: "Joinery's Godot editor isn't installed, so this is a draft: grass, shaders and anything scripts build are missing.".into(),
        },
        Err(error) => Renderer { available: false, editor: String::new(), reason: error.to_string() },
    }
}

fn start(binary: &Path, project: &Path, mode: &str) -> Result<Server, AppError> {
    let script = script_file()?;
    // A free port: bound, read, released, then handed to Godot.
    let port = TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map_err(|e| AppError::Project(e.to_string()))?.port();
    let home = (mode == "run").then(|| crate::cache::dir().map(|d| d.join("scene").join("home"))).flatten();
    if let Some(home) = &home {
        let _ = std::fs::create_dir_all(home);
    }
    let mut command = command(binary, project, &script, port, mode, home.as_deref());
    // What Godot says goes to a file beside its script, for when it won't start.
    if let Some(log) = script.parent().and_then(|d| std::fs::File::create(d.join(format!("renderer-{mode}.log"))).ok()) {
        if let Ok(copy) = log.try_clone() {
            command.stdout(log).stderr(copy);
        }
    }
    let mut child = command.spawn().map_err(|e| AppError::failed("Couldn't start Godot to draw the scene.", binary.to_string_lossy(), None, &e.to_string()))?;
    let deadline = Instant::now() + START_TIMEOUT;
    let stream = loop {
        match TcpStream::connect_timeout(&([127, 0, 0, 1], port).into(), Duration::from_millis(200)) {
            Ok(stream) => break stream,
            Err(_) if Instant::now() < deadline => {
                if let Ok(Some(status)) = child.try_wait() {
                    let said = script.parent().and_then(|d| std::fs::read_to_string(d.join(format!("renderer-{mode}.log"))).ok()).unwrap_or_default();
                    return Err(AppError::failed("Godot stopped before it could draw the scene.", binary.to_string_lossy(), status.code(), &said));
                }
                std::thread::sleep(Duration::from_millis(25));
            }
            Err(e) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(AppError::failed("Godot didn't answer in time.", binary.to_string_lossy(), None, &e.to_string()));
            }
        }
    };
    Ok(Server { child, link: Link::new(stream), used: Instant::now() })
}

fn slot(project: &Path, mode: &str) -> Arc<Mutex<Option<Server>>> {
    let mut pool = pool().lock().unwrap_or_else(|e| e.into_inner());
    pool.servers.entry((project.to_owned(), mode.to_owned())).or_default().clone()
}

/// Ask the project's renderer (started if it isn't up). One retry when it had gone away.
pub fn ask(project: &Path, mode: &str, request: &Value) -> Result<(Value, Vec<u8>), AppError> {
    let mode = if mode == "run" { "run" } else { "saved" };
    let cell = slot(project, mode);
    let mut guard = cell.lock().unwrap_or_else(|e| e.into_inner());
    for attempt in 0..2 {
        if guard.is_none() {
            let renderer = renderer_for(project);
            if !renderer.available {
                return Err(AppError::Project(renderer.reason));
            }
            *guard = Some(start(Path::new(&renderer.editor), project, mode)?);
        }
        let server = guard.as_mut().expect("started above");
        server.used = Instant::now();
        match server.link.ask(request) {
            Err(AppError::Host(_)) if attempt == 0 => *guard = None, // it had stopped: once more with a new one
            other => return other,
        }
    }
    Err(AppError::Host("The scene renderer stopped.".into()))
}

/// Stop renderers nobody holds that have been idle for `idle`; `project`: only that project's, now.
pub fn sweep(idle: Duration, project: Option<&Path>) -> usize {
    let cells: Vec<(Key, Arc<Mutex<Option<Server>>>)> = {
        let pool = pool().lock().unwrap_or_else(|e| e.into_inner());
        pool.servers.iter().filter(|(key, _)| project.map_or(pool.held.get(&key.0).copied().unwrap_or(0) == 0, |p| p == key.0)).map(|(k, c)| (k.clone(), c.clone())).collect()
    };
    let mut stopped = 0;
    for (_, cell) in cells {
        // One that is answering right now is in use: leave it.
        if let Ok(mut guard) = cell.try_lock() {
            if guard.as_ref().is_some_and(|s| project.is_some() || s.used.elapsed() >= idle) {
                *guard = None;
                stopped += 1;
            }
        }
    }
    stopped
}

/// Stop every renderer now (the app is closing).
pub fn stop_all() -> usize {
    let cells: Vec<Arc<Mutex<Option<Server>>>> = {
        let mut pool = pool().lock().unwrap_or_else(|e| e.into_inner());
        pool.held.clear();
        pool.servers.values().cloned().collect()
    };
    cells.iter().filter(|cell| cell.try_lock().is_ok_and(|mut guard| guard.take().is_some())).count()
}

/// How many renderers are up (tests, and the idle sweep's own stop condition).
pub fn running() -> usize {
    let cells: Vec<Arc<Mutex<Option<Server>>>> = pool().lock().unwrap_or_else(|e| e.into_inner()).servers.values().cloned().collect();
    cells.iter().filter(|c| c.try_lock().map(|g| g.is_some()).unwrap_or(true)).count()
}

fn sweep_in_background() {
    {
        let mut pool = pool().lock().unwrap_or_else(|e| e.into_inner());
        if pool.sweeping {
            return;
        }
        pool.sweeping = true;
    }
    tauri::async_runtime::spawn(async {
        loop {
            tokio::time::sleep(Duration::from_secs(15)).await;
            let left = tauri::async_runtime::spawn_blocking(|| {
                sweep(IDLE, None);
                running()
            })
            .await
            .unwrap_or(0);
            if left == 0 {
                pool().lock().unwrap_or_else(|e| e.into_inner()).sweeping = false;
                break;
            }
        }
    });
}

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, AppError> + Send + 'static) -> Result<T, AppError> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| AppError::Host(e.to_string()))?
}

// ---------- commands ----------

/// Every scene of the project with its kind (the Scenes picker).
#[tauri::command]
pub async fn scene_list(project: String) -> Result<Vec<SceneRow>, AppError> {
    let dir = resolve_project(&project)?;
    blocking(move || Ok(scene_tscn::list(&dir))).await
}

/// A scene's own nodes and kind, read from the file.
#[tauri::command]
pub async fn scene_info(project: String, path: String) -> Result<SceneInfo, AppError> {
    let dir = resolve_project(&project)?;
    blocking(move || {
        let (rel, full) = scene_tscn::project_file(&dir, &path)?;
        let text = std::fs::read_to_string(&full).map_err(|e| AppError::Project(format!("{rel}: {e}")))?;
        let used = scene_tscn::used_by(&dir, &rel);
        Ok(scene_tscn::describe(&dir, &rel, &text, used))
    })
    .await
}

#[tauri::command]
pub async fn scene_renderer(project: String) -> Result<Renderer, AppError> {
    let dir = resolve_project(&project)?;
    blocking(move || Ok(renderer_for(&dir))).await
}

/// The scene a request names, as Godot loads it: a project scene (`res://…`), or the
/// same scene as it was before a change waiting for review (`before_of`: that change's id).
fn scene_path(dir: &Path, path: &str, before_of: Option<&str>) -> Result<String, AppError> {
    let (rel, _) = scene_tscn::project_file(dir, path)?;
    match before_of {
        None => Ok(format!("res://{rel}")),
        Some(tx) if !tx.is_empty() && tx.chars().all(|c| c.is_ascii_alphanumeric()) => {
            let original = dir.join(".joinery").join("transactions").join(tx).join("original").join(&rel);
            if !original.is_file() {
                return Err(AppError::Project("This change kept no copy of the scene as it was.".into()));
            }
            Ok(original.to_string_lossy().into_owned())
        }
        Some(_) => Err(AppError::Project("That isn't a change.".into())),
    }
}

/// Requests the webview may make of the renderer, and the keys each may carry. A frame may
/// carry edits (`edits`: set, drag or props, each checked the same way) drawn in that frame,
/// and ask for the picked node's place (`get`) and Inspector (`inspect`, `open`) with it.
fn checked(request: &Value) -> Result<Value, AppError> {
    const OPS: &[&str] = &["frame", "pick", "get", "set", "drag", "close", "inspect", "props", "resources"];
    const EDITS: &[&str] = &["set", "drag", "props"];
    const KEYS: &[&str] = &[
        "op", "slot", "w", "h", "quality", "fmt", "yaw", "pitch", "dist", "pan", "zoom", "camera", "focus", "select", "space", "x", "y", "node", "transform", "position", "rotation", "scale",
        "start", "kind", "axis", "amount", "snap", "props", "sub", "get", "inspect", "open",
    ];
    let object = request.as_object().ok_or_else(|| AppError::Project("Not a request.".into()))?;
    let op = object.get("op").and_then(Value::as_str).unwrap_or("");
    if !OPS.contains(&op) {
        return Err(AppError::Project(format!("The scene view doesn't do \"{op}\".")));
    }
    let own: &[&str] = match op {
        "resources" => &["types", "fresh"],
        "frame" => &["edits"],
        _ => &[],
    };
    let mut out: serde_json::Map<String, Value> = object.iter().filter(|(k, _)| KEYS.contains(&k.as_str()) || own.contains(&k.as_str())).map(|(k, v)| (k.clone(), v.clone())).collect();
    if let Some(edits) = out.get("edits") {
        let list = edits.as_array().ok_or_else(|| AppError::Project("Not a list of edits.".into()))?;
        let mut kept = Vec::with_capacity(list.len());
        for edit in list {
            let edit = checked(edit)?;
            if !EDITS.contains(&edit["op"].as_str().unwrap_or("")) {
                return Err(AppError::Project("A frame carries only edits.".into()));
            }
            kept.push(edit);
        }
        out.insert("edits".into(), Value::Array(kept));
    }
    Ok(Value::Object(out))
}

/// The open request for a scene: `frame` is how the camera fits it, "level" (the middle 90%
/// of what it places) or "object" (all of it); anything else leaves it to the renderer.
pub fn open_request(scene: &str, slot: &str, fresh: bool, frame: &str) -> Value {
    let mut request = json!({"op": "open", "scene": scene, "slot": slot, "fresh": fresh});
    if matches!(frame, "level" | "object") {
        request["frame"] = json!(frame);
    }
    request
}

/// How a scene of this kind is framed (the kind the file says, scene_tscn::describe).
pub fn framing(kind: &str) -> &'static str {
    match kind {
        "level" => "level",
        "object" => "object",
        _ => "",
    }
}

/// Load a scene into a slot of the renderer ("main", "before"…); the reply says what it is.
#[tauri::command]
pub async fn scene_open(project: String, path: String, mode: String, slot: Option<String>, before_of: Option<String>, fresh: Option<bool>, frame: Option<String>) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let scene = scene_path(&dir, &path, before_of.as_deref())?;
    sweep_in_background();
    blocking(move || {
        let request = open_request(&scene, slot.as_deref().unwrap_or("main"), fresh.unwrap_or(false), framing(frame.as_deref().unwrap_or("")));
        ask(&dir, &mode, &request).map(|(head, _)| head)
    })
    .await
}

/// A frame: the reply's head and the picture in one buffer (`pack`).
#[tauri::command]
pub async fn scene_frame(project: String, mode: String, request: Value) -> Result<tauri::ipc::Response, AppError> {
    let dir = resolve_project(&project)?;
    let request = checked(&request)?;
    blocking(move || ask(&dir, &mode, &request).map(|(head, payload)| tauri::ipc::Response::new(pack(&head, &payload)))).await
}

/// Anything else asked of the renderer: pick, get, set, drag, close, and the Inspector's
/// inspect, props and resources.
#[tauri::command]
pub async fn scene_call(project: String, mode: String, request: Value) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let request = checked(&request)?;
    blocking(move || ask(&dir, &mode, &request).map(|(head, _)| head)).await
}

/// A scene open in the app keeps the project's renderers; the last one closed lets them idle out.
#[tauri::command]
pub async fn scene_hold(project: String, held: bool) -> Result<(), AppError> {
    let dir = resolve_project(&project)?;
    let mut pool = pool().lock().unwrap_or_else(|e| e.into_inner());
    let count = pool.held.entry(dir).or_default();
    *count = if held { *count + 1 } else { count.saturating_sub(1) };
    Ok(())
}

/// Stop the project's renderers now (the project was closed).
#[tauri::command]
pub async fn scene_stop(project: String) -> Result<usize, AppError> {
    let dir = resolve_project(&project)?;
    pool().lock().unwrap_or_else(|e| e.into_inner()).held.remove(&dir);
    blocking(move || Ok(sweep(Duration::ZERO, Some(&dir)))).await
}

/// One node's change by hand: the properties to set (Godot's own text) or take out (null),
/// on the node or on one of the scene's own built-in resources it holds (`resource`: the
/// property path to it, `["mesh"]`; empty for the node itself). `order`: the property names
/// as Godot lists them for it, so a new line goes where Godot itself would write it.
#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct NodeEdit {
    pub node: String,
    #[serde(default)]
    pub resource: Vec<String>,
    pub props: std::collections::BTreeMap<String, Option<String>>,
    #[serde(default)]
    pub order: Vec<String>,
}

/// `text` with the edits made (scene_tscn::set_props_ordered for each). A resource file a
/// value names gets its `[ext_resource]` line, typed by its extension alone.
pub fn apply_edits(text: &str, edits: &[NodeEdit]) -> Result<String, AppError> {
    apply_edits_in(None, text, edits)
}

/// The same, with the project's files read for each new `[ext_resource]` line's type and uid.
pub fn apply_edits_in(project: Option<&Path>, text: &str, edits: &[NodeEdit]) -> Result<String, AppError> {
    let info = |path: &str| project.map(|p| scene_tscn::ext_info(p, path)).unwrap_or_else(|| scene_tscn::ext_info(Path::new("/nonexistent"), path));
    let mut out = text.to_owned();
    for edit in edits {
        let props: Vec<(String, Option<String>)> = edit.props.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
        out = scene_tscn::set_props_ordered(&out, &edit.node, &edit.resource, &props, &edit.order, &info)?;
    }
    Ok(out)
}

/// Save the user's own move of a node: only its lines change in the file, and the save
/// goes through the change system like a Files save (`joinery edit save`), so it is on
/// the Timeline and can be reverted. `base`: the file's hash when the scene was read.
/// `waiting`: the batch this save writes, as the view told it (`scene_waiting`).
#[tauri::command]
pub async fn scene_save(project: String, path: String, base: String, edits: Vec<NodeEdit>, summary: Option<String>, waiting: Option<String>) -> Result<Value, AppError> {
    let _writing = Writing::start();
    let saved = save_edits(project.clone(), path.clone(), base.clone(), edits, summary).await;
    let mut outbox = outbox().lock().unwrap_or_else(|e| e.into_inner());
    if let Some(key) = waiting {
        outbox.waiting.remove(&key);
    }
    if let Ok(now) = &saved {
        outbox.rebase(&project, &path, &base, now);
    }
    saved
}

async fn save_edits(project: String, path: String, base: String, edits: Vec<NodeEdit>, summary: Option<String>) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let (rel, full) = scene_tscn::project_file(&dir, &path)?;
    let text = std::fs::read_to_string(&full).map_err(|e| AppError::Project(format!("{rel}: {e}")))?;
    let now = crate::files::sha256_hex(text.as_bytes());
    if !base.is_empty() && now != base {
        return Ok(json!({ "conflict": true, "sha256": now }));
    }
    let next = apply_edits_in(Some(&dir), &text, &edits)?;
    if next == text {
        return Ok(json!({ "unchanged": true, "sha256": now }));
    }
    let summary = summary.map(|s| format!("You {} in {rel}", lower_first(s.trim()))).unwrap_or_default();
    crate::files::save_as_user(project, rel, next, now, summary).await
}

// ---------- edits drawn but not yet written when the app quits ----------
//
// The scene view writes edits by hand after a short quiet spell (state.svelte.ts `queueWrite`).
// Each batch waiting for it is told here as it grows, so quitting the app before the spell
// ends still writes what was drawn: on the way out the saves under way finish, then every
// batch still waiting is saved like any other (`write_waiting`).

/// A batch of edits by hand waiting to be written into one scene file.
#[derive(Debug, Clone, Default, serde::Deserialize)]
pub struct Waiting {
    pub project: String,
    pub path: String,
    /// The file's hash the edits were made on.
    pub base: String,
    pub edits: Vec<NodeEdit>,
    #[serde(default)]
    pub summary: String,
}

#[derive(Default)]
pub struct Outbox {
    /// By the view's key for each batch: its window, then its number, so oldest first.
    pub waiting: std::collections::BTreeMap<String, Waiting>,
    /// Saves under way.
    pub writing: usize,
}

impl Outbox {
    /// A save of `path` made on `base` came back: batches waiting on the same file as it was
    /// (made while that save was under way, on top of what it wrote) now follow the file it wrote.
    pub fn rebase(&mut self, project: &str, path: &str, base: &str, saved: &Value) {
        let Some(now) = saved.get("sha256").and_then(Value::as_str).filter(|_| saved.get("conflict").is_none()) else { return };
        for batch in self.waiting.values_mut() {
            if batch.project == project && batch.path == path && batch.base == base {
                batch.base = now.to_owned();
            }
        }
    }
}

fn outbox() -> &'static Mutex<Outbox> {
    static OUTBOX: OnceLock<Mutex<Outbox>> = OnceLock::new();
    OUTBOX.get_or_init(Mutex::default)
}

/// A save under way, counted while it lasts.
struct Writing;

impl Writing {
    fn start() -> Self {
        outbox().lock().unwrap_or_else(|e| e.into_inner()).writing += 1;
        Writing
    }
}

impl Drop for Writing {
    fn drop(&mut self) {
        let mut outbox = outbox().lock().unwrap_or_else(|e| e.into_inner());
        outbox.writing = outbox.writing.saturating_sub(1);
    }
}

/// The view's batch `key` as it is now (null: written or given up, nothing waits).
#[tauri::command]
pub async fn scene_waiting(key: String, batch: Option<Waiting>) -> Result<(), AppError> {
    let mut outbox = outbox().lock().unwrap_or_else(|e| e.into_inner());
    match batch {
        Some(batch) => outbox.waiting.insert(key, batch),
        None => outbox.waiting.remove(&key),
    };
    Ok(())
}

/// How long quitting waits for the scene view's edits to be written.
pub const QUIT_WAIT: Duration = Duration::from_secs(15);

/// The app is quitting: let the saves under way finish, then write every batch still waiting,
/// oldest first, each one the user's own change like any other. Gives up after `limit`. How
/// many were written.
pub fn write_waiting(limit: Duration) -> usize {
    let deadline = Instant::now() + limit;
    while outbox().lock().unwrap_or_else(|e| e.into_inner()).writing > 0 && Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(25));
    }
    let mut written = 0;
    loop {
        let next = {
            let mut outbox = outbox().lock().unwrap_or_else(|e| e.into_inner());
            let key = outbox.waiting.keys().next().cloned();
            key.and_then(|k| outbox.waiting.remove(&k))
        };
        let Some(batch) = next else { break };
        let left = deadline.saturating_duration_since(Instant::now());
        if left.is_zero() {
            break;
        }
        let Waiting { project, path, base, edits, summary } = batch;
        let (p, f, b) = (project.clone(), path.clone(), base.clone());
        let saved = tauri::async_runtime::block_on(async move { tokio::time::timeout(left, save_edits(p, f, b, edits, Some(summary).filter(|s| !s.is_empty()))).await });
        if let Ok(Ok(value)) = saved {
            outbox().lock().unwrap_or_else(|e| e.into_inner()).rebase(&project, &path, &base, &value);
            written += usize::from(value.get("conflict").is_none());
        }
    }
    written
}

/// "Moved Grill" → "moved Grill", for "You moved Grill in …".
pub fn lower_first(text: &str) -> String {
    let mut chars = text.chars();
    chars.next().map(|c| c.to_lowercase().chain(chars).collect()).unwrap_or_default()
}

/// A small picture of a scene for the picker, drawn once and kept until the file changes.
/// None when there is nothing to show (no renderer, or the scene draws nothing as saved).
#[tauri::command]
pub async fn scene_thumb(project: String, path: String) -> Result<Option<String>, AppError> {
    let dir = resolve_project(&project)?;
    let (rel, full) = scene_tscn::project_file(&dir, &path)?;
    let Some(folder) = crate::cache::dir().map(|d| d.join("scene").join("thumbs")) else { return Ok(None) };
    let Some(key) = crate::cache::file_key(&full) else { return Ok(None) };
    let file = folder.join(format!("{key:016x}.jpg"));
    if file.is_file() {
        return Ok(Some(file.to_string_lossy().into_owned()));
    }
    sweep_in_background();
    blocking(move || {
        if !renderer_for(&dir).available {
            return Ok(None);
        }
        let kind = std::fs::read_to_string(&full).map(|text| scene_tscn::describe(&dir, &rel, &text, 0).kind).unwrap_or_default();
        let opened = ask(&dir, "saved", &open_request(&format!("res://{rel}"), "thumb", false, framing(&kind)));
        let Ok((head, _)) = opened else { return Ok(None) };
        let frame = ask(&dir, "saved", &json!({"op": "frame", "slot": "thumb", "w": 320, "h": 200, "quality": 0.8, "pitch": -28}));
        let _ = ask(&dir, "saved", &json!({"op": "close", "slot": "thumb"}));
        let (_, picture) = frame?;
        if head.get("visuals").and_then(Value::as_u64) == Some(0) || picture.is_empty() {
            return Ok(None);
        }
        std::fs::create_dir_all(&folder).map_err(|e| AppError::Project(e.to_string()))?;
        std::fs::write(&file, &picture).map_err(|e| AppError::Project(e.to_string()))?;
        Ok(Some(file.to_string_lossy().into_owned()))
    })
    .await
}

/// The same scene view in a window of its own, with the chat beside it.
#[tauri::command]
pub async fn scene_pop_out<R: tauri::Runtime>(app: tauri::AppHandle<R>, project: String, chat: String, scene: String) -> Result<String, AppError> {
    use tauri::Manager;
    let key = crate::files::sha256_hex(format!("{project}\0{chat}\0{scene}").as_bytes());
    let label = format!("scene-{}", &key[..12]);
    if let Some(window) = app.get_webview_window(&label) {
        let _ = window.set_focus();
        return Ok(label);
    }
    let query: String = [("window", "scene"), ("project", project.as_str()), ("chat", chat.as_str()), ("scene", scene.as_str())]
        .iter()
        .map(|(k, v)| format!("{k}={}", percent(v)))
        .collect::<Vec<_>>()
        .join("&");
    let name = scene.rsplit('/').next().unwrap_or(&scene).to_owned();
    tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App(format!("index.html?{query}").into()))
        .title(name)
        .inner_size(1280.0, 800.0)
        .min_inner_size(720.0, 480.0)
        .build()
        .map_err(|e| AppError::Project(format!("Couldn't open the window: {e}")))?;
    Ok(label)
}

/// Percent-encode a query value (everything but unreserved characters).
pub fn percent(value: &str) -> String {
    value.bytes().map(|b| if b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b'~') { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

#[cfg(test)]
#[path = "fuzz/scene_view.rs"]
mod fuzz;

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    #[test]
    fn a_request_is_one_line_of_json() {
        let line = encode(&json!({"op": "frame", "w": 1280, "select": "Rooms/Grill\nx"}));
        assert_eq!(line.iter().filter(|b| **b == b'\n').count(), 1);
        assert_eq!(*line.last().unwrap(), b'\n');
        let back: Value = serde_json::from_slice(&line[..line.len() - 1]).unwrap();
        assert_eq!(back["select"], "Rooms/Grill\nx");
    }

    #[test]
    fn replies_are_read_one_at_a_time_however_the_bytes_arrive() {
        // Two replies in one buffer: a frame with 5 bytes (one of them a newline), then a plain answer.
        let mut wire = br#"{"ok":true,"w":2,"bytes":5}"#.to_vec();
        wire.extend_from_slice(b"\nab\ncd");
        wire.extend_from_slice(b"{\"ok\":true,\"node\":\"Grill\",\"bytes\":0}\n");
        let mut pending = Vec::new();
        let mut reader = Cursor::new(wire.clone());
        let (head, payload) = read_reply(&mut reader, &mut pending).unwrap();
        assert_eq!((head["w"].as_u64(), payload.as_slice()), (Some(2), b"ab\ncd".as_slice()));
        let (head, payload) = read_reply(&mut reader, &mut pending).unwrap();
        assert_eq!((head["node"].as_str(), payload.len()), (Some("Grill"), 0));
        // The same bytes one at a time.
        struct Drip(Vec<u8>, usize);
        impl Read for Drip {
            fn read(&mut self, buf: &mut [u8]) -> std::io::Result<usize> {
                if self.1 >= self.0.len() {
                    return Ok(0);
                }
                buf[0] = self.0[self.1];
                self.1 += 1;
                Ok(1)
            }
        }
        let mut pending = Vec::new();
        let mut drip = Drip(wire, 0);
        assert_eq!(read_reply(&mut drip, &mut pending).unwrap().1, b"ab\ncd");
        assert_eq!(read_reply(&mut drip, &mut pending).unwrap().0["node"], "Grill");
        // The end of the stream is the renderer stopping, said so.
        let err = read_reply(&mut drip, &mut pending).unwrap_err();
        assert!(err.to_string().contains("stopped"), "{err}");
    }

    #[test]
    fn a_reply_that_is_not_one_is_refused() {
        let mut pending = Vec::new();
        assert!(read_reply(&mut Cursor::new(b"hello\n".to_vec()), &mut pending).is_err());
        let mut pending = Vec::new();
        let huge = format!("{{\"ok\":true,\"bytes\":{}}}\n", MAX_PAYLOAD + 1);
        assert!(read_reply(&mut Cursor::new(huge.into_bytes()), &mut pending).unwrap_err().to_string().contains("too large"));
        // A payload cut short.
        let mut pending = Vec::new();
        assert!(read_reply(&mut Cursor::new(b"{\"ok\":true,\"bytes\":9}\nabc".to_vec()), &mut pending).is_err());
    }

    #[test]
    fn a_frame_is_packed_as_head_length_head_and_picture() {
        let packed = pack(&json!({"ok": true, "w": 4}), &[9, 8, 7]);
        let n = u32::from_le_bytes(packed[..4].try_into().unwrap()) as usize;
        let head: Value = serde_json::from_slice(&packed[4..4 + n]).unwrap();
        assert_eq!(head["w"], 4);
        assert_eq!(&packed[4 + n..], &[9, 8, 7]);
    }

    /// A stand-in renderer on a real socket: answers each line with what `answer` makes of it.
    fn fake(answer: impl Fn(Value) -> Option<(Value, Vec<u8>)> + Send + 'static) -> (Link, std::thread::JoinHandle<Vec<Value>>) {
        let listener = TcpListener::bind(("127.0.0.1", 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut seen = Vec::new();
            let mut buffer = Vec::new();
            let mut chunk = [0u8; 4096];
            loop {
                while let Some(at) = buffer.iter().position(|b| *b == b'\n') {
                    let request: Value = serde_json::from_slice(&buffer[..at]).unwrap();
                    buffer.drain(..=at);
                    seen.push(request.clone());
                    let Some((mut head, payload)) = answer(request) else { return seen };
                    head["bytes"] = json!(payload.len());
                    stream.write_all(format!("{head}\n").as_bytes()).unwrap();
                    stream.write_all(&payload).unwrap();
                }
                match stream.read(&mut chunk) {
                    Ok(0) | Err(_) => return seen,
                    Ok(n) => buffer.extend_from_slice(&chunk[..n]),
                }
            }
        });
        (Link::new(TcpStream::connect(("127.0.0.1", port)).unwrap()), handle)
    }

    #[test]
    fn requests_and_replies_pair_up_over_a_socket() {
        let (mut link, server) = fake(|request| match request["op"].as_str() {
            Some("frame") => Some((json!({"ok": true, "w": request["w"]}), vec![1u8; 70_000])),
            Some("pick") => Some((json!({"ok": true, "node": "Rooms/Grill"}), Vec::new())),
            Some("open") => Some((json!({"ok": false, "error": "Godot couldn't load this scene."}), Vec::new())),
            _ => None,
        });
        let (head, picture) = link.ask(&json!({"op": "frame", "w": 640})).unwrap();
        assert_eq!((head["w"].as_u64(), picture.len()), (Some(640), 70_000));
        assert_eq!(link.ask(&json!({"op": "pick", "x": 3, "y": 4})).unwrap().0["node"], "Rooms/Grill");
        // The renderer's own refusal comes back in its words, and the link is still good.
        let err = link.ask(&json!({"op": "open", "scene": "res://gone.tscn"})).unwrap_err();
        assert_eq!(err.to_string(), "Godot couldn't load this scene.");
        assert_eq!(link.ask(&json!({"op": "pick"})).unwrap().0["node"], "Rooms/Grill");
        // It goes away mid-conversation: a Host error, which `ask` answers by starting a new one.
        assert!(matches!(link.ask(&json!({"op": "quit"})), Err(AppError::Host(_))));
        let seen = server.join().unwrap();
        assert_eq!(seen.iter().map(|r| r["op"].as_str().unwrap().to_owned()).collect::<Vec<_>>(), ["frame", "pick", "open", "pick", "quit"]);
    }

    #[test]
    fn the_renderer_is_started_hidden_and_silent() {
        let c = command(Path::new("/bin/godot.macos.editor.arm64"), Path::new("/games/yard"), Path::new("/cache/scene_view.gd"), 4711, "saved", None);
        let args: Vec<String> = c.get_args().map(|a| a.to_string_lossy().into_owned()).collect();
        assert_eq!(args, ["--path", "/games/yard", "--audio-driver", "Dummy", "--disable-vsync", "--resolution", "64x64", "--position", "-30000,-30000", "--script", "/cache/scene_view.gd", "--", "--port=4711", "--mode=saved"]);
        let env: HashMap<String, Option<String>> = c.get_envs().map(|(k, v)| (k.to_string_lossy().into_owned(), v.map(|v| v.to_string_lossy().into_owned()))).collect();
        assert_eq!(env.get("JOINERY_BACKGROUND"), Some(&Some("1".to_owned())));
        assert!(!env.contains_key("HOME"));
        assert!(!args.contains(&"--headless".to_owned()), "headless draws nothing");
        // With scripts running the game gets a HOME of its own.
        let run = command(Path::new("/bin/godot"), Path::new("/games/yard"), Path::new("/s.gd"), 1, "run", Some(Path::new("/cache/home")));
        assert!(run.get_envs().any(|(k, v)| k == "HOME" && v == Some(std::ffi::OsStr::new("/cache/home"))));
    }

    #[test]
    fn only_the_scene_views_own_requests_reach_the_renderer() {
        let ok = checked(&json!({"op": "drag", "node": "Grill", "kind": "move", "axis": 0, "amount": 1.5, "scene": "/etc/passwd", "fresh": true})).unwrap();
        assert_eq!(ok, json!({"op": "drag", "node": "Grill", "kind": "move", "axis": 0, "amount": 1.5}));
        for op in ["open", "quit", "ping", ""] {
            assert!(checked(&json!({"op": op})).is_err(), "{op}");
        }
        assert!(checked(&json!("frame")).is_err());
        // The Inspector's own: a node's properties, set on it or a built-in resource of it.
        assert_eq!(checked(&json!({"op": "props", "node": "Crate", "sub": ["mesh"], "props": {"size": "Vector3(2, 2, 2)"}, "scene": "x"})).unwrap(), json!({"op": "props", "node": "Crate", "sub": ["mesh"], "props": {"size": "Vector3(2, 2, 2)"}}));
        assert_eq!(checked(&json!({"op": "resources", "types": "Mesh", "fresh": true})).unwrap()["fresh"], true);
        // A frame carries edits, each checked like a request of its own.
        let framed = checked(&json!({"op": "frame", "w": 64, "inspect": true, "edits": [{"op": "drag", "node": "A", "amount": 1, "scene": "/etc/passwd"}, {"op": "props", "node": "A", "props": {"visible": "false"}}]})).unwrap();
        assert_eq!(framed["edits"], json!([{"op": "drag", "node": "A", "amount": 1}, {"op": "props", "node": "A", "props": {"visible": "false"}}]));
        assert!(checked(&json!({"op": "frame", "edits": [{"op": "open", "scene": "res://x.tscn"}]})).is_err());
        assert!(checked(&json!({"op": "frame", "edits": [{"op": "frame"}]})).is_err());
        assert!(checked(&json!({"op": "frame", "edits": {"op": "set"}})).is_err());
        // Only a frame carries edits.
        assert!(checked(&json!({"op": "get", "edits": [{"op": "set"}]})).unwrap().get("edits").is_none());
    }

    #[test]
    fn a_scene_is_named_inside_the_project_or_as_a_change_kept_it() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        std::fs::create_dir_all(root.join("game")).unwrap();
        std::fs::write(root.join("game/yard.tscn"), "[gd_scene format=3]\n").unwrap();
        assert_eq!(scene_path(&root, "res://game/yard.tscn", None).unwrap(), "res://game/yard.tscn");
        assert!(scene_path(&root, "../outside.tscn", None).is_err());
        assert!(scene_path(&root, "game/yard.gd", None).is_err());
        // Before a change: the copy that change kept, when it kept one.
        assert!(scene_path(&root, "game/yard.tscn", Some("abc123")).unwrap_err().to_string().contains("kept no copy"));
        let kept = root.join(".joinery/transactions/abc123/original/game");
        std::fs::create_dir_all(&kept).unwrap();
        std::fs::write(kept.join("yard.tscn"), "[gd_scene format=3]\n").unwrap();
        assert_eq!(scene_path(&root, "game/yard.tscn", Some("abc123")).unwrap(), kept.join("yard.tscn").to_string_lossy());
        assert!(scene_path(&root, "game/yard.tscn", Some("../../x")).is_err());
    }

    #[test]
    fn edits_by_hand_touch_only_their_nodes_lines() {
        let text = "[gd_scene format=3]\n\n[node name=\"Yard\" type=\"Node3D\"]\n\n[node name=\"A\" type=\"Node3D\" parent=\".\"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0)\n\n[node name=\"B\" type=\"Node3D\" parent=\".\"]\nvisible = false\n";
        let edit = |node: &str, value: Option<&str>| NodeEdit { node: node.into(), props: [("transform".to_owned(), value.map(str::to_owned))].into(), ..Default::default() };
        let after = apply_edits(text, &[edit("A", Some("Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 0, 0)")), edit("B", Some("Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0)"))]).unwrap();
        assert_eq!(after, "[gd_scene format=3]\n\n[node name=\"Yard\" type=\"Node3D\"]\n\n[node name=\"A\" type=\"Node3D\" parent=\".\"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 5, 0, 0)\n\n[node name=\"B\" type=\"Node3D\" parent=\".\"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 2, 0)\nvisible = false\n");
        // Undone: the file as it was.
        let back = apply_edits(&after, &[edit("A", Some("Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0)")), edit("B", None)]).unwrap();
        assert_eq!(back, text);
        assert!(apply_edits(text, &[edit("Nope", None)]).is_err());
    }

    #[test]
    fn a_new_line_follows_the_order_godot_gave_for_it() {
        // The script's own variable goes after the script, as Godot needs it to.
        let text = "[gd_scene format=3]\n\n[node name=\"Shed\" type=\"Node3D\"]\nscript = ExtResource(\"1\")\nspeed = 3.5\n";
        let order: Vec<String> = ["transform", "visible", "script", "speed", "tint"].iter().map(|s| (*s).to_owned()).collect();
        let edit = NodeEdit { node: ".".into(), props: [("tint".to_owned(), Some("Color(1, 0, 0, 1)".to_owned()))].into(), order, ..Default::default() };
        assert!(apply_edits(text, &[edit]).unwrap().ends_with("speed = 3.5\ntint = Color(1, 0, 0, 1)\n"));
    }

    #[test]
    fn a_batch_waiting_follows_the_file_a_save_before_it_wrote() {
        let batch = |base: &str| Waiting { project: "/p".into(), path: "yard.tscn".into(), base: base.into(), ..Default::default() };
        let mut outbox = Outbox::default();
        outbox.waiting.insert("w:000002".into(), batch("aaa"));
        outbox.waiting.insert("w:000003".into(), batch("zzz"));
        outbox.waiting.insert("v:000001".into(), Waiting { path: "grill.tscn".into(), ..batch("aaa") });
        // The save made on "aaa" wrote "bbb": the batch made on top of it follows; others stay.
        outbox.rebase("/p", "yard.tscn", "aaa", &json!({"sha256": "bbb", "state": "accepted"}));
        let bases: Vec<&str> = outbox.waiting.values().map(|w| w.base.as_str()).collect();
        assert_eq!(bases, ["aaa", "bbb", "zzz"]);
        // A conflict wrote nothing: nothing follows it.
        outbox.rebase("/p", "yard.tscn", "bbb", &json!({"conflict": true, "sha256": "ccc"}));
        assert_eq!(outbox.waiting["w:000002"].base, "bbb");
    }

    #[test]
    fn a_level_and_an_object_are_framed_their_own_way() {
        assert_eq!(open_request("res://yard.tscn", "main", false, framing("level"))["frame"], "level");
        assert_eq!(open_request("res://grill.tscn", "thumb", true, framing("object")), json!({"op": "open", "scene": "res://grill.tscn", "slot": "thumb", "fresh": true, "frame": "object"}));
        // UI, 2D and scenes their scripts build: the renderer decides.
        for kind in ["ui", "2d", "script", "", "anything"] {
            assert!(open_request("res://x.tscn", "main", false, framing(kind)).get("frame").is_none(), "{kind}");
        }
    }

    #[test]
    fn the_timeline_words_follow_the_toast() {
        assert_eq!(lower_first("Moved Grill along X"), "moved Grill along X");
        assert_eq!(lower_first("Undid: moved grill"), "undid: moved grill");
        assert_eq!(lower_first(""), "");
    }

    #[test]
    fn query_values_are_percent_encoded() {
        assert_eq!(percent("/games/yard day/game/a&b.tscn"), "%2Fgames%2Fyard%20day%2Fgame%2Fa%26b.tscn");
    }
}
