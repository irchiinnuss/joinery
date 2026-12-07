//! Property tests of the diff view: any two texts diff without a panic into rows that
//! rebuild both sides, and no name gets a side read from outside the project.

use std::time::{Duration, Instant};

use proptest::prelude::*;

use super::*;
use crate::fuzzing;

fn seeds() -> Vec<String> {
    vec![
        "extends Node\nvar speed := 4.0\nfunc go():\n\tpass\n".into(),
        "a\r\nb\r\nc".into(),
        "say \"héllo😀\"\n\n\n".into(),
        String::new(),
        "\n".into(),
    ]
}

/// The UTF-16 length of a line, as the view counts.
fn units(s: &str) -> u32 {
    s.encode_utf16().count() as u32
}

fn check_ranges(ranges: &[[u32; 2]], len: u32) -> Result<(), TestCaseError> {
    let mut last = 0;
    for r in ranges {
        prop_assert!(r[0] < r[1] && r[1] <= len && r[0] >= last, "{:?} in {}", ranges, len);
        last = r[1];
    }
    Ok(())
}

proptest! {
    #![proptest_config(fuzzing::config())]

    /// Any two texts: no panic; the rows give back both sides; the counts and hunks agree with the rows.
    #[test]
    fn fuzz_text_diff_rebuilds_both_sides(old in fuzzing::text(seeds()), new in fuzzing::text(seeds())) {
        let d = text_diff(&old, &new);
        let before: Vec<&str> = d.rows.iter().filter(|r| r.k != "a").map(|r| r.s.as_str()).collect();
        let after: Vec<&str> = d.rows.iter().filter(|r| r.k != "d").map(|r| r.s.as_str()).collect();
        prop_assert_eq!(before, lines(&old));
        prop_assert_eq!(after, lines(&new));
        prop_assert_eq!(d.added as usize, d.rows.iter().filter(|r| r.k == "a").count());
        prop_assert_eq!(d.removed as usize, d.rows.iter().filter(|r| r.k == "d").count());
        prop_assert_eq!(counts(&old, &new), (d.added, d.removed));
        let mut last = 0;
        for h in &d.hunks {
            prop_assert!(h[0] < h[1] && h[1] as usize <= d.rows.len() && (h[0] > last || last == 0));
            last = h[1];
        }
        for r in &d.rows {
            check_ranges(&r.w, units(&r.s))?;
        }
    }

    /// Word ranges of any two lines lie inside them, in order.
    #[test]
    fn fuzz_word_ranges_stay_inside_their_lines(old in ".{0,80}", new in ".{0,80}") {
        let (a, b) = word_ranges(&old, &new);
        check_ranges(&a, units(&old))?;
        check_ranges(&b, units(&new))?;
    }

    /// A name that passes is a plain relative path inside the project, and passes again unchanged.
    #[test]
    fn fuzz_safe_rel_never_leaves_the_project(parts in prop::collection::vec(prop_oneof![
        Just("..".to_owned()), Just(".".to_owned()), Just(String::new()), Just("/".to_owned()), Just("\\".to_owned()), Just("res://".to_owned()),
        Just("C:".to_owned()), Just("\u{2024}\u{2024}".to_owned()), Just("\u{ff0e}\u{ff0e}".to_owned()), Just("%2e%2e".to_owned()), Just(".\u{301}.".to_owned()),
        Just("\0".to_owned()), Just("file://".to_owned()), Just("a".repeat(300)), "[a-z.]{1,6}", ".{1,4}",
    ], 0..8), sep in prop::sample::select(&["/", "\\", "//", ""][..])) {
        let path = parts.join(sep);
        if let Some(rel) = safe_rel(&path) {
            prop_assert!(!rel.is_empty() && !rel.contains('\0') && !rel.contains('\\') && !rel.contains("://"), "{:?}", rel);
            for c in Path::new(&rel).components() {
                prop_assert!(matches!(c, std::path::Component::Normal(_)), "{:?} has {:?}", rel, c);
            }
            prop_assert_eq!(safe_rel(&rel), Some(rel.clone()));
        }
    }
}

