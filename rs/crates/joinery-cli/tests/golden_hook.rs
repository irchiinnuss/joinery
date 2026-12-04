//! Replays rs/parity/golden/hook.json (written by rs/parity/hook_corpus.py from
//! the Python gate) against the built binary. Needs no Python.
//!
//! The goldens name denylisted entries only by placeholder (`{host:3}`); they
//! are expanded from policy/denylist.toml, the file the gate reads, and the
//! binary's output is turned back into placeholders the same way the generator
//! did before comparing.

use joinery_policy::policy::{load_denylist, normalise};
use serde_json::Value;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const STRIPPED: [&str; 3] = [
    "CLAUDE_PROJECT_DIR",
    "CODEX_PROJECT_DIR",
    "JOINERY_POLICY_ENDPOINT",
];

struct Names {
    by_kind: HashMap<&'static str, Vec<String>>,
    tokens: Vec<(String, String)>,
}

fn names() -> Names {
    let d = load_denylist().expect("the engine's denylist");
    let label = |h: &String| normalise(h.split('.').next().unwrap_or(""));
    let mut by_kind: HashMap<&'static str, Vec<String>> = HashMap::new();
    by_kind.insert("host", d.hosts.clone());
    by_kind.insert("asset", d.assets.clone());
    by_kind.insert("package", d.packages.iter().cloned().collect());
    by_kind.insert("label", d.hosts.iter().map(label).collect());
    by_kind.insert("assetlabel", d.assets.iter().map(label).collect());
    let mut tokens = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for kind in ["host", "asset", "package", "label", "assetlabel"] {
        for (i, name) in by_kind[kind].iter().enumerate() {
            if !name.is_empty() && seen.insert(name.clone()) {
                tokens.push((name.clone(), format!("{{{kind}:{i}}}")));
            }
        }
    }
    tokens.sort_by_key(|(name, _)| std::cmp::Reverse(name.chars().count()));
    Names { by_kind, tokens }
}

fn expand_text(text: &str, names: &Names, project: &str) -> String {
    let re = regex::Regex::new(r"\{(host|asset|package|label|assetlabel):(\d+)\}").unwrap();
    let out = re.replace_all(text, |c: &regex::Captures| {
        let index: usize = c[2].parse().unwrap();
        names.by_kind[&c[1]][index].clone()
    });
    out.replace("{PROJECT}", project)
}

fn expand(value: &Value, names: &Names, project: &str) -> Value {
    match value {
        Value::String(s) => Value::String(expand_text(s, names, project)),
        Value::Array(items) => {
            Value::Array(items.iter().map(|v| expand(v, names, project)).collect())
        }
        Value::Object(map) => Value::Object(
            map.iter()
                .map(|(k, v)| (expand_text(k, names, project), expand(v, names, project)))
                .collect(),
        ),
        other => other.clone(),
    }
}

fn word(c: char) -> bool {
    c.is_ascii_alphanumeric() || c == '_' || c == '-'
}

fn tokenize(text: &str, projects: &[String], names: &Names) -> String {
    let mut text = text.to_string();
    let mut sorted = projects.to_vec();
    sorted.sort_by_key(|p| std::cmp::Reverse(p.len()));
    for project in sorted {
        text = text.replace(&project, "{PROJECT}");
    }
    let chars: Vec<char> = text.chars().collect();
    let mut out = String::new();
    let mut i = 0;
    'scan: while i < chars.len() {
        if i == 0 || !word(chars[i - 1]) {
            for (name, token) in &names.tokens {
                let n: Vec<char> = name.chars().collect();
                let end = i + n.len();
                if end <= chars.len()
                    && chars[i..end] == n[..]
                    && (end >= chars.len() || !word(chars[end]))
                {
                    out.push_str(token);
                    i = end;
                    continue 'scan;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

fn run(case: &Value, names: &Names) -> (Value, Value) {
    let dir = tempfile::tempdir().unwrap();
    let project: PathBuf = dir.path().to_path_buf();
    let p = project.to_string_lossy().into_owned();
    for (rel, content) in case["files"].as_object().unwrap() {
        let target = project.join(expand_text(rel, names, &p));
        std::fs::create_dir_all(target.parent().unwrap()).unwrap();
        std::fs::write(&target, expand_text(content.as_str().unwrap(), names, &p)).unwrap();
    }
    let input = match &case["payload"] {
        Value::String(s) => s.clone(),
        other => joinery_protocol::pyjson::dumps(&expand(other, names, &p)),
    };
    let mut command = Command::new(env!("CARGO_BIN_EXE_joinery"));
    command.arg("hook");
    if let Some(agent) = case["agent"].as_str() {
        command.args(["--agent", agent]);
    }
    for (name, _) in std::env::vars() {
        if STRIPPED.contains(&name.as_str()) || name.starts_with("JOINERY_") {
            command.env_remove(name);
        }
    }
    for (name, value) in case["env"].as_object().unwrap() {
        command.env(name, expand_text(value.as_str().unwrap(), names, &p));
    }
    command
        .current_dir(&project)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command.spawn().unwrap();
    {
        use std::io::Write;
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
    }
    let output = child.wait_with_output().unwrap();
    let projects = vec![
        p.clone(),
        joinery_protocol::paths::resolve(Path::new(&p))
            .to_string_lossy()
            .into_owned(),
    ];
    let mut stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    if stderr.starts_with("Joinery policy check failed:") {
        stderr = "Joinery policy check failed: <detail>\n".into();
    }
    let got = serde_json::json!({
        "code": output.status.code().unwrap_or(-1),
        "stdout": tokenize(&String::from_utf8_lossy(&output.stdout), &projects, names),
        "stderr": tokenize(&stderr, &projects, names),
    });
    (got, case["expect"].clone())
}

#[test]
fn the_rust_gate_matches_the_python_goldens() {
    let path = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../parity/golden/hook.json");
    let golden: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let names = names();
    let cases = golden["cases"].as_array().unwrap();
    let mut failed = Vec::new();
    for case in cases {
        let (got, want) = run(case, &names);
        if got != want {
            failed.push(format!("{}\n want {want}\n got  {got}", case["name"]));
        }
    }
    assert!(
        failed.is_empty(),
        "{} of {} cases differ:\n{}",
        failed.len(),
        cases.len(),
        failed[..failed.len().min(10)].join("\n")
    );
}
