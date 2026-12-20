//! The Files view: the project's file list, full-text search over it, reading a
//! file for the editor, reveal / open-with-the-system for one file, and saving
//! the user's own edit. Nothing here writes to the project itself: a save is
//! `joinery edit save` (joinery/user_edit.py), the user's edit recorded as an
//! accepted change, so it lands on the Timeline and reverts like any other.
//!
//! The list is what git sees (`git ls-files --cached --others --exclude-standard`,
//! so .gitignore applies), with a walk of the folder as the fallback outside git.
//! `.godot/` and `.joinery/` are left out unless `show` names them.
//!
//! Search is ripgrep-style: every listed text file (no NUL in its first 8 KB, valid
//! UTF-8, under 2 MB) is read once and scanned for the words (a substring search,
//! ASCII case-insensitive) or for a regular expression; the files are split over the
//! machine's cores and the result is one batch in path order, capped at MAX_MATCHES
//! lines.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Instant;

use regex::{Regex, RegexBuilder};
use serde::Serialize;

use crate::commands::resolve_project;
use crate::error::AppError;

/// Folders the view hides by default (each has its own toggle).
pub const HIDDEN: [&str; 2] = [".godot", ".joinery"];
/// A search stops after this many matching lines.
pub const MAX_MATCHES: usize = 2000;
/// Files larger than this aren't searched (generated data, not sources).
const MAX_SEARCH_BYTES: u64 = 2_000_000;
/// A matching line is cut to this many characters.
const MAX_LINE_CHARS: usize = 400;

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct FileRow {
    pub path: String,
    pub size: u64,
}

/// The hidden folder a path is in, if any.
fn hidden_root(rel: &str) -> Option<&'static str> {
    HIDDEN.iter().copied().find(|h| rel == *h || rel.starts_with(&format!("{h}/")))
}

fn git_listing(dir: &Path) -> Option<Vec<String>> {
    let out = Command::new("git")
        .arg("-C")
        .arg(dir)
        .args(["ls-files", "-z", "--cached", "--others", "--exclude-standard"])
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).split('\0').filter(|p| !p.is_empty()).map(str::to_owned).collect())
}

/// Every file under `root` (relative to `dir`), skipping `.git`.
fn walk(dir: &Path, root: &Path, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(root) else { return };
    for entry in entries.flatten() {
        let path = entry.path();
        if path.file_name().is_some_and(|n| n == ".git") {
            continue;
        }
        let Ok(kind) = entry.file_type() else { continue };
        if kind.is_dir() {
            walk(dir, &path, out);
        } else if kind.is_file() {
            if let Ok(rel) = path.strip_prefix(dir) {
                out.push(rel.to_string_lossy().replace('\\', "/"));
            }
        }
    }
}

/// The project's files: git's list (or a walk), without the hidden folders except
/// those in `show`, which are walked in full (they are ignored by git).
pub fn listing(dir: &Path, show: &[String]) -> Vec<FileRow> {
    let mut paths = git_listing(dir).unwrap_or_else(|| {
        let mut all = Vec::new();
        walk(dir, dir, &mut all);
        all
    });
    paths.retain(|p| hidden_root(p).is_none());
    for h in HIDDEN {
        if show.iter().any(|s| s.trim_start_matches('.') == h.trim_start_matches('.')) {
            walk(dir, &dir.join(h), &mut paths);
        }
    }
    paths.sort();
    paths.dedup();
    // Only files that resolve inside the project: a link out of it is never listed,
    // so never searched (and nothing is listed when the root can't be resolved).
    let Ok(root) = dir.canonicalize() else { return Vec::new() };
    paths
        .into_iter()
        .filter_map(|path| {
            let full = dir.join(&path);
            if !std::fs::canonicalize(&full).ok()?.starts_with(&root) {
                return None;
            }
            let meta = std::fs::metadata(&full).ok()?;
            meta.is_file().then_some(FileRow { size: meta.len(), path })
        })
        .collect()
}

/// The project's files, sorted, with their sizes. `show` names hidden folders to
/// include (".godot", ".joinery").
#[tauri::command]
pub async fn files_list(project: String, show: Vec<String>) -> Result<Vec<FileRow>, AppError> {
    let dir = resolve_project(&project)?;
    Ok(tokio::task::spawn_blocking(move || listing(&dir, &show)).await.unwrap_or_default())
}

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct Match {
    pub path: String,
    /// 1-based.
    pub line: usize,
    /// Character column of the first hit in `text`, 0-based.
    pub col: usize,
    /// Characters in the hit (the words, or what the pattern matched).
    pub len: usize,
    pub text: String,
}

