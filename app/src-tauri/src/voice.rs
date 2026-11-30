//! Voice input for the composer: speech to text on this computer, never a server.
//!
//! - macOS: Apple's Speech framework with `requiresOnDeviceRecognition = true`
//!   (`SFSpeechRecognizer` + `SFSpeechAudioBufferRecognitionRequest`, fed by an
//!   `AVAudioEngine` input tap). When the locale's recogniser can't run on this
//!   Mac, voice input is refused with a message; there is no server fallback.
//! - Linux: a whisper.cpp binary (`whisper-cli`) and a ggml model that are already
//!   installed, recorded with `arecord` or `parecord` if present. Nothing is
//!   downloaded; without all three the mic is hidden and Settings says why.
//! - Windows: not offered.
//!
//! Commands: `voice_status`, `voice_start`, `voice_stop`. Events, all to the UI:
//! `voice://partial` and `voice://final` (`{ text }`), `voice://level`
//! (`{ level }`, 0–1) and `voice://error` (`{ message }`). The transcript only
//! ever goes into the composer; nothing is sent.

use serde::Serialize;
use std::path::{Path, PathBuf};

pub const PARTIAL: &str = "voice://partial";
pub const FINAL: &str = "voice://final";
pub const LEVEL: &str = "voice://level";
pub const ERROR: &str = "voice://error";

/// A permission as the OS reports it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Permission {
    Granted,
    Denied,
    Restricted,
    NotDetermined,
    /// This engine asks for no permission (Linux).
    NotNeeded,
    /// The OS can't say (an older macOS asks when the microphone first opens).
    Unknown,
}

/// What `voice_status` answers.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct VoiceStatus {
    /// Voice input can be used here (the mic shows). Permissions may still be asked for.
    pub available: bool,
    /// Recognition runs on this computer. Always true when `available`.
    pub on_device: bool,
    /// "apple-speech", "whisper.cpp", or "" when none.
    pub engine: &'static str,
    pub platform: &'static str,
    pub microphone: Permission,
    pub speech: Permission,
    /// The language recognised, e.g. "en_GB".
    pub locale: String,
    /// Why it's unavailable and how to turn it on; or what a denied permission needs.
    pub reason: String,
}

const PLATFORM: &str = if cfg!(target_os = "macos") {
    "macos"
} else if cfg!(target_os = "linux") {
    "linux"
} else {
    "windows"
};

pub const MIC_SETTINGS: &str =
    "Joinery can't use the microphone. Turn it on in System Settings › Privacy & Security › Microphone, then try again.";
pub const SPEECH_SETTINGS: &str =
    "Joinery can't use speech recognition. Turn it on in System Settings › Privacy & Security › Speech Recognition, then try again.";

// ---------- status mapping (pure, tested) ----------

/// `SFSpeechRecognizerAuthorizationStatus` as a permission.
pub fn speech_permission(raw: isize) -> Permission {
    match raw {
        0 => Permission::NotDetermined,
        1 => Permission::Denied,
        2 => Permission::Restricted,
        3 => Permission::Granted,
        _ => Permission::Unknown,
    }
}

/// `AVAudioApplicationRecordPermission` (four-char codes) as a permission.
pub fn record_permission(raw: isize) -> Permission {
    match raw {
        0x756e_6474 => Permission::NotDetermined, // 'undt'
        0x6465_6e79 => Permission::Denied,        // 'deny'
        0x6772_6e74 => Permission::Granted,       // 'grnt'
        _ => Permission::Unknown,
    }
}

/// What the Mac reports, gathered by `mac::facts`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MacFacts {
    /// The app's Info.plist says why it uses the microphone and speech recognition.
    pub usage_strings: bool,
    /// A recogniser exists for the user's language.
    pub recognizer: bool,
    pub on_device: bool,
    pub locale: String,
    pub speech: Permission,
    pub microphone: Permission,
}

/// The status the UI sees on a Mac.
pub fn mac_status(f: &MacFacts) -> VoiceStatus {
    let reason = if !f.usage_strings {
        "Voice input needs the Joinery app bundle, whose Info.plist says why it uses the microphone. Build it with app/scripts/bundle-macos.sh.".to_string()
    } else if !f.recognizer {
        format!("Speech recognition doesn't support your language ({}) on this Mac.", f.locale)
    } else if !f.on_device {
        format!(
            "Speech recognition for {} can't run on this Mac, and Joinery never sends your voice to a server. Add the language under System Settings › Keyboard › Dictation, then check again.",
            f.locale
        )
    } else if matches!(f.microphone, Permission::Denied | Permission::Restricted) {
        MIC_SETTINGS.to_string()
    } else if matches!(f.speech, Permission::Denied | Permission::Restricted) {
        SPEECH_SETTINGS.to_string()
    } else {
        String::new()
    };
    let available = f.usage_strings && f.recognizer && f.on_device;
    VoiceStatus {
        available,
        on_device: f.on_device,
        engine: if f.recognizer { "apple-speech" } else { "" },
        platform: "macos",
        microphone: f.microphone,
        speech: f.speech,
        locale: f.locale.clone(),
        reason,
    }
}

