//! Export: build the game with Godot's own exporter, from the app.
//!
//! The editor the app already opens and plays with (`godot_bin`) does the work,
//! the way `godot --headless --export-release <preset> <path>` does from a
//! terminal. It runs as a child the app owns, with no window: `--headless`,
//! `--audio-driver Dummy` and `JOINERY_BACKGROUND=1`, so it never takes focus
//! or makes a sound. What it prints goes to the UI line by line; the user can
//! cancel; the end says how it went, where the build is and how big.
//!
//! A release or debug export needs Godot's export templates for the editor's
//! version (the engine without the editor, one per platform). The app only
//! looks for them and says which are missing: it never downloads any. A pack
//! (`.pck`/`.zip`, the game's data alone) needs none.
//!
//! One export runs at a time; "Export all" is its jobs run one after another.

use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Runtime};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::sync::watch;

use crate::commands::resolve_project;
use crate::error::AppError;
use crate::export_presets::{self, Document, Preset};
use crate::tools::repo_for;

/// A line the exporter printed.
pub const LOG_EVENT: &str = "export://log";
/// A step of the exporter's own progress (`[ 16% ] savepack | Storing File: …`).
pub const PROGRESS_EVENT: &str = "export://progress";
/// One preset's export ended.
pub const JOB_EVENT: &str = "export://job";
/// The whole run ended.
pub const EXIT_EVENT: &str = "export://exit";

/// The most output lines kept per job for the Details sheet.
const LOG_LINES: usize = 2000;
/// The most files of a build that are listed (a build's size still counts them all).
const LISTED_FILES: usize = 200;

// ---------- the editor's version and its templates ----------

/// The editor's version as its templates folder is named: `4.7.2.stable`, `4.7.stable.mono`.
/// `text` is what `godot --version` printed (`4.7.2.stable.custom_build.ba6e08c89`).
pub fn template_version(text: &str) -> Option<String> {
    let line = text.lines().map(str::trim).rfind(|l| l.chars().next().is_some_and(|c| c.is_ascii_digit()))?;
    let parts: Vec<&str> = line.split('.').collect();
    let numbers = parts.iter().take_while(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit())).count();
    if numbers < 2 || numbers >= parts.len() {
        return None;
    }
    let mut version = parts[..=numbers].join(".");
    if parts[numbers + 1..].contains(&"mono") {
        version.push_str(".mono");
    }
    Some(version)
}

/// `4.7` of `4.7.2.stable`: how the editor names its settings file.
fn major_minor(version: &str) -> String {
    version.split('.').take(2).collect::<Vec<_>>().join(".")
}

/// What `binary --version` prints. Quick, and no window.
pub fn version_output(binary: &Path) -> Result<String, AppError> {
    let stamp = std::fs::metadata(binary).and_then(|m| m.modified()).ok();
    /// Per editor: when it was last changed, and what it said then.
    type Seen = HashMap<PathBuf, (Option<SystemTime>, String)>;
    static SEEN: OnceLock<Mutex<Seen>> = OnceLock::new();
    let seen = SEEN.get_or_init(Default::default);
    if let Some((at, text)) = seen.lock().ok().and_then(|s| s.get(binary).cloned()) {
        if at == stamp {
            return Ok(text);
        }
    }
    let out = std::process::Command::new(binary)
        .arg("--version")
        .env("JOINERY_BACKGROUND", "1")
        .stdin(Stdio::null())
        .output()
        .map_err(|e| AppError::failed("Couldn't ask the Godot editor for its version.", format!("{} --version", binary.display()), None, &e.to_string()))?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_owned();
    if let Ok(mut s) = seen.lock() {
        s.insert(binary.to_path_buf(), (stamp, text.clone()));
    }
    Ok(text)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Os {
    Mac,
    Linux,
    Windows,
}

/// Where this computer keeps Godot's own files.
#[derive(Debug, Clone)]
pub struct Host {
    pub os: Os,
    pub home: Option<PathBuf>,
    /// `XDG_DATA_HOME` (Linux) or `APPDATA` (Windows), when set.
    pub data_home: Option<PathBuf>,
    /// `XDG_CONFIG_HOME` (Linux), when set.
    pub config_home: Option<PathBuf>,
}

impl Host {
    pub fn current() -> Self {
        let var = |name: &str| std::env::var_os(name).filter(|v| !v.is_empty()).map(PathBuf::from);
        let os = if cfg!(target_os = "macos") {
            Os::Mac
        } else if cfg!(target_os = "windows") {
            Os::Windows
        } else {
            Os::Linux
        };
        Self {
            os,
            home: var("HOME").or_else(|| var("USERPROFILE")),
            data_home: if os == Os::Windows { var("APPDATA") } else { var("XDG_DATA_HOME") },
            config_home: var("XDG_CONFIG_HOME"),
        }
    }

    /// A self-contained editor (a `_sc_` or `._sc_` file beside it) keeps everything in `editor_data` there.
    fn self_contained(binary: &Path) -> Option<PathBuf> {
        let dir = binary.parent()?;
        let mut places = vec![dir.to_path_buf()];
        // Beside the bundle, for `Godot.app/Contents/MacOS/Godot`.
        if let Some(beside) = dir.ancestors().find(|a| a.extension().is_some_and(|e| e == "app")).and_then(Path::parent) {
            places.push(beside.to_path_buf());
        }
        places.into_iter().find(|p| p.join("_sc_").exists() || p.join("._sc_").exists()).map(|p| p.join("editor_data"))
    }

    /// The editor's data folder (export templates live in it).
    pub fn data_dir(&self, binary: &Path) -> Option<PathBuf> {
        if let Some(own) = Self::self_contained(binary) {
            return Some(own);
        }
        match self.os {
            Os::Mac => self.home.as_ref().map(|h| h.join("Library/Application Support/Godot")),
            Os::Windows => self.data_home.as_ref().map(|d| d.join("Godot")),
            Os::Linux => self.data_home.clone().or_else(|| self.home.as_ref().map(|h| h.join(".local/share"))).map(|d| d.join("godot")),
        }
    }

    /// The editor's settings folder (`editor_settings-4.7.tres`).
    pub fn config_dir(&self, binary: &Path) -> Option<PathBuf> {
        match self.os {
            Os::Linux if Self::self_contained(binary).is_none() => {
                self.config_home.clone().or_else(|| self.home.as_ref().map(|h| h.join(".config"))).map(|d| d.join("godot"))
            }
            _ => self.data_dir(binary),
        }
    }
}

/// One template file an export needs.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TemplateFile {
    /// Its name in the templates folder (`linux_release.x86_64`), or a custom template's path.
    pub name: String,
    /// "debug", "release" or "both".
    pub mode: String,
    pub present: bool,
}

/// What a platform's exports need here beyond the templates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Need {
    /// "xcode", "android_sdk", "java", "rcedit".
    pub key: String,
    pub met: bool,
    /// False for what only some exports use (rcedit: the icon and file details of a Windows build).
    pub required: bool,
}

/// One platform's templates, for a preset with Godot's defaults.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PlatformTemplates {
    pub platform: String,
    pub files: Vec<TemplateFile>,
    pub ready_debug: bool,
    pub ready_release: bool,
    pub needs: Vec<Need>,
}

/// One preset's templates: its architecture and variant, or its own custom templates.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct PresetTemplates {
    pub index: u32,
    pub files: Vec<TemplateFile>,
    pub ready_debug: bool,
    pub ready_release: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Templates {
    /// The editor that exports.
    pub editor: String,
    /// What it says its version is (`4.7.2.stable.custom_build.ba6e08c89`).
    pub editor_version: String,
    /// The templates version it looks for (`4.7.2.stable`); "" when the version couldn't be read.
    pub version: String,
    /// The editor is a custom build (Joinery's): the stock templates of its version fit,
    /// and are the stock engine, without the editor build's own fixes.
    pub custom_build: bool,
    /// Where the templates for that version go.
    pub dir: String,
    /// True when that folder holds at least one template.
    pub installed: bool,
    /// Other versions' templates found beside it (`4.6.stable`): they don't fit this editor.
    pub other_versions: Vec<String>,
    pub platforms: Vec<PlatformTemplates>,
    pub presets: Vec<PresetTemplates>,
}

/// The template files a preset of `platform` needs, by its options (`option(key)` is the
/// option's text, None when the preset doesn't say and Godot's default applies).
pub fn needed_files(platform: &str, option: &dyn Fn(&str) -> Option<String>) -> Vec<(String, &'static str)> {
    let on = |key: &str| option(key).as_deref() == Some("true");
    let arch = |default: &str| option("binary_format/architecture").filter(|a| !a.is_empty()).unwrap_or_else(|| default.to_owned());
    let pair = |debug: String, release: String| vec![(debug, "debug"), (release, "release")];
    match platform {
        "macOS" => vec![("macos.zip".into(), "both")],
        "iOS" => vec![("ios.zip".into(), "both")],
        "Linux" => {
            let arch = arch("x86_64");
            pair(format!("linux_debug.{arch}"), format!("linux_release.{arch}"))
        }
        "Windows Desktop" => {
            let arch = arch("x86_64");
            pair(format!("windows_debug_{arch}.exe"), format!("windows_release_{arch}.exe"))
        }
        "Web" => {
            let mut stem = String::from("web");
            if on("variant/extensions_support") {
                stem.push_str("_dlink");
            }
            if !on("variant/thread_support") {
                stem.push_str("_nothreads");
            }
            pair(format!("{stem}_debug.zip"), format!("{stem}_release.zip"))
        }
        "Android" if on("gradle_build/use_gradle_build") => vec![("android_source.zip".into(), "both")],
        "Android" => pair("android_debug.apk".into(), "android_release.apk".into()),
        _ => Vec::new(),
    }
}

