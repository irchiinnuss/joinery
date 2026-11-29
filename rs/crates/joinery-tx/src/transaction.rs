//! `FileTransaction`: isolated staging, conflict detection and crash recovery
//! (`joinery/transactions.py`). The journal is written field for field as Python
//! writes it, so either implementation reads the other's transactions.

use crate::fsutil::{
    clone_tree, copy_file, discard, hide_state, inventory, place_file, seed_import_cache, sha256,
    size, system_file, tree_bytes, DIRECTORY, SYMLINK_REFUSED,
};
use crate::retention::{apply_retention, wait_for_history};
use joinery_protocol::fsio::atomic_json;
use joinery_protocol::py::{str_of, truthy};
use serde_json::{json, Map, Value};
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

pub const VERSION: i64 = 2;
pub const PENDING: &[&str] = &["new", "staging", "review", "committing"];
pub const TRANSACTIONS: &str = ".joinery/transactions";
pub const NOT_REVERTIBLE: &str =
    "This change can no longer be reverted. Its restore data was cleared to save space.";
pub const CARRIED: &[&str] = &[".joinery/game-manifest.json", ".joinery/core-files.json"];
pub const CARRIED_BASE: &str = "carried-base";
pub const HELD: &str = "held.json";
pub const REDO: &str = "redo";

/// A refusal or failure, worded as the Python exception's `str()`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TxError(pub String);

impl std::fmt::Display for TxError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

impl From<io::Error> for TxError {
    fn from(e: io::Error) -> Self {
        if e.kind() == io::ErrorKind::InvalidInput && e.to_string() == SYMLINK_REFUSED {
            return TxError(SYMLINK_REFUSED.into());
        }
        TxError(e.to_string())
    }
}

pub type Result<T> = std::result::Result<T, TxError>;

fn fail<T>(message: impl Into<String>) -> Result<T> {
    Err(TxError(message.into()))
}

/// Python's `OSError` text for an operation on `path`.
pub fn os_error(e: &io::Error, path: &Path) -> TxError {
    let code = e.raw_os_error().unwrap_or(0);
    let text = match e.kind() {
        io::ErrorKind::NotFound => "No such file or directory".to_string(),
        io::ErrorKind::PermissionDenied => "Permission denied".to_string(),
        _ => {
            let s = e.to_string();
            s.split(" (os error").next().unwrap_or(&s).to_string()
        }
    };
    TxError(format!(
        "[Errno {code}] {text}: {}",
        joinery_protocol::py::str_repr(&path.to_string_lossy())
    ))
}

pub fn now() -> f64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

fn float(value: f64) -> Value {
    serde_json::Number::from_f64(value)
        .map(Value::Number)
        .unwrap_or(Value::Null)
}

/// A change entry's string field (`change["path"]`).
pub fn field<'a>(change: &'a Map<String, Value>, key: &str) -> &'a str {
    change.get(key).and_then(Value::as_str).unwrap_or("")
}

fn parts(path: &str) -> usize {
    Path::new(path)
        .components()
        .filter(|c| !matches!(c, Component::CurDir))
        .count()
}

/// `_safe(path)`: refuse journal paths outside the project.
pub fn safe(path: &str) -> Result<()> {
    let trimmed = path.trim_matches(|c| c == '.' || c == '/');
    if !trimmed.is_empty()
        && !path.starts_with('/')
        && !path.contains('\\')
        && !path.contains(':')
        && !path.split('/').any(|p| p == "..")
    {
        return Ok(());
    }
    let comps: Vec<Component> = Path::new(path).components().collect();
    let rooted = path.starts_with('/') || path.starts_with('\\') || Path::new(path).is_absolute();
    let dotdot = comps.iter().any(|c| matches!(c, Component::ParentDir));
    let empty = comps.iter().all(|c| matches!(c, Component::CurDir));
    if rooted || dotdot || empty {
        return fail("Unsafe journal path.");
    }
    Ok(())
}

fn apply_order(change: &Map<String, Value>) -> (i32, i64) {
    let depth = parts(field(change, "path")) as i64;
    if field(change, "after") == DIRECTORY {
        (0, depth)
    } else if field(change, "before") == DIRECTORY {
        (2, -depth)
    } else {
        (1, depth)
    }
}

