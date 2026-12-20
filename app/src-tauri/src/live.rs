//! The live channel for the Whiteboard: `live://work`.
//!
//! Every chat host's events pass through `LiveHub::ingest` (from the window sink
//! in `commands.rs`), so work from every host and chat lands on one stream, keyed
//! `<host>/<chat>/<call>`. It reads what the tools already send (ADR 0096's
//! `asset_progress` frames from Blender, Krita and Material Maker; `trail` lines,
//! whose optional `diff` carries the text an edit writes; `done` and `task`) and
//! sends the board small lifecycle events at once and frames under a budget:
//!
//! - **Newest wins.** Each piece of work holds one pending frame; a newer frame
//!   replaces it. Nothing queues, so nothing grows.
//! - **Downscaled.** A frame is written to the app cache at most 512 px on its
//!   long edge (lossless WebP, alpha kept), the file the webview shows.
//! - **Paced.** At most 2 frames a second per tile and 12 in all, round robin.
//! - **In sight only.** The board reports the tiles in view (`live_visibility`);
//!   a tile out of sight gets no frames, but keeps its newest, sent as soon as it
//!   shows. A hidden window reports none.
//!
//! Read-only: nothing here writes to a host or a tool.

use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde_json::{json, Value};

/// The event the board listens for.
pub const EVENT: &str = "live://work";
/// A tile gets at most one frame per this long (2 a second).
pub const PER_TILE: Duration = Duration::from_millis(500);
/// The pacer sends at most one frame per tick (12 a second in all).
pub const TICK: Duration = Duration::from_millis(1000 / 12);
/// The long edge of a frame the board gets.
pub const MAX_EDGE: u32 = 512;
/// Pieces of work the hub remembers; the oldest finished ones go first.
pub const MAX_WORKS: usize = 64;
/// Lines of one edit's diff sent to a code tile.
pub const MAX_DIFF_LINES: usize = 200;

/// Where the hub's events go: the window, or a test.
pub trait LiveOut: Send + Sync + 'static {
    fn send(&self, events: Vec<Value>);
}

#[derive(Debug, Clone, PartialEq)]
pub struct Pending {
    pub image: PathBuf,
    pub step: String,
    pub at: u64,
}

#[derive(Debug)]
struct Slot {
    host: String,
    chat: String,
    task: String,
    /// Still being made.
    live: bool,
    /// Its own part finished (`ended` sent); it lands with its request.
    ended: bool,
    /// The request's own tile (its steps), not a piece made in a tool.
    turn: bool,
    /// The board's tool id, to match a tool's frames to the call that makes them.
    tool: String,
    /// Frames came for it (a call's frames go to one tile).
    framed: bool,
    last_sent: Option<Instant>,
    pending: Option<Pending>,
    rev: u64,
    step: String,
}

/// Where work happens: a host, the chat its events name, and the task (a lane) if any.
type Scope = (String, String, String);

/// A chat's plan: the agent's own to-do list, or Joinery's to-do steps.
#[derive(Default)]
struct Plan {
    steps: Vec<String>,
    states: Vec<String>,
}

#[derive(Default)]
struct Hub {
    works: HashMap<String, Slot>,
    /// Work ids, oldest first: the round robin's order, and what leaves first.
    order: VecDeque<String>,
    visible: HashSet<String>,
    /// Where the round robin starts next.
    cursor: usize,
    /// The newest change each scope has named, for the work that lands with it.
    txs: HashMap<Scope, String>,
    /// Each host's agent (its `connection`), for the request's own tile.
    agents: HashMap<String, String>,
    /// The chat each host runs now (its `chat` event), for work whose events name none.
    chats: HashMap<String, String>,
    /// The request being worked on in each scope: its tile's id.
    turns: HashMap<Scope, String>,
    /// The request's words, from `turn_state`, until its tile starts.
    requests: HashMap<Scope, String>,
    /// A tool's frames by their call id, to the tile of the call that makes them.
    aliases: HashMap<String, String>,
    /// Tasks' titles, for their helpers' tiles.
    titles: HashMap<String, String>,
    plans: HashMap<String, Plan>,
    seq: u64,
}

pub struct LiveHub {
    hub: Mutex<Hub>,
    out: Arc<dyn LiveOut>,
    /// The folder downscaled frames are written to (the app cache's `live/`).
    dir: Option<PathBuf>,
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

fn text<'a>(v: &'a Value, key: &str) -> &'a str {
    v.get(key).and_then(Value::as_str).unwrap_or_default()
}

/// A tool's id as the board names it (glyphs and filters).
fn tool_id(tool: &str, app: &str) -> String {
    let t = if app.is_empty() { tool } else { app };
    match t.to_ascii_lowercase().replace([' ', '_'], "-").as_str() {
        "materialmaker" | "material-maker" => "material-maker".into(),
        "surge" | "surge-xt" => "surge-xt".into(),
        other => other.trim_start_matches("joinery-").to_owned(),
    }
}

/// A plan item's state as the board names it: "", started, done or skipped.
fn plan_state(s: &str) -> &'static str {
    match s {
        "started" | "in_progress" | "running" | "going" => "started",
        "done" | "completed" | "complete" => "done",
        "skipped" | "cancelled" => "skipped",
        _ => "",
    }
}

/// The lines an edit adds, from a unified diff (or a whole file's text when it has no diff marks).
pub fn added_lines(diff: &str) -> Vec<String> {
    let marked = diff.lines().any(|l| l.starts_with("@@") || l.starts_with("+++") || l.starts_with("---"));
    diff.lines()
        .filter_map(|l| {
            if !marked {
                return Some(l.to_owned());
            }
            if l.starts_with("+++") {
                None
            } else {
                l.strip_prefix('+').map(str::to_owned)
            }
        })
        .take(MAX_DIFF_LINES)
        .collect()
}

/// The window: frames and lifecycle go to the board as one `live://work` event.
pub struct Window(pub tauri::AppHandle);
impl LiveOut for Window {
    fn send(&self, events: Vec<Value>) {
        use tauri::Emitter;
        let _ = self.0.emit(EVENT, events);
    }
}

/// The board's tiles in sight (`reportVisible` in src/whiteboard/state.svelte.ts).
#[tauri::command]
pub fn live_visibility(works: Vec<String>, hub: tauri::State<'_, Arc<LiveHub>>) {
    hub.set_visible(works);
}

