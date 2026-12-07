//! Godot text scenes (`.tscn`) read without Godot, and one careful kind of write.
//!
//! Reading: a scene's own nodes (a placed scene is one node), what kind of scene it
//! is (a level, an object, a UI screen, 2D, or one a script builds) and who places
//! it. That is what the scene view's node list, kind label and picker show before
//! the first picture arrives.
//!
//! Writing: `set_props` changes named properties of one node (its `transform`, when
//! the user moves it by hand) and nothing else. Every other byte of the file stays
//! as Godot wrote it, so the scene still opens in stock Godot and a diff shows only
//! the lines that changed. The value text comes from Godot itself (`var_to_str`).

use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::{Path, PathBuf};

use serde::Serialize;

use crate::error::AppError;

/// One `[tag key=value …]` section header and the lines under it.
#[derive(Debug, Clone)]
struct Section {
    tag: String,
    attrs: HashMap<String, String>,
    /// Line index of the header.
    header: usize,
    /// Line index after the section's last line (the next header, or the end).
    end: usize,
}

/// Follow brackets and quotes over a line: a value that is still open continues below.
fn scan(line: &str, depth: &mut i32, in_string: &mut bool) {
    let mut escaped = false;
    for c in line.chars() {
        if *in_string {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                *in_string = false;
            }
            continue;
        }
        match c {
            '"' => *in_string = true,
            '(' | '[' | '{' => *depth += 1,
            ')' | ']' | '}' => *depth -= 1,
            _ => {}
        }
    }
}

/// `name="Grill" parent="Rooms/Hangout" instance=ExtResource("2_grill")` as a map. Quoted
/// values lose their quotes; anything else (`ExtResource("x")`, `3`, `["a"]`) stays as typed.
fn attributes(text: &str) -> HashMap<String, String> {
    let mut out = HashMap::new();
    let chars: Vec<char> = text.chars().collect();
    let mut i = 0;
    while i < chars.len() {
        while i < chars.len() && chars[i].is_whitespace() {
            i += 1;
        }
        let key_start = i;
        while i < chars.len() && chars[i] != '=' && !chars[i].is_whitespace() {
            i += 1;
        }
        if i >= chars.len() || chars[i] != '=' {
            break;
        }
        let key: String = chars[key_start..i].iter().collect();
        i += 1;
        let mut value = String::new();
        if i < chars.len() && chars[i] == '"' {
            i += 1;
            while i < chars.len() && chars[i] != '"' {
                if chars[i] == '\\' && i + 1 < chars.len() {
                    i += 1;
                }
                value.push(chars[i]);
                i += 1;
            }
            i += 1;
        } else {
            let (mut depth, mut in_string) = (0, false);
            while i < chars.len() {
                let c = chars[i];
                if !in_string && depth == 0 && c.is_whitespace() {
                    break;
                }
                if in_string {
                    if c == '\\' && i + 1 < chars.len() {
                        value.push(c);
                        i += 1;
                    } else if c == '"' {
                        in_string = false;
                    }
                } else if c == '"' {
                    in_string = true;
                } else if matches!(c, '(' | '[' | '{') {
                    depth += 1;
                } else if matches!(c, ')' | ']' | '}') {
                    depth -= 1;
                }
                value.push(chars[i]);
                i += 1;
            }
        }
        out.insert(key, value);
    }
    out
}

/// The file's lines (without their `\n`; a `\r` stays on the line) and its sections.
fn sections(text: &str) -> (Vec<&str>, Vec<Section>) {
    let lines: Vec<&str> = text.split('\n').collect();
    let mut out: Vec<Section> = Vec::new();
    let (mut depth, mut in_string) = (0, false);
    for (i, raw) in lines.iter().enumerate() {
        let line = raw.trim_end_matches('\r');
        if depth <= 0 && !in_string && line.starts_with('[') && line.ends_with(']') {
            let inner = &line[1..line.len() - 1];
            let (tag, rest) = inner.split_once(char::is_whitespace).unwrap_or((inner, ""));
            if !tag.is_empty() && tag.chars().all(|c| c.is_ascii_lowercase() || c == '_') {
                if let Some(last) = out.last_mut() {
                    last.end = i;
                }
                out.push(Section { tag: tag.to_owned(), attrs: attributes(rest), header: i, end: lines.len() });
                depth = 0;
                continue;
            }
        }
        scan(line, &mut depth, &mut in_string);
    }
    (lines, out)
}

