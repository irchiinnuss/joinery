//! Restore-data retention and the history lock (`joinery/transactions.py`).
//!
//! The lock is the same `flock(LOCK_EX | LOCK_NB)` on `.joinery/history.lock`
//! that Python takes, so the two implementations never prune at the same time.

use crate::transaction::{FileTransaction, Result, TxError, TRANSACTIONS};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

/// `[history]` in a project's joinery.toml.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct HistoryPolicy {
    pub keep: u64,
    pub max_mb: u64,
}

impl Default for HistoryPolicy {
    fn default() -> Self {
        HistoryPolicy {
            keep: 50,
            max_mb: 2048,
        }
    }
}

impl HistoryPolicy {
    pub fn max_bytes(&self) -> u64 {
        self.max_mb * 1024 * 1024
    }
}

fn invalid(detail: impl std::fmt::Display) -> TxError {
    TxError(format!("joinery.toml [history] is invalid: {detail}"))
}

/// `load_policy(project)`.
pub fn load_policy(project: &Path) -> Result<HistoryPolicy> {
    let path = project.join("joinery.toml");
    if !path.is_file() {
        return Ok(HistoryPolicy::default());
    }
    let text = fs::read_to_string(&path)?;
    let raw: toml::Table = text.parse().map_err(invalid)?;
    let Some(section) = raw.get("history") else {
        return Ok(HistoryPolicy::default());
    };
    let table = section.as_table().ok_or_else(|| invalid("not a table"))?;
    let mut policy = HistoryPolicy::default();
    for (key, value) in table {
        let number = match value {
            toml::Value::Integer(n) if *n >= 1 => *n as u64,
            _ => {
                return Err(invalid(format!(
                    "{key} must be a whole number of at least 1"
                )))
            }
        };
        match key.as_str() {
            "keep" => policy.keep = number,
            "max_mb" => policy.max_mb = number,
            _ => return Err(invalid(format!("{key}: extra inputs are not permitted"))),
        }
    }
    Ok(policy)
}

/// `float(text)` for a string.
pub fn py_float(text: &str) -> Result<f64> {
    text.trim().parse::<f64>().map_err(|_| {
        TxError(format!(
            "could not convert string to float: {}",
            joinery_protocol::py::str_repr(text)
        ))
    })
}

/// Only one process prunes or compacts a project's history at a time.
pub struct HistoryLock {
    file: fs::File,
}

impl HistoryLock {
    pub fn new(project: &Path) -> Result<Self> {
        let path = project.join(".joinery/history.lock");
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent)?;
        }
        let file = fs::OpenOptions::new()
            .read(true)
            .append(true)
            .create(true)
            .open(&path)?;
        #[cfg(unix)]
        {
            use std::os::unix::io::AsRawFd;
            // SAFETY: flock on a descriptor this struct owns.
            let result = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
            if result != 0 {
                let error = std::io::Error::last_os_error();
                if error.raw_os_error() == Some(libc::EWOULDBLOCK) {
                    return Err(TxError(
                        "Joinery is already tidying this project's history.".into(),
                    ));
                }
                return Err(error.into());
            }
        }
        Ok(HistoryLock { file })
    }
}

impl Drop for HistoryLock {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            use std::os::unix::io::AsRawFd;
            // SAFETY: unlocking the descriptor this struct owns.
            unsafe {
                libc::flock(self.file.as_raw_fd(), libc::LOCK_UN);
            }
        }
    }
}

/// `_wait_for_history(project)`: the lock, waiting up to ten seconds.
pub fn wait_for_history(project: &Path) -> Result<HistoryLock> {
    let deadline = Instant::now() + Duration::from_secs(10);
    loop {
        match HistoryLock::new(project) {
            Ok(lock) => return Ok(lock),
            Err(e) if Instant::now() >= deadline => return Err(e),
            Err(_) => std::thread::sleep(Duration::from_millis(100)),
        }
    }
}

/// The journals under `.joinery/transactions`, sorted by path (`glob("*/journal.json")`).
pub fn journals(project: &Path) -> Vec<PathBuf> {
    let dir = project.join(TRANSACTIONS);
    let mut found: Vec<PathBuf> = fs::read_dir(&dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path().join("journal.json"))
        .filter(|p| p.is_file())
        .collect();
    found.sort();
    found
}

