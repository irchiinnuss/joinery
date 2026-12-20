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

/// Node-level properties Godot writes before a node's own (a new line goes after them when
/// Godot's own order for the section isn't known).
const BEFORE: &[&str] = &[
    "unique_name_in_owner", "process_mode", "process_priority", "process_physics_priority", "process_thread_group", "process_thread_group_order", "process_thread_messages",
    "physics_interpolation_mode", "auto_translate_mode", "editor_description",
];

/// A whole value as Godot's text format holds it: balanced and not empty. It may run over
/// several lines only inside a string (Godot keeps a text's line breaks as they are); a line
/// break anywhere else would start a line of its own, so it is refused.
fn whole_value(value: &str) -> bool {
    let (mut depth, mut in_string, mut escaped) = (0i32, false, false);
    for c in value.chars() {
        if in_string {
            if escaped {
                escaped = false;
            } else if c == '\\' {
                escaped = true;
            } else if c == '"' {
                in_string = false;
            }
            continue;
        }
        match c {
            '\n' | '\r' => return false,
            '"' => in_string = true,
            '(' | '[' | '{' => depth += 1,
            ')' | ']' | '}' => {
                depth -= 1;
                if depth < 0 {
                    return false;
                }
            }
            _ => {}
        }
    }
    !value.trim().is_empty() && depth == 0 && !in_string
}

/// What an `[ext_resource]` line says of a file besides its path: Godot's type for it,
/// and its uid when the file has one.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ExtInfo {
    pub kind: String,
    pub uid: String,
}

/// `Resource("res://…")`, Godot's own text for a resource file, → `res://…`.
fn resource_path(value: &str) -> Option<&str> {
    value.strip_prefix("Resource(\"")?.strip_suffix("\")").filter(|p| p.starts_with("res://") && !p.contains(['"', '\\', '\n', '\r']))
}

/// A `key="value"` from a line (`[gd_resource type="StandardMaterial3D" uid="uid://…"]`, `uid="uid://…"`).
fn quoted<'a>(line: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("{key}=\"");
    let at = line.match_indices(&needle).find(|(i, _)| *i == 0 || line.as_bytes()[i - 1] == b' ').map(|(i, _)| i)?;
    let rest = &line[at + needle.len()..];
    rest.find('"').map(|end| &rest[..end])
}

/// Godot's type and uid for a project file, as its `[ext_resource]` line gives them: a
/// script or shader by its kind (uid from its `.uid`), a scene or resource from its own
/// header, an imported file from its import settings.
pub fn ext_info(project: &Path, path: &str) -> ExtInfo {
    let full = project.join(path.trim_start_matches("res://"));
    let first_lines = |file: &Path| std::fs::read_to_string(file).map(|t| t.lines().take(24).map(str::to_owned).collect::<Vec<_>>()).unwrap_or_default();
    let sidecar = |file: &Path| std::fs::read_to_string(file.with_extension(format!("{}.uid", file.extension().and_then(|e| e.to_str()).unwrap_or("")))).map(|t| t.trim().to_owned()).unwrap_or_default();
    let ext = full.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase();
    match ext.as_str() {
        "gd" | "cs" => ExtInfo { kind: "Script".into(), uid: sidecar(&full) },
        "gdshader" | "gdshaderinc" => ExtInfo { kind: if ext == "gdshader" { "Shader" } else { "ShaderInclude" }.into(), uid: sidecar(&full) },
        "tscn" | "tres" => {
            let head = first_lines(&full).into_iter().find(|l| l.starts_with("[gd_")).unwrap_or_default();
            let kind = if ext == "tscn" { "PackedScene".to_owned() } else { quoted(&head, "type").unwrap_or("Resource").to_owned() };
            ExtInfo { kind, uid: quoted(&head, "uid").unwrap_or("").to_owned() }
        }
        _ => {
            let lines = first_lines(&full.with_extension(format!("{ext}.import")));
            let value = |key: &str| lines.iter().find_map(|l| quoted(l, key)).unwrap_or("").to_owned();
            let kind = match (value("importer").as_str(), value("type").as_str()) {
                ("scene", _) => "PackedScene".to_owned(),
                // Godot names an imported picture or sound by what it is to the game.
                (_, "CompressedTexture2D") => "Texture2D".to_owned(),
                (_, "CompressedTexture3D") => "Texture3D".to_owned(),
                (_, t) if t.starts_with("AudioStream") => "AudioStream".to_owned(),
                (_, "") => "Resource".to_owned(),
                (_, t) => t.to_owned(),
            };
            ExtInfo { kind, uid: value("uid") }
        }
    }
}