// ---------- Linux: an installed whisper.cpp (pure probe, tested) ----------

/// What a local whisper.cpp setup needs: the binary, a model file and a recorder.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WhisperSetup {
    pub binary: PathBuf,
    pub model: PathBuf,
    /// `arecord` or `parecord`.
    pub recorder: PathBuf,
}

pub const LINUX_HOW: &str = "Voice input uses a whisper.cpp that is already installed: put whisper-cli on your PATH, a ggml model (ggml-base.en.bin, say) in ~/.local/share/whisper.cpp/models or set WHISPER_MODEL to it, and have arecord or parecord. Joinery downloads nothing and your voice stays on this computer.";

/// A program in one of `dirs`, by the first name found.
pub fn find_program(names: &[&str], dirs: &[PathBuf]) -> Option<PathBuf> {
    for dir in dirs {
        for name in names {
            let p = dir.join(name);
            if is_executable(&p) {
                return Some(p);
            }
        }
    }
    None
}

fn is_executable(p: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(p) else { return false };
    if !meta.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        meta.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

/// The whisper.cpp binary: `whisper-cli` (current name) or `whisper-cpp` (some
/// packages), or the older `main` only where it sits in a whisper.cpp folder.
pub fn find_whisper(dirs: &[PathBuf]) -> Option<PathBuf> {
    find_program(&["whisper-cli", "whisper-cpp"], dirs).or_else(|| {
        dirs.iter()
            .filter(|d| d.to_string_lossy().to_lowercase().contains("whisper"))
            .map(|d| d.join("main"))
            .find(|p| is_executable(p))
    })
}

/// Where whisper.cpp models are looked for, in order.
pub fn model_dirs(home: Option<&Path>, xdg_data: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(x) = xdg_data {
        dirs.push(x.join("whisper.cpp/models"));
        dirs.push(x.join("whisper/models"));
    }
    if let Some(h) = home {
        dirs.push(h.join(".local/share/whisper.cpp/models"));
        dirs.push(h.join(".local/share/whisper/models"));
        dirs.push(h.join(".cache/whisper.cpp"));
        dirs.push(h.join("whisper.cpp/models"));
    }
    dirs.push(PathBuf::from("/usr/local/share/whisper.cpp/models"));
    dirs.push(PathBuf::from("/usr/share/whisper.cpp/models"));
    dirs.push(PathBuf::from("/usr/share/whisper/models"));
    dirs
}

/// A ggml model: `explicit` (WHISPER_MODEL) when it is a file, else the first
/// `ggml-*.bin` in the first folder that has one (sorted, so the choice is stable).
pub fn find_model(explicit: Option<&Path>, dirs: &[PathBuf]) -> Option<PathBuf> {
    if let Some(p) = explicit {
        if p.is_file() {
            return Some(p.to_path_buf());
        }
    }
    for dir in dirs {
        let Ok(entries) = std::fs::read_dir(dir) else { continue };
        let mut models: Vec<PathBuf> = entries
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| {
                let name = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
                name.starts_with("ggml-") && name.ends_with(".bin") && p.is_file()
            })
            .collect();
        models.sort();
        if let Some(m) = models.into_iter().next() {
            return Some(m);
        }
    }
    None
}

/// The whole probe, given PATH's folders and the model folders.
pub fn probe_whisper(path_dirs: &[PathBuf], explicit_model: Option<&Path>, model_dirs: &[PathBuf]) -> Option<WhisperSetup> {
    Some(WhisperSetup {
        binary: find_whisper(path_dirs)?,
        model: find_model(explicit_model, model_dirs)?,
        recorder: find_program(&["arecord", "parecord"], path_dirs)?,
    })
}

/// The probe against this machine's PATH, HOME, XDG_DATA_HOME and WHISPER_MODEL.
pub fn probe_whisper_here() -> Option<WhisperSetup> {
    let path_dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    let home = std::env::var_os("HOME").map(PathBuf::from);
    let xdg = std::env::var_os("XDG_DATA_HOME").map(PathBuf::from);
    let explicit = std::env::var_os("WHISPER_MODEL").map(PathBuf::from);
    probe_whisper(&path_dirs, explicit.as_deref(), &model_dirs(home.as_deref(), xdg.as_deref()))
}