/// `ExtResource("2_grill")` → `2_grill`.
fn ext_id(value: &str) -> Option<&str> {
    value.strip_prefix("ExtResource(\"")?.strip_suffix("\")")
}

/// A property's value when it sits on the header's own lines: `script = ExtResource("1")`.
fn prop<'a>(lines: &[&'a str], section: &Section, key: &str) -> Option<&'a str> {
    let prefix = format!("{key} = ");
    let (mut depth, mut in_string) = (0, false);
    for raw in &lines[section.header + 1..section.end] {
        let line = raw.trim_end_matches('\r');
        if depth <= 0 && !in_string {
            if let Some(value) = line.strip_prefix(&prefix) {
                return Some(value);
            }
        }
        scan(line, &mut depth, &mut in_string);
    }
    None
}

// ---------- what a scene is ----------

/// One node the scene itself holds. A placed scene or model is one node: what is
/// inside it belongs to that scene's own file.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SceneNode {
    /// From the root: "." for the root, else "Rooms/Hangout/Grill".
    pub path: String,
    pub name: String,
    /// Godot's class ("" for a placed scene or model).
    #[serde(rename = "type")]
    pub class: String,
    pub depth: usize,
    /// The scene this node places (project-relative), or "".
    pub scene: String,
    /// The model file this node places (a .glb, .gltf, .blend…), or "".
    pub model: String,
    /// Its script (project-relative), or "".
    pub script: String,
    /// "3d", "2d", "ui" or "" (a plain Node, or a placed scene not looked into).
    pub dim: String,
    /// Line of its header in the file (1-based).
    pub line: usize,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SceneInfo {
    pub path: String,
    /// "level", "object", "ui", "2d" or "script" (nothing to draw until its script runs).
    pub kind: String,
    /// "3d", "2d" or "ui".
    pub dim: String,
    pub root: String,
    /// The scene this one inherits from, or "".
    pub inherits: String,
    pub nodes: Vec<SceneNode>,
    /// How many different scenes and models it places.
    pub placed: usize,
    /// The script that builds it, when the file alone draws nothing.
    pub built_by: String,
    /// The file's hash when read (a save names it, so a file changed since is noticed).
    pub sha256: String,
}

const UI: &[&str] = &[
    "Control", "Container", "Panel", "PanelContainer", "Label", "Button", "ColorRect", "TextureRect", "NinePatchRect", "VBoxContainer",
    "HBoxContainer", "GridContainer", "MarginContainer", "CenterContainer", "ScrollContainer", "RichTextLabel", "LineEdit", "TextEdit",
    "TabContainer", "ProgressBar", "TextureProgressBar", "HSlider", "VSlider", "CheckBox", "CheckButton", "OptionButton", "TextureButton",
    "LinkButton", "MenuButton", "SubViewportContainer", "AspectRatioContainer", "FlowContainer", "HFlowContainer", "VFlowContainer",
    "HSeparator", "VSeparator", "ItemList", "Tree", "SpinBox", "ColorPickerButton", "HSplitContainer", "VSplitContainer", "CanvasLayer",
];
const TWO: &[&str] = &["TileMap", "TileMapLayer", "ParallaxBackground", "ParallaxLayer", "Parallax2D", "CanvasModulate", "CanvasGroup"];

/// "3d", "2d", "ui" or "" by Godot's class name.
pub fn dimension(class: &str) -> &'static str {
    if class.ends_with("3D") || class == "WorldEnvironment" || class == "GridMap" {
        "3d"
    } else if class.ends_with("2D") || TWO.contains(&class) {
        "2d"
    } else if UI.contains(&class) {
        "ui"
    } else {
        ""
    }
}

/// Whether a node of this class draws something by itself.
fn draws(class: &str) -> bool {
    const PREFIXES: &[&str] = &["MeshInstance", "CSG", "Sprite", "AnimatedSprite", "Label", "MultiMesh", "GPUParticles", "CPUParticles", "GridMap", "TileMap", "Polygon2D", "Line2D", "Decal"];
    PREFIXES.iter().any(|p| class.starts_with(p)) || (dimension(class) == "ui" && !matches!(class, "Control" | "CanvasLayer") && !class.ends_with("Container"))
}

