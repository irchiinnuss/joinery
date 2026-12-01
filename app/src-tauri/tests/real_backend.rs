//! The app's Rust commands against the real Python side, on a throwaway project.
//!
//! Ignored by default (it needs uv and a Joinery install, and takes a minute):
//!     JOINERY_REPO=/path/to/joinery cargo test -p joinery-app --test real_backend -- --ignored --nocapture
//! It never touches an existing project: it creates one in a temporary folder
//! (or JOINERY_SMOKE_DIR) through the new-project wizard's own steps, makes two
//! reviewed changes with `joinery feature add`, accepts one, discards the other,
//! and reverts the accepted one.

use std::path::PathBuf;
use std::sync::Mutex;

use joinery_app_lib::cli::run_json;
use joinery_app_lib::commands::{decide_with, list_transactions, revert_change};
use joinery_app_lib::setup::{create_with, NewProject, StepEvent, StepSink};
use serde_json::{json, Value};

#[derive(Default)]
struct Steps(Mutex<Vec<StepEvent>>);

impl StepSink for Steps {
    fn step(&self, event: StepEvent) {
        println!("step {} {} {}", event.index, event.state, event.warning);
        self.0.lock().unwrap().push(event);
    }
}

fn home() -> PathBuf {
    PathBuf::from(std::env::var("JOINERY_REPO").expect("set JOINERY_REPO to a Joinery install"))
}

async fn pending(project: &str) -> Vec<Value> {
    let list = list_transactions(project.to_owned()).await.expect("transactions list");
    list["transactions"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|t| t["state"] == "review")
        .cloned()
        .collect()
}

async fn stage_feature(project: &str, feature: &str) -> String {
    let out = run_json(&home(), &["feature", "add", feature, "--project", project, "--json"]).await;
    println!("feature add {feature}: {}", out.as_ref().map(|v| v["state"].to_string()).unwrap_or_else(|e| e.to_string()));
    let waiting = pending(project).await;
    assert_eq!(waiting.len(), 1, "one change waits after adding {feature}: {waiting:?}");
    waiting[0]["id"].as_str().unwrap().to_owned()
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn create_accept_discard_and_revert_on_a_throwaway_project() {
    std::env::set_var("JOINERY_BACKGROUND", "1");
    let base = std::env::var_os("JOINERY_SMOKE_DIR").map(PathBuf::from).unwrap_or_else(std::env::temp_dir);
    let dir = base.join(format!("joinery-smoke-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    let project = dir.to_string_lossy().into_owned();
    std::fs::create_dir_all(&base).unwrap();

    // 1. The wizard's steps, as the app runs them on Create project.
    let spec: NewProject = serde_json::from_value(json!({
        "name": "Smoke Game",
        "path": project,
        "renderer": "gl_compatibility",
        "blueprint": "blank",
        "features": [],
        "tools": ["godot"],
        "custom_mcps": [],
        "steam_app_id": null,
        "connect": null,
        "history": "latest",
        "bible": {"vision": "plain and calm", "look": "flat colours", "sound": "soft", "bans": "", "palette": "#223344, #ddeeff", "title": "Smoke Game", "_preset": "flat-2d"},
        "brief": {"pitch": "A tiny test game.", "audience": ""},
        "references": [],
        "documents": []
    }))
    .unwrap();
    let steps = Steps::default();
    let made = create_with(&steps, &home(), &spec, 0).await.expect("project created");
    assert_eq!(made, project);
    let events = steps.0.lock().unwrap().iter().filter(|e| e.state != "running").map(|e| (e.index, e.state)).collect::<Vec<_>>();
    assert_eq!(events.iter().map(|(i, _)| *i).collect::<Vec<_>>(), [0, 1, 2, 3, 4, 5], "every step ran: {events:?}");
    assert!(events.iter().all(|(_, s)| *s != "failed"));
    for file in ["project.godot", "icon.svg", "joinery.toml", "addons/joinery/plugin.cfg", "design/brief.md", "art/bible.md"] {
        assert!(dir.join(file).exists(), "{file} exists");
    }

    // 2. A change, accepted through the app's decide (no host: the CLI path).
    let first = stage_feature(&project, "translations").await;
    let accepted = decide_with(None, &project, &first, true, &Default::default()).await.expect("accept");
    println!("accepted: {}", accepted["state"]);
    assert_eq!(accepted["state"], "accepted");
    assert!(pending(&project).await.is_empty());

    // 3. Another, discarded.
    let second = stage_feature(&project, "dialogue").await;
    let rejected = decide_with(None, &project, &second, false, &Default::default()).await.expect("discard");
    assert_eq!(rejected["state"], "rejected");

    // 4. The accepted one, reverted (the app's Undo).
    let reverted = revert_change(project.clone(), first.clone()).await.expect("revert");
    println!("reverted: {}", reverted["transactions"][0]["state"]);
    let list = list_transactions(project.clone()).await.unwrap();
    let state = |id: &str| list["transactions"].as_array().unwrap().iter().find(|t| t["id"] == id).map(|t| t["state"].clone());
    assert_eq!(state(&first), Some(json!("reverted")));
    assert_eq!(state(&second), Some(json!("rejected")));

    if std::env::var_os("JOINERY_SMOKE_KEEP").is_none() {
        let _ = std::fs::remove_dir_all(&dir);
    }
}

/// The native chat reads give what `joinery chats list` / `chats show` give, on a
/// real project (read-only): JOINERY_COMPARE_PROJECT=/path/to/project.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn native_chat_reads_match_the_cli() {
    let Some(project) = std::env::var_os("JOINERY_COMPARE_PROJECT").map(PathBuf::from) else { return };
    let p = project.to_string_lossy().into_owned();
    let cli = run_json(&home(), &["chats", "list", "--project", &p]).await.unwrap();
    let native = joinery_app_lib::chats::listing(&project);
    assert_eq!(Value::Array(native.clone()), cli["chats"], "chats list");
    for chat in native {
        let id = chat["id"].as_str().unwrap();
        let cli = run_json(&home(), &["chats", "show", "--project", &p, "--id", id]).await.unwrap();
        let native = joinery_app_lib::chats::read(&project, id).unwrap();
        assert_eq!(native["chat"], cli["chat"], "{id} meta");
        assert_eq!(native["entries"], cli["entries"], "{id} entries");
    }
}
