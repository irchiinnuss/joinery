//! The diff view's data: a change's files with their added and removed line
//! counts, and one file's diff (lines with word ranges, or the two sides of a
//! picture, model or sound).
//!
//! Where each side comes from:
//! - Before: `.joinery/transactions/<id>/original/<rel>`, the file as it was
//!   before the change. A file the change created has no Before. Without
//!   restore data an accepted change's Before is the parent of its commit.
//! - After: `stage/<rel>` while the change waits; the accepted commit
//!   (`git cat-file blob <commit>:<rel>`) once it is kept; `redo/<rel>` while a
//!   kept change is reverted. A discarded change may only have its Before.
//!
//! Everything stays inside the project: names with `..`, absolute names and
//! links out of a side are refused, and a link is never followed.

use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use similar::{capture_diff_slices, capture_diff_slices_deadline, Algorithm, DiffTag};

use crate::commands::resolve_project;
use crate::error::AppError;

/// Lines shown around each change; the rest of the file folds into "expand".
pub const CONTEXT: usize = 3;
/// A side bigger than this is not diffed as text.
const MAX_TEXT_BYTES: usize = 8 * 1024 * 1024;
/// Nor one with more lines than this.
const MAX_LINES: usize = 200_000;
/// Line counts in the Files tab are made for files up to this size.
const MAX_COUNT_BYTES: usize = 2 * 1024 * 1024;
/// At most this many files get line counts.
const MAX_COUNTED: usize = 400;
/// Word ranges only for lines up to this long (UTF-16 units).
const MAX_WORD_LINE: usize = 2000;
/// A line pair whose words changed more than this share is shown as a whole-line change.
const WORD_SHARE: f64 = 0.7;

/// States in which a change still waits for the user (joinery/transactions.py PENDING).
const PENDING: &[&str] = &["new", "staging", "review", "committing"];

/// How the view shows a file.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Text,
    Image,
    Model,
    Audio,
    Binary,
}

const TEXT_EXT: &[&str] = &[
    "gd", "tscn", "tres", "toml", "json", "md", "txt", "cfg", "godot", "import", "gdshader", "shader", "csv",
    "scd", "py", "uid", "lock", "yml", "yaml", "xml", "gdextension", "ini", "html", "css", "js", "ts", "cs",
    "glsl", "sh", "remap", "translation", "po",
];

pub fn kind_of(rel: &str) -> Kind {
    let ext = rel.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    match ext.as_str() {
        "png" | "jpg" | "jpeg" | "webp" | "bmp" | "svg" => Kind::Image,
        "glb" | "gltf" => Kind::Model,
        "wav" | "ogg" | "mp3" | "flac" => Kind::Audio,
        e if TEXT_EXT.contains(&e) => Kind::Text,
        _ => Kind::Binary,
    }
}

/// One file of a change, for the Files tab.
#[derive(Debug, Serialize, PartialEq)]
pub struct ChangeFile {
    pub path: String,
    /// "created", "modified" or "deleted".
    pub change: String,
    pub kind: Kind,
    /// Lines added and removed (text files only; absent when not counted).
    pub added: Option<u32>,
    pub removed: Option<u32>,
}

#[derive(Debug, Serialize, PartialEq, Default)]
pub struct ChangeFiles {
    pub state: String,
    /// Whether the change still waits for a decision (Accept and Discard apply).
    pub pending: bool,
    pub files: Vec<ChangeFile>,
}

/// One line of a text diff: kind ("c" same, "a" added, "d" removed), its line
/// numbers before and after, its text, and the changed word ranges in it
/// (UTF-16 offsets, end exclusive, as JavaScript strings count).
#[derive(Debug, Serialize, PartialEq, Clone)]
pub struct Row {
    pub k: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub o: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub n: Option<u32>,
    pub s: String,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub w: Vec<[u32; 2]>,
}

#[derive(Debug, Serialize, PartialEq, Default)]
pub struct TextDiff {
    /// Every line of the file, unchanged ones included (the view folds them).
    pub rows: Vec<Row>,
    /// Row ranges `[start, end)` shown at first: each change with CONTEXT lines around it.
    pub hunks: Vec<[u32; 2]>,
    pub added: u32,
    pub removed: u32,
}

#[derive(Debug, Serialize, PartialEq, Default)]
pub struct FileDiff {
    pub path: String,
    pub change: String,
    pub kind: Option<Kind>,
    pub state: String,
    pub pending: bool,
    /// Absolute paths of each side for the webview to load (pictures, models, sounds).
    pub before: Option<String>,
    pub after: Option<String>,
    /// Lines, for text files that could be diffed.
    pub text: Option<TextDiff>,
    /// Why there is no text diff or a side is missing, in the user's words ("" when none).
    pub note: String,
}

/// Where one side of a file is read from.
#[derive(Debug, Clone, PartialEq)]
enum Src {
    File(PathBuf),
    Git { commit: String, rel: String },
    None,
}

