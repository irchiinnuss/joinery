//! Test-only helpers for the property tests that feed random and mutated text to the
//! parsers of user files (export presets, scenes, diffs, paths).
//!
//! Seeds are the small files below, plus any files in `$JOINERY_FUZZ_SEEDS` (a folder
//! of copies of real `.cfg` / `.tscn` files; never a project itself). The number of
//! cases is proptest's: `PROPTEST_CASES=20000 cargo test -p joinery-app fuzz`.

use std::path::Path;

use proptest::prelude::*;
use proptest::test_runner::Config;

/// The config every harness runs with: proptest's case count (PROPTEST_CASES), no
/// regression files written into the source tree.
pub fn config() -> Config {
    Config { failure_persistence: None, ..Config::default() }
}

/// Copies of real files with `ext` from `$JOINERY_FUZZ_SEEDS`, if it is set.
pub fn seeds_from_env(ext: &str) -> Vec<String> {
    let Some(dir) = std::env::var_os("JOINERY_FUZZ_SEEDS") else { return Vec::new() };
    let mut out = Vec::new();
    let mut todo = vec![Path::new(&dir).to_path_buf()];
    while let Some(folder) = todo.pop() {
        let Ok(entries) = std::fs::read_dir(&folder) else { continue };
        for entry in entries.flatten() {
            let path = entry.path();
            if path.is_dir() {
                todo.push(path);
            } else if path.extension().is_some_and(|e| e == ext) {
                if let Ok(text) = std::fs::read_to_string(&path) {
                    out.push(text);
                }
            }
        }
    }
    out.sort();
    out
}

/// Text pieces that matter to Godot's config and scene formats.
const TOKENS: &[&str] = &[
    "\"", "\\", "\\\"", "\\\\", "\\u00e9", "\\u", "\n", "\r\n", "\r", "[", "]", "{", "}", "(", ")", "=", " = ", ";", ",", "\t", " ", "\0",
    "[preset.0]\n", "[preset.1]\n", "[preset.0.options]\n", "[preset.4294967295]\n", "[preset.4294967294]\n", "[preset.01]\n",
    "name=\"A\"\n", "name=\"B\"\n", "platform=\"Linux\"\n", "runnable=true\n", "\"quoted key\"=1\n", "key=", "PackedStringArray(\"a\", \"b\")",
    "PackedStringArray(", "Vector2(1, 2)", "&\"sn\"", "^\"np\"", "é", "\u{feff}", "\u{2028}", "\u{1f600}", "\u{301}", "ﬁ",
    "[node name=\"N\" type=\"Node3D\" parent=\".\"]\n", "[node name=\"Root\" type=\"Node3D\"]\n", "[ext_resource type=\"PackedScene\" path=\"res://a.tscn\" id=\"1\"]\n",
    "instance=ExtResource(\"1\")", "transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0)\n", "[sub_resource type=\"BoxShape3D\" id=\"b\"]\n",
    "[gd_scene format=3]\n", "parent=\"", "script = ExtResource(\"1\")\n",
];

/// One change to a seed text. Positions are taken modulo the text's length and moved to a char boundary.
#[derive(Debug, Clone)]
pub enum Mutation {
    Insert(usize, String),
    Delete(usize, usize),
    /// Copy `len` bytes at `from` to `to` (duplicate sections and keys).
    Duplicate(usize, usize, usize),
    Truncate(usize),
    /// Swap every `\n` for `\r\n`.
    Crlf,
}

fn piece() -> impl Strategy<Value = String> {
    prop_oneof![
        4 => prop::sample::select(TOKENS).prop_map(str::to_owned),
        2 => any::<char>().prop_map(String::from),
        1 => "[a-z_/.]{1,12}",
        1 => prop::collection::vec(any::<char>(), 0..16).prop_map(|c| c.into_iter().collect()),
        // A huge value.
        1 => (prop::sample::select(&["a", "\"", "[", "\\"][..]), 1000usize..20_000).prop_map(|(s, n)| s.repeat(n)),
    ]
}

pub fn mutation() -> impl Strategy<Value = Mutation> {
    prop_oneof![
        6 => (any::<usize>(), piece()).prop_map(|(at, s)| Mutation::Insert(at, s)),
        2 => (any::<usize>(), 0usize..64).prop_map(|(at, n)| Mutation::Delete(at, n)),
        2 => (any::<usize>(), 1usize..400, any::<usize>()).prop_map(|(from, n, to)| Mutation::Duplicate(from, n, to)),
        1 => any::<usize>().prop_map(Mutation::Truncate),
        1 => Just(Mutation::Crlf),
    ]
}

fn boundary(text: &str, at: usize) -> usize {
    if text.is_empty() {
        return 0;
    }
    let mut i = at % (text.len() + 1);
    while !text.is_char_boundary(i) {
        i -= 1;
    }
    i
}

pub fn mutate(seed: &str, mutations: &[Mutation]) -> String {
    let mut text = seed.to_owned();
    for m in mutations {
        match m {
            Mutation::Insert(at, s) => {
                let at = boundary(&text, *at);
                text.insert_str(at, s);
            }
            Mutation::Delete(at, n) => {
                let a = boundary(&text, *at);
                let b = boundary(&text, a.saturating_add(*n).min(text.len()));
                if b > a {
                    text.replace_range(a..b, "");
                }
            }
            Mutation::Duplicate(from, n, to) => {
                let a = boundary(&text, *from);
                let b = boundary(&text, a.saturating_add(*n).min(text.len()));
                let copy = text[a.min(b)..b].to_owned();
                let to = boundary(&text, *to);
                text.insert_str(to, &copy);
            }
            Mutation::Truncate(at) => {
                let at = boundary(&text, *at);
                text.truncate(at);
            }
            Mutation::Crlf => text = text.replace("\r\n", "\n").replace('\n', "\r\n"),
        }
    }
    text
}

/// A seed from `seeds` with some mutations, or wholly random text.
pub fn text(seeds: Vec<String>) -> impl Strategy<Value = String> {
    let n = seeds.len();
    prop_oneof![
        8 => (0..n, prop::collection::vec(mutation(), 0..8)).prop_map(move |(i, m)| mutate(&seeds[i], &m)),
        1 => prop::collection::vec(piece(), 0..24).prop_map(|p| p.concat()),
        1 => any::<String>(),
    ]
}