/// `text` with an `[ext_resource]` line for `path` (the one it has, else a new one after
/// the others, its id new to the file and `load_steps` one more), and that line's id.
fn ext_resource(text: &str, path: &str, info: &dyn Fn(&str) -> ExtInfo) -> Result<(String, String), AppError> {
    let (lines, all) = sections(text);
    let exts: Vec<&Section> = all.iter().filter(|s| s.tag == "ext_resource").collect();
    if let Some(id) = exts.iter().find(|s| s.attrs.get("path").map(String::as_str) == Some(path)).and_then(|s| s.attrs.get("id")) {
        return Ok((text.to_owned(), id.clone()));
    }
    let ExtInfo { kind, uid } = info(path);
    let kind = if kind.chars().all(|c| c.is_ascii_alphanumeric() || c == '_') && !kind.is_empty() { kind } else { "Resource".to_owned() };
    let uid = if uid.starts_with("uid://") && uid[6..].chars().all(|c| c.is_ascii_alphanumeric()) { format!(" uid=\"{uid}\"") } else { String::new() };
    // Godot's ids are a number and five letters; these come from the path, so a save is the same twice.
    let mut hash: u64 = 0xcbf2_9ce4_8422_2325;
    for b in path.bytes() {
        hash = (hash ^ u64::from(b)).wrapping_mul(0x0100_0000_01b3);
    }
    let taken: BTreeSet<&str> = exts.iter().filter_map(|s| s.attrs.get("id").map(String::as_str)).collect();
    let mut n = exts.len() + 1;
    let id = loop {
        let mut letters = String::new();
        let mut h = hash ^ n as u64;
        for _ in 0..5 {
            letters.push(char::from_digit((h % 36) as u32, 36).unwrap_or('a'));
            h /= 36;
        }
        let id = format!("{n}_{letters}");
        if !taken.contains(id.as_str()) {
            break id;
        }
        n += 1;
    };
    let head = all.first().filter(|s| s.tag == "gd_scene");
    let ending = if head.and_then(|h| lines.get(h.header)).is_some_and(|l| l.ends_with('\r')) { "\r" } else { "" };
    let mut out: Vec<String> = lines.iter().map(|l| (*l).to_owned()).collect();
    let line = format!("[ext_resource type=\"{kind}\"{uid} path=\"{path}\" id=\"{id}\"]{ending}");
    match exts.last() {
        Some(last) => out.insert(last.header + 1, line),
        None => {
            let at = head.map_or(0, |h| h.header + 1);
            out.insert(at, line);
            out.insert(at, ending.to_owned());
        }
    }
    if let Some(h) = head {
        let header = &out[h.header];
        if let Some(at) = header.find("load_steps=") {
            let digits: String = header[at + 11..].chars().take_while(char::is_ascii_digit).collect();
            if let Ok(steps) = digits.parse::<u32>() {
                out[h.header] = format!("{}load_steps={}{}", &header[..at], steps + 1, &header[at + 11 + digits.len()..]);
            }
        }
    }
    Ok((out.join("\n"), id))
}

/// A node section's path from the root: "." for the root, else "Rooms/Grill".
fn node_path(s: &Section) -> String {
    let name = s.attrs.get("name").map(String::as_str).unwrap_or("");
    match s.attrs.get("parent").map(String::as_str) {
        None => ".".to_owned(),
        Some(".") => name.to_owned(),
        Some(p) => format!("{p}/{name}"),
    }
}

/// A section that makes a node of its own: a class, or a scene it places.
fn makes_node(s: &Section) -> bool {
    s.attrs.contains_key("type") || s.attrs.contains_key("instance")
}

