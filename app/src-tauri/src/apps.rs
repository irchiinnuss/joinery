//! The apps a project's documents open in: Godot, Blender, Krita, Material
//! Maker, SuperCollider, Surge XT, … and the project's own `[desktop.<id>]`
//! tools. Opening goes through `joinery open` (joinery/desktop.py), which never
//! runs a recipe and refuses paths outside the project; the app opens in its
//! own window.

use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::Value;

use crate::cli::run_json;
use crate::commands::{enabled_tools, resolve_project};
use crate::error::AppError;
use crate::tools::repo_for;

/// joinery/desktop.py TOOLS: (id, program, macOS app name, extensions).
const DESKTOP: [(&str, &str, &str, &[&str]); 8] = [
    ("blender", "blender", "Blender", &[".blend"]),
    ("krita", "krita", "krita", &[".kra", ".ora", ".psd", ".png", ".jpg", ".jpeg", ".webp", ".bmp", ".tga", ".tif", ".tiff", ".exr"]),
    ("gimp", "gimp", "GIMP", &[".xcf", ".ora", ".psd", ".png", ".jpg", ".jpeg", ".webp"]),
    ("inkscape", "inkscape", "Inkscape", &[".svg", ".svgz"]),
    ("audacity", "audacity", "Audacity", &[".aup3", ".aup", ".wav", ".ogg", ".mp3", ".flac", ".aiff", ".aif"]),
    ("supercollider", "scide", "SuperCollider", &[".scd", ".sc"]),
    ("material-maker", "material-maker", "Material Maker", &[".ptex"]),
    ("godot", "godot", "Godot", &[".tscn", ".tres", ".gd", ".godot"]),
];

const NAMES: [(&str, &str); 9] = [
    ("godot", "Godot"),
    ("blender", "Blender"),
    ("krita", "Krita"),
    ("material-maker", "Material Maker"),
    ("supercollider", "SuperCollider"),
    ("surge-xt", "Surge XT"),
    ("audacity", "Audacity"),
    ("gimp", "GIMP"),
    ("inkscape", "Inkscape"),
];

#[derive(Debug, Serialize, Clone, PartialEq)]
pub struct PaneApp {
    pub id: String,
    pub name: String,
    /// A `[desktop.<id>]` tool the user added to joinery.toml.
    pub custom: bool,
    pub available: bool,
    pub reason: String,
    /// The window name to bring forward and dock (macOS process name).
    pub process: String,
    pub extensions: Vec<String>,
}

/// `[desktop.<id>]` entries: id -> (command, extensions).
pub(crate) fn overrides(dir: &Path) -> Vec<(String, String, Vec<String>)> {
    let Ok(text) = std::fs::read_to_string(dir.join("joinery.toml")) else { return Vec::new() };
    let Ok(doc) = text.parse::<toml::Table>() else { return Vec::new() };
    let Some(desktop) = doc.get("desktop").and_then(|d| d.as_table()) else { return Vec::new() };
    desktop
        .iter()
        .filter_map(|(id, v)| {
            let t = v.as_table()?;
            let command = t.get("command")?.as_str()?.to_owned();
            let exts = t
                .get("extensions")
                .and_then(|e| e.as_array())
                .map(|a| a.iter().filter_map(|x| x.as_str().map(str::to_owned)).collect())
                .unwrap_or_default();
            Some((id.clone(), command, exts))
        })
        .collect()
}

pub(crate) fn which(program: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path).map(|d| d.join(program)).find(|p| p.is_file())
}

/// A launcher script whose `.app` is gone: that app's path (desktop.py `dangling_wrapper`).
pub(crate) fn dangling_wrapper(command: &Path) -> Option<PathBuf> {
    let real = command.canonicalize().ok()?;
    let mut head = std::fs::read(&real).ok()?;
    head.truncate(4096);
    if !head.starts_with(b"#!") {
        return None;
    }
    let text = String::from_utf8_lossy(&head);
    for part in text.split(|c: char| c.is_whitespace() || c == '"' || c == '\'') {
        if part.starts_with('/') {
            if let Some(i) = part.find(".app/") {
                let app = PathBuf::from(&part[..i + 4]);
                if !app.is_dir() {
                    return Some(app);
                }
            }
        }
    }
    None
}

fn mac_app(name: &str) -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    [PathBuf::from("/Applications"), home.join("Applications")]
        .into_iter()
        .map(|f| f.join(format!("{name}.app")))
        .find(|p| p.is_dir())
}