fn check_files(dir: Option<&Path>, platform: &str, option: &dyn Fn(&str) -> Option<String>) -> Vec<TemplateFile> {
    let mut files: Vec<TemplateFile> = needed_files(platform, option)
        .into_iter()
        .map(|(name, mode)| TemplateFile { present: dir.is_some_and(|d| d.join(&name).is_file()), name, mode: mode.to_owned() })
        .collect();
    // A preset's own template stands in for the installed one of its mode.
    for mode in ["debug", "release"] {
        let Some(custom) = option(&format!("custom_template/{mode}")).filter(|c| !c.is_empty()) else { continue };
        let present = Path::new(&custom).is_file();
        files.retain(|f| f.mode != mode);
        if let Some(both) = files.iter_mut().find(|f| f.mode == "both") {
            both.mode = if mode == "debug" { "release".into() } else { "debug".into() };
        }
        files.push(TemplateFile { name: custom, mode: mode.to_owned(), present });
    }
    files
}

fn ready(files: &[TemplateFile], mode: &str) -> bool {
    let mut any = false;
    for file in files.iter().filter(|f| f.mode == mode || f.mode == "both") {
        if !file.present {
            return false;
        }
        any = true;
    }
    any
}

/// The text of `key = "value"` in the editor's settings file.
fn editor_setting(settings: &str, key: &str) -> Option<String> {
    settings.lines().find_map(|line| {
        let rest = line.trim().strip_prefix(key)?.trim_start().strip_prefix('=')?.trim();
        match export_presets::decode(rest) {
            Some(serde_json::Value::String(s)) => Some(s),
            _ => None,
        }
    })
}

/// What each platform needs here beyond templates, as far as it can be seen without
/// running anything: the paths the user gave Godot in its Editor Settings, and Xcode.
fn platform_needs(platform: &str, host: &Host, settings: &str, xcode: bool) -> Vec<Need> {
    let set = |key: &str| editor_setting(settings, key).is_some_and(|p| !p.is_empty() && Path::new(&p).exists());
    let need = |key: &str, met: bool, required: bool| Need { key: key.to_owned(), met, required };
    match platform {
        "iOS" => vec![need("xcode", host.os == Os::Mac && xcode, true)],
        "Android" => vec![need("android_sdk", set("export/android/android_sdk_path"), true), need("java", set("export/android/java_sdk_path"), true)],
        "Windows Desktop" => vec![need("rcedit", set("export/windows/rcedit"), false)],
        _ => Vec::new(),
    }
}

/// The templates `version` of the editor needs, looked for in `data_dir`.
pub fn templates_in(data_dir: Option<&Path>, version: &str, presets: &[Preset], needs: &dyn Fn(&str) -> Vec<Need>) -> (PathBuf, bool, Vec<String>, Vec<PlatformTemplates>, Vec<PresetTemplates>) {
    let root = data_dir.map(|d| d.join("export_templates"));
    let dir = root.as_ref().filter(|_| !version.is_empty()).map(|r| r.join(version));
    let holds_files = |d: &Path| std::fs::read_dir(d).is_ok_and(|mut entries| entries.any(|e| e.is_ok_and(|e| !e.file_name().to_string_lossy().starts_with('.'))));
    let installed = dir.as_deref().is_some_and(holds_files);
    let mut others: Vec<String> = root
        .as_deref()
        .and_then(|r| std::fs::read_dir(r).ok())
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter(|e| e.path().is_dir() && holds_files(&e.path()))
        .map(|e| e.file_name().to_string_lossy().into_owned())
        .filter(|name| name != version)
        .collect();
    others.sort();
    let platforms = export_presets::PLATFORMS
        .iter()
        .map(|platform| {
            let files = check_files(dir.as_deref(), platform, &|_| None);
            PlatformTemplates { platform: (*platform).to_owned(), ready_debug: ready(&files, "debug"), ready_release: ready(&files, "release"), files, needs: needs(platform) }
        })
        .collect();
    let per_preset = presets
        .iter()
        .map(|preset| {
            let option = |key: &str| {
                let field = preset.options.iter().find(|f| f.key == key)?;
                Some(match &field.value {
                    Some(serde_json::Value::String(s)) => s.clone(),
                    _ => field.raw.clone(),
                })
            };
            let files = check_files(dir.as_deref(), &preset.platform, &option);
            PresetTemplates { index: preset.index, ready_debug: ready(&files, "debug"), ready_release: ready(&files, "release"), files }
        })
        .collect();
    (dir.unwrap_or_default(), installed, others, platforms, per_preset)
}

/// The export templates this project's editor needs, and which are here.
pub fn templates(binary: &Path, project: &Path, host: &Host) -> Result<Templates, AppError> {
    let editor_version = version_output(binary)?;
    let version = template_version(&editor_version).unwrap_or_default();
    let presets = export_presets::read(project)?.presets;
    let settings = host
        .config_dir(binary)
        .map(|d| d.join(format!("editor_settings-{}.tres", major_minor(&version))))
        .and_then(|f| std::fs::read_to_string(f).ok())
        .unwrap_or_default();
    let xcode = Path::new("/Applications/Xcode.app").is_dir();
    let (dir, installed, other_versions, platforms, per_preset) =
        templates_in(host.data_dir(binary).as_deref(), &version, &presets, &|platform| platform_needs(platform, host, &settings, xcode));
    Ok(Templates {
        editor: binary.to_string_lossy().into_owned(),
        custom_build: editor_version.contains("custom_build"),
        editor_version,
        version,
        dir: dir.to_string_lossy().into_owned(),
        installed,
        other_versions,
        platforms,
        presets: per_preset,
    })
}

// ---------- installing templates from a file the user has ----------

/// The names in a templates archive, checked: every one is under `templates/`, flat.
/// Returns the file names to install.
pub fn archive_files(listing: &str) -> Result<Vec<String>, String> {
    let not_templates = || "That file isn't a Godot export templates archive (.tpz).".to_owned();
    let mut files = Vec::new();
    for name in listing.lines().map(str::trim_end).filter(|l| !l.is_empty()) {
        if name == "templates/" {
            continue;
        }
        let file = name.strip_prefix("templates/").ok_or_else(not_templates)?;
        if file.is_empty() || file.contains(['/', '\\']) || file == "." || file == ".." || name.starts_with('/') {
            return Err(not_templates());
        }
        files.push(file.to_owned());
    }
    if !files.iter().any(|f| f == "version.txt") {
        return Err(not_templates());
    }
    Ok(files)
}

async fn unzip(args: &[&std::ffi::OsStr]) -> Result<std::process::Output, AppError> {
    tokio::process::Command::new("unzip")
        .args(args)
        .stdin(Stdio::null())
        .kill_on_drop(true)
        .output()
        .await
        .map_err(|e| AppError::Project(format!("Couldn't open the archive (unzip): {e}")))
}

/// Install the templates in `archive` (a `.tpz` the user picked) into `dir`, the folder
/// for `version`. Refused unless it is a templates archive for exactly that version.
/// Nothing is downloaded; the archive is only read.
pub async fn install_templates(archive: &Path, dir: &Path, version: &str) -> Result<usize, AppError> {
    use std::ffi::OsStr;
    if version.is_empty() || dir.as_os_str().is_empty() {
        return Err(AppError::Project("The editor's version couldn't be read, so its templates can't be placed.".into()));
    }
    if !archive.is_file() {
        return Err(AppError::Project(format!("{} isn't a file.", archive.display())));
    }
    let listed = unzip(&[OsStr::new("-Z1"), archive.as_os_str()]).await?;
    if !listed.status.success() {
        return Err(AppError::Project("That file isn't a Godot export templates archive (.tpz).".into()));
    }
    let files = archive_files(&String::from_utf8_lossy(&listed.stdout)).map_err(AppError::Project)?;
    let said = unzip(&[OsStr::new("-p"), archive.as_os_str(), OsStr::new("templates/version.txt")]).await?;
    let theirs = String::from_utf8_lossy(&said.stdout).trim().to_owned();
    if theirs != version {
        return Err(AppError::Project(format!("These templates are for Godot {theirs}. This editor needs {version}.")));
    }
    // Unpacked beside the target first, so a failure half-way leaves the templates folder as it was.
    let parent = dir.parent().ok_or_else(|| AppError::Project("Godot's templates folder couldn't be found.".into()))?;
    std::fs::create_dir_all(parent).map_err(|e| AppError::Project(format!("Couldn't make {}: {e}", parent.display())))?;
    let staging = parent.join(format!(".joinery-install-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&staging);
    // -j: every file lands flat in the staging folder, whatever its path says.
    let out = unzip(&[OsStr::new("-q"), OsStr::new("-o"), OsStr::new("-j"), archive.as_os_str(), OsStr::new("templates/*"), OsStr::new("-d"), staging.as_os_str()]).await?;
    let moved = (|| -> Result<usize, String> {
        if !out.status.success() {
            return Err(format!("The archive couldn't be unpacked: {}", String::from_utf8_lossy(&out.stderr).trim()));
        }
        std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't make {}: {e}", dir.display()))?;
        let mut count = 0;
        for file in &files {
            let from = staging.join(file);
            if from.symlink_metadata().is_ok_and(|m| m.is_file()) {
                std::fs::rename(&from, dir.join(file)).map_err(|e| format!("Couldn't place {file}: {e}"))?;
                count += 1;
            }
        }
        Ok(count)
    })();
    let _ = std::fs::remove_dir_all(&staging);
    moved.map_err(AppError::Project)
}

/// Install export templates from a `.tpz` file the user picked. The app downloads nothing.
#[tauri::command]
pub async fn export_templates_install(project: String, file: String) -> Result<Templates, AppError> {
    let found = export_templates(project.clone()).await?;
    install_templates(Path::new(&file), Path::new(&found.dir), &found.version).await?;
    export_templates(project).await
}

// ---------- one export ----------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Mode {
    Release,
    Debug,
    /// The game's data alone, as a `.pck` or `.zip`: needs no templates.
    Pack,
}

impl Mode {
    fn flag(self) -> &'static str {
        match self {
            Self::Release => "--export-release",
            Self::Debug => "--export-debug",
            Self::Pack => "--export-pack",
        }
    }
}

/// One preset to export, as the UI asks for it.
#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
pub struct Job {
    /// The preset's name.
    pub preset: String,
    pub mode: Mode,
    /// Where to; None for the preset's own `export_path`. Relative paths are from the project.
    #[serde(default)]
    pub path: Option<String>,
}

