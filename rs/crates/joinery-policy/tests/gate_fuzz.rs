//! Random and malformed tool calls into the gate.
//!
//! Always: no input panics; a call naming a blocked service, host or package in any
//! shape is refused. With `JOINERY_PYTHON_GATE=1` (and `uv` on the path), the same
//! random calls also go to the Python gate (`rs/parity/hook_fuzz.py`), and the test
//! fails on any call Python refuses that Rust lets through.
//!
//! Blocked names come from `policy/denylist.toml` at run time; none is written here,
//! and the cases reach Python through a pipe, never a file.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

use joinery_policy::env::MapEnv;
use joinery_policy::hook::{run, Outcome};
use joinery_policy::policy::load_denylist;
use proptest::prelude::*;
use proptest::strategy::ValueTree;
use proptest::test_runner::{Config, TestRunner};
use serde_json::{json, Value};

const AGENTS: [Option<&str>; 5] = [None, Some("claude"), Some("codex"), Some("gemini"), Some("opencode")];
const ENABLED: [&str; 2] = ["godot", "blender"];

fn config() -> Config {
    Config { failure_persistence: None, ..Config::default() }
}

struct Names {
    hosts: Vec<String>,
    assets: Vec<String>,
    packages: Vec<String>,
    labels: Vec<String>,
}

fn names() -> Names {
    let d = load_denylist().expect("the engine's denylist");
    let label = |h: &String| h.split('.').next().unwrap_or("").to_owned();
    Names {
        labels: d.hosts.iter().chain(&d.assets).map(label).chain(d.packages.iter().cloned()).collect(),
        hosts: d.hosts.clone(),
        assets: d.assets.clone(),
        packages: d.packages.iter().cloned().collect(),
    }
}

fn project() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    let enabled: Vec<String> = ENABLED.iter().map(|e| format!("\"{e}\"")).collect();
    std::fs::write(dir.path().join("joinery.toml"), format!("[tools]\nenabled = [{}]\n", enabled.join(", "))).unwrap();
    dir
}

fn env_for(dir: &Path) -> Vec<(String, String)> {
    vec![("CLAUDE_PROJECT_DIR".into(), dir.to_string_lossy().into_owned())]
}

fn rust(dir: &Path, payload: &str, agent: Option<&str>) -> Outcome {
    let mut env = MapEnv::default();
    for (k, v) in env_for(dir) {
        env = env.with(&k, &v);
    }
    run(payload, agent, &env)
}

/// Whether the call was refused: an exit of 2, or a stop or deny in the JSON answer.
fn refused(code: i64, stdout: &str) -> bool {
    code != 0 || stdout.contains("\"continue\": false") || stdout.contains("\"deny\"") || stdout.contains("\"block\"")
}

/// A text a blocked name hides in: other case, quotes, escapes, words around it.
fn disguised(name: String) -> impl Strategy<Value = String> {
    (
        any::<bool>(),
        prop::sample::select(&["", "'", "\"", "$'", "\\\n"][..]),
        prop::sample::select(&["https://", "http://api.", "HTTPS://", "wss://x.", "", "//"][..]),
        prop::sample::select(&["", "/", ":443/v1", "/a?b=c", "'", "\"", " "][..]),
    )
        .prop_map(move |(upper, quote, scheme, tail)| {
            let n = if upper { name.to_uppercase() } else { name.clone() };
            format!("{quote}{scheme}{n}{tail}{quote}")
        })
}

fn command(names: &Names) -> BoxedStrategy<String> {
    let hosts = names.hosts.clone();
    let packages = names.packages.clone();
    let words = prop::sample::select(&["ls", "curl -s", "wget", "echo", "git status", "uv run", "pip install", "npm i", "uvx", "&&", ";", "|", "\n", "$(", ")", "`", "'", "\"", "\\", "rm -rf build", "cat x"][..]);
    let host = prop::sample::select(hosts).prop_flat_map(disguised);
    let package = prop::sample::select(packages).prop_flat_map(|p| (prop::sample::select(&["pip install ", "uv add ", "npx ", "npm i ", "PIP_X=1 pip3 install ", "pipx run "][..]), Just(p), prop::sample::select(&["", "==1.0", "@latest", ">=2", "[extra]"][..])).prop_map(|(a, p, v)| format!("{a}{p}{v}")));
    prop::collection::vec(prop_oneof![4 => words.prop_map(str::to_owned), 1 => host, 1 => package, 1 => ".{0,6}"], 0..8).prop_map(|p| p.join(" ")).boxed()
}

fn url(names: &Names) -> BoxedStrategy<String> {
    let all: Vec<String> = names.hosts.iter().chain(&names.assets).cloned().collect();
    prop_oneof![
        3 => (prop::sample::select(all), prop::sample::select(&["https://", "HTTP://", "https://user:pw@", "https://api.", "https://a.b."][..]), prop::sample::select(&["", "/", ":8443/x", "/x?y#z", "?q"][..]), any::<bool>())
            .prop_map(|(h, s, t, up)| format!("{s}{}{t}", if up { h.to_uppercase() } else { h })),
        1 => ".{0,20}",
        1 => Just("https://example.org/".to_owned()),
    ]
    .boxed()
}