/// A transaction as its journal records it.
struct Tx {
    dir: PathBuf,
    state: String,
    changes: Vec<(String, String)>,
    /// The commit that kept the change (its timeline entry), if any.
    commit: Option<String>,
}

fn valid_id(id: &str) -> bool {
    id.len() == 32 && id.bytes().all(|b| b.is_ascii_hexdigit())
}

fn valid_commit(c: &str) -> bool {
    (7..=64).contains(&c.len()) && c.bytes().all(|b| b.is_ascii_hexdigit())
}

/// Godot's `res://x` (and the odd `res:/x`) is the project file `x`.
fn normal(path: &str) -> &str {
    path.strip_prefix("res://").or_else(|| path.strip_prefix("res:/")).unwrap_or(path)
}

/// A project-relative name with no way out: no absolute path, no `..`, no scheme or drive.
pub fn safe_rel(path: &str) -> Option<String> {
    let rel = normal(path).replace('\\', "/");
    if rel.is_empty() || rel.starts_with('/') || rel.contains("://") || rel.contains('\0') {
        return None;
    }
    let mut parts = Vec::new();
    for part in rel.split('/') {
        match part {
            "" | "." => {}
            ".." => return None,
            p if p.len() >= 2 && p.ends_with(':') => return None,
            p => parts.push(p),
        }
    }
    (!parts.is_empty()).then(|| parts.join("/"))
}

/// `root/rel` when it is a plain file inside `root` (itself inside `project`), never through a link out.
fn inside(project: &Path, root: &Path, rel: &str) -> Option<PathBuf> {
    let root = root.canonicalize().ok()?;
    if !root.starts_with(project) {
        return None;
    }
    let joined = root.join(rel);
    let meta = std::fs::symlink_metadata(&joined).ok()?;
    if !meta.file_type().is_file() {
        return None;
    }
    let full = joined.canonicalize().ok()?;
    full.starts_with(&root).then_some(full)
}

fn load_tx(project: &Path, id: &str) -> Option<Tx> {
    if !valid_id(id) {
        return None;
    }
    let dir = project.join(".joinery").join("transactions").join(id);
    let real = dir.canonicalize().ok()?;
    if !real.starts_with(project) {
        return None;
    }
    let journal: Value = std::fs::read(real.join("journal.json")).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or(Value::Null);
    let state = journal.get("state").and_then(Value::as_str).unwrap_or_default().to_owned();
    let changes = journal
        .get("changes")
        .and_then(Value::as_array)
        .map(|list| {
            list.iter()
                .filter_map(|c| {
                    let path = c.get("path")?.as_str()?;
                    // Folders are listed too; they have no content to diff.
                    if c.get("after").and_then(Value::as_str) == Some("directory") || c.get("before").and_then(Value::as_str) == Some("directory") {
                        return None;
                    }
                    let change = c.get("change").and_then(Value::as_str).unwrap_or("modified");
                    Some((normal(path).to_owned(), change.to_owned()))
                })
                .collect()
        })
        .unwrap_or_default();
    let from_history = journal.get("history").and_then(Value::as_array).and_then(|h| {
        h.iter().rev().find_map(|e| {
            (e.get("state").and_then(Value::as_str) == Some("accepted")).then(|| e.get("commit").and_then(Value::as_str)).flatten()
        })
    });
    let commit = journal
        .get("timeline")
        .and_then(|t| t.get("commit"))
        .and_then(Value::as_str)
        .filter(|c| !c.is_empty())
        .or(from_history)
        .filter(|c| valid_commit(c))
        .map(str::to_owned);
    Some(Tx { dir: real, state, changes, commit })
}

impl Tx {
    fn pending(&self) -> bool {
        PENDING.contains(&self.state.as_str())
    }

    /// The change of `rel`: the journal's word, else whether original/ keeps it.
    fn change_of(&self, project: &Path, rel: &str) -> String {
        if let Some((_, c)) = self.changes.iter().find(|(p, _)| p == rel) {
            return c.clone();
        }
        if inside(project, &self.dir.join("original"), rel).is_some() {
            if inside(project, &self.dir.join("stage"), rel).is_some() || !self.pending() {
                "modified".into()
            } else {
                "deleted".into()
            }
        } else {
            "created".into()
        }
    }

    fn before(&self, project: &Path, rel: &str, change: &str) -> Src {
        if let Some(p) = inside(project, &self.dir.join("original"), rel) {
            return Src::File(p);
        }
        if change == "created" {
            return Src::None;
        }
        if let Some(c) = &self.commit {
            return Src::Git { commit: format!("{c}^"), rel: rel.to_owned() };
        }
        // Before review, nothing is written to the project: it still holds the earlier file.
        if matches!(self.state.as_str(), "new" | "staging") {
            if let Some(p) = inside(project, project, rel) {
                return Src::File(p);
            }
        }
        Src::None
    }