/// The apps the pane offers for this project, with whether each can open
/// here (desktop.py `launcher`, without starting anything).
pub fn pane_apps_for(dir: &Path) -> Vec<PaneApp> {
    let custom = overrides(dir);
    let mut ids: Vec<String> = vec!["godot".into()];
    for t in enabled_tools(dir) {
        if !ids.contains(&t) && NAMES.iter().any(|(id, _)| *id == t) {
            ids.push(t);
        }
    }
    let mut out: Vec<PaneApp> = ids
        .iter()
        .map(|id| {
            let name = NAMES.iter().find(|(i, _)| i == id).map_or(id.as_str(), |(_, n)| n).to_owned();
            let spec = DESKTOP.iter().find(|(i, ..)| i == id);
            let over = custom.iter().find(|(i, ..)| i == id);
            let (available, reason, process) = if id == "godot" {
                (true, String::new(), "Godot".to_owned())
            } else if let Some((_, command, _)) = over {
                let ok = which(command).is_some() || Path::new(command).is_dir();
                (ok, if ok { String::new() } else { format!("Configured application not found: {command}") }, name.clone())
            } else if let Some((_, program, app, _)) = spec {
                // A launcher on PATH whose app is gone (a Homebrew cask wrapper left
                // behind) would start nothing: it doesn't count (desktop.py `launcher`).
                let ok = crate::app_icons::mac_app_by_id(id).is_some()
                    || which(program).is_some_and(|p| dangling_wrapper(&p).is_none())
                    || mac_app(app).is_some();
                (ok, if ok { String::new() } else { format!("Application not found; configure [desktop.{id}] in joinery.toml") }, (*app).to_owned())
            } else {
                (false, format!("Application not found; configure [desktop.{id}] in joinery.toml"), name.clone())
            };
            PaneApp {
                id: id.clone(),
                name,
                custom: false,
                available,
                reason,
                process,
                extensions: spec.map(|(.., e)| e.iter().map(|s| (*s).to_owned()).collect()).unwrap_or_default(),
            }
        })
        .collect();
    for (id, command, exts) in custom {
        if out.iter().any(|a| a.id == id) {
            continue;
        }
        let ok = which(&command).is_some() || Path::new(&command).is_dir();
        let name = Path::new(&command).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or(id.clone());
        out.push(PaneApp {
            id: id.clone(),
            name: name.clone(),
            custom: true,
            available: ok,
            reason: if ok { String::new() } else { format!("Configured application not found: {command}") },
            process: name,
            extensions: exts,
        });
    }
    out
}

#[tauri::command]
pub fn pane_apps(project: String) -> Result<Vec<PaneApp>, AppError> {
    Ok(pane_apps_for(&resolve_project(&project)?))
}

/// Open a project document in an app: `joinery open --tool T --project P <asset>`.
#[tauri::command]
pub async fn open_in_app(project: String, tool: String, asset: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    if tool.is_empty() || !tool.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err(AppError::Project("Choose an app.".into()));
    }
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    run_json(&repo, &["open", "--tool", &tool, "--project", &p, &asset]).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_wrapper_whose_app_is_gone_is_dangling() {
        let d = tempfile::tempdir().unwrap();
        let gone = d.path().join("Applications/GIMP.app");
        let wrapper = d.path().join("gimp");
        std::fs::write(&wrapper, format!("#!/bin/sh\n\"{}/Contents/MacOS/gimp\" \"$@\"\n", gone.display())).unwrap();
        assert_eq!(dangling_wrapper(&wrapper), Some(gone.clone()));
        std::fs::create_dir_all(gone.join("Contents/MacOS")).unwrap();
        assert_eq!(dangling_wrapper(&wrapper), None);
        let binary = d.path().join("blender");
        std::fs::write(&binary, b"\x7fELF").unwrap();
        assert_eq!(dangling_wrapper(&binary), None);
    }

    #[test]
    fn apps_follow_the_project_tools_and_custom_entries() {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(
            d.path().join("joinery.toml"),
            "[tools]\nenabled = [\"godot\", \"blender\", \"surge-xt\", \"krita\"]\n\n[desktop.pixelorama]\ncommand = \"/no/such/Pixelorama\"\nextensions = [\".pxo\"]\n",
        )
        .unwrap();
        let apps = pane_apps_for(d.path());
        let ids: Vec<&str> = apps.iter().map(|a| a.id.as_str()).collect();
        assert_eq!(ids, ["godot", "blender", "surge-xt", "krita", "pixelorama"]);
        assert!(apps[0].available);
        let surge = &apps[2];
        assert_eq!(surge.name, "Surge XT");
        assert!(!surge.available);
        assert_eq!(surge.reason, "Application not found; configure [desktop.surge-xt] in joinery.toml");
        let custom = apps.last().unwrap();
        assert!(custom.custom);
        assert_eq!(custom.name, "Pixelorama");
        assert_eq!(custom.extensions, [".pxo"]);
        assert!(custom.reason.starts_with("Configured application not found"));
    }
}