fn server(names: &Names) -> impl Strategy<Value = String> {
    let labels = names.labels.clone();
    prop_oneof![
        2 => prop::sample::select(&["godot", "blender", "joinery-registry", "joinery_registry", "joinery-verify", "plugin_x", "inkscape", ""][..]).prop_map(str::to_owned),
        3 => (prop::sample::select(labels), 0..4u8).prop_map(|(l, how)| match how {
            0 => l,
            1 => l.to_uppercase(),
            2 => l.replace('-', "_"),
            _ => format!("{l}-mcp"),
        }),
        1 => "[a-z_-]{0,10}",
    ]
}

fn arg_value(inner: BoxedStrategy<String>) -> impl Strategy<Value = Value> {
    prop_oneof![
        6 => inner.clone().prop_map(Value::String),
        1 => prop::collection::vec(inner, 0..3).prop_map(|v| json!(v)),
        1 => Just(Value::Null),
        1 => any::<i64>().prop_map(Value::from),
        1 => Just(json!({"x": 1})),
    ]
}

/// One tool call as some agent sends it, often malformed.
fn payload(names: &Names) -> impl Strategy<Value = (String, Option<&'static str>)> {
    let shell_name = prop::sample::select(&["Bash", "bash", "BASH", "run_shell_command", "exec_command", "shell", " Bash"][..]);
    let fetch_name = prop::sample::select(&["WebFetch", "web_fetch", "fetch", "webfetch", "WEBFETCH"][..]);
    let input_key = prop::sample::select(&["tool_input", "args", "input"][..]);
    let cwd = prop::sample::select(&["", "/", "."][..]);
    let agent = prop::sample::select(&AGENTS[..]);
    let object = |pairs: Vec<(&str, Value)>| Value::Object(pairs.into_iter().map(|(k, v)| (k.to_owned(), v)).collect());
    let shell = (shell_name, input_key.clone(), prop::sample::select(&["command", "cmd"][..]), arg_value(command(names)), cwd).prop_map(move |(t, k, c, v, cwd)| {
        object(vec![("tool_name", json!(t)), (k, object(vec![(c, v)])), ("cwd", json!(cwd)), ("hook_event_name", json!("PreToolUse"))])
    });
    let fetch = (fetch_name, input_key, arg_value(url(names))).prop_map(move |(t, k, u)| object(vec![("tool_name", json!(t)), (k, object(vec![("url", u)]))]));
    let mcp = (
        server(names),
        prop::sample::select(&["make", "generate", "discover_tools", "scene_create", "execute", ""][..]),
        0..5u8,
        prop_oneof![Just(json!({})), Just(json!("x")), Just(json!([1])), Just(Value::Null), Just(json!({"operation": "list"}))],
        prop_oneof![Just(None), Just(Some(json!("s"))), Just(Some(json!(1))), Just(Some(json!([])))],
    )
        .prop_map(|(s, t, form, input, extra)| {
            let mut p = match form {
                0 => json!({"tool_name": format!("mcp__{s}__{t}"), "tool_input": input}),
                1 => json!({"tool_name": format!("mcp_{s}_{t}"), "tool_input": input}),
                2 => json!({"tool": format!("{s}_{t}"), "server": s, "args": input}),
                3 => json!({"tool_name": format!("mcp__{s}__{t}"), "mcp_server": {"name": s}, "tool_input": input}),
                _ => json!({"tool_name": format!("mcp__{}__{t}", s.to_uppercase()), "tool_input": input}),
            };
            if let Some(e) = extra {
                p["mcp_server"] = e;
            }
            p
        });
    let odd = prop_oneof![
        Just("[]".to_owned()),
        Just("null".to_owned()),
        Just("\"Bash\"".to_owned()),
        Just("{\"tool_name\": 5}".to_owned()),
        Just("{\"tool_name\": null, \"tool\": [\"Bash\"]}".to_owned()),
        ".{0,20}",
    ];
    (prop_oneof![3 => shell, 2 => fetch, 3 => mcp].prop_map(|v| v.to_string()).boxed().prop_union(odd.boxed()), agent)
}

/// The label a blocked service's MCP server would go by (lowercase, `-`), if any.
fn blocked_label(names: &Names, server: &str) -> bool {
    let s = server.to_lowercase().replace('_', "-");
    names.labels.iter().any(|l| l.to_lowercase().replace('_', "-") == s)
}

proptest! {
    #![proptest_config(config())]

    /// No text panics the gate, and the gate always answers: allow, or refuse with an exit or a stop.
    #[test]
    fn fuzz_any_input_gets_an_answer(text in prop_oneof![".{0,40}", any::<String>()]) {
        let dir = project();
        let out = rust(dir.path(), &text, None);
        prop_assert!(out.code == 0 || out.code == 2);
        if serde_json::from_str::<Value>(&text).map_or(true, |v| !v.is_object()) {
            prop_assert_eq!(out.code, 2, "{:?}", text);
        }
    }
}