/// Lines a person can't diff by eye still diff within a few seconds: every line of both
/// sides changed and as long as word ranges go (the 8 MB cap allows thousands of them).
#[test]
fn a_large_wholly_changed_file_diffs_in_bounded_time() {
    let line_a: String = "+-".repeat(MAX_WORD_LINE / 2 - 1);
    let line_b: String = "*/".repeat(MAX_WORD_LINE / 2 - 1);
    let rows = 1000;
    let old: String = (0..rows).map(|i| format!("{line_a}{}\n", i % 10)).collect();
    let new: String = (0..rows).map(|i| format!("{line_b}{}\n", i % 10)).collect();
    let started = Instant::now();
    let d = text_diff(&old, &new);
    assert_eq!((d.added, d.removed), (rows, rows));
    // About 2 s in a debug build; a quadratic blow-up would take minutes.
    assert!(started.elapsed() < Duration::from_secs(30), "took {:?}", started.elapsed());
}

/// A project with a change whose sides hold links out of it, and a secret outside.
#[cfg(unix)]
struct Linked {
    project: tempfile::TempDir,
    _outside: tempfile::TempDir,
}

#[cfg(unix)]
const ID: &str = "0123456789abcdef0123456789abcdef";
#[cfg(unix)]
const SECRET: &str = "SECRET-OUTSIDE-THE-PROJECT";

#[cfg(unix)]
fn linked() -> Linked {
    let project = tempfile::tempdir().unwrap();
    let outside = tempfile::tempdir().unwrap();
    let p = project.path();
    let put = |rel: &str, body: &str| {
        let f = p.join(rel);
        std::fs::create_dir_all(f.parent().unwrap()).unwrap();
        std::fs::write(f, body).unwrap();
    };
    std::fs::write(outside.path().join("secret.gd"), SECRET).unwrap();
    std::fs::create_dir_all(outside.path().join("dir")).unwrap();
    std::fs::write(outside.path().join("dir/secret.gd"), SECRET).unwrap();
    let tx = format!(".joinery/transactions/{ID}");
    put(&format!("{tx}/journal.json"), r#"{"state": "review", "changes": []}"#);
    put(&format!("{tx}/original/game/a.gd"), "a\n");
    put(&format!("{tx}/stage/game/a.gd"), "b\n");
    put("game/a.gd", "a\n");
    let link = |target: &Path, at: &str| std::os::unix::fs::symlink(target, p.join(at)).unwrap();
    link(&outside.path().join("secret.gd"), &format!("{tx}/stage/game/leak.gd"));
    link(&outside.path().join("dir"), &format!("{tx}/stage/out"));
    link(&outside.path().join("secret.gd"), &format!("{tx}/original/game/leak.gd"));
    link(&outside.path().join("dir"), &format!("{tx}/original/out"));
    link(&outside.path().join("dir"), "game/out");
    link(Path::new("/"), "root");
    Linked { project, _outside: outside }
}

#[cfg(unix)]
proptest! {
    #![proptest_config(fuzzing::config())]

    /// No name reads a side through a link out of the project, whatever it is made of.
    #[test]
    fn fuzz_no_name_reads_outside_the_project(parts in prop::collection::vec(prop_oneof![
        Just("..".to_owned()), Just(".".to_owned()), Just("game".to_owned()), Just("leak.gd".to_owned()), Just("out".to_owned()), Just("secret.gd".to_owned()),
        Just("root".to_owned()), Just("etc".to_owned()), Just("a.gd".to_owned()), Just("\u{ff0e}\u{ff0e}".to_owned()), Just("\0".to_owned()), Just("a".repeat(300)),
        Just(".joinery".to_owned()), Just("transactions".to_owned()), Just(ID.to_owned()), Just("stage".to_owned()), Just("original".to_owned()),
    ], 1..6), sep in prop::sample::select(&["/", "\\", "//"][..]), lead in prop::sample::select(&["", "/", "res://", "res:/", "./"][..])) {
        let fixture = linked();
        let project = fixture.project.path().canonicalize().unwrap();
        let path = format!("{lead}{}", parts.join(sep));
        if let Ok(d) = file_diff_in(&project, ID, &path) {
            if let Some(t) = &d.text {
                prop_assert!(t.rows.iter().all(|r| !r.s.contains(SECRET)), "{:?} read {:?}", path, d);
            }
            for side in [&d.before, &d.after].into_iter().flatten() {
                prop_assert!(Path::new(side).starts_with(&project), "{:?} gave {}", path, side);
            }
        }
        let files = change_files_in(&project, ID);
        prop_assert!(files.files.iter().all(|f| safe_rel(&f.path).is_some()));
    }
}
