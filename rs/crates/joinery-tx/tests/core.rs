//! Mirrors of the key cases in tests/test_transactions.py.

use joinery_tx::fsutil::{inventory, DIRECTORY};
use joinery_tx::retention::{apply_retention, HistoryPolicy};
use joinery_tx::transaction::{safe, FileTransaction, NoBookkeeping};
use std::fs;
use std::path::Path;

fn game() -> tempfile::TempDir {
    let dir = tempfile::tempdir().unwrap();
    fs::write(dir.path().join("project.godot"), "config_version=5\n").unwrap();
    fs::write(dir.path().join("script.gd"), "original unsaved-to-git work").unwrap();
    dir
}

fn begin(project: &Path, summary: &str) -> FileTransaction {
    let mut tx = FileTransaction::new(project, None).unwrap();
    tx.begin(summary).unwrap();
    tx
}

#[test]
fn accept_refuses_changes_added_after_review() {
    let dir = game();
    let mut tx = begin(dir.path(), "Review");
    fs::write(tx.stage.join("file.txt"), "reviewed").unwrap();
    tx.review().unwrap();
    fs::write(tx.stage.join("file.txt"), "not reviewed").unwrap();
    let err = tx.accept(&NoBookkeeping).unwrap_err();
    assert!(err.0.contains("changed after review"));
    assert!(!dir.path().join("file.txt").exists());
}

#[test]
fn review_and_accept_write_only_on_accept() {
    let dir = game();
    let mut tx = begin(dir.path(), "Edit a script");
    fs::write(tx.stage.join("script.gd"), "changed").unwrap();
    fs::write(tx.stage.join("new.gd"), "new").unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("script.gd")).unwrap(),
        "original unsaved-to-git work"
    );
    assert_eq!(tx.review().unwrap().len(), 2);
    tx.accept(&NoBookkeeping).unwrap();
    assert_eq!(
        fs::read_to_string(dir.path().join("script.gd")).unwrap(),
        "changed"
    );
    let loaded = FileTransaction::load(dir.path(), &tx.id).unwrap();
    assert_eq!(loaded.state, "accepted");
    assert!(loaded.revertible);
    // The original is kept for a revert.
    assert_eq!(
        fs::read_to_string(loaded.snapshot.join("script.gd")).unwrap(),
        "original unsaved-to-git work"
    );
}

#[test]
fn files_the_system_writes_are_never_part_of_a_change() {
    let dir = game();
    fs::write(dir.path().join(".DS_Store"), b"finder 1").unwrap();
    let mut tx = begin(dir.path(), "Edit a script");
    fs::write(tx.stage.join("script.gd"), "changed").unwrap();
    for name in [".DS_Store", "._script.gd", "Thumbs.db", "desktop.ini"] {
        fs::write(tx.stage.join(name), b"system").unwrap();
    }
    let paths: Vec<String> = tx
        .review()
        .unwrap()
        .iter()
        .map(|c| c["path"].as_str().unwrap().to_string())
        .collect();
    assert_eq!(paths, ["script.gd"]);
    fs::write(dir.path().join(".DS_Store"), b"finder 2").unwrap();
    tx.accept(&NoBookkeeping).unwrap();
    assert_eq!(fs::read(dir.path().join(".DS_Store")).unwrap(), b"finder 2");
    assert!(!dir.path().join("Thumbs.db").exists());
}

#[test]
fn a_project_edit_after_the_snapshot_is_refused() {
    let dir = game();
    let mut tx = begin(dir.path(), "Edit");
    fs::write(tx.stage.join("script.gd"), "theirs").unwrap();
    tx.review().unwrap();
    fs::write(dir.path().join("script.gd"), "mine, edited meanwhile").unwrap();
    let err = tx.accept(&NoBookkeeping).unwrap_err();
    assert!(err.0.starts_with("script.gd changed after the snapshot"));
    assert_eq!(
        fs::read_to_string(dir.path().join("script.gd")).unwrap(),
        "mine, edited meanwhile"
    );
}

#[cfg(unix)]
#[test]
fn symbolic_links_are_refused() {
    let dir = game();
    std::os::unix::fs::symlink("/etc", dir.path().join("link")).unwrap();
    let mut tx = FileTransaction::new(dir.path(), None).unwrap();
    let err = tx.begin("x").unwrap_err();
    assert_eq!(err.0, "Project transactions do not follow symbolic links.");
    assert!(!tx.directory.exists());
}

