//! What `joinery transactions list|show|reject` print (`joinery/bootstrap.py`
//! `transactions` and `transaction_lines`, `joinery/cli.py`
//! `_transaction_decision`), with the small readers they use from `played`,
//! `metrics`, `team`, `art_approval` and `references`.

use crate::retention::journals;
use crate::transaction::{field, FileTransaction, NoBookkeeping, Result, TxError};
use joinery_protocol::fsio::{read_json, read_json_object};
use joinery_protocol::py::{str_of, truthy};
use serde_json::{json, Map, Value};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

/// Changed paths listed per transaction.
pub const LISTED_FILES: usize = 20;
pub const CHANGE_LINE: &str = "Not played since this change";
const AT_CREATION: &str = "user (at project creation)";
const SHARED_DOCUMENTS: [(&str, &str); 2] =
    [("art/bible.md", "look"), ("design/brief.md", "game brief")];
const BIBLE: &str = "art/bible.md";
pub const DISCARDED: &str = "only the discarded change would have added";

/// `played.summary(project)["ids"]`.
pub fn unplayed_ids(project: &Path) -> Vec<String> {
    let raw = read_json_object(&project.join(".joinery/played.json"));
    raw.get("unplayed")
        .filter(|v| truthy(v))
        .and_then(Value::as_array)
        .map(|stamps| {
            stamps
                .iter()
                .filter_map(|s| s.get("id").and_then(Value::as_str).map(str::to_string))
                .collect()
        })
        .unwrap_or_default()
}

/// Python's `str.splitlines()`.
fn splitlines(text: &str) -> Vec<&str> {
    let mut lines = Vec::new();
    let mut start = 0;
    let mut chars = text.char_indices().peekable();
    while let Some((i, c)) = chars.next() {
        let breaks = matches!(
            c,
            '\n' | '\r'
                | '\u{0b}'
                | '\u{0c}'
                | '\u{1c}'
                | '\u{1d}'
                | '\u{1e}'
                | '\u{85}'
                | '\u{2028}'
                | '\u{2029}'
        );
        if breaks {
            lines.push(&text[start..i]);
            let mut end = i + c.len_utf8();
            if c == '\r' {
                if let Some((j, '\n')) = chars.peek().copied() {
                    chars.next();
                    end = j + 1;
                }
            }
            start = end;
        }
    }
    if start < text.len() {
        lines.push(&text[start..]);
    }
    lines
}

/// Python `int(value)` for the values a span's numbers come as.
fn py_int(value: Option<&Value>) -> i64 {
    match value {
        Some(Value::Number(n)) => n
            .as_i64()
            .unwrap_or_else(|| n.as_f64().unwrap_or(0.0) as i64),
        Some(Value::Bool(b)) => i64::from(*b),
        Some(Value::String(s)) => s.trim().parse().unwrap_or(0),
        _ => 0,
    }
}

fn int_or_zero(value: Option<&Value>) -> i64 {
    match value {
        Some(v) if truthy(v) => py_int(Some(v)),
        _ => 0,
    }
}

fn is_int(value: Option<&Value>) -> bool {
    matches!(value, Some(Value::Number(n)) if n.is_i64() || n.is_u64())
        || matches!(value, Some(Value::Bool(_)))
}

