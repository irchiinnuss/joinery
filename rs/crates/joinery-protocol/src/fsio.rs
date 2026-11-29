//! File writes as `joinery.transactions.atomic_json` makes them.

use crate::pyjson::dumps_indent;
use serde_json::Value;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

fn temp_name(dir: &Path, prefix: &str, attempt: u32) -> PathBuf {
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let seed = nanos ^ (u128::from(std::process::id()) << 64) ^ (u128::from(attempt) * 0x9E37_79B9);
    let alphabet = b"abcdefghijklmnopqrstuvwxyz0123456789_";
    let mut value = seed;
    let mut suffix = String::new();
    for _ in 0..8 {
        suffix.push(alphabet[(value % alphabet.len() as u128) as usize] as char);
        value /= alphabet.len() as u128;
        value ^= nanos.rotate_left(7);
    }
    dir.join(format!("{prefix}{suffix}"))
}

/// A new file in `dir`, readable and writable only by its owner (`mkstemp`).
pub fn mkstemp(dir: &Path, prefix: &str) -> io::Result<(fs::File, PathBuf)> {
    for attempt in 0..100 {
        let name = temp_name(dir, prefix, attempt);
        let mut options = OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.mode(0o600);
        }
        match options.open(&name) {
            Ok(file) => return Ok((file, name)),
            Err(e) if e.kind() == io::ErrorKind::AlreadyExists => continue,
            Err(e) => return Err(e),
        }
    }
    Err(io::Error::new(
        io::ErrorKind::AlreadyExists,
        "No usable temporary file name found",
    ))
}

/// `atomic_json(path, data)`: `json.dump(indent=2)` to a private temp file,
/// fsynced, then renamed over `path`.
pub fn atomic_json(path: &Path, data: &Value) -> io::Result<()> {
    let parent = path.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    let (mut file, name) = mkstemp(parent, ".write-")?;
    let result = (|| {
        file.write_all(dumps_indent(data, 2).as_bytes())?;
        file.flush()?;
        file.sync_all()?;
        drop(file);
        fs::rename(&name, path)
    })();
    if name.exists() {
        let _ = fs::remove_file(&name);
    }
    result
}

/// `json.loads(path.read_text())`, `None` on any read or parse error.
pub fn read_json(path: &Path) -> Option<Value> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

/// `_read_json` of team.py and friends: a dict, `{}` for anything else.
pub fn read_json_object(path: &Path) -> serde_json::Map<String, Value> {
    match read_json(path) {
        Some(Value::Object(map)) => map,
        _ => serde_json::Map::new(),
    }
}

/// Python's `FileNotFoundError` text for `path`.
pub fn not_found(path: &Path) -> String {
    format!(
        "[Errno 2] No such file or directory: {}",
        crate::py::str_repr(&path.to_string_lossy())
    )
}
