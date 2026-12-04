//! `joinery`: the Rust port of Joinery's command line.
//!
//! Strangler migration: the commands ported so far run natively with the same
//! flags, output and exit codes as the Python CLI. Everything else, and any
//! argument list the native parser doesn't fully understand, is handed to the
//! Python CLI unchanged (`$JOINERY_PY`, else `uv run --frozen --quiet --project
//! <root> joinery`), so Python prints its own usage errors.

mod args;
mod probe;
mod transactions;

use std::io::{Read, Write};
use std::process::ExitCode;

fn python(argv: &[String]) -> ExitCode {
    let mut command = match std::env::var("JOINERY_PY")
        .ok()
        .filter(|v| !v.trim().is_empty())
    {
        Some(spec) => {
            let mut parts = spec.split_whitespace().map(str::to_string);
            let program = parts.next().unwrap_or_default();
            let mut c = std::process::Command::new(program);
            c.args(parts);
            c
        }
        None => {
            let root = match joinery_policy::root::root() {
                Ok(root) => root.to_path_buf(),
                Err(message) => {
                    eprintln!("joinery: {message}");
                    return ExitCode::from(2);
                }
            };
            let mut c = std::process::Command::new("uv");
            c.args(["run", "--frozen", "--quiet", "--project"])
                .arg(root)
                .arg("joinery");
            c
        }
    };
    command.args(argv);
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        let error = command.exec();
        eprintln!("joinery: could not start the Python CLI: {error}");
        ExitCode::from(2)
    }
    #[cfg(not(unix))]
    {
        match command.status() {
            Ok(status) => ExitCode::from(status.code().unwrap_or(2) as u8),
            Err(error) => {
                eprintln!("joinery: could not start the Python CLI: {error}");
                ExitCode::from(2)
            }
        }
    }
}

fn failed(message: impl std::fmt::Display) -> joinery_policy::hook::Outcome {
    joinery_policy::hook::Outcome {
        code: 2,
        stdout: String::new(),
        stderr: format!("Joinery policy check failed: {message}\n"),
    }
}

fn hook(agent: Option<&str>) -> ExitCode {
    let mut input = Vec::new();
    let outcome = match std::io::stdin().read_to_end(&mut input) {
        Ok(_) => match String::from_utf8(input) {
            Ok(text) => joinery_policy::hook::run(&text, agent, &joinery_policy::env::ProcessEnv),
            Err(e) => failed(e),
        },
        Err(e) => failed(e),
    };
    let _ = std::io::stdout().write_all(outcome.stdout.as_bytes());
    let _ = std::io::stderr().write_all(outcome.stderr.as_bytes());
    let _ = std::io::stdout().flush();
    ExitCode::from(outcome.code as u8)
}

fn main() -> ExitCode {
    let argv: Vec<String> = std::env::args().skip(1).collect();
    match argv.first().map(String::as_str) {
        Some("hook") => match args::hook(&argv[1..]) {
            Some(agent) => hook(agent.as_deref()),
            None => python(&argv),
        },
        Some("transactions") => match args::transactions(&argv[1..]) {
            Some(parsed) if transactions::native(&parsed.action) => transactions::run(&parsed),
            _ => python(&argv),
        },
        Some("_rs-probe") if std::env::var("JOINERY_RS_PROBE").as_deref() == Ok("1") => {
            probe::run(argv.get(1).map(String::as_str).unwrap_or(""))
        }
        _ => python(&argv),
    }
}
