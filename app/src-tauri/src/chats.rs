//! Native reads of a project's chat records (`.joinery/chats/<id>.jsonl`),
//! matching `joinery chats list` and the entries of `joinery chats show`
//! (joinery/chats.py `listing`, `read`). Reading a few files takes
//! milliseconds; the CLI takes most of a second to start.

use std::path::Path;
use std::time::UNIX_EPOCH;

use serde_json::{json, Map, Value};

const CHAT_DIR: &str = ".joinery/chats";
/// joinery/chats.py ENTRY_TYPES.
const ENTRY_TYPES: [&str; 12] = [
    "user", "agent", "step", "notice", "change", "turn", "session", "summary", "task", "variants", "rewind", "refusal",
];

/// The records of one chat file: every line that is a JSON object.
fn lines(path: &Path) -> std::io::Result<Vec<Map<String, Value>>> {
    let bytes = std::fs::read(path)?;
    let text = String::from_utf8_lossy(&bytes);
    Ok(text
        .lines()
        .filter_map(|l| match serde_json::from_str::<Value>(l) {
            Ok(Value::Object(m)) => Some(m),
            _ => None,
        })
        .collect())
}

fn text(m: &Map<String, Value>, key: &str) -> String {
    match m.get(key) {
        None | Some(Value::Null) => String::new(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
    }
}

/// `joinery chats list`: every saved chat, most recent first.
pub fn listing(project: &Path) -> Vec<Value> {
    let Ok(dir) = std::fs::read_dir(project.join(CHAT_DIR)) else {
        return Vec::new();
    };
    let mut chats: Vec<Value> = Vec::new();
    for entry in dir.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
            continue;
        }
        let (Ok(records), Ok(meta)) = (lines(&path), entry.metadata()) else { continue };
        let Some(first) = records.first().filter(|r| r.get("type") == Some(&json!("chat"))) else { continue };
        let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let updated = match first.get("updated") {
            Some(v) if !v.is_null() && v != &json!("") && v != &json!(false) && v != &json!(0) => text(first, "updated"),
            _ => iso_seconds(meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_secs())),
        };
        chats.push(json!({
            "id": first.get("id").map(|_| text(first, "id")).unwrap_or(stem),
            "title": text(first, "title"),
            "created": text(first, "created"),
            "updated": updated,
            "provider": text(first, "provider"),
            "turns": records.iter().filter(|r| r.get("type") == Some(&json!("user"))).count(),
        }));
    }
    chats.sort_by(|a, b| b["updated"].as_str().cmp(&a["updated"].as_str()));
    chats
}

/// A chat's first line and entries (`joinery chats show` without its `changes`).
pub fn read(project: &Path, chat_id: &str) -> Result<Value, String> {
    // joinery/chats.py _ID: ^[0-9]{8}-[0-9]{6}-[0-9a-f]{6}$
    let parts: Vec<&str> = chat_id.split('-').collect();
    let valid = parts.len() == 3
        && parts[0].len() == 8 && parts[0].bytes().all(|b| b.is_ascii_digit())
        && parts[1].len() == 6 && parts[1].bytes().all(|b| b.is_ascii_digit())
        && parts[2].len() == 6 && parts[2].bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'));
    if !valid {
        return Err("Unknown chat.".into());
    }
    let path = project.join(CHAT_DIR).join(format!("{chat_id}.jsonl"));
    if !path.is_file() {
        return Err("That chat is no longer saved.".into());
    }
    let records = lines(&path).map_err(|e| e.to_string())?;
    let Some(first) = records.first().filter(|r| r.get("type") == Some(&json!("chat"))) else {
        return Err("That chat file is damaged.".into());
    };
    let entries: Vec<Value> = records[1..]
        .iter()
        .filter(|r| r.get("type").and_then(Value::as_str).is_some_and(|t| ENTRY_TYPES.contains(&t)))
        .map(|r| Value::Object(r.clone()))
        .collect();
    Ok(json!({"chat": Value::Object(first.clone()), "entries": entries}))
}

// ---------- chats another process writes ----------
//
// With Joinery Remote on (ADR 0093), a phone's request may run in a host this app
// didn't start: the always-on helper's, before this app's host has the project, or
// while it waits for the hand-over. That host writes the chat files; the app follows
// them here (a cheap look at the folder once a second while the window is visible)
// and tells the webview which chats changed, as `chats://changed`:
// `{project, chats: [{id, open}], removed: [id]}`. `open`: a request in that chat has
// no end yet, so somebody is working in it.

