//! Python and Rust read, decide and rewrite each other's transactions.
//!
//! Runs the engine's Python through `uv`. Without `uv` on PATH (or with
//! JOINERY_RS_SKIP_PYTHON=1) each test says it was skipped and passes, so
//! `cargo test` stays green offline.

use joinery_protocol::pyjson::dumps_indent;
use joinery_tx::transaction::{FileTransaction, NoBookkeeping};
use serde_json::Value;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..")
}

fn python_available() -> bool {
    if std::env::var("JOINERY_RS_SKIP_PYTHON").as_deref() == Ok("1") {
        return false;
    }
    Command::new("uv")
        .arg("--version")
        .output()
        .is_ok_and(|o| o.status.success())
}

fn python(script: &str, args: &[&str]) -> String {
    let output = Command::new("uv")
        .args(["run", "--frozen", "--quiet", "--project"])
        .arg(root())
        .args(["python", "-c", script])
        .args(args)
        .current_dir(root())
        .output()
        .expect("uv runs");
    assert!(
        output.status.success(),
        "python failed: {}",
        String::from_utf8_lossy(&output.stderr)
    );
    String::from_utf8_lossy(&output.stdout).trim().to_string()
}

fn game() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("project.godot"), "config_version=5\n").unwrap();
    fs::write(dir.path().join("script.gd"), "before").unwrap();
    dir
}

const PY_STAGE: &str = r#"
import sys
from pathlib import Path
from joinery.transactions import FileTransaction
tx = FileTransaction(Path(sys.argv[1]))
tx.begin("Made in Python — résumé")
tx.note_tool("joinery")
tx.guessed = ["a guess"]
(tx.stage / "script.gd").write_text("after")
(tx.stage / "levels").mkdir()
(tx.stage / "levels" / "one.tscn").write_text("[gd_scene]")
tx.review()
print(tx.id)
"#;

const PY_REWRITE: &str = r#"
import sys
from pathlib import Path
from joinery.transactions import FileTransaction
tx = FileTransaction.load(Path(sys.argv[1]), sys.argv[2])
tx._record()
print(tx.state)
"#;

const PY_ACCEPT: &str = r#"
import sys
from pathlib import Path
from joinery.transactions import FileTransaction
tx = FileTransaction.load(Path(sys.argv[1]), sys.argv[2])
tx.accept()
print(tx.state)
"#;

const PY_STATE: &str = r#"
import sys
from pathlib import Path
from joinery.transactions import FileTransaction
tx = FileTransaction.load(Path(sys.argv[1]), sys.argv[2])
print(tx.state, tx.revertible, len(tx.changes))
"#;

const PY_REVERT: &str = r#"
import sys
from pathlib import Path
from joinery.transactions import FileTransaction
tx = FileTransaction.load(Path(sys.argv[1]), sys.argv[2])
tx.revert()
print(tx.state)
"#;

#[test]
fn rust_reads_rewrites_and_accepts_a_python_transaction() {
    if !python_available() {
        eprintln!("skipped: uv not available");
        return;
    }
    let dir = game();
    let project = dir.path().to_string_lossy().into_owned();
    let id = python(PY_STAGE, &[&project]);
    let tx = FileTransaction::load(dir.path(), &id).unwrap();
    // Byte-for-byte: Rust writes back exactly the journal Python wrote.
    let python_bytes = fs::read(&tx.journal).unwrap();
    let rust_text = dumps_indent(&Value::Object(tx.journal_data(None)), 2);
    assert_eq!(rust_text.as_bytes(), &python_bytes[..]);
    let mut tx = tx;
    tx.accept(&NoBookkeeping).unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("script.gd")).unwrap(),
        "after"
    );
    assert_eq!(python(PY_STATE, &[&project, &id]), "accepted True 3");
    // Python reverts what Rust accepted, from the snapshot Rust kept.
    assert_eq!(python(PY_REVERT, &[&project, &id]), "reverted");
    assert_eq!(
        fs::read_to_string(dir.path().join("script.gd")).unwrap(),
        "before"
    );
    assert!(!dir.path().join("levels").exists());
}

#[test]
fn python_reads_rewrites_and_accepts_a_rust_transaction() {
    if !python_available() {
        eprintln!("skipped: uv not available");
        return;
    }
    let dir = game();
    let project = dir.path().to_string_lossy().into_owned();
    let mut tx = FileTransaction::new(dir.path(), None).unwrap();
    tx.begin("Made in Rust \u{2014} r\u{e9}sum\u{e9}").unwrap();
    tx.note_tool("joinery");
    fs::write(tx.stage.join("script.gd"), "after").unwrap();
    fs::write(tx.stage.join("new.gd"), "new").unwrap();
    tx.review().unwrap();
    let rust_bytes = fs::read(&tx.journal).unwrap();
    assert_eq!(python(PY_REWRITE, &[&project, &tx.id]), "review");
    assert_eq!(
        fs::read(&tx.journal).unwrap(),
        rust_bytes,
        "Python rewrote a different journal"
    );
    assert_eq!(python(PY_ACCEPT, &[&project, &tx.id]), "accepted");
    assert_eq!(
        fs::read_to_string(dir.path().join("script.gd")).unwrap(),
        "after"
    );
    let loaded = FileTransaction::load(dir.path(), &tx.id).unwrap();
    assert_eq!(loaded.state, "accepted");
    assert_eq!(loaded.changes.len(), 2);
}

#[test]
fn rust_rejects_what_python_staged() {
    if !python_available() {
        eprintln!("skipped: uv not available");
        return;
    }
    let dir = game();
    let project = dir.path().to_string_lossy().into_owned();
    let id = python(PY_STAGE, &[&project]);
    let mut tx = FileTransaction::load(dir.path(), &id).unwrap();
    tx.reject().unwrap();
    assert_eq!(python(PY_STATE, &[&project, &id]), "rejected True 3");
    assert_eq!(
        fs::read_to_string(dir.path().join("script.gd")).unwrap(),
        "before"
    );
}
