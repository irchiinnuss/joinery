//! Ideas for a new chat, from what the project already says it needs.
//!
//! `new_chat_ideas` runs three read-only `joinery` CLIs side by side and turns
//! their findings into short, verb-first requests, each with the tool that
//! would do the work:
//!
//! * `joinery brief --json`: the brief's open features (as `/feature add`
//!   offers where the brief and the setup disagree), its open questions and its
//!   most useful open sections (`joinery/brief.py`, `summary`);
//! * `joinery brief --status --json`: brief features marked missing or broken
//!   (`joinery/brief_status.py`, `marks`; no `--check`, so nothing is played);
//! * `joinery sound-pass --json`: the sounds the level and the player are
//!   missing, read from the scenes as text (`joinery/sound_pass.py`).
//!
//! None of them writes to the project. A CLI that fails or is slow only drops
//! its own ideas. The UI puts the chat host's `suggestions` event first and the
//! project's discarded changes ("Try … again") between the brief's ideas and
//! the missing assets (src/lib/ideas.svelte.ts). An idea only fills the message
//! box; nothing is sent.

use std::path::Path;
use std::process::Stdio;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::{joinery_command, repo_for};

/// Each CLI's time limit; a slower one gives no ideas this time.
const TIMEOUT: Duration = Duration::from_secs(60);
/// At most this many of the brief's open sections, and of the missing sounds.
const MAX_GAPS: usize = 3;
const MAX_SOUNDS: usize = 4;
/// Labels longer than this are cut at a word with an ellipsis.
const LABEL: usize = 88;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Idea {
    /// The short, verb-first line shown.
    pub text: String,
    /// What fills the message box.
    pub prompt: String,
    /// The tool that would do the work (a ToolGlyph id).
    pub tool: String,
    /// "brief" (the brief and its features) or "assets" (missing assets).
    pub source: &'static str,
}

#[derive(Debug, Serialize)]
pub struct Ideas {
    pub ideas: Vec<Idea>,
}

/// Ideas for a new chat in `project`, from its brief, its features and its missing sounds.
#[tauri::command]
pub async fn new_chat_ideas(project: String) -> Result<Ideas, AppError> {
    let dir = resolve_project(&project)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let path = dir.to_string_lossy().into_owned();
    let path = path.as_str();
    let brief_args = ["brief", "--json", "--project", path];
    let status_args = ["brief", "--status", "--json", "--project", path];
    let sound_args = ["sound-pass", "--json", "--project", path];
    let (brief, status, sounds) =
        tokio::join!(read(&repo, &brief_args), read(&repo, &status_args), read(&repo, &sound_args));
    Ok(Ideas { ideas: compose(brief.as_ref(), status.as_ref(), sounds.as_ref()) })
}

/// `joinery <args>`'s JSON object, or None when it fails, is slow or prints an error.
async fn read(repo: &Path, args: &[&str]) -> Option<Value> {
    let mut command = joinery_command(repo, args);
    command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).kill_on_drop(true);
    let output = tokio::time::timeout(TIMEOUT, command.output()).await.ok()?.ok()?;
    if !output.status.success() {
        return None;
    }
    parse(&String::from_utf8_lossy(&output.stdout)).filter(|v| v.get("error").is_none())
}

/// The JSON object a CLI printed: one line, or indented from a line that is just `{`.
fn parse(text: &str) -> Option<Value> {
    let one_line = text
        .lines()
        .rev()
        .filter(|l| l.trim_start().starts_with('{'))
        .find_map(|l| serde_json::from_str::<Value>(l).ok().filter(Value::is_object));
    one_line.or_else(|| {
        let start = text.lines().position(|l| l.trim_end() == "{")?;
        let rest: Vec<&str> = text.lines().skip(start).collect();
        serde_json::from_str::<Value>(&rest.join("\n")).ok().filter(Value::is_object)
    })
}

fn strs(v: Option<&Value>) -> impl Iterator<Item = &str> {
    v.and_then(Value::as_array).into_iter().flatten().filter_map(Value::as_str)
}

/// `text` cut to the label length at a word, with an ellipsis.
fn label(text: &str) -> String {
    let text = text.trim().trim_end_matches('.');
    if text.chars().count() <= LABEL {
        return text.to_owned();
    }
    let cut: String = text.chars().take(LABEL).collect();
    let at = cut.rfind(' ').unwrap_or(cut.len());
    format!("{}…", cut[..at].trim_end_matches([',', ';', ':']))
}