fn res(path: &str) -> String {
    path.trim_start_matches("res://").to_owned()
}

/// Read a scene's own nodes and say what it is. `used_by` is how many other files place or load it.
pub fn describe(project: &Path, rel: &str, text: &str, used_by: usize) -> SceneInfo {
    let (lines, all) = sections(text);
    let ext: HashMap<&str, (&str, String)> = all
        .iter()
        .filter(|s| s.tag == "ext_resource")
        .filter_map(|s| Some((s.attrs.get("id")?.as_str(), (s.attrs.get("type").map(String::as_str).unwrap_or(""), res(s.attrs.get("path")?)))))
        .collect();
    let mut nodes: Vec<SceneNode> = Vec::new();
    let mut inherits = String::new();
    let mut placed: BTreeSet<String> = BTreeSet::new();
    for s in all.iter().filter(|s| s.tag == "node") {
        let name = s.attrs.get("name").cloned().unwrap_or_default();
        let parent = s.attrs.get("parent").map(String::as_str);
        let class = s.attrs.get("type").cloned().unwrap_or_default();
        let instance = s.attrs.get("instance").and_then(|v| ext_id(v)).and_then(|id| ext.get(id)).map(|(_, p)| p.clone());
        if class.is_empty() && instance.is_none() {
            continue; // a change to a node inside a placed or inherited scene
        }
        let path = match parent {
            None => ".".to_owned(),
            Some(".") => name.clone(),
            Some(p) => format!("{p}/{name}"),
        };
        let (mut scene, mut model) = (String::new(), String::new());
        if let Some(target) = instance {
            placed.insert(target.clone());
            if target.ends_with(".tscn") || target.ends_with(".scn") {
                if parent.is_none() {
                    inherits = target.clone();
                }
                scene = target;
            } else {
                model = target;
            }
        }
        let script = prop(&lines, s, "script").and_then(ext_id).and_then(|id| ext.get(id)).map(|(_, p)| p.clone()).unwrap_or_default();
        let depth = if path == "." { 0 } else { path.matches('/').count() + 1 };
        let dim = if model.is_empty() { dimension(&class).to_owned() } else { "3d".to_owned() };
        nodes.push(SceneNode { path, name, class, depth, scene, model, script, dim, line: s.header + 1 });
    }
    let root = nodes.first().map(|n| n.class.clone()).unwrap_or_default();
    let count = |d: &str| nodes.iter().filter(|n| n.dim == d).count();
    let (three, two, ui) = (count("3d"), count("2d"), count("ui"));
    let by_root = nodes.first().map(|n| n.dim.as_str()).unwrap_or("");
    let dim = match by_root {
        "3d" | "2d" => by_root,
        "ui" if root != "CanvasLayer" || three == 0 => "ui",
        _ if three > 0 && three >= two && three >= ui => "3d",
        _ if two > ui => "2d",
        _ if ui > 0 => "ui",
        _ => "3d",
    };
    // Nothing in the file draws, and a script that isn't @tool is attached: the script builds it.
    let drawn = nodes.iter().any(|n| !n.scene.is_empty() || !n.model.is_empty() || draws(&n.class));
    let tool = |script: &str| std::fs::read_to_string(project.join(script)).map(|t| t.lines().take(5).any(|l| l.trim() == "@tool")).unwrap_or(false);
    let builder = nodes.iter().find(|n| !n.script.is_empty()).map(|n| n.script.clone()).unwrap_or_default();
    let built_by = if !drawn && !builder.is_empty() && !nodes.iter().any(|n| !n.script.is_empty() && tool(&n.script)) { builder } else { String::new() };
    let world = nodes.iter().any(|n| n.class == "WorldEnvironment" || n.class == "DirectionalLight3D");
    let kind = if !built_by.is_empty() {
        "script"
    } else if dim != "3d" {
        dim
    } else if world || (placed.len() >= 4 && used_by == 0) {
        "level"
    } else {
        "object"
    };
    SceneInfo {
        path: rel.to_owned(),
        kind: kind.to_owned(),
        dim: dim.to_owned(),
        root,
        inherits,
        nodes,
        placed: placed.len(),
        built_by,
        sha256: crate::files::sha256_hex(text.as_bytes()),
    }
}

