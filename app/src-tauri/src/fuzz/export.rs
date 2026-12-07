//! Property tests of the export's pure parts: what Godot prints, a templates archive's
//! listing, the planned output paths and the build folder made for them.

use proptest::prelude::*;

use super::*;
use crate::fuzzing;

fn printed() -> impl Strategy<Value = String> {
    fuzzing::text(vec![
        "4.7.2.stable.custom_build.ba6e08c89\n".into(),
        "[  16% ] savepack | Storing File: res://main.tscn\n[ DONE ] savepack\n".into(),
        "ERROR: Project export for preset \"Web\" failed.\n   at: x (y:1)\nERROR: Cannot export project with preset \"Web\" due to configuration errors:\nNo export template found.\n\n".into(),
        "\u{1b}[1;31mERROR:\u{1b}[0m x\r\n".into(),
    ])
}

fn path_piece() -> impl Strategy<Value = String> {
    prop_oneof![
        Just("..".to_owned()), Just(".".to_owned()), Just("build".to_owned()), Just("out".to_owned()), Just("game.zip".to_owned()),
        Just("res://".to_owned()), Just(String::new()), Just("a".repeat(255)), Just("\u{ff0e}\u{ff0e}".to_owned()), "[a-z.]{1,8}",
    ]
}

proptest! {
    #![proptest_config(fuzzing::config())]

    /// Nothing Godot prints makes these panic, and what they take out of it is well formed.
    #[test]
    fn fuzz_godot_output_is_read_without_panics(text in printed()) {
        if let Some(v) = template_version(&text) {
            prop_assert!(v.split('.').count() >= 2 && v.chars().next().is_some_and(|c| c.is_ascii_digit()), "{}", v);
        }
        for line in text.lines() {
            if let Some((task, percent, done, _)) = parse_progress(line) {
                prop_assert!(percent <= 100 && (!done || percent == 100) && (done || !task.contains('\n')));
            }
            prop_assert!(!plain(line).contains('\r'));
        }
        let _ = failure_reason(&text);
    }

    /// A listing passes only when every name is a plain file under templates/, version.txt among them.
    #[test]
    fn fuzz_archive_listing_names_only_flat_files(names in prop::collection::vec(prop_oneof![
        Just("templates/".to_owned()), Just("templates/version.txt".to_owned()), Just("templates/..".to_owned()), Just("templates/../x".to_owned()),
        Just("/templates/x".to_owned()), Just("templates/a\\b".to_owned()), Just("templates/ok.zip".to_owned()), Just("templates/\u{ff0e}\u{ff0e}".to_owned()),
        "templates/.{0,8}", ".{0,10}",
    ], 0..8), crlf in any::<bool>()) {
        let listing = names.join(if crlf { "\r\n" } else { "\n" });
        if let Ok(files) = archive_files(&listing) {
            prop_assert!(files.iter().any(|f| f == "version.txt"));
            for f in &files {
                prop_assert!(!f.is_empty() && f != "." && f != ".." && !f.contains(['/', '\\']), "{:?}", f);
            }
        }
    }

    /// A planned build is an absolute file path with a name; a pack ends in .pck or .zip.
    #[test]
    fn fuzz_planned_paths_are_files(preset in ".{0,10}", parts in prop::collection::vec(path_piece(), 0..5), lead in prop::sample::select(&["", "/", "res://", "./"][..]), mode in prop::sample::select(&[Mode::Release, Mode::Debug, Mode::Pack][..])) {
        let dir = tempfile::tempdir().unwrap();
        let path = format!("{lead}{}", parts.join("/"));
        std::fs::write(dir.path().join(export_presets::FILE), format!("[preset.0]\nname={}\nplatform=\"Linux\"\nexport_path={}\n", export_presets::quote(&preset), export_presets::quote(&path))).unwrap();
        let jobs = [Job { preset: preset.clone(), mode, path: None }];
        if let Ok(planned) = plan(dir.path(), &jobs) {
            let out = Path::new(&planned[0].path);
            prop_assert!(out.is_absolute() && out.file_name().is_some(), "{:?}", out);
            if mode == Mode::Pack {
                prop_assert!(out.extension().is_some_and(|e| e == "pck" || e == "zip"), "{:?}", out);
            }
        }
    }

    /// The build folder's markers (`.gdignore`, `.gitignore`) only ever go inside the project.
    #[test]
    fn fuzz_build_markers_stay_inside_the_project(parts in prop::collection::vec(path_piece(), 1..6)) {
        let base = tempfile::tempdir().unwrap();
        let project = base.path().join("game");
        std::fs::create_dir_all(project.join("build")).unwrap();
        // Folders are really made: never above the test's own temporary folder.
        let mut depth = 1i32;
        for part in parts.iter().flat_map(|p| p.split('/')) {
            depth += match part {
                ".." => -1,
                "" | "." => 0,
                _ => 1,
            };
            if depth < 0 {
                return Ok(());
            }
        }
        let output = project.join(parts.join("/")).join("x.zip");
        let _ = prepare_folder(&project, &output);
        let root = project.canonicalize().unwrap();
        let mut todo = vec![base.path().to_path_buf()];
        while let Some(folder) = todo.pop() {
            for entry in std::fs::read_dir(&folder).unwrap().flatten() {
                let path = entry.path();
                if path.is_dir() {
                    todo.push(path);
                } else if MARKERS.iter().any(|m| path.file_name().is_some_and(|n| n == *m)) {
                    prop_assert!(path.canonicalize().unwrap().starts_with(&root), "{:?} for {:?}", path, output);
                }
            }
        }
    }
}