/// `metrics.cost(project, id)`: one change's time and tokens, or null.
pub fn cost(project: &Path, id: &str) -> Value {
    let valid = (1..=64).contains(&id.len())
        && id
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '-');
    if !valid {
        return Value::Null;
    }
    let path = project.join(".joinery/metrics").join(format!("{id}.jsonl"));
    let link = std::fs::symlink_metadata(&path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false);
    if !path.is_file() || link {
        return Value::Null;
    }
    let bytes = std::fs::read(&path).unwrap_or_default();
    let text = String::from_utf8_lossy(&bytes);
    let spans: Vec<Map<String, Value>> = splitlines(&text)
        .into_iter()
        .filter_map(|line| serde_json::from_str::<Value>(line).ok())
        .filter_map(|v| v.as_object().cloned())
        .filter(|s| {
            s.get("attributes").is_some_and(Value::is_object)
                && is_int(s.get("start_time_unix_nano"))
                && is_int(s.get("end_time_unix_nano"))
        })
        .collect();
    let ms = |s: &Map<String, Value>| {
        (py_int(s.get("end_time_unix_nano")) - py_int(s.get("start_time_unix_nano"))) as f64 / 1e6
    };
    let attrs = |s: &Map<String, Value>| {
        s.get("attributes")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default()
    };
    let roots: Vec<&Map<String, Value>> = spans
        .iter()
        .filter(|s| attrs(s).get("joinery.span.kind") == Some(&json!("change")))
        .collect();
    if roots.is_empty() {
        return Value::Null;
    }
    let mut turns = 0;
    let mut reported = false;
    let (mut input, mut output) = (0i64, 0i64);
    for span in &spans {
        let a = attrs(span);
        let kind = match a.get("joinery.span.kind") {
            None => String::new(),
            some => str_of(some),
        };
        if kind == "agent_turn" {
            turns += 1;
            if a.get("joinery.usage.reported").is_some_and(truthy) {
                reported = true;
                input += int_or_zero(a.get("gen_ai.usage.input_tokens"));
                output += int_or_zero(a.get("gen_ai.usage.output_tokens"));
            }
        }
    }
    let total: f64 = roots.iter().map(|s| ms(s)).sum();
    json!({
        "total_ms": crate::round_half_even(total),
        "tokens": if reported { json!(input + output) } else { Value::Null },
        "rounds": turns,
    })
}

/// `team.pending_documents(project)`.
pub fn pending_documents(project: &Path) -> Vec<Value> {
    let data = read_json_object(&project.join(".joinery/team/documents.json"));
    let mut found = Vec::new();
    for (path, label) in SHARED_DOCUMENTS {
        if let Some(Value::Object(entry)) = data.get(path) {
            let mut item = Map::new();
            item.insert("path".into(), json!(path));
            item.insert("label".into(), json!(label));
            for (k, v) in entry {
                item.insert(k.clone(), v.clone());
            }
            found.push(Value::Object(item));
        }
    }
    found
}

fn owner(project: &Path) -> PathBuf {
    let parts: Vec<String> = project
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    let n = parts.len();
    if n >= 4
        && parts[n - 1] == "stage"
        && parts[n - 3] == "transactions"
        && parts[n - 4] == ".joinery"
    {
        return project
            .ancestors()
            .nth(4)
            .map(Path::to_path_buf)
            .unwrap_or_default();
    }
    project.to_path_buf()
}

fn bible_approved(project: &Path) -> Result<bool> {
    let record = owner(project).join(".joinery/art-approval.json");
    let Ok(text) = std::fs::read_to_string(&record) else {
        return Ok(false);
    };
    let Ok(data) = serde_json::from_str::<Value>(&text) else {
        return Ok(false);
    };
    let Some(data) = data.as_object() else {
        return Err(TxError(format!(
            "'{}' object has no attribute 'get'",
            type_name(&data)
        )));
    };
    let Ok(bible) = crate::fsutil::sha256(&project.join(BIBLE)) else {
        return Ok(false);
    };
    Ok(approved_hashes(data).contains(&bible))
}

/// `art_approval.approved_hashes`: the record's own hash and the versions of a
/// waiting change the user approved (`also`), when someone approved at all.
fn approved_hashes(data: &Map<String, Value>) -> Vec<String> {
    if !data.get("approved_by").is_some_and(truthy) {
        return Vec::new();
    }
    let mut found: Vec<String> = data
        .get("also")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|h| h.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    if let Some(own) = data.get("bible_sha256").and_then(Value::as_str) {
        found.push(own.to_string());
    }
    found.retain(|h| !h.is_empty());
    found
}