/// A job with everything worked out.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Planned {
    pub preset: String,
    pub platform: String,
    pub mode: Mode,
    /// The build's main file, absolute.
    pub path: String,
}

/// Where each job goes, checked against the project's presets before anything runs.
pub fn plan(project: &Path, jobs: &[Job]) -> Result<Vec<Planned>, AppError> {
    if jobs.is_empty() {
        return Err(AppError::Project("Nothing to export.".into()));
    }
    let presets = export_presets::read_text(project)?.map(|t| Document::parse(&t).presets()).unwrap_or_default();
    jobs.iter()
        .map(|job| {
            let preset = presets
                .iter()
                .find(|p| p.name == job.preset)
                .ok_or_else(|| AppError::Project(format!("This project has no export preset named {}.", job.preset)))?;
            let given = job.path.as_deref().map(str::trim).filter(|p| !p.is_empty());
            let text = given.unwrap_or(preset.export_path.trim()).trim_start_matches("res://");
            let mut path = PathBuf::from(text);
            if path.as_os_str().is_empty() {
                return Err(AppError::Project(format!("{} has no output file yet. Choose where it exports to.", preset.name)));
            }
            // A folder ("build/", ".", "out/..") is no file: its parent would be taken for
            // the build's folder, and a cancel clears what appeared there.
            if matches!(text.rsplit(['/', '\\']).next(), Some("" | "." | "..")) {
                return Err(AppError::Project(format!("{} needs a file name to export to.", preset.name)));
            }
            if job.mode == Mode::Pack && !path.extension().is_some_and(|e| e == "pck" || e == "zip") {
                path.set_extension("pck");
            }
            if path.is_relative() {
                path = project.join(path);
            }
            if path.file_name().is_none() {
                return Err(AppError::Project(format!("{} needs a file name to export to.", preset.name)));
            }
            Ok(Planned { preset: preset.name.clone(), platform: preset.platform.clone(), mode: job.mode, path: path.to_string_lossy().into_owned() })
        })
        .collect()
}

/// The command that exports `planned` of `project` with `binary`: no window, no sound, never in front.
pub fn export_command(binary: &Path, project: &Path, planned: &Planned) -> tokio::process::Command {
    let mut command = tokio::process::Command::new(binary);
    command
        .arg("--headless")
        .args(["--audio-driver", "Dummy"])
        .arg("--path")
        .arg(project)
        .arg(planned.mode.flag())
        .arg(&planned.preset)
        .arg(&planned.path)
        .env("JOINERY_BACKGROUND", "1")
        .current_dir(project)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    // Its own process group, so a cancel also ends what the exporter started (signing, Gradle).
    #[cfg(unix)]
    command.process_group(0);
    command
}

fn shown(command: &tokio::process::Command) -> String {
    let std = command.as_std();
    std::iter::once(std.get_program())
        .chain(std.get_args())
        .map(|a| {
            let a = a.to_string_lossy();
            if a.is_empty() || a.contains(' ') { format!("\"{a}\"") } else { a.into_owned() }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// A line without terminal colours.
fn plain(line: &str) -> String {
    let mut out = String::with_capacity(line.len());
    let mut chars = line.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\u{1b}' && chars.peek() == Some(&'[') {
            chars.next();
            for c in chars.by_ref() {
                if c.is_ascii_alphabetic() {
                    break;
                }
            }
        } else if c != '\r' {
            out.push(c);
        }
    }
    out
}

/// A line the exporter printed (`export://log`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Line {
    pub id: u64,
    /// Which job of the run, from 0.
    pub job: usize,
    /// "out" or "err".
    pub stream: &'static str,
    pub line: String,
}

/// A step of Godot's own progress (`export://progress`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Progress {
    pub id: u64,
    pub job: usize,
    /// Godot's name for the task: `first_scan_filesystem`, `reimport`, `savepack`, `export`.
    pub task: String,
    /// 0–100; 100 when the task is done.
    pub percent: u8,
    pub done: bool,
    /// What it is doing ("Storing File: res://main.tscn"); "" when done.
    pub message: String,
}

/// `[  16% ] savepack | Storing File: …` or `[ DONE ] savepack`, as `(task, percent, done, message)`.
pub fn parse_progress(line: &str) -> Option<(String, u8, bool, String)> {
    let rest = line.trim_start().strip_prefix('[')?;
    let (head, tail) = rest.split_once(']')?;
    let head = head.trim();
    let tail = tail.trim();
    if head == "DONE" {
        let task = tail.split('|').next().unwrap_or(tail).trim();
        return (!task.is_empty()).then(|| (task.to_owned(), 100, true, String::new()));
    }
    let percent: u8 = head.strip_suffix('%')?.trim().parse().ok().filter(|p| *p <= 100)?;
    let (task, message) = tail.split_once('|')?;
    Some((task.trim().to_owned(), percent, false, message.trim().to_owned()))
}

/// One file of a build.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Output {
    pub path: String,
    pub bytes: u64,
}

/// How one preset's export ended (`export://job`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct JobResult {
    pub id: u64,
    pub job: usize,
    pub preset: String,
    pub platform: String,
    pub mode: Mode,
    /// It finished and the build is there.
    pub ok: bool,
    /// Stopped from the app, or never started because the run was: not a failure.
    pub cancelled: bool,
    /// The exporter's exit code; None when it was stopped or never started.
    pub code: Option<i32>,
    /// The build's main file.
    pub path: String,
    /// Everything this export wrote beside it (a `.pck`, a web build's files), in bytes.
    pub size_bytes: u64,
    /// The files it wrote (the first `LISTED_FILES`), the main one first.
    pub files: Vec<Output>,
    pub duration_ms: u64,
    /// The command, for the Details sheet.
    pub command: String,
    /// Why it failed, in Godot's own words, one or two lines; "" otherwise.
    pub reason: String,
    /// It failed because export templates are missing.
    pub missing_templates: bool,
    /// The end of what it printed, stdout and stderr interleaved.
    pub log: String,
}

/// How a run ended (`export://exit`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Finished {
    pub id: u64,
    pub project: String,
    /// Every job finished with its build.
    pub ok: bool,
    pub cancelled: bool,
    pub duration_ms: u64,
    pub results: Vec<JobResult>,
}

/// What a run tells whoever listens.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Event {
    Log(Line),
    Progress(Progress),
    Job(Box<JobResult>),
    Exit(Finished),
}

/// Lines Godot prints on every export that say nothing about this one.
fn noise(line: &str) -> bool {
    line.contains("Cannot get keys from nonexistent section") || line.trim_start().starts_with("at: ")
}

/// Why an export failed, from what it printed: Godot's reasons, without its source locations.
pub fn failure_reason(log: &str) -> String {
    let lines: Vec<&str> = log.lines().collect();
    // "…due to configuration errors:" is followed by the reasons, up to the blank line or "at:".
    if let Some(at) = lines.iter().rposition(|l| l.contains("due to configuration errors")) {
        let reasons: Vec<&str> = lines[at + 1..].iter().map(|l| l.trim()).take_while(|l| !l.is_empty() && !l.starts_with("at: ") && !l.starts_with("ERROR:")).collect();
        if !reasons.is_empty() {
            return reasons.join("\n");
        }
    }
    let errors: Vec<&str> = lines.iter().filter(|l| l.trim_start().starts_with("ERROR:") && !noise(l)).map(|l| l.trim().trim_start_matches("ERROR:").trim()).collect();
    // The last line only says that it failed; the one before says why.
    errors.iter().rev().find(|l| !(l.starts_with("Project export for preset") && l.ends_with("failed."))).or(errors.last()).map(|l| (*l).to_owned()).unwrap_or_default()
}

/// The files `prepare_folder` leaves in a build folder it made: not part of a build.
const MARKERS: &[&str] = &[".gdignore", ".gitignore"];

/// The files under `dir` written at or after `since`, biggest first, and their total size.
fn written_since(dir: &Path, since: SystemTime, main: &Path) -> (Vec<Output>, u64) {
    let mut found: Vec<(PathBuf, u64)> = Vec::new();
    let mut stack = vec![dir.to_path_buf()];
    let mut looked = 0usize;
    while let Some(folder) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            looked += 1;
            if looked > 50_000 {
                break;
            }
            let Ok(meta) = entry.metadata() else { continue };
            if meta.is_dir() {
                stack.push(entry.path());
            } else if meta.is_file() && meta.modified().is_ok_and(|m| m >= since) && !MARKERS.contains(&entry.file_name().to_string_lossy().as_ref()) {
                found.push((entry.path(), meta.len()));
            }
        }
    }
    let total = found.iter().map(|(_, bytes)| bytes).sum();
    found.sort_by(|a, b| (b.0 == main).cmp(&(a.0 == main)).then(b.1.cmp(&a.1)).then(a.0.cmp(&b.0)));
    let files = found.into_iter().take(LISTED_FILES).map(|(path, bytes)| Output { path: path.to_string_lossy().into_owned(), bytes }).collect();
    (files, total)
}

/// Every file under `dir` (the marker files aside), up to a sane number.
fn files_under(dir: &Path) -> std::collections::BTreeSet<PathBuf> {
    let mut found = std::collections::BTreeSet::new();
    let mut stack = vec![dir.to_path_buf()];
    while let Some(folder) = stack.pop() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            if found.len() > 50_000 {
                return found;
            }
            match entry.file_type() {
                Ok(t) if t.is_dir() => stack.push(entry.path()),
                Ok(t) if t.is_file() && !MARKERS.contains(&entry.file_name().to_string_lossy().as_ref()) => {
                    found.insert(entry.path());
                }
                _ => {}
            }
        }
    }
    found
}