#[derive(Debug, Serialize, Default)]
pub struct SearchResult {
    pub matches: Vec<Match>,
    pub files_searched: usize,
    /// Files with at least one match.
    pub files_matched: usize,
    /// Stopped at MAX_MATCHES.
    pub truncated: bool,
    pub elapsed_ms: u64,
    /// Why a regular expression didn't compile; no files are searched then.
    pub error: Option<String>,
}

fn wanted(path: &str, exts: &[String]) -> bool {
    if exts.is_empty() {
        return true;
    }
    let ext = Path::new(path).extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    exts.iter().any(|e| e.trim_start_matches('.').eq_ignore_ascii_case(&ext))
}

/// What a search looks for: the words as typed (ASCII case-insensitive), or a
/// regular expression (case-insensitive too; `(?-i)` makes it exact).
pub enum Query {
    Literal(String),
    Regex(Regex),
}

impl Query {
    fn new(query: &str, regex: bool) -> Result<Self, String> {
        if !regex {
            return Ok(Self::Literal(query.to_ascii_lowercase()));
        }
        RegexBuilder::new(query).case_insensitive(true).build().map(Self::Regex).map_err(|e| {
            // The error's last line is the reason ("error: repetition operator missing
            // expression"); the lines above it are the pattern with a caret.
            let text = e.to_string();
            let last = text.lines().last().unwrap_or("invalid pattern").trim();
            last.strip_prefix("error: ").unwrap_or(last).to_owned()
        })
    }

    /// Each hit in `text` as (start, end) bytes, in order; `f` stops the walk with false.
    fn each(&self, text: &str, mut f: impl FnMut(usize, usize) -> bool) {
        match self {
            Self::Literal(needle) => {
                for (pos, _) in text.to_ascii_lowercase().match_indices(needle) {
                    if !f(pos, pos + needle.len()) {
                        break;
                    }
                }
            }
            Self::Regex(re) => {
                for m in re.find_iter(text) {
                    if !f(m.start(), m.end()) {
                        break;
                    }
                }
            }
        }
    }
}

/// The matching lines of one file's text, at most `cap` of them.
fn scan(path: &str, text: &str, query: &Query, cap: usize) -> Vec<Match> {
    let mut out = Vec::new();
    let mut line = 1;
    let mut counted = 0; // bytes of `text` whose newlines are in `line`
    let mut next_line_start = 0;
    query.each(text, |pos, hit_end| {
        if pos < next_line_start {
            return true; // another hit on a line already listed
        }
        line += text.as_bytes()[counted..pos].iter().filter(|b| **b == b'\n').count();
        counted = pos;
        let start = text[..pos].rfind('\n').map_or(0, |i| i + 1);
        let end = text[pos..].find('\n').map_or(text.len(), |i| pos + i);
        next_line_start = end + 1;
        let body = text[start..end].trim_end_matches('\r');
        // The hit as far as the shown line goes (a CRLF file's `\r` isn't shown).
        let body_end = start + body.len();
        let shown = pos.min(body_end);
        out.push(Match {
            path: path.to_owned(),
            line,
            col: text[start..pos].chars().count(),
            len: text[shown..hit_end.clamp(shown, body_end)].chars().count(),
            text: body.chars().take(MAX_LINE_CHARS).collect(),
        });
        out.len() < cap
    });
    out
}

/// One file's matches, or None when it isn't searchable text.
fn search_file(dir: &Path, root: &Path, row: &FileRow, query: &Query) -> Option<Vec<Match>> {
    if row.size > MAX_SEARCH_BYTES {
        return None;
    }
    // Checked again here (the link may have changed since the listing), and the
    // resolved path is the one read.
    let full = std::fs::canonicalize(dir.join(&row.path)).ok()?;
    if !full.starts_with(root) {
        return None;
    }
    // Never more than the cap, even if the file grew since it was listed.
    let bytes = read_prefix(&full, MAX_SEARCH_BYTES as usize + 1).ok()?;
    if bytes.len() as u64 > MAX_SEARCH_BYTES {
        return None;
    }
    // Binary files (a NUL in the first 8 KB) are skipped, as ripgrep does.
    if bytes[..bytes.len().min(8192)].contains(&0) {
        return None;
    }
    let text = std::str::from_utf8(&bytes).ok()?;
    Some(scan(&row.path, text, query, MAX_MATCHES))
}