/// `art_approval.pending`: the newest change still staging or in review whose
/// stage carries a bible that differs from the file on disk and isn't approved.
fn pending_bible(project: &Path) -> Option<String> {
    let root = owner(project);
    let current = crate::fsutil::sha256(&root.join(BIBLE)).unwrap_or_default();
    let approved = match read_json(&root.join(".joinery/art-approval.json")) {
        Some(Value::Object(map)) => approved_hashes(&map),
        _ => Vec::new(),
    };
    let mut best: Option<(f64, String)> = None;
    let entries = std::fs::read_dir(root.join(".joinery/transactions")).ok()?;
    for entry in entries.flatten() {
        let dir = entry.path();
        let Ok(digest) = crate::fsutil::sha256(&dir.join("stage").join(BIBLE)) else {
            continue;
        };
        if digest == current || approved.contains(&digest) {
            continue;
        }
        let Some(Value::Object(journal)) = read_json(&dir.join("journal.json")) else {
            continue;
        };
        let state = journal.get("state").and_then(Value::as_str).unwrap_or("");
        if state != "staging" && state != "review" {
            continue;
        }
        let when = journal.get("created").and_then(Value::as_f64).unwrap_or(0.0);
        let id = entry.file_name().to_string_lossy().into_owned();
        if best.as_ref().is_none_or(|(w, _)| when > *w) {
            best = Some((when, id));
        }
    }
    best.map(|(_, id)| id)
}

fn type_name(value: &Value) -> &'static str {
    match value {
        Value::Null => "NoneType",
        Value::Bool(_) => "bool",
        Value::Number(n) if n.is_f64() => "float",
        Value::Number(_) => "int",
        Value::String(_) => "str",
        Value::Array(_) => "list",
        Value::Object(_) => "dict",
    }
}

/// `art_approval.status(project)`.
pub fn art_bible_status(project: &Path) -> Result<Value> {
    if !project.join(BIBLE).is_file() {
        return Ok(json!({"state": "missing"}));
    }
    if let Some(changed) = pending_documents(project)
        .into_iter()
        .find(|d| d.get("path") == Some(&json!(BIBLE)))
    {
        let author = match changed.get("author") {
            None => String::new(),
            some => str_of(some),
        };
        return Ok(json!({"state": "needs_approval", "by_teammate": author}));
    }
    let data = match read_json(&owner(project).join(".joinery/art-approval.json")) {
        Some(Value::Object(map)) => map,
        _ => Map::new(),
    };
    if !bible_approved(project)? {
        // Never approved, or approved for other bytes (edited since).
        let reason = if data.is_empty() { "never" } else { "edited" };
        return Ok(json!({"state": "needs_approval", "reason": reason}));
    }
    if let Some(id) = pending_bible(project) {
        // Approved on disk, but a waiting change edits it: the gate judges that.
        return Ok(json!({"state": "needs_approval", "reason": "change", "transaction_id": id}));
    }
    let by = if data.get("approved_by") == Some(&json!(AT_CREATION)) {
        "creation"
    } else {
        "you"
    };
    let mut shown = json!({"state": "approved", "by": by});
    let via = data.get("approved_via").and_then(Value::as_str).unwrap_or("");
    if via.starts_with("remote:") && data.get("approved_from").is_some_and(truthy) {
        shown["from"] = json!(str_of(data.get("approved_from")));
    }
    Ok(shown)
}

fn change_kind(change: &Map<String, Value>) -> &'static str {
    if !change.get("before").is_some_and(truthy) {
        "created"
    } else if !change.get("after").is_some_and(truthy) {
        "deleted"
    } else {
        "modified"
    }
}

/// One transaction's entry, as `bootstrap.transactions` builds it.
pub fn entry(project: &Path, tx: &FileTransaction, waiting: &[String]) -> Value {
    let mut e = Map::new();
    e.insert("id".into(), json!(tx.id));
    e.insert("state".into(), json!(tx.state));
    e.insert("summary".into(), tx.summary.clone());
    e.insert("revertible".into(), json!(tx.revertible));
    e.insert("created".into(), float(tx.created));
    e.insert("decided".into(), float(tx.decided));
    e.insert("history".into(), json!(tx.history));
    e.insert("tools".into(), json!(tx.tools));
    e.insert("review_notes".into(), json!(tx.review_notes));
    e.insert("reviewer".into(), Value::Object(tx.reviewer.clone()));
    e.insert("auto_accepted".into(), json!(tx.auto_accepted));
    e.insert("unchecked".into(), json!(tx.unchecked));
    e.insert("auto_notes".into(), json!(tx.auto_notes));
    e.insert("guessed".into(), json!(tx.guessed));
    e.insert("not_as_asked".into(), json!(tx.not_as_asked));
    e.insert(
        "unplayed".into(),
        json!(tx.state == "accepted" && waiting.contains(&tx.id)),
    );
    e.insert("cost".into(), cost(project, &tx.id));
    e.insert("file_count".into(), json!(tx.changes.len()));
    let files: Vec<Value> = tx
        .changes
        .iter()
        .take(LISTED_FILES)
        .map(|c| json!({"path": c.get("path").cloned().unwrap_or(Value::Null), "change": change_kind(c)}))
        .collect();
    e.insert("files".into(), Value::Array(files));
    let team = read_json_object(&tx.directory.join("team.json"));
    if !team.is_empty() {
        e.insert("team".into(), Value::Object(team));
    }
    Value::Object(e)
}