/// What an accept does beyond the files (the git timeline, the played stamp,
/// the recipe index, the game-manifest merge). The Python CLI still does these;
/// the default here does none of them.
pub trait Bookkeeping {
    /// `rebase.merge_manifest(base, now, staged)`; `None` keeps the staged record.
    fn merge_manifest(&self, _base: &str, _now: &str, _staged: &str) -> Option<String> {
        None
    }
    /// `timeline.record(...)` after a decision; its outcome is kept in `timeline`.
    fn record_timeline(
        &self,
        _tx: &FileTransaction,
        _paths: &[String],
        _reverted: bool,
    ) -> Map<String, Value> {
        Map::new()
    }
    /// `played.stamp` and `skills.refresh` after an accept.
    fn after_accept(&self, _tx: &FileTransaction, _changes: &[Map<String, Value>]) {}
}

/// No bookkeeping: the files and the journal only.
pub struct NoBookkeeping;
impl Bookkeeping for NoBookkeeping {}

#[derive(Debug, Clone)]
pub struct FileTransaction {
    pub project: PathBuf,
    pub id: String,
    pub directory: PathBuf,
    pub snapshot: PathBuf,
    pub stage: PathBuf,
    pub redo: PathBuf,
    pub journal: PathBuf,
    pub state: String,
    pub base: Map<String, Value>,
    pub changes: Vec<Map<String, Value>>,
    pub carried: Vec<Map<String, Value>>,
    pub summary: Value,
    pub request: String,
    pub include_dirs: Value,
    pub revertible: bool,
    pub created: f64,
    pub decided: f64,
    pub tools: Vec<String>,
    pub timeline: Map<String, Value>,
    pub review_notes: Vec<Map<String, Value>>,
    pub reviewer: Map<String, Value>,
    pub auto_accepted: bool,
    pub auto_notes: Vec<String>,
    pub guessed: Vec<String>,
    pub not_as_asked: Vec<String>,
    pub chat_id: String,
    pub unchecked: bool,
    pub history: Vec<Map<String, Value>>,
    pub decided_from: String,
    pub decided_via: String,
}

impl FileTransaction {
    /// `FileTransaction(project, identifier)`.
    pub fn new(project: &Path, identifier: Option<&str>) -> Result<Self> {
        let project = joinery_protocol::paths::resolve(project);
        if !project.join("project.godot").is_file() {
            return fail("Expected a Godot project.");
        }
        let id = match identifier {
            Some(id) if !id.is_empty() => id.to_string(),
            _ => uuid::Uuid::new_v4().simple().to_string(),
        };
        if id.chars().count() != 32 || !id.chars().all(|c| "0123456789abcdef".contains(c)) {
            return fail("Invalid transaction identity.");
        }
        let directory = project.join(TRANSACTIONS).join(&id);
        Ok(FileTransaction {
            snapshot: directory.join("original"),
            stage: directory.join("stage"),
            redo: directory.join(REDO),
            journal: directory.join("journal.json"),
            directory,
            project,
            id,
            state: "new".into(),
            base: Map::new(),
            changes: Vec::new(),
            carried: Vec::new(),
            summary: Value::String(String::new()),
            request: String::new(),
            include_dirs: Value::Bool(true),
            revertible: true,
            created: 0.0,
            decided: 0.0,
            tools: Vec::new(),
            timeline: Map::new(),
            review_notes: Vec::new(),
            reviewer: Map::new(),
            auto_accepted: false,
            auto_notes: Vec::new(),
            guessed: Vec::new(),
            not_as_asked: Vec::new(),
            chat_id: String::new(),
            unchecked: false,
            history: Vec::new(),
            decided_from: String::new(),
            decided_via: String::new(),
        })
    }

    fn dirs(&self) -> bool {
        truthy(&self.include_dirs)
    }

    /// Where to read a changed file as it was before this transaction.
    pub fn original(&self) -> &Path {
        if self.state == "new" || self.state == "staging" {
            &self.project
        } else {
            &self.snapshot
        }
    }