pub fn search(dir: &Path, word: &str, exts: &[String], regex: bool) -> SearchResult {
    let started = Instant::now();
    if word.trim().is_empty() {
        return SearchResult::default();
    }
    let query = match Query::new(word, regex) {
        Ok(query) => query,
        Err(error) => return SearchResult { error: Some(error), ..SearchResult::default() },
    };
    let Ok(root) = dir.canonicalize() else { return SearchResult::default() };
    let rows: Vec<FileRow> = listing(dir, &[]).into_iter().filter(|r| wanted(&r.path, exts)).collect();
    let threads = std::thread::available_parallelism().map_or(4, |n| n.get()).clamp(1, 16);
    let chunk = rows.len().div_ceil(threads).max(1);
    // Each worker takes a contiguous run of the sorted list, so joining them in
    // order keeps the result in path order.
    let parts: Vec<(usize, Vec<Match>)> = std::thread::scope(|s| {
        let root_ref = root.as_path();
        let handles: Vec<_> = rows
            .chunks(chunk)
            .map(|part| {
                let query = &query;
                s.spawn(move || {
                    let mut searched = 0;
                    let mut found = Vec::new();
                    for row in part {
                        if let Some(hits) = search_file(dir, root_ref, row, query) {
                            searched += 1;
                            found.extend(hits);
                            if found.len() >= MAX_MATCHES {
                                break;
                            }
                        }
                    }
                    (searched, found)
                })
            })
            .collect();
        handles.into_iter().map(|h| h.join().unwrap_or_default()).collect()
    });
    let mut result = SearchResult::default();
    for (searched, found) in parts {
        result.files_searched += searched;
        result.matches.extend(found);
    }
    if result.matches.len() > MAX_MATCHES {
        result.matches.truncate(MAX_MATCHES);
        result.truncated = true;
    } else if result.matches.len() == MAX_MATCHES {
        result.truncated = true;
    }
    result.files_matched = {
        let mut n = 0;
        let mut last: Option<&str> = None;
        for m in &result.matches {
            if last != Some(m.path.as_str()) {
                n += 1;
                last = Some(m.path.as_str());
            }
        }
        n
    };
    result.elapsed_ms = u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX);
    result
}

/// Lines containing `query` (ASCII case-insensitive, or a case-insensitive regular
/// expression when `regex`) in the project's text files with one of `exts` (all when
/// empty), in path order, capped at MAX_MATCHES.
#[tauri::command]
pub async fn files_search(project: String, query: String, exts: Vec<String>, regex: bool) -> Result<SearchResult, AppError> {
    let dir = resolve_project(&project)?;
    Ok(tokio::task::spawn_blocking(move || search(&dir, &query, &exts, regex)).await.unwrap_or_default())
}

/// A project file by its project path (`res://` allowed), never outside the project.
pub fn inside(dir: &Path, path: &str) -> Result<PathBuf, AppError> {
    let rel = path.trim_start_matches("res://");
    if rel.is_empty() || Path::new(rel).is_absolute() {
        return Err(AppError::Project(format!("{rel} isn't in the project.")));
    }
    let full = dir.join(rel).canonicalize().map_err(|_| AppError::Project(format!("{rel} isn't in the project.")))?;
    let root = dir.canonicalize().map_err(|e| AppError::Project(e.to_string()))?;
    if !full.starts_with(&root) {
        return Err(AppError::Project(format!("{rel} isn't in the project.")));
    }
    Ok(full)
}

/// Show `full` selected in Finder (the file manager).
pub(crate) fn reveal(full: &Path) -> Result<(), AppError> {
    spawn(&mut reveal_command(full))
}

fn spawn(cmd: &mut Command) -> Result<(), AppError> {
    cmd.spawn().map(|_| ()).map_err(|e| AppError::Project(e.to_string()))
}

/// The command that shows `full` selected in the file manager.
fn reveal_command(full: &Path) -> Command {
    if cfg!(target_os = "macos") {
        let mut c = Command::new("/usr/bin/open");
        c.arg("-R").arg(full);
        c
    } else if cfg!(target_os = "windows") {
        let mut c = Command::new("explorer");
        c.arg(format!("/select,{}", full.display()));
        c
    } else {
        let mut c = Command::new("xdg-open");
        c.arg(full.parent().unwrap_or(full));
        c
    }
}

/// The command that opens `full` in the system's default app for it.
fn open_command(full: &Path) -> Command {
    if cfg!(target_os = "macos") {
        let mut c = Command::new("/usr/bin/open");
        c.arg(full);
        c
    } else if cfg!(target_os = "windows") {
        let mut c = Command::new("cmd");
        c.args(["/C", "start", ""]).arg(full);
        c
    } else {
        let mut c = Command::new("xdg-open");
        c.arg(full);
        c
    }
}

/// Show the file selected in Finder (Explorer, the file manager). Inside the project only.
#[tauri::command]
pub fn files_reveal(project: String, path: String) -> Result<(), AppError> {
    let dir = resolve_project(&project)?;
    spawn(&mut reveal_command(&inside(&dir, &path)?))
}