/// The Tauri event a change to the project's chat files is told with.
pub const CHANGED_EVENT: &str = "chats://changed";
const WATCH_EVERY: std::time::Duration = std::time::Duration::from_secs(1);

/// What a chat file looked like: its size and when it was written (nanoseconds).
pub type Prints = std::collections::BTreeMap<String, (u64, u128)>;

/// Every chat file of `project`, by chat id (the file's name).
pub fn prints(project: &Path) -> Prints {
    let mut out = Prints::new();
    let Ok(dir) = std::fs::read_dir(project.join(CHAT_DIR)) else { return out };
    for entry in dir.flatten() {
        let path = entry.path();
        if path.extension().and_then(|e| e.to_str()) != Some("jsonl") {
            continue;
        }
        let (Some(stem), Ok(meta)) = (path.file_stem().and_then(|s| s.to_str()), entry.metadata()) else { continue };
        let written = meta.modified().ok().and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_nanos());
        out.insert(stem.to_owned(), (meta.len(), written));
    }
    out
}

/// The chats that are new or were written since `before`, and the ones that are gone.
pub fn changed(before: &Prints, now: &Prints) -> (Vec<String>, Vec<String>) {
    let written = now.iter().filter(|(id, print)| before.get(*id) != Some(print)).map(|(id, _)| id.clone()).collect();
    let removed = before.keys().filter(|id| !now.contains_key(*id)).cloned().collect();
    (written, removed)
}

/// Whether a request in the chat has no end yet: a `user` entry after the last
/// `turn` entry (the recorder writes `turn` when a request ends, bridge/chat_record.py).
pub fn turn_open(project: &Path, chat_id: &str) -> bool {
    let Ok(records) = lines(&project.join(CHAT_DIR).join(format!("{chat_id}.jsonl"))) else { return false };
    for record in records.iter().rev() {
        match record.get("type").and_then(Value::as_str) {
            Some("turn") => return false,
            Some("user") => return true,
            _ => {}
        }
    }
    false
}

#[derive(Default)]
struct Watch {
    project: Option<std::path::PathBuf>,
    visible: bool,
    last: Prints,
    started: bool,
}

fn watch() -> &'static std::sync::Mutex<Watch> {
    static WATCH: std::sync::OnceLock<std::sync::Mutex<Watch>> = std::sync::OnceLock::new();
    WATCH.get_or_init(|| std::sync::Mutex::new(Watch::default()))
}

/// Follow `project`'s chat files (None: stop) while the window is `visible`.
#[tauri::command]
pub async fn chats_watch<R: tauri::Runtime>(app: tauri::AppHandle<R>, project: Option<String>, visible: bool) -> Result<(), crate::error::AppError> {
    let project = match project {
        Some(p) => Some(crate::commands::resolve_project(&p)?),
        None => None,
    };
    let start = {
        let mut w = watch().lock().unwrap_or_else(|e| e.into_inner());
        if w.project != project {
            // What is there now is known: only what changes from here on is told.
            w.last = project.as_deref().map(prints).unwrap_or_default();
        }
        w.project = project;
        w.visible = visible;
        let start = !w.started;
        w.started = true;
        start
    };
    if start {
        tauri::async_runtime::spawn(watch_loop(app));
    }
    Ok(())
}

async fn watch_loop<R: tauri::Runtime>(app: tauri::AppHandle<R>) {
    use tauri::Emitter;
    loop {
        tokio::time::sleep(WATCH_EVERY).await;
        let (project, written, removed) = {
            let mut w = watch().lock().unwrap_or_else(|e| e.into_inner());
            // Hidden, nothing is looked at; what changed meanwhile is told when it shows again.
            let (Some(project), true) = (w.project.clone(), w.visible) else { continue };
            let now = prints(&project);
            let (written, removed) = changed(&w.last, &now);
            w.last = now;
            (project, written, removed)
        };
        if written.is_empty() && removed.is_empty() {
            continue;
        }
        let chats: Vec<Value> = written.iter().map(|id| json!({"id": id, "open": turn_open(&project, id)})).collect();
        let _ = app.emit(CHANGED_EVENT, json!({"project": project.to_string_lossy(), "chats": chats, "removed": removed}));
    }
}

