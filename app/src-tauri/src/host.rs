//! The chat host process (`joinery chat`): spawn it, read its event lines,
//! write UI lines to it, stop it.

use std::collections::VecDeque;
use std::process::Stdio;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use joinery_protocol::{encode, read_frames, Frame, Incoming, UiMessage};
use serde::Serialize;
use serde_json::Value;
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::mpsc;

use crate::editor_link;
use crate::error::AppError;

/// How long a host may take to end after `shutdown` before it is killed.
const SHUTDOWN_GRACE: Duration = Duration::from_secs(8);
/// Stderr lines kept to explain an early exit.
const STDERR_TAIL: usize = 40;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(tag = "state", rename_all = "snake_case")]
pub enum HostStatus {
    Stopped,
    Starting { detail: String },
    Running { detail: String },
    Exited { code: Option<i32>, detail: String },
}

/// Where the host's output goes (the Tauri window, or a test).
pub trait HostSink: Send + Sync + 'static {
    fn event(&self, event: Value);
    fn status(&self, status: HostStatus);
    fn log(&self, stream: &'static str, line: String);
    /// An editor request the editor link answered on the editor's behalf.
    fn editor_request(&self, event: Value);
}

/// A running chat host.
pub struct Host {
    pub project: String,
    lines: mpsc::UnboundedSender<Vec<u8>>,
    child: Arc<tokio::sync::Mutex<Option<Child>>>,
    status: Arc<Mutex<HostStatus>>,
}

impl Host {
    /// The command for the real host: `joinery chat` on `project` with `agent`,
    /// tied to this app's process so it ends with the app.
    pub fn chat_command(repo: &std::path::Path, project: &str, agent: &str) -> Command {
        let pid = std::process::id().to_string();
        let mut command = crate::tools::joinery_command(repo, &[
            "chat",
            "--agent",
            agent,
            "--project",
            project,
            "--addon-protocol",
            "2",
            "--editor-pid",
            &pid,
        ]);
        command.current_dir(project);
        command
    }

    /// Start `command` as a host and pump its pipes.
    pub fn spawn<S: HostSink>(
        project: String,
        mut command: Command,
        sink: Arc<S>,
    ) -> Result<Host, AppError> {
        command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);
        let mut child = command
            .spawn()
            .map_err(|e| AppError::Host(format!("Couldn't start the chat host: {e}")))?;
        let stdin = child.stdin.take().expect("piped stdin");
        let stdout = child.stdout.take().expect("piped stdout");
        let stderr = child.stderr.take().expect("piped stderr");
        let status = Arc::new(Mutex::new(HostStatus::Starting {
            detail: "Connecting…".into(),
        }));
        sink.status(status.lock().unwrap().clone());

        // Writer: UI lines, in order.
        let (lines, mut queue) = mpsc::unbounded_channel::<Vec<u8>>();
        tokio::spawn(async move {
            let mut stdin = stdin;
            while let Some(line) = queue.recv().await {
                if stdin.write_all(&line).await.is_err() || stdin.flush().await.is_err() {
                    break;
                }
            }
        });

