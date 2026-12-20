//! Files pasted or dropped into the chat (components/Composer.svelte).
//!
//! A file from outside the project (a screenshot on the clipboard, a file copied or
//! dragged from Finder) is kept in `.joinery/attachments/<stamp>/<its name>`: inside
//! the project so the agent can read it, under `.joinery/` so it stays out of git and
//! out of the game. A file already in the project is not copied: its own path is used.

use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

use tauri::ipc::{InvokeBody, Request};

use crate::commands::resolve_project;
use crate::error::AppError;

const DIR: &str = ".joinery/attachments";
/** Larger than this is refused: the agent has to read it. */
const MAX_BYTES: usize = 64 * 1024 * 1024;

/// A file name that is one plain path segment: no folders, no leading dot, nothing a
/// shell or the agent would read twice.
fn safe_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("").trim();
    let clean: String = base
        .chars()
        .map(|c| if c.is_control() || matches!(c, ':' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c })
        .collect();
    let clean = clean.trim_start_matches('.').trim().to_owned();
    if clean.is_empty() { "pasted".into() } else { clean }
}

/// A fresh folder for one paste or drop, so two files with one name never collide.
fn fresh_dir(project: &Path) -> Result<(PathBuf, String), AppError> {
    let ms = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
    for n in 0..1000u32 {
        let stamp = if n == 0 { format!("{ms}") } else { format!("{ms}-{n}") };
        let rel = format!("{DIR}/{stamp}");
        let dir = project.join(&rel);
        if !dir.exists() {
            std::fs::create_dir_all(&dir).map_err(|e| AppError::Project(format!("Couldn't keep the file: {e}")))?;
            return Ok((dir, rel));
        }
    }
    Err(AppError::Project("Couldn't keep the file: no free folder name.".into()))
}

/// Keep `bytes` as `name`; answers its project-relative path.
pub fn keep_bytes(project: &Path, name: &str, bytes: &[u8]) -> Result<String, AppError> {
    if bytes.len() > MAX_BYTES {
        return Err(AppError::Project(format!("{name} is larger than 64 MB.")));
    }
    let name = safe_name(name);
    let (dir, rel) = fresh_dir(project)?;
    std::fs::write(dir.join(&name), bytes).map_err(|e| AppError::Project(format!("Couldn't keep {name}: {e}")))?;
    Ok(format!("{rel}/{name}"))
}

/// A file on disk for the chat: its own path when it is in the project, else a copy.
pub fn keep_path(project: &Path, source: &Path) -> Result<String, AppError> {
    let full = source.canonicalize().map_err(|_| AppError::Project(format!("{} isn't there any more.", source.display())))?;
    if let Ok(rel) = full.strip_prefix(project) {
        return Ok(rel.to_string_lossy().into_owned());
    }
    let meta = std::fs::metadata(&full).map_err(|e| AppError::Project(e.to_string()))?;
    if !meta.is_file() {
        return Err(AppError::Project(format!("{} is a folder: attach the files in it.", full.display())));
    }
    if meta.len() as usize > MAX_BYTES {
        return Err(AppError::Project(format!("{} is larger than 64 MB.", full.display())));
    }
    let name = safe_name(&full.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default());
    let (dir, rel) = fresh_dir(project)?;
    std::fs::copy(&full, dir.join(&name)).map_err(|e| AppError::Project(format!("Couldn't keep {name}: {e}")))?;
    Ok(format!("{rel}/{name}"))
}

#[derive(serde::Deserialize)]
struct Head {
    project: String,
    name: String,
}

/// Pasted bytes as the raw request body: a 4-byte big-endian length, that many bytes
/// of JSON `{project, name}`, then the file (no per-byte JSON for a big screenshot).
#[tauri::command]
pub fn chat_attach(request: Request<'_>) -> Result<String, AppError> {
    let InvokeBody::Raw(body) = request.body() else {
        return Err(AppError::Project("Nothing was pasted.".into()));
    };
    let (head, bytes) = split(body)?;
    let project = resolve_project(&head.project)?;
    keep_bytes(&project, &head.name, bytes)
}

fn split(body: &[u8]) -> Result<(Head, &[u8]), AppError> {
    let bad = || AppError::Project("The pasted file didn't arrive whole.".into());
    let len = body.get(..4).ok_or_else(bad)?;
    let len = u32::from_be_bytes([len[0], len[1], len[2], len[3]]) as usize;
    let json = body.get(4..4 + len).ok_or_else(bad)?;
    let head: Head = serde_json::from_slice(json).map_err(|_| bad())?;
    Ok((head, &body[4 + len..]))
}

/// Files dropped from Finder (their absolute paths).
#[tauri::command]
pub fn chat_attach_paths(project: String, paths: Vec<String>) -> Result<Vec<String>, AppError> {
    let dir = resolve_project(&project)?;
    paths.iter().map(|p| keep_path(&dir, Path::new(p))).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pasted_file_is_kept_under_joinery_with_a_plain_name() {
        let d = tempfile::tempdir().unwrap();
        let project = d.path().canonicalize().unwrap();
        let a = keep_bytes(&project, "../../etc/Screen Shot.png", b"png").unwrap();
        let b = keep_bytes(&project, "Screen Shot.png", b"two").unwrap();
        assert!(a.starts_with(".joinery/attachments/") && a.ends_with("/Screen Shot.png"), "{a}");
        assert_ne!(a, b, "two pastes of one name never collide");
        assert_eq!(std::fs::read(project.join(&a)).unwrap(), b"png");
        assert!(keep_bytes(&project, ".hidden", b"x").unwrap().ends_with("/hidden"));
        assert!(keep_bytes(&project, "", b"x").unwrap().ends_with("/pasted"));
    }

    #[test]
    fn the_body_splits_into_its_head_and_the_file() {
        let head = br#"{"project":"/p","name":"a.png"}"#;
        let mut body = (head.len() as u32).to_be_bytes().to_vec();
        body.extend_from_slice(head);
        body.extend_from_slice(b"PNG");
        let (h, bytes) = split(&body).unwrap();
        assert_eq!((h.project.as_str(), h.name.as_str(), bytes), ("/p", "a.png", &b"PNG"[..]));
        assert!(split(&body[..6]).is_err());
    }

    #[test]
    fn a_dropped_project_file_keeps_its_path_and_an_outside_one_is_copied() {
        let d = tempfile::tempdir().unwrap();
        let project = d.path().join("p");
        std::fs::create_dir_all(project.join("art")).unwrap();
        std::fs::write(project.join("art/a.png"), b"a").unwrap();
        std::fs::write(d.path().join("notes.txt"), b"hello").unwrap();
        let project = project.canonicalize().unwrap();
        assert_eq!(keep_path(&project, &project.join("art/a.png")).unwrap(), "art/a.png");
        let copied = keep_path(&project, &d.path().join("notes.txt")).unwrap();
        assert!(copied.starts_with(".joinery/attachments/") && copied.ends_with("/notes.txt"));
        assert_eq!(std::fs::read(project.join(copied)).unwrap(), b"hello");
        assert!(keep_path(&project, d.path()).is_err(), "a folder is refused");
    }
}