    fn after(&self, project: &Path, rel: &str, change: &str) -> Src {
        if change == "deleted" {
            return Src::None;
        }
        if let Some(p) = inside(project, &self.dir.join("stage"), rel) {
            return Src::File(p);
        }
        if self.state == "reverted" {
            if let Some(p) = inside(project, &self.dir.join("redo"), rel) {
                return Src::File(p);
            }
        }
        if matches!(self.state.as_str(), "accepted" | "reverted") {
            if let Some(c) = &self.commit {
                return Src::Git { commit: c.clone(), rel: rel.to_owned() };
            }
        }
        Src::None
    }

    /// Every file of the change, in the journal's order; else what the sides keep.
    fn files(&self, project: &Path) -> Vec<(String, String)> {
        if !self.changes.is_empty() {
            return self.changes.clone();
        }
        // Without a journal list, the files the change replaced or deleted.
        let mut names = list(project, &self.dir.join("original"));
        names.sort();
        names.dedup();
        names.into_iter().map(|n| {
            let c = self.change_of(project, &n);
            (n, c)
        }).collect()
    }
}

/// Files under `side`, relative to it (links never followed).
fn list(project: &Path, side: &Path) -> Vec<String> {
    let Ok(root) = side.canonicalize() else { return Vec::new() };
    if !root.starts_with(project) {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut todo = vec![root.clone()];
    while let Some(folder) = todo.pop() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            if kind.is_symlink() {
                continue;
            }
            if kind.is_dir() {
                todo.push(entry.path());
            } else if kind.is_file() {
                if let Ok(rel) = entry.path().strip_prefix(&root) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
                if out.len() >= 5000 {
                    return out;
                }
            }
        }
    }
    out
}

/// The bytes of a side, at most `limit` (None: missing or bigger).
fn read(project: &Path, src: &Src, limit: usize) -> Option<Vec<u8>> {
    match src {
        Src::None => None,
        Src::File(p) => {
            use std::io::Read;
            // Never more than `limit` (and one byte to tell), even if the file grew since.
            let mut bytes = Vec::new();
            std::fs::File::open(p).ok()?.take(limit as u64 + 1).read_to_end(&mut bytes).ok()?;
            (bytes.len() <= limit).then_some(bytes)
        }
        Src::Git { commit, rel } => {
            // The blob's size first: a big one is never read into memory.
            let object = format!("{commit}:{rel}");
            let size: u64 = String::from_utf8(git(project, &["cat-file", "-s", &object])?).ok()?.trim().parse().ok()?;
            if size > limit as u64 {
                return None;
            }
            let out = git(project, &["cat-file", "blob", &object])?;
            (out.len() <= limit).then_some(out)
        }
    }
}

fn git(project: &Path, args: &[&str]) -> Option<Vec<u8>> {
    let out = Command::new("git")
        .arg("-C")
        .arg(project)
        .args(args)
        .env("GIT_OPTIONAL_LOCKS", "0")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
        .ok()?;
    out.status.success().then_some(out.stdout)
}

/// Whether bytes read as text: UTF-8 with no NUL near the start.
fn texty(bytes: &[u8]) -> bool {
    !bytes[..bytes.len().min(8192)].contains(&0) && std::str::from_utf8(bytes).is_ok()
}

/// A side as a file the webview can load: on disk as it is, or a commit's copy
/// written to the app cache (with a glTF's own relative files beside it).
fn materialize(project: &Path, src: &Src) -> Option<String> {
    match src {
        Src::None => None,
        Src::File(p) => Some(p.to_string_lossy().into_owned()),
        Src::Git { commit, rel } => {
            let folder = crate::cache::dir()?.join("diff").join(commit.replace('^', "-parent"));
            let out = write_blob(project, commit, rel, &folder)?;
            if rel.to_ascii_lowercase().ends_with(".gltf") {
                if let Ok(doc) = serde_json::from_slice::<Value>(&std::fs::read(&out).unwrap_or_default()) {
                    let base = rel.rsplit_once('/').map(|(d, _)| format!("{d}/")).unwrap_or_default();
                    for key in ["buffers", "images"] {
                        for item in doc.get(key).and_then(Value::as_array).into_iter().flatten() {
                            let Some(uri) = item.get("uri").and_then(Value::as_str) else { continue };
                            if uri.starts_with("data:") {
                                continue;
                            }
                            if let Some(dep) = safe_rel(&format!("{base}{uri}")) {
                                let _ = write_blob(project, commit, &dep, &folder);
                            }
                        }
                    }
                }
            }
            Some(out.to_string_lossy().into_owned())
        }
    }
}

fn write_blob(project: &Path, commit: &str, rel: &str, folder: &Path) -> Option<PathBuf> {
    let out = folder.join(rel);
    if out.is_file() {
        return Some(out);
    }
    let bytes = git(project, &["cat-file", "blob", &format!("{commit}:{rel}")])?;
    std::fs::create_dir_all(out.parent()?).ok()?;
    let tmp = out.with_extension("joinery-tmp");
    std::fs::write(&tmp, bytes).ok()?;
    std::fs::rename(&tmp, &out).ok()?;
    Some(out)
}