fn float(value: f64) -> Value {
    serde_json::Number::from_f64(value)
        .map(Value::Number)
        .unwrap_or(Value::Null)
}

/// `bootstrap.transactions(project, "list", identifier)`.
pub fn list(project: &Path, identifier: &str) -> Result<Vec<Value>> {
    let paths = if identifier.is_empty() {
        journals(project)
    } else {
        vec![project
            .join(".joinery/transactions")
            .join(identifier)
            .join("journal.json")]
    };
    let waiting = unplayed_ids(project);
    let mut result = Vec::new();
    for path in paths {
        let id = path
            .parent()
            .and_then(Path::file_name)
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        let tx = FileTransaction::load(project, &id)?;
        result.push(entry(project, &tx, &waiting));
    }
    Ok(result)
}

/// `bootstrap.transaction_lines(entry)`: one transaction as plain lines.
pub fn transaction_lines(entry: &Value) -> Vec<String> {
    let summary = entry
        .get("summary")
        .filter(|v| truthy(v))
        .map(|v| str_of(Some(v)))
        .unwrap_or_else(|| "Project changes".into());
    let mut lines = vec![format!("{summary}  ({})", str_of(entry.get("state")))];
    let list = |key: &str| -> Vec<String> {
        entry
            .get(key)
            .and_then(Value::as_array)
            .map(|l| l.iter().map(|v| str_of(Some(v))).collect())
            .unwrap_or_default()
    };
    lines.extend(list("guessed").iter().map(|l| format!("  Guessed: {l}")));
    lines.extend(
        list("not_as_asked")
            .iter()
            .map(|l| format!("  Not as asked: {l}")),
    );
    if entry.get("unplayed").is_some_and(truthy) {
        lines.push(format!("  {CHANGE_LINE}"));
    }
    if entry.get("auto_accepted").is_some_and(truthy) {
        lines.push("  Accepted automatically".into());
    }
    let files = entry
        .get("files")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for item in &files {
        let change = str_of(item.get("change"));
        let pad = 9usize.saturating_sub(change.chars().count());
        lines.push(format!(
            "  {change}{} {}",
            " ".repeat(pad),
            str_of(item.get("path"))
        ));
    }
    let count = entry.get("file_count").and_then(Value::as_i64).unwrap_or(0);
    let more = count - files.len() as i64;
    if more > 0 {
        lines.push(format!("  and {more} more"));
    }
    lines
}

/// `references.created(changes)`: files a change creates.
pub fn created(changes: &[Map<String, Value>]) -> Vec<String> {
    changes
        .iter()
        .filter(|c| {
            !c.get("before").is_some_and(truthy)
                && !matches!(c.get("after"), Some(Value::String(s)) if s.is_empty() || s == "directory")
        })
        .map(|c| field(c, "path").to_string())
        .collect()
}

fn scenes(root: &Path) -> Vec<PathBuf> {
    let skipped = [".git", ".godot", ".joinery", "addons"];
    let mut found = Vec::new();
    let mut stack = vec![root.to_path_buf()];
    while let Some(folder) = stack.pop() {
        let Ok(children) = std::fs::read_dir(&folder) else {
            continue;
        };
        for child in children.flatten() {
            let path = child.path();
            let link = std::fs::symlink_metadata(&path)
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(true);
            if link {
                continue;
            }
            if path.is_dir() {
                if !skipped.contains(&child.file_name().to_string_lossy().as_ref()) {
                    stack.push(path);
                }
            } else {
                let suffix = joinery_protocol::paths::py_suffix(&path);
                if suffix == ".tscn" || suffix == ".tres" {
                    found.push(path);
                }
            }
        }
    }
    found.sort();
    found
}