/// Whether `node` is one an inherited scene holds from the scene it inherits: the root
/// places that scene, and neither the node nor any node above it is new in this file or
/// places a scene of its own (a node inside a placed scene is that scene's to change).
fn from_base(all: &[Section], node: &str) -> bool {
    let declared = |path: &str| all.iter().any(|s| s.tag == "node" && makes_node(s) && node_path(s) == path);
    let inherited = all.iter().find(|s| s.tag == "node" && !s.attrs.contains_key("parent")).is_some_and(|root| root.attrs.contains_key("instance"));
    let parts: Vec<&str> = node.split('/').collect();
    let named = |p: &&str| !p.is_empty() && *p != "." && *p != ".." && !p.contains(['"', '\\', '[', ']', '\n', '\r']);
    inherited && node != "." && parts.iter().all(named) && (1..=parts.len()).all(|n| !declared(&parts[..n].join("/")))
}

/// The section of one of this scene's own nodes: one it makes, or, in an inherited scene, the
/// section that changes a node it holds from its base (`[node name="Body" parent="."]`).
fn node_section<'s>(all: &'s [Section], node: &str) -> Result<&'s Section, AppError> {
    let base = from_base(all, node);
    all.iter()
        .filter(|s| s.tag == "node")
        .find(|s| node_path(s) == node && (makes_node(s) || base))
        .ok_or_else(|| AppError::Project(format!("{node} isn't a node this scene holds itself. Open the scene it belongs to and change it there.")))
}

/// `text` with an empty section for a node an inherited scene holds from its base, as Godot
/// writes one, when the file has none yet: in tree order, before the first node below it,
/// else after the last node.
fn with_base_section(text: &str, node: &str) -> String {
    let (lines, all) = sections(text);
    if !from_base(&all, node) || all.iter().any(|s| s.tag == "node" && node_path(s) == node) {
        return text.to_owned();
    }
    let (parent, name) = node.rsplit_once('/').unwrap_or((".", node));
    let ending = if lines.first().is_some_and(|l| l.ends_with('\r')) { "\r" } else { "" };
    let header = format!("[node name=\"{name}\" parent=\"{parent}\"]{ending}");
    let nodes: Vec<&Section> = all.iter().filter(|s| s.tag == "node").collect();
    let mut out: Vec<String> = lines.iter().map(|l| (*l).to_owned()).collect();
    let inside = format!("{node}/");
    if let Some(below) = nodes.iter().find(|s| node_path(s).starts_with(&inside)) {
        out.insert(below.header, ending.to_owned());
        out.insert(below.header, header);
    } else if let Some(last) = nodes.last() {
        let mut at = last.end;
        while at > last.header + 1 && lines[at - 1].trim().is_empty() {
            at -= 1;
        }
        out.insert(at, header);
        out.insert(at, ending.to_owned());
    }
    out.join("\n")
}

/// From a node's (or a built-in resource's) section to the built-in resource its property
/// `key` holds: `mesh = SubResource("BoxMesh_x")` → `[sub_resource … id="BoxMesh_x"]`.
fn sub_section<'s>(lines: &[&str], all: &'s [Section], from: &Section, key: &str) -> Result<&'s Section, AppError> {
    let id = prop(lines, from, key).and_then(|v| v.trim_end_matches('\r').strip_prefix("SubResource(\"")?.strip_suffix("\")"));
    id.and_then(|id| all.iter().find(|s| s.tag == "sub_resource" && s.attrs.get("id").map(String::as_str) == Some(id)))
        .ok_or_else(|| AppError::Project(format!("{key} isn't a resource this scene holds itself. Change it where it is kept.")))
}

/// `text` with the named properties of the node at `node` set (`Some(value)`, as Godot
/// writes it) or taken out (`None`). Only those lines change; a node that isn't the
/// scene's own (one inside a placed scene) is refused.
pub fn set_props(text: &str, node: &str, props: &[(String, Option<String>)]) -> Result<String, AppError> {
    set_props_at(text, node, &[], props, &|_| ExtInfo::default())
}

