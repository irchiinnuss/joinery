//! The Add-ons hub's backend (ADR 0097).
//!
//! Every add-on action is a fixed `joinery addons <action> … --project P --json`
//! command line built here from a typed operation (`Op`): the webview never
//! sends argv. Change actions (install, enable, disable, remove, configure) run
//! only because the user clicked in the hub; nothing else in the app, and no
//! agent, can reach them through this module. `configure` writes its settings
//! to the CLI's stdin, never to argv.
//!
//! Library imports are the user's own act too: on their Import click, the app
//! downloads the chosen items itself, from the hosts the reviewed manifest
//! declares, over https with no redirects, into the manifest's `writes`, and
//! records each file in `joinery.lock` as `origin: human-import`. This is a
//! Rust command the UI calls; it is never a tool, an MCP or a CLI verb an
//! agent could run.

use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::Url;
use tokio::io::AsyncWriteExt;

use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::{joinery_command, repo_for};

/// How long one `joinery addons` call may take.
const TIMEOUT: Duration = Duration::from_secs(120);
/// The largest file one import may download.
const MAX_FILE_BYTES: u64 = 512 * 1024 * 1024;
/// The most items one Import click may bring in.
const MAX_ITEMS: usize = 200;

fn bad(text: impl Into<String>) -> AppError {
    AppError::Project(text.into())
}

// -- the fixed operations -------------------------------------------------------

/// One `joinery addons` action. Each maps to exactly one command line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Op {
    List,
    /// An installed add-on's id, or a local manifest file to review.
    Info(String),
    /// A local manifest the user reviewed and confirmed; `example` adds
    /// `--allow-example` (only for the Joinery install's own examples).
    Install { file: String, by: String, example: bool },
    Enable(String),
    Disable(String),
    Remove(String),
    /// The settings themselves go on stdin (`configure_payload`).
    Configure(String),
}

/// An add-on id as the schema has it: lower case, digits, dots and dashes, 3 to 64.
pub fn check_id(id: &str) -> Result<&str, AppError> {
    let ok = (3..=64).contains(&id.len())
        && id.starts_with(|c: char| c.is_ascii_lowercase() || c.is_ascii_digit())
        && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '.' || c == '-');
    if ok {
        Ok(id)
    } else {
        Err(bad("That isn't an add-on Joinery knows."))
    }
}

/// A local manifest file: an absolute path to an existing `.json` file.
pub fn check_manifest_path(path: &str) -> Result<&str, AppError> {
    let p = Path::new(path);
    let ok = p.is_absolute()
        && p.extension().is_some_and(|e| e == "json")
        && !path.chars().any(char::is_control)
        && p.is_file();
    if ok {
        Ok(path)
    } else {
        Err(bad("Choose an add-on manifest file (a .json file)."))
    }
}

/// Who is installing or importing: one line, a name, not an option.
pub fn check_name(name: &str) -> Result<String, AppError> {
    let name = name.trim();
    if name.is_empty() {
        return Err(bad("Enter your name."));
    }
    if name.chars().count() > 64 || name.starts_with('-') || name.chars().any(char::is_control) {
        return Err(bad("Use a name of up to 64 characters on one line."));
    }
    Ok(name.to_owned())
}

impl Op {
    /// The command line for this action. Everything is checked first.
    pub fn argv(&self, project: &str) -> Result<Vec<String>, AppError> {
        let tail = ["--project", project, "--json"];
        let mut argv: Vec<String> = vec!["addons".into()];
        match self {
            Op::List => argv.push("list".into()),
            Op::Info(target) => {
                argv.push("info".into());
                if check_id(target).is_ok() {
                    argv.push(target.clone());
                } else {
                    argv.push(check_manifest_path(target)?.to_owned());
                }
            }
            Op::Install { file, by, example } => {
                argv.push("install".into());
                argv.push(check_manifest_path(file)?.to_owned());
                argv.push("--by".into());
                argv.push(check_name(by)?);
                // Only the user's Install press on the review step gets here.
                argv.push("--yes".into());
                if *example {
                    argv.push("--allow-example".into());
                }
            }
            Op::Enable(id) | Op::Disable(id) | Op::Remove(id) | Op::Configure(id) => {
                let action = match self {
                    Op::Enable(_) => "enable",
                    Op::Disable(_) => "disable",
                    Op::Remove(_) => "remove",
                    _ => "configure",
                };
                argv.push(action.into());
                argv.push(check_id(id)?.to_owned());
            }
        }
        argv.extend(tail.iter().map(|s| (*s).to_owned()));
        Ok(argv)
    }

    /// Whether this action changes anything (only from the user's click).
    pub fn changes(&self) -> bool {
        !matches!(self, Op::List | Op::Info(_))
    }
}

/// The one JSON line `configure` reads on stdin. Keys are manifest setting keys;
/// values are one line of text or yes/no. Nothing here ever goes to argv.
pub fn configure_payload(values: &Map<String, Value>) -> Result<String, AppError> {
    if values.len() > 64 {
        return Err(bad("Too many settings at once."));
    }
    for (key, value) in values {
        let key_ok = key.len() <= 64
            && key.starts_with(|c: char| c.is_ascii_alphabetic())
            && key.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
        if !key_ok {
            return Err(bad("That add-on has no such setting."));
        }
        match value {
            Value::Bool(_) => {}
            Value::String(s) if s.len() <= 4096 && !s.chars().any(char::is_control) => {}
            _ => return Err(bad("Each setting is one line of text, or yes or no.")),
        }
    }
    let mut line = serde_json::to_string(values).map_err(|e| bad(e.to_string()))?;
    line.push('\n');
    Ok(line)
}

/// The last line of `text` that is a JSON object.
fn last_json_object(text: &str) -> Option<Value> {
    text.lines()
        .rev()
        .filter(|l| l.trim_start().starts_with('{'))
        .find_map(|l| serde_json::from_str::<Value>(l).ok().filter(Value::is_object))
}

/// Run one operation from the app's own process (the user's environment, with
/// agent markers removed by `joinery_command`). `stdin` is written and closed.
async fn run(project: &str, op: &Op, stdin: Option<String>) -> Result<Value, AppError> {
    let dir = resolve_project(project)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let argv = op.argv(&dir.to_string_lossy())?;
    let args: Vec<&str> = argv.iter().map(String::as_str).collect();
    let mut command = joinery_command(&repo, &args);
    command
        .stdin(if stdin.is_some() { Stdio::piped() } else { Stdio::null() })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    let mut child = command.spawn().map_err(|e| AppError::Cli(format!("Couldn't run uv: {e}")))?;
    if let (Some(text), Some(mut pipe)) = (stdin, child.stdin.take()) {
        pipe.write_all(text.as_bytes()).await.map_err(|e| AppError::Cli(e.to_string()))?;
        drop(pipe);
    }
    let output = tokio::time::timeout(TIMEOUT, child.wait_with_output())
        .await
        .map_err(|_| AppError::Cli("Joinery took too long to answer.".into()))?
        .map_err(|e| AppError::Cli(e.to_string()))?;
    let stdout = String::from_utf8_lossy(&output.stdout);
    let parsed = last_json_object(&stdout);
    // The CLI's own words, verbatim.
    if let Some(Value::String(error)) = parsed.as_ref().and_then(|v| v.get("error")) {
        return Err(AppError::Cli(error.clone()));
    }
    match parsed {
        Some(value) if output.status.success() => Ok(value),
        // One short line; the command, exit code and stderr go to the Details sheet.
        _ => Err(crate::cli::failure(&args, output.status.code(), &String::from_utf8_lossy(&output.stderr))),
    }
}

/// The Joinery install's documentation examples (`addons/examples`).
fn examples_dir(project: &Path) -> PathBuf {
    repo_for(Some(project), None).0.join("addons").join("examples")
}

/// The Joinery install's bundled add-ons root (`addons/`).
fn bundled_addons_dir(project: &Path) -> PathBuf {
    repo_for(Some(project), None).0.join("addons")
}

