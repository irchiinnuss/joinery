//! Settings → Agent: how many chats work at once (`[agents] parallel` in the
//! project's joinery.toml, which the chat host reads: joinery/claims.py), and a
//! custom LLM endpoint for the agent (`joinery endpoint`, joinery/custom_endpoint.py:
//! its address and model in the user's config, its key only in the keychain).
//!
//! The endpoint is an LLM for the agent to think with, not asset generation:
//! Rule Zero is unaffected. A key goes to the CLI on stdin, never in argv.

use std::path::Path;

use serde::Deserialize;
use serde_json::{json, Value};

use crate::cli::{run_json, run_json_stdin};
use crate::commands::resolve_project;
use crate::error::AppError;
use crate::tools::repo_for;

/// No limit on chats at once: the host's default (joinery/claims.py NO_LIMIT).
pub const NO_LIMIT: i64 = 0;

/// `[agents] parallel` as the host reads it: missing, 0 or less, or not a whole
/// number is no limit (0); otherwise that many chats at once (1 is one at a time).
pub fn read_parallel(text: &str) -> i64 {
    let Ok(doc) = text.parse::<toml::Table>() else { return NO_LIMIT };
    match doc.get("agents").and_then(|a| a.get("parallel")) {
        Some(toml::Value::Integer(n)) if *n > 0 => *n,
        _ => NO_LIMIT,
    }
}

/// joinery.toml with `[agents] parallel = n`, every other line kept as it was
/// (comments and order too).
pub fn write_parallel(text: &str, n: i64) -> String {
    let line = format!("parallel = {n}");
    let mut out: Vec<String> = Vec::new();
    let mut in_agents = false;
    let mut seen_agents = false;
    let mut done = false;
    let lines: Vec<&str> = text.lines().collect();
    for (i, raw) in lines.iter().enumerate() {
        let t = raw.trim();
        let header = t.starts_with('[') && !t.starts_with("[[");
        if header || t.starts_with("[[") {
            if in_agents && !done {
                // The [agents] table ends here without the key: it goes at its end,
                // before any blank lines that separate the next table.
                let mut at = out.len();
                while at > 0 && out[at - 1].trim().is_empty() {
                    at -= 1;
                }
                out.insert(at, line.clone());
                done = true;
            }
            in_agents = header && t.trim_start_matches('[').trim_end_matches(']').trim() == "agents";
            seen_agents |= in_agents;
        } else if in_agents && !done {
            let key = t.split('=').next().unwrap_or_default().trim();
            if key == "parallel" {
                out.push(line.clone());
                done = true;
                continue;
            }
        }
        out.push((*raw).to_owned());
        if i + 1 == lines.len() && in_agents && !done {
            out.push(line.clone());
            done = true;
        }
    }
    if !seen_agents {
        if out.last().is_some_and(|l| !l.trim().is_empty()) {
            out.push(String::new());
        }
        out.push("[agents]".into());
        out.push(line);
    } else if !done {
        out.push(line);
    }
    let mut joined = out.join("\n");
    joined.push('\n');
    joined
}

/// Chats at once for the project: `{parallel, default}`, 0 being no limit.
#[tauri::command]
pub fn parallel_read(project: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let text = std::fs::read_to_string(dir.join("joinery.toml")).unwrap_or_default();
    Ok(json!({"parallel": read_parallel(&text), "default": NO_LIMIT}))
}

/// Set chats at once: 0 for no limit, or a whole number of chats. The host reads
/// it when it starts.
#[tauri::command]
pub fn parallel_write(project: String, parallel: i64) -> Result<Value, AppError> {
    if parallel < 0 {
        return Err(AppError::Project("Choose a number of chats, or no limit.".into()));
    }
    let dir = resolve_project(&project)?;
    let path = dir.join("joinery.toml");
    let text = std::fs::read_to_string(&path).unwrap_or_default();
    let updated = write_parallel(&text, parallel);
    // Never write a file the host couldn't read back.
    if updated.parse::<toml::Table>().is_err() {
        return Err(AppError::Project("joinery.toml couldn't be read, so it wasn't changed.".into()));
    }
    write_atomic(&path, &updated).map_err(|e| AppError::Project(format!("Couldn't save joinery.toml: {e}")))?;
    Ok(json!({"parallel": read_parallel(&updated), "default": NO_LIMIT}))
}

