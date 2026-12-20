//! Property tests of the presets file: read and write is lossless, a set changes only
//! its own line, and no input makes the parser or a change panic.

use proptest::prelude::*;
use serde_json::{json, Value};

use super::*;
use crate::fuzzing;

/// The shape Godot writes, with what it never writes but must survive.
const GODOT: &str = r##"[preset.0]

name="Linux Server"
platform="Linux"
runnable=true
dedicated_server=true
custom_features="dedicated_server"
export_filter="all_resources"
include_filter=""
exclude_filter="tests/*"
export_path="build/server/server.x86_64"
patches=PackedStringArray()
patch_delta_min_reduction=0.1
seed=0
script_export_mode=2

[preset.0.options]

custom_template/debug=""
binary_format/architecture="x86_64"
ssh_remote_deploy/run_script="#!/usr/bin/env bash
export DISPLAY=:0
unzip -o -q \"{temp_dir}/{archive_name}\" -d \"{temp_dir}\"
\"{temp_dir}/{exe_name}\" {cmd_args}"
ssh_remote_deploy/port="22"

[preset.1]

name="Windows Desktop"
platform="Windows Desktop"
runnable=true
export_filter="all_resources"
exclude_filter="addons/joinery/*,tests/*"
export_path="build/windows/Game.exe"
codesign/custom_options=PackedStringArray("a=b", "c")

[preset.1.options]

application/icon=""
codesign/enable=false
ssh_remote_deploy/run_script="Expand-Archive -LiteralPath '{temp_dir}\\{archive_name}' -DestinationPath '{temp_dir}'
while (Get-ScheduledTask -TaskName godot_remote_debug | ? State -eq running) { Start-Sleep -Milliseconds 100 }"
"##;

const ODD: &str = "; kept by hand\n[runnable_presets]\n\n\"Windows Desktop\"=\"Windows Desktop\"\n\n[preset.0]\nname=\"A\"\nsome_future_key={\n\"a\": [1, 2],\n\"b\": \"x]y\"\n}\n  spaced = \"v\" \n\"quoted key\" = 3\n[preset.0.options]\nx=1";

fn seeds() -> Vec<String> {
    let mut out = vec![GODOT.to_owned(), GODOT.replace('\n', "\r\n"), ODD.to_owned(), String::new()];
    out.extend(fuzzing::seeds_from_env("cfg"));
    out
}

/// (section, key, value) of one entry.
type Entry = (Option<String>, String, String);

/// Every entry as (section, key, value), in order.
fn entries(d: &Document) -> Vec<Entry> {
    let mut section = None;
    let mut out = Vec::new();
    for node in &d.nodes {
        match node {
            Node::Section { name, .. } => section = Some(name.clone()),
            Node::Entry { key, value, .. } => out.push((section.clone(), key.clone(), value.clone())),
            Node::Other(_) => {}
        }
    }
    out
}

fn headers(d: &Document) -> Vec<String> {
    d.nodes.iter().filter_map(|n| if let Node::Section { name, .. } = n { Some(name.clone()) } else { None }).collect()
}

fn node_text(d: &Document, node: &Node) -> String {
    match node {
        Node::Section { raw, .. } | Node::Other(raw) | Node::Entry { raw: Some(raw), .. } => raw.clone(),
        Node::Entry { key_text, value, raw: None, .. } => format!("{key_text}={value}{}", d.newline),
    }
}

fn value() -> impl Strategy<Value = Value> {
    prop_oneof![
        3 => fuzzing::text(vec![String::new(), "build/x.exe".into()]).prop_map(Value::String),
        1 => any::<bool>().prop_map(Value::Bool),
        1 => any::<i64>().prop_map(Value::from),
        1 => any::<u64>().prop_map(Value::from),
        1 => any::<f64>().prop_map(|f| json!(f)),
        1 => prop::collection::vec(".{0,6}", 0..4).prop_map(|v| json!(v)),
        1 => Just(json!(null)),
        1 => Just(json!({"a": 1})),
        1 => Just(json!([1, "a"])),
    ]
}

fn key() -> impl Strategy<Value = String> {
    prop_oneof![
        Just("name".to_owned()),
        Just("platform".to_owned()),
        Just("export_path".to_owned()),
        Just("runnable".to_owned()),
        "[a-z_/]{1,20}",
        ".{0,10}",
    ]
}

fn op() -> impl Strategy<Value = Op> {
    let platform = prop_oneof![prop::sample::select(PLATFORMS).prop_map(str::to_owned), ".{0,8}"];
    prop_oneof![
        (platform, proptest::option::of(".{0,12}"), proptest::option::of(".{0,12}")).prop_map(|(platform, name, export_path)| Op::Add { platform, name, export_path }),
        (0u32..4).prop_map(|index| Op::Duplicate { index }),
        prop_oneof![0u32..4, Just(u32::MAX)].prop_map(|index| Op::Remove { index }),
        (0u32..4, key(), value(), any::<bool>()).prop_map(|(index, key, value, option)| Op::Set { index, key, value, option }),
    ]
}

