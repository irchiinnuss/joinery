//! Property tests of the Files view: search over any text never panics and reports the
//! right lines, and no path names a file outside the project.

use proptest::prelude::*;

use super::*;
use crate::fuzzing;

fn seeds() -> Vec<String> {
    vec!["extends Node\nvar Speed := 2\nfunc run():\n\tspeed = speed * 2 # SPEED\n".into(), "héllo wörld\r\nfoo\n\nfoo foo".into(), String::new()]
}

fn query() -> impl Strategy<Value = (String, bool)> {
    prop_oneof![
        (prop::sample::select(&["foo", "speed", "o", "\n", "é", "ö", "\r", " ", "İ", "ß"][..]).prop_map(str::to_owned), Just(false)),
        (".{1,4}", Just(false)),
        (prop::sample::select(&[r"\w+$", "x*", "^", "$", "(?m)^", "(?s).", "\\n", "o\\b", "(?-i)S", ".*", "\\r?\\n?", "[^a]"][..]).prop_map(str::to_owned), Just(true)),
        (".{1,6}", Just(true)),
    ]
}

proptest! {
    #![proptest_config(fuzzing::config())]

    /// Any text and any query: no panic, one row per matching line in order, each row the
    /// line it names, and the hit inside it.
    #[test]
    fn fuzz_search_reports_the_lines_it_names(text in fuzzing::text(seeds()), (q, regex) in query(), cap in 1usize..50) {
        let Ok(query) = Query::new(&q, regex) else { return Ok(()) };
        let hits = scan("x", &text, &query, cap);
        prop_assert!(hits.len() <= cap);
        let all: Vec<&str> = text.split('\n').collect();
        let mut last = 0;
        for h in &hits {
            prop_assert!(h.line > last, "{:?}", hits);
            last = h.line;
            let line = all[h.line - 1].trim_end_matches('\r');
            prop_assert_eq!(&h.text, &line.chars().take(MAX_LINE_CHARS).collect::<String>());
            prop_assert!(h.col + h.len <= line.chars().count().max(h.col), "{:?} in {:?}", h, line);
        }
    }
}

#[cfg(unix)]
proptest! {
    #![proptest_config(fuzzing::config())]

    /// Whatever a path is made of, `inside` only ever answers with a file in the project.
    #[test]
    fn fuzz_inside_never_leaves_the_project(parts in prop::collection::vec(prop_oneof![
        Just("..".to_owned()), Just(".".to_owned()), Just(String::new()), Just("game".to_owned()), Just("a.gd".to_owned()), Just("out".to_owned()),
        Just("up".to_owned()), Just("root".to_owned()), Just("etc".to_owned()), Just("secret.gd".to_owned()), Just("\u{ff0e}\u{ff0e}".to_owned()),
        Just("\u{2024}\u{2024}".to_owned()), Just(".\u{301}.".to_owned()), Just("\0".to_owned()), Just("a".repeat(300)), Just("é".to_owned()), Just("e\u{301}".to_owned()),
    ], 1..7), sep in prop::sample::select(&["/", "\\", "//"][..]), lead in prop::sample::select(&["", "/", "res://", "res://res://", "~/"][..])) {
        let project = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        let p = project.path();
        std::fs::create_dir_all(p.join("game/é")).unwrap();
        std::fs::write(p.join("game/a.gd"), "a").unwrap();
        std::fs::write(p.join("game/é/a.gd"), "a").unwrap();
        std::fs::write(outside.path().join("secret.gd"), "s").unwrap();
        std::os::unix::fs::symlink(outside.path(), p.join("game/out")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.gd"), p.join("game/secret.gd")).unwrap();
        std::os::unix::fs::symlink("..", p.join("up")).unwrap();
        std::os::unix::fs::symlink("/", p.join("root")).unwrap();
        let root = p.canonicalize().unwrap();
        let path = format!("{lead}{}", parts.join(sep));
        if let Ok(full) = inside(p, &path) {
            prop_assert!(full.starts_with(&root), "{:?} gave {:?}", path, full);
        }
    }
}