fn when(tx: &FileTransaction) -> f64 {
    if tx.decided != 0.0 {
        return tx.decided;
    }
    if tx.created != 0.0 {
        return tx.created;
    }
    fs::metadata(&tx.journal)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

/// `list_transactions(project)`: every readable transaction, oldest first.
pub fn list_transactions(project: &Path) -> Vec<FileTransaction> {
    let project = joinery_protocol::paths::resolve(project);
    let mut found: Vec<FileTransaction> = journals(&project)
        .iter()
        .filter_map(|j| {
            let id = j.parent()?.file_name()?.to_string_lossy().into_owned();
            FileTransaction::load(&project, &id).ok()
        })
        .collect();
    found.sort_by(|a, b| {
        when(a)
            .partial_cmp(&when(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    found
}

/// `peek_state(journal)`: the state from the journal's first bytes ("" when unsure).
pub fn peek_state(journal: &Path) -> String {
    use std::io::Read;
    let mut head = vec![0u8; 2048];
    let Ok(mut file) = fs::File::open(journal) else {
        return String::new();
    };
    let n = file.read(&mut head).unwrap_or(0);
    let re = regex::bytes::Regex::new(r#""state"\s*:\s*"([a-z_]+)""#).expect("pattern");
    re.captures(&head[..n])
        .map(|c| String::from_utf8_lossy(&c[1]).into_owned())
        .unwrap_or_default()
}

/// `transactions_in(project, state)`.
pub fn transactions_in(project: &Path, state: &str) -> Vec<FileTransaction> {
    let project = joinery_protocol::paths::resolve(project);
    let mut found: Vec<FileTransaction> = journals(&project)
        .iter()
        .filter(|j| {
            let peeked = peek_state(j);
            peeked.is_empty() || peeked == state
        })
        .filter_map(|j| {
            let id = j.parent()?.file_name()?.to_string_lossy().into_owned();
            FileTransaction::load(&project, &id).ok()
        })
        .filter(|tx| tx.state == state)
        .collect();
    found.sort_by(|a, b| {
        when(a)
            .partial_cmp(&when(b))
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    found
}

/// What `apply_retention` kept and pruned.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Retention {
    pub kept: u64,
    pub kept_bytes: u64,
    pub pruned: u64,
    pub pruned_bytes: u64,
}

/// `apply_retention(project, policy, dry_run)`.
pub fn apply_retention(
    project: &Path,
    policy: Option<HistoryPolicy>,
    dry_run: bool,
) -> Result<Retention> {
    let project = joinery_protocol::paths::resolve(project);
    let policy = match policy {
        Some(p) => p,
        None => load_policy(&project)?,
    };
    let mut out = Retention::default();
    let _lock = HistoryLock::new(&project)?;
    let mut found = list_transactions(&project);
    if !dry_run {
        for tx in &found {
            tx.tidy();
        }
    }
    let mut window = true;
    let accepted: Vec<usize> = (0..found.len())
        .rev()
        .filter(|&i| found[i].state == "accepted")
        .collect();
    for (index, &i) in accepted.iter().enumerate() {
        if !found[i].revertible {
            continue;
        }
        let size = found[i].restore_bytes();
        window = window
            && (index == 0
                || ((index as u64) < policy.keep && out.kept_bytes + size <= policy.max_bytes()));
        if window {
            out.kept += 1;
            out.kept_bytes += size;
            continue;
        }
        out.pruned += 1;
        out.pruned_bytes += size;
        if !dry_run {
            found[i].drop_restore_data("retention")?;
        }
    }
    let reverted: Vec<usize> = (0..found.len())
        .rev()
        .filter(|&i| found[i].state == "reverted")
        .collect();
    for &i in reverted.iter().skip(policy.keep as usize) {
        let size = found[i].restore_bytes();
        if size > 0 {
            out.pruned_bytes += size;
            if !dry_run {
                found[i].drop_restore_data("retention")?;
            }
        }
    }
    Ok(out)
}