/// Open the file with the system's default app for it (the user's own editor).
/// Inside the project only.
#[tauri::command]
pub fn files_open_external(project: String, path: String) -> Result<(), AppError> {
    let dir = resolve_project(&project)?;
    spawn(&mut open_command(&inside(&dir, &path)?))
}

// ---------- reading and saving one file for the editor ----------

/// The most the editor opens for editing; a bigger file is shown, read-only.
pub const MAX_EDIT_BYTES: usize = 8 * 1024 * 1024;
/// Maximum bytes read into a read-only preview when a file exceeds `MAX_EDIT_BYTES`
/// or isn't plain UTF-8 text.
const MAX_READONLY_PREVIEW_BYTES: usize = 400_000;

/// Read at most `limit` bytes from `full` without allocating for the full file size.
/// Only a regular file is opened: a FIFO or device in the project would block or never end.
fn read_prefix(full: &Path, limit: usize) -> Result<Vec<u8>, AppError> {
    regular(full)?;
    let file = std::fs::File::open(full).map_err(|e| AppError::Project(e.to_string()))?;
    let mut buf = Vec::new();
    file.take(limit as u64).read_to_end(&mut buf).map_err(|e| AppError::Project(e.to_string()))?;
    Ok(buf)
}

/// Err unless `full` is a regular file (a link is followed).
fn regular(full: &Path) -> Result<(), AppError> {
    let meta = std::fs::metadata(full).map_err(|e| AppError::Project(e.to_string()))?;
    if meta.is_file() {
        Ok(())
    } else {
        Err(AppError::Project(format!("{} isn't a file.", full.file_name().map_or_else(|| full.display().to_string(), |n| n.to_string_lossy().into_owned()))))
    }
}

/// A file as the editor opens it: its text, its hash (to tell on save whether it
/// changed on disk meanwhile), and whether the user may edit it.
#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct FileText {
    pub text: String,
    pub sha256: String,
    pub editable: bool,
    /// Why it is read-only ("" when editable).
    pub reason: String,
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    use sha2::{Digest, Sha256};
    hex::encode(Sha256::digest(bytes))
}

/// Why a project path isn't edited by hand ("" when it is): Joinery's and Godot's
/// own folders and the files they write (joinery/user_edit.py says the same).
pub fn read_only_reason(rel: &str) -> String {
    let first = rel.split('/').next().unwrap_or("");
    if [".git", ".godot", ".joinery", "__pycache__", ".pytest_cache", ".venv"].contains(&first) {
        return format!("{first}/ is Joinery's and Godot's own; it isn't edited by hand.");
    }
    let name = rel.rsplit('/').next().unwrap_or(rel);
    if name == "joinery.lock" || name.ends_with(".import") || name.ends_with(".uid") {
        return format!("{name} is written by Joinery or Godot; it isn't edited by hand.");
    }
    String::new()
}

fn too_big(full: &Path) -> Result<FileText, AppError> {
    let prefix = read_prefix(full, MAX_READONLY_PREVIEW_BYTES)?;
    let binary = prefix[..prefix.len().min(8192)].contains(&0);
    let text = String::from_utf8_lossy(&prefix).into_owned();
    let reason = if binary {
        "This file isn't plain text; it is shown, not edited.".to_owned()
    } else {
        "This file is too big to edit here.".to_owned()
    };
    Ok(FileText { text, sha256: String::new(), editable: false, reason })
}

pub fn read_for_edit(full: &Path, rel: &str) -> Result<FileText, AppError> {
    regular(full)?;
    let meta = std::fs::metadata(full).map_err(|e| AppError::Project(e.to_string()))?;
    if meta.len() > MAX_EDIT_BYTES as u64 {
        return too_big(full);
    }
    // Bounded even when the file grows after the size check.
    let bytes = read_prefix(full, MAX_EDIT_BYTES + 1)?;
    if bytes.len() > MAX_EDIT_BYTES {
        return too_big(full);
    }
    let sha256 = sha256_hex(&bytes);
    let binary = bytes[..bytes.len().min(8192)].contains(&0);
    let (text, mut reason) = match std::str::from_utf8(&bytes) {
        Ok(t) if !binary => (t.to_owned(), String::new()),
        _ => (
            String::from_utf8_lossy(&bytes[..bytes.len().min(MAX_READONLY_PREVIEW_BYTES)]).into_owned(),
            "This file isn't plain text; it is shown, not edited.".to_owned(),
        ),
    };
    if reason.is_empty() {
        reason = read_only_reason(rel);
    }
    Ok(FileText { text, sha256, editable: reason.is_empty(), reason })
}