/// "save-load" -> "save load".
fn words(id: &str) -> String {
    id.replace(['-', '_'], " ")
}

/// "res://game/tools/push_mower.tscn" -> "push mower".
fn scene_name(scene: &str) -> String {
    let file = scene.rsplit('/').next().unwrap_or(scene);
    words(file.split('.').next().unwrap_or(file))
}

/// The brief's, its features' and the missing sounds' ideas, in that order.
pub fn compose(brief: Option<&Value>, status: Option<&Value>, sounds: Option<&Value>) -> Vec<Idea> {
    let mut out: Vec<Idea> = Vec::new();
    let mut push = |idea: Idea| {
        if !out.iter().any(|i| i.prompt == idea.prompt) {
            out.push(idea);
        }
    };
    if let Some(brief) = brief {
        if brief.get("exists").and_then(Value::as_bool) == Some(false) {
            push(Idea {
                text: "Draft the game brief".into(),
                prompt: "Draft the game brief (design/brief.md) from a one-line pitch and the game's setup.".into(),
                tool: "joinery".into(),
                source: "brief",
            });
        }
    }
    // Features the brief names that the game doesn't have yet, or that broke.
    for f in status.and_then(|s| s.get("features")).and_then(Value::as_array).into_iter().flatten() {
        let text = f.get("text").and_then(Value::as_str).unwrap_or_default().trim();
        let verb = match f.get("status").and_then(Value::as_str) {
            Some("missing") => "Build",
            Some("broken") => "Fix",
            _ => continue,
        };
        if text.is_empty() {
            continue;
        }
        push(Idea {
            text: label(&format!("{verb} {}", lower_first(text))),
            prompt: format!("{verb} this feature from the brief: {text}"),
            tool: "godot".into(),
            source: "brief",
        });
    }
    if let Some(brief) = brief {
        // "… Add it with /feature add steam?": the setup misses what the brief asks for.
        for line in strs(brief.get("suggestions")) {
            let Some(at) = line.find("/feature add ") else { continue };
            let id: String = line[at + "/feature add ".len()..]
                .chars()
                .take_while(|c| c.is_ascii_alphanumeric() || *c == '-')
                .collect();
            if id.is_empty() {
                continue;
            }
            let why = line[..at].trim().trim_end_matches("Add it with").trim_end_matches("Add them with").trim();
            push(Idea {
                text: label(&format!("Add the {} feature", words(&id))),
                prompt: format!("Add the {id} feature (/feature add {id}). {why}").trim().to_owned(),
                tool: "godot".into(),
                source: "brief",
            });
        }
        for q in strs(brief.get("open_questions")) {
            push(Idea {
                text: label(&format!("Answer: {q}")),
                prompt: format!("Help me settle this open question in the brief: {q}"),
                tool: "joinery".into(),
                source: "brief",
            });
        }
        for heading in strs(brief.get("gaps")).take(MAX_GAPS) {
            push(Idea {
                text: label(&format!("Write the brief's {}", heading.to_lowercase())),
                prompt: format!("Help me write the brief's {heading} section. Ask me what you need first."),
                tool: "joinery".into(),
                source: "brief",
            });
        }
    }
    for f in sounds.and_then(|s| s.get("findings")).and_then(Value::as_array).into_iter().flatten().take(MAX_SOUNDS) {
        if let Some(idea) = sound_idea(f) {
            push(idea);
        }
    }
    out
}

fn lower_first(text: &str) -> String {
    let mut chars = text.chars();
    match (chars.next(), chars.clone().next()) {
        // "HUD …" keeps its capitals; "Saving …" becomes "saving …".
        (Some(first), Some(second)) if first.is_uppercase() && !second.is_uppercase() => {
            first.to_lowercase().chain(chars).collect()
        }
        _ => text.to_owned(),
    }
}