/// What a re-read of the file shows: the presets and every entry.
fn shown(d: &Document) -> (Vec<Preset>, Vec<Entry>) {
    (d.presets(), entries(d))
}

proptest! {
    #![proptest_config(fuzzing::config())]

    /// Any text, read and written unchanged, is the same bytes; reading it never panics.
    #[test]
    fn fuzz_read_then_write_is_the_same_bytes(text in fuzzing::text(seeds())) {
        let d = Document::parse(&text);
        prop_assert_eq!(d.render(), text.as_str());
        let _ = d.presets();
        for (_, _, v) in entries(&d) {
            if let Some(decoded) = decode(&v) {
                // What the UI shows goes back to a value that reads the same.
                if let Ok(again) = encode(&decoded) {
                    prop_assert_eq!(decode(&again), Some(decoded), "{} -> {}", v, again);
                }
            }
        }
    }

    /// Setting one key of a preset changes only that key's line (or adds one line, or its section).
    #[test]
    fn fuzz_set_changes_only_that_field(text in fuzzing::text(seeds()), pick in any::<usize>(), existing in any::<bool>(), key in key(), value in value(), option in any::<bool>()) {
        let d0 = Document::parse(&text);
        let indices = d0.preset_indices();
        if indices.is_empty() {
            // No preset: any set is refused and changes nothing.
            let mut d = d0.clone();
            let refused = d.apply(&Op::Set { index: pick as u32, key, value, option }, &Defaults::default()).is_err();
            prop_assert!(refused);
            prop_assert_eq!(d.render(), text);
            return Ok(());
        }
        let index = indices[pick % indices.len()];
        let section = if option { format!("preset.{index}.options") } else { format!("preset.{index}") };
        // An existing key of the section, or the random one.
        let key = match d0.section(&section) {
            Some(range) if existing => d0.nodes[range].iter().filter_map(|n| if let Node::Entry { key, .. } = n { Some(key.clone()) } else { None }).nth(pick % 7).unwrap_or(key),
            _ => key,
        };
        let mut d = d0.clone();
        let result = d.apply(&Op::Set { index, key: key.clone(), value: value.clone(), option }, &Defaults::default());
        let after = d.render();
        let Ok(()) = result else {
            prop_assert_eq!(after, text, "a refused change changes nothing");
            return Ok(());
        };
        let key = key.trim().to_owned();
        let written = if !option && key == "name" { quote(value.as_str().unwrap().trim()) } else { encode(&value).unwrap() };
        // What is written reads back as the value set.
        if option || key != "name" {
            prop_assert_eq!(decode(&written), Some(value.clone()), "{}", written);
        }
        // The bytes: the key's own line replaced, nothing else.
        let target = d0.section(&section).and_then(|range| range.clone().find(|i| matches!(&d0.nodes[*i], Node::Entry { key: k, .. } if *k == key)));
        if let Some(i) = target {
            let start: usize = d0.nodes[..i].iter().map(|n| node_text(&d0, n).len()).sum();
            let old = node_text(&d0, &d0.nodes[i]);
            let Node::Entry { key_text, value: was, .. } = &d0.nodes[i] else { unreachable!() };
            let expected = if *was == written { text.clone() } else { format!("{}{key_text}={written}{}{}", &text[..start], d0.newline, &text[start + old.len()..]) };
            prop_assert_eq!(&after, &expected);
        }
        // A re-read sees the new value, and every other entry and section as it was.
        let reread = Document::parse(&after);
        prop_assert_eq!(reread.get(&section, &key), Some(written.as_str()), "{:?}", after);
        let others = |d: &Document| entries(d).into_iter().filter(|(s, k, _)| !(s.as_deref() == Some(section.as_str()) && *k == key)).collect::<Vec<_>>();
        prop_assert_eq!(others(&reread), others(&d0));
        let mut want_headers = headers(&d0);
        if d0.section(&section).is_none() {
            want_headers.push(section.clone());
        }
        prop_assert_eq!(headers(&reread), want_headers);
    }

    /// Any run of changes on any file: no panic, and what the app holds is what a re-read of its text shows.
    #[test]
    fn fuzz_changes_match_a_reread(text in fuzzing::text(seeds()), ops in prop::collection::vec(op(), 1..6)) {
        let mut d = Document::parse(&text);
        let defaults = Defaults { game: "Yard Day".into() };
        for op in &ops {
            let before = d.clone();
            let count = d.presets().len();
            match d.apply(op, &defaults) {
                Err(_) => prop_assert_eq!(d.render(), before.render(), "a refused change changes nothing"),
                Ok(()) => {
                    let text = d.render();
                    prop_assert_eq!(shown(&Document::parse(&text)), shown(&d), "{:?} on {:?} gives {:?}", op, before.render(), text);
                    match op {
                        Op::Add { .. } | Op::Duplicate { .. } => prop_assert_eq!(d.presets().len(), count + 1),
                        Op::Remove { .. } => prop_assert!(d.presets().len() < count),
                        Op::Set { .. } => prop_assert_eq!(d.presets().len(), count),
                    }
                }
            }
        }
    }
}