/// `set_props` on one of the scene's own built-in resources when `resource` names one (the
/// property path to it from the node: `["mesh"]`, `["environment", "sky"]`). A value that
/// names a resource file (`Resource("res://…")`) gets its `[ext_resource]` line (`info`
/// says its type) and is written as Godot writes it, `ExtResource("id")`.
pub fn set_props_at(text: &str, node: &str, resource: &[String], props: &[(String, Option<String>)], info: &dyn Fn(&str) -> ExtInfo) -> Result<String, AppError> {
    set_props_ordered(text, node, resource, props, &[], info)
}

/// The properties a section holds now, from line `from` up to `end`: each one's name, its
/// first line and how many lines its value takes.
fn entries(out: &[String], from: usize, end: usize) -> Vec<(String, usize, usize)> {
    let mut found = Vec::new();
    let (mut depth, mut in_string) = (0, false);
    let mut i = from;
    while i < end {
        let line = out[i].trim_end_matches('\r');
        let top = depth <= 0 && !in_string;
        scan(line, &mut depth, &mut in_string);
        let key = line.split_once(" = ").map(|(k, _)| k).filter(|k| !k.is_empty() && k.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '/'));
        if let (true, Some(key)) = (top, key) {
            let mut last = i;
            while (depth > 0 || in_string) && last + 1 < end {
                last += 1;
                scan(out[last].trim_end_matches('\r'), &mut depth, &mut in_string);
            }
            found.push((key.to_owned(), i, last - i + 1));
            i = last + 1;
        } else {
            i += 1;
        }
    }
    found
}

/// Where a new line for `key` goes among a section's lines. Godot applies a section's lines
/// in the order they are written and writes them in its own order (`order`: a class's
/// properties, then `script`, then the script's variables; a mesh before its surfaces'
/// materials, a shader before its parameters), so a line placed above one it depends on
/// would be dropped as the scene loads. It goes after the last line Godot writes before it;
/// with Godot's order not known, after the node-level lines at the top.
fn place(header: usize, have: &[(String, usize, usize)], key: &str, order: &[String]) -> usize {
    let rank = |k: &str| order.iter().position(|o| o == k);
    match rank(key) {
        Some(mine) => have.iter().filter(|(k, ..)| rank(k).is_some_and(|r| r < mine)).map(|(_, at, n)| at + n).max().unwrap_or(header + 1),
        None => {
            let mut at = header + 1;
            for (k, first, n) in have {
                if *first != at || !BEFORE.contains(&k.as_str()) {
                    break;
                }
                at = first + n;
            }
            at
        }
    }
}

