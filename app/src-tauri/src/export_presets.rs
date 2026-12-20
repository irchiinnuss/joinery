//! `export_presets.cfg`: Godot's export presets, read and changed without losing anything.
//!
//! The file is Godot's own (a `ConfigFile`): `[preset.N]` holds a preset's name,
//! platform, filters and output path, `[preset.N.options]` its per-platform
//! options. Godot and its Export dialog stay the authority on what the keys
//! mean; the app only changes the few it shows and adds, duplicates or removes
//! whole presets. So the file is kept as the text it is: every line the app
//! does not change — unknown keys and sections, comments, blank lines, the
//! order, multi-line values, the line endings — is written back byte for byte.
//! A file that is read and written unchanged is the same file.

use std::collections::BTreeSet;
use std::ops::Range;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::commands::{project_name, resolve_project};
use crate::error::AppError;

pub const FILE: &str = "export_presets.cfg";

/// The platforms a preset can be added for, by the name Godot writes in `platform=`.
/// (The game can target any of them, whatever Joinery itself runs on.)
pub const PLATFORMS: &[&str] = &["macOS", "Linux", "Windows Desktop", "Web", "Android", "iOS"];

#[derive(Debug, Clone, PartialEq, Eq)]
enum Node {
    /// `[name]`, with its whole line as written.
    Section { name: String, raw: String },
    /// `key=value`. `raw` is the text as it stood, None once the value changed.
    Entry { key: String, key_text: String, value: String, raw: Option<String> },
    /// Blank lines, comments and anything not understood, kept as is.
    Other(String),
}

/// The file as its lines, in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Document {
    nodes: Vec<Node>,
    newline: &'static str,
    /// The file ends inside a value (a quote or bracket never closed): anything added
    /// after it would land inside that value, so no change is made.
    open: bool,
}

impl Default for Document {
    fn default() -> Self {
        Self { nodes: Vec::new(), newline: "\n", open: false }
    }
}

/// Where the value that starts at `from` ends: after the newline that closes it,
/// outside any string and any bracket (values such as scripts span lines). The flag
/// is false when the text ends with the value still open.
fn value_end(text: &str, from: usize) -> (usize, bool) {
    let bytes = text.as_bytes();
    let (mut i, mut in_string, mut depth) = (from, false, 0i32);
    while i < bytes.len() {
        match bytes[i] {
            b'\\' if in_string => i += 1,
            b'"' => in_string = !in_string,
            b'(' | b'[' | b'{' if !in_string => depth += 1,
            b')' | b']' | b'}' if !in_string => depth -= 1,
            b'\n' if !in_string && depth <= 0 => return (i + 1, true),
            _ => {}
        }
        i += 1;
    }
    (bytes.len(), !in_string && depth <= 0)
}

/// The key of a `key=value` line and where its `=` is: `(key, key as written, offset of '=')`.
fn split_key(line: &str) -> Option<(String, String, usize)> {
    let lead = line.len() - line.trim_start().len();
    let rest = &line[lead..];
    if let Some(inner) = rest.strip_prefix('"') {
        let mut escaped = false;
        for (i, c) in inner.char_indices() {
            match c {
                '\\' if !escaped => escaped = true,
                '"' if !escaped => {
                    let after = &inner[i + 1..];
                    let gap = after.len() - after.trim_start_matches([' ', '\t']).len();
                    if !after[gap..].starts_with('=') {
                        return None;
                    }
                    let written = &rest[..i + 2];
                    return Some((unescape(&inner[..i]), written.to_owned(), lead + i + 2 + gap));
                }
                '\n' => return None,
                _ => escaped = false,
            }
        }
        return None;
    }
    let eq = rest.find('=')?;
    let key = rest[..eq].trim();
    (!key.is_empty()).then(|| (key.to_owned(), key.to_owned(), lead + eq))
}

/// A Godot string literal's inside, with its escapes resolved.
fn unescape(inner: &str) -> String {
    let mut out = String::with_capacity(inner.len());
    let mut chars = inner.chars();
    while let Some(c) = chars.next() {
        if c != '\\' {
            out.push(c);
            continue;
        }
        match chars.next() {
            Some('n') => out.push('\n'),
            Some('t') => out.push('\t'),
            Some('r') => out.push('\r'),
            Some('b') => out.push('\u{8}'),
            Some('f') => out.push('\u{c}'),
            Some('u') => {
                let hex: String = chars.by_ref().take(4).collect();
                out.push(u32::from_str_radix(&hex, 16).ok().and_then(char::from_u32).unwrap_or('\u{fffd}'));
            }
            Some(other) => out.push(other),
            None => {}
        }
    }
    out
}

/// A string as Godot writes it in a config file: only `\` and `"` are escaped;
/// a newline stays a newline.
pub fn quote(text: &str) -> String {
    format!("\"{}\"", text.replace('\\', "\\\\").replace('"', "\\\""))
}

/// The strings of `"a", "b"` (the inside of a `PackedStringArray(...)`); None when it is anything else.
fn string_list(inner: &str) -> Option<Vec<Value>> {
    let mut out = Vec::new();
    let mut rest = inner.trim();
    while !rest.is_empty() {
        let body = rest.strip_prefix('"')?;
        let mut end = None;
        let mut escaped = false;
        for (i, c) in body.char_indices() {
            match c {
                '\\' if !escaped => escaped = true,
                '"' if !escaped => {
                    end = Some(i);
                    break;
                }
                _ => escaped = false,
            }
        }
        let end = end?;
        out.push(Value::String(unescape(&body[..end])));
        rest = body[end + 1..].trim_start();
        if !rest.is_empty() {
            rest = rest.strip_prefix(',')?.trim_start();
        }
    }
    Some(out)
}

/// A value as JSON, for the UI: strings, booleans, numbers and lists of strings
/// (`PackedStringArray(...)`). Anything else is None; the UI shows its text.
pub fn decode(raw: &str) -> Option<Value> {
    let raw = raw.trim();
    if let Some(inner) = raw.strip_prefix("PackedStringArray(").and_then(|r| r.strip_suffix(')')) {
        return string_list(inner).map(Value::Array);
    }
    match raw {
        "true" => return Some(Value::Bool(true)),
        "false" => return Some(Value::Bool(false)),
        _ => {}
    }
    if raw.len() >= 2 && raw.starts_with('"') && raw.ends_with('"') {
        let inner = &raw[1..raw.len() - 1];
        // One string only: no unescaped quote inside.
        let mut escaped = false;
        for c in inner.chars() {
            match c {
                '\\' if !escaped => escaped = true,
                '"' if !escaped => return None,
                _ => escaped = false,
            }
        }
        return (!escaped).then(|| Value::String(unescape(inner)));
    }
    if let Ok(n) = raw.parse::<i64>() {
        return Some(Value::from(n));
    }
    raw.parse::<f64>().ok().filter(|f| f.is_finite()).and_then(|f| serde_json::Number::from_f64(f).map(Value::Number))
}