/// Make the folder a build goes into. A folder made here inside the project is marked
/// so neither Godot (`.gdignore`) nor git (`.gitignore`) takes the build for the game's own files.
fn prepare_folder(project: &Path, output: &Path) -> Result<(), String> {
    let Some(folder) = output.parent() else { return Ok(()) };
    if folder.is_dir() {
        return Ok(());
    }
    // The topmost folder that isn't there yet.
    let created = folder.ancestors().take_while(|a| !a.exists()).last().map(Path::to_path_buf);
    std::fs::create_dir_all(folder).map_err(|e| format!("Couldn't make {}: {e}", folder.display()))?;
    // Inside by where it really is, not by its name: `build/../../x` starts with the project's path.
    let inside = |t: &PathBuf| match (t.canonicalize(), project.canonicalize()) {
        (Ok(t), Ok(p)) => t.starts_with(&p) && t != p,
        _ => false,
    };
    if let Some(top) = created.filter(inside) {
        let _ = std::fs::write(top.join(".gdignore"), "");
        let _ = std::fs::write(top.join(".gitignore"), "*\n");
    }
    Ok(())
}

type Log = Arc<Mutex<VecDeque<String>>>;
type Listener = Arc<dyn Fn(Event) + Send + Sync>;

fn forward<R: AsyncRead + Unpin + Send + 'static>(pipe: Option<R>, stream: &'static str, id: u64, job: usize, log: Log, tell: Listener) -> tokio::task::JoinHandle<()> {
    tokio::spawn(async move {
        let Some(pipe) = pipe else { return };
        let mut reader = BufReader::new(pipe);
        let mut buffer = Vec::new();
        // Bytes, not `lines()`: a line that isn't UTF-8 must not end the reading.
        while let Ok(n) = reader.read_until(b'\n', &mut buffer).await {
            if n == 0 {
                break;
            }
            let line = plain(String::from_utf8_lossy(&buffer).trim_end_matches('\n'));
            buffer.clear();
            if let Ok(mut l) = log.lock() {
                if l.len() == LOG_LINES {
                    l.pop_front();
                }
                l.push_back(line.clone());
            }
            if let Some((task, percent, done, message)) = parse_progress(&line) {
                tell(Event::Progress(Progress { id, job, task, percent, done, message }));
            }
            tell(Event::Log(Line { id, job, stream, line }));
        }
    })
}

/// End the exporter and whatever it started.
fn kill(child: &mut tokio::process::Child) {
    #[cfg(unix)]
    if let Some(pid) = child.id() {
        // The child leads its own group (export_command): the group goes with it.
        let _ = std::process::Command::new("/bin/kill").args(["-KILL", "--", &format!("-{pid}")]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
    }
    let _ = child.start_kill();
}

/// Resolves when the run is cancelled (and never, should its sender be gone).
async fn asked_to_stop(cancel: &mut watch::Receiver<bool>) {
    if cancel.wait_for(|stop| *stop).await.is_err() {
        std::future::pending::<()>().await;
    }
}

async fn run_job(id: u64, index: usize, binary: &Path, project: &Path, planned: &Planned, cancel: &mut watch::Receiver<bool>, tell: &Listener) -> JobResult {
    let mut command = export_command(binary, project, planned);
    let typed = shown(&command);
    let mut result = JobResult {
        id,
        job: index,
        preset: planned.preset.clone(),
        platform: planned.platform.clone(),
        mode: planned.mode,
        ok: false,
        cancelled: false,
        code: None,
        path: planned.path.clone(),
        size_bytes: 0,
        files: Vec::new(),
        duration_ms: 0,
        command: typed,
        reason: String::new(),
        missing_templates: false,
        log: String::new(),
    };
    if *cancel.borrow() {
        result.cancelled = true;
        return result;
    }
    let output = PathBuf::from(&planned.path);
    if let Err(reason) = prepare_folder(project, &output) {
        result.reason = reason;
        return result;
    }
    // What was in the build's folder before: a cancel removes only what this run made.
    let before = output.parent().map(files_under).unwrap_or_default();
    // File times can be coarser than the clock: a little slack, so the build still counts.
    let since = SystemTime::now() - Duration::from_secs(2);
    let started = Instant::now();
    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(e) => {
            result.reason = format!("The Godot editor couldn't be started: {e}");
            return result;
        }
    };
    let log: Log = Arc::default();
    let readers = [
        forward(child.stdout.take(), "out", id, index, log.clone(), tell.clone()),
        forward(child.stderr.take(), "err", id, index, log.clone(), tell.clone()),
    ];
    let status = tokio::select! {
        status = child.wait() => status,
        () = asked_to_stop(cancel) => {
            result.cancelled = true;
            kill(&mut child);
            child.wait().await
        }
    };
    for reader in readers {
        let _ = tokio::time::timeout(Duration::from_secs(2), reader).await;
    }
    result.duration_ms = started.elapsed().as_millis() as u64;
    result.code = if result.cancelled { None } else { status.ok().and_then(|s| s.code()) };
    result.log = log.lock().map(|l| l.iter().cloned().collect::<Vec<_>>().join("\n")).unwrap_or_default();
    if result.cancelled {
        // A half-written build is no build: the files this run created go; any that
        // were there before stay, as they are.
        if let Some(folder) = output.parent() {
            for file in files_under(folder).difference(&before) {
                let _ = std::fs::remove_file(file);
            }
        }
        return result;
    }
    if let Some(folder) = output.parent() {
        (result.files, result.size_bytes) = written_since(folder, since, &output);
    }
    let said_failed = result.log.lines().any(|l| l.contains("Project export for preset") && l.trim_end().ends_with("failed."));
    result.ok = result.code == Some(0) && !said_failed && (output.exists() || !result.files.is_empty());
    if !result.ok {
        result.reason = failure_reason(&result.log);
        result.missing_templates = result.log.contains("No export template found");
        if result.reason.is_empty() {
            result.reason = match result.code {
                Some(0) => "Godot finished without writing the build.".into(),
                Some(code) => format!("Godot stopped with exit code {code}."),
                None => "Godot was stopped before the export finished.".into(),
            };
        }
    }
    result
}

// ---------- the run ----------

/// What is exporting now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Exporting {
    pub id: u64,
    pub project: String,
    pub jobs: Vec<Planned>,
    /// When it started, in ms since the epoch (the elapsed time).
    pub started_ms: u64,
}

struct Running {
    exporting: Exporting,
    cancel: watch::Sender<bool>,
}

fn slot() -> &'static Mutex<Option<Running>> {
    static SLOT: OnceLock<Mutex<Option<Running>>> = OnceLock::new();
    SLOT.get_or_init(Default::default)
}

/// The builds this session made: what Reveal may show.
fn made() -> &'static Mutex<Vec<PathBuf>> {
    static MADE: OnceLock<Mutex<Vec<PathBuf>>> = OnceLock::new();
    MADE.get_or_init(Default::default)
}

fn now_ms() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Export `jobs` of the project at `dir` with `binary`, one after another; `tell` hears
/// every line, step and ending. One run at a time.
pub fn start(binary: PathBuf, dir: PathBuf, project: &str, jobs: &[Job], tell: impl Fn(Event) + Send + Sync + 'static) -> Result<Exporting, AppError> {
    let planned = plan(&dir, jobs)?;
    static NEXT: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(1);
    let (cancel, mut cancelled) = watch::channel(false);
    let exporting = {
        let mut running = slot().lock().map_err(|_| AppError::Project("The export couldn't start.".into()))?;
        if running.is_some() {
            return Err(AppError::Project("An export is already running.".into()));
        }
        let id = NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let exporting = Exporting { id, project: project.to_owned(), jobs: planned.clone(), started_ms: now_ms() };
        *running = Some(Running { exporting: exporting.clone(), cancel });
        exporting
    };
    let id = exporting.id;
    let project = project.to_owned();
    let tell: Listener = Arc::new(tell);
    tokio::spawn(async move {
        let started = Instant::now();
        let mut results = Vec::with_capacity(planned.len());
        for (index, job) in planned.iter().enumerate() {
            let result = run_job(id, index, &binary, &dir, job, &mut cancelled, &tell).await;
            if result.ok {
                if let Ok(mut m) = made().lock() {
                    m.push(PathBuf::from(&result.path));
                }
            }
            tell(Event::Job(Box::new(result.clone())));
            results.push(result);
        }
        if let Ok(mut running) = slot().lock() {
            if running.as_ref().is_some_and(|r| r.exporting.id == id) {
                *running = None;
            }
        }
        tell(Event::Exit(Finished {
            id,
            project,
            ok: results.iter().all(|r| r.ok),
            cancelled: results.iter().any(|r| r.cancelled),
            duration_ms: started.elapsed().as_millis() as u64,
            results,
        }));
    });
    Ok(exporting)
}

/// Stop the running export, if any: the job under way is ended, the rest don't start.
pub fn cancel() -> bool {
    slot().lock().ok().and_then(|s| s.as_ref().map(|r| r.cancel.send(true).is_ok())).unwrap_or(false)
}

/// What is exporting now.
pub fn exporting() -> Option<Exporting> {
    slot().lock().ok().and_then(|s| s.as_ref().map(|r| r.exporting.clone()))
}

/// The build a preset last exported to its own output file, as it is on disk now.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Build {
    /// The preset's number in the file.
    pub index: u32,
    /// Its output file, absolute; "" when the preset has none yet.
    pub path: String,
    pub exists: bool,
    /// The main file's size (a `.pck` or a web build's other files beside it aren't counted).
    pub bytes: u64,
    /// When it was written, in ms since the epoch; 0 when it isn't there.
    pub modified_ms: u64,
}

/// What each preset's output file is now ("Exported 2d ago · 212 MB"): read from the
/// disk, so a build made in Godot or a terminal counts too.
pub fn builds(project: &Path) -> Result<Vec<Build>, AppError> {
    let presets = export_presets::read(project)?.presets;
    Ok(presets
        .iter()
        .map(|preset| {
            let rel = preset.export_path.trim().trim_start_matches("res://");
            if rel.is_empty() {
                return Build { index: preset.index, path: String::new(), exists: false, bytes: 0, modified_ms: 0 };
            }
            let path = project.join(rel);
            let meta = std::fs::metadata(&path).ok();
            let modified_ms = meta.as_ref().and_then(|m| m.modified().ok()).and_then(|m| m.duration_since(UNIX_EPOCH).ok()).map_or(0, |d| d.as_millis() as u64);
            Build { index: preset.index, path: path.to_string_lossy().into_owned(), exists: meta.is_some(), bytes: meta.as_ref().filter(|m| m.is_file()).map_or(0, std::fs::Metadata::len), modified_ms }
        })
        .collect())
}