/// `set_props_at` with Godot's own order for the section's lines (`order`: the property
/// names as Godot lists them for the node or resource), so each new line goes where Godot
/// itself would write it. A node an inherited scene holds from its base gets the section
/// Godot writes for a change to it, and loses it again once it holds nothing.
pub fn set_props_ordered(text: &str, node: &str, resource: &[String], props: &[(String, Option<String>)], order: &[String], info: &dyn Fn(&str) -> ExtInfo) -> Result<String, AppError> {
    for (key, value) in props {
        if !key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '/') || key.is_empty() {
            return Err(AppError::Project(format!("{key} isn't a property name.")));
        }
        if value.as_deref().is_some_and(|v| !whole_value(v)) {
            return Err(AppError::Project(format!("The new value of {key} isn't a whole value Godot can read.")));
        }
    }
    let mut text = text.to_owned();
    if resource.is_empty() {
        if props.iter().any(|(_, v)| v.is_some()) {
            text = with_base_section(&text, node);
        } else {
            // A base node this file changes nothing of: taking lines out of it changes nothing.
            let (_, all) = sections(&text);
            if from_base(&all, node) && !all.iter().any(|s| s.tag == "node" && node_path(s) == node) {
                return Ok(text);
            }
        }
    }
    let mut named: Vec<(String, Option<String>)> = Vec::with_capacity(props.len());
    for (key, value) in props {
        match value.as_deref().and_then(resource_path) {
            Some(path) => {
                // Refused before the file gains a line for a node it can't change.
                let (_, all) = sections(&text);
                node_section(&all, node)?;
                let (next, id) = ext_resource(&text, path, info)?;
                text = next;
                named.push((key.clone(), Some(format!("ExtResource(\"{id}\")"))));
            }
            None => named.push((key.clone(), value.clone())),
        }
    }
    let props = &named;
    let (lines, all) = sections(&text);
    let mut section = node_section(&all, node)?;
    let changes_base = resource.is_empty() && !makes_node(section) && section.attrs.keys().all(|k| k == "name" || k == "parent");
    for key in resource {
        section = sub_section(&lines, &all, section, key)?;
    }
    // A section whose lines end inside a value (a quote or bracket never closed): a line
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
    let mut changed = false;
    for (key, value) in props {
        let line = value.as_ref().map(|v| format!("{key} = {v}{ending}"));
        let have = entries(&out, section.header + 1, end);
        match (have.iter().find(|(k, ..)| k == key).map(|(_, at, n)| (*at, *n)), line) {
            (Some((at, count)), Some(line)) => {
                changed |= out[at..at + count].join("\n") != line;
                out.splice(at..at + count, [line]);
                end = end + 1 - count;
            }
            (Some((at, count)), None) => {
                out.drain(at..at + count);
                end -= count;
                changed = true;
            }
            (None, Some(line)) => {
                out.insert(place(section.header, &have, key, order), line);
                end += 1;
                changed = true;
            }
            (None, None) => {}
        }
    }
    // A section that changed a node of the base and now changes nothing goes (Godot writes none).
    if changes_base && changed && out[section.header + 1..end].iter().all(|l| l.trim().is_empty()) {
        out.drain(section.header..end);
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

    const CRATE: &str = "[gd_scene load_steps=4 format=3 uid=\"uid://c\"]\n\n[ext_resource type=\"Texture2D\" uid=\"uid://wood\" path=\"res://art/wood.png\" id=\"1_wood\"]\n\n[sub_resource type=\"StandardMaterial3D\" id=\"Mat_a\"]\nalbedo_texture = ExtResource(\"1_wood\")\n\n[sub_resource type=\"BoxMesh\" id=\"Box_a\"]\nmaterial = SubResource(\"Mat_a\")\nsize = Vector3(1, 2, 1)\n\n[node name=\"Crate\" type=\"MeshInstance3D\"]\nmesh = SubResource(\"Box_a\")\n\n[node name=\"Shape\" type=\"CollisionShape3D\" parent=\".\"]\n";
    fn at(path: &[&str]) -> Vec<String> {
        path.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn a_built_in_resource_is_changed_in_its_own_section() {
        // The crate's BoxMesh: its size line, and nothing else.
        let after = set_props_at(CRATE, ".", &at(&["mesh"]), &set("size", Some("Vector3(2, 2, 2)")), &|_| ExtInfo::default()).unwrap();
        assert_eq!(changed(CRATE, &after), [10]);
        assert_eq!(after.split('\n').nth(9).unwrap(), "size = Vector3(2, 2, 2)");
        // Two steps in: the mesh's material gains a colour line under its own header.
        let tinted = set_props_at(CRATE, ".", &at(&["mesh", "material"]), &set("albedo_color", Some("Color(1, 0, 0, 1)")), &|_| ExtInfo::default()).unwrap();
        assert!(tinted.contains("[sub_resource type=\"StandardMaterial3D\" id=\"Mat_a\"]\nalbedo_color = Color(1, 0, 0, 1)\nalbedo_texture"), "{tinted}");
        // A property that holds no built-in resource of this scene is refused.
        let err = set_props_at(CRATE, "Shape", &at(&["shape"]), &set("size", Some("Vector3(1, 1, 1)")), &|_| ExtInfo::default()).unwrap_err();
        assert!(err.to_string().contains("isn't a resource this scene holds itself"), "{err}");
    }

    #[test]
    fn a_resource_file_is_named_by_an_ext_resource_line() {
        let info = |path: &str| ExtInfo { kind: if path.ends_with(".png") { "Texture2D".into() } else { "BoxShape3D".into() }, uid: if path.ends_with("box.tres") { "uid://box1".into() } else { String::new() } };
        // A file the scene already names: its id, no new line.
        let same = set_props_at(CRATE, ".", &at(&["mesh", "material"]), &set("normal_texture", Some("Resource(\"res://art/wood.png\")")), &info).unwrap();
        assert!(same.contains("normal_texture = ExtResource(\"1_wood\")"));
        assert_eq!(same.split('\n').count(), CRATE.split('\n').count() + 1);
        // A new one: a line after the others, as Godot writes it, and one more load step.
        let shaped = set_props_at(CRATE, "Shape", &[], &set("shape", Some("Resource(\"res://art/box.tres\")")), &info).unwrap();
        let lines: Vec<&str> = shaped.split('\n').collect();
        assert!(lines[0].starts_with("[gd_scene load_steps=5 format=3"), "{}", lines[0]);
        let id = lines[3].strip_prefix("[ext_resource type=\"BoxShape3D\" uid=\"uid://box1\" path=\"res://art/box.tres\" id=\"").and_then(|r| r.strip_suffix("\"]")).expect(lines[3]);
        assert!(id.starts_with("2_") && id.len() == 7, "{id}");
        assert!(shaped.ends_with(&format!("[node name=\"Shape\" type=\"CollisionShape3D\" parent=\".\"]\nshape = ExtResource(\"{id}\")\n")), "{shaped}");
        // The same save twice is the same file.
        assert_eq!(set_props_at(CRATE, "Shape", &[], &set("shape", Some("Resource(\"res://art/box.tres\")")), &info).unwrap(), shaped);
        // A scene with no files yet gains its first line after the header.
        let bare = "[gd_scene format=3]\n\n[node name=\"Shape\" type=\"CollisionShape3D\"]\n";
        let first = set_props_at(bare, ".", &[], &set("shape", Some("Resource(\"res://art/box.tres\")")), &info).unwrap();
        assert!(first.starts_with("[gd_scene format=3]\n\n[ext_resource type=\"BoxShape3D\""), "{first}");
        assert!(first.contains("\"]\n\n[node name=\"Shape\""));
        // A node that isn't this scene's own gets no line, and the file is left alone.
        assert!(set_props_at(CRATE, "Nowhere", &[], &set("shape", Some("Resource(\"res://art/box.tres\")")), &info).is_err());
    }

    #[test]
    fn a_files_type_and_uid_come_from_the_file() {
        let dir = tempfile::tempdir().unwrap();
        let write = |rel: &str, body: &str| std::fs::write(dir.path().join(rel), body).unwrap();
        write("wood.png", "");
        write("wood.png.import", "[remap]\n\nimporter=\"texture\"\ntype=\"CompressedTexture2D\"\nuid=\"uid://wood\"\npath=\"res://.godot/imported/wood.ctex\"\n");
        write("tree.glb", "");
        write("tree.glb.import", "[remap]\n\nimporter=\"scene\"\nimporter_version=1\ntype=\"PackedScene\"\nuid=\"uid://tree\"\n");
        write("box.tres", "[gd_resource type=\"BoxShape3D\" format=3 uid=\"uid://box\"]\n\n[resource]\nsize = Vector3(2, 2, 2)\n");
        write("door.gd", "extends Node3D\n");
        write("door.gd.uid", "uid://door\n");
        write("creak.wav.import", "[remap]\nimporter=\"wav\"\ntype=\"AudioStreamWAV\"\nuid=\"uid://creak\"\n");
        let got = |p: &str| ext_info(dir.path(), p);
        assert_eq!(got("res://wood.png"), ExtInfo { kind: "Texture2D".into(), uid: "uid://wood".into() });
        assert_eq!(got("res://tree.glb"), ExtInfo { kind: "PackedScene".into(), uid: "uid://tree".into() });
        assert_eq!(got("res://box.tres"), ExtInfo { kind: "BoxShape3D".into(), uid: "uid://box".into() });
        assert_eq!(got("res://door.gd"), ExtInfo { kind: "Script".into(), uid: "uid://door".into() });
        assert_eq!(got("res://creak.wav").kind, "AudioStream");
        assert_eq!(got("res://gone.bin").kind, "Resource");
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

    fn names(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }
    /// Godot's own order for the lines of a MeshInstance3D with a script (scene_view.gd `_order`).
    const MESH_ORDER: &[&str] = &["unique_name_in_owner", "process_mode", "editor_description", "transform", "visible", "material_override", "cast_shadow", "mesh", "skin", "skeleton", "surface_material_override/0", "script", "speed", "tint"];
    const SHED: &str = "[gd_scene format=3]\n\n[ext_resource type=\"Script\" path=\"res://shed.gd\" id=\"1_shed\"]\n[ext_resource type=\"Shader\" path=\"res://glow.gdshader\" id=\"2_glow\"]\n\n[sub_resource type=\"BoxMesh\" id=\"Box_a\"]\n\n[sub_resource type=\"ShaderMaterial\" id=\"Glow_a\"]\nshader = ExtResource(\"2_glow\")\nshader_parameter/strength = 2.0\n\n[node name=\"Shed\" type=\"MeshInstance3D\"]\nmaterial_overlay = SubResource(\"Glow_a\")\nmesh = SubResource(\"Box_a\")\nscript = ExtResource(\"1_shed\")\nspeed = 3.5\n";

    #[test]
    fn a_new_line_goes_where_godot_writes_it() {
        let order = names(MESH_ORDER);
        let none = |_: &str| ExtInfo::default();
        // A script's variable after the script (above it, Godot would drop it as the scene loads).
        let tinted = set_props_ordered(SHED, ".", &[], &set("tint", Some("Color(1, 0, 0, 1)")), &order, &none).unwrap();
        assert!(tinted.ends_with("script = ExtResource(\"1_shed\")\nspeed = 3.5\ntint = Color(1, 0, 0, 1)\n"), "{tinted}");
        // A surface's material after the mesh; the node's place before both, where Godot writes it.
        let covered = set_props_ordered(SHED, ".", &[], &set("surface_material_override/0", Some("SubResource(\"Glow_a\")")), &order, &none).unwrap();
        assert!(covered.contains("mesh = SubResource(\"Box_a\")\nsurface_material_override/0 = SubResource(\"Glow_a\")\nscript = "), "{covered}");
        let moved = set_props_ordered(SHED, ".", &[], &set("transform", Some("Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)")), &order, &none).unwrap();
        assert!(moved.contains("[node name=\"Shed\" type=\"MeshInstance3D\"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)\nmaterial_overlay"), "{moved}");
        // A shader's parameter after the shader, in the material's own section.
        let material = names(&["resource_local_to_scene", "resource_name", "render_priority", "next_pass", "shader", "shader_parameter/strength", "shader_parameter/tint", "script"]);
        let glowing = set_props_ordered(SHED, ".", &names(&["material_overlay"]), &set("shader_parameter/tint", Some("Color(0, 1, 0, 1)")), &material, &none).unwrap();
        assert!(glowing.contains("shader = ExtResource(\"2_glow\")\nshader_parameter/strength = 2.0\nshader_parameter/tint = Color(0, 1, 0, 1)\n\n[node"), "{glowing}");
        let first = set_props_ordered(SHED, ".", &names(&["material_overlay"]), &set("render_priority", Some("1")), &material, &none).unwrap();
        assert!(first.contains("[sub_resource type=\"ShaderMaterial\" id=\"Glow_a\"]\nrender_priority = 1\nshader = "), "{first}");
        // Taken out and put back: the same file to the byte.
        assert_eq!(set_props_ordered(&tinted, ".", &[], &set("tint", None), &order, &none).unwrap(), SHED);
    }

    #[test]
    fn a_text_over_several_lines_is_one_value() {
        // Godot's text for a string keeps its line breaks: "two\nlines" is written over two lines.
        let two = "\"two\nlines with \\\"quotes\\\"\"";
        let after = set_props(YARD, "Rooms/Note", &set("text", Some(two))).unwrap();
        assert!(after.contains(&format!("unique_name_in_owner = true\ntext = {two}\npixel_size = 0.01\n")), "{after}");
        assert_eq!(describe(Path::new("/x"), "y.tscn", &after, 0).nodes.len(), 6);
        // The next edit of the same node reads it as one value too.
        let again = set_props(&after, "Rooms/Note", &set("text", Some("\"a\nb\nc\""))).unwrap();
        assert!(again.contains("text = \"a\nb\nc\"\npixel_size = 0.01\n"), "{again}");
        assert_eq!(set_props(&again, "Rooms/Note", &set("pixel_size", Some("0.02"))).unwrap().matches("pixel_size").count(), 1);
        // A line break outside a string would start a line of its own: refused.
        for bad in ["\"a\"\n[node name=\"Evil\" type=\"Node\"]", "Vector2(1,\n2)", "\"a\"\rb", "x)"] {
            assert!(set_props(YARD, "Rooms/Note", &set("text", Some(bad))).is_err(), "{bad:?}");
        }
    }

    const BASE_OF: &str = "[gd_scene format=3]\n\n[ext_resource type=\"PackedScene\" path=\"res://base.tscn\" id=\"1_base\"]\n[ext_resource type=\"PackedScene\" path=\"res://grill.tscn\" id=\"2_grill\"]\n\n[node name=\"Big\" instance=ExtResource(\"1_base\")]\n\n[node name=\"Extra\" type=\"Node3D\" parent=\"Body\"]\n\n[node name=\"Grill\" parent=\".\" instance=ExtResource(\"2_grill\")]\n\n[connection signal=\"ready\" from=\".\" to=\".\" method=\"_go\"]\n";

    #[test]
    fn an_inherited_scene_changes_its_bases_nodes_in_sections_of_their_own() {
        // Body comes from base.tscn: its change is a section naming it, before the node added under it.
        let shaded = set_props(BASE_OF, "Body", &set("cast_shadow", Some("0"))).unwrap();
        assert!(shaded.contains("[node name=\"Big\" instance=ExtResource(\"1_base\")]\n\n[node name=\"Body\" parent=\".\"]\ncast_shadow = 0\n\n[node name=\"Extra\""), "{shaded}");
        assert_eq!(describe(Path::new("/x"), "big.tscn", &shaded, 0).nodes.len(), 3, "a change to a base node is no node of this scene");
        // A second line joins it; the last one taken out takes the section with it.
        let two = set_props(&shaded, "Body", &set("visible", Some("false"))).unwrap();
        assert!(two.contains("[node name=\"Body\" parent=\".\"]\nvisible = false\ncast_shadow = 0\n\n"), "{two}");
        let one = set_props(&two, "Body", &set("visible", None)).unwrap();
        assert_eq!(one, shaded);
        assert_eq!(set_props(&one, "Body", &set("cast_shadow", None)).unwrap(), BASE_OF);
        // A node deeper in the base, with nothing below it here: after the last node.
        let inner = set_props(BASE_OF, "Body/Inner", &set("visible", Some("false"))).unwrap();
        assert!(inner.contains("instance=ExtResource(\"2_grill\")]\n\n[node name=\"Inner\" parent=\"Body\"]\nvisible = false\n\n[connection"), "{inner}");
        assert_eq!(set_props(&inner, "Body/Inner", &set("visible", None)).unwrap(), BASE_OF);
        // Taking out what isn't there adds nothing.
        assert_eq!(set_props(BASE_OF, "Body", &set("visible", None)).unwrap(), BASE_OF);
        // The inherited root is a node of this scene like any other.
        let shown = set_props(BASE_OF, ".", &set("visible", Some("true"))).unwrap();
        assert!(shown.contains("[node name=\"Big\" instance=ExtResource(\"1_base\")]\nvisible = true\n"), "{shown}");
        // Inside a placed scene, or below a node new in this file: not this scene's to change.
        for node in ["Grill/Model", "Body/Extra/Deep", "Body/../Grill", "Bo\"dy"] {
            assert!(set_props(BASE_OF, node, &set("visible", Some("false"))).is_err(), "{node}");
        }
        // A scene that inherits nothing has no base nodes: YARD's change to its grill's model stays refused.
        assert!(set_props(YARD, "Rooms/Grill/Model", &set("visible", Some("true"))).is_err());
    }
}