/// A scene in the picker.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct SceneRow {
    pub path: String,
    pub kind: String,
    pub dim: String,
    pub nodes: usize,
    /// How many other scenes and scripts place or load it.
    pub used_by: usize,
    pub main: bool,
}

const SKIP: &[&str] = &[".godot", ".joinery", ".git", "addons", "node_modules", "res:", ".claude", ".codex", ".gemini", ".opencode"];

fn walk(dir: &Path, rel: &str, out: &mut Vec<String>) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if rel.is_empty() && SKIP.contains(&name.as_str()) {
            continue;
        }
        let path = entry.path();
        let child = if rel.is_empty() { name.clone() } else { format!("{rel}/{name}") };
        if path.is_dir() {
            if !name.starts_with('.') {
                walk(&path, &child, out);
            }
        } else if name.ends_with(".tscn") || name.ends_with(".gd") {
            out.push(child);
        }
    }
}

/// Every `res://….tscn` a text mentions.
fn mentions(text: &str) -> BTreeSet<String> {
    let mut out = BTreeSet::new();
    let mut rest = text;
    while let Some(at) = rest.find("res://") {
        let tail = &rest[at + 6..];
        let end = tail.find(|c: char| c == '"' || c == '\'' || c.is_whitespace()).unwrap_or(tail.len());
        if tail[..end].ends_with(".tscn") {
            out.insert(tail[..end].to_owned());
        }
        rest = &tail[end..];
    }
    out
}

/// Every scene of the project with its kind, sorted by path.
pub fn list(project: &Path) -> Vec<SceneRow> {
    let mut files = Vec::new();
    walk(project, "", &mut files);
    files.sort();
    let texts: BTreeMap<&String, String> = files.iter().filter_map(|f| Some((f, std::fs::read_to_string(project.join(f)).ok()?))).collect();
    let mut used: HashMap<String, usize> = HashMap::new();
    for (file, text) in &texts {
        for scene in mentions(text) {
            if &&scene != file {
                *used.entry(scene).or_default() += 1;
            }
        }
    }
    let main = std::fs::read_to_string(project.join("project.godot"))
        .ok()
        .and_then(|t| t.lines().find_map(|l| l.strip_prefix("run/main_scene=\"res://").map(|v| v.trim_end_matches('"').to_owned())))
        .unwrap_or_default();
    texts
        .iter()
        .filter(|(f, _)| f.ends_with(".tscn"))
        .map(|(f, text)| {
            let used_by = used.get(*f).copied().unwrap_or(0);
            let info = describe(project, f, text, used_by);
            SceneRow { path: (*f).clone(), kind: info.kind, dim: info.dim, nodes: info.nodes.len(), used_by, main: **f == main }
        })
        .collect()
}

/// How many other files place or load `rel`.
pub fn used_by(project: &Path, rel: &str) -> usize {
    let mut files = Vec::new();
    walk(project, "", &mut files);
    let needle = format!("res://{rel}");
    files.iter().filter(|f| f.as_str() != rel).filter(|f| std::fs::read_to_string(project.join(f)).is_ok_and(|t| t.contains(&needle))).count()
}

pub fn project_file(project: &Path, path: &str) -> Result<(String, PathBuf), AppError> {
    let rel = res(path);
    if !rel.ends_with(".tscn") {
        return Err(AppError::Project(format!("{rel} isn't a scene.")));
    }
    let full = crate::files::inside(project, &rel)?;
    Ok((rel, full))
}

// ---------- the one write ----------

/// Node-level properties Godot writes before a node's own (a new line goes after them).
const BEFORE: &[&str] = &["unique_name_in_owner", "process_mode", "process_priority", "process_physics_priority", "process_thread_group", "physics_interpolation_mode", "auto_translate_mode", "editor_description"];

/// A value Godot's text format can hold on one line: balanced, no line break, not empty.
fn one_line_value(value: &str) -> bool {
    let (mut depth, mut in_string) = (0, false);
    scan(value, &mut depth, &mut in_string);
    !value.trim().is_empty() && !value.contains('\n') && !value.contains('\r') && depth == 0 && !in_string
}

