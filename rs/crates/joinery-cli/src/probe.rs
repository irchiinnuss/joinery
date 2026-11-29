//! `joinery _rs-probe <function>`: one policy function on JSON input, for the
//! parity harness's pytest shims (`rs/parity/rust_shims.py`). Off unless
//! `JOINERY_RS_PROBE=1`; not part of the Python CLI's surface.

use joinery_policy::env::ProcessEnv;
use joinery_policy::roles::ShellPlace;
use joinery_policy::{
    hook, policy, read_budget, roles, shell_words, stage_access, tool_names, Verdict,
};
use joinery_protocol::pyjson::dumps;
use serde_json::{json, Map, Value};
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::ExitCode;

fn verdict(v: Option<Verdict>) -> Value {
    match v {
        None => Value::Null,
        Some(v) => json!({"severity": v.severity.as_str(), "reason": v.reason, "target": v.target}),
    }
}

fn text(args: &Map<String, Value>, key: &str) -> String {
    args.get(key)
        .and_then(Value::as_str)
        .unwrap_or("")
        .to_string()
}

fn path(args: &Map<String, Value>, key: &str) -> PathBuf {
    PathBuf::from(text(args, key))
}

fn place(args: &Map<String, Value>) -> Option<ShellPlace> {
    let p = args.get("place")?.as_object()?;
    Some(ShellPlace {
        cwd: path(p, "cwd"),
        project: path(p, "project"),
    })
}

fn object(args: &Map<String, Value>, key: &str) -> Map<String, Value> {
    args.get(key)
        .and_then(Value::as_object)
        .cloned()
        .unwrap_or_default()
}

fn words(found: Vec<Vec<String>>) -> Value {
    Value::Array(found.into_iter().map(|a| json!(a)).collect())
}

fn call(function: &str, args: &Map<String, Value>) -> Result<Value, String> {
    let env = ProcessEnv;
    Ok(match function {
        "command_violation" => verdict(policy::command_violation(
            &text(args, "command"),
            &policy::load_denylist()?,
        )?),
        "url_violation" => verdict(policy::url_violation(
            &text(args, "url"),
            &policy::load_denylist()?,
        )?),
        "user_only_violation" => verdict(policy::user_only_violation(&text(args, "command"))?),
        "invocations" => match shell_words::invocations(&text(args, "command")) {
            Ok(found) => words(found),
            Err(e) if e.internal() => return Err(e.0),
            Err(e) => json!({"parse_error": e.0}),
        },
        "simple_commands" => shell_words::simple_commands(&text(args, "command"))
            .map(words)
            .unwrap_or(Value::Null),
        "pipelines" => match shell_words::pipelines(&text(args, "command")) {
            Some(p) => Value::Array(p.into_iter().map(words).collect()),
            None => Value::Null,
        },
        "not_read_only" => json!(roles::not_read_only(
            &text(args, "command"),
            place(args).as_ref(),
            &env
        )),
        "unknown_reader" => json!(roles::unknown_reader(
            &text(args, "command"),
            place(args).as_ref(),
            &env
        )),
        "stage_violation" => verdict(stage_access::stage_violation(
            &text(args, "allowed"),
            args.get("arguments").unwrap_or(&Value::Null),
            args.get("read_only")
                .and_then(Value::as_bool)
                .unwrap_or(false),
            args.get("writes").and_then(Value::as_bool).unwrap_or(false),
            &text(args, "why"),
        )),
        "touches_changes" => json!(stage_access::touches_changes(
            args.get("arguments").unwrap_or(&Value::Null),
            &text(args, "allowed")
        )),
        "shell_read" => verdict(read_budget::shell_read(
            &text(args, "command"),
            &path(args, "cwd"),
            &path(args, "project"),
            &env,
        )),
        "native_read" => verdict(read_budget::native_read(
            &text(args, "native"),
            &object(args, "values"),
            &path(args, "cwd"),
            &path(args, "project"),
            &env,
        )),
        "callable_names" => json!(tool_names::callable_names(
            &text(args, "text"),
            &text(args, "agent")
        )),
        "violation" => verdict(hook::violation(&object(args, "raw"), &env)?),
        "shell_search" => json!(hook::shell_search(
            args.get("arguments").unwrap_or(&Value::Null),
            place(args).as_ref(),
            &env
        )?),
        "self_check" => verdict(hook::self_check(
            &text(args, "agent"),
            Path::new(&text(args, "project")),
            &env,
        )?),
        "granted" => json!(joinery_policy::approval::granted(
            &path(args, "project"),
            &text(args, "target")
        )?),
        _ => return Err(format!("unknown probe {function}")),
    })
}

pub fn run(function: &str) -> ExitCode {
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    let args = match serde_json::from_str::<Value>(&input) {
        Ok(Value::Object(map)) => map,
        _ => Map::new(),
    };
    let result = match call(function, &args) {
        Ok(value) => json!({ "ok": value }),
        Err(message) => json!({ "error": message }),
    };
    println!("{}", dumps(&result));
    ExitCode::SUCCESS
}
