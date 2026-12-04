//! `joinery transactions`: list, show and reject run natively. accept, recover,
//! revert and unrevert still go to the Python CLI: they write the git timeline,
//! merge `joinery.lock`, compile scripts and refresh Godot's import cache.

use crate::args::Transactions;
use joinery_protocol::pyjson::dumps;
use joinery_tx::listing;
use serde_json::{json, Value};
use std::path::Path;
use std::process::ExitCode;

/// Actions the Rust CLI runs itself.
pub fn native(action: &str) -> bool {
    matches!(action, "list" | "show" | "reject")
}

fn error(message: impl std::fmt::Display) -> ExitCode {
    println!("{}", dumps(&json!({ "error": message.to_string() })));
    ExitCode::from(1)
}

pub fn run(parsed: &Transactions) -> ExitCode {
    let project = joinery_protocol::paths::resolve(Path::new(if parsed.project.is_empty() {
        "."
    } else {
        &parsed.project
    }));
    match parsed.action.as_str() {
        "reject" => match listing::reject(&project, &parsed.id) {
            Ok(outcome) => {
                println!("{}", dumps(&outcome));
                ExitCode::SUCCESS
            }
            Err(e) => error(e),
        },
        "show" => {
            if parsed.id.is_empty() {
                return error("Choose the transaction with --id.");
            }
            match listing::list(&project, &parsed.id) {
                Ok(found) => {
                    let shown = found.into_iter().next().unwrap_or(Value::Null);
                    if parsed.text {
                        println!("{}", listing::transaction_lines(&shown).join("\n"));
                    } else {
                        println!("{}", dumps(&shown));
                    }
                    ExitCode::SUCCESS
                }
                Err(e) => error(e),
            }
        }
        _ => {
            let listed = match listing::list(&project, &parsed.id) {
                Ok(found) => found,
                Err(e) => return error(e),
            };
            let bible = match listing::art_bible_status(&project) {
                Ok(status) => status,
                Err(e) => return error(e),
            };
            let outcome = json!({
                "transactions": listed,
                "art_bible": bible,
                "team_documents": listing::pending_documents(&project),
            });
            println!("{}", dumps(&outcome));
            ExitCode::SUCCESS
        }
    }
}