/// A project file's whole text for the editor, with its hash and whether it may be edited.
#[tauri::command]
pub async fn files_read(project: String, path: String) -> Result<FileText, AppError> {
    let dir = resolve_project(&project)?;
    let rel = path.trim_start_matches("res://").to_owned();
    let full = inside(&dir, &rel)?;
    tokio::task::spawn_blocking(move || read_for_edit(&full, &rel))
        .await
        .map_err(|e| AppError::Project(e.to_string()))?
}

/// Save the user's edit: `joinery edit save`, the text on stdin, refused when the file
/// changed on disk since `base` (its hash when opened). The answer is the CLI's
/// (`transaction_id`, `summary`, `sha256`, `pending`), or `{conflict: true, sha256}`
/// with the file's hash on disk now.
#[tauri::command]
pub async fn files_save(project: String, path: String, text: String, base: String) -> Result<serde_json::Value, AppError> {
    save_as_user(project, path, text, base, String::new()).await
}

/// The user's own save of a text file (`joinery edit save`); `summary`, when given, is what
/// the Timeline calls it (the scene view's "You moved Grill along X in …").
pub async fn save_as_user(project: String, path: String, text: String, base: String, summary: String) -> Result<serde_json::Value, AppError> {
    let dir = resolve_project(&project)?;
    let rel = path.trim_start_matches("res://").to_owned();
    let full = inside(&dir, &rel)?;
    let reason = read_only_reason(&rel);
    if !reason.is_empty() {
        return Err(AppError::Project(reason));
    }
    regular(&full)?;
    let now = sha256_hex(&std::fs::read(&full).map_err(|e| AppError::Project(e.to_string()))?);
    if !base.is_empty() && now != base {
        return Ok(serde_json::json!({ "conflict": true, "sha256": now }));
    }
    let (repo, _) = crate::tools::repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    let mut args = vec!["edit", "save", "--project", &p, "--path", &rel, "--expect", &now];
    if !summary.is_empty() {
        args.extend(["--summary", summary.as_str()]);
    }
    match crate::cli::run_json_stdin(&repo, &args, Some(&text)).await {
        Err(AppError::Cli(message)) if message.contains("changed on disk") => {
            let now = std::fs::read(&full).map(|b| sha256_hex(&b)).unwrap_or_default();
            Ok(serde_json::json!({ "conflict": true, "sha256": now }))
        }
        other => other,
    }
}

/// Godot's check of a saved file (`joinery edit check`): `{checked, problems: [{line,
/// severity, message}], note}`. Never blocks a save; slow the first time (the worker).
#[tauri::command]
pub async fn files_check(project: String, path: String) -> Result<serde_json::Value, AppError> {
    let dir = resolve_project(&project)?;
    let rel = path.trim_start_matches("res://").to_owned();
    inside(&dir, &rel)?;
    let (repo, _) = crate::tools::repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    crate::cli::run_json(&repo, &["edit", "check", "--project", &p, "--path", &rel]).await
}

/// One line of `git blame` for the Files editor.
#[derive(Debug, Clone, Serialize)]
pub struct BlameLine {
    pub line: u32,
    pub commit: String,
    pub author: String,
    pub summary: String,
}

/// Inline Git blame for a project file (`git blame --porcelain -- <path>`).
#[tauri::command]
pub async fn files_git_blame(project: String, path: String) -> Result<Vec<BlameLine>, AppError> {
    let dir = resolve_project(&project)?;
    let rel = path.trim_start_matches("res://").to_owned();
    inside(&dir, &rel)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<Vec<BlameLine>, AppError> {
        let out = std::process::Command::new("git")
            .current_dir(&dir)
            .args(["blame", "--porcelain", "--", &rel])
            .output()
            .map_err(|e| AppError::Project(e.to_string()))?;
        if !out.status.success() {
            return Ok(Vec::new());
        }
        let text = String::from_utf8_lossy(&out.stdout);
        let mut commits: std::collections::HashMap<String, (String, String)> = std::collections::HashMap::new();
        let mut result = Vec::new();
        let mut cur_sha = String::new();
        let mut cur_line: u32 = 0;
        let mut cur_author = String::new();
        let mut cur_summary = String::new();
        for l in text.lines() {
            if l.starts_with('\t') {
                let (a, s) = commits
                    .entry(cur_sha.clone())
                    .or_insert_with(|| (cur_author.clone(), cur_summary.clone()));
                result.push(BlameLine {
                    line: cur_line,
                    commit: cur_sha.chars().take(8).collect(),
                    author: a.clone(),
                    summary: s.clone(),
                });
                cur_author.clear();
                cur_summary.clear();
            } else if let Some(rest) = l.strip_prefix("author ") {
                cur_author = rest.to_owned();
            } else if let Some(rest) = l.strip_prefix("summary ") {
                cur_summary = rest.to_owned();
            } else {
                let parts: Vec<&str> = l.split_whitespace().collect();
                if parts.len() >= 3 && parts[0].len() >= 8 && parts[0].chars().all(|c| c.is_ascii_hexdigit()) {
                    cur_sha = parts[0].to_owned();
                    cur_line = parts[2].parse().unwrap_or(0);
                }
            }
        }
        Ok(result)
    })
    .await
    .map_err(|e| AppError::Project(e.to_string()))?
}