fn write_atomic(path: &Path, text: &str) -> std::io::Result<()> {
    let tmp = path.with_extension("toml.tmp");
    std::fs::write(&tmp, text)?;
    std::fs::rename(&tmp, path)
}

/// Where an endpoint applies.
fn scope(scope: &str) -> Result<&'static str, AppError> {
    match scope {
        "project" => Ok("project"),
        "global" => Ok("global"),
        _ => Err(AppError::Project("Choose this project or every project.".into())),
    }
}

/// The form in Settings → Agent → Custom endpoint.
#[derive(Debug, Deserialize)]
pub struct EndpointForm {
    pub kind: String,
    pub base_url: String,
    pub model: String,
    /// None keeps the saved key; "" removes it.
    #[serde(default)]
    pub key: Option<String>,
    /// The preset it was set up from (Ollama, LM Studio, …); "" for none.
    #[serde(default)]
    pub preset: String,
}

/// The presets the CLI knows (joinery/custom_endpoint.py).
pub const PRESETS: [&str; 8] = ["ollama", "lmstudio", "llamacpp", "vllm", "openrouter", "litellm", "other-openai", "other-anthropic"];

/// The stdin line for `joinery endpoint set`, after a first check here.
pub fn endpoint_line(form: &EndpointForm) -> Result<String, AppError> {
    if form.kind != "anthropic" && form.kind != "openai" {
        return Err(AppError::Project("Choose the kind of API the endpoint speaks.".into()));
    }
    let url = form.base_url.trim();
    if !(url.starts_with("http://") || url.starts_with("https://")) || url.len() > 500 || url.chars().any(char::is_whitespace) {
        return Err(AppError::Project("Enter the endpoint's address, starting with http:// or https://.".into()));
    }
    let model = form.model.trim();
    if model.is_empty() || model.chars().count() > 120 || model.chars().any(|c| matches!(c, '"' | '\\' | '\n' | '\r')) {
        return Err(AppError::Project("Enter the model's name as the endpoint knows it.".into()));
    }
    if !form.preset.is_empty() && !PRESETS.contains(&form.preset.as_str()) {
        return Err(AppError::Project("Choose a preset Joinery knows.".into()));
    }
    let mut line = json!({"kind": form.kind, "base_url": url, "model": model});
    if !form.preset.is_empty() {
        line["preset"] = Value::String(form.preset.clone());
    }
    match &form.key {
        Some(key) => line["key"] = Value::String(key.trim().to_owned()),
        None => line["keep_key"] = Value::Bool(true),
    }
    Ok(line.to_string() + "\n")
}

/// The project's and the global endpoint: `joinery endpoint show`.
#[tauri::command]
pub async fn endpoint_read(project: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    run_json(&repo, &["endpoint", "show", "--project", &p]).await
}

/// Save (form) or remove (no form) an endpoint for this project or every project.
/// The agent uses it from its next start.
#[tauri::command]
pub async fn endpoint_write(project: String, scope_name: String, form: Option<EndpointForm>) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let scope = scope(&scope_name)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    match form {
        Some(form) => {
            let line = endpoint_line(&form)?;
            run_json_stdin(&repo, &["endpoint", "set", "--project", &p, "--scope", scope], Some(&line)).await
        }
        None => run_json(&repo, &["endpoint", "clear", "--project", &p, "--scope", scope]).await,
    }
}

/// What a probe or a test asks about: the API kind and address, and a key (None:
/// the saved one for `scope`, if any).
#[derive(Debug, Deserialize)]
pub struct ProbeForm {
    pub kind: String,
    pub base_url: String,
    #[serde(default)]
    pub model: String,
    #[serde(default)]
    pub key: Option<String>,
}