impl LiveHub {
    pub fn new(out: Arc<dyn LiveOut>, dir: Option<PathBuf>) -> LiveHub {
        if let Some(d) = &dir {
            // Frames last only for the session (ADR 0096).
            let _ = std::fs::remove_dir_all(d);
        }
        LiveHub { hub: Mutex::new(Hub::default()), out, dir }
    }

    /// The board's tiles in sight; frames go only to these.
    pub fn set_visible(&self, works: Vec<String>) {
        self.hub.lock().unwrap().visible = works.into_iter().collect();
    }

    /// One host event in; the lifecycle events it means go out at once.
    pub fn ingest(&self, host: &str, event: &Value) {
        let events = self.hub.lock().unwrap().ingest(host, event, now_ms());
        if !events.is_empty() {
            self.out.send(events);
        }
    }

    /// The next frame to send at `now`, if any: visible, its tile's half second
    /// passed, the round robin's turn. Takes it from its slot.
    pub fn next_frame(&self, now: Instant) -> Option<(String, Pending, u64)> {
        self.hub.lock().unwrap().next_frame(now)
    }

    /// Send one paced frame, if one is due: downscale it into the cache and tell
    /// the board where it is. Returns whether a frame went out.
    pub fn pump(&self, now: Instant) -> bool {
        let Some((work, pending, rev)) = self.next_frame(now) else { return false };
        let Some(dir) = &self.dir else { return false };
        let Some(path) = downscale(&pending.image, dir, &work, rev) else { return false };
        self.out.send(vec![json!({
            "kind": "frame", "work": work, "path": path.to_string_lossy(), "rev": rev,
            "step": pending.step, "at": pending.at,
        })]);
        true
    }

    /// The pacer: one frame per tick at most, until the app ends.
    pub fn spawn_pacer(self: &Arc<Self>) {
        let hub = Arc::clone(self);
        tauri::async_runtime::spawn(async move {
            let mut tick = tokio::time::interval(TICK);
            tick.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                tick.tick().await;
                let hub = Arc::clone(&hub);
                // Decoding and encoding happen off the async threads.
                let _ = tokio::task::spawn_blocking(move || hub.pump(Instant::now())).await;
            }
        });
    }
}

/// What a new tile is.
struct Start<'a> {
    tool: String,
    target: &'a str,
    mode: &'a str,
    turn: bool,
    sub: String,
}

impl Hub {
    fn ingest(&mut self, host: &str, e: &Value, at: u64) -> Vec<Value> {
        let kind = text(e, "kind");
        let task = text(e, "task_id").to_owned();
        if kind == "chat" && task.is_empty() && !text(e, "chat_id").is_empty() {
            self.chats.insert(host.into(), text(e, "chat_id").into());
        }
        // Work whose events name no chat is the chat its host runs: one name for both.
        let chat = self.shown_chat(host, text(e, "chat_id"));
        let scope: Scope = (host.to_owned(), chat.clone(), task.clone());
        let mut out = Vec::new();
        match kind {
            "connection" => {
                let agent = text(e, "agent");
                if !agent.is_empty() {
                    self.agents.insert(host.into(), agent.into());
                }
            }
            // A request starts: its own tile shows at once, before any tool call.
            "turn_state" => {
                let state = text(e, "state");
                let tx = text(e, "transaction_id");
                if !tx.is_empty() {
                    self.txs.insert(scope.clone(), tx.into());
                }
                if state == "working" {
                    let request = text(e, "request");
                    if !request.is_empty() {
                        self.requests.insert(scope.clone(), request.into());
                    }
                    if self.turns.get(&scope).is_none_or(|id| !self.works.get(id).is_some_and(|s| s.live)) {
                        self.ensure_turn(&mut out, &scope, at, true);
                    }
                }
            }
            // A step said in words ("Checking the change…"): the request's tile shows it.
            "progress" => {
                let step = text(e, "text");
                if let Some(id) = self.turns.get(&scope).cloned() {
                    self.step(&mut out, &id, step, at);
                }
                let tx = text(e, "transaction_id");
                if !tx.is_empty() {
                    self.txs.insert(scope, tx.into());
                }
            }
            "asset_progress" => {
                let call = text(e, "call");
                let image = text(e, "image");
                if call.is_empty() || image.is_empty() {
                    return out;
                }
                let tx = text(e, "transaction_id");
                if !tx.is_empty() {
                    self.txs.insert(scope.clone(), tx.into());
                }
                let tool = tool_id(text(e, "tool"), text(e, "app"));
                let id = self.frame_tile(&mut out, &scope, call, &tool, text(e, "source"), at);
                let step = text(e, "step").to_owned();
                self.step(&mut out, &id, &step, at);
                let slot = self.works.get_mut(&id).expect("started");
                slot.framed = true;
                // Newest wins: an unsent frame is simply replaced.
                slot.pending = Some(Pending { image: PathBuf::from(image), step, at });
            }
            "trail" => self.trail(&mut out, &scope, e, at),
            "preview" | "file_preview" => {
                let tx = text(e, "transaction_id");
                if !tx.is_empty() {
                    self.txs.insert(scope, tx.into());
                }
            }
            // Joinery's to-do: its steps, and how far each is.
            "todo" => {
                let key = chat.clone();
                let state = text(e, "state");
                if matches!(state, "dropped" | "cancelled") {
                    if self.plans.remove(&key).is_some() {
                        out.push(json!({ "kind": "todos", "chat": { "id": key }, "items": [], "at": at }));
                    }
                    return out;
                }
                let strings = |k: &str| -> Option<Vec<String>> {
                    e.get(k).and_then(Value::as_array).map(|a| a.iter().map(|v| v.as_str().unwrap_or_default().to_owned()).collect())
                };
                let plan = self.plans.entry(key.clone()).or_default();
                if let Some(steps) = strings("steps") {
                    plan.steps = steps;
                }
                if let Some(states) = strings("step_states") {
                    plan.states = states;
                }
                if state == "checked" || state == "done" {
                    plan.states = plan.steps.iter().enumerate().map(|(i, _)| if plan.states.get(i).is_some_and(|s| s == "skipped") { "skipped".into() } else { "done".into() }).collect();
                }
                if !plan.steps.is_empty() {
                    out.push(self.todos(&key, at));
                }
            }
            // The request ended: its work lands, waiting for review when it made a change.
            // A lane's own `done` only ends its calls: its task's state says how it landed.
            "done" => {
                if !task.is_empty() {
                    self.end_calls(&mut out, at, |s| s.host == host && s.task == task && !s.turn);
                    return out;
                }
                let tx = self.txs.remove(&scope).unwrap_or_default();
                let ok = e.get("ok").and_then(Value::as_bool).unwrap_or(true);
                self.turns.remove(&scope);
                self.requests.remove(&scope);
                self.finish(&mut out, at, &tx, ok, |s| s.host == host && s.chat == chat && s.task.is_empty());
            }
            // A lane or another chat's task: it shows while it works, and ends in review, done or failed.
            "task" => {
                let state = text(e, "state");
                let title = text(e, "title");
                if !title.is_empty() && !task.is_empty() {
                    self.titles.insert(task.clone(), title.into());
                }
                let tx = text(e, "transaction_id").to_owned();
                let ended = matches!(state, "in_review" | "done" | "accepted" | "discarded" | "failed" | "stopped" | "cancelled");
                if task.is_empty() {
                    return out;
                }
                if ended {
                    let ok = !matches!(state, "failed" | "stopped" | "cancelled");
                    self.finish(&mut out, at, &tx, ok, |s| s.host == host && s.task == task);
                    self.turns.remove(&scope);
                } else if state == "working" {
                    let id = self.ensure_turn(&mut out, &scope, at, true);
                    self.step(&mut out, &id, text(e, "step"), at);
                }
            }
            _ => {}
        }
        out
    }