/// Safe Git stash helper (`list`, `save`, `pop`) for the project workspace.
#[tauri::command]
pub async fn files_git_stash(project: String, action: String, message: Option<String>) -> Result<String, AppError> {
    let dir = resolve_project(&project)?;
    tauri::async_runtime::spawn_blocking(move || -> Result<String, AppError> {
        let mut cmd = std::process::Command::new("git");
        cmd.current_dir(&dir).arg("stash");
        match action.as_str() {
            "list" => {
                cmd.arg("list");
            }
            "save" => {
                cmd.arg("save");
                if let Some(m) = message.filter(|s| !s.trim().is_empty()) {
                    cmd.arg(m.trim());
                }
            }
            "pop" => {
                cmd.arg("pop");
            }
            _ => return Err(AppError::Project("Unsupported git stash action (use list, save, or pop).".into())),
        }
        let out = cmd.output().map_err(|e| AppError::Project(e.to_string()))?;
        if !out.status.success() {
            return Err(AppError::Project(String::from_utf8_lossy(&out.stderr).trim().to_owned()));
        }
        Ok(String::from_utf8_lossy(&out.stdout).to_string())
    })
    .await
    .map_err(|e| AppError::Project(e.to_string()))?
}

#[cfg(test)]
#[path = "fuzz/files.rs"]
mod fuzz;

#[cfg(test)]
mod tests {
    use super::*;

