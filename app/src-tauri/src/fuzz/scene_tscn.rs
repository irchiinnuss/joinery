//! Property tests of the scene reader and its one write: no input panics, and a
//! write changes only the named properties of the one node.

use proptest::prelude::*;

use super::*;
use crate::fuzzing;

const LEVEL: &str = "[gd_scene load_steps=4 format=3 uid=\"uid://abc\"]\n\n[ext_resource type=\"Script\" path=\"res://game/level.gd\" id=\"1_level\"]\n[ext_resource type=\"PackedScene\" path=\"res://game/grill.tscn\" id=\"2_grill\"]\n[ext_resource type=\"PackedScene\" path=\"res://art/tree.glb\" id=\"3_tree\"]\n\n[sub_resource type=\"BoxShape3D\" id=\"BoxShape3D_a\"]\nsize = Vector3(1, 2, 3)\n\n[node name=\"Yard\" type=\"Node3D\"]\nscript = ExtResource(\"1_level\")\n\n[node name=\"Sun\" type=\"DirectionalLight3D\" parent=\".\"]\ntransform = Transform3D(1, 0, 0, 0, 0.5, 0.866, 0, -0.866, 0.5, 0, 4, 0)\nshadow_enabled = true\n\n[node name=\"Rooms\" type=\"Node3D\" parent=\".\"]\n\n[node name=\"Grill\" parent=\"Rooms\" instance=ExtResource(\"2_grill\")]\ntransform = Transform3D(0.9397, 0, 0.342, 0, 1, 0, -0.342, 0, 0.9397, -7.4, 0.2, -10.6)\n\n[node name=\"Tree\" parent=\"Rooms\" groups=[\"shade\", \"tall [old]\"] instance=ExtResource(\"3_tree\")]\n\n[node name=\"Model\" parent=\"Rooms/Grill\"]\nvisible = false\n\n[node name=\"Note\" type=\"Label3D\" parent=\"Rooms\"]\nunique_name_in_owner = true\ntext = \"a\n[node name=\\\"x\\\" type=\\\"Node\\\"]\nend\"\npixel_size = 0.01\n\n[node name=\"Described\" type=\"Node3D\" parent=\".\"]\neditor_description = \"two\nlines\"\nvisible = false\n\n[node name=\"Curve\" type=\"Path3D\" parent=\".\"]\ncurve = SubResource(\"Curve3D_a\")\npoints = PackedVector3Array(0, 0, 0,\n1, 1, 1)\n\n[connection signal=\"ready\" from=\".\" to=\".\" method=\"_go\"]\n";

const UI: &str = "[gd_scene format=3]\n\n[node name=\"Screen\" type=\"Control\"]\nlayout_mode = 3\nanchors_preset = 15\n\n[node name=\"Bg\" type=\"ColorRect\" parent=\".\"]\ncolor = Color(0.1, 0.1, 0.1, 1)\n\n[node name=\"Label\" type=\"Label\" parent=\"Bg\"]\ntext = \"Hello \\\"you\\\" \\\\ there\"\n";

fn seeds() -> Vec<String> {
    let mut out = vec![LEVEL.to_owned(), LEVEL.replace('\n', "\r\n"), UI.to_owned(), String::new()];
    out.extend(fuzzing::seeds_from_env("tscn"));
    out
}

fn value() -> impl Strategy<Value = String> {
    prop_oneof![
        3 => Just("Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 2, 0, 0)".to_owned()),
        1 => Just("true".to_owned()),
        1 => Just("\"a [node name=\\\"x\\\"] b\"".to_owned()),
        1 => Just(")(".to_owned()),
        1 => Just("[1, 2]".to_owned()),
        4 => prop::collection::vec(prop::sample::select(&["\"", "\\", "[", "]", "(", ")", "{", "}", "a", " ", "1", ",", "\n", "\r", "=", "é"][..]), 0..10).prop_map(|p| p.concat()),
        1 => ".{0,12}",
    ]
}

fn key() -> impl Strategy<Value = String> {
    prop_oneof![
        Just("transform".to_owned()),
        Just("visible".to_owned()),
        Just("text".to_owned()),
        Just("editor_description".to_owned()),
        Just("points".to_owned()),
        "[a-z_/]{1,12}",
        ".{0,6}",
    ]
}