    /// The chat a scope's work shows under: its own, else the chat its host runs.
    fn shown_chat(&self, host: &str, chat: &str) -> String {
        if chat.is_empty() { self.chats.get(host).cloned().unwrap_or_default() } else { chat.to_owned() }
    }

    /// A task's tiles are its parent chat's helpers, unless the task is a chat of its own.
    fn helper_title(&self, scope: &Scope) -> String {
        let (host, chat, task) = scope;
        if task.is_empty() || (!chat.is_empty() && self.chats.get(host).is_some_and(|c| c != chat)) {
            return String::new();
        }
        self.titles.get(task).cloned().unwrap_or_else(|| "Task".into())
    }

    /// The request's own tile in `scope`, started now if it has none live.
    fn ensure_turn(&mut self, out: &mut Vec<Value>, scope: &Scope, at: u64, fresh: bool) -> String {
        if let Some(id) = self.turns.get(scope) {
            if self.works.get(id).is_some_and(|s| s.live) || !fresh {
                return id.clone();
            }
        }
        self.seq += 1;
        let (host, chat, _) = scope;
        let id = format!("{host}/{chat}/turn-{}", self.seq);
        let sub = self.helper_title(scope);
        let request = self.requests.get(scope).cloned().unwrap_or_default();
        let target = if sub.is_empty() { request } else { sub.clone() };
        let tool = self.agents.get(host).cloned().unwrap_or_else(|| "joinery".into());
        self.start(out, &id, scope, at, Start { tool, target: &target, mode: "steps", turn: true, sub });
        self.turns.insert(scope.clone(), id.clone());
        id
    }

    /// One trail line: a step of the request, and a tile of its own for a call that makes something.
    fn trail(&mut self, out: &mut Vec<Value>, scope: &Scope, e: &Value, at: u64) {
        let (host, chat, _) = scope;
        let call = text(e, "id");
        let line = text(e, "text");
        let state = text(e, "state");
        let id = format!("{host}/{chat}/{call}");
        let turn = self.ensure_turn(out, scope, at, false);
        if state == "running" {
            self.step(out, &turn, line, at);
        }
        // Every trail line carries `todos`; only a plan call's has items.
        if let Some(items) = e.get("todos").and_then(Value::as_array).filter(|a| !a.is_empty()) {
            let key = chat.clone();
            let plan = self.plans.entry(key.clone()).or_default();
            plan.steps = items.iter().map(|t| text(t, "text").to_owned()).collect();
            plan.states = items.iter().map(|t| plan_state(text(t, "state")).to_owned()).collect();
            out.push(self.todos(&key, at));
        }
        let diff = text(e, "diff");
        let work = text(e, "work");
        if state == "running" && !call.is_empty() && (!diff.is_empty() || !work.is_empty()) && !self.works.contains_key(&id) {
            let path = if text(e, "path").is_empty() { text(e, "file") } else { text(e, "path") };
            let helper = work == "helper";
            let what = if helper {
                let sub = line.strip_prefix("Asking a helper: ").unwrap_or(line).to_owned();
                let tool = self.agents.get(host).cloned().unwrap_or_else(|| "joinery".into());
                Start { tool, target: "", mode: "steps", turn: false, sub }
            } else if !diff.is_empty() || work == "code" {
                Start { tool: "code".into(), target: path, mode: "diff", turn: false, sub: self.helper_title(scope) }
            } else {
                Start { tool: work.to_owned(), target: path, mode: "steps", turn: false, sub: self.helper_title(scope) }
            };
            self.start(out, &id, scope, at, what);
            self.step(out, &id, line, at);
            if !diff.is_empty() {
                out.push(json!({ "kind": "diff", "work": id, "lines": added_lines(diff), "at": at }));
            }
            return;
        }
        let Some(slot) = self.works.get_mut(&id) else { return };
        if !slot.live {
            return;
        }
        match state {
            "failed" => {
                slot.live = false;
                // Why it failed, when the call said; else the step it was on.
                let why = text(e, "error");
                let message = if why.is_empty() { line } else { why };
                out.push(json!({ "kind": "failed", "work": id, "message": message, "at": at }));
            }
            "done" | "skipped" => {
                // Its own part is done: no spinner, no progress bar; it lands with the request.
                let word = if slot.tool == "code" { "Written" } else { "Done" };
                slot.live = false;
                slot.ended = true;
                out.push(json!({ "kind": "step", "work": id, "step": word, "progress": 1.0, "at": at }));
                out.push(json!({ "kind": "ended", "work": id, "at": at }));
            }
            _ => {}
        }
    }