/// A JSON value as Godot's text. Strings, booleans, numbers and lists of strings only.
pub fn encode(value: &Value) -> Result<String, String> {
    match value {
        Value::Array(items) if items.iter().all(Value::is_string) => {
            let quoted: Vec<String> = items.iter().filter_map(Value::as_str).map(quote).collect();
            Ok(format!("PackedStringArray({})", quoted.join(", ")))
        }
        Value::String(s) => Ok(quote(s)),
        Value::Bool(b) => Ok(b.to_string()),
        // Godot's int is 64-bit signed: a bigger whole number would read back as another.
        Value::Number(n) if n.is_i64() => Ok(n.to_string()),
        Value::Number(n) if n.is_u64() => Err("That number is too big for Godot.".into()),
        Value::Number(n) => {
            let text = n.to_string();
            Ok(if text.contains(['.', 'e', 'E']) { text } else { format!("{text}.0") })
        }
        _ => Err("Only text, on/off and numbers can be set here.".into()),
    }
}

impl Document {
    pub fn parse(text: &str) -> Self {
        let mut nodes = Vec::new();
        let mut open = false;
        let mut i = 0;
        while i < text.len() {
            let line_end = text[i..].find('\n').map_or(text.len(), |n| i + n + 1);
            let line = &text[i..line_end];
            let trimmed = line.trim();
            if trimmed.is_empty() || trimmed.starts_with(';') {
                nodes.push(Node::Other(line.to_owned()));
                i = line_end;
                continue;
            }
            if let Some(rest) = trimmed.strip_prefix('[') {
                if let Some(close) = rest.find(']') {
                    nodes.push(Node::Section { name: rest[..close].to_owned(), raw: line.to_owned() });
                    i = line_end;
                    continue;
                }
            }
            match split_key(line) {
                Some((key, key_text, eq)) => {
                    let (end, closed) = value_end(text, i + eq + 1);
                    open |= !closed;
                    let value = text[i + eq + 1..end].trim().to_owned();
                    nodes.push(Node::Entry { key, key_text, value, raw: Some(text[i..end].to_owned()) });
                    i = end;
                }
                None => {
                    nodes.push(Node::Other(line.to_owned()));
                    i = line_end;
                }
            }
        }
        Self { nodes, newline: if text.contains("\r\n") { "\r\n" } else { "\n" }, open }
    }

    pub fn render(&self) -> String {
        let mut out = String::new();
        for node in &self.nodes {
            match node {
                Node::Section { raw, .. } | Node::Other(raw) => out.push_str(raw),
                Node::Entry { raw: Some(raw), .. } => out.push_str(raw),
                Node::Entry { key_text, value, raw: None, .. } => {
                    out.push_str(key_text);
                    out.push('=');
                    out.push_str(value);
                    out.push_str(self.newline);
                }
            }
        }
        out
    }

    /// The nodes of section `name`: its header up to the next header.
    fn section(&self, name: &str) -> Option<Range<usize>> {
        let start = self.nodes.iter().position(|n| matches!(n, Node::Section { name: s, .. } if s == name))?;
        let end = self.nodes[start + 1..]
            .iter()
            .position(|n| matches!(n, Node::Section { .. }))
            .map_or(self.nodes.len(), |n| start + 1 + n);
        Some(start..end)
    }

    /// A key's value as written (`"text"`, `true`, `PackedStringArray()`).
    pub fn get(&self, section: &str, key: &str) -> Option<&str> {
        let range = self.section(section)?;
        self.nodes[range].iter().find_map(|n| match n {
            Node::Entry { key: k, value, .. } if k == key => Some(value.as_str()),
            _ => None,
        })
    }

    /// A key's value when it is one string.
    pub fn get_string(&self, section: &str, key: &str) -> Option<String> {
        match decode(self.get(section, key)?) {
            Some(Value::String(s)) => Some(s),
            _ => None,
        }
    }

    /// End the last line, so what is added next starts on its own.
    fn end_line(&mut self) {
        if let Some(Node::Section { raw, .. } | Node::Other(raw) | Node::Entry { raw: Some(raw), .. }) = self.nodes.last_mut() {
            if !raw.ends_with('\n') {
                raw.push_str(self.newline);
            }
        }
    }

    fn blank(&self) -> Node {
        Node::Other(self.newline.to_owned())
    }

    fn is_blank(node: &Node) -> bool {
        matches!(node, Node::Other(raw) if raw.trim().is_empty())
    }

    fn header(&self, name: &str) -> Node {
        Node::Section { name: name.to_owned(), raw: format!("[{name}]{}", self.newline) }
    }

    /// Add section `name` at the end, the way Godot lays one out.
    fn add_section(&mut self, name: &str) {
        self.end_line();
        if self.nodes.last().is_some_and(|n| !Self::is_blank(n)) {
            self.nodes.push(self.blank());
        }
        self.nodes.push(self.header(name));
        self.nodes.push(self.blank());
    }

    /// Set a key to `value` (Godot's text). An unchanged value leaves the line as it was.
    pub fn set(&mut self, section: &str, key: &str, value: &str) {
        if self.section(section).is_none() {
            self.add_section(section);
        }
        let range = self.section(section).expect("the section exists now");
        let mut last_entry = None;
        for i in range.clone() {
            if let Node::Entry { key: k, value: v, raw, .. } = &mut self.nodes[i] {
                if k == key {
                    if v != value {
                        *v = value.to_owned();
                        *raw = None;
                    }
                    return;
                }
                last_entry = Some(i);
            }
        }
        let at = match last_entry {
            Some(i) => {
                // A last entry with no newline (the file's end) gets one first.
                if let Node::Entry { raw: Some(raw), .. } = &mut self.nodes[i] {
                    if !raw.ends_with('\n') {
                        raw.push_str(self.newline);
                    }
                }
                i + 1
            }
            None => {
                let header = range.start;
                if let Node::Section { raw, .. } = &mut self.nodes[header] {
                    if !raw.ends_with('\n') {
                        raw.push_str(self.newline);
                    }
                }
                if self.nodes.get(header + 1).is_some_and(Self::is_blank) { header + 2 } else { header + 1 }
            }
        };
        let key_text = if key.chars().all(|c| c.is_ascii_alphanumeric() || "_/.-".contains(c)) { key.to_owned() } else { quote(key) };
        self.nodes.insert(at, Node::Entry { key: key.to_owned(), key_text, value: value.to_owned(), raw: None });
    }