/// `datetime.fromtimestamp(stamp, UTC).isoformat(timespec="seconds")`.
fn iso_seconds(secs: u64) -> String {
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    // Civil from days (Howard Hinnant's algorithm).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = if m <= 2 { y + 1 } else { y };
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}+00:00", rem / 3600, rem % 3600 / 60, rem % 60)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn iso_matches_python() {
        assert_eq!(iso_seconds(0), "1970-01-01T00:00:00+00:00");
        assert_eq!(iso_seconds(1_795_963_599), "2026-11-29T14:46:39+00:00");
        assert_eq!(iso_seconds(951_782_400), "2000-02-29T00:00:00+00:00");
    }

    #[test]
    fn listing_and_read() {
        let base = tempfile::tempdir().unwrap();
        let dir = base.path().join(CHAT_DIR);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(
            dir.join("20261128-203642-3d006b.jsonl"),
            "{\"type\":\"chat\",\"id\":\"20261128-203642-3d006b\",\"title\":\"Bumpy lawn\",\"created\":\"2026-11-28T20:36:42+00:00\",\"updated\":\"2026-11-28T20:45:42+00:00\",\"provider\":\"opencode\"}\n\
             {\"type\":\"user\",\"text\":\"make it bumpy\"}\nnot json\n{\"type\":\"step\",\"text\":\"Thinking\"}\n{\"type\":\"weird\"}\n{\"type\":\"agent\",\"text\":\"Done\"}\n",
        )
        .unwrap();
        std::fs::write(dir.join("20261129-000000-aaaaaa.jsonl"), "{\"type\":\"chat\",\"id\":\"20261129-000000-aaaaaa\",\"title\":\"Newer\",\"updated\":\"2026-11-29T00:00:00+00:00\"}\n").unwrap();
        std::fs::write(dir.join("broken.jsonl"), "{\"type\":\"user\"}\n").unwrap();
        let list = listing(base.path());
        assert_eq!(list.len(), 2);
        assert_eq!(list[0]["title"], "Newer");
        assert_eq!(list[1]["turns"], 1);
        assert_eq!(list[1]["provider"], "opencode");
        let shown = read(base.path(), "20261128-203642-3d006b").unwrap();
        let types: Vec<&str> = shown["entries"].as_array().unwrap().iter().map(|e| e["type"].as_str().unwrap()).collect();
        assert_eq!(types, ["user", "step", "agent"]);
        assert!(read(base.path(), "../../etc").is_err());
        assert!(read(base.path(), "20261101-000000-abcdef").is_err());
    }

    #[test]
    fn chats_another_process_writes_are_noticed() {
        let base = tempfile::tempdir().unwrap();
        let dir = base.path().join(CHAT_DIR);
        assert!(prints(base.path()).is_empty());
        std::fs::create_dir_all(&dir).unwrap();
        let head = "{\"type\":\"chat\",\"id\":\"20261128-203642-3d006b\",\"title\":\"Bumpy lawn\"}\n";
        let file = dir.join("20261128-203642-3d006b.jsonl");
        std::fs::write(&file, format!("{head}{{\"type\":\"user\",\"text\":\"a\"}}\n{{\"type\":\"turn\",\"outcome\":\"done\"}}\n{{\"type\":\"change\"}}\n")).unwrap();
        std::fs::write(dir.join("notes.txt"), "x").unwrap();
        let before = prints(base.path());
        assert_eq!(before.keys().collect::<Vec<_>>(), ["20261128-203642-3d006b"]);
        // Nothing written: nothing told.
        assert_eq!(changed(&before, &prints(base.path())), (vec![], vec![]));
        // Its last request ended: nobody is working in it.
        assert!(!turn_open(base.path(), "20261128-203642-3d006b"));

        // A phone's request arrives in it, and a new chat beside it.
        std::fs::write(&file, format!("{head}{{\"type\":\"user\",\"text\":\"a\"}}\n{{\"type\":\"turn\",\"outcome\":\"done\"}}\n{{\"type\":\"user\",\"text\":\"b\"}}\n{{\"type\":\"step\",\"text\":\"Thinking\"}}\n")).unwrap();
        std::fs::write(dir.join("20261201-090000-abcdef.jsonl"), "{\"type\":\"chat\",\"id\":\"20261201-090000-abcdef\"}\n").unwrap();
        let now = prints(base.path());
        let (written, removed) = changed(&before, &now);
        assert_eq!(written, ["20261128-203642-3d006b", "20261201-090000-abcdef"]);
        assert!(removed.is_empty());
        assert!(turn_open(base.path(), "20261128-203642-3d006b"));
        assert!(!turn_open(base.path(), "20261201-090000-abcdef"));
        assert!(!turn_open(base.path(), "20261101-000000-abcdef"));

        std::fs::remove_file(&file).unwrap();
        assert_eq!(changed(&now, &prints(base.path())), (vec![], vec!["20261128-203642-3d006b".to_owned()]));
    }
}