    /// The tile a tool's frame goes to: the call's own (by its frames' id), the live
    /// call to that tool in the scope that has none yet, or a new one.
    fn frame_tile(&mut self, out: &mut Vec<Value>, scope: &Scope, call: &str, tool: &str, source: &str, at: u64) -> String {
        let (host, chat, task) = scope;
        let alias = format!("{host}\n{chat}\n{task}\n{call}");
        if let Some(id) = self.aliases.get(&alias) {
            if self.works.contains_key(id) {
                return id.clone();
            }
        }
        let found = self.order.iter().rev().find(|id| {
            self.works.get(*id).is_some_and(|s| s.live && !s.turn && !s.framed && s.tool == tool && &s.host == host && &s.chat == chat && &s.task == task)
        });
        let id = match found {
            Some(id) => id.clone(),
            None => {
                let id = format!("{host}/{chat}/{call}");
                ensure_started(self, out, &id, scope, at, tool, source);
                id
            }
        };
        self.aliases.insert(alias, id.clone());
        id
    }

    fn step(&mut self, out: &mut Vec<Value>, id: &str, step: &str, at: u64) {
        let Some(slot) = self.works.get_mut(id) else { return };
        if step.is_empty() || step == slot.step {
            return;
        }
        slot.step = step.to_owned();
        out.push(json!({ "kind": "step", "work": id, "step": step, "at": at }));
    }

    fn todos(&self, key: &str, at: u64) -> Value {
        let plan = self.plans.get(key);
        let items: Vec<Value> = plan
            .map(|p| p.steps.iter().enumerate().map(|(i, s)| json!({ "text": s, "state": plan_state(p.states.get(i).map(String::as_str).unwrap_or_default()) })).collect())
            .unwrap_or_default();
        json!({ "kind": "todos", "chat": { "id": key }, "items": items, "at": at })
    }

    fn start(&mut self, out: &mut Vec<Value>, id: &str, scope: &Scope, at: u64, what: Start<'_>) {
        if self.works.contains_key(id) {
            return;
        }
        let (host, chat, task) = scope;
        let mut start = json!({ "kind": "start", "work": id, "tool": what.tool, "target": what.target, "mode": what.mode, "chat": { "id": chat }, "at": at });
        if what.turn {
            start["turn"] = json!(true);
        }
        if !what.sub.is_empty() {
            start["sub"] = json!(what.sub);
        }
        out.push(start);
        self.works.insert(
            id.to_owned(),
            Slot { host: host.clone(), chat: chat.clone(), task: task.clone(), live: true, ended: false, turn: what.turn, tool: what.tool, framed: false, last_sent: None, pending: None, rev: 0, step: String::new() },
        );
        self.order.push_back(id.to_owned());
        // Bounded: finished work leaves first, then the oldest.
        while self.order.len() > MAX_WORKS {
            let i = self.order.iter().position(|w| self.works.get(w).is_some_and(|s| !s.live && !s.ended)).unwrap_or(0);
            if let Some(gone) = self.order.remove(i) {
                self.works.remove(&gone);
                self.aliases.retain(|_, w| *w != gone);
            }
        }
    }

    /// Calls still live in a lane whose own turn ended: done, landing with the task.
    fn end_calls(&mut self, out: &mut Vec<Value>, at: u64, which: impl Fn(&Slot) -> bool) {
        for id in &self.order {
            let Some(slot) = self.works.get_mut(id) else { continue };
            if !slot.live || !which(slot) {
                continue;
            }
            slot.live = false;
            slot.ended = true;
            out.push(json!({ "kind": "ended", "work": id, "at": at }));
        }
    }

    fn finish(&mut self, out: &mut Vec<Value>, at: u64, tx: &str, ok: bool, which: impl Fn(&Slot) -> bool) {
        for id in &self.order {
            let Some(slot) = self.works.get_mut(id) else { continue };
            if !(slot.live || slot.ended) || !which(slot) {
                continue;
            }
            let was_live = slot.live;
            slot.live = false;
            slot.ended = false;
            out.push(if ok || !was_live {
                json!({ "kind": "done", "work": id, "transaction_id": if ok { tx } else { "" }, "at": at })
            } else {
                json!({ "kind": "failed", "work": id, "message": "Stopped before it finished", "at": at })
            });
        }
    }

    fn next_frame(&mut self, now: Instant) -> Option<(String, Pending, u64)> {
        let n = self.order.len();
        for k in 0..n {
            let i = (self.cursor + k) % n;
            let id = &self.order[i];
            if !self.visible.contains(id) {
                continue;
            }
            let Some(slot) = self.works.get_mut(id) else { continue };
            if slot.pending.is_none() || slot.last_sent.is_some_and(|t| now.duration_since(t) < PER_TILE) {
                continue;
            }
            let pending = slot.pending.take().expect("checked");
            slot.last_sent = Some(now);
            slot.rev += 1;
            self.cursor = (i + 1) % n;
            return Some((id.clone(), pending, slot.rev));
        }
        None
    }
}

/// A tool's frames with no call on the trail to show them (a lane, a scripted tool): a tile of their own.
fn ensure_started(hub: &mut Hub, out: &mut Vec<Value>, id: &str, scope: &Scope, at: u64, tool: &str, source: &str) {
    let sub = hub.helper_title(scope);
    hub.start(out, id, scope, at, Start { tool: tool.to_owned(), target: source, mode: "frame", turn: false, sub });
}

/// A file name for a work id (it holds slashes and whatever the host chose).
fn safe(work: &str) -> String {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in work.bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    format!("{h:016x}")
}