/// `references.references(text)`: the project paths a saved scene loads.
pub fn references(text: &str) -> Vec<String> {
    use std::sync::OnceLock;
    static LINE: OnceLock<regex::Regex> = OnceLock::new();
    static PATH: OnceLock<regex::Regex> = OnceLock::new();
    let line_re = LINE.get_or_init(|| regex::Regex::new(r"(?m)^\[ext_resource\b[^\n]*\]").unwrap());
    let path_re = PATH.get_or_init(|| regex::Regex::new(r#"\bpath="(res://[^"]+)""#).unwrap());
    let mut found = Vec::new();
    for line in line_re.find_iter(text) {
        let Some(caps) = path_re.captures(line.as_str()) else {
            continue;
        };
        let relative = caps[1]
            .strip_prefix("res://")
            .unwrap_or(&caps[1])
            .to_string();
        if relative.starts_with('/') || relative.split('/').any(|p| p == "..") {
            continue;
        }
        found.push(relative);
    }
    found
}

/// `references.users_of(root, removed)`: scenes still loading a removed file.
pub fn users_of(root: &Path, removed: &[String]) -> BTreeMap<String, Vec<String>> {
    let gone: Vec<&String> = removed.iter().filter(|p| !root.join(p).exists()).collect();
    let mut found = BTreeMap::new();
    if gone.is_empty() {
        return found;
    }
    for scene in scenes(root) {
        let rel = joinery_protocol::paths::relative_posix(&scene, root).unwrap_or_default();
        let Ok(bytes) = std::fs::read(&scene) else {
            continue;
        };
        let text = String::from_utf8_lossy(&bytes);
        let mut used: Vec<String> = Vec::new();
        for path in references(&text) {
            if gone.iter().any(|g| **g == path) && !used.contains(&path) {
                used.push(path);
            }
        }
        if !used.is_empty() {
            found.insert(rel, used);
        }
    }
    found
}

/// `references.orphan_notice(users, why)`.
pub fn orphan_notice(users: &BTreeMap<String, Vec<String>>, why: &str) -> String {
    if users.is_empty() {
        return String::new();
    }
    let parts: Vec<String> = users
        .iter()
        .map(|(scene, paths)| format!("{scene} still uses {}", paths.join(", ")))
        .collect();
    format!(
        "{}, which {why}. {} will open with a missing file. Ask Journeyman to make it again, or to take it out of the scene.",
        parts.join("; "),
        if users.len() == 1 { "That scene" } else { "Those scenes" }
    )
}

/// `_transaction_decision(project, identifier, accept=False)`: reject one change.
pub fn reject(project: &Path, identifier: &str) -> Result<Value> {
    if identifier.is_empty() {
        return Err(TxError("Choose the change with --id.".into()));
    }
    let mut tx = FileTransaction::load(project, identifier)?;
    let added = created(&tx.changes);
    tx.reject()?;
    let warning = orphan_notice(&users_of(&tx.project, &added), DISCARDED);
    let mut outcome = Map::new();
    outcome.insert("transaction_id".into(), json!(tx.id));
    outcome.insert("state".into(), json!(tx.state));
    outcome.insert("changes".into(), json!([]));
    outcome.insert("steps".into(), json!([]));
    if !warning.is_empty() {
        outcome.insert("warning".into(), json!(warning));
    }
    if !tx.timeline.is_empty() {
        outcome.insert("timeline".into(), Value::Object(tx.timeline.clone()));
    }
    Ok(Value::Object(outcome))
}

/// The library's own accept, without the Python CLI's bookkeeping steps.
pub fn accept_files_only(project: &Path, identifier: &str) -> Result<Vec<Map<String, Value>>> {
    let mut tx = FileTransaction::load(project, identifier)?;
    tx.accept(&NoBookkeeping)
}