    fn write(dir: &Path, rel: &str, body: &[u8]) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, body).unwrap();
    }

    /// A small project in git, with an ignored folder and the two hidden ones.
    fn project() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        let dir = d.path();
        write(dir, "project.godot", b"config/name=\"T\"\n");
        write(dir, ".gitignore", b".godot/\nout/\n.joinery/*\n!.joinery/game-manifest.json\n");
        write(dir, "game/player.gd", b"extends Node\nvar Speed := 2\nfunc run():\n\tspeed = speed * 2 # SPEED\n");
        write(dir, "game/level.tscn", b"[gd_scene format=3]\n[node name=\"Level\" type=\"Node3D\"]\n");
        write(dir, "art/tex.png", b"\x89PNG\r\n\x1a\n\0\0\0speed");
        write(dir, "out/build.gd", b"var speed := 1\n");
        write(dir, ".godot/uid_cache.bin", b"speed");
        write(dir, ".joinery/game-manifest.json", b"{\"speed\": 1}\n");
        write(dir, ".joinery/cache/x.json", b"{}\n");
        let git = |args: &[&str]| assert!(Command::new("git").arg("-C").arg(dir).args(args).output().unwrap().status.success());
        git(&["init", "-q"]);
        git(&["add", "-A"]);
        d
    }

    fn paths(rows: &[FileRow]) -> Vec<&str> {
        rows.iter().map(|r| r.path.as_str()).collect()
    }

    #[test]
    fn lists_what_git_sees_without_the_hidden_folders() {
        let d = project();
        let rows = listing(d.path(), &[]);
        assert_eq!(paths(&rows), [".gitignore", "art/tex.png", "game/level.tscn", "game/player.gd", "project.godot"]);
        assert_eq!(rows[3].size, 67);
    }

    #[test]
    fn shows_each_hidden_folder_on_its_own_toggle() {
        let d = project();
        let joinery = listing(d.path(), &[".joinery".into()]);
        assert!(paths(&joinery).contains(&".joinery/cache/x.json"));
        assert!(paths(&joinery).contains(&".joinery/game-manifest.json"));
        assert!(!paths(&joinery).iter().any(|p| p.starts_with(".godot/")));
        let godot = listing(d.path(), &[".godot".into()]);
        assert!(paths(&godot).contains(&".godot/uid_cache.bin"));
        assert!(!paths(&godot).iter().any(|p| p.starts_with(".joinery/")));
        assert!(!paths(&godot).contains(&"out/build.gd"), "ignored files stay out");
    }

    #[test]
    fn walks_the_folder_outside_git() {
        let d = tempfile::tempdir().unwrap();
        write(d.path(), "a.gd", b"x");
        write(d.path(), ".godot/c.bin", b"x");
        write(d.path(), ".git/HEAD", b"x");
        assert_eq!(paths(&listing(d.path(), &[])), ["a.gd"]);
    }

    #[test]
    fn hidden_root_matches_only_the_two_folders() {
        assert_eq!(hidden_root(".godot/uid_cache.bin"), Some(".godot"));
        assert_eq!(hidden_root(".joinery"), Some(".joinery"));
        assert_eq!(hidden_root(".gitignore"), None);
        assert_eq!(hidden_root("game/.godot_like.gd"), None);
    }

    #[test]
    fn search_is_case_insensitive_one_row_per_line_and_skips_binary_and_ignored() {
        let d = project();
        let r = search(d.path(), "speed", &[], false);
        let got: Vec<_> = r.matches.iter().map(|m| (m.path.as_str(), m.line, m.col, m.len)).collect();
        assert_eq!(got, [("game/player.gd", 2, 4, 5), ("game/player.gd", 4, 1, 5)]);
        assert_eq!(r.matches[1].text, "\tspeed = speed * 2 # SPEED");
        assert_eq!((r.files_matched, r.truncated), (1, false));
        assert!(r.files_searched >= 3, "text files are searched: {}", r.files_searched);
    }

    #[test]
    fn search_matches_a_regular_expression_case_insensitively() {
        let d = project();
        let r = search(d.path(), r"sp\w+d", &[], true);
        assert!(r.error.is_none(), "{:?}", r.error);
        let got: Vec<_> = r.matches.iter().map(|m| (m.line, m.col, m.len)).collect();
        assert_eq!(got, [(2, 4, 5), (4, 1, 5)]);
        let upper = search(d.path(), r"SP\w+D", &[], true);
        assert_eq!(upper.matches.len(), 2, "a pattern is case-insensitive by default");
    }

    #[test]
    fn search_says_why_a_pattern_does_not_compile() {
        let d = project();
        let r = search(d.path(), "*.tscn", &[], true);
        assert!(r.matches.is_empty());
        assert!(r.error.as_deref().is_some_and(|e| e.contains("repetition operator")), "{:?}", r.error);
        assert!(search(d.path(), "*.tscn", &[], false).error.is_none(), "the words still work when regex is off");
    }

    #[test]
    fn search_filters_by_extension() {
        let d = project();
        assert_eq!(search(d.path(), "level", &["tscn".into()], false).matches.len(), 1);
        assert!(search(d.path(), "speed", &[".tscn".into()], false).matches.is_empty());
        assert!(search(d.path(), "   ", &[], false).matches.is_empty());
    }

    #[test]
    fn search_stops_at_the_cap() {
        let d = tempfile::tempdir().unwrap();
        let body = "hit\n".repeat(MAX_MATCHES + 10);
        write(d.path(), "a.gd", body.as_bytes());
        write(d.path(), "b.gd", body.as_bytes());
        let r = search(d.path(), "HIT", &[], false);
        assert_eq!(r.matches.len(), MAX_MATCHES);
        assert!(r.truncated);
        assert_eq!(r.matches[0].path, "a.gd");
    }

    #[test]
    fn scan_counts_lines_across_hits() {
        let hits = scan("x", "a\nfoo foo\nb\r\nc foo\n", &Query::new("foo", false).unwrap(), 10);
        assert_eq!(hits.iter().map(|m| (m.line, m.col)).collect::<Vec<_>>(), [(2, 0), (4, 2)]);
        assert_eq!(hits[1].text, "c foo");
    }

    #[test]
    fn a_hit_ends_where_the_shown_line_ends() {
        // A pattern that runs to the end of a CRLF line takes the `\r` too; the line shown hasn't it.
        let hits = scan("x", "var a = 1\r\nb\r\n", &Query::new(r"a.*", true).unwrap(), 10);
        assert_eq!((hits[0].col, hits[0].len, hits[0].text.as_str()), (1, 8, "var a = 1"));
    }

    #[test]
    fn scan_columns_and_lengths_are_characters_not_bytes() {
        let hits = scan("x", "héllo foo\n", &Query::new("foo", false).unwrap(), 10);
        assert_eq!((hits[0].line, hits[0].col, hits[0].len), (1, 6, 3));
        let pattern = Query::new(r"\w+$", true).unwrap();
        let hits = scan("x", "héllo wörld", &pattern, 10);
        assert_eq!((hits[0].col, hits[0].len), (6, 5), "the pattern matched wörld");
    }

    #[test]
    fn paths_stay_inside_the_project() {
        let d = project();
        assert!(inside(d.path(), "res://game/player.gd").is_ok());
        assert!(inside(d.path(), "game/../project.godot").is_ok());
        assert!(inside(d.path(), "../etc/passwd").is_err());
        assert!(inside(d.path(), "/etc/passwd").is_err());
        assert!(inside(d.path(), "").is_err());
    }

    /// Timing on a real project, read-only: `JOINERY_FILES_BENCH=<project> cargo test
    /// --release files::tests::bench -- --ignored --nocapture`.
    #[test]
    #[ignore]
    fn bench_on_a_real_project() {
        let Ok(dir) = std::env::var("JOINERY_FILES_BENCH") else { return };
        let dir = Path::new(&dir);
        let t = Instant::now();
        let rows = listing(dir, &[]);
        let listed = t.elapsed();
        for q in ["func _ready", "flammable", "res://art/", "zzzz-not-there"] {
            let r = search(dir, q, &[], false);
            println!("{q:>16}: {} lines in {} of {} files, {} ms{}", r.matches.len(), r.files_matched, r.files_searched, r.elapsed_ms, if r.truncated { " (capped)" } else { "" });
        }
        println!("listing: {} files in {} ms", rows.len(), listed.as_millis());
    }

    #[test]
    fn reveal_and_open_use_the_system_commands() {
        let p = Path::new("/p/game/a.gd");
        let reveal = reveal_command(p);
        let open = open_command(p);
        if cfg!(target_os = "macos") {
            assert_eq!(reveal.get_program(), "/usr/bin/open");
            assert_eq!(reveal.get_args().collect::<Vec<_>>(), ["-R", "/p/game/a.gd"]);
            assert_eq!(open.get_args().collect::<Vec<_>>(), ["/p/game/a.gd"]);
        } else if cfg!(target_os = "linux") {
            assert_eq!(reveal.get_program(), "xdg-open");
            assert_eq!(reveal.get_args().collect::<Vec<_>>(), ["/p/game"]);
            assert_eq!(open.get_args().collect::<Vec<_>>(), ["/p/game/a.gd"]);
        }
    }