/// `text` with the named properties of the node at `node` set (`Some(value)`, as Godot
/// writes it) or taken out (`None`). Only those lines change; a node that isn't the
/// scene's own (one inside a placed scene) is refused.
pub fn set_props(text: &str, node: &str, props: &[(String, Option<String>)]) -> Result<String, AppError> {
    let (lines, all) = sections(text);
    let section = all
        .iter()
        .filter(|s| s.tag == "node")
        .find(|s| {
            let name = s.attrs.get("name").map(String::as_str).unwrap_or("");
            let path = match s.attrs.get("parent").map(String::as_str) {
                None => ".".to_owned(),
                Some(".") => name.to_owned(),
                Some(p) => format!("{p}/{name}"),
            };
            path == node && (s.attrs.contains_key("type") || s.attrs.contains_key("instance"))
        })
        .ok_or_else(|| AppError::Project(format!("{node} isn't a node this scene holds itself. Open the scene it belongs to and change it there.")))?;
    // A node whose lines end inside a value (a quote or bracket never closed): a line
    // added or changed after it would land inside that value.
    let (mut depth, mut in_string) = (0, false);
    for line in &lines[section.header + 1..section.end] {
        scan(line.trim_end_matches('\r'), &mut depth, &mut in_string);
    }
    if depth > 0 || in_string {
        return Err(AppError::Project(format!("{node}'s lines end in the middle of a value (a quote or bracket that is never closed). Fix the scene in Godot first.")));
    }
    let ending = if lines.get(section.header).is_some_and(|l| l.ends_with('\r')) { "\r" } else { "" };
    let mut out: Vec<String> = lines.iter().map(|l| (*l).to_owned()).collect();
    // The section's lines are edited in place; indexes move as lines come and go.
    let mut end = section.end;
    for (key, value) in props {
        if !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '/') || key.is_empty() {
            return Err(AppError::Project(format!("{key} isn't a property name.")));
        }
        if let Some(v) = value {
            if !one_line_value(v) {
                return Err(AppError::Project(format!("The new value of {key} isn't one whole line.")));
            }
        }
        let prefix = format!("{key} = ");
        // Where the property is now: its first line and how many lines its value takes.
        let mut found: Option<(usize, usize)> = None;
        let (mut depth, mut in_string) = (0, false);
        let mut i = section.header + 1;
        while i < end {
            let line = out[i].trim_end_matches('\r').to_owned();
            let top = depth <= 0 && !in_string;
            scan(&line, &mut depth, &mut in_string);
            if top && line.starts_with(&prefix) {
                let mut last = i;
                while (depth > 0 || in_string) && last + 1 < end {
                    last += 1;
                    let next = out[last].trim_end_matches('\r').to_owned();
                    scan(&next, &mut depth, &mut in_string);
                }
                found = Some((i, last - i + 1));
                break;
            }
            i += 1;
        }
        match (found, value) {
            (Some((at, count)), Some(v)) => {
                out.splice(at..at + count, [format!("{prefix}{v}{ending}")]);
                end = end + 1 - count;
            }
            (Some((at, count)), None) => {
                out.drain(at..at + count);
                end -= count;
            }
            (None, Some(v)) => {
                // After Node's own properties, each taken whole (an editor_description
                // can run over several lines).
                let mut at = section.header + 1;
                while at < end && BEFORE.iter().any(|b| out[at].starts_with(&format!("{b} = "))) {
                    let (mut depth, mut in_string) = (0, false);
                    scan(out[at].trim_end_matches('\r'), &mut depth, &mut in_string);
                    at += 1;
                    while (depth > 0 || in_string) && at < end {
                        scan(out[at].trim_end_matches('\r'), &mut depth, &mut in_string);
                        at += 1;
                    }
                }
                out.insert(at, format!("{prefix}{v}{ending}"));
                end += 1;
            }
            (None, None) => {}
        }
    }
    Ok(out.join("\n"))
}

#[cfg(test)]
#[path = "fuzz/scene_tscn.rs"]
mod fuzz;

#[cfg(test)]
mod tests {
    use super::*;