        // Stderr: logged, and its tail kept for an early exit.
        let tail = Arc::new(Mutex::new(VecDeque::<String>::new()));
        let stderr_task = {
            let sink = sink.clone();
            let tail = tail.clone();
            tokio::spawn(async move {
                let mut reader = BufReader::new(stderr).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    {
                        let mut tail = tail.lock().unwrap();
                        if tail.len() == STDERR_TAIL {
                            tail.pop_front();
                        }
                        tail.push_back(line.clone());
                    }
                    sink.log("stderr", line);
                }
            })
        };

        let child = Arc::new(tokio::sync::Mutex::new(Some(child)));

        // Reader: events to the UI; editor requests answered by the editor link.
        {
            let sink = sink.clone();
            let lines = lines.clone();
            let status = status.clone();
            let child = child.clone();
            tokio::spawn(async move {
                let result = read_frames(stdout, |frame| match frame {
                    Ok(Frame::Event(incoming)) => {
                        handle_event(&incoming, sink.as_ref(), &lines, &status);
                    }
                    Ok(Frame::Noise(line)) => sink.log("noise", line),
                    Err(error) => sink.log("noise", error.to_string()),
                })
                .await;
                if let Err(error) = result {
                    sink.log("stderr", error.to_string());
                }
                let _ = stderr_task.await;
                // Polled, so `stop` can still take the child to kill it meanwhile.
                let code = loop {
                    match child.lock().await.as_mut().map(Child::try_wait) {
                        Some(Ok(Some(exit))) => break exit.code(),
                        Some(Ok(None)) => {}
                        _ => break None,
                    }
                    tokio::time::sleep(Duration::from_millis(50)).await;
                };
                let detail = tail.lock().unwrap().iter().cloned().collect::<Vec<_>>().join("\n");
                let ended = HostStatus::Exited { code, detail };
                *status.lock().unwrap() = ended.clone();
                sink.status(ended);
            });
        }

        Ok(Host {
            project,
            lines,
            child,
            status,
        })
    }

    pub fn status(&self) -> HostStatus {
        self.status.lock().unwrap().clone()
    }

    pub fn is_alive(&self) -> bool {
        matches!(
            self.status(),
            HostStatus::Starting { .. } | HostStatus::Running { .. }
        )
    }

    pub fn send(&self, message: &UiMessage) -> Result<(), AppError> {
        if !self.is_alive() {
            return Err(AppError::Host("The chat host isn't running.".into()));
        }
        let line = encode(message)?;
        self.lines
            .send(line)
            .map_err(|_| AppError::Host("The chat host's input is closed.".into()))
    }

    /// Ask the host to end, keeping changes waiting for review; kill it if it
    /// hasn't ended after a grace period.
    pub async fn stop(&self) {
        let _ = self.send(&UiMessage::Shutdown { keep_reviews: true });
        let deadline = tokio::time::Instant::now() + SHUTDOWN_GRACE;
        while tokio::time::Instant::now() < deadline {
            if !self.is_alive() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        if let Some(child) = self.child.lock().await.as_mut() {
            let _ = child.start_kill();
        }
    }

    /// End the host now, without waiting (the app is quitting).
    pub fn kill_now(&self) {
        let _ = self.send(&UiMessage::Shutdown { keep_reviews: true });
        if let Ok(mut guard) = self.child.try_lock() {
            if let Some(child) = guard.as_mut() {
                let _ = child.start_kill();
            }
        }
    }
}