fn is_example_file(project: &Path, file: &str) -> bool {
    let Ok(file) = Path::new(file).canonicalize() else { return false };
    examples_dir(project).canonicalize().is_ok_and(|dir| file.starts_with(dir))
}

// -- commands: reading -----------------------------------------------------------

/// `joinery addons list`.
#[tauri::command]
pub async fn addons_list(project: String) -> Result<Value, AppError> {
    run(&project, &Op::List, None).await
}

/// `joinery addons info <id | manifest>`.
#[tauri::command]
pub async fn addons_info(project: String, target: String) -> Result<Value, AppError> {
    run(&project, &Op::Info(target), None).await
}

/// Local manifests the hub lists beside the installed ones: the project's
/// `addons/*.addon.json`, Joinery's bundled add-ons (`addons/builtin/*.addon.json`
/// and `addons/<name>/addon.json`), and documentation examples.
#[tauri::command]
pub fn addons_available(project: String) -> Result<Vec<String>, AppError> {
    let dir = resolve_project(&project)?;
    let bundled = bundled_addons_dir(&dir);
    let mut out = Vec::new();
    for folder in [dir.join("addons"), bundled.join("builtin"), examples_dir(&dir)] {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        let mut found: Vec<String> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_file() && p.to_string_lossy().ends_with(".addon.json"))
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        found.sort();
        out.extend(found);
    }
    if let Ok(entries) = std::fs::read_dir(&bundled) {
        let mut subdirs: Vec<String> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .filter_map(|p| {
                let manifest = p.join("addon.json");
                manifest.is_file().then(|| manifest.to_string_lossy().into_owned())
            })
            .collect();
        subdirs.sort();
        out.extend(subdirs);
    }
    Ok(out)
}

/// One setting a manifest asks for. Never carries a value.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct ConfigField {
    pub key: String,
    pub label: String,
    pub kind: String,
    pub required: bool,
    pub choices: Vec<String>,
    pub default: Option<Value>,
    pub help: String,
}

/// The `config` entries of a manifest (values are never read from it).
pub fn config_fields(manifest: &Value) -> Vec<ConfigField> {
    let Some(list) = manifest.get("config").and_then(Value::as_array) else { return Vec::new() };
    list.iter()
        .filter_map(|f| {
            let s = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or_default().to_owned();
            let key = s("key");
            let kind = s("kind");
            if key.is_empty() || !["secret", "text", "choice", "bool"].contains(&kind.as_str()) {
                return None;
            }
            Some(ConfigField {
                label: if s("label").is_empty() { key.clone() } else { s("label") },
                key,
                required: f.get("required").and_then(Value::as_bool).unwrap_or(false),
                choices: f
                    .get("choices")
                    .and_then(Value::as_array)
                    .map(|c| c.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                    .unwrap_or_default(),
                // A secret never has a default; never pass one on.
                default: if kind == "secret" { None } else { f.get("default").cloned() },
                help: s("help"),
                kind,
            })
        })
        .collect()
}

/// The reviewed copy of an installed add-on's manifest.
fn installed_manifest(project: &Path, id: &str) -> Result<Value, AppError> {
    let id = check_id(id)?;
    let path = project.join(".joinery").join("addons").join(id).join("addon.json");
    let text = std::fs::read_to_string(&path).map_err(|_| bad(format!("{id} isn't set up on this computer.")))?;
    serde_json::from_str(&text).map_err(|_| bad(format!("{id}'s manifest can't be read.")))
}

/// The settings an add-on asks for, read from its manifest (installed id or local file).
#[tauri::command]
pub fn addons_config_fields(project: String, target: String) -> Result<Vec<ConfigField>, AppError> {
    let dir = resolve_project(&project)?;
    let manifest = if check_id(&target).is_ok() {
        installed_manifest(&dir, &target)?
    } else {
        let text = std::fs::read_to_string(check_manifest_path(&target)?).map_err(|e| bad(e.to_string()))?;
        serde_json::from_str(&text).map_err(|_| bad("That manifest can't be read."))?
    };
    Ok(config_fields(&manifest))
}

// -- commands: the user's changes (from clicks only) -------------------------------

/// Install a reviewed manifest: the user pressed Install on the review step.
#[tauri::command]
pub async fn addons_install(project: String, file: String, by: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let example = is_example_file(&dir, &file);
    run(&project, &Op::Install { file, by, example }, None).await
}

/// Turn an installed add-on on or off.
#[tauri::command]
pub async fn addons_set_enabled(project: String, id: String, on: bool) -> Result<Value, AppError> {
    let op = if on { Op::Enable(id) } else { Op::Disable(id) };
    run(&project, &op, None).await
}

/// Remove an add-on (the user confirmed). Files it made keep their records.
#[tauri::command]
pub async fn addons_remove(project: String, id: String) -> Result<Value, AppError> {
    run(&project, &Op::Remove(id), None).await
}

/// Save settings: one JSON object on stdin. The answer names keys, never values.
#[tauri::command]
pub async fn addons_configure(project: String, id: String, values: Map<String, Value>) -> Result<Value, AppError> {
    let payload = configure_payload(&values)?;
    run(&project, &Op::Configure(id), Some(payload)).await
}

// -- library imports ---------------------------------------------------------------

/// A library add-on's API block (`entry.api`) and the permissions that bound it.
#[derive(Debug, Clone, PartialEq)]
pub struct Library {
    pub id: String,
    pub hosts: Vec<String>,
    pub writes: Vec<String>,
    pub base_url: String,
    pub search: String,
    pub item: String,
    pub adapter: String,
}

impl Library {
    /// From a reviewed manifest: only a library that imports assets.
    pub fn from_manifest(manifest: &Value) -> Result<Library, AppError> {
        let s = |v: Option<&Value>| v.and_then(Value::as_str).unwrap_or_default().to_owned();
        let list = |v: Option<&Value>| -> Vec<String> {
            v.and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_owned).collect())
                .unwrap_or_default()
        };
        let perms = manifest.get("permissions");
        let api = manifest.pointer("/entry/api");
        if s(manifest.get("kind")) != "library"
            || perms.and_then(|p| p.get("imports_assets")).and_then(Value::as_bool) != Some(true)
            || api.is_none()
        {
            return Err(bad("Only a library add-on can import."));
        }
        Ok(Library {
            id: check_id(&s(manifest.get("id")))?.to_owned(),
            hosts: list(manifest.pointer("/permissions/network/hosts")).into_iter().map(|h| h.to_ascii_lowercase()).collect(),
            writes: list(manifest.pointer("/permissions/writes")),
            base_url: s(manifest.pointer("/entry/api/base_url")),
            search: s(manifest.pointer("/entry/api/search")),
            item: s(manifest.pointer("/entry/api/item")),
            adapter: s(manifest.pointer("/entry/api/adapter")),
        })
    }

    /// The folder imports land in: the literal start of the first `writes` glob.
    pub fn into_folder(&self) -> Result<String, AppError> {
        let first = self.writes.first().ok_or_else(|| bad("This library declares nowhere to write."))?;
        let mut parts = Vec::new();
        for part in first.split('/') {
            if part.contains(['*', '?', '[']) {
                break;
            }
            parts.push(part);
        }
        let folder = parts.join("/");
        if folder.is_empty() || !safe_relative(&folder) {
            return Err(bad("This library's writes don't name a folder."));
        }
        Ok(format!("{folder}/"))
    }
}

/// One file of a library item.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct ItemFile {
    pub url: String,
    pub name: String,
}

/// One item a library offers, as the hub shows it and imports it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct LibraryItem {
    pub id: String,
    pub name: String,
    /// The item's own SPDX licence id (e.g. CC0-1.0, CC-BY-4.0).
    pub licence: String,
    /// The item's page (https, on a declared host).
    pub page: String,
    /// A picture the webview can show: a local cached file, or a data URL.
    #[serde(default)]
    pub preview: String,
    /// Short facts ("5 maps · 2K · 18 MB").
    #[serde(default)]
    pub detail: String,
    /// The credit line the licence asks for (goes to CREDITS.md); empty for none.
    #[serde(default)]
    pub credit: String,
    #[serde(default)]
    pub kind: String,
    pub files: Vec<ItemFile>,
}

