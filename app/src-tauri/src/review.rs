//! Review pictures of a change that has no live review media: the pictures and
//! models its transaction still keeps on disk. `original/` holds the Before side
//! of every changed file; `stage/` holds the After side while the change waits.

use std::path::Path;

use serde::Serialize;

use crate::commands::resolve_project;
use crate::error::AppError;

/// Extensions the review can show: pictures, and models the webview renders.
const SHOWN: &[&str] = &["png", "jpg", "jpeg", "webp", "glb", "gltf"];
/// A change never needs more than this many pictures listed.
const MAX_FILES: usize = 2000;

/// The pictures and models each side of a transaction keeps, as paths relative
/// to that side (the same as the project path of the file they stand for).
#[derive(Debug, Default, Serialize, PartialEq)]
pub struct ChangeSides {
    pub original: Vec<String>,
    pub stage: Vec<String>,
}

/// A transaction id is a plain hex name; anything else names no transaction.
fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 64 && id.bytes().all(|b| b.is_ascii_alphanumeric())
}

/// `transaction_id`'s kept pictures and models, inside the project only.
#[tauri::command]
pub fn change_sides(project: String, transaction_id: String) -> Result<ChangeSides, AppError> {
    let dir = resolve_project(&project)?;
    if !valid_id(&transaction_id) {
        return Ok(ChangeSides::default());
    }
    let tx = dir.join(".joinery").join("transactions").join(&transaction_id);
    Ok(ChangeSides { original: list(&dir, &tx.join("original")), stage: list(&dir, &tx.join("stage")) })
}

/// Every shown file under `side`, relative to it, sorted; nothing outside `project`.
fn list(project: &Path, side: &Path) -> Vec<String> {
    let Ok(root) = side.canonicalize() else { return Vec::new() };
    if !root.starts_with(project) || !root.is_dir() {
        return Vec::new();
    }
    let mut out = Vec::new();
    let mut todo = vec![root.clone()];
    while let Some(folder) = todo.pop() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let Ok(kind) = entry.file_type() else { continue };
            // Links could lead out of the project: never followed.
            if kind.is_symlink() {
                continue;
            }
            let path = entry.path();
            if kind.is_dir() {
                todo.push(path);
            } else if kind.is_file() && shown(&path) {
                if let Ok(rel) = path.strip_prefix(&root) {
                    out.push(rel.to_string_lossy().replace('\\', "/"));
                }
                if out.len() >= MAX_FILES {
                    out.sort();
                    return out;
                }
            }
        }
    }
    out.sort();
    out
}

fn shown(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| SHOWN.contains(&e.to_ascii_lowercase().as_str()))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("project.godot"), "").unwrap();
        d
    }

    fn put(dir: &Path, rel: &str) {
        let p = dir.join(rel);
        std::fs::create_dir_all(p.parent().unwrap()).unwrap();
        std::fs::write(p, b"x").unwrap();
    }

    #[test]
    fn lists_pictures_and_models_of_each_side() {
        let d = project();
        let tx = ".joinery/transactions/abc123";
        put(d.path(), &format!("{tx}/original/art/props/hammer.glb"));
        put(d.path(), &format!("{tx}/original/art/textures/hammer_albedo.png"));
        put(d.path(), &format!("{tx}/original/game/player.gd"));
        put(d.path(), &format!("{tx}/original/art/textures/hammer_albedo.png.import"));
        put(d.path(), &format!("{tx}/stage/art/shot.PNG"));
        let sides = change_sides(d.path().to_string_lossy().into_owned(), "abc123".into()).unwrap();
        assert_eq!(sides.original, vec!["art/props/hammer.glb", "art/textures/hammer_albedo.png"]);
        assert_eq!(sides.stage, vec!["art/shot.PNG"]);
    }

    #[test]
    fn a_missing_or_odd_transaction_lists_nothing() {
        let d = project();
        put(d.path(), "secret.png");
        let p = d.path().to_string_lossy().into_owned();
        assert_eq!(change_sides(p.clone(), "nothere".into()).unwrap(), ChangeSides::default());
        assert_eq!(change_sides(p.clone(), "../..".into()).unwrap(), ChangeSides::default());
        assert_eq!(change_sides(p, String::new()).unwrap(), ChangeSides::default());
    }

    #[cfg(unix)]
    #[test]
    fn links_out_of_the_project_are_not_followed() {
        let d = project();
        let outside = tempfile::tempdir().unwrap();
        put(outside.path(), "leak.png");
        let side = d.path().join(".joinery/transactions/abc/original");
        std::fs::create_dir_all(&side).unwrap();
        std::os::unix::fs::symlink(outside.path(), side.join("out")).unwrap();
        let sides = change_sides(d.path().to_string_lossy().into_owned(), "abc".into()).unwrap();
        assert!(sides.original.is_empty());
    }
}