/// Write `source` at most `MAX_EDGE` px on its long edge into `dir` as
/// `<work>-<rev>.webp` (written whole, then renamed), and remove the one two
/// revisions back, which the board no longer shows. None when it can't be read.
pub fn downscale(source: &Path, dir: &Path, work: &str, rev: u64) -> Option<PathBuf> {
    let img = image::open(source).ok()?;
    let small = if img.width().max(img.height()) > MAX_EDGE { img.thumbnail(MAX_EDGE, MAX_EDGE) } else { img };
    std::fs::create_dir_all(dir).ok()?;
    let name = safe(work);
    let out = dir.join(format!("{name}-{rev}.webp"));
    let tmp = dir.join(format!("{name}-{rev}.tmp"));
    small.to_rgba8().save_with_format(&tmp, image::ImageFormat::WebP).ok()?;
    std::fs::rename(&tmp, &out).ok()?;
    if rev > 2 {
        let _ = std::fs::remove_file(dir.join(format!("{name}-{}.webp", rev - 2)));
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Recorder(Mutex<Vec<Value>>);
    impl LiveOut for Recorder {
        fn send(&self, events: Vec<Value>) {
            self.0.lock().unwrap().extend(events);
        }
    }

    fn hub(dir: Option<PathBuf>) -> (Arc<Recorder>, LiveHub) {
        let rec = Arc::new(Recorder::default());
        (rec.clone(), LiveHub::new(rec, dir))
    }
    fn frame(call: &str, image: &str, step: &str) -> Value {
        json!({"kind": "asset_progress", "call": call, "tool": "joinery-blender", "app": "blender", "step": step, "index": 0, "image": image, "source": "res://art/props/mug.glb", "transaction_id": "tx1"})
    }
    fn kinds(rec: &Recorder) -> Vec<String> {
        rec.0.lock().unwrap().iter().map(|e| e["kind"].as_str().unwrap().to_owned()).collect()
    }

    #[test]
    fn a_frame_starts_work_and_the_newest_one_wins() {
        let (rec, hub) = hub(None);
        hub.ingest("h", &frame("c1", "/f/1.png", "Bevel"));
        hub.ingest("h", &frame("c1", "/f/2.png", "Bevel"));
        hub.ingest("h", &frame("c1", "/f/3.png", "Subdivide"));
        assert_eq!(kinds(&rec), ["start", "step", "step"]);
        let start = rec.0.lock().unwrap()[0].clone();
        assert_eq!(start["work"], "h//c1");
        assert_eq!(start["tool"], "blender");
        assert_eq!(start["mode"], "frame");
        assert_eq!(start["target"], "res://art/props/mug.glb");
        hub.set_visible(vec!["h//c1".into()]);
        let (work, pending, rev) = hub.next_frame(Instant::now()).unwrap();
        assert_eq!((work.as_str(), rev), ("h//c1", 1));
        // Only the newest frame was kept: no queue.
        assert_eq!(pending.image, PathBuf::from("/f/3.png"));
        assert!(hub.next_frame(Instant::now()).is_none());
    }

    #[test]
    fn hidden_tiles_get_no_frames_but_keep_their_newest() {
        let (_rec, hub) = hub(None);
        hub.ingest("h", &frame("c1", "/f/1.png", "a"));
        assert!(hub.next_frame(Instant::now()).is_none(), "nothing is in sight yet");
        hub.ingest("h", &frame("c1", "/f/2.png", "a"));
        hub.set_visible(vec!["h//c1".into()]);
        assert_eq!(hub.next_frame(Instant::now()).unwrap().1.image, PathBuf::from("/f/2.png"));
        hub.set_visible(vec![]);
        hub.ingest("h", &frame("c1", "/f/3.png", "a"));
        assert!(hub.next_frame(Instant::now() + PER_TILE * 2).is_none());
    }

    #[test]
    fn two_frames_a_second_per_tile_and_round_robin_between_tiles() {
        let (_rec, hub) = hub(None);
        let t0 = Instant::now();
        for c in ["a", "b", "c"] {
            hub.ingest("h", &frame(c, "/f/x.png", "s"));
        }
        hub.set_visible(vec!["h//a".into(), "h//b".into(), "h//c".into()]);
        let order: Vec<String> = (0..3).map(|_| hub.next_frame(t0).unwrap().0).collect();
        assert_eq!(order, ["h//a", "h//b", "h//c"]);
        hub.ingest("h", &frame("a", "/f/y.png", "s"));
        assert!(hub.next_frame(t0 + Duration::from_millis(200)).is_none(), "a waits out its half second");
        assert_eq!(hub.next_frame(t0 + PER_TILE).unwrap().0, "h//a");
    }

    #[test]
    fn the_pacer_never_sends_more_than_twelve_frames_a_second() {
        let (_rec, hub) = hub(None);
        let ids: Vec<String> = (0..30).map(|i| format!("c{i}")).collect();
        for id in &ids {
            hub.ingest("h", &frame(id, "/f/x.png", "s"));
        }
        hub.set_visible(ids.iter().map(|c| format!("h//{c}")).collect());
        // One frame per tick: a second of ticks is twelve frames.
        let t0 = Instant::now();
        let sent = (0..12).filter(|k| hub.next_frame(t0 + TICK * *k).is_some()).count();
        assert_eq!(sent, 12);
        assert!(TICK * 12 <= Duration::from_secs(1));
    }

    #[test]
    fn work_from_several_hosts_and_chats_is_kept_apart() {
        let (rec, hub) = hub(None);
        hub.ingest("one", &frame("c1", "/f/1.png", "s"));
        hub.ingest("two", &frame("c1", "/f/1.png", "s"));
        let mut lane = frame("c1", "/f/1.png", "s");
        lane["chat_id"] = json!("chat-b");
        lane["task_id"] = json!("t1");
        hub.ingest("one", &lane);
        let works: Vec<String> = rec.0.lock().unwrap().iter().filter(|e| e["kind"] == "start").map(|e| e["work"].as_str().unwrap().to_owned()).collect();
        assert_eq!(works, ["one//c1", "two//c1", "one/chat-b/c1"]);
        // The lane's task lands for review; the main turn's work stays live.
        hub.ingest("one", &json!({"kind": "task", "task_id": "t1", "state": "in_review", "transaction_id": "tx9"}));
        let done = rec.0.lock().unwrap().iter().filter(|e| e["kind"] == "done").cloned().collect::<Vec<_>>();
        assert_eq!(done.len(), 1);
        assert_eq!(done[0]["work"], "one/chat-b/c1");
        assert_eq!(done[0]["transaction_id"], "tx9");
        // The main turn ends: its work is done with the change it named.
        hub.ingest("one", &json!({"kind": "done", "ok": true}));
        let done = rec.0.lock().unwrap().iter().filter(|e| e["kind"] == "done").cloned().collect::<Vec<_>>();
        assert_eq!(done.len(), 2);
        assert_eq!(done[1]["work"], "one//c1");
        assert_eq!(done[1]["transaction_id"], "tx1");
    }

    fn of_kind(rec: &Recorder, kind: &str) -> Vec<Value> {
        rec.0.lock().unwrap().iter().filter(|e| e["kind"] == kind).cloned().collect()
    }
    fn for_work(rec: &Recorder, work: &str) -> Vec<String> {
        rec.0.lock().unwrap().iter().filter(|e| e["work"] == work).map(|e| e["kind"].as_str().unwrap().to_owned()).collect()
    }

    #[test]
    fn an_edit_with_a_diff_becomes_a_code_tile() {
        let (rec, hub) = hub(None);
        let diff = "--- a/game/player.gd\n+++ b/game/player.gd\n@@ -1,2 +1,3 @@\n extends Node\n-var speed = 1\n+var speed = 2\n+var jump = 4\n";
        hub.ingest("h", &json!({"kind": "trail", "id": "t1", "text": "Edit player.gd", "state": "running", "file": "player.gd", "path": "res://game/player.gd", "added": 2, "removed": 1, "diff": diff}));
        let starts = of_kind(&rec, "start");
        // The request's own tile first (a host without turn_state still gets one), then the code tile.
        assert_eq!(starts.len(), 2);
        assert_eq!(starts[0]["turn"], true);
        assert_eq!(starts[0]["mode"], "steps");
        let code = &starts[1];
        assert_eq!(code["work"], "h//t1");
        assert_eq!(code["tool"], "code");
        assert_eq!(code["mode"], "diff");
        assert_eq!(code["target"], "res://game/player.gd");
        assert_eq!(of_kind(&rec, "diff")[0]["lines"], json!(["var speed = 2", "var jump = 4"]));
        // A trail line that only looks makes no tile of its own: it is a step of the request.
        hub.ingest("h", &json!({"kind": "trail", "id": "t2", "text": "Read a file", "state": "running"}));
        assert_eq!(of_kind(&rec, "start").len(), 2);
        assert_eq!(of_kind(&rec, "step").last().unwrap()["step"], "Read a file");
        // The edit is written: its tile stops being made at once (no spinner while the request goes on).
        hub.ingest("h", &json!({"kind": "trail", "id": "t1", "text": "Edit player.gd", "state": "done"}));
        assert_eq!(for_work(&rec, "h//t1"), ["start", "step", "diff", "step", "ended"]);
        assert_eq!(of_kind(&rec, "step").last().unwrap()["step"], "Written");
    }

    /// The events a real chat sent (Claude Code writing game/hello.gd in a new project,
    /// recorded from `joinery chat`), trimmed to what the hub reads.
    #[test]
    fn a_real_chat_makes_tiles_and_they_land_for_review() {
        let (rec, hub) = hub(None);
        let tx = "464b2e3bc28b4c5ca733875d5d524404";
        let diff = "--- a/res://game/hello.gd\n+++ b/res://game/hello.gd\n@@ -0,0 +1,4 @@\n+extends Node\n+\n+func _ready() -> void:\n+\tprint(\"hello\")";
        let stream = [
            json!({"kind": "connection", "state": "connected", "agent": "claude", "name": "Claude Code"}),
            json!({"kind": "chat", "chat_id": "20261130-205634-cb2b39", "mode": "new"}),
            json!({"kind": "turn_state", "turn_id": "f3", "state": "working", "request": "Create game/hello.gd"}),
            json!({"kind": "progress", "text": "Thinking through your request…"}),
            json!({"kind": "trail", "id": "toolu_1", "text": "Looking up tools", "state": "running", "work": ""}),
            json!({"kind": "trail", "id": "toolu_1", "text": "Looking up tools", "state": "done"}),
            json!({"kind": "trail", "id": "toolu_2", "text": "Editing hello.gd", "state": "running", "file": "hello.gd", "path": "res://game/hello.gd", "diff": diff, "work": "code"}),
            json!({"kind": "progress", "text": "Checking game/hello.gd in Godot…"}),
            json!({"kind": "trail", "id": "toolu_2", "text": "Editing hello.gd", "state": "done", "file": "hello.gd", "path": "res://game/hello.gd"}),
            json!({"kind": "trail", "id": "toolu_3", "text": "Handing the change over", "state": "running"}),
            json!({"kind": "file_preview", "transaction_id": tx, "summary": "Added game/hello.gd"}),
            json!({"kind": "turn_state", "turn_id": "f3", "state": "in_review", "transaction_id": tx}),
            json!({"kind": "trail", "id": "toolu_3", "text": "Handing the change over", "state": "done"}),
            json!({"kind": "done", "ok": true}),
        ];
        let mut tiles_before_first_call = 0;
        for (i, e) in stream.iter().enumerate() {
            hub.ingest("h", e);
            if i == 3 {
                tiles_before_first_call = of_kind(&rec, "start").len();
            }
        }
        // Prompting shows a tile at once: the request's, before any tool call.
        assert_eq!(tiles_before_first_call, 1);
        let starts = of_kind(&rec, "start");
        assert_eq!(starts.len(), 2);
        let turn = &starts[0];
        assert_eq!((turn["tool"].as_str(), turn["mode"].as_str(), turn["target"].as_str()), (Some("claude"), Some("steps"), Some("Create game/hello.gd")));
        // Work whose events name no chat goes under the chat its host runs.
        assert!(starts.iter().all(|s| s["chat"]["id"] == "20261130-205634-cb2b39"));
        let turn_id = turn["work"].as_str().unwrap();
        let steps: Vec<String> = rec.0.lock().unwrap().iter().filter(|e| e["work"] == turn_id && e["kind"] == "step").map(|e| e["step"].as_str().unwrap().to_owned()).collect();
        assert_eq!(steps, ["Thinking through your request…", "Looking up tools", "Editing hello.gd", "Checking game/hello.gd in Godot…", "Handing the change over"]);
        assert_eq!(starts[1]["tool"], "code");
        // Both land waiting for review, on the change the turn named.
        let done = of_kind(&rec, "done");
        assert_eq!(done.len(), 2);
        assert!(done.iter().all(|d| d["transaction_id"] == tx));
        assert_eq!(for_work(&rec, "h/20261130-205634-cb2b39/toolu_2"), ["start", "step", "diff", "step", "ended", "done"]);
    }

    #[test]
    fn a_call_in_a_tool_is_a_tile_and_its_frames_go_to_it() {
        let (rec, hub) = hub(None);
        hub.ingest("h", &json!({"kind": "trail", "id": "call-9", "text": "Modelling the mug in Blender: bevel", "state": "running", "work": "blender", "path": "res://art/props/mug.blend"}));
        let start = of_kind(&rec, "start")[1].clone();
        assert_eq!((start["tool"].as_str(), start["mode"].as_str()), (Some("blender"), Some("steps")));
        // The tool's frames come under the gateway's own call id: they go to that tile.
        hub.ingest("h", &frame("g1", "/f/1.png", "Bevel"));
        hub.ingest("h", &frame("g1", "/f/2.png", "Bevel"));
        assert_eq!(of_kind(&rec, "start").len(), 2);
        hub.set_visible(vec!["h//call-9".into()]);
        assert_eq!(hub.next_frame(Instant::now()).unwrap().0, "h//call-9");
        // A second call to Blender, then its frames: a tile each.
        hub.ingest("h", &json!({"kind": "trail", "id": "call-10", "text": "Modelling the cup in Blender", "state": "running", "work": "blender"}));
        hub.ingest("h", &frame("g2", "/f/3.png", "Cup"));
        hub.set_visible(vec!["h//call-10".into()]);
        assert_eq!(hub.next_frame(Instant::now()).unwrap().0, "h//call-10");
    }

    #[test]
    fn helpers_and_plans() {
        let (rec, hub) = hub(None);
        hub.ingest("h", &json!({"kind": "connection", "state": "connected", "agent": "claude"}));
        hub.ingest("h", &json!({"kind": "chat", "chat_id": "c1"}));
        hub.ingest("h", &json!({"kind": "turn_state", "state": "working", "request": "Tidy the yard"}));
        hub.ingest("h", &json!({"kind": "trail", "id": "p1", "text": "Updating the plan", "state": "running", "todos": [{"text": "Find the rakes", "state": "done"}, {"text": "Rake", "state": "started"}]}));
        let todos = of_kind(&rec, "todos");
        assert_eq!(todos[0]["chat"]["id"], "c1");
        assert_eq!(todos[0]["items"], json!([{"text": "Find the rakes", "state": "done"}, {"text": "Rake", "state": "started"}]));
        // A subagent: a helper's tile under the chat, titled by what it was asked.
        hub.ingest("h", &json!({"kind": "trail", "id": "s1", "text": "Asking a helper: Find spawn code", "state": "running", "work": "helper"}));
        let helper = of_kind(&rec, "start").last().unwrap().clone();
        assert_eq!((helper["sub"].as_str(), helper["tool"].as_str()), (Some("Find spawn code"), Some("claude")));
        // A lane of this request (a to-do step run as a task): a helper too, and its `done` ends only its own work.
        hub.ingest("h", &json!({"kind": "task", "task_id": "t1", "title": "Step 2: Rake", "state": "working", "step": "Starting Claude Code…", "chat_id": "c1"}));
        let lane = of_kind(&rec, "start").last().unwrap().clone();
        assert_eq!(lane["sub"], "Step 2: Rake");
        hub.ingest("h", &json!({"kind": "trail", "id": "l1", "text": "Editing rake.gd", "state": "running", "diff": "+x", "work": "code", "task_id": "t1", "chat_id": "c1"}));
        hub.ingest("h", &json!({"kind": "done", "ok": true, "task_id": "t1", "chat_id": "c1"}));
        assert!(of_kind(&rec, "done").is_empty(), "the lane's turn ending lands nothing yet");
        assert_eq!(of_kind(&rec, "ended").last().unwrap()["work"], "h/c1/l1");
        hub.ingest("h", &json!({"kind": "task", "task_id": "t1", "state": "in_review", "transaction_id": "txl", "chat_id": "c1"}));
        let done = of_kind(&rec, "done");
        assert_eq!(done.len(), 2, "the lane's tile and its edit");
        assert!(done.iter().all(|d| d["transaction_id"] == "txl"));
        // Joinery's to-do: its steps and their states.
        hub.ingest("h", &json!({"kind": "todo", "todo_id": "d1", "steps": ["Gate", "Path"], "step_states": ["done", ""], "state": "going"}));
        assert_eq!(of_kind(&rec, "todos").last().unwrap()["items"], json!([{"text": "Gate", "state": "done"}, {"text": "Path", "state": ""}]));
        hub.ingest("h", &json!({"kind": "todo", "todo_id": "d1", "step": 2, "step_states": ["done", "started"]}));
        assert_eq!(of_kind(&rec, "todos").last().unwrap()["items"][1]["state"], "started");
        // The main request ends: its own tiles land, the helper's included.
        hub.ingest("h", &json!({"kind": "done", "ok": true, "chat_id": "c1"}));
        assert_eq!(of_kind(&rec, "done").len(), 4);
    }

    #[test]
    fn a_stopped_request_fails_what_was_still_being_made() {
        let (rec, hub) = hub(None);
        hub.ingest("h", &json!({"kind": "trail", "id": "a", "text": "Writing a.gd", "state": "running", "diff": "+a", "work": "code"}));
        hub.ingest("h", &json!({"kind": "trail", "id": "a", "text": "Writing a.gd", "state": "done"}));
        hub.ingest("h", &json!({"kind": "trail", "id": "b", "text": "Writing b.gd", "state": "running", "diff": "+b", "work": "code"}));
        hub.ingest("h", &json!({"kind": "done", "ok": false}));
        assert_eq!(for_work(&rec, "h//a").last().unwrap(), "done");
        assert_eq!(for_work(&rec, "h//b").last().unwrap(), "failed");
    }

    #[test]
    fn a_failed_call_says_why_on_its_tile() {
        let (rec, hub) = hub(None);
        hub.ingest("h", &json!({"kind": "trail", "id": "m", "text": "Modelling the worker in Blender", "state": "running", "work": "blender"}));
        hub.ingest("h", &json!({"kind": "trail", "id": "m", "text": "Modelling the worker in Blender", "state": "failed", "error": "AttributeError: no fcurves"}));
        assert_eq!(of_kind(&rec, "failed").last().unwrap()["message"], "AttributeError: no fcurves");
        // No error said: the step it was on.
        hub.ingest("h", &json!({"kind": "trail", "id": "n", "text": "Painting in Krita", "state": "running", "work": "krita"}));
        hub.ingest("h", &json!({"kind": "trail", "id": "n", "text": "Painting in Krita", "state": "failed"}));
        assert_eq!(of_kind(&rec, "failed").last().unwrap()["message"], "Painting in Krita");
    }

    /// Replay a recorded real chat (`app/tests/fixtures/whiteboard-*.jsonl`, a `joinery
    /// chat` run's events trimmed to what the hub reads) through the hub, at the
    /// times they came. With JOINERY_WRITE_FIXTURES=1 it writes what the board got
    /// beside it (`*.live.json`), which the e2e suite replays (tests/e2e/whiteboard-live.spec.ts).
    fn replay(name: &str) -> Vec<Value> {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/fixtures");
        let text = std::fs::read_to_string(dir.join(format!("{name}.jsonl"))).unwrap();
        let rec = Arc::new(Recorder::default());
        let hub = LiveHub::new(rec.clone(), None);
        for line in text.lines().filter(|l| !l.trim().is_empty()) {
            let line: Value = serde_json::from_str(line).unwrap();
            let at = line["at"].as_u64().unwrap();
            let events = hub.hub.lock().unwrap().ingest("host", &line["event"], at);
            rec.send(events);
        }
        let out = rec.0.lock().unwrap().clone();
        if std::env::var_os("JOINERY_WRITE_FIXTURES").is_some() {
            std::fs::write(dir.join(format!("{name}.live.json")), serde_json::to_string_pretty(&out).unwrap() + "\n").unwrap();
        }
        out
    }

    #[test]
    fn a_recorded_real_chat_fills_the_board() {
        for name in ["whiteboard-real-chat", "whiteboard-real-todo"] {
            let out = replay(name);
            let starts: Vec<&Value> = out.iter().filter(|e| e["kind"] == "start").collect();
            assert!(starts.len() >= 2, "{name}: the request's tile and one per file written");
            assert_eq!(starts[0]["turn"], true, "{name}");
            assert!(starts.iter().any(|s| s["tool"] == "code" && s["mode"] == "diff"), "{name}");
            // A plan, once sent, is never wiped by the trail lines that follow it.
            let plans: Vec<&Value> = out.iter().filter(|e| e["kind"] == "todos").collect();
            assert!(plans.iter().skip_while(|p| p["items"].as_array().unwrap().is_empty()).all(|p| !p["items"].as_array().unwrap().is_empty()), "{name}");
            // Every tile lands: none is left being made once the chat is done.
            for s in &starts {
                let id = &s["work"];
                let last = out.iter().rfind(|e| &e["work"] == id && e["kind"] != "step").unwrap();
                assert!(last["kind"] == "done", "{name}: {id} ended with {last}");
            }
        }
    }

    #[test]
    fn a_new_file_written_whole_streams_every_line() {
        assert_eq!(added_lines("extends Node\nvar a = 1"), ["extends Node", "var a = 1"]);
        let long = (0..500).map(|i| format!("+{i}")).collect::<Vec<_>>().join("\n");
        assert_eq!(added_lines(&format!("@@ -0,0 +1,500 @@\n{long}")).len(), MAX_DIFF_LINES);
    }

    #[test]
    fn tools_are_named_as_the_board_names_them() {
        assert_eq!(tool_id("joinery-blender", ""), "blender");
        assert_eq!(tool_id("joinery-material-maker", "Material Maker"), "material-maker");
        assert_eq!(tool_id("joinery-krita", "krita"), "krita");
        assert_eq!(tool_id("surge_xt", ""), "surge-xt");
    }

    #[test]
    fn material_maker_exports_arrive_downscaled() {
        // Its frames are full-size texture exports (ADR 0096); the board gets 512 px.
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("albedo.png");
        image::RgbaImage::from_pixel(2048, 2048, image::Rgba([90, 140, 60, 255])).save(&src).unwrap();
        let (rec, hub) = hub(Some(tmp.path().join("live")));
        hub.ingest("h", &json!({"kind": "asset_progress", "call": "m1", "tool": "joinery-material-maker", "app": "Material Maker", "step": "Export albedo", "image": src.to_str().unwrap(), "source": "res://art/materials/lawn.ptex"}));
        assert_eq!(rec.0.lock().unwrap()[0]["tool"], "material-maker");
        hub.set_visible(vec!["h//m1".into()]);
        assert!(hub.pump(Instant::now()));
        let path = rec.0.lock().unwrap().last().unwrap()["path"].as_str().unwrap().to_owned();
        assert_eq!(image::image_dimensions(path).unwrap(), (512, 512));
    }

    #[test]
    fn the_hub_stays_bounded() {
        let (_rec, hub) = hub(None);
        for i in 0..(MAX_WORKS + 20) {
            hub.ingest("h", &frame(&format!("c{i}"), "/f/x.png", "s"));
        }
        assert_eq!(hub.hub.lock().unwrap().works.len(), MAX_WORKS);
    }

    #[test]
    fn frames_are_downscaled_to_512_and_old_files_removed() {
        let tmp = tempfile::tempdir().unwrap();
        let src = tmp.path().join("big.png");
        image::RgbaImage::from_pixel(1024, 600, image::Rgba([10, 20, 30, 255])).save(&src).unwrap();
        let dir = tmp.path().join("live");
        let (rec, hub) = hub(Some(dir.clone()));
        hub.ingest("h", &frame("c1", src.to_str().unwrap(), "s"));
        hub.set_visible(vec!["h//c1".into()]);
        let t0 = Instant::now();
        assert!(hub.pump(t0));
        let sent = rec.0.lock().unwrap().last().unwrap().clone();
        assert_eq!(sent["kind"], "frame");
        assert_eq!(sent["rev"], 1);
        let out = PathBuf::from(sent["path"].as_str().unwrap());
        assert!(out.starts_with(&dir));
        let (w, h) = image::image_dimensions(&out).unwrap();
        assert_eq!((w, h), (512, 300));
        for k in 1..4u32 {
            hub.ingest("h", &frame("c1", src.to_str().unwrap(), "s"));
            assert!(hub.pump(t0 + PER_TILE * k));
        }
        // Revisions 3 and 4 stay (the one shown and the one before); 1 and 2 are gone.
        let mut files: Vec<String> = std::fs::read_dir(&dir).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        files.sort();
        assert_eq!(files.len(), 2);
        assert!(files.iter().all(|f| f.ends_with("-3.webp") || f.ends_with("-4.webp")));
        // A frame that can't be read sends nothing.
        hub.ingest("h", &frame("c1", "/nowhere/missing.png", "s"));
        assert!(!hub.pump(t0 + PER_TILE * 9));
    }
}