/// Each preset's last build on disk.
#[tauri::command]
pub async fn export_builds(project: String) -> Result<Vec<Build>, AppError> {
    let dir = resolve_project(&project)?;
    tauri::async_runtime::spawn_blocking(move || builds(&dir)).await.map_err(|e| AppError::Project(e.to_string()))?
}

/// The folder to show for "Show folder": the templates folder, or the nearest one above it that exists.
pub fn nearest_folder(dir: &Path) -> Option<PathBuf> {
    dir.ancestors().find(|a| a.is_dir()).map(Path::to_path_buf)
}

/// Show where the export templates go, in Finder (the file manager). Nothing is made or downloaded.
#[tauri::command]
pub async fn export_show_templates_folder(project: String) -> Result<(), AppError> {
    let found = export_templates(project).await?;
    let folder = nearest_folder(Path::new(&found.dir)).filter(|_| !found.dir.is_empty()).ok_or_else(|| AppError::Project("Godot's templates folder couldn't be found.".into()))?;
    crate::files::reveal(&folder)
}

async fn editor_for(dir: &Path) -> Result<PathBuf, AppError> {
    let (repo, _) = repo_for(Some(dir), None);
    Ok(tauri::async_runtime::spawn_blocking(move || crate::godot_bin::choose(&repo)).await.map_err(|e| AppError::Project(e.to_string()))??.path)
}

/// The export templates the project's editor needs and which are installed.
#[tauri::command]
pub async fn export_templates(project: String) -> Result<Templates, AppError> {
    let dir = resolve_project(&project)?;
    let binary = editor_for(&dir).await?;
    tauri::async_runtime::spawn_blocking(move || templates(&binary, &dir, &Host::current())).await.map_err(|e| AppError::Project(e.to_string()))?
}

/// Export presets of the project, one after another ("Export all" is every preset).
#[tauri::command]
pub async fn export_start<R: Runtime>(app: AppHandle<R>, project: String, jobs: Vec<Job>) -> Result<Exporting, AppError> {
    let dir = resolve_project(&project)?;
    let binary = editor_for(&dir).await?;
    start(binary, dir, &project, &jobs, move |event| {
        let _ = match event {
            Event::Log(line) => app.emit(LOG_EVENT, line),
            Event::Progress(progress) => app.emit(PROGRESS_EVENT, progress),
            Event::Job(result) => app.emit(JOB_EVENT, *result),
            Event::Exit(finished) => app.emit(EXIT_EVENT, finished),
        };
    })
}

/// Stop the running export.
#[tauri::command]
pub async fn export_cancel() -> Result<bool, AppError> {
    Ok(cancel())
}

/// What is exporting now (the view after a reload).
#[tauri::command]
pub async fn export_state() -> Result<Option<Exporting>, AppError> {
    Ok(exporting())
}

/// Show a build in Finder (the file manager). Only a build this session exported.
#[tauri::command]
pub fn export_reveal(path: String) -> Result<(), AppError> {
    let path = PathBuf::from(path);
    let known = made().lock().is_ok_and(|m| m.contains(&path));
    if !known {
        return Err(AppError::Project("That isn't a build exported here.".into()));
    }
    // A build that was moved away since: its folder, when that is still there.
    let target = if path.exists() { path } else { path.parent().filter(|p| p.is_dir()).map(Path::to_path_buf).ok_or_else(|| AppError::Project("The build is no longer there.".into()))? };
    crate::files::reveal(&target)
}

// ---------- local Web export preview server (COOP/COEP for Godot 4 WebAssembly) ----------

struct WebPreviewHandle {
    stop: watch::Sender<bool>,
    url: String,
}

fn web_preview_slot() -> &'static Mutex<Option<WebPreviewHandle>> {
    static SLOT: OnceLock<Mutex<Option<WebPreviewHandle>>> = OnceLock::new();
    SLOT.get_or_init(Default::default)
}

fn web_mime(path: &Path) -> &'static str {
    match path.extension().and_then(|e| e.to_str()).unwrap_or("").to_ascii_lowercase().as_str() {
        "html" | "htm" => "text/html; charset=utf-8",
        "js" | "mjs" => "application/javascript; charset=utf-8",
        "wasm" => "application/wasm",
        "pck" => "application/octet-stream",
        "css" => "text/css; charset=utf-8",
        "json" => "application/json; charset=utf-8",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "ico" => "image/x-icon",
        "wav" => "audio/wav",
        "ogg" => "audio/ogg",
        _ => "application/octet-stream",
    }
}

/// Start a localhost HTTP server with COOP/COEP headers for a Godot Web export directory.
#[tauri::command]
pub async fn export_web_preview_start(dir: String) -> Result<String, AppError> {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    let raw = PathBuf::from(&dir);
    let root = if raw.is_file() {
        raw.parent().map(Path::to_path_buf).unwrap_or(raw)
    } else {
        raw
    };
    let root = root.canonicalize().map_err(|_| AppError::Project("Web export folder does not exist.".into()))?;
    if !root.is_dir() {
        return Err(AppError::Project("Web export path is not a folder.".into()));
    }
    // Stop any previous preview server first.
    let _ = export_web_preview_stop().await;

    let listener = TcpListener::bind("127.0.0.1:0")
        .await
        .map_err(|e| AppError::Project(format!("Could not bind local preview port: {e}")))?;
    let port = listener.local_addr().map_err(|e| AppError::Project(e.to_string()))?.port();
    let url = format!("http://127.0.0.1:{port}/");
    let (stop_tx, mut stop_rx) = watch::channel(false);

    let serve_root = root.clone();
    tokio::spawn(async move {
        loop {
            tokio::select! {
                _ = stop_rx.changed() => break,
                accepted = listener.accept() => {
                    let Ok((mut stream, _)) = accepted else { break };
                    let root = serve_root.clone();
                    tokio::spawn(async move {
                        let mut buf = [0u8; 4096];
                        let Ok(n) = stream.read(&mut buf).await else { return };
                        let req = String::from_utf8_lossy(&buf[..n]);
                        let req_path = req
                            .lines()
                            .next()
                            .and_then(|l| l.split_whitespace().nth(1))
                            .unwrap_or("/");
                        let clean = req_path.split('?').next().unwrap_or("/").trim_start_matches('/');
                        let rel = if clean.is_empty() { "index.html" } else { clean };
                        let candidate = root.join(rel);
                        let (status, mime, body) = match candidate.canonicalize() {
                            Ok(p) if p.starts_with(&root) && p.is_file() => match tokio::fs::read(&p).await {
                                Ok(bytes) => ("200 OK", web_mime(&p), bytes),
                                Err(_) => ("500 Internal Server Error", "text/plain", b"Read error".to_vec()),
                            },
                            _ => ("404 Not Found", "text/plain", b"Not found".to_vec()),
                        };
                        let header = format!(
                            "HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nContent-Length: {}\r\nCross-Origin-Opener-Policy: same-origin\r\nCross-Origin-Embedder-Policy: require-corp\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n",
                            body.len()
                        );
                        let _ = stream.write_all(header.as_bytes()).await;
                        let _ = stream.write_all(&body).await;
                    });
                }
            }
        }
    });

    if let Ok(mut slot) = web_preview_slot().lock() {
        *slot = Some(WebPreviewHandle { stop: stop_tx, url: url.clone() });
    }
    Ok(url)
}

/// Stop the running local Web export preview server, if any.
#[tauri::command]
pub async fn export_web_preview_stop() -> Result<bool, AppError> {
    let prev = web_preview_slot().lock().ok().and_then(|mut s| s.take());
    if let Some(handle) = prev {
        let _ = handle.stop.send(true);
        let _ = &handle.url;
        return Ok(true);
    }
    Ok(false)
}