pub fn linux_status(setup: Option<&WhisperSetup>) -> VoiceStatus {
    VoiceStatus {
        available: setup.is_some(),
        on_device: setup.is_some(),
        engine: if setup.is_some() { "whisper.cpp" } else { "" },
        platform: "linux",
        microphone: Permission::NotNeeded,
        speech: Permission::NotNeeded,
        locale: String::new(),
        reason: if setup.is_some() { String::new() } else { LINUX_HOW.to_string() },
    }
}

/// The recorder's command line: 16 kHz mono 16-bit WAV, what whisper.cpp reads.
pub fn record_args(recorder: &Path, out: &Path) -> Vec<String> {
    let out = out.to_string_lossy().to_string();
    if recorder.file_name().and_then(|n| n.to_str()) == Some("parecord") {
        vec!["--rate=16000".into(), "--channels=1".into(), "--format=s16le".into(), "--file-format=wav".into(), out]
    } else {
        vec!["-q".into(), "-f".into(), "S16_LE".into(), "-r".into(), "16000".into(), "-c".into(), "1".into(), "-t".into(), "wav".into(), out]
    }
}

/// whisper.cpp's command line: text only, no timestamps or progress.
pub fn whisper_args(model: &Path, wav: &Path) -> Vec<String> {
    vec![
        "-m".into(),
        model.to_string_lossy().to_string(),
        "-f".into(),
        wav.to_string_lossy().to_string(),
        "-nt".into(),
        "-np".into(),
    ]
}

/// whisper.cpp's output as one line of text (it may print a line per segment).
pub fn whisper_text(stdout: &str) -> String {
    stdout.split_whitespace().collect::<Vec<_>>().join(" ")
}

// ---------- level meter (pure, tested) ----------

/// An RMS amplitude (0–1 full scale) as a meter level 0–1: −50 dBFS and below is 0.
pub fn level_from_rms(rms: f32) -> f32 {
    if rms <= 0.0 || !rms.is_finite() {
        return 0.0;
    }
    let db = 20.0 * rms.log10();
    ((db + 50.0) / 50.0).clamp(0.0, 1.0)
}

pub fn level_f32(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum: f32 = samples.iter().map(|s| s * s).sum();
    level_from_rms((sum / samples.len() as f32).sqrt())
}

/// Little-endian 16-bit PCM bytes.
pub fn level_i16(bytes: &[u8]) -> f32 {
    let samples: Vec<f32> = bytes.chunks_exact(2).map(|c| f32::from(i16::from_le_bytes([c[0], c[1]])) / 32768.0).collect();
    level_f32(&samples)
}

// ---------- commands ----------

#[tauri::command]
pub async fn voice_status() -> VoiceStatus {
    tauri::async_runtime::spawn_blocking(status).await.unwrap_or_else(|_| unavailable("Couldn't check voice input."))
}

#[tauri::command]
pub async fn voice_start(app: tauri::AppHandle) -> Result<(), String> {
    start(app).await
}

/// Stop listening. The transcript arrives as `voice://final`; with `cancel`, nothing does.
#[tauri::command]
pub async fn voice_stop(app: tauri::AppHandle, cancel: Option<bool>) -> Result<(), String> {
    stop(app, cancel.unwrap_or(false))
}

fn unavailable(reason: &str) -> VoiceStatus {
    VoiceStatus {
        available: false,
        on_device: false,
        engine: "",
        platform: PLATFORM,
        microphone: Permission::Unknown,
        speech: Permission::Unknown,
        locale: String::new(),
        reason: reason.to_string(),
    }
}

#[cfg(target_os = "macos")]
fn status() -> VoiceStatus {
    mac_status(&mac::facts())
}
#[cfg(target_os = "macos")]
async fn start(app: tauri::AppHandle) -> Result<(), String> {
    mac::start(app).await
}
#[cfg(target_os = "macos")]
fn stop(app: tauri::AppHandle, cancel: bool) -> Result<(), String> {
    mac::stop(app, cancel)
}

#[cfg(target_os = "linux")]
fn status() -> VoiceStatus {
    linux_status(probe_whisper_here().as_ref())
}
#[cfg(target_os = "linux")]
async fn start(app: tauri::AppHandle) -> Result<(), String> {
    let setup = probe_whisper_here().ok_or_else(|| LINUX_HOW.to_string())?;
    local::start(app, setup)
}
#[cfg(target_os = "linux")]
fn stop(app: tauri::AppHandle, cancel: bool) -> Result<(), String> {
    local::stop(app, cancel)
}

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn status() -> VoiceStatus {
    unavailable("Voice input isn't available on Windows.")
}
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
async fn start(_app: tauri::AppHandle) -> Result<(), String> {
    Err("Voice input isn't available on Windows.".into())
}
#[cfg(not(any(target_os = "macos", target_os = "linux")))]
fn stop(_app: tauri::AppHandle, _cancel: bool) -> Result<(), String> {
    Ok(())
}