/// One sound-pass finding as an idea: what to add, made by the tool its sound kit names.
fn sound_idea(f: &Value) -> Option<Idea> {
    let get = |k: &str| f.get(k).and_then(Value::as_str).unwrap_or_default();
    let missing = get("missing");
    if missing.is_empty() {
        return None;
    }
    let scene = get("scene");
    let thing = scene_name(scene);
    let text = match get("category") {
        "footsteps" => "Add footstep sounds".to_owned(),
        "jump_land" => "Add the player's jump sound".to_owned(),
        "pickups" => format!("Add a pickup sound to the {thing}"),
        "hits" => format!("Add a hit sound to the {thing}"),
        "switches" => format!("Add a sound to the {thing}"),
        "ambience" => "Add ambient sound to the level".to_owned(),
        "ui" => "Add click and hover sounds to buttons".to_owned(),
        _ => format!("Add a sound: {}", lower_first(missing)),
    };
    let sound = f.get("sounds").and_then(Value::as_array).and_then(|s| s.first());
    let tool = sound.and_then(|s| s.get("tool")).and_then(Value::as_str).unwrap_or("supercollider");
    let where_ = scene.trim_start_matches("res://");
    Some(Idea {
        text: label(&text),
        prompt: format!("{missing} ({where_}). Make the sound and hook it up."),
        tool: tool.to_owned(),
        source: "assets",
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn reads_one_line_and_indented_json() {
        assert_eq!(parse("noise\n{\"a\": 1}\n").unwrap()["a"], 1);
        assert_eq!(parse("{\n  \"a\": {\n    \"b\": 2\n  }\n}\n").unwrap()["a"]["b"], 2);
        assert!(parse("nothing").is_none());
    }

    #[test]
    fn labels_are_cut_at_a_word() {
        assert_eq!(label("Add the steam feature."), "Add the steam feature");
        // Two lines of a chip read whole; longer is cut at a word.
        assert_eq!(label("Answer: Is playing together co-op, competitive, or both, and for how many?"), "Answer: Is playing together co-op, competitive, or both, and for how many?");
        let long = label(&"Answer: Is playing together co-op, competitive, or both, and for how many? ".repeat(2));
        assert!(long.ends_with('…') && long.chars().count() <= LABEL + 1, "{long}");
    }

    #[test]
    fn composes_the_brief_then_features_then_sounds() {
        // Shapes as yard-day's real `brief --json`, `brief --status --json` and `sound-pass --json` print them.
        let brief = json!({
            "exists": true,
            "gaps": ["Pitch", "Player fantasy", "Audience and content", "Session length"],
            "open_questions": ["Is playing together co-op, competitive, or both?"],
            "suggestions": ["The brief plans a Steam release, but the Steam feature is not added. Add it with /feature add steam? (It needs the GodotSteam extension, installed separately.)"],
        });
        let status = json!({"features": [
            {"text": "Saving and loading from the pause menu", "status": "missing"},
            {"text": "Co-op for four players", "status": "built"},
            {"text": "HUD shows the mower's fuel", "status": "broken"},
        ]});
        let sounds = json!({"findings": [
            {"category": "jump_land", "scene": "res://game/player/player.tscn", "missing": "No jump sound", "sounds": [{"tool": "supercollider"}]},
            {"category": "pickups", "scene": "res://game/tools/push_mower.tscn", "missing": "PushMower is picked up in silence", "sounds": []},
        ]});
        let ideas = compose(Some(&brief), Some(&status), Some(&sounds));
        let texts: Vec<&str> = ideas.iter().map(|i| i.text.as_str()).collect();
        assert_eq!(
            texts,
            [
                "Build saving and loading from the pause menu",
                "Fix HUD shows the mower's fuel",
                "Add the steam feature",
                "Answer: Is playing together co-op, competitive, or both?",
                "Write the brief's pitch",
                "Write the brief's player fantasy",
                "Write the brief's audience and content",
                "Add the player's jump sound",
                "Add a pickup sound to the push mower",
            ]
        );
        assert!(ideas[2].prompt.starts_with("Add the steam feature (/feature add steam). The brief plans a Steam release"));
        assert_eq!(ideas[7].tool, "supercollider");
        assert_eq!(ideas[8].source, "assets");
        assert!(ideas[..7].iter().all(|i| i.source == "brief"));
    }

    #[test]
    fn no_brief_offers_to_draft_one_and_failures_give_nothing() {
        let ideas = compose(Some(&json!({"exists": false, "suggestions": ["This project has no game brief yet."]})), None, None);
        assert_eq!(ideas.len(), 1);
        assert_eq!(ideas[0].text, "Draft the game brief");
        assert!(compose(None, None, None).is_empty());
    }
}