#[cfg(test)]
#[path = "fuzz/export.rs"]
mod fuzz;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export_presets::Op;

    #[test]
    fn the_templates_version_comes_from_what_the_editor_says() {
        for (said, version) in [
            ("4.7.2.stable.custom_build.ba6e08c89", Some("4.7.2.stable")),
            ("4.7.stable.official.77dcf97d8", Some("4.7.stable")),
            ("4.4.1.stable.mono.official.49a5bc7b6", Some("4.4.1.stable.mono")),
            ("4.8.dev3.official.abc", Some("4.8.dev3")),
            ("WARNING: something first\n4.7.2.rc1.custom_build\n", Some("4.7.2.rc1")),
            ("4.7", None),
            ("Godot Engine", None),
            ("", None),
        ] {
            assert_eq!(template_version(said).as_deref(), version, "{said:?}");
        }
        assert_eq!(major_minor("4.7.2.stable"), "4.7");
    }

    #[test]
    fn godots_folders_are_found_per_system() {
        let bin = Path::new("/opt/godot/godot");
        let host = |os, data: Option<&str>, config: Option<&str>| Host { os, home: Some("/home/me".into()), data_home: data.map(PathBuf::from), config_home: config.map(PathBuf::from) };
        assert_eq!(host(Os::Mac, None, None).data_dir(bin).unwrap(), Path::new("/home/me/Library/Application Support/Godot"));
        assert_eq!(host(Os::Mac, None, None).config_dir(bin).unwrap(), Path::new("/home/me/Library/Application Support/Godot"));
        assert_eq!(host(Os::Linux, None, None).data_dir(bin).unwrap(), Path::new("/home/me/.local/share/godot"));
        assert_eq!(host(Os::Linux, Some("/data"), Some("/cfg")).data_dir(bin).unwrap(), Path::new("/data/godot"));
        assert_eq!(host(Os::Linux, Some("/data"), Some("/cfg")).config_dir(bin).unwrap(), Path::new("/cfg/godot"));
        assert_eq!(host(Os::Linux, None, None).config_dir(bin).unwrap(), Path::new("/home/me/.config/godot"));
        assert_eq!(host(Os::Windows, Some("C:/Users/me/AppData/Roaming"), None).data_dir(bin).unwrap(), Path::new("C:/Users/me/AppData/Roaming/Godot"));
        // A self-contained editor keeps its templates beside itself, also beside its .app.
        let d = tempfile::tempdir().unwrap();
        let own = d.path().join("godot");
        std::fs::write(d.path().join("._sc_"), "").unwrap();
        assert_eq!(host(Os::Linux, None, None).data_dir(&own).unwrap(), d.path().join("editor_data"));
        assert_eq!(host(Os::Linux, None, None).config_dir(&own).unwrap(), d.path().join("editor_data"));
        let bundled = d.path().join("Godot.app/Contents/MacOS/Godot");
        assert_eq!(host(Os::Mac, None, None).data_dir(&bundled).unwrap(), d.path().join("editor_data"));
    }

    fn preset(index: u32, platform: &str, options: &[(&str, &str)]) -> Preset {
        let mut doc = Document::default();
        doc.apply(&Op::Add { platform: platform.into(), name: None, export_path: None }, &Default::default()).unwrap();
        for (key, value) in options {
            doc.set("preset.0.options", key, value);
        }
        Preset { index, ..doc.presets().remove(0) }
    }

    #[test]
    fn each_platform_names_the_template_files_its_options_ask_for() {
        let names = |platform: &str, options: &[(&str, &str)]| {
            let options: Vec<(String, String)> = options.iter().map(|(k, v)| ((*k).to_owned(), (*v).to_owned())).collect();
            needed_files(platform, &|key| options.iter().find(|(k, _)| k == key).map(|(_, v)| v.clone())).into_iter().map(|(name, _)| name).collect::<Vec<_>>()
        };
        assert_eq!(names("macOS", &[]), ["macos.zip"]);
        assert_eq!(names("iOS", &[]), ["ios.zip"]);
        assert_eq!(names("Linux", &[]), ["linux_debug.x86_64", "linux_release.x86_64"]);
        assert_eq!(names("Linux", &[("binary_format/architecture", "arm64")]), ["linux_debug.arm64", "linux_release.arm64"]);
        assert_eq!(names("Windows Desktop", &[]), ["windows_debug_x86_64.exe", "windows_release_x86_64.exe"]);
        assert_eq!(names("Web", &[]), ["web_nothreads_debug.zip", "web_nothreads_release.zip"]);
        assert_eq!(names("Web", &[("variant/thread_support", "true")]), ["web_debug.zip", "web_release.zip"]);
        assert_eq!(names("Web", &[("variant/extensions_support", "true")]), ["web_dlink_nothreads_debug.zip", "web_dlink_nothreads_release.zip"]);
        assert_eq!(names("Android", &[]), ["android_debug.apk", "android_release.apk"]);
        assert_eq!(names("Android", &[("gradle_build/use_gradle_build", "true")]), ["android_source.zip"]);
        assert!(names("Amiga", &[]).is_empty());
    }

    #[test]
    fn missing_templates_are_told_apart_per_platform_and_per_preset() {
        let d = tempfile::tempdir().unwrap();
        let data = d.path();
        let none = |_: &str| Vec::new();
        // No folder at all.
        let (dir, installed, others, platforms, _) = templates_in(Some(data), "4.7.2.stable", &[], &none);
        assert_eq!(dir, data.join("export_templates/4.7.2.stable"));
        assert!(!installed && others.is_empty());
        assert_eq!(platforms.len(), 6);
        assert!(platforms.iter().all(|p| !p.ready_debug && !p.ready_release && p.files.iter().all(|f| !f.present)));
        // An empty folder for this version (what this Mac has), and another version's templates.
        std::fs::create_dir_all(&dir).unwrap();
        let old = data.join("export_templates/4.6.stable");
        std::fs::create_dir_all(&old).unwrap();
        std::fs::write(old.join("macos.zip"), "x").unwrap();
        std::fs::create_dir_all(data.join("export_templates/4.5.stable")).unwrap();
        let (_, installed, others, _, _) = templates_in(Some(data), "4.7.2.stable", &[], &none);
        assert!(!installed, "an empty folder isn't an install");
        assert_eq!(others, ["4.6.stable"], "only folders that hold templates count");
        // Some of this version's: macOS, Linux release only, Linux arm64 both.
        for name in ["macos.zip", "linux_release.x86_64", "linux_debug.arm64", "linux_release.arm64", "version.txt"] {
            std::fs::write(dir.join(name), "x").unwrap();
        }
        let custom = d.path().join("my_web_debug.zip");
        std::fs::write(&custom, "x").unwrap();
        let presets = [
            preset(0, "Linux", &[]),
            preset(1, "Linux", &[("binary_format/architecture", "\"arm64\"")]),
            preset(2, "Web", &[("custom_template/debug", &export_presets::quote(&custom.to_string_lossy()))]),
            preset(3, "macOS", &[("custom_template/release", "\"/nowhere/mac.zip\"")]),
        ];
        let (_, installed, _, platforms, per) = templates_in(Some(data), "4.7.2.stable", &presets, &none);
        assert!(installed);
        let of = |name: &str| platforms.iter().find(|p| p.platform == name).unwrap();
        assert!(of("macOS").ready_debug && of("macOS").ready_release);
        assert!(!of("Linux").ready_debug && of("Linux").ready_release);
        assert!(!of("Web").ready_debug && !of("Web").ready_release);
        assert_eq!((per[0].ready_debug, per[0].ready_release), (false, true));
        assert_eq!((per[1].ready_debug, per[1].ready_release), (true, true));
        // The preset's own debug template is there; release still wants the installed one.
        assert_eq!((per[2].ready_debug, per[2].ready_release), (true, false));
        assert_eq!(per[2].files.iter().map(|f| (f.name.as_str(), f.mode.as_str(), f.present)).collect::<Vec<_>>(), [("web_nothreads_release.zip", "release", false), (custom.to_str().unwrap(), "debug", true)]);
        // A custom template that isn't there: release isn't ready, debug uses the installed zip.
        assert_eq!((per[3].ready_debug, per[3].ready_release), (true, false));
        // No version read: nothing is looked for in the wrong place.
        let (dir, installed, _, platforms, _) = templates_in(Some(data), "", &[], &none);
        assert!(dir.as_os_str().is_empty() && !installed && platforms.iter().all(|p| !p.ready_release));
    }

    #[test]
    fn platform_needs_come_from_the_editors_own_settings() {
        let d = tempfile::tempdir().unwrap();
        let sdk = d.path().join("sdk");
        std::fs::create_dir_all(&sdk).unwrap();
        let settings = format!("[resource]\nexport/android/java_sdk_path = \"\"\nexport/android/android_sdk_path = \"{}\"\nexport/windows/rcedit = \"/nowhere/rcedit.exe\"\n", sdk.display());
        let mac = Host { os: Os::Mac, home: None, data_home: None, config_home: None };
        let linux = Host { os: Os::Linux, ..mac.clone() };
        let met = |platform: &str, host: &Host, xcode: bool| platform_needs(platform, host, &settings, xcode).into_iter().map(|n| (n.key, n.met, n.required)).collect::<Vec<_>>();
        assert_eq!(met("Android", &mac, false), [("android_sdk".to_owned(), true, true), ("java".to_owned(), false, true)]);
        assert_eq!(met("Windows Desktop", &mac, false), [("rcedit".to_owned(), false, false)]);
        assert_eq!(met("iOS", &mac, true), [("xcode".to_owned(), true, true)]);
        assert_eq!(met("iOS", &linux, true), [("xcode".to_owned(), false, true)]);
        assert!(met("Linux", &mac, true).is_empty() && met("macOS", &mac, true).is_empty() && met("Web", &mac, true).is_empty());
    }

    #[test]
    fn godots_progress_lines_are_read() {
        assert_eq!(parse_progress("[   0% ] first_scan_filesystem | Started Project initialization (5 steps)"), Some(("first_scan_filesystem".into(), 0, false, "Started Project initialization (5 steps)".into())));
        assert_eq!(parse_progress("[  16% ] savepack | Storing File: res://a | b.tscn"), Some(("savepack".into(), 16, false, "Storing File: res://a | b.tscn".into())));
        assert_eq!(parse_progress("[ DONE ] savepack"), Some(("savepack".into(), 100, true, String::new())));
        for line in ["ERROR: nope", "[preset.0]", "[ 400% ] x | y", "[ 10% ] no bar", "", "[ DONE ]"] {
            assert_eq!(parse_progress(line), None, "{line:?}");
        }
        assert_eq!(plain("\u{1b}[1;31mERROR:\u{1b}[0m bad\r"), "ERROR: bad");
    }

    /// What the editor really printed on this Mac with no templates installed.
    const NO_TEMPLATES: &str = "[ DONE ] first_scan_filesystem\n\nERROR: Cannot get keys from nonexistent section \"preset.0.options\".\n   at: get_section_keys (core/io/config_file.cpp:94)\nERROR: Cannot export project with preset \"Linux\" due to configuration errors:\nNo export template found at the expected path:\n/Users/me/Library/Application Support/Godot/export_templates/4.7.2.stable/linux_debug.x86_64\nNo export template found at the expected path:\n/Users/me/Library/Application Support/Godot/export_templates/4.7.2.stable/linux_release.x86_64\n\n   at: _fs_changed (editor/editor_node.cpp:1431)\nERROR: Project export for preset \"Linux\" failed.\n   at: _fs_changed (editor/editor_node.cpp:1447)\n";

    #[test]
    fn a_failure_is_told_in_godots_words_without_its_source_lines() {
        assert_eq!(
            failure_reason(NO_TEMPLATES),
            "No export template found at the expected path:\n/Users/me/Library/Application Support/Godot/export_templates/4.7.2.stable/linux_debug.x86_64\nNo export template found at the expected path:\n/Users/me/Library/Application Support/Godot/export_templates/4.7.2.stable/linux_release.x86_64"
        );
        let unknown = "ERROR: Cannot get keys from nonexistent section \"preset.0.options\".\n   at: get_section_keys (core/io/config_file.cpp:94)\nERROR: Invalid export preset name: Nope.\nThe following presets were detected in this project's `export_presets.cfg`:\n\n        \"macOS\"\n\n   at: _fs_changed (editor/editor_node.cpp:1447)\n";
        assert_eq!(failure_reason(unknown), "Invalid export preset name: Nope.");
        assert_eq!(failure_reason("ERROR: Failed to sign.\n   at: x\nERROR: Project export for preset \"macOS\" failed.\n"), "Failed to sign.");
        assert_eq!(failure_reason("ERROR: Project export for preset \"macOS\" failed.\n"), "Project export for preset \"macOS\" failed.");
        assert_eq!(failure_reason("all fine\n"), "");
    }

    fn game(dir: &Path, presets: &[(&str, &str)]) -> PathBuf {
        let p = dir.join("game");
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("project.godot"), "[application]\n\nconfig/name=\"Tiny\"\n").unwrap();
        let ops: Vec<Op> = presets.iter().map(|(platform, path)| Op::Add { platform: (*platform).into(), name: None, export_path: Some((*path).into()) }).collect();
        if !ops.is_empty() {
            export_presets::change(&p, &ops, "").unwrap();
        }
        p
    }

    fn job(preset: &str, mode: Mode, path: Option<&str>) -> Job {
        Job { preset: preset.into(), mode, path: path.map(str::to_owned) }
    }

    #[test]
    fn jobs_are_planned_against_the_projects_presets() {
        let d = tempfile::tempdir().unwrap();
        let p = game(d.path(), &[("Linux", "build/linux/tiny.x86_64"), ("Web", ""), ("macOS", "/abs/Tiny.zip")]);
        let planned = plan(&p, &[job("Linux", Mode::Release, None), job("Linux", Mode::Pack, None), job("Web", Mode::Debug, Some("out/web/index.html")), job("macOS", Mode::Release, None), job("Linux", Mode::Pack, Some("res://data.zip"))]).unwrap();
        let paths: Vec<&str> = planned.iter().map(|j| j.path.as_str()).collect();
        let at = |rel: &str| p.join(rel).to_string_lossy().into_owned();
        assert_eq!(paths, [at("build/linux/tiny.x86_64"), at("build/linux/tiny.pck"), at("out/web/index.html"), "/abs/Tiny.zip".to_owned(), at("data.zip")]);
        assert_eq!(planned[2].platform, "Web");
        let refused = |jobs: &[Job]| plan(&p, jobs).unwrap_err().to_string();
        assert_eq!(refused(&[job("Nope", Mode::Release, None)]), "This project has no export preset named Nope.");
        assert_eq!(refused(&[job("Web", Mode::Release, None)]), "Web has no output file yet. Choose where it exports to.");
        assert_eq!(refused(&[]), "Nothing to export.");
        // A project with no presets file.
        let bare = game(&d.path().join("bare"), &[]);
        assert!(plan(&bare, &[job("Linux", Mode::Release, None)]).is_err());
        // A folder is no file to export to: its parent would be taken for the build's folder.
        for folder in ["build/", ".", "./", "out/..", "build\\", "/abs/dir/"] {
            for mode in [Mode::Release, Mode::Pack] {
                assert_eq!(refused(&[job("Linux", mode, Some(folder))]), "Linux needs a file name to export to.", "{folder}");
            }
        }
    }

    #[test]
    fn a_build_folder_outside_the_project_gets_no_markers() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("game");
        std::fs::create_dir_all(p.join("build")).unwrap();
        // By its name it starts with the project's path; it is beside it.
        prepare_folder(&p, &p.join("build/../../beside/x.zip")).unwrap();
        assert!(d.path().join("beside").is_dir());
        assert!(!d.path().join("beside/.gitignore").exists() && !d.path().join("beside/.gdignore").exists());
        prepare_folder(&p, &p.join("out/linux/x.zip")).unwrap();
        assert!(p.join("out/.gitignore").is_file() && p.join("out/.gdignore").is_file());
    }

    #[test]
    fn each_presets_last_build_is_read_from_the_disk() {
        let d = tempfile::tempdir().unwrap();
        let p = game(d.path(), &[("Linux", "build/tiny.x86_64"), ("Web", ""), ("macOS", "build/Tiny.zip")]);
        std::fs::create_dir_all(p.join("build")).unwrap();
        std::fs::write(p.join("build/Tiny.zip"), "12345").unwrap();
        let found = builds(&p).unwrap();
        assert_eq!(found.iter().map(|b| (b.index, b.exists, b.bytes)).collect::<Vec<_>>(), [(0, false, 0), (1, false, 0), (2, true, 5)]);
        assert!(found[1].path.is_empty() && found[2].path.ends_with("build/Tiny.zip") && found[2].modified_ms > 0 && found[0].modified_ms == 0);
        // "Show folder" lands on the nearest folder that is there.
        assert_eq!(nearest_folder(&p.join("build/none/4.7.2.stable")).unwrap(), p.join("build"));
    }

    #[test]
    fn the_export_command_is_headless_muted_and_in_the_background() {
        let planned = Planned { preset: "Windows Desktop".into(), platform: "Windows Desktop".into(), mode: Mode::Debug, path: "/out/Yard Day.exe".into() };
        let command = export_command(Path::new("/bin/godot"), Path::new("/games/yard"), &planned);
        assert_eq!(shown(&command), "/bin/godot --headless --audio-driver Dummy --path /games/yard --export-debug \"Windows Desktop\" \"/out/Yard Day.exe\"");
        let env: Vec<_> = command.as_std().get_envs().collect();
        assert!(env.contains(&(std::ffi::OsStr::new("JOINERY_BACKGROUND"), Some(std::ffi::OsStr::new("1")))));
        assert_eq!((Mode::Release.flag(), Mode::Pack.flag()), ("--export-release", "--export-pack"));
    }
}