#[test]
fn reads_text_for_editing_with_its_hash() {
    let d = project();
    let full = d.path().join("game/player.gd");
    let f = read_for_edit(&full, "game/player.gd").unwrap();
    assert!(f.editable, "{}", f.reason);
    assert!(f.text.starts_with("extends Node"));
    assert_eq!(f.sha256, sha256_hex(&std::fs::read(&full).unwrap()));
    assert_eq!(f.sha256.len(), 64);
}

#[cfg(unix)]
#[test]
fn a_fifo_in_the_project_is_refused_not_waited_on() {
    let d = project();
    let fifo = d.path().join("game/pipe.gd");
    if !Command::new("mkfifo").arg(&fifo).status().is_ok_and(|s| s.success()) {
        return;
    }
    let (tx, rx) = std::sync::mpsc::channel();
    let path = fifo.clone();
    std::thread::spawn(move || {
        let _ = tx.send(read_for_edit(&path, "game/pipe.gd").is_err());
    });
    let refused = rx.recv_timeout(std::time::Duration::from_secs(5));
    if refused.is_err() {
        // Let the blocked reader go before failing.
        let _ = std::fs::OpenOptions::new().write(true).open(&fifo);
    }
    assert_eq!(refused, Ok(true), "reading a FIFO must be refused at once");
}

#[test]
fn binary_generated_and_hidden_files_stay_read_only() {
    let d = project();
    let png = read_for_edit(&d.path().join("art/tex.png"), "art/tex.png").unwrap();
    assert!(!png.editable && png.reason.contains("plain text"));
    let manifest = read_for_edit(&d.path().join(".joinery/game-manifest.json"), ".joinery/game-manifest.json").unwrap();
    assert!(!manifest.editable);
    for rel in ["joinery.lock", "art/tex.png.import", "game/player.gd.uid", ".godot/x.cfg", ".git/config"] {
        assert!(!read_only_reason(rel).is_empty(), "{rel}");
    }
    for rel in ["game/player.gd", "game/level.tscn", "project.godot", "joinery.toml", "README.md"] {
        assert_eq!(read_only_reason(rel), "", "{rel}");
    }
}

#[tokio::test]
async fn a_save_over_a_file_changed_on_disk_is_a_conflict_without_running_anything() {
    let d = project();
    let p = d.path().to_string_lossy().into_owned();
    let answer = files_save(p, "game/player.gd".into(), "mine\n".into(), "0".repeat(64)).await.unwrap();
    assert_eq!(answer["conflict"], true);
    assert_eq!(answer["sha256"], sha256_hex(&std::fs::read(d.path().join("game/player.gd")).unwrap()));
    assert!(std::fs::read_to_string(d.path().join("game/player.gd")).unwrap().starts_with("extends Node"));
}
}