    const YARD: &str = "[gd_scene format=3 uid=\"uid://abc\"]\n\n[ext_resource type=\"Script\" path=\"res://game/level.gd\" id=\"1_level\"]\n[ext_resource type=\"PackedScene\" path=\"res://game/hangout/grill.tscn\" id=\"2_grill\"]\n[ext_resource type=\"PackedScene\" uid=\"uid://x\" path=\"res://art/props/tree.glb\" id=\"3_tree\"]\n\n[sub_resource type=\"BoxShape3D\" id=\"BoxShape3D_a\"]\nsize = Vector3(1, 2, 3)\n\n[node name=\"Yard\" type=\"Node3D\"]\nscript = ExtResource(\"1_level\")\n\n[node name=\"Sun\" type=\"DirectionalLight3D\" parent=\".\"]\ntransform = Transform3D(1, 0, 0, 0, 0.5, 0.866, 0, -0.866, 0.5, 0, 4, 0)\nshadow_enabled = true\n\n[node name=\"Rooms\" type=\"Node3D\" parent=\".\"]\n\n[node name=\"Grill\" parent=\"Rooms\" instance=ExtResource(\"2_grill\")]\ntransform = Transform3D(0.9397, 0, 0.342, 0, 1, 0, -0.342, 0, 0.9397, -7.4, 0.2, -10.6)\n\n[node name=\"Tree\" parent=\"Rooms\" groups=[\"shade\", \"tall [old]\"] instance=ExtResource(\"3_tree\")]\n\n[node name=\"Model\" parent=\"Rooms/Grill\"]\nvisible = false\n\n[node name=\"Note\" type=\"Label3D\" parent=\"Rooms\"]\nunique_name_in_owner = true\ntext = \"a\n[node name=\\\"x\\\" type=\\\"Node\\\"]\nend\"\npixel_size = 0.01\n\n[connection signal=\"ready\" from=\".\" to=\".\" method=\"_go\"]\n";

    fn describe_yard() -> SceneInfo {
        describe(Path::new("/nowhere"), "game/yard.tscn", YARD, 0)
    }

    #[test]
    fn a_scene_lists_its_own_nodes_and_what_they_place() {
        let info = describe_yard();
        let paths: Vec<&str> = info.nodes.iter().map(|n| n.path.as_str()).collect();
        assert_eq!(paths, [".", "Sun", "Rooms", "Rooms/Grill", "Rooms/Tree", "Rooms/Note"]);
        let grill = &info.nodes[3];
        assert_eq!((grill.scene.as_str(), grill.class.as_str(), grill.depth), ("game/hangout/grill.tscn", "", 2));
        assert_eq!(info.nodes[4].model, "art/props/tree.glb");
        assert_eq!(info.nodes[0].script, "game/level.gd");
        assert_eq!(info.placed, 2);
        // A sun makes it a level; the change to a node inside the grill is not a node of this scene.
        assert_eq!((info.kind.as_str(), info.dim.as_str(), info.root.as_str()), ("level", "3d", "Node3D"));
        assert_eq!(info.nodes[5].line, 27);
    }