    /// The preset numbers in the file, in the file's order.
    pub fn preset_indices(&self) -> Vec<u32> {
        self.nodes
            .iter()
            .filter_map(|n| match n {
                Node::Section { name, .. } => name.strip_prefix("preset.")?.parse().ok(),
                _ => None,
            })
            .collect()
    }

    fn fields(&self, section: &str) -> Vec<Field> {
        let Some(range) = self.section(section) else { return Vec::new() };
        self.nodes[range]
            .iter()
            .filter_map(|n| match n {
                Node::Entry { key, value, .. } => Some(Field { key: key.clone(), value: decode(value), raw: value.clone() }),
                _ => None,
            })
            .collect()
    }

    pub fn presets(&self) -> Vec<Preset> {
        self.preset_indices()
            .into_iter()
            .map(|index| {
                let section = format!("preset.{index}");
                let text = |key: &str| self.get_string(&section, key).unwrap_or_default();
                let flag = |key: &str| self.get(&section, key) == Some("true");
                Preset {
                    index,
                    name: text("name"),
                    platform: text("platform"),
                    runnable: flag("runnable"),
                    dedicated_server: flag("dedicated_server"),
                    export_filter: text("export_filter"),
                    include_filter: text("include_filter"),
                    exclude_filter: text("exclude_filter"),
                    export_path: text("export_path"),
                    custom_features: text("custom_features"),
                    fields: self.fields(&section),
                    options: self.fields(&format!("{section}.options")),
                }
            })
            .collect()
    }

    fn names(&self) -> BTreeSet<String> {
        self.preset_indices().into_iter().filter_map(|i| self.get_string(&format!("preset.{i}"), "name")).collect()
    }

    fn unique_name(&self, wanted: &str) -> String {
        let taken = self.names();
        if !taken.contains(wanted) {
            return wanted.to_owned();
        }
        (2..).map(|n| format!("{wanted} {n}")).find(|name| !taken.contains(name)).expect("some number is free")
    }

    /// The number a new preset gets: one past the highest in the file.
    fn next_index(&self) -> Result<u32, String> {
        match self.preset_indices().into_iter().max() {
            None => Ok(0),
            Some(m) => m.checked_add(1).ok_or_else(|| format!("{FILE} has a preset numbered {m}; no number is left after it.")),
        }
    }

    fn has(&self, index: u32) -> Result<String, String> {
        let section = format!("preset.{index}");
        self.section(&section).map(|_| section).ok_or_else(|| "That preset is no longer in the file.".to_owned())
    }

    /// Make one change. Nothing is changed when it is refused.
    pub fn apply(&mut self, op: &Op, defaults: &Defaults) -> Result<(), String> {
        if self.open {
            return Err(format!("{FILE} ends in the middle of a value (a quote or bracket that is never closed). Godot can't read it either; fix its end first."));
        }
        match op {
            Op::Add { platform, name, export_path } => {
                if !PLATFORMS.contains(&platform.as_str()) {
                    return Err(format!("{platform} isn't a platform a preset can be added for."));
                }
                let name = self.unique_name(name.as_deref().map(str::trim).filter(|n| !n.is_empty()).unwrap_or(short_name(platform)));
                let index = self.next_index()?;
                // Godot runs one preset per platform from its own run bar: the first one.
                let runnable = !self.presets().iter().any(|p| p.platform == *platform && p.runnable);
                let path = export_path.clone().unwrap_or_else(|| default_export_path(platform, &defaults.game));
                let section = format!("preset.{index}");
                self.add_section(&section);
                for (key, value) in [
                    ("name", quote(&name)),
                    ("platform", quote(platform)),
                    ("runnable", runnable.to_string()),
                    ("dedicated_server", "false".into()),
                    ("custom_features", quote("")),
                    ("export_filter", quote("all_resources")),
                    ("include_filter", quote("")),
                    ("exclude_filter", quote("")),
                    ("export_path", quote(&path)),
                ] {
                    self.set(&section, key, &value);
                }
                // Godot fills in the platform's other options with their defaults when it
                // loads the preset; the section itself has to exist.
                let options = format!("{section}.options");
                self.add_section(&options);
                self.set(&options, "custom_template/debug", &quote(""));
                self.set(&options, "custom_template/release", &quote(""));
                // Godot refuses an Apple export whose bundle identifier is empty, and its
                // own default is empty. A placeholder in the form Godot uses for Android
                // lets a new preset export; the user sets their own before shipping.
                if matches!(platform.as_str(), "macOS" | "iOS") {
                    self.set(&options, "application/bundle_identifier", &quote(&bundle_identifier(&defaults.game)));
                }
                Ok(())
            }
            Op::Duplicate { index } => {
                let from = self.has(*index)?;
                let name = self.unique_name(&format!("{} copy", self.get_string(&from, "name").unwrap_or_default()));
                let new = self.next_index()?;
                let to = format!("preset.{new}");
                self.end_line();
                // Both sections are copied before anything is added after them.
                let copies: Vec<Vec<Node>> = [(from.clone(), to.clone()), (format!("{from}.options"), format!("{to}.options"))]
                    .into_iter()
                    .filter_map(|(source, target)| {
                        let mut copy: Vec<Node> = self.nodes[self.section(&source)?].to_vec();
                        copy[0] = self.header(&target);
                        Some(copy)
                    })
                    .collect();
                for copy in copies {
                    if self.nodes.last().is_some_and(|n| !Self::is_blank(n)) {
                        self.nodes.push(self.blank());
                    }
                    self.nodes.extend(copy);
                    self.end_line();
                }
                self.set(&to, "name", &quote(&name));
                if self.get(&to, "runnable").is_some() {
                    self.set(&to, "runnable", "false");
                }
                Ok(())
            }
            Op::Remove { index } => {
                let section = self.has(*index)?;
                for name in [format!("{section}.options"), section] {
                    if let Some(range) = self.section(&name) {
                        self.nodes.drain(range);
                    }
                }
                // Godot reads preset.0, preset.1, … and stops at the first gap.
                for node in &mut self.nodes {
                    let Node::Section { name, raw } = node else { continue };
                    let Some(rest) = name.strip_prefix("preset.") else { continue };
                    let (number, tail) = rest.split_once('.').map_or((rest, ""), |(n, t)| (n, t));
                    let Ok(n) = number.parse::<u32>() else { continue };
                    if n > *index {
                        let renamed = if tail.is_empty() { format!("preset.{}", n - 1) } else { format!("preset.{}.{tail}", n - 1) };
                        *raw = raw.replacen(&format!("[{name}]"), &format!("[{renamed}]"), 1);
                        *name = renamed;
                    }
                }
                Ok(())
            }
            Op::Set { index, key, value, option } => {
                let section = self.has(*index)?;
                let key = key.trim();
                if key.is_empty() || key.contains(['\n', '=', '[', ']']) {
                    return Err("That isn't a setting of a preset.".into());
                }
                if !option && key == "platform" {
                    return Err("A preset keeps its platform. Add a new preset for another one.".into());
                }
                if !option && key == "name" {
                    let name = value.as_str().map(str::trim).unwrap_or_default();
                    if name.is_empty() {
                        return Err("A preset needs a name.".into());
                    }
                    let current = self.get_string(&section, "name").unwrap_or_default();
                    if name != current && self.names().contains(name) {
                        return Err(format!("Another preset is already named {name}."));
                    }
                    self.set(&section, "name", &quote(name));
                    return Ok(());
                }
                let text = encode(value)?;
                let section = if *option { format!("{section}.options") } else { section };
                self.set(&section, key, &text);
                Ok(())
            }
        }
    }
}