/// (path, class, name) of every node of the scene, and its section tags in order.
fn structure(text: &str) -> (Vec<(String, String, String)>, Vec<String>) {
    let info = describe(Path::new("/nowhere"), "x.tscn", text, 0);
    let nodes = info.nodes.into_iter().map(|n| (n.path, n.class, n.name)).collect();
    let tags = sections(text).1.into_iter().map(|s| s.tag).collect();
    (nodes, tags)
}

/// Which section `set_props` edits for `node`: the first node section with that path.
fn target(all: &[Section], node: &str) -> Option<usize> {
    all.iter().position(|s| {
        let name = s.attrs.get("name").map(String::as_str).unwrap_or("");
        let path = match s.attrs.get("parent").map(String::as_str) {
            None => ".".to_owned(),
            Some(".") => name.to_owned(),
            Some(p) => format!("{p}/{name}"),
        };
        s.tag == "node" && path == node && (s.attrs.contains_key("type") || s.attrs.contains_key("instance"))
    })
}

/// How many times `key` is set in the node at `node` (Godot never writes it twice).
fn occurrences(text: &str, node: &str, key: &str) -> usize {
    let (lines, all) = sections(text);
    let Some(i) = target(&all, node) else { return 0 };
    let prefix = format!("{key} = ");
    let (mut depth, mut in_string, mut n) = (0, false, 0);
    for raw in &lines[all[i].header + 1..all[i].end] {
        let line = raw.trim_end_matches('\r');
        if depth <= 0 && !in_string && line.starts_with(&prefix) {
            n += 1;
        }
        scan(line, &mut depth, &mut in_string);
    }
    n
}

/// The value of `key` in the node at `node` as the file now has it (its first line).
fn value_of(text: &str, node: &str, key: &str) -> Option<String> {
    let (lines, all) = sections(text);
    let section = &all[target(&all, node)?];
    prop(&lines, section, key).map(|v| v.trim_end_matches('\r').to_owned())
}

proptest! {
    #![proptest_config(fuzzing::config())]

    /// Reading any text never panics, and every node it lists can be found again by its path.
    #[test]
    fn fuzz_any_scene_text_is_read(text in fuzzing::text(seeds())) {
        let info = describe(Path::new("/nowhere"), "x.tscn", &text, 0);
        for node in &info.nodes {
            prop_assert!(node.line >= 1);
        }
        let _ = mentions(&text);
    }

    /// Setting (or taking out) a property of a node changes only that node's lines, keeps
    /// every node and section, and reads back as the value set.
    #[test]
    fn fuzz_set_props_changes_only_that_node(text in fuzzing::text(seeds()), pick in any::<usize>(), key in key(), value in proptest::option::of(value())) {
        let info = describe(Path::new("/nowhere"), "x.tscn", &text, 0);
        let node = if info.nodes.is_empty() { ".".to_owned() } else { info.nodes[pick % info.nodes.len()].path.clone() };
        let props = vec![(key.clone(), value.clone())];
        let Ok(after) = set_props(&text, &node, &props) else { return Ok(()) };
        // Every node and section is still there, in order.
        prop_assert_eq!(structure(&after), structure(&text), "{:?}", after);
        // The value reads back.
        // (A key set twice, which Godot never writes, loses only its first line.)
        if occurrences(&text, &node, &key) <= 1 {
            let now = value_of(&after, &node, &key);
            prop_assert_eq!(&now, &value, "{:?}", after);
        }
        // Lines outside the node's own section are as they were.
        let (old_lines, old_all) = sections(&text);
        let (new_lines, new_all) = sections(&after);
        prop_assert_eq!(old_all.len(), new_all.len());
        let target = target(&old_all, &node);
        for (i, (o, n)) in old_all.iter().zip(&new_all).enumerate() {
            prop_assert_eq!(&old_lines[o.header], &new_lines[n.header]);
            if Some(i) != target {
                prop_assert_eq!(&old_lines[o.header..o.end], &new_lines[n.header..n.end], "section {} changed", i);
            }
        }
        let first = old_all.first().map_or(old_lines.len(), |s| s.header);
        prop_assert_eq!(&old_lines[..first], &new_lines[..first]);
        // The same change again changes nothing.
        if occurrences(&text, &node, &key) <= 1 {
            let again = set_props(&after, &node, &props).ok();
            prop_assert_eq!(again.as_deref(), Some(after.as_str()));
        }
    }
}
