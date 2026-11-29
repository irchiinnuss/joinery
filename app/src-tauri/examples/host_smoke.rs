//! Start the real chat host on a project, print what it says, then stop it.
//! Sends no prompt and no decision: safe on a real project.
//!
//!     cargo run -p joinery-app --example host_smoke -- <project> [agent] [seconds]

use std::sync::Arc;
use std::time::Duration;

use joinery_app_lib::cli::run_json;
use joinery_app_lib::host::{Host, HostSink, HostStatus};
use joinery_app_lib::tools::repo_for;
use serde_json::Value;

struct Print;

impl HostSink for Print {
    fn event(&self, event: Value) {
        let text = event.to_string();
        println!("event  {}", &text[..text.len().min(300)]);
    }
    fn status(&self, status: HostStatus) {
        println!("status {status:?}");
    }
    fn log(&self, stream: &'static str, line: String) {
        println!("{stream:6} {line}");
    }
    fn editor_request(&self, event: Value) {
        println!("editor {event}");
    }
}

#[tokio::main]
async fn main() {
    let mut args = std::env::args().skip(1);
    let project = args.next().expect("project path");
    let agent = args.next().unwrap_or_else(|| "claude".into());
    let seconds: u64 = args.next().and_then(|s| s.parse().ok()).unwrap_or(90);

    // The install the project is wired to, so the host never rewires its hooks.
    let (repo, source) = repo_for(Some(std::path::Path::new(&project)), Some(&agent));
    println!("repo: {} ({source:?})", repo.display());
    let listed = run_json(&repo, &["transactions", "list", "--project", &project]).await;
    match listed {
        Ok(v) => println!(
            "transactions: {} (waiting: {})",
            v["transactions"].as_array().map_or(0, Vec::len),
            v["transactions"]
                .as_array()
                .map_or(0, |t| t.iter().filter(|x| x["state"] == "review").count())
        ),
        Err(e) => println!("transactions failed: {e}"),
    }

    let host = Host::spawn(project.clone(), Host::chat_command(&repo, &project, &agent), Arc::new(Print))
        .expect("spawn");
    let deadline = tokio::time::Instant::now() + Duration::from_secs(seconds);
    while tokio::time::Instant::now() < deadline {
        match host.status() {
            HostStatus::Running { .. } => {
                // Give it a moment to send what follows the connection, then stop.
                tokio::time::sleep(Duration::from_secs(3)).await;
                break;
            }
            HostStatus::Exited { .. } => break,
            _ => tokio::time::sleep(Duration::from_millis(200)).await,
        }
    }
    println!("stopping (status {:?})", host.status());
    host.stop().await;
    tokio::time::sleep(Duration::from_millis(500)).await;
    println!("final  {:?}", host.status());
}