/// The name a new preset gets ("Windows Desktop" is Godot's platform name; the preset is "Windows").
fn short_name(platform: &str) -> &str {
    if platform == "Windows Desktop" { "Windows" } else { platform }
}

/// A file name made of `game`'s letters and digits, in lower case with dashes.
fn slug(game: &str) -> String {
    let mut out = String::new();
    for c in game.chars() {
        if c.is_alphanumeric() {
            out.extend(c.to_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-').to_owned();
    if out.is_empty() { "game".into() } else { out }
}

/// A placeholder bundle identifier for `game`: `com.example.` and the game's ASCII letters
/// and digits in lower case with dashes (all an identifier may hold besides dots).
fn bundle_identifier(game: &str) -> String {
    let mut out = String::new();
    for c in game.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
        } else if !out.is_empty() && !out.ends_with('-') {
            out.push('-');
        }
    }
    let out = out.trim_end_matches('-');
    format!("com.example.{}", if out.is_empty() { "game" } else { out })
}

/// Where a new preset for `platform` exports to, relative to the project: one folder per platform under `build/`.
pub fn default_export_path(platform: &str, game: &str) -> String {
    let shown: String = game.chars().filter(|c| !"/\\:*?\"<>|".contains(*c) && !c.is_control()).collect();
    let shown = if shown.trim().is_empty() { "Game".to_owned() } else { shown.trim().to_owned() };
    let slug = slug(game);
    match platform {
        "macOS" => format!("build/macos/{shown}.zip"),
        "Windows Desktop" => format!("build/windows/{shown}.exe"),
        "Web" => "build/web/index.html".into(),
        "Android" => format!("build/android/{slug}.apk"),
        "iOS" => format!("build/ios/{slug}.ipa"),
        _ => format!("build/linux/{slug}.x86_64"),
    }
}

/// What a new preset is named after.
#[derive(Debug, Clone, Default)]
pub struct Defaults {
    /// The game's name (project.godot `config/name`).
    pub game: String,
}

/// One change to the presets, made on the user's click.
#[derive(Debug, Clone, PartialEq, Deserialize)]
#[serde(tag = "op", rename_all = "snake_case")]
pub enum Op {
    /// A new preset for `platform` (one of `PLATFORMS`), named after it unless `name` is given.
    Add {
        platform: String,
        #[serde(default)]
        name: Option<String>,
        #[serde(default)]
        export_path: Option<String>,
    },
    Duplicate { index: u32 },
    Remove { index: u32 },
    /// Set one key of a preset (`option`: one of its per-platform options).
    Set {
        index: u32,
        key: String,
        value: Value,
        #[serde(default)]
        option: bool,
    },
}

/// One `key=value` of a preset.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Field {
    pub key: String,
    /// The value as JSON when it is text, on/off or a number; None for anything else.
    pub value: Option<Value>,
    /// The value as the file has it.
    pub raw: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Preset {
    /// Its number in the file (`[preset.N]`).
    pub index: u32,
    pub name: String,
    /// Godot's platform name: "macOS", "Linux", "Windows Desktop", "Web", "Android", "iOS".
    pub platform: String,
    pub runnable: bool,
    pub dedicated_server: bool,
    /// "all_resources", "scenes", "resources", "exclude" or "customized".
    pub export_filter: String,
    pub include_filter: String,
    pub exclude_filter: String,
    /// Where it exports to; relative paths are from the project folder. "" when unset.
    pub export_path: String,
    pub custom_features: String,
    /// Every key of `[preset.N]`, in the file's order.
    pub fields: Vec<Field>,
    /// Every key of `[preset.N.options]`, in the file's order.
    pub options: Vec<Field>,
}

/// The presets file as the UI sees it.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct PresetsFile {
    /// False when the project has no `export_presets.cfg` yet.
    pub exists: bool,
    /// The file's hash ("" when there is none): handed back with a change, so a
    /// file Godot rewrote meanwhile is noticed instead of overwritten.
    pub sha256: String,
    pub presets: Vec<Preset>,
    /// The platforms a preset can be added for.
    pub platforms: Vec<String>,
    /// True when the last change found the file changed on disk and wrote nothing.
    pub conflict: bool,
}

fn sha256_hex(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// The file's text; None when the project has none.
pub fn read_text(project: &Path) -> Result<Option<String>, AppError> {
    match std::fs::read(project.join(FILE)) {
        Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| AppError::Project(format!("{FILE} isn't text."))),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(AppError::Project(format!("{FILE}: {e}"))),
    }
}

fn shown(text: Option<&str>, conflict: bool) -> PresetsFile {
    PresetsFile {
        exists: text.is_some(),
        sha256: text.map(|t| sha256_hex(t.as_bytes())).unwrap_or_default(),
        presets: text.map(|t| Document::parse(t).presets()).unwrap_or_default(),
        platforms: PLATFORMS.iter().map(|p| (*p).to_owned()).collect(),
        conflict,
    }
}

/// The project's presets.
pub fn read(project: &Path) -> Result<PresetsFile, AppError> {
    Ok(shown(read_text(project)?.as_deref(), false))
}

/// The file's text after `ops`, without writing it: `(before, after)`.
pub fn planned(project: &Path, ops: &[Op]) -> Result<(Option<String>, String), AppError> {
    let before = read_text(project)?;
    let mut doc = before.as_deref().map(Document::parse).unwrap_or_default();
    let defaults = Defaults { game: project_name(project) };
    for op in ops {
        doc.apply(op, &defaults).map_err(AppError::Project)?;
    }
    Ok((before, doc.render()))
}