/// An importer adapter: ships with Joinery, is reviewed with it, and never
/// fetches by itself. It builds the search URL and reads the library's answer;
/// the app does every request, with its own host, https and redirect checks.
pub trait LibraryAdapter: Send + Sync {
    /// The search request for `query` (must be https on a declared host).
    fn search_url(&self, library: &Library, query: &str) -> String;
    /// The items in a search answer, with their pages, licences and file URLs.
    fn parse_search(&self, library: &Library, body: &[u8]) -> Result<Vec<LibraryItem>, String>;
}

/// Percent-encode a query parameter value for https search URLs.
fn encode_query(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.bytes() {
        match byte {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(byte as char),
            b' ' => out.push_str("%20"),
            other => out.push_str(&format!("%{other:02X}")),
        }
    }
    out
}

fn human_bytes(bytes: u64) -> String {
    if bytes >= 1024 * 1024 {
        format!("{:.1} MB", bytes as f64 / (1024.0 * 1024.0))
    } else if bytes >= 1024 {
        format!("{} KB", bytes / 1024)
    } else {
        format!("{bytes} B")
    }
}

/// ambientCG v2 JSON API adapter (`https://ambientcg.com/api/v2/full_json`).
struct AmbientCgAdapter;

impl LibraryAdapter for AmbientCgAdapter {
    fn search_url(&self, library: &Library, query: &str) -> String {
        let base = library.base_url.trim_end_matches('/');
        let path = if library.search.is_empty() { "/api/v2/full_json" } else { library.search.as_str() };
        let q = encode_query(query.trim());
        format!("{base}{path}?q={q}&include=downloadData,previewData&limit=24")
    }

    fn parse_search(&self, library: &Library, body: &[u8]) -> Result<Vec<LibraryItem>, String> {
        let root: Value = serde_json::from_slice(body).map_err(|e| format!("Invalid ambientCG response: {e}"))?;
        let Some(assets) = root.get("foundAssets").and_then(Value::as_array) else {
            return Ok(Vec::new());
        };
        let mut out = Vec::new();
        for asset in assets {
            let id = asset.get("assetId").and_then(Value::as_str).unwrap_or_default().trim();
            if id.is_empty() {
                continue;
            }
            let name = asset
                .get("displayName")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(id)
                .to_owned();
            let kind = asset
                .get("dataType")
                .and_then(Value::as_str)
                .unwrap_or("material")
                .to_ascii_lowercase();
            let page = asset
                .get("shortLink")
                .and_then(Value::as_str)
                .filter(|s| s.starts_with("https://"))
                .map(str::to_owned)
                .unwrap_or_else(|| format!("{}/a/{}", library.base_url.trim_end_matches('/'), id));
            let preview = asset
                .get("previewImage")
                .and_then(Value::as_object)
                .and_then(|m| {
                    ["256-PNG", "256-JPG-242424", "128-PNG", "512-PNG"]
                        .iter()
                        .find_map(|k| m.get(*k).and_then(Value::as_str))
                        .or_else(|| m.values().find_map(Value::as_str))
                })
                .unwrap_or_default()
                .to_owned();

            // Prefer a compact 1K/2K PNG or JPG zip download from downloadFolders.
            let mut files = Vec::new();
            let mut detail_parts = Vec::new();
            if let Some(downloads) = asset
                .pointer("/downloadFolders/default/downloadFiletypeCategories/zip/downloads")
                .and_then(Value::as_array)
            {
                let preferred = ["1K-PNG", "2K-PNG", "1K-JPG", "2K-JPG"];
                let pick = preferred
                    .iter()
                    .find_map(|attr| {
                        downloads.iter().find(|d| d.get("attribute").and_then(Value::as_str) == Some(*attr))
                    })
                    .or_else(|| downloads.first());
                if let Some(dl) = pick {
                    if let Some(url) = dl.get("fullDownloadPath").and_then(Value::as_str) {
                        let attr = dl.get("attribute").and_then(Value::as_str).unwrap_or("pack");
                        let fname = dl
                            .get("fileName")
                            .and_then(Value::as_str)
                            .filter(|s| !s.is_empty())
                            .map(str::to_owned)
                            .unwrap_or_else(|| format!("{id}_{attr}.zip"));
                        files.push(ItemFile { url: url.to_owned(), name: fname });
                        detail_parts.push(attr.to_owned());
                        if let Some(sz) = dl.get("size").and_then(Value::as_u64) {
                            detail_parts.push(human_bytes(sz));
                        }
                    }
                }
            }
            if files.is_empty() && !preview.is_empty() {
                files.push(ItemFile { url: preview.clone(), name: format!("{id}_preview.png") });
            }
            detail_parts.push("CC0-1.0".into());

            out.push(LibraryItem {
                id: id.to_owned(),
                name,
                licence: "CC0-1.0".into(),
                page,
                preview,
                detail: detail_parts.join(" · "),
                credit: String::new(),
                kind,
                files,
            });
        }
        Ok(out)
    }
}

/// Poly Haven public CC0 API adapter (`https://api.polyhaven.com/assets`).
struct PolyHavenAdapter;

impl LibraryAdapter for PolyHavenAdapter {
    fn search_url(&self, library: &Library, query: &str) -> String {
        let base = library.base_url.trim_end_matches('/');
        let path = if library.search.is_empty() { "/assets" } else { library.search.as_str() };
        let q = query.trim().to_ascii_lowercase();
        // Map common type hints to Poly Haven's `t` filter while keeping query filtering in parse_search.
        let kind_param = if q.contains("hdri") {
            "hdris"
        } else if q.contains("model") || q.contains("mesh") {
            "models"
        } else if q.contains("texture") || q.contains("material") {
            "textures"
        } else {
            "all"
        };
        if q.is_empty() {
            format!("{base}{path}?t={kind_param}")
        } else {
            format!("{base}{path}?t={kind_param}&c={}", encode_query(&q))
        }
    }

    fn parse_search(&self, _library: &Library, body: &[u8]) -> Result<Vec<LibraryItem>, String> {
        let root: Value = serde_json::from_slice(body).map_err(|e| format!("Invalid Poly Haven response: {e}"))?;
        let Some(map) = root.as_object() else {
            return Ok(Vec::new());
        };
        let mut out = Vec::new();
        for (id, entry) in map.iter().take(48) {
            let name = entry
                .get("name")
                .and_then(Value::as_str)
                .filter(|s| !s.trim().is_empty())
                .unwrap_or(id)
                .to_owned();
            let kind = match entry.get("type").and_then(Value::as_u64) {
                Some(0) => "hdri",
                Some(1) => "texture",
                Some(2) => "model",
                _ => "asset",
            }
            .to_owned();
            let preview = entry
                .get("thumbnail_url")
                .and_then(Value::as_str)
                .map(str::to_owned)
                .unwrap_or_else(|| format!("https://cdn.polyhaven.com/asset_img/thumbs/{id}.png?height=256"));
            let page = format!("https://polyhaven.com/a/{id}");
            let mut detail_parts = vec![kind.clone()];
            if let Some(cats) = entry.get("categories").and_then(Value::as_array) {
                if let Some(first) = cats.first().and_then(Value::as_str) {
                    detail_parts.push(first.to_owned());
                }
            }
            detail_parts.push("CC0-1.0".into());

            let files = match kind.as_str() {
                "hdri" => vec![ItemFile {
                    url: format!("https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/1k/{id}_1k.hdr"),
                    name: format!("{id}_1k.hdr"),
                }],
                "model" => vec![ItemFile {
                    url: format!("https://dl.polyhaven.org/file/ph-assets/Models/gltf/1k/{id}_1k.gltf/{id}_1k.gltf"),
                    name: format!("{id}_1k.gltf"),
                }],
                _ => vec![
                    ItemFile {
                        url: format!("https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{id}/{id}_diff_1k.jpg"),
                        name: format!("{id}_diff_1k.jpg"),
                    },
                    ItemFile {
                        url: format!("https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{id}/{id}_nor_gl_1k.jpg"),
                        name: format!("{id}_nor_gl_1k.jpg"),
                    },
                    ItemFile {
                        url: format!("https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/{id}/{id}_rough_1k.jpg"),
                        name: format!("{id}_rough_1k.jpg"),
                    },
                ],
            };

            out.push(LibraryItem {
                id: id.clone(),
                name,
                licence: "CC0-1.0".into(),
                page,
                preview,
                detail: detail_parts.join(" · "),
                credit: String::new(),
                kind,
                files,
            });
        }
        out.sort_by(|a, b| a.name.cmp(&b.name));
        Ok(out)
    }
}