/// Runs against a fake editor (a shell script), so they need a Unix shell.
#[cfg(all(test, unix))]
mod run_tests {
    use super::*;
    use crate::export_presets::Op;
    use std::os::unix::fs::PermissionsExt;

    /// The run slot is one per process: the tests that export take turns.
    static SERIAL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

    /// A fake godot: records its arguments and environment, then runs `body`
    /// (`$OUT` is the output path, the last argument).
    fn fake_godot(dir: &Path, body: &str) -> PathBuf {
        let path = dir.join("godot.fake");
        let script = format!(
            "#!/bin/sh\necho \"$@\" >> \"{args}\"\necho \"bg=${{JOINERY_BACKGROUND:-}} cwd=$(pwd -P)\" >> \"{args}\"\nfor OUT; do :; done\n{body}\n",
            args = dir.join("args.txt").display()
        );
        std::fs::write(&path, script).unwrap();
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o755)).unwrap();
        path
    }

    fn game(dir: &Path, presets: &[(&str, &str)]) -> PathBuf {
        let p = dir.join("game");
        std::fs::create_dir_all(&p).unwrap();
        std::fs::write(p.join("project.godot"), "[application]\n\nconfig/name=\"Tiny\"\n").unwrap();
        let ops: Vec<Op> = presets.iter().map(|(platform, path)| Op::Add { platform: (*platform).into(), name: None, export_path: Some((*path).into()) }).collect();
        export_presets::change(&p, &ops, "").unwrap();
        p.canonicalize().unwrap()
    }

    type Heard = Arc<Mutex<Vec<Event>>>;

    fn run(bin: &Path, game: &Path, jobs: &[Job]) -> (Exporting, Heard, tokio::sync::oneshot::Receiver<Finished>) {
        let heard: Heard = Arc::default();
        let (tx, rx) = tokio::sync::oneshot::channel();
        let tx = Mutex::new(Some(tx));
        let sink = heard.clone();
        let exporting = start(bin.to_path_buf(), game.to_path_buf(), "p", jobs, move |event| {
            if let Event::Exit(finished) = &event {
                if let Some(tx) = tx.lock().unwrap().take() {
                    let _ = tx.send(finished.clone());
                }
            }
            sink.lock().unwrap().push(event);
        })
        .unwrap();
        (exporting, heard, rx)
    }

    async fn ended(rx: tokio::sync::oneshot::Receiver<Finished>) -> Finished {
        tokio::time::timeout(Duration::from_secs(20), rx).await.expect("the export should end").unwrap()
    }

    fn job(preset: &str, mode: Mode) -> Job {
        Job { preset: preset.into(), mode, path: None }
    }

    #[tokio::test]
    async fn an_export_streams_its_lines_and_reports_the_build() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let p = game(d.path(), &[("Linux", "build/linux/tiny.x86_64")]);
        let bin = fake_godot(
            d.path(),
            "echo '[   0% ] savepack | Started Packing (2 steps)'\necho '[  50% ] savepack | Storing File: res://main.tscn'\necho 'WARNING: a warning' >&2\nprintf 'game' > \"$OUT\"\nprintf 'data-data' > \"${OUT%.x86_64}.pck\"\necho '[ DONE ] savepack'",
        );
        let (exporting, heard, rx) = run(&bin, &p, &[job("Linux", Mode::Release)]);
        let out = p.join("build/linux/tiny.x86_64");
        assert_eq!(exporting.jobs[0].path, out.to_string_lossy());
        assert_eq!(super::exporting().map(|e| e.id), Some(exporting.id));
        let finished = ended(rx).await;
        assert!(finished.ok && !finished.cancelled);
        assert_eq!(super::exporting(), None);
        let result = &finished.results[0];
        assert!(result.ok && result.code == Some(0) && result.reason.is_empty() && !result.missing_templates);
        // The build and the pack beside it, the main file first.
        assert_eq!(result.size_bytes, 4 + 9);
        assert_eq!(result.files.iter().map(|f| (f.path.clone(), f.bytes)).collect::<Vec<_>>(), [(out.to_string_lossy().into_owned(), 4), (p.join("build/linux/tiny.pck").to_string_lossy().into_owned(), 9)]);
        assert!(result.log.contains("Storing File: res://main.tscn") && result.log.contains("WARNING: a warning"));
        // How it was run: headless, muted, in the background, from the project.
        let args = std::fs::read_to_string(d.path().join("args.txt")).unwrap();
        assert_eq!(args, format!("--headless --audio-driver Dummy --path {p} --export-release Linux {out}\nbg=1 cwd={p}\n", p = p.display(), out = out.display()));
        // What was heard: each line, each step, the job, then the end.
        let heard = heard.lock().unwrap();
        let steps: Vec<(u8, bool)> = heard.iter().filter_map(|e| if let Event::Progress(p) = e { Some((p.percent, p.done)) } else { None }).collect();
        assert_eq!(steps, [(0, false), (50, false), (100, true)]);
        let lines: Vec<(&str, &str)> = heard.iter().filter_map(|e| if let Event::Log(l) = e { Some((l.stream, l.line.as_str())) } else { None }).collect();
        assert_eq!(lines.len(), 4);
        assert!(lines.contains(&("err", "WARNING: a warning")));
        assert!(matches!(heard[heard.len() - 2], Event::Job(_)) && matches!(heard[heard.len() - 1], Event::Exit(_)));
        // A folder made for the build inside the project is kept out of Godot's and git's way.
        assert_eq!(std::fs::read_to_string(p.join("build/.gitignore")).unwrap(), "*\n");
        assert!(p.join("build/.gdignore").is_file() && !p.join("build/linux/.gdignore").exists());
        // The build can be shown; another path can't.
        assert!(made().lock().unwrap().contains(&out));
        assert!(export_reveal("/etc/hosts".into()).is_err());
    }

    #[tokio::test]
    async fn a_failed_export_says_why_and_keeps_the_log() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let p = game(d.path(), &[("Linux", "build/tiny.x86_64"), ("macOS", "build/Tiny.zip")]);
        std::fs::create_dir_all(p.join("build")).unwrap();
        let bin = fake_godot(
            d.path(),
            "cat >&2 <<'EOF'\nERROR: Cannot export project with preset \"Linux\" due to configuration errors:\nNo export template found at the expected path:\n/t/linux_release.x86_64\n\n   at: _fs_changed (editor/editor_node.cpp:1431)\nERROR: Project export for preset \"Linux\" failed.\nEOF\nexit 1",
        );
        let (_, _, rx) = run(&bin, &p, &[job("Linux", Mode::Release), job("macOS", Mode::Debug)]);
        let finished = ended(rx).await;
        assert!(!finished.ok && !finished.cancelled);
        // "Export all" goes on to the next preset after a failure.
        assert_eq!(finished.results.len(), 2);
        let result = &finished.results[0];
        assert_eq!((result.ok, result.code, result.cancelled), (false, Some(1), false));
        assert_eq!(result.reason, "No export template found at the expected path:\n/t/linux_release.x86_64");
        assert!(result.missing_templates && result.files.is_empty());
        assert!(result.log.ends_with("ERROR: Project export for preset \"Linux\" failed."));
        assert!(result.command.contains(" --export-release Linux "));
        assert_eq!(finished.results[1].mode, Mode::Debug);
        // A folder that was already there is left as it is.
        assert!(!p.join("build/.gitignore").exists());
    }

    #[tokio::test]
    async fn an_export_that_writes_nothing_is_a_failure_whatever_the_code() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let p = game(d.path(), &[("Linux", "build/tiny.x86_64")]);
        let bin = fake_godot(d.path(), "echo done\nexit 0");
        let (_, _, rx) = run(&bin, &p, &[job("Linux", Mode::Release)]);
        let result = ended(rx).await.results.remove(0);
        assert_eq!((result.ok, result.code, result.reason.as_str()), (false, Some(0), "Godot finished without writing the build."));
        // And an editor that isn't there.
        let (_, _, rx) = run(&d.path().join("no-godot"), &p, &[job("Linux", Mode::Release)]);
        let result = ended(rx).await.results.remove(0);
        assert!(!result.ok && result.code.is_none() && result.reason.starts_with("The Godot editor couldn't be started"));
    }

    /// A templates archive made with the system's `zip`: `templates/<files>`.
    fn tpz(dir: &Path, name: &str, version: &str, files: &[&str], folder: &str) -> Option<PathBuf> {
        let src = dir.join(format!("{name}-src"));
        std::fs::create_dir_all(src.join(folder)).unwrap();
        std::fs::write(src.join(folder).join("version.txt"), format!("{version}\n")).unwrap();
        for file in files {
            std::fs::write(src.join(folder).join(file), format!("template {file}")).unwrap();
        }
        let archive = dir.join(format!("{name}.tpz"));
        let made = std::process::Command::new("zip").arg("-q").arg("-r").arg(&archive).arg(folder).current_dir(&src).status();
        made.is_ok_and(|s| s.success()).then_some(archive)
    }

    #[tokio::test]
    async fn templates_install_from_a_file_only_when_they_fit_the_editor() {
        let d = tempfile::tempdir().unwrap();
        let Some(good) = tpz(d.path(), "good", "4.7.2.stable", &["macos.zip", "linux_release.x86_64"], "templates") else {
            eprintln!("skipped: no `zip` on this computer to make a test archive");
            return;
        };
        let target = d.path().join("data/export_templates/4.7.2.stable");
        // Another version's templates are refused, and nothing is made.
        let old = tpz(d.path(), "old", "4.6.stable", &["macos.zip"], "templates").unwrap();
        let refused = install_templates(&old, &target, "4.7.2.stable").await.unwrap_err().to_string();
        assert_eq!(refused, "These templates are for Godot 4.6.stable. This editor needs 4.7.2.stable.");
        assert!(!target.exists());
        // So is a zip that isn't a templates archive, a file that isn't a zip, and no file.
        let other = tpz(d.path(), "other", "4.7.2.stable", &["macos.zip"], "stuff").unwrap();
        let text = d.path().join("notes.tpz");
        std::fs::write(&text, "not a zip").unwrap();
        for bad in [&other, &text, &d.path().join("none.tpz")] {
            assert!(install_templates(bad, &target, "4.7.2.stable").await.is_err(), "{}", bad.display());
        }
        assert!(install_templates(&good, &target, "").await.is_err());
        assert!(!target.exists());
        // The right one lands flat in the version's folder, over what was there.
        std::fs::create_dir_all(&target).unwrap();
        std::fs::write(target.join("macos.zip"), "stale").unwrap();
        assert_eq!(install_templates(&good, &target, "4.7.2.stable").await.unwrap(), 3);
        assert_eq!(std::fs::read_to_string(target.join("macos.zip")).unwrap(), "template macos.zip");
        assert_eq!(std::fs::read_to_string(target.join("version.txt")).unwrap().trim(), "4.7.2.stable");
        let (_, installed, _, platforms, _) = templates_in(Some(&d.path().join("data")), "4.7.2.stable", &[], &|_| Vec::new());
        assert!(installed && platforms[0].ready_release);
        // Nothing is left beside it.
        let left: Vec<String> = std::fs::read_dir(target.parent().unwrap()).unwrap().map(|e| e.unwrap().file_name().to_string_lossy().into_owned()).collect();
        assert_eq!(left, ["4.7.2.stable"]);
    }

    #[test]
    fn an_archives_names_are_checked_before_anything_is_unpacked() {
        assert_eq!(archive_files("templates/\ntemplates/version.txt\ntemplates/macos.zip\n").unwrap(), ["version.txt", "macos.zip"]);
        for listing in ["templates/macos.zip\n", "version.txt\n", "templates/version.txt\ntemplates/../evil\n", "templates/version.txt\ntemplates/sub/x\n", "templates/version.txt\n/etc/passwd\n", ""] {
            assert!(archive_files(listing).is_err(), "{listing:?}");
        }
    }

    #[tokio::test]
    async fn cancel_ends_the_job_under_way_and_skips_the_rest() {
        let _turn = SERIAL.lock().await;
        let d = tempfile::tempdir().unwrap();
        let p = game(d.path(), &[("Linux", "build/tiny.x86_64"), ("Web", "build/web/index.html")]);
        // The exporter starts a helper of its own (as signing or Gradle would) and waits.
        let marker = d.path().join("helper-alive");
        std::fs::create_dir_all(p.join("build")).unwrap();
        std::fs::write(p.join("build/keep.txt"), "mine").unwrap();
        let bin = fake_godot(d.path(), &format!("printf 'half' > \"$OUT\"\necho '[   0% ] export | Started'\n(sleep 3; touch \"{}\") &\nsleep 30", marker.display()));
        let (_, heard, rx) = run(&bin, &p, &[job("Linux", Mode::Release), job("Web", Mode::Release)]);
        // A second run is refused while one is going.
        let again = start(bin.clone(), p.clone(), "p", &[job("Linux", Mode::Release)], |_| {});
        assert_eq!(again.unwrap_err().to_string(), "An export is already running.");
        // Once it has said something, stop it.
        for _ in 0..200 {
            if heard.lock().unwrap().iter().any(|e| matches!(e, Event::Log(_))) {
                break;
            }
            tokio::time::sleep(Duration::from_millis(25)).await;
        }
        let asked = Instant::now();
        assert!(cancel());
        let finished = ended(rx).await;
        assert!(asked.elapsed() < Duration::from_secs(5), "a cancel doesn't wait for the exporter");
        assert!(finished.cancelled && !finished.ok);
        assert_eq!(finished.results.iter().map(|r| (r.cancelled, r.ok, r.code)).collect::<Vec<_>>(), [(true, false, None), (true, false, None)]);
        assert!(finished.results[0].log.contains("Started") && finished.results[1].log.is_empty());
        // The second job never ran.
        assert_eq!(std::fs::read_to_string(d.path().join("args.txt")).unwrap().matches("--export-release").count(), 1);
        assert!(!cancel(), "nothing left to cancel");
        // The half-written build this run made is gone; the file that was there before stays.
        assert!(!p.join("build/tiny.x86_64").exists(), "a cancelled build is removed");
        assert_eq!(std::fs::read_to_string(p.join("build/keep.txt")).unwrap(), "mine");
        // What the exporter started went with it.
        tokio::time::sleep(Duration::from_millis(3500)).await;
        assert!(!marker.exists(), "the exporter's own helper was ended too");
    }
}