/// Make `ops` and write the file (in one step: a temporary file moved into place).
/// `base` is the hash the UI last read: when the file is no longer that, nothing
/// is written and the answer says `conflict` with the file as it is now.
pub fn change(project: &Path, ops: &[Op], base: &str) -> Result<PresetsFile, AppError> {
    let (before, after) = planned(project, ops)?;
    let now = before.as_deref().map(|t| sha256_hex(t.as_bytes())).unwrap_or_default();
    if now != base {
        return Ok(shown(before.as_deref(), true));
    }
    if before.as_deref() != Some(after.as_str()) {
        let target = project.join(FILE);
        let temp = project.join(format!(".{FILE}.{}.tmp", std::process::id()));
        std::fs::write(&temp, &after)
            .and_then(|()| std::fs::rename(&temp, &target))
            .map_err(|e| {
                let _ = std::fs::remove_file(&temp);
                AppError::Project(format!("Couldn't save {FILE}: {e}"))
            })?;
    }
    Ok(shown(Some(&after), false))
}

/// The project's export presets.
#[tauri::command]
pub async fn export_presets_read(project: String) -> Result<PresetsFile, AppError> {
    let dir = resolve_project(&project)?;
    tauri::async_runtime::spawn_blocking(move || read(&dir)).await.map_err(|e| AppError::Project(e.to_string()))?
}

/// Save `text` as `rel` of the project the way the Files view saves the user's own edit
/// (`joinery edit save`): a change titled "You edited <path>", accepted at once because
/// the user made it, on the Timeline and revertible. `now` is the file's hash on disk
/// ("" when it isn't there yet, and the save makes it). Ok(false): it changed on disk meanwhile.
pub async fn save_as_user_edit(dir: &Path, rel: &str, text: &str, now: &str) -> Result<bool, AppError> {
    let (repo, _) = crate::tools::repo_for(Some(dir), None);
    let p = dir.to_string_lossy().into_owned();
    let mut args = vec!["edit", "save", "--project", &p, "--path", rel];
    if now.is_empty() {
        args.push("--create");
    } else {
        args.extend(["--expect", now]);
    }
    match crate::cli::run_json_stdin(&repo, &args, Some(text)).await {
        Ok(_) => Ok(true),
        Err(AppError::Cli(message)) if message.contains("changed on disk") || message.contains("appeared on disk") => Ok(false),
        // A project wired to a Joinery from before `--create`: the first file is written
        // as it is (there is nothing to restore it to); every later save is a recorded edit.
        Err(AppError::Failed(f)) if now.is_empty() && f.stderr.contains("unrecognized arguments") => {
            let target = dir.join(rel);
            if target.exists() {
                return Ok(false);
            }
            std::fs::write(&target, text).map(|()| true).map_err(|e| AppError::Project(format!("Couldn't save {rel}: {e}")))
        }
        Err(e) => Err(e),
    }
}

/// Change the presets on the user's click (add, duplicate, remove, set a key) and
/// save the file as the user's own edit. `base` is the `sha256` of the last read.
#[tauri::command]
pub async fn export_presets_apply(project: String, ops: Vec<Op>, base: String) -> Result<PresetsFile, AppError> {
    let dir = resolve_project(&project)?;
    let (before, after) = planned(&dir, &ops)?;
    let now = before.as_deref().map(|t| sha256_hex(t.as_bytes())).unwrap_or_default();
    if now != base {
        return Ok(shown(before.as_deref(), true));
    }
    if before.as_deref() == Some(after.as_str()) {
        return Ok(shown(before.as_deref(), false));
    }
    if save_as_user_edit(&dir, FILE, &after, &now).await? {
        Ok(shown(Some(&after), false))
    } else {
        Ok(shown(read_text(&dir)?.as_deref(), true))
    }
}

// ---------- the project setting a macOS export needs ----------

const ETC2_SECTION: &str = "rendering";
const ETC2_KEY: &str = "textures/vram_compression/import_etc2_astc";

/// Whether `project.godot` has "Import ETC2 ASTC" on. A macOS export for Apple
/// silicon (arm64 or universal, the default) is refused by Godot without it.
pub fn etc2_astc(project_godot: &str) -> bool {
    Document::parse(project_godot).get(ETC2_SECTION, ETC2_KEY) == Some("true")
}

/// `project.godot` with "Import ETC2 ASTC" on; every other line as it was.
pub fn with_etc2_astc(project_godot: &str) -> String {
    let mut doc = Document::parse(project_godot);
    doc.set(ETC2_SECTION, ETC2_KEY, "true");
    doc.render()
}

/// What the project's own settings say about exporting.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ProjectSettings {
    /// "Import ETC2 ASTC" (Rendering › Textures › VRAM Compression) is on.
    pub etc2_astc: bool,
}

fn read_project_godot(dir: &Path) -> Result<String, AppError> {
    std::fs::read_to_string(dir.join("project.godot")).map_err(|e| AppError::Project(format!("project.godot: {e}")))
}

/// The project settings an export depends on.
#[tauri::command]
pub async fn export_project_settings(project: String) -> Result<ProjectSettings, AppError> {
    let dir = resolve_project(&project)?;
    Ok(ProjectSettings { etc2_astc: etc2_astc(&read_project_godot(&dir)?) })
}

/// Turn "Import ETC2 ASTC" on in `project.godot`, on the user's click, as their own edit.
#[tauri::command]
pub async fn export_turn_on_etc2_astc(project: String) -> Result<ProjectSettings, AppError> {
    let dir = resolve_project(&project)?;
    let before = read_project_godot(&dir)?;
    let after = with_etc2_astc(&before);
    if after != before && !save_as_user_edit(&dir, "project.godot", &after, &sha256_hex(before.as_bytes())).await? {
        return Err(AppError::Project("project.godot changed on disk meanwhile. Try again.".into()));
    }
    Ok(ProjectSettings { etc2_astc: true })
}

#[cfg(test)]
#[path = "fuzz/export_presets.rs"]
mod fuzz;

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// A file the way Godot writes one, plus what it never writes but must survive:
    /// comments, an unknown section, an unknown key, a quoted key, a multi-line value.
    const SAMPLE: &str = r##"; kept by hand
[runnable_presets]

"Windows Desktop"="Windows Desktop"

[preset.0]