    pub fn begin(&mut self, summary: &str) -> Result<()> {
        if self.directory.exists() {
            return fail("Transaction already exists.");
        }
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&self.directory)?;
        hide_state(&self.project);
        let result = (|| -> Result<()> {
            clone_tree(&self.project, &self.stage)?;
            seed_import_cache(&self.project, &self.stage);
            for path in CARRIED {
                if self.project.join(path).is_file() {
                    copy_file(
                        &self.project.join(path),
                        &self.directory.join(CARRIED_BASE).join(path),
                    )?;
                }
            }
            self.base = inventory(&self.stage, self.dirs())?;
            self.summary = Value::String(summary.into());
            self.created = now();
            self.state = "staging".into();
            self.record(None)
        })();
        if result.is_err() {
            let _ = fs::remove_dir_all(&self.directory);
        }
        result
    }

    pub fn note_tool(&mut self, tool: &str) {
        if !tool.is_empty() && !self.tools.iter().any(|t| t == tool) {
            self.tools.push(tool.into());
        }
    }

    /// The journal as `_record` writes it, field for field.
    pub fn journal_data(&self, extra: Option<&Map<String, Value>>) -> Map<String, Value> {
        let mut data = Map::new();
        data.insert("version".into(), json!(VERSION));
        data.insert("id".into(), json!(self.id));
        data.insert("state".into(), json!(self.state));
        data.insert("summary".into(), self.summary.clone());
        data.insert("include_dirs".into(), self.include_dirs.clone());
        if !self.request.is_empty() {
            data.insert("request".into(), json!(self.request));
        }
        data.insert("created".into(), float(self.created));
        if !self.tools.is_empty() {
            data.insert("tools".into(), json!(self.tools));
        }
        if !self.review_notes.is_empty() {
            data.insert("review_notes".into(), json!(self.review_notes));
        }
        if !self.reviewer.is_empty() {
            data.insert("reviewer".into(), Value::Object(self.reviewer.clone()));
        }
        if self.auto_accepted {
            data.insert("auto_accepted".into(), json!(true));
        }
        if !self.auto_notes.is_empty() {
            data.insert("auto_notes".into(), json!(self.auto_notes));
        }
        if !self.guessed.is_empty() {
            data.insert("guessed".into(), json!(self.guessed));
        }
        if !self.not_as_asked.is_empty() {
            data.insert("not_as_asked".into(), json!(self.not_as_asked));
        }
        if !self.chat_id.is_empty() {
            data.insert("chat_id".into(), json!(self.chat_id));
        }
        if self.unchecked {
            data.insert("unchecked".into(), json!(true));
        }
        if PENDING.contains(&self.state.as_str()) {
            data.insert("base".into(), Value::Object(self.base.clone()));
        }
        if !self.changes.is_empty() {
            data.insert("changes".into(), json!(self.changes));
        }
        if !self.carried.is_empty() {
            data.insert("carried".into(), json!(self.carried));
        }
        if self.decided != 0.0 {
            data.insert("decided".into(), float(self.decided));
        }
        if !self.history.is_empty() {
            data.insert("history".into(), json!(self.history));
        }
        if self.state == "accepted" {
            data.insert("revertible".into(), json!(self.revertible));
        }
        if let Some(extra) = extra {
            for (k, v) in extra {
                data.insert(k.clone(), v.clone());
            }
        }
        data
    }

    fn record(&self, extra: Option<&Map<String, Value>>) -> Result<()> {
        atomic_json(&self.journal, &Value::Object(self.journal_data(extra)))?;
        Ok(())
    }

    pub fn diff(&self) -> Result<Vec<Map<String, Value>>> {
        let after = inventory(&self.stage, self.dirs())?;
        let mut paths: Vec<&String> = self.base.keys().chain(after.keys()).collect();
        paths.sort();
        paths.dedup();
        let text = |m: &Map<String, Value>, p: &str| m.get(p).map(|v| str_of(Some(v)));
        let mut changes = Vec::new();
        for path in paths {
            let before = text(&self.base, path);
            let now = text(&after, path);
            if before == now || system_file(path) {
                continue;
            }
            let kind = if before.is_none() {
                "created"
            } else if now.is_none() {
                "deleted"
            } else {
                "modified"
            };
            let mut change = Map::new();
            change.insert("path".into(), json!(path));
            change.insert("before".into(), json!(before.unwrap_or_default()));
            change.insert("after".into(), json!(now.unwrap_or_default()));
            change.insert("change".into(), json!(kind));
            changes.push(change);
        }
        Ok(changes)
    }

    fn capture(&self, changes: &[Map<String, Value>]) -> Result<Vec<String>> {
        let mut missing = Vec::new();
        for change in changes {
            let before = field(change, "before");
            if before.is_empty() || before == DIRECTORY {
                continue;
            }
            let path = field(change, "path");
            let target = self.snapshot.join(path);
            if target.is_file() && sha256(&target)? == before {
                continue;
            }
            let source = self.project.join(path);
            let link = fs::symlink_metadata(&source)
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(false);
            if source.is_file() && !link {
                copy_file(&source, &target)?;
                if sha256(&target)? == before {
                    continue;
                }
                fs::remove_file(&target)?;
            }
            missing.push(path.to_string());
        }
        Ok(missing)
    }

    pub fn review(&mut self) -> Result<Vec<Map<String, Value>>> {
        if self.state != "staging" {
            return fail("Transaction is not staging.");
        }
        let changes = self.diff()?;
        if changes.is_empty() {
            return fail("The tool produced no project changes.");
        }
        self.capture(&changes)?;
        self.state = "review".into();
        self.changes = changes.clone();
        self.record(None)?;
        Ok(changes)
    }

    pub fn hold(&self, by: &str) -> Result<()> {
        if self.state != "review" {
            return fail("Only a change waiting for review can be kept for it.");
        }
        atomic_json(
            &self.directory.join(HELD),
            &json!({"by": by, "at": float(now())}),
        )?;
        Ok(())
    }

    pub fn held(&self) -> bool {
        self.directory.join(HELD).is_file()
    }

    pub fn mark_checked(&mut self) -> Result<()> {
        if self.unchecked {
            self.unchecked = false;
            self.record(None)?;
        }
        Ok(())
    }

    pub fn reopen(&mut self) -> Result<()> {
        if self.state != "review" {
            return fail("Only a change waiting for review can be reopened.");
        }
        let _ = fs::remove_file(self.directory.join(HELD));
        self.state = "staging".into();
        self.review_notes.clear();
        self.reviewer.clear();
        self.auto_notes.clear();
        self.unchecked = false;
        self.record(None)
    }

    fn decision_device(&self) -> Map<String, Value> {
        let mut found = Map::new();
        if !self.decided_from.is_empty() {
            found.insert("from".into(), json!(self.decided_from));
        }
        if !self.decided_via.is_empty() {
            found.insert("decided_via".into(), json!(self.decided_via));
        }
        found
    }

    /// `accept()`: the reviewed files into the project, all or nothing.
    pub fn accept(&mut self, books: &dyn Bookkeeping) -> Result<Vec<Map<String, Value>>> {
        if self.state != "review" {
            return fail("Review the transaction before accepting it.");
        }
        let changes = self.diff()?;
        let text = fs::read_to_string(&self.journal).map_err(|e| os_error(&e, &self.journal))?;
        let journal: Value = serde_json::from_str(&text).map_err(|e| TxError(e.to_string()))?;
        let reviewed: Option<Vec<Value>> =
            journal
                .get("changes")
                .and_then(Value::as_array)
                .map(|list| {
                    list.iter()
                        .filter(|c| !system_file(&str_of_field(c, "path")))
                        .cloned()
                        .collect()
                });
        let current: Vec<Value> = changes.iter().cloned().map(Value::Object).collect();
        if reviewed.as_ref() != Some(&current) {
            return fail("Staged files changed after review. Review the updated transaction before accepting.");
        }
        let present = inventory(&self.project, self.dirs())?;
        for change in &changes {
            let (before, after) = (field(change, "before"), field(change, "after"));
            if !before.is_empty()
                && !after.is_empty()
                && (before == DIRECTORY || after == DIRECTORY)
            {
                return fail("Replace files and directories in separate reviewed transactions.");
            }
            let path = field(change, "path");
            if present
                .get(path)
                .map(|v| str_of(Some(v)))
                .unwrap_or_default()
                != before
            {
                return fail(format!(
                    "{path} changed after the snapshot. The working file was preserved."
                ));
            }
        }
        let missing = self.capture(&changes)?;
        if let Some(first) = missing.first() {
            return fail(format!(
                "{first} changed after the snapshot. The working file was preserved."
            ));
        }
        self.state = "committing".into();
        self.changes = changes.clone();
        self.record(None)?;
        let mut applied: Vec<Map<String, Value>> = Vec::new();
        let mut ordered = changes.clone();
        ordered.sort_by_key(apply_order);
        let outcome = (|| -> Result<()> {
            for change in &ordered {
                let path = field(change, "path");
                let target = self.project.join(path);
                if field(change, "after") == DIRECTORY {
                    fs::create_dir_all(&target)?;
                } else if field(change, "before") == DIRECTORY {
                    fs::remove_dir(&target)?;
                } else if !field(change, "after").is_empty() {
                    place_file(&self.stage.join(path), &target)?;
                } else {
                    fs::remove_file(&target)?;
                }
                applied.push(change.clone());
            }
            self.carry(books)?;
            self.state = "accepted".into();
            self.decided = now();
            let mut step = Map::new();
            step.insert("state".into(), json!("accepted"));
            step.insert("at".into(), float(self.decided));
            step.extend(self.decision_device());
            self.history.push(step);
            self.record(None)
        })();
        if let Err(error) = outcome {
            self.uncarry()?;
            self.restore(&applied)?;
            self.state = "failed".into();
            self.record(None)?;
            discard(&self.stage);
            discard(&self.snapshot);
            return Err(error);
        }
        discard(&self.stage);
        let paths = self.timeline_paths(&changes);
        self.timeline = books.record_timeline(self, &paths, false);
        self.note_commit();
        books.after_accept(self, &changes);
        self.housekeep();
        Ok(changes)
    }

    fn timeline_paths(&self, changes: &[Map<String, Value>]) -> Vec<String> {
        changes
            .iter()
            .chain(&self.carried)
            .filter(|c| field(c, "before") != DIRECTORY && field(c, "after") != DIRECTORY)
            .map(|c| field(c, "path").to_string())
            .collect()
    }

    fn note_commit(&mut self) {
        let commit = self
            .timeline
            .get("commit")
            .map(|v| str_of(Some(v)))
            .unwrap_or_default();
        if commit.is_empty() || self.history.is_empty() {
            return;
        }
        if let Some(last) = self.history.last_mut() {
            last.insert("commit".into(), json!(commit));
        }
        let _ = self.record(None);
    }

    fn carry(&mut self, books: &dyn Bookkeeping) -> Result<()> {
        let mut planned = Vec::new();
        for path in CARRIED {
            let staged = self.stage.join(path);
            let link = fs::symlink_metadata(&staged)
                .map(|m| m.file_type().is_symlink())
                .unwrap_or(false);
            if !staged.is_file() || link {
                continue;
            }
            let target = self.project.join(path);
            let before = if target.is_file() {
                sha256(&target)?
            } else {
                String::new()
            };
            self.merge_carried(path, &before, books);
            let after = sha256(&staged)?;
            if before == after {
                continue;
            }
            if !before.is_empty() {
                copy_file(&target, &self.snapshot.join(path))?;
            }
            let mut entry = Map::new();
            entry.insert("path".into(), json!(path));
            entry.insert("before".into(), json!(before));
            entry.insert("after".into(), json!(after));
            planned.push(entry);
        }
        if planned.is_empty() {
            return Ok(());
        }
        self.carried = planned.clone();
        self.record(None)?;
        for entry in planned {
            let path = field(&entry, "path");
            place_file(&self.stage.join(path), &self.project.join(path))?;
        }
        Ok(())
    }

    fn merge_carried(&self, path: &str, now: &str, books: &dyn Bookkeeping) {
        let base = self.directory.join(CARRIED_BASE).join(path);
        if now.is_empty() || (base.is_file() && sha256(&base).ok().as_deref() == Some(now)) {
            return;
        }
        let read = |p: &Path| fs::read_to_string(p).ok();
        let base_text = if base.is_file() {
            read(&base)
        } else {
            Some("{}".into())
        };
        if let (Some(b), Some(n), Some(s)) = (
            base_text,
            read(&self.project.join(path)),
            read(&self.stage.join(path)),
        ) {
            if let Some(merged) = books.merge_manifest(&b, &n, &s) {
                let _ = fs::write(self.stage.join(path), merged);
            }
        }
    }

    fn uncarry(&self) -> Result<()> {
        for entry in &self.carried {
            let path = field(entry, "path");
            let target = self.project.join(path);
            if !target.is_file() || sha256(&target)? != field(entry, "after") {
                continue;
            }
            let saved = self.snapshot.join(path);
            if !field(entry, "before").is_empty() && saved.is_file() {
                place_file(&saved, &target)?;
            } else if field(entry, "before").is_empty() {
                fs::remove_file(&target)?;
            }
        }
        Ok(())
    }

    fn restore(&self, changes: &[Map<String, Value>]) -> Result<()> {
        let removing: Vec<&str> = changes
            .iter()
            .filter(|c| field(c, "before").is_empty())
            .map(|c| field(c, "path"))
            .collect();
        let current = inventory(&self.project, self.dirs())?;
        for change in changes {
            let path = field(change, "path");
            if field(change, "after") == DIRECTORY
                && field(change, "before").is_empty()
                && current
                    .keys()
                    .any(|p| p.starts_with(&format!("{path}/")) && !removing.contains(&p.as_str()))
            {
                return fail("Cannot restore a folder containing newer manual edits.");
            }
        }
        let mut ordered = changes.to_vec();
        ordered.sort_by_key(|c| {
            let depth = parts(field(c, "path")) as i64;
            if field(c, "before") == DIRECTORY {
                (0, depth)
            } else if field(c, "after") == DIRECTORY {
                (2, -depth)
            } else {
                (1, depth)
            }
        });
        for change in &ordered {
            let path = field(change, "path");
            let target = self.project.join(path);
            if field(change, "before") == DIRECTORY {
                fs::create_dir_all(&target)?;
            } else if field(change, "after") == DIRECTORY {
                if target.is_dir() {
                    fs::remove_dir(&target)?;
                }
            } else if !field(change, "before").is_empty() {
                place_file(&self.snapshot.join(path), &target)?;
            } else if target.exists() {
                fs::remove_file(&target)?;
            }
        }
        Ok(())
    }

    fn check_snapshot(&self, changes: &[Map<String, Value>]) -> Result<()> {
        for change in changes {
            let before = field(change, "before");
            if before.is_empty() || before == DIRECTORY {
                continue;
            }
            let path = self.snapshot.join(field(change, "path"));
            if !path.is_file() || sha256(&path)? != before {
                return fail(format!(
                    "The saved copy of {} is missing or damaged. Nothing was changed.",
                    field(change, "path")
                ));
            }
        }
        Ok(())
    }

    pub fn reject(&mut self) -> Result<()> {
        if self.state != "staging" && self.state != "review" {
            return fail("This transaction is not pending.");
        }
        self.state = "rejected".into();
        self.decided = now();
        if !self.decided_from.is_empty() || !self.decided_via.is_empty() {
            let mut step = Map::new();
            step.insert("state".into(), json!("rejected"));
            step.insert("at".into(), float(self.decided));
            step.extend(self.decision_device());
            self.history.push(step);
        }
        self.record(None)?;
        discard(&self.stage);
        discard(&self.snapshot);
        self.housekeep();
        Ok(())
    }

    pub fn recover(&mut self) -> Result<()> {
        if self.state != "committing" {
            return Ok(());
        }
        let changes = if self.changes.is_empty() {
            self.diff()?
        } else {
            self.changes.clone()
        };
        let current = inventory(&self.project, self.dirs())?;
        let mut applied = Vec::new();
        for change in &changes {
            let actual = current
                .get(field(change, "path"))
                .map(|v| str_of(Some(v)))
                .unwrap_or_default();
            if actual == field(change, "after") {
                applied.push(change.clone());
            } else if actual != field(change, "before") {
                return fail("Recovery found a newer manual edit; automatic restore was stopped.");
            }
        }
        self.check_snapshot(&applied)?;
        self.restore(&applied)?;
        self.uncarry()?;
        self.state = "recovered".into();
        self.decided = now();
        self.changes = changes;
        self.record(None)?;
        discard(&self.stage);
        discard(&self.snapshot);
        Ok(())
    }

    /// `FileTransaction.load(project, identifier)`.
    pub fn load(project: &Path, identifier: &str) -> Result<Self> {
        let mut tx = FileTransaction::new(project, Some(identifier))?;
        let text = fs::read_to_string(&tx.journal).map_err(|e| os_error(&e, &tx.journal))?;
        let raw: Value = serde_json::from_str(&text).map_err(|e| TxError(e.to_string()))?;
        let raw = raw
            .as_object()
            .ok_or_else(|| TxError("Invalid transaction journal.".into()))?;
        let version = raw.get("version");
        let version_ok = version.is_some_and(|v| {
            v.as_f64() == Some(1.0)
                || v.as_f64() == Some(VERSION as f64)
                || v.as_bool() == Some(true)
        });
        if !version_ok || raw.get("id") != Some(&json!(identifier)) {
            return fail("Invalid transaction journal.");
        }
        tx.base = raw
            .get("base")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        tx.changes = raw
            .get("changes")
            .and_then(Value::as_array)
            .map(|l| l.iter().filter_map(|c| c.as_object().cloned()).collect())
            .unwrap_or_default();
        tx.carried = raw
            .get("carried")
            .and_then(Value::as_array)
            .map(|l| {
                l.iter()
                    .filter_map(|c| c.as_object().cloned())
                    .filter(|c| CARRIED.contains(&field(c, "path")))
                    .collect()
            })
            .unwrap_or_default();
        tx.state = match raw.get("state") {
            Some(Value::String(s)) => s.clone(),
            Some(other) => str_of(Some(other)),
            None => return fail("'state'"),
        };
        tx.summary = raw
            .get("summary")
            .cloned()
            .ok_or_else(|| TxError("'summary'".into()))?;
        tx.request = joinery_protocol::py::str_or(&[raw.get("request")]);
        tx.include_dirs = raw
            .get("include_dirs")
            .cloned()
            .unwrap_or(Value::Bool(false));
        tx.revertible = raw.get("revertible") != Some(&Value::Bool(false));
        tx.created = number(raw.get("created"))?;
        tx.decided = number(raw.get("decided"))?;
        let strings = |key: &str| -> Vec<String> {
            raw.get(key)
                .and_then(Value::as_array)
                .map(|l| {
                    l.iter()
                        .filter_map(|v| v.as_str().map(str::to_string))
                        .collect()
                })
                .unwrap_or_default()
        };
        tx.tools = strings("tools");
        tx.review_notes = raw
            .get("review_notes")
            .and_then(Value::as_array)
            .map(|l| {
                l.iter()
                    .filter_map(Value::as_object)
                    .map(|note| {
                        note.iter()
                            .filter(|(k, _)| ["severity", "text", "file"].contains(&k.as_str()))
                            .map(|(k, v)| (k.clone(), Value::String(str_of(Some(v)))))
                            .collect()
                    })
                    .collect()
            })
            .unwrap_or_default();
        tx.reviewer = raw
            .get("reviewer")
            .and_then(Value::as_object)
            .cloned()
            .unwrap_or_default();
        tx.auto_accepted = raw.get("auto_accepted") == Some(&Value::Bool(true));
        tx.auto_notes = strings("auto_notes");
        tx.guessed = strings("guessed");
        tx.not_as_asked = strings("not_as_asked");
        tx.chat_id = joinery_protocol::py::str_or(&[raw.get("chat_id")]);
        tx.unchecked = raw.get("unchecked") == Some(&Value::Bool(true));
        tx.history = raw
            .get("history")
            .and_then(Value::as_array)
            .map(|l| {
                l.iter()
                    .filter_map(Value::as_object)
                    .filter(|s| s.get("state").is_some_and(Value::is_string))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        for path in tx.base.keys() {
            safe(path)?;
        }
        for change in &tx.changes {
            match change.get("path") {
                Some(Value::String(p)) => safe(p)?,
                _ => return fail("'path'"),
            }
        }
        Ok(tx)
    }

    /// Bytes a revert (or an undo of one) would read.
    pub fn restore_bytes(&self) -> u64 {
        if self.state == "reverted" {
            return tree_bytes(&self.redo);
        }
        if self.state != "accepted" || !self.revertible {
            return 0;
        }
        if self.changes.is_empty() {
            return tree_bytes(&self.stage) + tree_bytes(&self.snapshot);
        }
        self.needed()
            .iter()
            .map(|p| size(&self.snapshot.join(p)))
            .sum()
    }

    pub fn leftover_bytes(&self) -> u64 {
        if PENDING.contains(&self.state.as_str()) {
            return 0;
        }
        let total = tree_bytes(&self.stage) + tree_bytes(&self.snapshot);
        if self.state == "reverted" {
            return total;
        }
        total.saturating_sub(self.restore_bytes())
    }

    fn needed(&self) -> std::collections::BTreeSet<String> {
        self.changes
            .iter()
            .chain(&self.carried)
            .filter(|c| !field(c, "before").is_empty() && field(c, "before") != DIRECTORY)
            .map(|c| field(c, "path").to_string())
            .collect()
    }

    fn unneeded(&self, root: &Path) -> Vec<PathBuf> {
        let needed = self.needed();
        let mut prefixes = std::collections::HashSet::new();
        for path in &needed {
            let comps: Vec<&str> = path
                .split('/')
                .filter(|c| !c.is_empty() && *c != ".")
                .collect();
            for depth in 0..comps.len() {
                prefixes.insert(comps[..=depth].join("/"));
            }
        }
        let mut found = Vec::new();
        let mut stack = vec![root.to_path_buf()];
        while let Some(folder) = stack.pop() {
            if !folder.is_dir() {
                continue;
            }
            let Ok(entries) = fs::read_dir(&folder) else {
                continue;
            };
            for entry in entries.flatten() {
                let child = entry.path();
                let rel = joinery_protocol::paths::relative_posix(&child, root).unwrap_or_default();
                let link = fs::symlink_metadata(&child)
                    .map(|m| m.file_type().is_symlink())
                    .unwrap_or(false);
                if child.is_dir() && !link && prefixes.contains(&rel) {
                    stack.push(child);
                } else if !needed.contains(&rel) || !child.is_file() {
                    found.push(child);
                }
            }
        }
        found
    }

    /// Delete restore data a finished transaction no longer needs.
    pub fn tidy(&self) {
        if PENDING.contains(&self.state.as_str()) {
            return;
        }
        if self.state == "accepted" && self.revertible {
            if self.changes.is_empty() {
                return;
            }
            let unneeded = self.unneeded(&self.snapshot);
            discard(&self.stage);
            for path in unneeded {
                discard(&path);
            }
        } else {
            discard(&self.stage);
            discard(&self.snapshot);
        }
    }

    /// Keep the journal, delete what a revert would need.
    pub fn drop_restore_data(&mut self, reason: &str) -> Result<()> {
        if PENDING.contains(&self.state.as_str()) {
            return fail("A pending transaction keeps its restore data.");
        }
        if self.state == "accepted" && self.revertible {
            self.revertible = false;
            let mut extra = Map::new();
            extra.insert("pruned".into(), json!(reason));
            self.record(Some(&extra))?;
        }
        discard(&self.stage);
        discard(&self.snapshot);
        discard(&self.redo);
        Ok(())
    }

    fn housekeep(&self) {
        let _ = apply_retention(&self.project, None, false);
    }

    /// The history lock, for callers that need it held around a decision.
    pub fn history_lock(&self) -> Result<crate::retention::HistoryLock> {
        wait_for_history(&self.project)
    }
}

fn str_of_field(change: &Value, key: &str) -> String {
    match change.get(key) {
        None => String::new(),
        some => str_of(some),
    }
}

fn number(value: Option<&Value>) -> Result<f64> {
    match value {
        None => Ok(0.0),
        Some(Value::Number(n)) => Ok(n.as_f64().unwrap_or(0.0)),
        Some(Value::Bool(b)) => Ok(f64::from(u8::from(*b))),
        Some(Value::String(s)) => crate::retention::py_float(s),
        Some(other) => fail(format!(
            "float() argument must be a string or a real number, not '{}'",
            match other {
                Value::Null => "NoneType",
                Value::Array(_) => "list",
                _ => "dict",
            }
        )),
    }
}