fn handle_event<S: HostSink + ?Sized>(
    incoming: &Incoming,
    sink: &S,
    lines: &mpsc::UnboundedSender<Vec<u8>>,
    status: &Mutex<HostStatus>,
) {
    let raw = incoming.to_value();
    if incoming.kind() == "connection" {
        let state = raw.get("state").and_then(Value::as_str).unwrap_or_default();
        let name = raw.get("name").and_then(Value::as_str).unwrap_or_default();
        if state == "connected" {
            let running = HostStatus::Running {
                detail: name.to_owned(),
            };
            *status.lock().unwrap() = running.clone();
            sink.status(running);
        }
    }
    if editor_link::is_editor_request(incoming) {
        if let Some(answer) = editor_link::answer_without_editor(incoming) {
            if let Ok(line) = encode(&answer) {
                let _ = lines.send(line);
            }
        }
        sink.editor_request(raw.clone());
    }
    sink.event(raw);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[derive(Default)]
    struct Recorder {
        events: Mutex<Vec<Value>>,
        statuses: Mutex<Vec<HostStatus>>,
        logs: Mutex<Vec<(String, String)>>,
        editor: Mutex<Vec<Value>>,
    }

    impl HostSink for Recorder {
        fn event(&self, event: Value) {
            self.events.lock().unwrap().push(event);
        }
        fn status(&self, status: HostStatus) {
            self.statuses.lock().unwrap().push(status);
        }
        fn log(&self, stream: &'static str, line: String) {
            self.logs.lock().unwrap().push((stream.into(), line));
        }
        fn editor_request(&self, event: Value) {
            self.editor.lock().unwrap().push(event);
        }
    }

    /// A stand-in host: says it's connected, asks for a live edit, echoes the
    /// editor's answer back as a notice, and ends on shutdown.
    const FAKE_HOST: &str = r#"
import json, sys
def emit(e): print(json.dumps(e), flush=True)
print("uv: noise before the protocol", flush=True)
print("a stderr line", file=sys.stderr, flush=True)
emit({"kind": "connection", "state": "connected", "agent": "claude", "name": "Claude Code"})
emit({"kind": "editor_action", "request_id": "r1", "payload": {"op": "move"}, "context": {}, "targets": [], "owner": "", "staged": {}})
for line in sys.stdin:
    data = json.loads(line)
    if data["kind"] == "shutdown":
        emit({"kind": "notice", "level": "info", "text": "bye", "keep": data["keep_reviews"]})
        break
    emit({"kind": "notice", "level": "info", "text": "got", "echo": data})
"#;

    fn python() -> Option<&'static str> {
        ["python3", "python"].into_iter().find(|p| {
            std::process::Command::new(p)
                .arg("--version")
                .output()
                .is_ok_and(|o| o.status.success())
        })
    }

    #[tokio::test(flavor = "multi_thread")]
    async fn talks_to_a_host_and_declines_editor_requests() {
        let Some(python) = python() else {
            eprintln!("no python: skipped");
            return;
        };
        let mut command = Command::new(python);
        command.arg("-c").arg(FAKE_HOST);
        let sink = Arc::new(Recorder::default());
        let host = Host::spawn("/tmp".into(), command, sink.clone()).unwrap();

        let wait_for = |pred: &dyn Fn(&Recorder) -> bool| {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while std::time::Instant::now() < deadline && !pred(&sink) {
                std::thread::sleep(Duration::from_millis(20));
            }
            pred(&sink)
        };
        assert!(wait_for(&|s: &Recorder| s.events.lock().unwrap().iter().any(|e| e["text"] == "got")));
        assert!(matches!(host.status(), HostStatus::Running { .. }));
        let echoed = sink
            .events
            .lock()
            .unwrap()
            .iter()
            .find(|e| e["text"] == "got")
            .cloned()
            .unwrap();
        assert_eq!(echoed["echo"]["kind"], "editor_result");
        assert_eq!(echoed["echo"]["request_id"], "r1");
        assert_eq!(echoed["echo"]["result"]["success"], false);
        assert_eq!(sink.editor.lock().unwrap().len(), 1);

        host.stop().await;
        assert!(wait_for(&|s: &Recorder| matches!(
            s.statuses.lock().unwrap().last(),
            Some(HostStatus::Exited { .. })
        )));
        let events = sink.events.lock().unwrap();
        let bye = events.iter().find(|e| e["text"] == "bye").unwrap();
        assert_eq!(bye["keep"], true);
        let logs = sink.logs.lock().unwrap();
        assert!(logs.iter().any(|(s, l)| s == "noise" && l.contains("noise before")));
        assert!(logs.iter().any(|(s, l)| s == "stderr" && l == "a stderr line"));
        assert!(host.send(&UiMessage::ModelsRequest).is_err());
    }

    /// A stand-in host that, as bridge/stdio.py does, runs a prompt as its main turn
    /// and a `chat_task` beside it as that chat's own turn, both streaming at once:
    /// the task's lines tagged with its `task_id` and `chat_id`, the main turn's not.
    const TWO_CHATS: &str = r#"