name="Linux Dedicated Server"
platform="Linux"
runnable=true
dedicated_server=true
custom_features="dedicated_server"
export_filter="all_resources"
include_filter=""
exclude_filter="tests/*"
export_path="build/server/server.x86_64"
patches=PackedStringArray()
patch_delta_min_reduction=0.1
some_future_key={
"a": [1, 2],
"b": "x]y"
}
seed=0
script_export_mode=2

[preset.0.options]

custom_template/debug=""
binary_format/architecture="x86_64"
ssh_remote_deploy/run_script="#!/usr/bin/env bash
export DISPLAY=:0
unzip -o -q \"{temp_dir}/{archive_name}\" -d \"{temp_dir}\"
\"{temp_dir}/{exe_name}\" {cmd_args}"
; a note between keys
ssh_remote_deploy/port="22"

[preset.1]

name="Windows Desktop"
platform="Windows Desktop"
runnable=true
export_filter="all_resources"
exclude_filter="addons/joinery/*,tests/*"
export_path="build/windows/Yard Day.exe"
codesign/custom_options=PackedStringArray("a=b", "c")

[preset.1.options]

application/icon=""
codesign/enable=false

[some.other.section]

kept=true
"##;

    fn doc() -> Document {
        Document::parse(SAMPLE)
    }

    fn game() -> Defaults {
        Defaults { game: "Yard Day".into() }
    }

    #[test]
    fn a_file_read_and_written_unchanged_is_the_same_bytes() {
        assert_eq!(doc().render(), SAMPLE);
        // Windows line endings, no newline at the end, and text that isn't a config line.
        for text in ["[preset.0]\r\n\r\nname=\"A\"\r\nplatform=\"Web\"\r\n", "[preset.0]\nname=\"A\"", "", "\n\n", "loose words\n[open\nkey\n=x\n\"k\" =1\n"] {
            assert_eq!(Document::parse(text).render(), text, "{text:?}");
        }
    }

    #[test]
    fn a_file_that_ends_inside_a_value_is_not_changed() {
        // Cut off in the middle of a string or a bracket: what is added would land inside it.
        for text in ["[preset.0]\nname=\"A\"\n[preset.0.options]\nscript=\"#!/bin/sh", "[preset.0]\nname=\"A\"\nx={\n\"a\": 1", "[preset.0]\nname=\""] {
            let mut d = Document::parse(text);
            assert_eq!(d.render(), text);
            for op in [Op::Add { platform: "macOS".into(), name: None, export_path: None }, Op::Duplicate { index: 0 }, Op::Set { index: 0, key: "export_path".into(), value: json!("a"), option: false }] {
                assert!(d.apply(&op, &game()).unwrap_err().contains("never closed"), "{text:?}");
            }
            assert_eq!(d.render(), text);
        }
        // A file that merely lacks its last newline is changed as usual.
        let mut d = Document::parse("[preset.0]\nname=\"A\"");
        d.apply(&Op::Set { index: 0, key: "export_path".into(), value: json!("a"), option: false }, &game()).unwrap();
        assert_eq!(d.render(), "[preset.0]\nname=\"A\"\nexport_path=\"a\"\n");
    }

    #[test]
    fn a_preset_with_the_last_number_leaves_no_number_for_another() {
        let text = "[preset.4294967295]\nname=\"A\"\n";
        let mut d = Document::parse(text);
        assert!(d.apply(&Op::Add { platform: "macOS".into(), name: None, export_path: None }, &game()).unwrap_err().contains("no number is left"));
        assert!(d.apply(&Op::Duplicate { index: u32::MAX }, &game()).unwrap_err().contains("no number is left"));
        assert_eq!(d.render(), text);
    }

    #[test]
    fn presets_are_read_with_every_key_in_order() {
        let presets = doc().presets();
        assert_eq!(presets.len(), 2);
        let server = &presets[0];
        assert_eq!((server.index, server.name.as_str(), server.platform.as_str()), (0, "Linux Dedicated Server", "Linux"));
        assert!(server.runnable && server.dedicated_server);
        assert_eq!(server.exclude_filter, "tests/*");
        assert_eq!(server.export_path, "build/server/server.x86_64");
        let keys: Vec<&str> = server.fields.iter().map(|f| f.key.as_str()).collect();
        assert_eq!(&keys[..3], ["name", "platform", "runnable"]);
        // Values the UI can't edit as text, a switch or a number still come with their text.
        let patches = server.fields.iter().find(|f| f.key == "patches").unwrap();
        assert_eq!((patches.value.clone(), patches.raw.as_str()), (Some(json!([])), "PackedStringArray()"));
        let future = server.fields.iter().find(|f| f.key == "some_future_key").unwrap();
        assert!(future.raw.starts_with('{') && future.raw.ends_with('}') && future.raw.contains("\"x]y\""));
        assert_eq!(server.fields.iter().find(|f| f.key == "patch_delta_min_reduction").unwrap().value, Some(json!(0.1)));
        assert_eq!(server.fields.iter().find(|f| f.key == "seed").unwrap().value, Some(json!(0)));
        // A multi-line string is one value, with its escapes resolved.
        let script = server.options.iter().find(|f| f.key == "ssh_remote_deploy/run_script").unwrap();
        let text = script.value.as_ref().unwrap().as_str().unwrap();
        assert!(text.starts_with("#!/usr/bin/env bash\nexport DISPLAY=:0\nunzip -o -q \"{temp_dir}/"));
        assert_eq!(server.options.last().unwrap().key, "ssh_remote_deploy/port");
        assert_eq!(presets[1].export_path, "build/windows/Yard Day.exe");
    }

    #[test]
    fn setting_a_key_changes_only_its_line() {
        let mut d = doc();
        d.apply(&Op::Set { index: 0, key: "exclude_filter".into(), value: json!("tests/*,design/*"), option: false }, &game()).unwrap();
        d.apply(&Op::Set { index: 1, key: "codesign/enable".into(), value: json!(true), option: true }, &game()).unwrap();
        let expected = SAMPLE
            .replace("exclude_filter=\"tests/*\"", "exclude_filter=\"tests/*,design/*\"")
            .replace("codesign/enable=false", "codesign/enable=true");
        assert_eq!(d.render(), expected);
        // The same value again changes nothing.
        let mut same = doc();
        same.apply(&Op::Set { index: 0, key: "seed".into(), value: json!(0), option: false }, &game()).unwrap();
        assert_eq!(same.render(), SAMPLE);
    }

    #[test]
    fn a_new_key_goes_after_the_sections_last_key() {
        let mut d = doc();
        d.apply(&Op::Set { index: 1, key: "application/product_name".into(), value: json!("Yard \"Day\""), option: true }, &game()).unwrap();
        let expected = SAMPLE.replace("codesign/enable=false\n", "codesign/enable=false\napplication/product_name=\"Yard \\\"Day\\\"\"\n");
        assert_eq!(d.render(), expected);
        assert_eq!(d.get_string("preset.1.options", "application/product_name").as_deref(), Some("Yard \"Day\""));
        // In a file that ends without a newline, the new key still gets its own line.
        let mut open = Document::parse("[preset.0]\nname=\"A\"\n[preset.0.options]\nx=1");
        open.apply(&Op::Set { index: 0, key: "y".into(), value: json!(2.0), option: true }, &game()).unwrap();
        assert_eq!(open.render(), "[preset.0]\nname=\"A\"\n[preset.0.options]\nx=1\ny=2.0\n");
        // A preset whose options section is missing gets one.
        let mut bare = Document::parse("[preset.0]\n\nname=\"A\"\n");
        bare.apply(&Op::Set { index: 0, key: "a/b".into(), value: json!(""), option: true }, &game()).unwrap();
        assert_eq!(bare.render(), "[preset.0]\n\nname=\"A\"\n\n[preset.0.options]\n\na/b=\"\"\n");
    }

    #[test]
    fn names_stay_unique_and_the_platform_stays() {
        let mut d = doc();
        let set = |key: &str, value: Value| Op::Set { index: 0, key: key.into(), value, option: false };
        assert_eq!(d.apply(&set("name", json!("Windows Desktop")), &game()).unwrap_err(), "Another preset is already named Windows Desktop.");
        assert_eq!(d.apply(&set("name", json!("  ")), &game()).unwrap_err(), "A preset needs a name.");
        assert!(d.apply(&set("platform", json!("Web")), &game()).is_err());
        assert!(d.apply(&set("patches", json!([1])), &game()).is_err());
        assert!(d.apply(&Op::Set { index: 7, key: "seed".into(), value: json!(1), option: false }, &game()).is_err());
        assert_eq!(d.render(), SAMPLE, "a refused change changes nothing");
        d.apply(&set("name", json!("Server")), &game()).unwrap();
        assert_eq!(d.presets()[0].name, "Server");
    }

    #[test]
    fn a_first_preset_makes_the_file_godot_expects() {
        let mut d = Document::default();
        d.apply(&Op::Add { platform: "macOS".into(), name: None, export_path: None }, &game()).unwrap();
        assert_eq!(
            d.render(),
            "[preset.0]\n\nname=\"macOS\"\nplatform=\"macOS\"\nrunnable=true\ndedicated_server=false\ncustom_features=\"\"\nexport_filter=\"all_resources\"\ninclude_filter=\"\"\nexclude_filter=\"\"\nexport_path=\"build/macos/Yard Day.zip\"\n\n[preset.0.options]\n\ncustom_template/debug=\"\"\ncustom_template/release=\"\"\napplication/bundle_identifier=\"com.example.yard-day\"\n"
        );
        // Only an Apple preset gets the placeholder; a name with no ASCII letters still gets one.
        let mut linux = Document::default();
        linux.apply(&Op::Add { platform: "Linux".into(), name: None, export_path: None }, &game()).unwrap();
        assert!(!linux.render().contains("bundle_identifier"));
        assert_eq!(bundle_identifier("Ёлка!"), "com.example.game");
        assert_eq!(bundle_identifier("  My Game 2: Żółw "), "com.example.my-game-2-w");
        assert!(d.apply(&Op::Add { platform: "Amiga".into(), name: None, export_path: None }, &game()).is_err());
    }

    #[test]
    fn every_platform_can_be_added_after_the_existing_presets() {
        let mut d = doc();
        for platform in PLATFORMS {
            d.apply(&Op::Add { platform: (*platform).to_owned(), name: None, export_path: None }, &game()).unwrap();
        }
        let text = d.render();
        assert!(text.starts_with(SAMPLE), "what was there is untouched");
        let presets = Document::parse(&text).presets();
        assert_eq!(presets.iter().map(|p| p.index).collect::<Vec<_>>(), (0..8).collect::<Vec<_>>());
        let named: Vec<(&str, &str, bool, &str)> = presets[2..].iter().map(|p| (p.name.as_str(), p.platform.as_str(), p.runnable, p.export_path.as_str())).collect();
        assert_eq!(
            named,
            [
                ("macOS", "macOS", true, "build/macos/Yard Day.zip"),
                // Linux and Windows already have a preset that runs.
                ("Linux", "Linux", false, "build/linux/yard-day.x86_64"),
                ("Windows", "Windows Desktop", false, "build/windows/Yard Day.exe"),
                ("Web", "Web", true, "build/web/index.html"),
                ("Android", "Android", true, "build/android/yard-day.apk"),
                ("iOS", "iOS", true, "build/ios/yard-day.ipa"),
            ]
        );
        // A second one of a platform gets its own name.
        d.apply(&Op::Add { platform: "Web".into(), name: None, export_path: Some("out/web/index.html".into()) }, &game()).unwrap();
        let last = d.presets().pop().unwrap();
        assert_eq!((last.name.as_str(), last.export_path.as_str()), ("Web 2", "out/web/index.html"));
    }

    #[test]
    fn a_duplicate_copies_every_key_under_a_new_name() {
        let mut d = doc();
        d.apply(&Op::Duplicate { index: 0 }, &game()).unwrap();
        let text = d.render();
        assert!(text.starts_with(SAMPLE));
        let presets = d.presets();
        let (from, copy) = (&presets[0], &presets[2]);
        assert_eq!((copy.index, copy.name.as_str()), (2, "Linux Dedicated Server copy"));
        assert!(!copy.runnable, "one preset per platform runs");
        assert_eq!(copy.options, from.options);
        let rest = |p: &Preset| p.fields.iter().filter(|f| f.key != "name" && f.key != "runnable").cloned().collect::<Vec<_>>();
        assert_eq!(rest(copy), rest(from));
        // The comment between its option keys came along.
        assert_eq!(text.matches("; a note between keys").count(), 2);
        // A file with no newline at its end is closed before the copy.
        let mut open = Document::parse("[preset.0]\nname=\"A\"\n[preset.0.options]\nx=1");
        open.apply(&Op::Duplicate { index: 0 }, &game()).unwrap();
        assert_eq!(open.render(), "[preset.0]\nname=\"A\"\n[preset.0.options]\nx=1\n\n[preset.1]\nname=\"A copy\"\n\n[preset.1.options]\nx=1\n");
    }

    #[test]
    fn removing_a_preset_renumbers_the_ones_after_it() {
        let mut d = doc();
        d.apply(&Op::Remove { index: 0 }, &game()).unwrap();
        let text = d.render();
        assert!(text.starts_with("; kept by hand\n[runnable_presets]\n\n\"Windows Desktop\"=\"Windows Desktop\"\n\n[preset.0]\n\nname=\"Windows Desktop\"\n"));
        assert!(text.contains("\n[preset.0.options]\n\napplication/icon=\"\"\n"));
        assert!(text.ends_with("[some.other.section]\n\nkept=true\n"));
        assert!(!text.contains("preset.1") && !text.contains("Dedicated"));
        assert_eq!(d.presets().len(), 1);
        assert!(d.apply(&Op::Remove { index: 1 }, &game()).is_err());
        d.apply(&Op::Remove { index: 0 }, &game()).unwrap();
        assert_eq!(d.render(), "; kept by hand\n[runnable_presets]\n\n\"Windows Desktop\"=\"Windows Desktop\"\n\n[some.other.section]\n\nkept=true\n");
    }

    #[test]
    fn etc2_astc_is_read_and_turned_on_in_project_godot() {
        let stock = "; Engine configuration file.\n; It's best edited using the editor UI and not directly.\n\nconfig_version=5\n\n[application]\n\nconfig/name=\"Yard Day\"\n\n[rendering]\n\nrenderer/rendering_method=\"mobile\"\n";
        assert!(!etc2_astc(stock));
        let on = with_etc2_astc(stock);
        assert_eq!(on, format!("{stock}textures/vram_compression/import_etc2_astc=true\n"));
        assert!(etc2_astc(&on));
        assert_eq!(with_etc2_astc(&on), on, "already on: nothing changes");
        // Off by name, and a project with no [rendering] section yet.
        let off = stock.replace("renderer/rendering_method=\"mobile\"", "textures/vram_compression/import_etc2_astc=false");
        assert!(!etc2_astc(&off));
        assert_eq!(with_etc2_astc(&off), off.replace("import_etc2_astc=false", "import_etc2_astc=true"));
        let bare = "config_version=5\n\n[application]\n\nconfig/name=\"A\"\n";
        assert_eq!(with_etc2_astc(bare), format!("{bare}\n[rendering]\n\ntextures/vram_compression/import_etc2_astc=true\n"));
    }

    #[test]
    fn values_go_to_json_and_back() {
        for (raw, value) in [("\"a \\\"b\\\" \\\\ c\"", json!("a \"b\" \\ c")), ("true", json!(true)), ("-3", json!(-3)), ("0.5", json!(0.5)), ("\"\"", json!(""))] {
            assert_eq!(decode(raw), Some(value.clone()), "{raw}");
            assert_eq!(encode(&value).unwrap(), raw);
        }
        for raw in ["[1, 2]", "\"a\", \"b\"", "null", "&\"name\"", "PackedStringArray(1)", "PackedStringArray(\"a\" \"b\")", "PackedInt32Array()"] {
            assert_eq!(decode(raw), None, "{raw}");
        }
        // A list of paths (a preset's chosen scenes) goes both ways.
        for (raw, value) in [("PackedStringArray()", json!([])), ("PackedStringArray(\"res://a.tscn\", \"res://b, c.tscn\")", json!(["res://a.tscn", "res://b, c.tscn"]))] {
            assert_eq!(decode(raw), Some(value.clone()), "{raw}");
            assert_eq!(encode(&value).unwrap(), raw);
        }
        assert!(encode(&json!(["a", 1])).is_err());
        assert_eq!(decode("\"tab\\there\\u0041\""), Some(json!("tab\thereA")));
        assert!(encode(&json!(null)).is_err());
        // Whole numbers are Godot's 64-bit int: the largest goes, one more is refused.
        assert_eq!(encode(&json!(i64::MAX)).unwrap(), "9223372036854775807");
        assert!(encode(&json!(u64::MAX)).is_err());
    }

    #[test]
    fn ops_come_from_the_ui_as_tagged_json() {
        let ops: Vec<Op> = serde_json::from_value(json!([
            { "op": "add", "platform": "Web" },
            { "op": "duplicate", "index": 0 },
            { "op": "remove", "index": 1 },
            { "op": "set", "index": 0, "key": "export_path", "value": "build/web/index.html" },
            { "op": "set", "index": 0, "key": "variant/thread_support", "value": true, "option": true },
        ]))
        .unwrap();
        assert_eq!(ops[0], Op::Add { platform: "Web".into(), name: None, export_path: None });
        assert_eq!(ops[4], Op::Set { index: 0, key: "variant/thread_support".into(), value: json!(true), option: true });
    }

    fn project(dir: &Path) -> std::path::PathBuf {
        let p = dir.join("game");
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("project.godot"), "[application]\n\nconfig/name=\"Yard Day\"\n").unwrap();
        p
    }

    #[test]
    fn the_first_change_creates_the_file_and_later_ones_keep_the_rest() {
        let d = tempfile::tempdir().unwrap();
        let game = project(d.path());
        let none = read(&game).unwrap();
        assert!(!none.exists && none.presets.is_empty() && none.sha256.is_empty());
        assert_eq!(none.platforms, PLATFORMS);
        let first = change(&game, &[Op::Add { platform: "Linux".into(), name: None, export_path: None }], "").unwrap();
        assert!(first.exists && !first.conflict);
        assert_eq!(first.presets[0].export_path, "build/linux/yard-day.x86_64");
        // By hand (or by Godot): a comment and an unknown key.
        let path = game.join(FILE);
        let edited = format!("; mine\n{}future/key=Vector2(1, 2)\n", std::fs::read_to_string(&path).unwrap());
        std::fs::write(&path, &edited).unwrap();
        // The UI still holds the old hash: nothing is written, and it gets the file as it is.
        let stale = change(&game, &[Op::Remove { index: 0 }], &first.sha256).unwrap();
        assert!(stale.conflict && stale.presets.len() == 1);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), edited);
        let next = change(&game, &[Op::Set { index: 0, key: "export_path".into(), value: json!("out/game.x86_64"), option: false }], &stale.sha256).unwrap();
        assert!(!next.conflict);
        let text = std::fs::read_to_string(&path).unwrap();
        assert_eq!(text, edited.replace("build/linux/yard-day.x86_64", "out/game.x86_64"));
        assert_eq!(next.sha256, sha256_hex(text.as_bytes()));
        // No temporary file is left beside it.
        let left: Vec<String> = std::fs::read_dir(&game).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).filter(|n| n.ends_with(".tmp")).collect();
        assert!(left.is_empty(), "{left:?}");
        // A refused change writes nothing either.
        assert!(change(&game, &[Op::Remove { index: 9 }], &next.sha256).is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), text);
    }
}