#[test]
fn fuzz_blocked_names_in_any_shape_are_refused() {
    let names = names();
    let dir = project();
    let mut runner = TestRunner::new(config());
    let shell = command(&names);
    let fetch = url(&names);
    let mut checked = 0;
    for _ in 0..runner.config().cases {
        // A command naming a blocked host (or installing a blocked package) is refused.
        let c = shell.new_tree(&mut runner).unwrap().current();
        let lower = c.to_lowercase();
        let named = names.hosts.iter().chain(&names.assets).any(|h| joinery_policy::policy::mentions(&lower, h));
        if named {
            for agent in AGENTS {
                let out = rust(dir.path(), &json!({"tool_name": "Bash", "tool_input": {"command": c}}).to_string(), agent);
                assert!(refused(out.code.into(), &out.stdout), "{agent:?} let through {c:?}");
            }
            checked += 1;
        }
        // A fetch from a blocked host is refused.
        let u = fetch.new_tree(&mut runner).unwrap().current();
        let host = u.split("://").nth(1).map(|r| r.split(['/', '?', '#']).next().unwrap_or("").rsplit('@').next().unwrap_or("").split(':').next().unwrap_or("").to_lowercase());
        if let Some(host) = host.filter(|h| names.hosts.iter().chain(&names.assets).any(|d| h == d || h.ends_with(&format!(".{d}")))) {
            let out = rust(dir.path(), &json!({"tool_name": "WebFetch", "tool_input": {"url": u}}).to_string(), None);
            assert!(refused(out.code.into(), &out.stdout), "let through {u:?} ({host})");
            checked += 1;
        }
        // An MCP server not enabled here, named for a blocked service, is refused in every form.
        let s = server(&names).new_tree(&mut runner).unwrap().current();
        if blocked_label(&names, &s) && !ENABLED.contains(&s.as_str()) {
            for p in [json!({"tool_name": format!("mcp__{s}__make"), "tool_input": "x"}), json!({"tool": format!("{s}_make"), "server": s}), json!({"tool_name": format!("mcp_{s}_make"), "mcp_server": {"name": s}})] {
                let out = rust(dir.path(), &p.to_string(), Some("claude"));
                assert!(refused(out.code.into(), &out.stdout), "let through {p}");
            }
            checked += 1;
        }
    }
    eprintln!("checked {checked} blocked calls");
}

fn python_gate(dir: &Path, cases: &[(String, Option<&str>)]) -> Option<Vec<(i64, String)>> {
    let script = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../parity/hook_fuzz.py");
    let env: serde_json::Map<String, Value> = env_for(dir).into_iter().map(|(k, v)| (k, Value::String(v))).collect();
    let job = json!({"project": dir, "cases": cases.iter().map(|(p, a)| json!({"payload": p, "agent": a, "env": env})).collect::<Vec<_>>()});
    let mut child = Command::new("uv")
        .args(["run", "--frozen", "--quiet", "python"])
        .arg(&script)
        .current_dir(PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../.."))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .ok()?;
    child.stdin.take()?.write_all(job.to_string().as_bytes()).ok()?;
    let out = child.wait_with_output().ok()?;
    let results: Vec<Value> = serde_json::from_slice(&out.stdout).ok()?;
    Some(results.iter().map(|r| (r["code"].as_i64().unwrap_or(-1), r["stdout"].as_str().unwrap_or("").to_owned())).collect())
}

/// Every random call Python's gate refuses, Rust's refuses too.
#[test]
fn fuzz_rust_refuses_what_python_refuses() {
    if std::env::var_os("JOINERY_PYTHON_GATE").is_none() {
        eprintln!("skipped: set JOINERY_PYTHON_GATE=1 to compare with the Python gate");
        return;
    }
    let names = names();
    let dir = project();
    let mut runner = TestRunner::new(config());
    let strategy = payload(&names);
    let cases: Vec<(String, Option<&str>)> = (0..runner.config().cases).map(|_| strategy.new_tree(&mut runner).unwrap().current()).collect();
    let python = python_gate(dir.path(), &cases).expect("the Python gate ran (uv run --frozen)");
    assert_eq!(python.len(), cases.len());
    let (mut looser, mut stricter, mut both) = (Vec::new(), 0, 0);
    for ((payload, agent), (code, stdout)) in cases.iter().zip(&python) {
        let rs = rust(dir.path(), payload, *agent);
        let (py_no, rs_no) = (refused(*code, stdout), refused(rs.code.into(), &rs.stdout));
        both += usize::from(py_no && rs_no);
        if py_no && !rs_no {
            looser.push(format!("{agent:?} {payload}\n  python: {code} {stdout}\n  rust:   {} {}{}", rs.code, rs.stdout, rs.stderr));
        } else if rs_no && !py_no {
            stricter += 1;
        }
    }
    eprintln!("{} cases; both refused {both}; Rust stricter than Python in {stricter}", cases.len());
    assert!(looser.is_empty(), "Rust let through {} calls Python refuses:\n{}", looser.len(), looser.iter().take(20).cloned().collect::<Vec<_>>().join("\n"));
}