/// The importer adapter a manifest names (`entry.api.adapter`).
pub fn adapter_for(name: &str) -> Option<Box<dyn LibraryAdapter>> {
    match name.trim().to_ascii_lowercase().as_str() {
        "ambientcg" => Some(Box::new(AmbientCgAdapter)),
        "polyhaven" => Some(Box::new(PolyHavenAdapter)),
        _ => None,
    }
}

/// An https URL on one of the declared hosts: no other scheme, no port, no
/// user info, no IP or wildcard host.
pub fn check_url(url: &str, hosts: &[String]) -> Result<Url, String> {
    let parsed = Url::parse(url).map_err(|_| format!("{url} isn't a web address."))?;
    if parsed.scheme() != "https" {
        return Err(format!("{url} isn't https."));
    }
    if !parsed.username().is_empty() || parsed.password().is_some() || parsed.port().is_some() {
        return Err(format!("{url} has a port or a login in it."));
    }
    let host = parsed.host_str().unwrap_or_default().to_ascii_lowercase();
    if host.is_empty() || !hosts.iter().any(|h| h == &host) {
        return Err(format!("{host} isn't a host this add-on declares."));
    }
    Ok(parsed)
}

/// The download command: https only, never following a redirect, size-capped,
/// no config files read. The status is printed last and must be 200.
pub fn curl_args(url: &Url, dest: &Path) -> Vec<String> {
    vec![
        "--disable".into(), // never read ~/.curlrc
        "--silent".into(),
        "--show-error".into(),
        "--proto".into(),
        "=https".into(),
        "--proto-redir".into(),
        "=https".into(),
        "--max-redirs".into(),
        "0".into(),
        "--max-filesize".into(),
        MAX_FILE_BYTES.to_string(),
        "--connect-timeout".into(),
        "20".into(),
        "--max-time".into(),
        "600".into(),
        "--output".into(),
        dest.to_string_lossy().into_owned(),
        "--write-out".into(),
        "%{http_code}".into(),
        url.as_str().to_owned(),
    ]
}

/// What downloads one checked URL to a file.
pub trait Fetch: Send + Sync {
    fn fetch(&self, url: &Url, dest: &Path) -> Result<(), String>;
}

/// The system's curl (macOS, Windows 10+ and Linux ship it), run with `curl_args`.
pub struct Curl;

impl Fetch for Curl {
    fn fetch(&self, url: &Url, dest: &Path) -> Result<(), String> {
        let exe = if cfg!(windows) { "curl.exe" } else { "curl" };
        let out = std::process::Command::new(exe)
            .args(curl_args(url, dest))
            .stdin(Stdio::null())
            .output()
            .map_err(|e| format!("Couldn't start curl: {e}"))?;
        let code = String::from_utf8_lossy(&out.stdout).trim().to_owned();
        if !out.status.success() || code != "200" {
            let _ = std::fs::remove_file(dest);
            let why = String::from_utf8_lossy(&out.stderr).trim().to_owned();
            let why = if why.is_empty() { format!("the library answered {code}") } else { why };
            return Err(format!("Couldn't download {url}: {why}."));
        }
        Ok(())
    }
}

/// A project-relative path with no `..`, no root, no backslash and nothing in
/// `.joinery/` or `.git/`.
pub fn safe_relative(rel: &str) -> bool {
    if rel.is_empty() || rel.contains('\\') || rel.chars().any(char::is_control) {
        return false;
    }
    let path = Path::new(rel);
    if !path.components().all(|c| matches!(c, Component::Normal(_))) {
        return false;
    }
    let first = rel.split('/').next().unwrap_or_default();
    first != ".joinery" && first != ".git"
}

/// Whether `path` matches `pattern`: `**` spans folders, `*` and `?` stay within one.
pub fn glob_match(pattern: &str, path: &str) -> bool {
    fn seg(p: &[u8], s: &[u8]) -> bool {
        match (p.first(), s.first()) {
            (None, None) => true,
            (Some(b'*'), _) => seg(&p[1..], s) || (!s.is_empty() && seg(p, &s[1..])),
            (Some(b'?'), Some(_)) => seg(&p[1..], &s[1..]),
            (Some(a), Some(b)) if a == b => seg(&p[1..], &s[1..]),
            _ => false,
        }
    }
    fn parts(p: &[&str], s: &[&str]) -> bool {
        match (p.first(), s.first()) {
            (None, None) => true,
            (Some(&"**"), _) => parts(&p[1..], s) || (!s.is_empty() && parts(p, &s[1..])),
            (Some(a), Some(b)) => seg(a.as_bytes(), b.as_bytes()) && parts(&p[1..], &s[1..]),
            _ => false,
        }
    }
    let p: Vec<&str> = pattern.split('/').collect();
    let s: Vec<&str> = path.split('/').collect();
    parts(&p, &s)
}

/// A path the add-on may write: safe, and inside one of its `writes` globs.
pub fn confined(rel: &str, writes: &[String]) -> bool {
    safe_relative(rel) && writes.iter().any(|g| safe_relative(g.trim_end_matches("/**")) && glob_match(g, rel))
}

/// A file or folder name: letters, digits, `.`, `_` and `-`, not hidden.
fn clean_name(name: &str) -> Option<String> {
    let cleaned: String = name
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '_' || c == '-' { c } else { '_' })
        .collect();
    let cleaned = cleaned.trim_matches('_').to_owned();
    (!cleaned.is_empty() && !cleaned.starts_with('.') && cleaned.len() <= 128).then_some(cleaned)
}

/// An SPDX-shaped licence id.
fn check_licence(licence: &str) -> Result<&str, String> {
    let ok = !licence.is_empty()
        && licence.len() <= 64
        && licence.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '+');
    if ok {
        Ok(licence)
    } else {
        Err(format!("{licence:?} isn't a licence id."))
    }
}

/// What one Import click did.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
pub struct ImportReport {
    /// Project-relative files written and recorded.
    pub files: Vec<String>,
    /// Files left alone because something is already there.
    pub skipped: Vec<String>,
    /// Lines added to CREDITS.md.
    pub credits: Vec<String>,
    pub into: String,
}

/// The paths `joinery.lock` already has entries for.
fn locked_paths(text: &str) -> Result<BTreeSet<String>, String> {
    let doc: toml::Value = toml::from_str(text).map_err(|e| format!("joinery.lock can't be read: {e}"))?;
    Ok(doc
        .get("asset")
        .and_then(toml::Value::as_array)
        .map(|a| a.iter().filter_map(|e| e.get("path")?.as_str().map(str::to_owned)).collect())
        .unwrap_or_default())
}

/// One `human-import` `[[asset]]` block, written the way `lockfile.record_imports`
/// writes it (each value a JSON string, which TOML reads as a basic string).
pub fn lock_block(path: &str, sha256: &str, by: &str, licence: &str, source: &str, addon: &str, credit: &str) -> String {
    let q = |v: &str| serde_json::to_string(v).unwrap_or_else(|_| "\"\"".into());
    format!(
        "[[asset]]\npath = {}\nsha256 = {}\nsignature = \"\"\norigin = \"human-import\"\nimported_by = {}\nlicence = {}\nsource = {}\naddon = {}\nattribution = {}\n",
        q(path),
        q(sha256),
        q(by),
        q(licence),
        q(source),
        q(addon),
        q(credit)
    )
}