import json, sys, threading, time
lock = threading.Lock()
def emit(e):
    with lock:
        print(json.dumps(e), flush=True)
def main_turn(chat):
    emit({"kind": "chat", "chat_id": chat, "mode": "resumed", "message": ""})
    for i in range(6):
        emit({"kind": "message_delta", "text": f"main-{i}", "new_message": i == 0})
        time.sleep(0.05)
    emit({"kind": "done", "ok": True})
def chat_task(chat, ref):
    emit({"kind": "task", "task_id": "t1", "origin": "chat", "chat_id": chat, "ref": ref, "state": "working"})
    for i in range(6):
        emit({"kind": "message_delta", "text": f"task-{i}", "new_message": i == 0, "task_id": "t1", "chat_id": chat})
        time.sleep(0.05)
    emit({"kind": "done", "ok": True, "task_id": "t1", "chat_id": chat})
    emit({"kind": "task", "task_id": "t1", "origin": "chat", "chat_id": chat, "ref": ref, "state": "done"})
emit({"kind": "connection", "state": "connected", "agent": "claude", "name": "Claude Code"})
jobs = []
for line in sys.stdin:
    data = json.loads(line)
    if data["kind"] == "shutdown":
        break
    if data["kind"] == "prompt":
        jobs.append(threading.Thread(target=main_turn, args=(data["chat_id"],)))
        jobs[-1].start()
    if data["kind"] == "chat_task":
        jobs.append(threading.Thread(target=chat_task, args=(data["chat_id"], data["ref"])))
        jobs[-1].start()
for j in jobs:
    j.join()
"#;

    #[tokio::test(flavor = "multi_thread")]
    async fn two_chats_stream_through_one_host_at_once() {
        let Some(python) = python() else {
            eprintln!("no python: skipped");
            return;
        };
        let mut command = Command::new(python);
        command.arg("-c").arg(TWO_CHATS);
        let sink = Arc::new(Recorder::default());
        let host = Host::spawn("/tmp".into(), command, sink.clone()).unwrap();
        let wait_for = |pred: &dyn Fn(&Recorder) -> bool| {
            let deadline = std::time::Instant::now() + Duration::from_secs(10);
            while std::time::Instant::now() < deadline && !pred(&sink) {
                std::thread::sleep(Duration::from_millis(20));
            }
            pred(&sink)
        };
        assert!(wait_for(&|s: &Recorder| matches!(s.statuses.lock().unwrap().last(), Some(HostStatus::Running { .. }))));
        // The chat on screen asks first; another chat asks while it works.
        let prompt = |chat: &str| UiMessage::Prompt(joinery_protocol::UiPrompt { text: "go".into(), chat_id: chat.into(), ..Default::default() });
        host.send(&prompt("chat-a")).unwrap();
        host.send(&crate::commands::chat_task_message(prompt("chat-b"), "chat-b").unwrap()).unwrap();
        let both_done = |s: &Recorder| s.events.lock().unwrap().iter().filter(|e| e["kind"] == "done").count() == 2;
        assert!(wait_for(&both_done));
        let events = sink.events.lock().unwrap().clone();
        let at = |text: &str| events.iter().position(|e| e["text"] == text).unwrap();
        // They streamed at once: each began before the other ended.
        assert!(at("task-0") < at("main-5"));
        assert!(at("main-0") < at("task-5"));
        // Every task line names its task and chat; no main-turn line does.
        for e in &events {
            let text = e["text"].as_str().unwrap_or_default();
            if text.starts_with("task-") {
                assert_eq!(e["task_id"], "t1");
                assert_eq!(e["chat_id"], "chat-b");
            }
            if text.starts_with("main-") {
                assert!(e.get("task_id").is_none());
            }
        }
        assert!(events.iter().any(|e| e["kind"] == "task" && e["ref"] == "chat-b" && e["state"] == "working"));
        host.stop().await;
    }
}