    #[test]
    fn kinds_follow_the_root_what_is_placed_and_what_draws() {
        let object = "[gd_scene format=3]\n[ext_resource type=\"PackedScene\" path=\"res://a.glb\" id=\"1\"]\n[node name=\"Grill\" type=\"StaticBody3D\"]\n[node name=\"Model\" parent=\".\" instance=ExtResource(\"1\")]\n";
        assert_eq!(describe(Path::new("/x"), "g.tscn", object, 2).kind, "object");
        let ui = "[gd_scene format=3]\n[node name=\"Feed\" type=\"SubViewport\"]\n[node name=\"Screen\" type=\"Control\" parent=\".\"]\n[node name=\"Bg\" type=\"ColorRect\" parent=\"Screen\"]\n";
        let info = describe(Path::new("/x"), "p.tscn", ui, 0);
        assert_eq!((info.kind.as_str(), info.dim.as_str()), ("ui", "ui"));
        let two = "[gd_scene format=3]\n[node name=\"Map\" type=\"Node2D\"]\n[node name=\"Tiles\" type=\"TileMapLayer\" parent=\".\"]\n";
        assert_eq!(describe(Path::new("/x"), "m.tscn", two, 0).kind, "2d");
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("yard.gd"), "extends Node3D\nfunc _ready():\n\tpass\n").unwrap();
        std::fs::write(dir.path().join("grass.gd"), "@tool\nextends Node3D\n").unwrap();
        let built = "[gd_scene format=3]\n[ext_resource type=\"Script\" path=\"res://yard.gd\" id=\"1\"]\n[node name=\"Yard\" type=\"Node3D\"]\nscript = ExtResource(\"1\")\n";
        let info = describe(dir.path(), "yard.tscn", built, 0);
        assert_eq!((info.kind.as_str(), info.built_by.as_str()), ("script", "yard.gd"));
        // A @tool script draws in the editor too: the scene is an object like any other.
        assert_eq!(describe(dir.path(), "grass.tscn", &built.replace("yard.gd", "grass.gd"), 1).kind, "object");
        let inherited = "[gd_scene format=3]\n[ext_resource type=\"PackedScene\" path=\"res://base.tscn\" id=\"1\"]\n[node name=\"Big\" instance=ExtResource(\"1\")]\n";
        assert_eq!(describe(Path::new("/x"), "big.tscn", inherited, 1).inherits, "base.tscn");
    }

    #[test]
    fn the_project_listing_counts_who_places_each_scene() {
        let dir = tempfile::tempdir().unwrap();
        let write = |rel: &str, body: &str| {
            let p = dir.path().join(rel);
            std::fs::create_dir_all(p.parent().unwrap()).unwrap();
            std::fs::write(p, body).unwrap();
        };
        write("project.godot", "[application]\nrun/main_scene=\"res://game/yard.tscn\"\n");
        write("game/yard.tscn", YARD);
        write("game/hangout/grill.tscn", "[gd_scene format=3]\n[node name=\"Grill\" type=\"MeshInstance3D\"]\n");
        write("game/spawn.gd", "const GRILL := preload(\"res://game/hangout/grill.tscn\")\n");
        write(".godot/x.tscn", "[gd_scene format=3]\n");
        write("addons/a/b.tscn", "[gd_scene format=3]\n");
        let rows = list(dir.path());
        let got: Vec<(&str, &str, usize, bool)> = rows.iter().map(|r| (r.path.as_str(), r.kind.as_str(), r.used_by, r.main)).collect();
        assert_eq!(got, [("game/hangout/grill.tscn", "object", 2, false), ("game/yard.tscn", "level", 0, true)]);
        assert_eq!(used_by(dir.path(), "game/hangout/grill.tscn"), 2);
    }

    /// The lines of `after` that differ from `before` (same line count), 1-based.
    fn changed(before: &str, after: &str) -> Vec<usize> {
        let (a, b): (Vec<&str>, Vec<&str>) = (before.split('\n').collect(), after.split('\n').collect());
        assert_eq!(a.len(), b.len());
        (0..a.len()).filter(|i| a[*i] != b[*i]).map(|i| i + 1).collect()
    }
    fn set(key: &str, value: Option<&str>) -> Vec<(String, Option<String>)> {
        vec![(key.to_owned(), value.map(str::to_owned))]
    }

    #[test]
    fn moving_a_node_changes_its_transform_line_and_nothing_else() {
        let moved = "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -4.4, 0.2, -11.2)";
        let after = set_props(YARD, "Rooms/Grill", &set("transform", Some(moved))).unwrap();
        assert_eq!(changed(YARD, &after), [20]);
        assert_eq!(after.split('\n').nth(19).unwrap(), format!("transform = {moved}"));
        // The same value again is the same file, byte for byte.
        assert_eq!(set_props(&after, "Rooms/Grill", &set("transform", Some(moved))).unwrap(), after);
        // And back: the original file, byte for byte.
        let back = set_props(&after, "Rooms/Grill", &set("transform", Some("Transform3D(0.9397, 0, 0.342, 0, 1, 0, -0.342, 0, 0.9397, -7.4, 0.2, -10.6)"))).unwrap();
        assert_eq!(back, YARD);
    }

    #[test]
    fn a_node_with_no_transform_gains_one_line_and_loses_it_again() {
        let moved = "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)";
        let after = set_props(YARD, "Rooms/Tree", &set("transform", Some(moved))).unwrap();
        let lines: Vec<&str> = after.split('\n').collect();
        assert_eq!(lines.len(), YARD.split('\n').count() + 1);
        assert_eq!(lines[22], format!("transform = {moved}"));
        assert!(lines[21].starts_with("[node name=\"Tree\""));
        // Back at the origin Godot writes no line: taking it out gives the original file.
        assert_eq!(set_props(&after, "Rooms/Tree", &set("transform", None)).unwrap(), YARD);
        // Taking out what isn't there changes nothing.
        assert_eq!(set_props(YARD, "Rooms/Tree", &set("transform", None)).unwrap(), YARD);
        // The root, and a node whose first lines are Node's own properties.
        let root = set_props(YARD, ".", &set("transform", Some(moved))).unwrap();
        assert_eq!(root.split('\n').nth(10).unwrap(), format!("transform = {moved}"));
        let note = set_props(YARD, "Rooms/Note", &set("transform", Some(moved))).unwrap();
        let note_lines: Vec<&str> = note.split('\n').collect();
        assert_eq!(note_lines[27], "unique_name_in_owner = true");
        assert_eq!(note_lines[28], format!("transform = {moved}"));
        assert_eq!(note_lines[29], "text = \"a");
    }

    #[test]
    fn a_new_line_goes_after_a_description_over_several_lines() {
        let text = "[gd_scene format=3]\n\n[node name=\"A\" type=\"Node3D\"]\neditor_description = \"two\nlines\"\nvisible = false\n";
        let moved = "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)";
        let after = set_props(text, ".", &set("transform", Some(moved))).unwrap();
        assert_eq!(after, text.replace("lines\"\n", &format!("lines\"\ntransform = {moved}\n")));
        assert_eq!(set_props(&after, ".", &set("transform", None)).unwrap(), text);
    }

    #[test]
    fn a_node_whose_lines_end_inside_a_value_is_not_changed() {
        let moved = "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)";
        for text in [
            "[gd_scene format=3]\n\n[node name=\"A\" type=\"Node3D\"]\nunique_name_in_owner = PackedVector3Array(true\nvisible = false\n",
            "[gd_scene format=3]\n\n[node name=\"A\" type=\"Node3D\"]\neditor_description = \"never closed\nvisible = false\n",
        ] {
            let err = set_props(text, ".", &set("transform", Some(moved))).unwrap_err();
            assert!(err.to_string().contains("never closed"), "{err}");
        }
    }

    #[test]
    fn a_text_that_looks_like_a_header_is_not_one() {
        // The Label3D's text holds a whole line that reads as a node header: it stays one value of one node.
        let info = describe_yard();
        assert_eq!(info.nodes.len(), 6);
        let after = set_props(YARD, "Rooms/Note", &set("pixel_size", Some("0.02"))).unwrap();
        assert_eq!(changed(YARD, &after), [32]);
        // A value over several lines is replaced whole.
        let retitled = set_props(YARD, "Rooms/Note", &set("text", Some("\"one line\""))).unwrap();
        assert_eq!(retitled.split('\n').count(), YARD.split('\n').count() - 2);
        assert!(retitled.contains("text = \"one line\"\npixel_size = 0.01\n"));
    }

    #[test]
    fn nodes_of_placed_scenes_and_broken_values_are_refused() {
        let moved = "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)";
        // Rooms/Grill/Model is inside grill.tscn: the file only holds a change to it.
        let err = set_props(YARD, "Rooms/Grill/Model", &set("transform", Some(moved))).unwrap_err();
        assert!(err.to_string().contains("isn't a node this scene holds itself"), "{err}");
        assert!(set_props(YARD, "Nowhere", &set("transform", Some(moved))).is_err());
        for bad in ["Transform3D(1, 0", "1\n[node name=\"Evil\" type=\"Node\"]", "", "\"open"] {
            assert!(set_props(YARD, "Rooms/Grill", &set("transform", Some(bad))).is_err(), "{bad:?}");
        }
        assert!(set_props(YARD, "Rooms/Grill", &set("trans form", Some(moved))).is_err());
    }

    #[test]
    fn windows_line_endings_stay() {
        let crlf = YARD.replace('\n', "\r\n");
        let moved = "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -4.4, 0.2, -11.2)";
        let after = set_props(&crlf, "Rooms/Grill", &set("transform", Some(moved))).unwrap();
        assert_eq!(changed(&crlf, &after), [20]);
        assert!(after.contains(&format!("transform = {moved}\r\n")));
        let added = set_props(&crlf, "Rooms/Tree", &set("transform", Some(moved))).unwrap();
        assert_eq!(added.matches("\r\n").count(), crlf.matches("\r\n").count() + 1);
        assert_eq!(added.replace("\r\n", "\n").matches('\r').count(), 0);
    }
}