/// The lines of a text, without their line ends.
fn lines(text: &str) -> Vec<&str> {
    if text.is_empty() {
        return Vec::new();
    }
    let body = text.strip_suffix('\n').unwrap_or(text);
    body.split('\n').map(|l| l.strip_suffix('\r').unwrap_or(l)).collect()
}

/// Tokens of a line for word diffs: runs of word characters, runs of spaces, or one other character,
/// with their UTF-16 start and end.
fn tokens(line: &str) -> Vec<(&str, u32, u32)> {
    #[derive(PartialEq, Clone, Copy)]
    enum C {
        Word,
        Space,
        Other,
    }
    let class = |c: char| if c.is_alphanumeric() || c == '_' { C::Word } else if c.is_whitespace() { C::Space } else { C::Other };
    let mut out = Vec::new();
    let mut start_b = 0usize;
    let mut start_u = 0u32;
    let mut unit = 0u32;
    let mut prev: Option<C> = None;
    for (b, ch) in line.char_indices() {
        let c = class(ch);
        if let Some(p) = prev {
            if p != c || c == C::Other {
                out.push((&line[start_b..b], start_u, unit));
                start_b = b;
                start_u = unit;
            }
        }
        prev = Some(c);
        unit += ch.len_utf16() as u32;
    }
    if prev.is_some() {
        out.push((&line[start_b..], start_u, unit));
    }
    out
}

/// The changed word ranges of a removed line and the line that replaced it.
pub fn word_ranges(old: &str, new: &str) -> (Vec<[u32; 2]>, Vec<[u32; 2]>) {
    let a = tokens(old);
    let b = tokens(new);
    let a_len = a.last().map_or(0, |t| t.2) as usize;
    let b_len = b.last().map_or(0, |t| t.2) as usize;
    if a_len > MAX_WORD_LINE || b_len > MAX_WORD_LINE {
        return (Vec::new(), Vec::new());
    }
    let at: Vec<&str> = a.iter().map(|t| t.0).collect();
    let bt: Vec<&str> = b.iter().map(|t| t.0).collect();
    let mut ra: Vec<[u32; 2]> = Vec::new();
    let mut rb: Vec<[u32; 2]> = Vec::new();
    let push = |out: &mut Vec<[u32; 2]>, toks: &[(&str, u32, u32)], r: std::ops::Range<usize>| {
        if r.is_empty() {
            return;
        }
        let (s, e) = (toks[r.start].1, toks[r.end - 1].2);
        match out.last_mut() {
            Some(last) if last[1] >= s => last[1] = last[1].max(e),
            _ => out.push([s, e]),
        }
    };
    for op in capture_diff_slices(Algorithm::Myers, &at, &bt) {
        let (tag, o, n) = op.as_tag_tuple();
        if tag != DiffTag::Equal {
            push(&mut ra, &a, o);
            push(&mut rb, &b, n);
        }
    }
    let share = |r: &[[u32; 2]], len: usize| if len == 0 { 1.0 } else { r.iter().map(|x| f64::from(x[1] - x[0])).sum::<f64>() / len as f64 };
    if share(&ra, a_len) > WORD_SHARE && share(&rb, b_len) > WORD_SHARE {
        return (Vec::new(), Vec::new());
    }
    (ra, rb)
}

/// The line diff of two texts: every row, the hunks to show, and the counts.
pub fn text_diff(old: &str, new: &str) -> TextDiff {
    let a = lines(old);
    let b = lines(new);
    let deadline = Instant::now() + Duration::from_secs(3);
    let ops = capture_diff_slices_deadline(Algorithm::Myers, &a, &b, Some(deadline));
    let mut rows: Vec<Row> = Vec::with_capacity(a.len().max(b.len()) + 8);
    let mut added = 0u32;
    let mut removed = 0u32;
    // Removed and added lines of one run of changes, paired for word ranges.
    let mut dels: Vec<usize> = Vec::new();
    let mut adds: Vec<usize> = Vec::new();
    let mut pending: Vec<Row> = Vec::new();
    let flush = |rows: &mut Vec<Row>, pending: &mut Vec<Row>, dels: &mut Vec<usize>, adds: &mut Vec<usize>| {
        let mut d: Vec<Row> = Vec::new();
        let mut ad: Vec<Row> = Vec::new();
        for r in pending.drain(..) {
            if r.k == "d" {
                d.push(r);
            } else {
                ad.push(r);
            }
        }
        for i in 0..d.len().min(ad.len()) {
            let (wa, wb) = word_ranges(&d[i].s, &ad[i].s);
            d[i].w = wa;
            ad[i].w = wb;
        }
        rows.extend(d);
        rows.extend(ad);
        dels.clear();
        adds.clear();
    };
    for op in ops {
        let (tag, o, n) = op.as_tag_tuple();
        match tag {
            DiffTag::Equal => {
                flush(&mut rows, &mut pending, &mut dels, &mut adds);
                for (i, j) in o.zip(n) {
                    rows.push(Row { k: "c", o: Some(i as u32 + 1), n: Some(j as u32 + 1), s: a[i].to_owned(), w: Vec::new() });
                }
            }
            _ => {
                for i in o {
                    removed += 1;
                    dels.push(i);
                    pending.push(Row { k: "d", o: Some(i as u32 + 1), n: None, s: a[i].to_owned(), w: Vec::new() });
                }
                for j in n {
                    added += 1;
                    adds.push(j);
                    pending.push(Row { k: "a", o: None, n: Some(j as u32 + 1), s: b[j].to_owned(), w: Vec::new() });
                }
            }
        }
    }
    flush(&mut rows, &mut pending, &mut dels, &mut adds);
    let hunks = hunks(&rows, CONTEXT);
    TextDiff { rows, hunks, added, removed }
}