/// Append blocks to joinery.lock, refusing a result that doesn't read back.
fn append_lock(project: &Path, blocks: &[String]) -> Result<(), String> {
    if blocks.is_empty() {
        return Ok(());
    }
    let lock = project.join("joinery.lock");
    let text = std::fs::read_to_string(&lock).unwrap_or_else(|_| "version = 1\n".into());
    let updated = format!("{}\n\n{}", text.trim_end_matches('\n'), blocks.join("\n"));
    toml::from_str::<toml::Value>(&updated).map_err(|e| format!("Joinery wouldn't write a broken joinery.lock: {e}"))?;
    std::fs::write(&lock, updated).map_err(|e| format!("Couldn't write joinery.lock: {e}"))
}

/// Add credit lines to CREDITS.md (created on first need), each once.
fn append_credits(project: &Path, lines: &[String]) -> Result<Vec<String>, String> {
    let file = project.join("CREDITS.md");
    let mut text = std::fs::read_to_string(&file).unwrap_or_default();
    let mut added = Vec::new();
    for line in lines {
        let entry = format!("- {line}");
        if text.lines().any(|l| l.trim() == entry) || added.contains(line) {
            continue;
        }
        if text.is_empty() {
            text.push_str("# Credits\n\nAssets imported into this project whose licences ask for credit.\n\n");
        } else if !text.ends_with('\n') {
            text.push('\n');
        }
        text.push_str(&entry);
        text.push('\n');
        added.push(line.clone());
    }
    if !added.is_empty() {
        std::fs::write(&file, text).map_err(|e| format!("Couldn't write CREDITS.md: {e}"))?;
    }
    Ok(added)
}

/// Bring the chosen items into the project: every URL checked against the
/// library's hosts, every file confined to its `writes`, each recorded as the
/// user's import, credit lines added. Existing files are never overwritten.
pub fn import_items(
    project: &Path,
    library: &Library,
    items: &[LibraryItem],
    by: &str,
    fetch: &dyn Fetch,
) -> Result<ImportReport, String> {
    let by = check_name(by).map_err(|e| e.to_string())?;
    if items.is_empty() || items.len() > MAX_ITEMS {
        return Err("Choose what to import.".into());
    }
    let into = library.into_folder().map_err(|e| e.to_string())?;
    let root = project.canonicalize().map_err(|e| e.to_string())?;
    let lock_text = std::fs::read_to_string(root.join("joinery.lock")).unwrap_or_else(|_| "version = 1\n".into());
    let mut known = locked_paths(&lock_text)?;
    // Check everything before writing anything.
    let mut plan: Vec<(Url, String, &LibraryItem)> = Vec::new();
    for item in items {
        check_licence(&item.licence)?;
        check_url(&item.page, &library.hosts)?;
        if item.credit.chars().any(char::is_control) || item.credit.len() > 400 {
            return Err(format!("{}'s credit line isn't one line.", item.name));
        }
        if item.files.is_empty() {
            return Err(format!("{} has no files to import.", item.name));
        }
        let folder = clean_name(&item.id).ok_or_else(|| format!("{} has no usable id.", item.name))?;
        for file in &item.files {
            let url = check_url(&file.url, &library.hosts)?;
            let name = clean_name(&file.name).ok_or_else(|| format!("{} isn't a file name Joinery will write.", file.name))?;
            let rel = format!("{into}{folder}/{name}");
            if !confined(&rel, &library.writes) {
                return Err(format!("{rel} is outside what this add-on may write."));
            }
            plan.push((url, rel, item));
        }
    }
    let mut report = ImportReport { into: into.clone(), ..Default::default() };
    let mut blocks = Vec::new();
    let mut credits = Vec::new();
    for (url, rel, item) in plan {
        let dest = root.join(&rel);
        if dest.exists() || known.contains(&rel) {
            report.skipped.push(rel);
            continue;
        }
        let parent = dest.parent().ok_or("No folder to write into.")?;
        std::fs::create_dir_all(parent).map_err(|e| format!("Couldn't make {}: {e}", parent.display()))?;
        // A symlinked folder must not lead outside the project.
        let real = parent.canonicalize().map_err(|e| e.to_string())?;
        if !real.starts_with(&root) {
            return Err(format!("{rel} leads outside the project."));
        }
        let part = dest.with_extension("joinery-part");
        fetch.fetch(&url, &part)?;
        let bytes = std::fs::read(&part).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_FILE_BYTES {
            let _ = std::fs::remove_file(&part);
            return Err(format!("{rel} is too large."));
        }
        std::fs::rename(&part, &dest).map_err(|e| e.to_string())?;
        let hash = sha256_hex(&bytes);
        blocks.push(lock_block(&rel, &hash, &by, &item.licence, &item.page, &library.id, &item.credit));
        known.insert(rel.clone());
        if !item.credit.is_empty() && !credits.contains(&item.credit) {
            credits.push(item.credit.clone());
        }
        report.files.push(rel);
    }
    append_lock(&root, &blocks)?;
    report.credits = append_credits(&root, &credits)?;
    Ok(report)
}

/// An active library add-on's reviewed manifest, as a `Library`.
async fn active_library(project: &str, id: &str) -> Result<(PathBuf, Library), AppError> {
    let dir = resolve_project(project)?;
    let list = run(project, &Op::List, None).await?;
    let active = list
        .get("addons")
        .and_then(Value::as_array)
        .is_some_and(|rows| rows.iter().any(|r| r.get("id").and_then(Value::as_str) == Some(id) && r.get("active") == Some(&Value::Bool(true))));
    if !active {
        return Err(bad(format!("{id} isn't turned on in this project.")));
    }
    let library = Library::from_manifest(&installed_manifest(&dir, id)?)?;
    Ok((dir, library))
}

/// What the library view shows: the items and where they would go.
#[derive(Debug, Serialize)]
pub struct LibraryPage {
    pub into: String,
    pub items: Vec<LibraryItem>,
}

/// Search a library the user opened (Browse library). The app makes the request.
#[tauri::command]
pub async fn addons_library_search(project: String, id: String, query: String) -> Result<LibraryPage, AppError> {
    let (_, library) = active_library(&project, &id).await?;
    let into = library.into_folder()?;
    let adapter = adapter_for(&library.adapter).ok_or_else(|| {
        bad(format!("The importer for this library ({}) isn't in this Joinery build yet.", library.adapter))
    })?;
    let query: String = query.chars().filter(|c| !c.is_control()).take(200).collect();
    let url = check_url(&adapter.search_url(&library, &query), &library.hosts).map_err(bad)?;
    let items = tokio::task::spawn_blocking(move || -> Result<Vec<LibraryItem>, String> {
        let tmp = std::env::temp_dir().join(format!("joinery-library-{}.json", std::process::id()));
        Curl.fetch(&url, &tmp)?;
        let body = std::fs::read(&tmp).map_err(|e| e.to_string());
        let _ = std::fs::remove_file(&tmp);
        adapter.parse_search(&library, &body?)
    })
    .await
    .map_err(|e| bad(e.to_string()))?
    .map_err(bad)?;
    Ok(LibraryPage { into, items })
}

/// Import the items the user chose (Import N). Downloads happen here, now.
#[tauri::command]
pub async fn addons_library_import(
    project: String,
    id: String,
    items: Vec<LibraryItem>,
    by: String,
) -> Result<ImportReport, AppError> {
    let (dir, library) = active_library(&project, &id).await?;
    tokio::task::spawn_blocking(move || import_items(&dir, &library, &items, &by, &Curl))
        .await
        .map_err(|e| bad(e.to_string()))?
        .map_err(bad)
}