/// The stdin line for `joinery endpoint models|test`.
pub fn probe_line(form: &ProbeForm, with_model: bool) -> Result<String, AppError> {
    let check = EndpointForm {
        kind: form.kind.clone(),
        base_url: form.base_url.clone(),
        model: if with_model { form.model.clone() } else { "probe".into() },
        key: form.key.clone(),
        preset: String::new(),
    };
    let line = endpoint_line(&check)?;
    if with_model {
        return Ok(line);
    }
    let mut v: Value = serde_json::from_str(line.trim()).map_err(|e| AppError::Project(e.to_string()))?;
    if let Value::Object(m) = &mut v {
        m.remove("model");
    }
    Ok(v.to_string() + "\n")
}

/// Local model servers that answer now (Ollama, LM Studio) and their models.
#[tauri::command]
pub async fn endpoint_detect(project: String) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    run_json(&repo, &["endpoint", "detect", "--project", &p]).await
}

/// The models an endpoint offers (`joinery endpoint models`).
#[tauri::command]
pub async fn endpoint_models(project: String, scope_name: String, form: ProbeForm) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let scope = scope(&scope_name)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    let line = probe_line(&form, false)?;
    run_json_stdin(&repo, &["endpoint", "models", "--project", &p, "--scope", scope], Some(&line)).await
}