// ---------- Linux: record, then transcribe with the installed whisper.cpp ----------

/// Compiled everywhere so it is checked on every platform; used on Linux.
#[cfg_attr(not(target_os = "linux"), allow(dead_code))]
mod local {
    use super::*;
    use std::io::{Read, Seek, SeekFrom};
    use std::process::{Child, Command, Stdio};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::Duration;
    use tauri::Emitter;

    struct Session {
        recorder: Child,
        wav: PathBuf,
        setup: WhisperSetup,
        metering: Arc<AtomicBool>,
    }

    static SESSION: Mutex<Option<Session>> = Mutex::new(None);

    pub fn start(app: tauri::AppHandle, setup: WhisperSetup) -> Result<(), String> {
        let mut slot = SESSION.lock().map_err(|_| "Voice input is stuck; restart Joinery.".to_string())?;
        if slot.is_some() {
            return Err("Voice input is already listening.".into());
        }
        let wav = std::env::temp_dir().join(format!("joinery-voice-{}.wav", std::process::id()));
        let recorder = Command::new(&setup.recorder)
            .args(record_args(&setup.recorder, &wav))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Couldn't start {}: {e}", setup.recorder.display()))?;
        let metering = Arc::new(AtomicBool::new(true));
        // The meter: the loudness of the last 0.1 s written, ten times a second.
        let (flag, path) = (metering.clone(), wav.clone());
        std::thread::spawn(move || {
            while flag.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_millis(80));
                if let Some(level) = tail_level(&path) {
                    let _ = app.emit(LEVEL, serde_json::json!({ "level": level }));
                }
            }
        });
        *slot = Some(Session { recorder, wav, setup, metering });
        Ok(())
    }

    fn tail_level(path: &Path) -> Option<f32> {
        let mut f = std::fs::File::open(path).ok()?;
        let len = f.metadata().ok()?.len();
        if len <= 44 {
            return Some(0.0);
        }
        let from = len.saturating_sub(3200).max(44) & !1;
        f.seek(SeekFrom::Start(from)).ok()?;
        let mut buf = Vec::new();
        f.read_to_end(&mut buf).ok()?;
        Some(level_i16(&buf))
    }

    pub fn stop(app: tauri::AppHandle, cancel: bool) -> Result<(), String> {
        let session = SESSION.lock().map_err(|_| "Voice input is stuck; restart Joinery.".to_string())?.take();
        let Some(mut s) = session else { return Ok(()) };
        s.metering.store(false, Ordering::Relaxed);
        // SIGINT lets the recorder finish the WAV header.
        let _ = Command::new("kill").args(["-INT", &s.recorder.id().to_string()]).status();
        let _ = s.recorder.wait();
        if cancel {
            let _ = std::fs::remove_file(&s.wav);
            return Ok(());
        }
        std::thread::spawn(move || {
            let out = Command::new(&s.setup.binary).args(whisper_args(&s.setup.model, &s.wav)).stdin(Stdio::null()).output();
            let _ = std::fs::remove_file(&s.wav);
            match out {
                Ok(o) if o.status.success() => {
                    let _ = app.emit(FINAL, serde_json::json!({ "text": whisper_text(&String::from_utf8_lossy(&o.stdout)) }));
                }
                Ok(o) => {
                    let _ = app.emit(ERROR, serde_json::json!({ "message": format!("whisper.cpp couldn't transcribe: {}", String::from_utf8_lossy(&o.stderr).trim()) }));
                }
                Err(e) => {
                    let _ = app.emit(ERROR, serde_json::json!({ "message": format!("Couldn't run whisper.cpp: {e}") }));
                }
            }
        });
        Ok(())
    }
}