/// Import a local human-made or externally acquired file into the project with
/// SHA-256 provenance (`origin = "human-import"`) in `joinery.lock` and optional `CREDITS.md`.
#[tauri::command]
pub async fn addons_import_local_file(
    project: String,
    src_path: String,
    dest_folder: String,
    licence: String,
    credit: String,
    by: String,
) -> Result<ImportReport, AppError> {
    let root = resolve_project(&project)?;
    tokio::task::spawn_blocking(move || -> Result<ImportReport, String> {
        let src = PathBuf::from(&src_path);
        if !src.is_file() {
            return Err("Source file does not exist.".into());
        }
        let fname = src
            .file_name()
            .and_then(|n| n.to_str())
            .and_then(clean_name)
            .ok_or_else(|| "Unsupported file name.".to_owned())?;
        let folder = dest_folder.trim().trim_matches('/');
        if folder.is_empty() || !safe_relative(folder) || !(folder.starts_with("art/") || folder.starts_with("audio/")) {
            return Err("Destination folder must be inside art/ or audio/.".into());
        }
        let licence = licence.trim();
        if licence.is_empty() || !licence.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.' | '+')) {
            return Err("Licence must be a valid SPDX identifier (e.g. CC0-1.0, CC-BY-4.0, Proprietary).".into());
        }
        let by = if by.trim().is_empty() { "User" } else { by.trim() };
        let rel = format!("{folder}/{fname}");
        let dest = root.join(&rel);
        if let Some(parent) = dest.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let bytes = std::fs::read(&src).map_err(|e| e.to_string())?;
        if bytes.len() as u64 > MAX_FILE_BYTES {
            return Err("File exceeds the 100 MB import limit.".into());
        }
        std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
        let hash = sha256_hex(&bytes);
        let block = lock_block(&rel, &hash, by, licence, "local://import", "local-import", credit.trim());
        append_lock(&root, &[block])?;
        let credits = if credit.trim().is_empty() {
            Vec::new()
        } else {
            append_credits(&root, &[credit.trim().to_owned()])?
        };
        Ok(ImportReport {
            into: format!("{folder}/"),
            files: vec![rel],
            skipped: Vec::new(),
            credits,
        })
    })
    .await
    .map_err(|e| bad(e.to_string()))?
    .map_err(bad)
}

// -- SHA-256 (FIPS 180-4), for the lock entries --------------------------------------

const K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
    0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
    0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
    0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
    0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