/// Row ranges around every changed row, `context` rows either side, merged where they touch.
pub fn hunks(rows: &[Row], context: usize) -> Vec<[u32; 2]> {
    let mut out: Vec<[u32; 2]> = Vec::new();
    for (i, r) in rows.iter().enumerate() {
        if r.k == "c" {
            continue;
        }
        let s = i.saturating_sub(context) as u32;
        let e = (i + context + 1).min(rows.len()) as u32;
        match out.last_mut() {
            Some(last) if last[1] >= s => last[1] = last[1].max(e),
            _ => out.push([s, e]),
        }
    }
    out
}

/// Added and removed line counts only (no rows kept).
fn counts(old: &str, new: &str) -> (u32, u32) {
    let a = lines(old);
    let b = lines(new);
    let deadline = Instant::now() + Duration::from_secs(1);
    let mut added = 0;
    let mut removed = 0;
    for op in capture_diff_slices_deadline(Algorithm::Myers, &a, &b, Some(deadline)) {
        let (tag, o, n) = op.as_tag_tuple();
        if tag != DiffTag::Equal {
            removed += o.len() as u32;
            added += n.len() as u32;
        }
    }
    (added, removed)
}

fn decode(bytes: Option<Vec<u8>>) -> Option<Option<String>> {
    match bytes {
        None => Some(None),
        Some(b) if texty(&b) => Some(Some(String::from_utf8(b).unwrap_or_default())),
        Some(_) => None,
    }
}

pub fn change_files_in(project: &Path, transaction_id: &str) -> ChangeFiles {
    let Some(tx) = load_tx(project, transaction_id) else { return ChangeFiles::default() };
    let mut files = Vec::new();
    for (i, (path, change)) in tx.files(project).into_iter().enumerate() {
        let Some(rel) = safe_rel(&path) else { continue };
        let mut kind = kind_of(&rel);
        let mut counted = (None, None);
        if i < MAX_COUNTED && matches!(kind, Kind::Text | Kind::Binary) {
            let before = read(project, &tx.before(project, &rel, &change), MAX_COUNT_BYTES);
            let after = read(project, &tx.after(project, &rel, &change), MAX_COUNT_BYTES);
            if let (Some(b), Some(a)) = (decode(before), decode(after)) {
                if b.is_some() || a.is_some() {
                    kind = Kind::Text;
                    let (ad, rm) = counts(b.as_deref().unwrap_or(""), a.as_deref().unwrap_or(""));
                    counted = (Some(ad), Some(rm));
                }
            }
        }
        files.push(ChangeFile { path: rel, change, kind, added: counted.0, removed: counted.1 });
    }
    ChangeFiles { pending: tx.pending(), state: tx.state, files }
}

pub fn file_diff_in(project: &Path, transaction_id: &str, path: &str) -> Result<FileDiff, AppError> {
    let rel = safe_rel(path).ok_or_else(|| AppError::Project(format!("{path} isn't a file in the project.")))?;
    let tx = load_tx(project, transaction_id).ok_or_else(|| AppError::Project("That change isn't kept any more.".into()))?;
    let change = tx.change_of(project, &rel);
    let before = tx.before(project, &rel, &change);
    let after = tx.after(project, &rel, &change);
    let mut out = FileDiff { path: rel.clone(), change: change.clone(), kind: Some(kind_of(&rel)), state: tx.state.clone(), pending: tx.pending(), ..Default::default() };
    if before == Src::None && after == Src::None {
        out.note = "Neither side of this file is kept any more.".into();
        return Ok(out);
    }
    if after == Src::None && change != "deleted" {
        out.note = if tx.pending() { "The change's new file isn't there.".into() } else { "Only the Before is kept: the change's own files were cleared when it was decided.".into() };
    }
    match out.kind {
        Some(Kind::Text | Kind::Binary) => {
            let b = read(project, &before, MAX_TEXT_BYTES);
            let a = read(project, &after, MAX_TEXT_BYTES);
            let too_big = (before != Src::None && b.is_none()) || (after != Src::None && a.is_none());
            match (decode(b), decode(a)) {
                (Some(b), Some(a)) if !too_big => {
                    let (bs, as_) = (b.unwrap_or_default(), a.unwrap_or_default());
                    if lines(&bs).len() > MAX_LINES || lines(&as_).len() > MAX_LINES {
                        out.note = "This file is too long to compare line by line.".into();
                    } else {
                        out.kind = Some(Kind::Text);
                        out.text = Some(text_diff(&bs, &as_));
                    }
                }
                _ if too_big => out.note = "This file is too big to compare line by line.".into(),
                _ => {
                    out.kind = Some(Kind::Binary);
                    if out.note.is_empty() {
                        out.note = "A binary file: open it in its tool to compare.".into();
                    }
                }
            }
        }
        _ => {
            out.before = materialize(project, &before);
            out.after = materialize(project, &after);
        }
    }
    Ok(out)
}

