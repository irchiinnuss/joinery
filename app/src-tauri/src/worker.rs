//! A long-lived Python worker for read-only `joinery` calls.
//!
//! `uv run … joinery <args>` costs most of a second before Joinery runs (uv,
//! then Python importing Joinery). The worker pays that once: one
//! `uv run python` per install, which calls `joinery.cli.main(argv)` for each
//! request and answers with exactly what the command printed. So the output is
//! the same bytes as the CLI's. Only read-only listings go through it; anything
//! that changes a project still runs as its own process.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use serde::Deserialize;
use serde_json::json;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, ChildStdin};
use tokio::sync::{oneshot, Mutex as AsyncMutex};

use crate::tools::uv_path;

/// The commands the worker may run: listings that change nothing.
pub fn read_only(args: &[&str]) -> bool {
    matches!(
        args,
        ["transactions", "list", ..]
            | ["timeline", "list", ..]
            | ["connect", "status", ..]
            | ["chats", "list", ..]
            | ["chats", "show", ..]
    )
}

const PROGRAM: &str = r#"
import contextlib, io, json, os, sys
os.environ.setdefault("JOINERY_BACKGROUND", "1")
from joinery.cli import main
out_stream = sys.stdout
for line in sys.stdin:
    try:
        req = json.loads(line)
    except ValueError:
        continue
    out, err = io.StringIO(), io.StringIO()
    code = 0
    try:
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            code = main(req["argv"]) or 0
    except SystemExit as exc:
        code = exc.code if isinstance(exc.code, int) else 1
    except BaseException as exc:
        code = 1
        err.write(repr(exc))
    out_stream.write(json.dumps({"id": req["id"], "code": code, "stdout": out.getvalue(), "stderr": err.getvalue()}) + "\n")
    out_stream.flush()
"#;

#[derive(Debug, Deserialize)]
pub struct Reply {
    pub id: u64,
    pub code: i32,
    pub stdout: String,
    pub stderr: String,
}

type Waiters = Arc<Mutex<HashMap<u64, oneshot::Sender<Reply>>>>;

struct Worker {
    stdin: ChildStdin,
    child: Child,
    waiters: Waiters,
}

fn workers() -> &'static AsyncMutex<HashMap<PathBuf, Worker>> {
    static W: OnceLock<AsyncMutex<HashMap<PathBuf, Worker>>> = OnceLock::new();
    W.get_or_init(|| AsyncMutex::new(HashMap::new()))
}

static NEXT: AtomicU64 = AtomicU64::new(1);

fn spawn(repo: &Path) -> std::io::Result<Worker> {
    let mut command = tokio::process::Command::new(uv_path());
    command
        .arg("run")
        .arg("--frozen")
        .arg("--quiet")
        .arg("--project")
        .arg(repo)
        .arg("python")
        .arg("-c")
        .arg(PROGRAM)
        .env("JOINERY_BACKGROUND", "1")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    for agent in &joinery_protocol::agents::AGENTS {
        for name in agent.shell_env {
            command.env_remove(name);
        }
    }
    for name in joinery_protocol::agents::JOINERY_AGENT_ENV {
        command.env_remove(name);
    }
    let mut child = command.spawn()?;
    let stdin = child.stdin.take().expect("piped");
    let stdout = child.stdout.take().expect("piped");
    let waiters: Waiters = Arc::default();
    let w = waiters.clone();
    tokio::spawn(async move {
        let mut lines = BufReader::new(stdout).lines();
        while let Ok(Some(line)) = lines.next_line().await {
            if let Ok(reply) = serde_json::from_str::<Reply>(&line) {
                if let Some(tx) = w.lock().unwrap().remove(&reply.id) {
                    let _ = tx.send(reply);
                }
            }
        }
        // The worker ended: whoever waits gets an error (dropped senders).
        w.lock().unwrap().clear();
    });
    Ok(Worker { stdin, child, waiters })
}

/// Start the worker for `repo` ahead of the first call (at app start).
pub async fn warm(repo: &Path) {
    let mut map = workers().lock().await;
    if !map.contains_key(repo) {
        if let Ok(w) = spawn(repo) {
            map.insert(repo.to_path_buf(), w);
        }
    }
}

/// Run `joinery <args>` in the worker. None when the worker can't (the caller
/// then runs the CLI as a process).
pub async fn call(repo: &Path, args: &[&str], timeout: Duration) -> Option<Reply> {
    let id = NEXT.fetch_add(1, Ordering::Relaxed);
    let (tx, rx) = oneshot::channel();
    {
        let mut map = workers().lock().await;
        let alive = map.get_mut(repo).is_some_and(|w| w.child.try_wait().ok().flatten().is_none());
        if !alive {
            map.remove(repo);
            map.insert(repo.to_path_buf(), spawn(repo).ok()?);
        }
        let worker = map.get_mut(repo)?;
        worker.waiters.lock().unwrap().insert(id, tx);
        let line = json!({"id": id, "argv": args}).to_string() + "\n";
        if worker.stdin.write_all(line.as_bytes()).await.is_err() || worker.stdin.flush().await.is_err() {
            map.remove(repo);
            return None;
        }
    }
    tokio::time::timeout(timeout, rx).await.ok()?.ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_listings_go_to_the_worker() {
        assert!(read_only(&["transactions", "list", "--project", "/p"]));
        assert!(read_only(&["chats", "show", "--project", "/p", "--id", "x"]));
        assert!(read_only(&["connect", "status"]));
        assert!(!read_only(&["transactions", "accept", "--project", "/p", "--id", "x"]));
        assert!(!read_only(&["transactions", "revert", "--project", "/p"]));
        assert!(!read_only(&["workspace", "--project", "/p"]));
        assert!(!read_only(&["connect", "login", "--agent", "claude"]));
        assert!(!read_only(&["chat", "--project", "/p"]));
    }
}