/// The lower-case hex SHA-256 of `data`.
pub fn sha256_hex(data: &[u8]) -> String {
    let mut h: [u32; 8] = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    let mut msg = data.to_vec();
    let bits = (data.len() as u64).wrapping_mul(8);
    msg.push(0x80);
    while msg.len() % 64 != 56 {
        msg.push(0);
    }
    msg.extend_from_slice(&bits.to_be_bytes());
    for chunk in msg.chunks(64) {
        let mut w = [0u32; 64];
        for (i, word) in chunk.chunks(4).enumerate() {
            w[i] = u32::from_be_bytes([word[0], word[1], word[2], word[3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16].wrapping_add(s0).wrapping_add(w[i - 7]).wrapping_add(s1);
        }
        let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut hh] = h;
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ (!e & g);
            let t1 = hh.wrapping_add(s1).wrapping_add(ch).wrapping_add(K[i]).wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            hh = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (slot, v) in h.iter_mut().zip([a, b, c, d, e, f, g, hh]) {
            *slot = slot.wrapping_add(v);
        }
    }
    h.iter().map(|v| format!("{v:08x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::sync::Mutex;

    const P: &str = "/p";

    fn manifest_file(dir: &Path) -> String {
        let file = dir.join("thing.addon.json");
        std::fs::write(&file, "{}").unwrap();
        file.to_string_lossy().into_owned()
    }

    #[test]
    fn operations_map_to_a_fixed_allowlist() {
        let d = tempfile::tempdir().unwrap();
        let file = manifest_file(d.path());
        assert_eq!(Op::List.argv(P).unwrap(), ["addons", "list", "--project", P, "--json"]);
        assert_eq!(Op::Info("example.generative-3d".into()).argv(P).unwrap(), ["addons", "info", "example.generative-3d", "--project", P, "--json"]);
        assert_eq!(Op::Info(file.clone()).argv(P).unwrap(), ["addons", "info", &file, "--project", P, "--json"]);
        assert_eq!(
            Op::Install { file: file.clone(), by: " Ada ".into(), example: false }.argv(P).unwrap(),
            ["addons", "install", &file, "--by", "Ada", "--yes", "--project", P, "--json"]
        );
        assert_eq!(
            Op::Install { file: file.clone(), by: "Ada".into(), example: true }.argv(P).unwrap(),
            ["addons", "install", &file, "--by", "Ada", "--yes", "--allow-example", "--project", P, "--json"]
        );
        assert_eq!(Op::Enable("a.b-c".into()).argv(P).unwrap(), ["addons", "enable", "a.b-c", "--project", P, "--json"]);
        assert_eq!(Op::Disable("a.b-c".into()).argv(P).unwrap()[1], "disable");
        assert_eq!(Op::Remove("a.b-c".into()).argv(P).unwrap()[1], "remove");
        assert_eq!(Op::Configure("a.b-c".into()).argv(P).unwrap(), ["addons", "configure", "a.b-c", "--project", P, "--json"]);
        // Only list and info are reads.
        assert!(!Op::List.changes() && !Op::Info("abc".into()).changes());
        assert!(Op::Enable("abc".into()).changes() && Op::Configure("abc".into()).changes());
    }

    #[test]
    fn ids_names_and_files_are_checked() {
        for id in ["--yes", "-x", "ab", "A.B", "a b", "a;rm", "../x", &"a".repeat(65)] {
            assert!(Op::Enable(id.into()).argv(P).is_err(), "{id}");
            assert!(Op::Remove(id.into()).argv(P).is_err(), "{id}");
        }
        assert!(Op::Info("relative/thing.json".into()).argv(P).is_err());
        assert!(Op::Info("/nowhere/thing.json".into()).argv(P).is_err());
        let d = tempfile::tempdir().unwrap();
        let file = manifest_file(d.path());
        assert!(Op::Install { file: file.clone(), by: "".into(), example: false }.argv(P).is_err());
        assert!(Op::Install { file: file.clone(), by: "--yes".into(), example: false }.argv(P).is_err());
        assert!(Op::Install { file: file.clone(), by: "Ada\nLovelace".into(), example: false }.argv(P).is_err());
        let txt = d.path().join("x.txt");
        std::fs::write(&txt, "").unwrap();
        assert!(Op::Install { file: txt.to_string_lossy().into(), by: "Ada".into(), example: false }.argv(P).is_err());
    }

    #[test]
    fn settings_go_on_stdin_never_argv() {
        let values: Map<String, Value> = serde_json::from_value(json!({"api_key": "sk-test-not-real", "style": "low-poly"})).unwrap();
        let argv = Op::Configure("example.generative-3d".into()).argv(P).unwrap();
        assert!(argv.iter().all(|a| !a.contains("sk-test-not-real") && !a.contains("low-poly")));
        let line = configure_payload(&values).unwrap();
        assert!(line.ends_with('\n') && line.matches('\n').count() == 1);
        assert_eq!(serde_json::from_str::<Value>(&line).unwrap(), json!({"api_key": "sk-test-not-real", "style": "low-poly"}));
        let bad_value: Map<String, Value> = serde_json::from_value(json!({"api_key": "a\nb"})).unwrap();
        assert!(configure_payload(&bad_value).is_err());
        let nested: Map<String, Value> = serde_json::from_value(json!({"api_key": {"x": 1}})).unwrap();
        assert!(configure_payload(&nested).is_err());
        let bad_key: Map<String, Value> = serde_json::from_value(json!({"--yes": "x"})).unwrap();
        assert!(configure_payload(&bad_key).is_err());
    }

    #[test]
    fn config_fields_never_carry_a_secret_default() {
        let m = json!({"config": [
            {"key": "api_key", "label": "API key", "kind": "secret", "required": true, "env": "X", "default": "leak"},
            {"key": "style", "label": "Default style", "kind": "choice", "choices": ["a", "b"], "default": "b"},
            {"key": "odd", "kind": "script"}
        ]});
        let fields = config_fields(&m);
        assert_eq!(fields.len(), 2);
        assert_eq!(fields[0].default, None);
        assert!(fields[0].required);
        assert_eq!(fields[1].choices, ["a", "b"]);
        assert_eq!(fields[1].default, Some(json!("b")));
    }

    #[test]
    fn urls_are_https_on_declared_hosts() {
        let hosts = vec!["textures.example-library.invalid".to_owned()];
        assert!(check_url("https://textures.example-library.invalid/a/b.zip", &hosts).is_ok());
        assert!(check_url("https://TEXTURES.example-library.invalid/a", &hosts).is_ok());
        for url in [
            "http://textures.example-library.invalid/a",
            "ftp://textures.example-library.invalid/a",
            "file:///etc/passwd",
            "https://other.example.invalid/a",
            "https://textures.example-library.invalid.evil.invalid/a",
            "https://textures.example-library.invalid:8443/a",
            "https://user:pw@textures.example-library.invalid/a",
            "https://203.0.113.5/a",
            "not a url",
        ] {
            assert!(check_url(url, &hosts).is_err(), "{url}");
        }
    }

    #[test]
    fn downloads_never_follow_redirects() {
        let url = Url::parse("https://textures.example-library.invalid/a.zip").unwrap();
        let args = curl_args(&url, Path::new("/tmp/x"));
        let pair = |flag: &str| args.iter().position(|a| a == flag).map(|i| args[i + 1].as_str());
        assert_eq!(pair("--max-redirs"), Some("0"));
        assert_eq!(pair("--proto"), Some("=https"));
        assert_eq!(pair("--proto-redir"), Some("=https"));
        assert_eq!(pair("--write-out"), Some("%{http_code}"));
        assert_eq!(args.first().map(String::as_str), Some("--disable"));
        assert!(!args.iter().any(|a| a == "-L" || a == "--location"));
        assert_eq!(args.last().map(String::as_str), Some(url.as_str()));
    }

    #[test]
    fn writes_globs_confine_every_file() {
        let writes = vec!["art/imports/library/**".to_owned()];
        assert!(confined("art/imports/library/bricks/albedo.png", &writes));
        assert!(confined("art/imports/library/a.png", &writes));
        assert!(!confined("art/imports/other/a.png", &writes));
        assert!(!confined("art/imports/library/../../joinery.toml", &writes));
        assert!(!confined("/art/imports/library/a.png", &writes));
        assert!(!confined("art\\imports\\library\\a.png", &writes));
        assert!(!confined(".joinery/addons/x", &["**".to_owned()]));
        assert!(!confined(".git/config", &["**".to_owned()]));
        assert!(glob_match("art/*.png", "art/a.png"));
        assert!(!glob_match("art/*.png", "art/x/a.png"));
        assert!(glob_match("audio/**/*.wav", "audio/sfx/hit.wav"));
        assert!(glob_match("audio/**/*.wav", "audio/hit.wav"));
        assert!(glob_match("a/?.txt", "a/b.txt"));
        let lib = Library { id: "x.lib".into(), hosts: vec![], writes, base_url: String::new(), search: String::new(), item: String::new(), adapter: String::new() };
        assert_eq!(lib.into_folder().unwrap(), "art/imports/library/");
        let bad = Library { writes: vec!["**".into()], ..lib.clone() };
        assert!(bad.into_folder().is_err());
        let escape = Library { writes: vec!["../x/**".into()], ..lib };
        assert!(escape.into_folder().is_err());
    }

    #[test]
    fn sha256_matches_the_standard() {
        assert_eq!(sha256_hex(b""), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
        assert_eq!(sha256_hex(b"abc"), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
        assert_eq!(
            sha256_hex(b"abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq"),
            "248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1"
        );
        assert_eq!(sha256_hex(&vec![b'a'; 1000]).len(), 64);
    }

    // -- the import flow against a stub adapter and a fake download ----------------

    /// The stub importer: reads a search answer shaped like `LibraryItem`s.
    struct StubAdapter;
    impl LibraryAdapter for StubAdapter {
        fn search_url(&self, library: &Library, query: &str) -> String {
            format!("{}{}?q={}", library.base_url, library.search, query.replace(' ', "+"))
        }
        fn parse_search(&self, _: &Library, body: &[u8]) -> Result<Vec<LibraryItem>, String> {
            serde_json::from_slice(body).map_err(|e| e.to_string())
        }
    }

    /// Writes fixed bytes and remembers each URL it was asked for.
    #[derive(Default)]
    struct FakeFetch(Mutex<Vec<String>>);
    impl Fetch for FakeFetch {
        fn fetch(&self, url: &Url, dest: &Path) -> Result<(), String> {
            self.0.lock().unwrap().push(url.to_string());
            std::fs::write(dest, format!("bytes of {url}")).map_err(|e| e.to_string())
        }
    }

    fn library() -> Library {
        Library::from_manifest(&json!({
            "id": "example.open-textures",
            "kind": "library",
            "permissions": {"network": {"hosts": ["textures.example-library.invalid"]}, "writes": ["art/imports/textures/**"], "imports_assets": true},
            "entry": {"type": "library", "api": {"base_url": "https://textures.example-library.invalid", "search": "/api/search", "item": "/api/item", "adapter": "stub"}}
        }))
        .unwrap()
    }

    fn items() -> Vec<LibraryItem> {
        let body = json!([
            {"id": "wood-planks-049", "name": "Wood planks 049", "licence": "CC0-1.0", "page": "https://textures.example-library.invalid/view/wood-planks-049",
             "files": [{"url": "https://textures.example-library.invalid/dl/wood-planks-049/albedo.png", "name": "albedo.png"}]},
            {"id": "bricks-076", "name": "Bricks 076", "licence": "CC-BY-4.0", "page": "https://textures.example-library.invalid/view/bricks-076",
             "credit": "Bricks 076 by M. Rivera, CC-BY 4.0",
             "files": [{"url": "https://textures.example-library.invalid/dl/bricks-076/albedo.png", "name": "albedo.png"},
                       {"url": "https://textures.example-library.invalid/dl/bricks-076/normal.png", "name": "normal.png"}]}
        ]);
        let lib = library();
        let url = StubAdapter.search_url(&lib, "wood brick");
        assert_eq!(url, "https://textures.example-library.invalid/api/search?q=wood+brick");
        assert!(check_url(&url, &lib.hosts).is_ok());
        StubAdapter.parse_search(&lib, body.to_string().as_bytes()).unwrap()
    }

    fn project() -> tempfile::TempDir {
        let d = tempfile::tempdir().unwrap();
        std::fs::write(d.path().join("joinery.toml"), "").unwrap();
        std::fs::write(d.path().join("joinery.lock"), "version = 1\n").unwrap();
        d
    }

    #[test]
    fn importing_writes_within_writes_and_records_the_users_import() {
        let d = project();
        let fetch = FakeFetch::default();
        let report = import_items(d.path(), &library(), &items(), "Ada", &fetch).unwrap();
        assert_eq!(report.into, "art/imports/textures/");
        assert_eq!(
            report.files,
            [
                "art/imports/textures/wood-planks-049/albedo.png",
                "art/imports/textures/bricks-076/albedo.png",
                "art/imports/textures/bricks-076/normal.png"
            ]
        );
        assert_eq!(fetch.0.lock().unwrap().len(), 3);
        let lock = std::fs::read_to_string(d.path().join("joinery.lock")).unwrap();
        let doc: toml::Value = toml::from_str(&lock).unwrap();
        let assets = doc["asset"].as_array().unwrap();
        assert_eq!(assets.len(), 3);
        let brick = &assets[1];
        assert_eq!(brick["origin"].as_str(), Some("human-import"));
        assert_eq!(brick["imported_by"].as_str(), Some("Ada"));
        assert_eq!(brick["licence"].as_str(), Some("CC-BY-4.0"));
        assert_eq!(brick["addon"].as_str(), Some("example.open-textures"));
        assert_eq!(brick["source"].as_str(), Some("https://textures.example-library.invalid/view/bricks-076"));
        assert_eq!(brick["attribution"].as_str(), Some("Bricks 076 by M. Rivera, CC-BY 4.0"));
        let bytes = std::fs::read(d.path().join("art/imports/textures/bricks-076/albedo.png")).unwrap();
        assert_eq!(brick["sha256"].as_str(), Some(sha256_hex(&bytes).as_str()));
        // Only the CC-BY item gets a credit line, once.
        let credits = std::fs::read_to_string(d.path().join("CREDITS.md")).unwrap();
        assert_eq!(credits.matches("- Bricks 076 by M. Rivera, CC-BY 4.0").count(), 1);
        assert!(!credits.contains("Wood planks"));
        assert_eq!(report.credits, ["Bricks 076 by M. Rivera, CC-BY 4.0"]);
        // Importing again overwrites nothing and adds nothing.
        let again = import_items(d.path(), &library(), &items(), "Ada", &fetch).unwrap();
        assert!(again.files.is_empty() && again.skipped.len() == 3 && again.credits.is_empty());
        assert_eq!(std::fs::read_to_string(d.path().join("joinery.lock")).unwrap(), lock);
    }

    #[test]
    fn importing_refuses_other_hosts_and_escapes_before_writing() {
        let d = project();
        let fetch = FakeFetch::default();
        let mut list = items();
        list[1].files[1].url = "https://elsewhere.example.invalid/normal.png".into();
        assert!(import_items(d.path(), &library(), &list, "Ada", &fetch).is_err());
        let mut list = items();
        list[0].files[0].url = "http://textures.example-library.invalid/a.png".into();
        assert!(import_items(d.path(), &library(), &list, "Ada", &fetch).is_err());
        let mut list = items();
        list[0].page = "https://elsewhere.example.invalid/view".into();
        assert!(import_items(d.path(), &library(), &list, "Ada", &fetch).is_err());
        let mut list = items();
        list[0].files[0].name = "..".into();
        assert!(import_items(d.path(), &library(), &list, "Ada", &fetch).is_err());
        let mut list = items();
        list[0].licence = "CC0 1.0; rm".into();
        assert!(import_items(d.path(), &library(), &list, "Ada", &fetch).is_err());
        assert!(import_items(d.path(), &library(), &items(), "", &fetch).is_err());
        // Nothing was fetched or written by any refused import.
        assert!(fetch.0.lock().unwrap().is_empty());
        assert!(!d.path().join("art").exists());
        assert!(!d.path().join("CREDITS.md").exists());
        assert_eq!(std::fs::read_to_string(d.path().join("joinery.lock")).unwrap(), "version = 1\n");
    }

    #[test]
    fn names_are_cleaned_into_the_folder() {
        assert_eq!(clean_name("Bricks 076").as_deref(), Some("Bricks_076"));
        assert!(clean_name("../x").is_none());
        assert_eq!(clean_name("a/b").as_deref(), Some("a_b"));
        assert!(clean_name(".hidden").is_none());
        assert!(clean_name("").is_none());
        assert!(clean_name("..").is_none());
    }

    #[test]
    fn lock_blocks_read_back_as_human_imports() {
        let block = lock_block("art/a \"q\".png", "ab", "Zoë", "CC0-1.0", "https://x.invalid/a", "x.lib", "");
        let doc: toml::Value = toml::from_str(&format!("version = 1\n\n{block}")).unwrap();
        assert_eq!(doc["asset"][0]["path"].as_str(), Some("art/a \"q\".png"));
        assert_eq!(doc["asset"][0]["imported_by"].as_str(), Some("Zoë"));
        assert_eq!(doc["asset"][0]["origin"].as_str(), Some("human-import"));
    }

    #[test]
    fn libraries_come_only_from_library_manifests() {
        assert!(Library::from_manifest(&json!({"id": "x.gen", "kind": "generative", "permissions": {"imports_assets": false}, "entry": {"api": {}}})).is_err());
        assert!(Library::from_manifest(&json!({"id": "x.lib", "kind": "library", "permissions": {"imports_assets": false}, "entry": {"api": {}}})).is_err());
        assert!(adapter_for("ambientcg").is_some());
        assert!(adapter_for("polyhaven").is_some());
        assert!(adapter_for("unknown-lib").is_none());
    }

    #[test]
    fn ambientcg_adapter_builds_url_and_parses_assets() {
        let lib = Library::from_manifest(&json!({
            "id": "joinery.ambientcg",
            "kind": "library",
            "permissions": {"network": {"hosts": ["ambientcg.com", "cdn3.ambientcg.com"]}, "writes": ["art/imports/ambientcg/**"], "imports_assets": true},
            "entry": {"type": "library", "api": {"base_url": "https://ambientcg.com", "search": "/api/v2/full_json", "item": "/api/v2/full_json", "adapter": "ambientcg"}}
        }))
        .unwrap();
        let adapter = adapter_for("ambientcg").unwrap();
        let url = adapter.search_url(&lib, "wood planks");
        assert!(url.starts_with("https://ambientcg.com/api/v2/full_json?q=wood%20planks"));
        assert!(check_url(&url, &lib.hosts).is_ok());
        let body = json!({
            "foundAssets": [{
                "assetId": "Wood049",
                "displayName": "Wood 049",
                "dataType": "Material",
                "shortLink": "https://ambientcg.com/a/Wood049",
                "previewImage": {"256-PNG": "https://cdn3.ambientcg.com/preview/Wood049.png"},
                "downloadFolders": {
                    "default": {
                        "downloadFiletypeCategories": {
                            "zip": {
                                "downloads": [{
                                    "attribute": "1K-PNG",
                                    "fullDownloadPath": "https://cdn3.ambientcg.com/get?file=Wood049_1K-PNG.zip",
                                    "fileName": "Wood049_1K-PNG.zip",
                                    "size": 2097152
                                }]
                            }
                        }
                    }
                }
            }]
        });
        let items = adapter.parse_search(&lib, body.to_string().as_bytes()).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "Wood049");
        assert_eq!(items[0].licence, "CC0-1.0");
        assert_eq!(items[0].files.len(), 1);
        assert_eq!(items[0].files[0].name, "Wood049_1K-PNG.zip");
    }

    #[test]
    fn polyhaven_adapter_builds_url_and_parses_assets() {
        let lib = Library::from_manifest(&json!({
            "id": "joinery.polyhaven",
            "kind": "library",
            "permissions": {"network": {"hosts": ["api.polyhaven.com", "polyhaven.com", "cdn.polyhaven.com", "dl.polyhaven.org"]}, "writes": ["art/imports/polyhaven/**"], "imports_assets": true},
            "entry": {"type": "library", "api": {"base_url": "https://api.polyhaven.com", "search": "/assets", "item": "/files", "adapter": "polyhaven"}}
        }))
        .unwrap();
        let adapter = adapter_for("polyhaven").unwrap();
        let url = adapter.search_url(&lib, "brick texture");
        assert!(url.starts_with("https://api.polyhaven.com/assets?t=textures"));
        assert!(check_url(&url, &lib.hosts).is_ok());
        let body = json!({
            "red_brick_03": {
                "name": "Red Brick 03",
                "type": 1,
                "categories": ["brick"],
                "thumbnail_url": "https://cdn.polyhaven.com/asset_img/thumbs/red_brick_03.png?height=256"
            }
        });
        let items = adapter.parse_search(&lib, body.to_string().as_bytes()).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].id, "red_brick_03");
        assert_eq!(items[0].kind, "texture");
        assert_eq!(items[0].files.len(), 3);
    }
}