/// A change's files with their line counts, inside the project only.
#[tauri::command]
pub async fn change_files(project: String, transaction_id: String) -> Result<ChangeFiles, AppError> {
    let dir = resolve_project(&project)?;
    tokio::task::spawn_blocking(move || change_files_in(&dir, &transaction_id))
        .await
        .map_err(|e| AppError::Project(e.to_string()))
}

/// One file's diff: lines with word ranges, or the paths of its two sides.
#[tauri::command]
pub async fn file_diff(project: String, transaction_id: String, path: String) -> Result<FileDiff, AppError> {
    let dir = resolve_project(&project)?;
    tokio::task::spawn_blocking(move || file_diff_in(&dir, &transaction_id, &path))
        .await
        .map_err(|e| AppError::Project(e.to_string()))?
}

#[cfg(test)]
#[path = "fuzz/diff.rs"]
mod fuzz;

#[cfg(test)]
mod tests {
    use super::*;

    const ID: &str = "0123456789abcdef0123456789abcdef";

    fn project() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("project.godot"), "").unwrap();
        d
    }

    fn put(dir: &Path, rel: &str, body: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, body).unwrap();
    }

    fn tx_dir() -> String {
        format!(".joinery/transactions/{ID}")
    }

    fn journal(d: &Path, state: &str, changes: &[(&str, &str)]) {
        let changes: Vec<Value> = changes.iter().map(|(p, c)| serde_json::json!({"path": p, "change": c, "before": "x", "after": "y"})).collect();
        put(d, &format!("{}/journal.json", tx_dir()), &serde_json::json!({"state": state, "changes": changes}).to_string());
    }

    fn canon(d: &tempfile::TempDir) -> PathBuf {
        d.path().canonicalize().unwrap()
    }

    #[test]
    fn hunks_fold_unchanged_lines_with_context() {
        let old: String = (1..=20).map(|i| format!("line {i}\n")).collect();
        let new = old.replace("line 10\n", "line ten\n");
        let d = text_diff(&old, &new);
        assert_eq!((d.added, d.removed), (1, 1));
        assert_eq!(d.rows.len(), 21);
        // Rows 0..9 same, 9 removed, 10 added, then same: context 3 either side.
        assert_eq!(d.rows[9].k, "d");
        assert_eq!(d.rows[10].k, "a");
        assert_eq!(d.hunks, vec![[6, 14]]);
        assert_eq!(d.rows[9].o, Some(10));
        assert_eq!(d.rows[10].n, Some(10));
        assert_eq!(d.rows[11].o, Some(11));
        assert_eq!(d.rows[11].n, Some(11));
    }

    #[test]
    fn separate_changes_make_separate_hunks_and_close_ones_merge() {
        let old: String = (1..=40).map(|i| format!("{i}\n")).collect();
        let new = old.replace("\n5\n", "\nfive\n").replace("\n30\n", "\nthirty\n").replace("\n33\n", "\nthirty-three\n");
        let d = text_diff(&old, &new);
        assert_eq!(d.hunks.len(), 2);
        assert_eq!((d.added, d.removed), (3, 3));
    }

    #[test]
    fn word_ranges_mark_only_the_changed_words() {
        let (a, b) = word_ranges("var speed := 4.0", "var speed := 6.5");
        // "4" "." "0" → "6" "." "5": the dot is unchanged.
        assert_eq!(a, vec![[13, 14], [15, 16]]);
        assert_eq!(b, vec![[13, 14], [15, 16]]);
        let (a, b) = word_ranges("func jump():", "func leap():");
        assert_eq!(a, vec![[5, 9]]);
        assert_eq!(b, vec![[5, 9]]);
        // A wholly different line has no word ranges: the line itself is the change.
        assert_eq!(word_ranges("abc def", "xyz uvw"), (Vec::new(), Vec::new()));
        // UTF-16 offsets, as JavaScript counts them.
        let (_, b) = word_ranges("say \"hi\"", "say \"héllo😀\"");
        assert_eq!(b, vec![[5, 12]]);
    }

    #[test]
    fn a_changed_line_pairs_with_its_replacement_for_words() {
        let d = text_diff("a\nvar hp = 10\nb\n", "a\nvar hp = 12\nb\n");
        assert_eq!(d.rows[1].w, vec![[9, 11]]);
        assert_eq!(d.rows[2].w, vec![[9, 11]]);
    }

    #[test]
    fn crlf_and_missing_final_newline_are_the_same_lines() {
        let d = text_diff("a\r\nb\r\n", "a\nb");
        assert_eq!((d.added, d.removed), (0, 0));
        assert!(d.hunks.is_empty());
        assert!(lines("").is_empty());
        assert_eq!(lines("\n"), vec![""]);
    }

    #[test]
    fn a_pending_change_diffs_original_against_stage() {
        let d = project();
        let t = tx_dir();
        journal(d.path(), "review", &[("game/player.gd", "modified"), ("game/new.gd", "created"), ("game/old.gd", "deleted")]);
        put(d.path(), &format!("{t}/original/game/player.gd"), "extends Node\nvar speed = 4\n");
        put(d.path(), &format!("{t}/stage/game/player.gd"), "extends Node\nvar speed = 6\nfunc go():\n\tpass\n");
        put(d.path(), &format!("{t}/stage/game/new.gd"), "extends Node\n");
        put(d.path(), &format!("{t}/original/game/old.gd"), "a\nb\n");
        let files = change_files_in(&canon(&d), ID);
        assert!(files.pending);
        assert_eq!(files.files.len(), 3);
        assert_eq!(files.files[0], ChangeFile { path: "game/player.gd".into(), change: "modified".into(), kind: Kind::Text, added: Some(3), removed: Some(1) });
        assert_eq!((files.files[1].added, files.files[1].removed), (Some(1), Some(0)));
        assert_eq!((files.files[2].added, files.files[2].removed), (Some(0), Some(2)));

        let diff = file_diff_in(&canon(&d), ID, "game/player.gd").unwrap();
        let text = diff.text.unwrap();
        assert_eq!(diff.kind, Some(Kind::Text));
        assert!(diff.pending);
        assert_eq!((text.added, text.removed), (3, 1));
    }

    #[test]
    fn a_new_file_is_all_added_and_a_deleted_file_all_removed() {
        let d = project();
        let t = tx_dir();
        journal(d.path(), "review", &[]);
        // No journal changes: a file in stage only is new.
        put(d.path(), &format!("{t}/stage/game/new.gd"), "one\ntwo\n");
        let diff = file_diff_in(&canon(&d), ID, "game/new.gd").unwrap();
        assert_eq!(diff.change, "created");
        let text = diff.text.unwrap();
        assert!(text.rows.iter().all(|r| r.k == "a"));
        assert_eq!(text.hunks, vec![[0, 2]]);

        journal(d.path(), "review", &[("game/gone.gd", "deleted")]);
        put(d.path(), &format!("{t}/original/game/gone.gd"), "x\ny\nz\n");
        let diff = file_diff_in(&canon(&d), ID, "game/gone.gd").unwrap();
        assert_eq!(diff.change, "deleted");
        let text = diff.text.unwrap();
        assert_eq!((text.added, text.removed), (0, 3));
        assert!(text.rows.iter().all(|r| r.k == "d"));
    }

    #[test]
    fn media_sides_are_paths_and_a_discarded_change_keeps_only_its_before() {
        let d = project();
        let t = tx_dir();
        journal(d.path(), "review", &[("art/a.png", "modified")]);
        put(d.path(), &format!("{t}/original/art/a.png"), "old");
        put(d.path(), &format!("{t}/stage/art/a.png"), "new");
        let diff = file_diff_in(&canon(&d), ID, "art/a.png").unwrap();
        assert_eq!(diff.kind, Some(Kind::Image));
        assert!(diff.before.unwrap().ends_with("original/art/a.png"));
        assert!(diff.after.unwrap().ends_with("stage/art/a.png"));

        journal(d.path(), "rejected", &[("art/a.png", "modified")]);
        std::fs::remove_dir_all(d.path().join(format!("{t}/stage"))).unwrap();
        let diff = file_diff_in(&canon(&d), ID, "art/a.png").unwrap();
        assert!(!diff.pending);
        assert!(diff.before.is_some());
        assert!(diff.after.is_none());
        assert!(diff.note.contains("Only the Before"));
    }

    #[test]
    fn binary_files_are_not_diffed_as_text() {
        let d = project();
        let t = tx_dir();
        journal(d.path(), "review", &[("art/x.blend", "modified")]);
        std::fs::create_dir_all(d.path().join(format!("{t}/original/art"))).unwrap();
        std::fs::create_dir_all(d.path().join(format!("{t}/stage/art"))).unwrap();
        std::fs::write(d.path().join(format!("{t}/original/art/x.blend")), [0u8, 1, 2]).unwrap();
        std::fs::write(d.path().join(format!("{t}/stage/art/x.blend")), [0u8, 1, 3]).unwrap();
        let diff = file_diff_in(&canon(&d), ID, "art/x.blend").unwrap();
        assert_eq!(diff.kind, Some(Kind::Binary));
        assert!(diff.text.is_none());
        let files = change_files_in(&canon(&d), ID);
        assert_eq!(files.files[0].added, None);
    }

    #[test]
    fn names_that_leave_the_project_are_refused() {
        assert_eq!(safe_rel("../etc/passwd"), None);
        assert_eq!(safe_rel("/etc/passwd"), None);
        assert_eq!(safe_rel("a/../../b"), None);
        assert_eq!(safe_rel("C:/x"), None);
        assert_eq!(safe_rel("file:///x"), None);
        assert_eq!(safe_rel("res://art/x.png").as_deref(), Some("art/x.png"));
        assert_eq!(safe_rel("res:/art/x.png").as_deref(), Some("art/x.png"));
        assert_eq!(safe_rel("./a//b.gd").as_deref(), Some("a/b.gd"));
        let d = project();
        journal(d.path(), "review", &[]);
        assert!(file_diff_in(&canon(&d), ID, "../../etc/passwd").is_err());
        assert!(file_diff_in(&canon(&d), "../..", "a.gd").is_err());
        assert_eq!(change_files_in(&canon(&d), "nothere"), ChangeFiles::default());
    }

    #[cfg(unix)]
    #[test]
    fn links_out_of_a_side_are_never_followed() {
        let d = project();
        let outside = tempfile::tempdir().unwrap();
        put(outside.path(), "secret.gd", "token = 1\n");
        let t = tx_dir();
        journal(d.path(), "review", &[("game/leak.gd", "modified")]);
        std::fs::create_dir_all(d.path().join(format!("{t}/stage/game"))).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.gd"), d.path().join(format!("{t}/stage/game/leak.gd"))).unwrap();
        std::os::unix::fs::symlink(outside.path(), d.path().join(format!("{t}/original"))).unwrap();
        let diff = file_diff_in(&canon(&d), ID, "game/leak.gd").unwrap();
        assert!(diff.text.is_none());
        assert!(diff.note.contains("Neither side"));
    }

    #[test]
    fn an_accepted_change_reads_its_commit_and_its_parent() {
        let d = project();
        let p = canon(&d);
        let run = |args: &[&str]| {
            let ok = Command::new("git").arg("-C").arg(&p).args(args).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@t").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@t").output().unwrap();
            assert!(ok.status.success(), "{}", String::from_utf8_lossy(&ok.stderr));
            String::from_utf8(ok.stdout).unwrap()
        };
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        run(&["init", "-q"]);
        put(&p, "game/a.gd", "one\ntwo\n");
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "first"]);
        put(&p, "game/a.gd", "one\nTWO\nthree\n");
        run(&["add", "."]);
        run(&["commit", "-q", "-m", "second"]);
        let commit = run(&["rev-parse", "HEAD"]).trim().to_owned();
        put(&p, &format!("{}/journal.json", tx_dir()), &serde_json::json!({"state": "accepted", "changes": [{"path": "game/a.gd", "change": "modified"}], "timeline": {"commit": commit}}).to_string());
        let diff = file_diff_in(&p, ID, "game/a.gd").unwrap();
        assert!(!diff.pending);
        let text = diff.text.unwrap();
        assert_eq!((text.added, text.removed), (2, 1));
        let files = change_files_in(&p, ID);
        assert_eq!(files.files[0].added, Some(2));
    }

    #[test]
    fn a_side_is_read_up_to_its_limit_only() {
        let d = project();
        let p = canon(&d);
        put(&p, "big.gd", "0123456789");
        assert_eq!(read(&p, &Src::File(p.join("big.gd")), 10).as_deref(), Some(&b"0123456789"[..]));
        assert_eq!(read(&p, &Src::File(p.join("big.gd")), 9), None);
        if Command::new("git").arg("--version").output().is_err() {
            return;
        }
        let run = |args: &[&str]| {
            let ok = Command::new("git").arg("-C").arg(&p).args(args).env("GIT_AUTHOR_NAME", "t").env("GIT_AUTHOR_EMAIL", "t@t").env("GIT_COMMITTER_NAME", "t").env("GIT_COMMITTER_EMAIL", "t@t").output().unwrap();
            assert!(ok.status.success(), "{}", String::from_utf8_lossy(&ok.stderr));
            String::from_utf8(ok.stdout).unwrap()
        };
        run(&["init", "-q"]);
        run(&["add", "big.gd"]);
        run(&["commit", "-q", "-m", "big"]);
        let commit = run(&["rev-parse", "HEAD"]).trim().to_owned();
        let blob = Src::Git { commit, rel: "big.gd".into() };
        assert_eq!(read(&p, &blob, 10).as_deref(), Some(&b"0123456789"[..]));
        assert_eq!(read(&p, &blob, 9), None);
    }

    #[test]
    fn kinds_by_extension() {
        assert_eq!(kind_of("a/b.GD"), Kind::Text);
        assert_eq!(kind_of("a.tscn"), Kind::Text);
        assert_eq!(kind_of("a.png"), Kind::Image);
        assert_eq!(kind_of("a.glb"), Kind::Model);
        assert_eq!(kind_of("a.ogg"), Kind::Audio);
        assert_eq!(kind_of("a.blend"), Kind::Binary);
    }
}
