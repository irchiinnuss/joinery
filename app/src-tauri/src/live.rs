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
    live: bool,
    last_sent: Option<Instant>,
    pending: Option<Pending>,
    rev: u64,
    step: String,
}

#[derive(Default)]
struct Hub {
    works: HashMap<String, Slot>,
    /// Work ids, oldest first: the round robin's order, and what leaves first.
    order: VecDeque<String>,
    visible: HashSet<String>,
    /// Where the round robin starts next.
    cursor: usize,
    /// The newest change a host and chat has named, for work that ends with the turn.
    txs: HashMap<(String, String), String>,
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

impl Hub {
    fn ingest(&mut self, host: &str, e: &Value, at: u64) -> Vec<Value> {
        let kind = text(e, "kind");
        let chat = text(e, "chat_id").to_owned();
        let mut out = Vec::new();
        match kind {
            "asset_progress" => {
                let call = text(e, "call");
                let image = text(e, "image");
                if call.is_empty() || image.is_empty() {
                    return out;
                }
                let id = format!("{host}/{chat}/{call}");
                let tx = text(e, "transaction_id");
                if !tx.is_empty() {
                    self.txs.insert((host.into(), chat.clone()), tx.into());
                }
                self.start(&mut out, &id, host, &chat, e, at, || {
                    let tool = tool_id(text(e, "tool"), text(e, "app"));
                    let target = text(e, "source");
                    json!({ "tool": tool, "target": target, "mode": "frame" })
                });
                let step = text(e, "step").to_owned();
                let slot = self.works.get_mut(&id).expect("started");
                if !step.is_empty() && step != slot.step {
                    slot.step = step.clone();
                    out.push(json!({ "kind": "step", "work": id, "step": step, "at": at }));
                }
                // Newest wins: an unsent frame is simply replaced.
                slot.pending = Some(Pending { image: PathBuf::from(image), step, at });
            }
            "trail" => {
                let call = text(e, "id");
                let diff = text(e, "diff");
                let id = format!("{host}/{chat}/{call}");
                let state = text(e, "state");
                if state == "running" && !diff.is_empty() && !call.is_empty() {
                    let file = if text(e, "path").is_empty() { text(e, "file") } else { text(e, "path") };
                    self.start(&mut out, &id, host, &chat, e, at, || json!({ "tool": "code", "target": file, "mode": "diff" }));
                    let step = text(e, "text");
                    out.push(json!({ "kind": "step", "work": id, "step": step, "at": at }));
                    out.push(json!({ "kind": "diff", "work": id, "lines": added_lines(diff), "at": at }));
                } else if let Some(slot) = self.works.get_mut(&id) {
                    if state == "failed" {
                        slot.live = false;
                        out.push(json!({ "kind": "failed", "work": id, "message": text(e, "text"), "at": at }));
                    } else if state == "done" || state == "skipped" {
                        out.push(json!({ "kind": "step", "work": id, "step": "Written", "progress": 1.0, "at": at }));
                    }
                }
            }
            "preview" => {
                let tx = text(e, "transaction_id");
                if !tx.is_empty() {
                    self.txs.insert((host.into(), chat), tx.into());
                }
            }
            // The main turn ended: its work lands, waiting for review when it made a change.
            "done" => {
                let tx = self.txs.remove(&(host.to_owned(), chat.clone())).unwrap_or_default();
                let ok = e.get("ok").and_then(Value::as_bool).unwrap_or(true);
                self.finish(&mut out, at, &tx, ok, |s| s.host == host && s.chat == chat && s.task.is_empty());
            }
            // A lane or another chat's task: it ends in review, accepted or failed.
            "task" => {
                let state = text(e, "state");
                let task = text(e, "task_id").to_owned();
                let tx = text(e, "transaction_id").to_owned();
                let ended = matches!(state, "in_review" | "accepted" | "discarded" | "failed" | "stopped" | "cancelled");
                if ended && !task.is_empty() {
                    let ok = !matches!(state, "failed" | "stopped" | "cancelled");
                    self.finish(&mut out, at, &tx, ok, |s| s.host == host && s.task == task);
                }
            }
            _ => {}
        }
        out
    }

    #[allow(clippy::too_many_arguments)]
    fn start(&mut self, out: &mut Vec<Value>, id: &str, host: &str, chat: &str, e: &Value, at: u64, what: impl FnOnce() -> Value) {
        if self.works.contains_key(id) {
            return;
        }
        let mut start = what();
        start["kind"] = json!("start");
        start["work"] = json!(id);
        start["chat"] = json!({ "id": chat });
        start["at"] = json!(at);
        out.push(start);
        self.works.insert(
            id.to_owned(),
            Slot { host: host.into(), chat: chat.into(), task: text(e, "task_id").into(), live: true, last_sent: None, pending: None, rev: 0, step: String::new() },
        );
        self.order.push_back(id.to_owned());
        // Bounded: finished work leaves first, then the oldest.
        while self.order.len() > MAX_WORKS {
            let i = self.order.iter().position(|w| self.works.get(w).is_some_and(|s| !s.live)).unwrap_or(0);
            if let Some(gone) = self.order.remove(i) {
                self.works.remove(&gone);
            }
        }
    }

    fn finish(&mut self, out: &mut Vec<Value>, at: u64, tx: &str, ok: bool, which: impl Fn(&Slot) -> bool) {
        for id in &self.order {
            let Some(slot) = self.works.get_mut(id) else { continue };
            if !slot.live || !which(slot) {
                continue;
            }
            slot.live = false;
            out.push(if ok {
                json!({ "kind": "done", "work": id, "transaction_id": tx, "at": at })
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

    #[test]
    fn an_edit_with_a_diff_becomes_a_code_tile() {
        let (rec, hub) = hub(None);
        let diff = "--- a/game/player.gd\n+++ b/game/player.gd\n@@ -1,2 +1,3 @@\n extends Node\n-var speed = 1\n+var speed = 2\n+var jump = 4\n";
        hub.ingest("h", &json!({"kind": "trail", "id": "t1", "text": "Edit player.gd", "state": "running", "file": "player.gd", "path": "res://game/player.gd", "added": 2, "removed": 1, "diff": diff}));
        let events = rec.0.lock().unwrap().clone();
        assert_eq!(events[0]["kind"], "start");
        assert_eq!(events[0]["tool"], "code");
        assert_eq!(events[0]["mode"], "diff");
        assert_eq!(events[0]["target"], "res://game/player.gd");
        assert_eq!(events[2]["lines"], json!(["var speed = 2", "var jump = 4"]));
        // A trail line without a diff (any other tool call) makes no tile.
        hub.ingest("h", &json!({"kind": "trail", "id": "t2", "text": "Read a file", "state": "running"}));
        assert_eq!(rec.0.lock().unwrap().len(), 3);
        hub.ingest("h", &json!({"kind": "trail", "id": "t1", "text": "Edit player.gd", "state": "done"}));
        assert_eq!(rec.0.lock().unwrap().last().unwrap()["step"], "Written");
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