/// One tiny request to the endpoint: its latency and model, or why it failed.
#[tauri::command]
pub async fn endpoint_test(project: String, scope_name: String, form: ProbeForm) -> Result<Value, AppError> {
    let dir = resolve_project(&project)?;
    let scope = scope(&scope_name)?;
    let (repo, _) = repo_for(Some(&dir), None);
    let p = dir.to_string_lossy().into_owned();
    let line = probe_line(&form, true)?;
    run_json_stdin(&repo, &["endpoint", "test", "--project", &p, "--scope", scope], Some(&line)).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parallel_is_read_as_the_host_reads_it() {
        // No limit unless the project sets one.
        assert_eq!(read_parallel(""), NO_LIMIT);
        assert_eq!(read_parallel("[agents]\nreview = true\n"), NO_LIMIT);
        assert_eq!(read_parallel("[agents]\nparallel = 5\n"), 5);
        assert_eq!(read_parallel("[agents]\nparallel = 40\n"), 40);
        assert_eq!(read_parallel("[agents]\nparallel = 0\n"), NO_LIMIT);
        assert_eq!(read_parallel("[agents]\nparallel = -3\n"), NO_LIMIT);
        assert_eq!(read_parallel("[agents]\nparallel = \"x\"\n"), NO_LIMIT);
        assert_eq!(read_parallel("not toml ["), NO_LIMIT);
    }

    #[test]
    fn parallel_is_written_keeping_everything_else() {
        let text = "# My game\n[tools]\nenabled = [\"blender\"] # art\n\n[agents]\nlight_model = \"haiku\"\nparallel = 2\n\n[game]\nname = \"x\"\n";
        let out = write_parallel(text, 4);
        assert_eq!(out, text.replace("parallel = 2", "parallel = 4"));
        // Missing in [agents]: added at the end of that table.
        let out = write_parallel("[agents]\nlight_model = \"haiku\"\n\n[game]\nname = \"x\"\n", 5);
        assert_eq!(out, "[agents]\nlight_model = \"haiku\"\nparallel = 5\n\n[game]\nname = \"x\"\n");
        assert_eq!(read_parallel(&out), 5);
        // [agents] last in the file.
        assert_eq!(write_parallel("[agents]\nreview = true", 2), "[agents]\nreview = true\nparallel = 2\n");
        // No [agents]: a new table at the end.
        assert_eq!(write_parallel("[tools]\nenabled = []\n", 6), "[tools]\nenabled = []\n\n[agents]\nparallel = 6\n");
        assert_eq!(write_parallel("", 1), "[agents]\nparallel = 1\n");
        // A key that merely starts with "parallel" is left alone.
        let out = write_parallel("[agents]\nparallel_review = 1\n", 3);
        assert_eq!(read_parallel(&out), 3);
        assert!(out.contains("parallel_review = 1"));
        // Back to no limit.
        assert_eq!(write_parallel("[agents]\nparallel = 4\n", 0), "[agents]\nparallel = 0\n");
        // [agents.sub] isn't [agents].
        let out = write_parallel("[agents.extra]\nparallel = 9\n", 2);
        assert!(out.contains("[agents.extra]\nparallel = 9"));
        assert!(out.ends_with("[agents]\nparallel = 2\n"));
    }

    #[test]
    fn parallel_write_saves_a_limit_or_none() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("joinery.toml"), "[tools]\nenabled = []\n").unwrap();
        let p = dir.path().to_string_lossy().into_owned();
        assert_eq!(parallel_read(p.clone()).unwrap()["parallel"], NO_LIMIT);
        assert_eq!(parallel_write(p.clone(), 4).unwrap()["parallel"], 4);
        assert_eq!(parallel_read(p.clone()).unwrap()["parallel"], 4);
        // No ceiling: any number of chats, or no limit again.
        assert_eq!(parallel_write(p.clone(), 12).unwrap()["parallel"], 12);
        assert_eq!(parallel_write(p.clone(), 0).unwrap()["parallel"], NO_LIMIT);
        assert_eq!(parallel_read(p.clone()).unwrap()["parallel"], NO_LIMIT);
        assert!(parallel_write(p, -1).is_err());
    }

    #[test]
    fn an_endpoint_form_is_checked_and_its_key_goes_on_stdin_only() {
        let form = |kind: &str, url: &str, model: &str, key: Option<&str>| EndpointForm {
            kind: kind.into(),
            base_url: url.into(),
            model: model.into(),
            key: key.map(str::to_owned),
            preset: String::new(),
        };
        let line = endpoint_line(&form("anthropic", " http://localhost:4000 ", "qwen3-coder", Some("sk-local"))).unwrap();
        let v: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(v["base_url"], "http://localhost:4000");
        assert_eq!(v["key"], "sk-local");
        assert!(v.get("keep_key").is_none());
        let v: Value = serde_json::from_str(endpoint_line(&form("openai", "https://x.test/v1", "m", None)).unwrap().trim()).unwrap();
        assert_eq!(v["keep_key"], true);
        assert!(v.get("key").is_none());
        assert!(endpoint_line(&form("gemini", "https://x.test", "m", None)).is_err());
        assert!(endpoint_line(&form("openai", "file:///etc", "m", None)).is_err());
        assert!(endpoint_line(&form("openai", "https://x.test/a b", "m", None)).is_err());
        assert!(endpoint_line(&form("openai", "https://x.test", "", None)).is_err());
        assert!(endpoint_line(&form("openai", "https://x.test", "a\"b", None)).is_err());
        assert!(scope("everything").is_err());
        let mut f = form("openai", "http://localhost:11434/v1", "llama3.2", None);
        f.preset = "ollama".into();
        let v: Value = serde_json::from_str(endpoint_line(&f).unwrap().trim()).unwrap();
        assert_eq!(v["preset"], "ollama");
        f.preset = "skynet".into();
        assert!(endpoint_line(&f).is_err());
        // A probe names no model; a test does. Keys still only on stdin.
        let probe = ProbeForm { kind: "openai".into(), base_url: "http://localhost:1234/v1".into(), model: String::new(), key: Some("k".into()) };
        let v: Value = serde_json::from_str(probe_line(&probe, false).unwrap().trim()).unwrap();
        assert!(v.get("model").is_none());
        assert_eq!(v["key"], "k");
        assert!(probe_line(&probe, true).is_err());
        assert_eq!(scope("global").unwrap(), "global");
    }
}