// ---------- macOS: the Speech framework, on-device only ----------

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use block2::RcBlock;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyClass, Bool, NSObjectProtocol};
    use objc2::{sel, AllocAnyThread};
    use objc2_avf_audio::{AVAudioApplication, AVAudioEngine, AVAudioPCMBuffer, AVAudioTime};
    use objc2_foundation::{ns_string, NSBundle, NSError, NSLocale, NSOperationQueue};
    use objc2_speech::{
        SFSpeechAudioBufferRecognitionRequest, SFSpeechRecognitionResult, SFSpeechRecognitionTask, SFSpeechRecognitionTaskHint,
        SFSpeechRecognizer, SFSpeechRecognizerAuthorizationStatus,
    };
    use std::ptr::NonNull;
    use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};
    use tauri::Emitter;
    use tokio::sync::oneshot;

    /// The live recording. Its Objective-C objects are only touched under the
    /// mutex below; Apple documents them as usable from any thread.
    struct Session {
        engine: Retained<AVAudioEngine>,
        request: Retained<SFSpeechAudioBufferRecognitionRequest>,
        task: Retained<SFSpeechRecognitionTask>,
        _recognizer: Retained<SFSpeechRecognizer>,
        _queue: Retained<NSOperationQueue>,
        shared: Arc<Shared>,
    }
    // SAFETY: the objects are owned by this session alone and used under SESSION's lock.
    unsafe impl Send for Session {}

    static SESSION: Mutex<Option<Session>> = Mutex::new(None);

    /// State shared with the result handler and the audio tap.
    struct Shared {
        done: AtomicBool,
        stopping: AtomicBool,
        cancelled: AtomicBool,
        last: Mutex<String>,
    }

    impl Shared {
        /// Emit the transcript once, whichever of the result, an error or the timeout comes first.
        fn finish(&self, app: &tauri::AppHandle, text: Option<String>) {
            if self.cancelled.load(Ordering::SeqCst) || self.done.swap(true, Ordering::SeqCst) {
                return;
            }
            let text = text.unwrap_or_else(|| self.last.lock().map(|t| t.clone()).unwrap_or_default());
            let _ = app.emit(FINAL, serde_json::json!({ "text": text }));
        }
    }

    fn usage_strings() -> bool {
        let bundle = NSBundle::mainBundle();
        bundle.objectForInfoDictionaryKey(ns_string!("NSMicrophoneUsageDescription")).is_some()
            && bundle.objectForInfoDictionaryKey(ns_string!("NSSpeechRecognitionUsageDescription")).is_some()
    }

    /// AVAudioApplication is macOS 14+; on older systems the OS asks when the input opens.
    fn has_audio_application() -> bool {
        AnyClass::get(c"AVAudioApplication").is_some()
    }

    fn microphone() -> Permission {
        if !has_audio_application() {
            return Permission::Unknown;
        }
        record_permission(unsafe { AVAudioApplication::sharedInstance().recordPermission() }.0)
    }

    fn recognizer() -> Option<Retained<SFSpeechRecognizer>> {
        unsafe { SFSpeechRecognizer::init(SFSpeechRecognizer::alloc()) }
    }

    pub fn facts() -> MacFacts {
        let locale = NSLocale::currentLocale().localeIdentifier().to_string();
        let rec = recognizer();
        MacFacts {
            usage_strings: usage_strings(),
            recognizer: rec.is_some(),
            on_device: rec.as_ref().is_some_and(|r| unsafe { r.supportsOnDeviceRecognition() }),
            locale,
            speech: speech_permission(unsafe { SFSpeechRecognizer::authorizationStatus() }.0),
            microphone: microphone(),
        }
    }

    async fn ask_speech() -> Permission {
        let (tx, rx) = oneshot::channel();
        {
            // The block is dropped before the await: the future stays Send.
            let tx = Mutex::new(Some(tx));
            let block = RcBlock::new(move |status: SFSpeechRecognizerAuthorizationStatus| {
                if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                    let _ = tx.send(status.0);
                }
            });
            unsafe { SFSpeechRecognizer::requestAuthorization(&block) };
        }
        rx.await.map(speech_permission).unwrap_or(Permission::Unknown)
    }

    async fn ask_microphone() -> Permission {
        let (tx, rx) = oneshot::channel();
        {
            let tx = Mutex::new(Some(tx));
            let block = RcBlock::new(move |granted: Bool| {
                if let Some(tx) = tx.lock().ok().and_then(|mut t| t.take()) {
                    let _ = tx.send(granted.as_bool());
                }
            });
            unsafe { AVAudioApplication::requestRecordPermissionWithCompletionHandler(&block) };
        }
        match rx.await {
            Ok(true) => Permission::Granted,
            Ok(false) => Permission::Denied,
            Err(_) => Permission::Unknown,
        }
    }

    pub async fn start(app: tauri::AppHandle) -> Result<(), String> {
        if SESSION.lock().map_err(|_| "Voice input is stuck; restart Joinery.")?.is_some() {
            return Err("Voice input is already listening.".into());
        }
        let f = facts();
        let st = mac_status(&f);
        if !st.available {
            return Err(st.reason);
        }
        // Ask on first use; explain System Settings once refused.
        let speech = if f.speech == Permission::NotDetermined { ask_speech().await } else { f.speech };
        if matches!(speech, Permission::Denied | Permission::Restricted) {
            return Err(SPEECH_SETTINGS.into());
        }
        if has_audio_application() {
            let mic = if f.microphone == Permission::NotDetermined { ask_microphone().await } else { f.microphone };
            if matches!(mic, Permission::Denied | Permission::Restricted) {
                return Err(MIC_SETTINGS.into());
            }
        }
        let session = begin(app)?;
        let mut slot = SESSION.lock().map_err(|_| "Voice input is stuck; restart Joinery.")?;
        if slot.is_some() {
            // Started twice at once: keep the first.
            teardown(&session, true);
            return Err("Voice input is already listening.".into());
        }
        *slot = Some(session);
        Ok(())
    }

    fn begin(app: tauri::AppHandle) -> Result<Session, String> {
        let recognizer = recognizer().ok_or("Speech recognition doesn't support your language on this Mac.")?;
        if !unsafe { recognizer.supportsOnDeviceRecognition() } {
            return Err("Speech recognition for your language can't run on this Mac, and Joinery never sends your voice to a server.".into());
        }
        if !unsafe { recognizer.isAvailable() } {
            return Err("Speech recognition isn't available right now. Try again in a moment.".into());
        }
        // Results on a queue of our own, not the main thread's.
        let queue = NSOperationQueue::new();
        unsafe { recognizer.setQueue(&queue) };

        let request = unsafe { SFSpeechAudioBufferRecognitionRequest::new() };
        unsafe {
            request.setShouldReportPartialResults(true);
            // The rule: on this Mac only. A request that can't be served locally fails.
            request.setRequiresOnDeviceRecognition(true);
            request.setTaskHint(SFSpeechRecognitionTaskHint::Dictation);
            if request.respondsToSelector(sel!(setAddsPunctuation:)) {
                request.setAddsPunctuation(true);
            }
        }

        let shared = Arc::new(Shared {
            done: AtomicBool::new(false),
            stopping: AtomicBool::new(false),
            cancelled: AtomicBool::new(false),
            last: Mutex::new(String::new()),
        });

        let (sh, handle) = (shared.clone(), app.clone());
        let on_result = RcBlock::new(move |result: *mut SFSpeechRecognitionResult, error: *mut NSError| {
            if sh.cancelled.load(Ordering::SeqCst) || sh.done.load(Ordering::SeqCst) {
                return;
            }
            // SAFETY: the framework passes a valid result or nil.
            if let Some(r) = unsafe { result.as_ref() } {
                let text = unsafe { r.bestTranscription().formattedString() }.to_string();
                if let Ok(mut last) = sh.last.lock() {
                    last.clone_from(&text);
                }
                if unsafe { r.isFinal() } {
                    sh.finish(&handle, Some(text));
                } else {
                    let _ = handle.emit(PARTIAL, serde_json::json!({ "text": text }));
                }
            }
            if let Some(e) = unsafe { error.as_ref() } {
                if sh.stopping.load(Ordering::SeqCst) {
                    // Ending with no more speech: what was heard is the transcript.
                    sh.finish(&handle, None);
                } else if !sh.done.swap(true, Ordering::SeqCst) {
                    let _ = handle.emit(ERROR, serde_json::json!({ "message": format!("Speech recognition stopped: {}", e.localizedDescription()) }));
                }
            }
        });
        let task = unsafe { recognizer.recognitionTaskWithRequest_resultHandler(&request, &on_result) };

        let engine = unsafe { AVAudioEngine::new() };
        let input = unsafe { engine.inputNode() };
        let format = unsafe { input.outputFormatForBus(0) };
        if unsafe { format.sampleRate() } <= 0.0 || unsafe { format.channelCount() } == 0 {
            unsafe { task.cancel() };
            return Err("No microphone was found. Connect one, or choose an input in System Settings › Sound.".into());
        }
        let (req, handle, last_level) = (request.clone(), app.clone(), AtomicU64::new(0));
        let started = Instant::now();
        let tap = RcBlock::new(move |buffer: NonNull<AVAudioPCMBuffer>, _when: NonNull<AVAudioTime>| {
            // SAFETY: the engine passes a valid buffer for the duration of the call.
            let buffer = unsafe { buffer.as_ref() };
            unsafe { req.appendAudioPCMBuffer(buffer) };
            let now = started.elapsed().as_millis() as u64;
            if now.saturating_sub(last_level.load(Ordering::Relaxed)) < 50 {
                return;
            }
            last_level.store(now, Ordering::Relaxed);
            let frames = unsafe { buffer.frameLength() } as usize;
            let channels = unsafe { buffer.floatChannelData() };
            if channels.is_null() || frames == 0 {
                return;
            }
            // SAFETY: channel 0 holds `frames` floats (the tap's format is float PCM).
            let samples = unsafe { std::slice::from_raw_parts((*channels).as_ptr(), frames) };
            let _ = handle.emit(LEVEL, serde_json::json!({ "level": level_f32(samples) }));
        });
        unsafe {
            input.installTapOnBus_bufferSize_format_block(0, 1024, Some(&format), RcBlock::as_ptr(&tap));
            engine.prepare();
        }
        if let Err(e) = unsafe { engine.startAndReturnError() } {
            unsafe {
                input.removeTapOnBus(0);
                task.cancel();
            }
            return Err(format!("Couldn't open the microphone: {}", e.localizedDescription()));
        }
        Ok(Session { engine, request, task, _recognizer: recognizer, _queue: queue, shared })
    }

    fn teardown(s: &Session, cancel: bool) {
        unsafe {
            s.engine.stop();
            s.engine.inputNode().removeTapOnBus(0);
        }
        if cancel {
            s.shared.cancelled.store(true, Ordering::SeqCst);
            unsafe { s.task.cancel() };
        } else {
            s.shared.stopping.store(true, Ordering::SeqCst);
            unsafe { s.request.endAudio() };
        }
    }

    pub fn stop(app: tauri::AppHandle, cancel: bool) -> Result<(), String> {
        let session = SESSION.lock().map_err(|_| "Voice input is stuck; restart Joinery.")?.take();
        let Some(s) = session else { return Ok(()) };
        teardown(&s, cancel);
        if !cancel {
            // The recogniser normally answers at once; never leave the composer waiting.
            let shared = s.shared.clone();
            std::thread::spawn(move || {
                std::thread::sleep(Duration::from_secs(3));
                shared.finish(&app, None);
            });
        }
        // The task and request live until the recogniser lets go of them.
        drop(s);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn facts() -> MacFacts {
        MacFacts {
            usage_strings: true,
            recognizer: true,
            on_device: true,
            locale: "en_GB".into(),
            speech: Permission::NotDetermined,
            microphone: Permission::NotDetermined,
        }
    }

    #[test]
    fn permissions_map_from_the_os_values() {
        assert_eq!(speech_permission(0), Permission::NotDetermined);
        assert_eq!(speech_permission(1), Permission::Denied);
        assert_eq!(speech_permission(2), Permission::Restricted);
        assert_eq!(speech_permission(3), Permission::Granted);
        assert_eq!(speech_permission(9), Permission::Unknown);
        assert_eq!(record_permission(0x756e6474), Permission::NotDetermined);
        assert_eq!(record_permission(0x64656e79), Permission::Denied);
        assert_eq!(record_permission(0x67726e74), Permission::Granted);
        assert_eq!(record_permission(0), Permission::Unknown);
        let json = serde_json::to_value(mac_status(&facts())).unwrap();
        assert_eq!(json["microphone"], "not_determined");
        assert_eq!(json["engine"], "apple-speech");
    }

    #[test]
    fn a_mac_with_on_device_recognition_is_available_and_asks_on_first_use() {
        let s = mac_status(&facts());
        assert!(s.available && s.on_device);
        assert_eq!(s.reason, "");
    }

    #[test]
    fn no_on_device_recogniser_means_unavailable_never_a_server() {
        let s = mac_status(&MacFacts { on_device: false, ..facts() });
        assert!(!s.available);
        assert!(s.reason.contains("never sends your voice to a server"), "{}", s.reason);
        let s = mac_status(&MacFacts { recognizer: false, on_device: false, ..facts() });
        assert!(!s.available);
        assert_eq!(s.engine, "");
        assert!(s.reason.contains("en_GB"));
    }

    #[test]
    fn missing_usage_strings_are_unavailable_rather_than_a_crash() {
        let s = mac_status(&MacFacts { usage_strings: false, ..facts() });
        assert!(!s.available);
        assert!(s.reason.contains("bundle-macos.sh"));
    }

    #[test]
    fn a_denied_permission_stays_available_and_points_at_system_settings() {
        let s = mac_status(&MacFacts { microphone: Permission::Denied, ..facts() });
        assert!(s.available);
        assert_eq!(s.reason, MIC_SETTINGS);
        let s = mac_status(&MacFacts { speech: Permission::Restricted, microphone: Permission::Granted, ..facts() });
        assert_eq!(s.reason, SPEECH_SETTINGS);
    }

    fn exe(path: &Path) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "#!/bin/sh\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o755)).unwrap();
        }
    }

    #[test]
    fn the_linux_probe_needs_whisper_a_model_and_a_recorder() {
        let tmp = tempfile::tempdir().unwrap();
        let bin = tmp.path().join("bin");
        let models = tmp.path().join("home/.local/share/whisper.cpp/models");
        let home = tmp.path().join("home");
        let dirs = model_dirs(Some(&home), None);
        let path = vec![bin.clone()];
        assert_eq!(probe_whisper(&path, None, &dirs), None);

        exe(&bin.join("whisper-cli"));
        assert_eq!(probe_whisper(&path, None, &dirs), None, "no model, no recorder");
        fs::create_dir_all(&models).unwrap();
        fs::write(models.join("ggml-small.bin"), b"x").unwrap();
        fs::write(models.join("ggml-base.en.bin"), b"x").unwrap();
        fs::write(models.join("notes.txt"), b"x").unwrap();
        assert_eq!(probe_whisper(&path, None, &dirs), None, "no recorder");
        exe(&bin.join("parecord"));
        let found = probe_whisper(&path, None, &dirs).unwrap();
        assert_eq!(found.binary, bin.join("whisper-cli"));
        assert_eq!(found.model, models.join("ggml-base.en.bin"), "sorted, so stable");
        assert_eq!(found.recorder, bin.join("parecord"));
        exe(&bin.join("arecord"));
        assert_eq!(probe_whisper(&path, None, &dirs).unwrap().recorder, bin.join("arecord"), "arecord first");

        let s = linux_status(Some(&found));
        assert!(s.available && s.on_device);
        assert_eq!(s.engine, "whisper.cpp");
        assert_eq!(s.microphone, Permission::NotNeeded);
        let s = linux_status(None);
        assert!(!s.available);
        assert!(s.reason.contains("downloads nothing"));
    }

    #[test]
    fn whisper_model_env_wins_and_a_plain_main_counts_only_in_a_whisper_folder() {
        let tmp = tempfile::tempdir().unwrap();
        let explicit = tmp.path().join("my-model.bin");
        fs::write(&explicit, b"x").unwrap();
        assert_eq!(find_model(Some(&explicit), &[]), Some(explicit.clone()));
        assert_eq!(find_model(Some(&tmp.path().join("missing.bin")), &[]), None);

        let other = tmp.path().join("tools");
        exe(&other.join("main"));
        assert_eq!(find_whisper(std::slice::from_ref(&other)), None);
        let wdir = tmp.path().join("whisper.cpp/build/bin");
        exe(&wdir.join("main"));
        assert_eq!(find_whisper(&[other, wdir.clone()]), Some(wdir.join("main")));
    }

    #[cfg(unix)]
    #[test]
    fn a_file_that_cannot_run_is_not_a_program() {
        let tmp = tempfile::tempdir().unwrap();
        fs::write(tmp.path().join("whisper-cli"), "").unwrap();
        assert_eq!(find_program(&["whisper-cli"], &[tmp.path().to_path_buf()]), None);
    }

    #[test]
    fn command_lines_are_local_and_text_only() {
        let a = record_args(Path::new("/usr/bin/arecord"), Path::new("/tmp/v.wav"));
        assert!(a.contains(&"16000".to_string()) && a.last().unwrap() == "/tmp/v.wav");
        let p = record_args(Path::new("/usr/bin/parecord"), Path::new("/tmp/v.wav"));
        assert!(p.contains(&"--file-format=wav".to_string()));
        let w = whisper_args(Path::new("/m/ggml-base.bin"), Path::new("/tmp/v.wav"));
        assert_eq!(w, ["-m", "/m/ggml-base.bin", "-f", "/tmp/v.wav", "-nt", "-np"]);
        assert_eq!(whisper_text("\n Make the door\n  red. \n"), "Make the door red.");
    }

    #[test]
    fn levels_run_from_silence_to_full_scale() {
        assert_eq!(level_f32(&[]), 0.0);
        assert_eq!(level_f32(&[0.0; 64]), 0.0);
        assert_eq!(level_from_rms(f32::NAN), 0.0);
        assert!((level_f32(&[1.0, -1.0]) - 1.0).abs() < 1e-6);
        let quiet = level_f32(&[0.01; 64]);
        let loud = level_f32(&[0.3; 64]);
        assert!(quiet > 0.0 && quiet < loud && loud < 1.0, "{quiet} {loud}");
        let bytes: Vec<u8> = [i16::MAX, i16::MIN].iter().flat_map(|s| s.to_le_bytes()).collect();
        assert!(level_i16(&bytes) > 0.99);
    }

    #[test]
    fn this_platform_reports_a_status() {
        // No hardware is touched: Windows is fixed, Linux probes the PATH, a Mac asks the OS.
        let s = unavailable("x");
        assert_eq!(s.platform, PLATFORM);
        assert!(!s.available);
    }
}