#[test]
fn reject_discards_the_stage_and_reopen_returns_to_staging() {
    let dir = game();
    let mut tx = begin(dir.path(), "Edit");
    fs::write(tx.stage.join("script.gd"), "x").unwrap();
    tx.review().unwrap();
    tx.hold("joinery run").unwrap();
    assert!(tx.held());
    tx.reopen().unwrap();
    assert_eq!(tx.state, "staging");
    assert!(!tx.held());
    tx.reject().unwrap();
    assert!(!tx.stage.exists());
    assert_eq!(
        FileTransaction::load(dir.path(), &tx.id).unwrap().state,
        "rejected"
    );
    assert!(tx.reject().is_err());
}

#[test]
fn folders_are_created_and_listed() {
    let dir = game();
    let mut tx = begin(dir.path(), "Add a folder");
    fs::create_dir_all(tx.stage.join("levels/one")).unwrap();
    fs::write(tx.stage.join("levels/one/a.tscn"), "[gd_scene]").unwrap();
    let changes = tx.review().unwrap();
    assert!(changes
        .iter()
        .any(|c| c["path"] == "levels" && c["after"] == DIRECTORY));
    tx.accept(&NoBookkeeping).unwrap();
    assert!(dir.path().join("levels/one/a.tscn").is_file());
    let found = inventory(dir.path(), true).unwrap();
    assert_eq!(found.get("levels").unwrap(), DIRECTORY);
}

#[test]
fn retention_keeps_the_newest_and_prunes_beyond_keep() {
    let dir = game();
    let mut ids = Vec::new();
    for i in 0..3 {
        let mut tx = begin(dir.path(), &format!("Change {i}"));
        fs::write(tx.stage.join("script.gd"), format!("v{i}")).unwrap();
        tx.review().unwrap();
        tx.accept(&NoBookkeeping).unwrap();
        ids.push(tx.id.clone());
        std::thread::sleep(std::time::Duration::from_millis(5));
    }
    let outcome = apply_retention(
        dir.path(),
        Some(HistoryPolicy {
            keep: 1,
            max_mb: 1024,
        }),
        false,
    )
    .unwrap();
    assert_eq!((outcome.kept, outcome.pruned), (1, 2));
    let newest = FileTransaction::load(dir.path(), &ids[2]).unwrap();
    assert!(newest.revertible);
    let oldest = FileTransaction::load(dir.path(), &ids[0]).unwrap();
    assert!(!oldest.revertible);
    let journal: serde_json::Value =
        serde_json::from_str(&fs::read_to_string(&oldest.journal).unwrap()).unwrap();
    assert_eq!(journal["pruned"], "retention");
}

#[test]
fn unsafe_journal_paths_are_refused() {
    for bad in ["/etc/passwd", "../x", "a/../../b", "", "."] {
        assert!(safe(bad).is_err(), "{bad}");
    }
    for good in ["a.gd", "art/models/x.glb", ".gdignore"] {
        assert!(safe(good).is_ok(), "{good}");
    }
}

#[test]
fn identities_and_projects_are_checked() {
    let dir = game();
    assert_eq!(
        FileTransaction::new(dir.path(), Some("nope"))
            .unwrap_err()
            .0,
        "Invalid transaction identity."
    );
    let empty = tempfile::tempdir().unwrap();
    assert_eq!(
        FileTransaction::new(empty.path(), None).unwrap_err().0,
        "Expected a Godot project."
    );
}

#[test]
fn a_journal_reads_back_and_rewrites_byte_for_byte() {
    let dir = game();
    let mut tx = begin(dir.path(), "Résumé — edit");
    fs::write(tx.stage.join("script.gd"), "x").unwrap();
    tx.review().unwrap();
    let before = fs::read(&tx.journal).unwrap();
    let loaded = FileTransaction::load(dir.path(), &tx.id).unwrap();
    let rewritten = joinery_protocol::pyjson::dumps_indent(
        &serde_json::Value::Object(loaded.journal_data(None)),
        2,
    );
    assert_eq!(rewritten.as_bytes(), &before[..]);
    // ensure_ascii, as Python writes it.
    assert!(String::from_utf8(before)
        .unwrap()
        .contains("R\\u00e9sum\\u00e9 \\u2014 edit"));
}
