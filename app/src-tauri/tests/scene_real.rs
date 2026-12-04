//! The scene view against a real, hidden Godot, on a tiny project in a temporary folder.
//!
//! Runs with the other tests and only when Joinery's own editor build is found (the one
//! that can stay hidden): otherwise skipped, with the reason. The editor runs with
//! `JOINERY_BACKGROUND=1` and `--audio-driver Dummy`, its window off every screen.
//!
//! What it checks end to end: a scene opens and is drawn (a real JPEG), a placed scene
//! is picked as one node from the picture, a handle drag moves it in Godot, Godot's own
//! text for the new place goes into the file through the careful writer (one line
//! changes), and Godot reads the saved file back to the same place.

use std::path::{Path, PathBuf};
use std::time::Duration;

use joinery_app_lib::scene_tscn;
use joinery_app_lib::scene_view::{self, apply_edits, NodeEdit};
use serde_json::{json, Value};

const YARD: &str = r#"[gd_scene format=3]

[ext_resource type="PackedScene" path="res://prop.tscn" id="1_prop"]

[sub_resource type="BoxMesh" id="BoxMesh_floor"]
size = Vector3(8, 0.2, 8)

[sub_resource type="BoxMesh" id="BoxMesh_crate"]

[node name="Yard" type="Node3D"]

[node name="Sun" type="DirectionalLight3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 0.5, 0.8660254, 0, -0.8660254, 0.5, 0, 4, 0)

[node name="Floor" type="MeshInstance3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, -0.1, 0)
mesh = SubResource("BoxMesh_floor")

[node name="Rooms" type="Node3D" parent="."]

[node name="Prop" parent="Rooms" instance=ExtResource("1_prop")]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -2, 0, 1)

[node name="Crate" type="MeshInstance3D" parent="Rooms"]
mesh = SubResource("BoxMesh_crate")
"#;

const PROP: &str = r#"[gd_scene format=3]

[ext_resource type="Script" path="res://prop.gd" id="1_script"]

[sub_resource type="CylinderMesh" id="CylinderMesh_body"]
top_radius = 0.4
bottom_radius = 0.4
height = 1.2

[node name="Prop" type="StaticBody3D"]
script = ExtResource("1_script")

[node name="Body" type="MeshInstance3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.6, 0)
mesh = SubResource("CylinderMesh_body")
"#;

/// Game code: when it runs, the prop hides its body.
const PROP_SCRIPT: &str = "extends StaticBody3D\n\n\nfunc _ready() -> void:\n\t$Body.visible = false\n";

const MENU: &str = r#"[gd_scene format=3]

[node name="Menu" type="Control"]
layout_mode = 3
anchors_preset = 15
anchor_right = 1.0
anchor_bottom = 1.0

[node name="Back" type="ColorRect" parent="."]
layout_mode = 0
offset_right = 320.0
offset_bottom = 180.0
color = Color(0.2, 0.4, 0.6, 1)

[node name="Title" type="Label" parent="."]
layout_mode = 0
offset_left = 20.0
offset_top = 20.0
offset_right = 220.0
offset_bottom = 60.0
text = "Tiny"
"#;

/// A level: a few crates on a ground far bigger than where anything is.
const WIDE: &str = r#"[gd_scene format=3]

[sub_resource type="BoxMesh" id="BoxMesh_ground"]
size = Vector3(400, 0.2, 400)

[sub_resource type="BoxMesh" id="BoxMesh_crate"]

[node name="Wide" type="Node3D"]

[node name="Sun" type="DirectionalLight3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 0.5, 0.8660254, 0, -0.8660254, 0.5, 0, 4, 0)

[node name="Ground" type="MeshInstance3D" parent="."]
mesh = SubResource("BoxMesh_ground")

[node name="A" type="MeshInstance3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -3, 0.5, -2)
mesh = SubResource("BoxMesh_crate")

[node name="B" type="MeshInstance3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 3, 0.5, 2)
mesh = SubResource("BoxMesh_crate")

[node name="C" type="MeshInstance3D" parent="."]
transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 0)
mesh = SubResource("BoxMesh_crate")
"#;

/// A 2D scene: a pond and a lily pad on it.
const POND: &str = r#"[gd_scene format=3]

[node name="Pond" type="Node2D"]

[node name="Water" type="Polygon2D" parent="."]
color = Color(0.2, 0.45, 0.7, 1)
polygon = PackedVector2Array(0, 0, 400, 0, 400, 240, 0, 240)

[node name="Lily" type="Polygon2D" parent="."]
position = Vector2(250, 120)
color = Color(0.3, 0.7, 0.3, 1)
polygon = PackedVector2Array(-30, -20, 30, -20, 30, 20, -30, 20)
"#;

fn tiny_project(dir: &Path) -> PathBuf {
    let p = dir.join("tiny");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(
        p.join("project.godot"),
        "config_version=5\n\n[application]\n\nconfig/name=\"Tiny\"\nrun/main_scene=\"res://yard.tscn\"\nconfig/features=PackedStringArray(\"4.7\")\n\n[display]\n\nwindow/size/viewport_width=320\nwindow/size/viewport_height=180\n",
    )
    .unwrap();
    std::fs::write(p.join("yard.tscn"), YARD).unwrap();
    std::fs::write(p.join("prop.tscn"), PROP).unwrap();
    std::fs::write(p.join("prop.gd"), PROP_SCRIPT).unwrap();
    std::fs::write(p.join("menu.tscn"), MENU).unwrap();
    std::fs::write(p.join("wide.tscn"), WIDE).unwrap();
    std::fs::write(p.join("pond.tscn"), POND).unwrap();
    p.canonicalize().unwrap()
}

/// Keep a picture for the design notes when JOINERY_SCENE_SHOTS names a folder.
fn shot(name: &str, picture: &[u8]) {
    if let Some(dir) = std::env::var_os("JOINERY_SCENE_SHOTS") {
        let _ = std::fs::create_dir_all(&dir);
        let _ = std::fs::write(Path::new(&dir).join(format!("{name}.jpg")), picture);
    }
}

fn floats(value: &Value) -> Vec<f64> {
    value.as_array().map(|a| a.iter().filter_map(Value::as_f64).collect()).unwrap_or_default()
}

fn near(a: f64, b: f64) -> bool {
    (a - b).abs() < 1e-3
}

#[test]
fn a_scene_is_drawn_picked_moved_and_saved_by_a_hidden_godot() {
    let cache = tempfile::tempdir().unwrap();
    // The renderer's script and the scripts-running HOME go to a folder of the test's own.
    std::env::set_var("JOINERY_APP_CACHE", cache.path());
    let dir = tempfile::tempdir().unwrap();
    let project = tiny_project(dir.path());
    let renderer = scene_view::renderer_for(&project);
    if !renderer.available {
        eprintln!("skipped: no Joinery editor build to draw scenes with ({})", if renderer.editor.is_empty() { renderer.reason } else { format!("found only {}", renderer.editor) });
        return;
    }
    eprintln!("editor: {}", renderer.editor);
    let ask = |mode: &str, request: Value| scene_view::ask(&project, mode, &request);

    // What the file says, without Godot.
    let rows = scene_tscn::list(&project);
    let kinds: Vec<(&str, &str)> = rows.iter().map(|r| (r.path.as_str(), r.kind.as_str())).collect();
    assert_eq!(kinds, [("menu.tscn", "ui"), ("pond.tscn", "2d"), ("prop.tscn", "object"), ("wide.tscn", "level"), ("yard.tscn", "level")]);

    // Open: Godot agrees on what it is, and the prop's script was taken off (as saved).
    let started = std::time::Instant::now();
    let (opened, _) = ask("saved", json!({"op": "open", "scene": "res://yard.tscn", "slot": "main"})).expect("the scene opens");
    eprintln!("first open, with the process start: {} ms", started.elapsed().as_millis());
    assert_eq!(opened["kind"], "3d");
    assert_eq!(opened["scripts_stripped"], 1);
    assert_eq!(opened["visuals"], 3, "floor, crate and the prop's body: {opened}");

    // A frame is a real picture of the asked size, and not one flat colour.
    let view = json!({"op": "frame", "w": 320, "h": 200, "yaw": 30, "pitch": -35, "select": "Rooms/Prop", "space": "world"});
    let started = std::time::Instant::now();
    let (head, picture) = ask("saved", view.clone()).expect("a frame");
    eprintln!("first frame: {} ms, {} bytes", started.elapsed().as_millis(), picture.len());
    assert_eq!(&picture[..3], &[0xFF, 0xD8, 0xFF], "a JPEG");
    let image = image::load_from_memory(&picture).expect("the JPEG decodes").to_rgb8();
    assert_eq!((image.width(), image.height()), (320, 200));
    let first = image.get_pixel(0, 0).0;
    assert!(image.pixels().any(|p| p.0.iter().zip(first).any(|(a, b)| a.abs_diff(b) > 24)), "something was drawn");
    assert!(head["metres_per_px"].as_f64().unwrap() > 0.0 && floats(&head["right"]).len() == 3);

    // The picked node's rectangle and its handles are in the picture.
    let rect = floats(&head["select"]);
    assert_eq!(rect.len(), 4, "the prop is in view: {head}");
    let gizmo = &head["gizmo"];
    assert_eq!(gizmo["visible"], true);
    assert_eq!(gizmo["tips"].as_array().unwrap().len(), 3);

    // A click on the prop's body picks the placed scene as one node.
    let mut pick = view.clone();
    pick["op"] = json!("pick");
    pick["x"] = json!(rect[0] + rect[2] / 2.0);
    pick["y"] = json!(rect[1] + rect[3] / 2.0);
    let (picked, _) = ask("saved", pick.clone()).unwrap();
    assert_eq!((picked["node"].as_str(), picked["inner"].as_str()), (Some("Rooms/Prop"), Some("Rooms/Prop/Body")));
    // A click on the sky picks nothing.
    pick["x"] = json!(2);
    pick["y"] = json!(2);
    assert_eq!(ask("saved", pick).unwrap().0["node"], "");

    // Godot's text for a node's place is the file's own line, to the byte.
    let (at, _) = ask("saved", json!({"op": "get", "node": "Rooms/Prop"})).unwrap();
    assert_eq!(at["props"]["transform"], "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -2, 0, 1)");
    assert_eq!(at["owned"], true);
    assert_eq!(ask("saved", json!({"op": "get", "node": "Sun"})).unwrap().0["props"]["transform"], "Transform3D(1, 0, 0, 0, 0.5, 0.8660254, 0, -0.8660254, 0.5, 0, 4, 0)");
    // The crate sits at the origin: no line in the file, and none wanted.
    assert_eq!(ask("saved", json!({"op": "get", "node": "Rooms/Crate"})).unwrap().0["props"]["transform"], Value::Null);
    // A node inside the placed scene isn't this scene's own.
    assert_eq!(ask("saved", json!({"op": "get", "node": "Rooms/Prop/Body"})).unwrap().0["owned"], false);

    // Drag the X handle 1.5 m, snapped to half metres, then turn 40° about Y snapped to 15°.
    let start = at["transform"].clone();
    let (moved, _) = ask("saved", json!({"op": "drag", "node": "Rooms/Prop", "start": start, "kind": "move", "axis": 0, "space": "world", "amount": 1.37, "snap": 0.5})).unwrap();
    assert!(near(floats(&moved["position"])[0], -0.5), "{moved}");
    let (turned, _) = ask("saved", json!({"op": "drag", "node": "Rooms/Prop", "start": moved["transform"], "kind": "turn", "axis": 1, "space": "world", "amount": 40f64.to_radians(), "snap": 15})).unwrap();
    assert!(near(floats(&turned["rotation"])[1], 45.0), "{turned}");
    assert!(near(floats(&turned["position"])[0], -0.5) && near(floats(&turned["position"])[2], 1.0));
    // Size along its own Y, then typed numbers put it somewhere exact.
    let (sized, _) = ask("saved", json!({"op": "drag", "node": "Rooms/Prop", "start": turned["transform"], "kind": "size", "axis": 1, "amount": 2.0})).unwrap();
    assert!(near(floats(&sized["scale"])[1], 2.0) && near(floats(&sized["scale"])[0], 1.0), "{sized}");
    let (typed, _) = ask("saved", json!({"op": "set", "node": "Rooms/Prop", "position": [1.25, 0, -3], "rotation": [0, 90, 0], "scale": [1, 1, 1]})).unwrap();
    let text = typed["props"]["transform"].as_str().expect("Godot's text for the new place").to_owned();
    assert!(text.starts_with("Transform3D(") && text.ends_with(", 1.25, 0, -3)"), "{text}");

    // The frame after the move shows the prop somewhere else.
    let (after, _) = ask("saved", view.clone()).unwrap();
    assert_ne!(floats(&after["select"]), rect);

    // Saved through the careful writer: one line of the file changes, the crate gains one.
    let edits = vec![
        NodeEdit { node: "Rooms/Prop".into(), props: [("transform".to_owned(), Some(text.clone()))].into() },
        NodeEdit { node: "Rooms/Crate".into(), props: [("transform".to_owned(), Some("Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 0)".to_owned()))].into() },
    ];
    let saved = apply_edits(YARD, &edits).unwrap();
    let (before_lines, after_lines): (Vec<&str>, Vec<&str>) = (YARD.lines().collect(), saved.lines().collect());
    assert_eq!(after_lines.len(), before_lines.len() + 1);
    let changed: Vec<&&str> = after_lines.iter().filter(|l| !before_lines.contains(l)).collect();
    assert_eq!(changed, [&format!("transform = {text}").as_str(), &"transform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0.5, 0)"]);
    std::fs::write(project.join("yard.tscn"), &saved).unwrap();

    // Godot reads the saved file back to the same places: the text is valid stock scene text.
    let (again, _) = ask("saved", json!({"op": "open", "scene": "res://yard.tscn", "slot": "main", "fresh": true})).expect("the saved scene opens");
    assert_eq!(again["visuals"], 3);
    let (back, _) = ask("saved", json!({"op": "get", "node": "Rooms/Prop"})).unwrap();
    assert_eq!(back["props"]["transform"], text.as_str());
    assert!(near(floats(&back["rotation"])[1], 90.0) && near(floats(&back["position"])[0], 1.25));
    assert!(near(floats(&ask("saved", json!({"op": "get", "node": "Rooms/Crate"})).unwrap().0["position"])[1], 0.5));

    // The scene as it was before a change (the copy that change kept) opens beside it in a
    // slot of its own, drawn with the same camera: the review's "before".
    let kept = project.join(".joinery/transactions/abc123/original");
    std::fs::create_dir_all(&kept).unwrap();
    std::fs::write(kept.join("yard.tscn"), YARD).unwrap();
    let original = kept.join("yard.tscn").to_string_lossy().into_owned();
    let (was, _) = ask("saved", json!({"op": "open", "scene": original, "slot": "before"})).expect("the kept copy opens from outside res://");
    assert_eq!(was["visuals"], 3);
    assert_eq!(ask("saved", json!({"op": "get", "slot": "before", "node": "Rooms/Prop"})).unwrap().0["props"]["transform"], "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -2, 0, 1)");
    assert_eq!(ask("saved", json!({"op": "get", "slot": "main", "node": "Rooms/Prop"})).unwrap().0["props"]["transform"], text.as_str());
    let mut before_view = view.clone();
    before_view["slot"] = json!("before");
    let (before_head, before_picture) = ask("saved", before_view).unwrap();
    assert_eq!(floats(&before_head["select"]), rect, "the same camera on the scene as it was shows the prop where it was");
    assert_eq!(image::load_from_memory(&before_picture).unwrap().width(), 320);
    ask("saved", json!({"op": "close", "slot": "before"})).unwrap();

    // A second scene in a slot of its own (the picker's thumbnail) leaves the open one alone.
    let (thumb, _) = ask("saved", json!({"op": "open", "scene": "res://prop.tscn", "slot": "thumb"})).unwrap();
    assert_eq!((thumb["kind"].as_str(), thumb["visuals"].as_u64()), (Some("3d"), Some(1)));
    assert_eq!(thumb["added"]["light"], true, "an object scene gets a light to be seen by");
    let (_, small) = ask("saved", json!({"op": "frame", "slot": "thumb", "w": 160, "h": 100})).unwrap();
    assert_eq!(image::load_from_memory(&small).unwrap().width(), 160);
    ask("saved", json!({"op": "close", "slot": "thumb"})).unwrap();
    assert!(ask("saved", json!({"op": "frame", "slot": "thumb"})).is_err(), "a closed slot has no scene");
    assert_eq!(ask("saved", json!({"op": "get", "node": "Rooms/Prop"})).unwrap().0["props"]["transform"], text.as_str());

    // A UI scene is drawn flat at the project's own size, and its label is picked by its rectangle.
    let (menu, _) = ask("saved", json!({"op": "open", "scene": "res://menu.tscn", "slot": "main"})).unwrap();
    assert_eq!((menu["kind"].as_str(), floats(&menu["ui_size"])), (Some("ui"), vec![320.0, 180.0]));
    let (flat, flat_picture) = ask("saved", json!({"op": "frame", "w": 999, "h": 999, "fmt": "png"})).unwrap();
    assert_eq!((flat["w"].as_u64(), flat["h"].as_u64()), (Some(320), Some(180)));
    let flat_image = image::load_from_memory(&flat_picture).unwrap().to_rgb8();
    let blue = flat_image.get_pixel(300, 160).0;
    assert!(blue[2] > blue[0] + 40, "the ColorRect's blue is in the picture: {blue:?}");
    assert_eq!(ask("saved", json!({"op": "pick", "x": 40, "y": 40})).unwrap().0["node"], "Title");
    assert_eq!(ask("saved", json!({"op": "pick", "x": 300, "y": 160})).unwrap().0["node"], "Back");

    // A level frames the middle of what it places, not its 400 m ground; framed as one
    // object, the same scene is all ground.
    let (level, _) = ask("saved", scene_view::open_request("res://wide.tscn", "main", false, scene_view::framing("level"))).unwrap();
    let (framed, whole) = (floats(&level["bounds"]), floats(&level["whole"]));
    assert!(near(whole[3], 400.0), "{level}");
    assert!(framed[3] < 10.0 && framed[3] > 6.0 && framed[5] < 8.0, "the crates, not the ground: {framed:?}");
    shot("level", &ask("saved", json!({"op": "frame", "w": 480, "h": 300})).unwrap().1);
    let (object, _) = ask("saved", scene_view::open_request("res://wide.tscn", "main", true, scene_view::framing("object"))).unwrap();
    assert!(near(floats(&object["bounds"])[3], 400.0), "{object}");

    // A 2D scene is drawn by its canvas and picked by what covers the point.
    let (pond, _) = ask("saved", json!({"op": "open", "scene": "res://pond.tscn", "slot": "main"})).unwrap();
    assert_eq!((pond["kind"].as_str(), pond["visuals"].as_u64()), (Some("2d"), Some(2)), "{pond}");
    let (flat_head, flat_picture) = ask("saved", json!({"op": "frame", "w": 400, "h": 300, "select": "Lily"})).unwrap();
    shot("2d", &flat_picture);
    let lily = floats(&flat_head["select"]);
    assert_eq!(lily.len(), 4, "{flat_head}");
    assert!(flat_head["units_per_px"].as_f64().unwrap() > 0.0);
    let pond_image = image::load_from_memory(&flat_picture).unwrap().to_rgb8();
    let green = pond_image.get_pixel((lily[0] + lily[2] / 2.0) as u32, (lily[1] + lily[3] / 2.0) as u32).0;
    assert!(green[1] > green[0] + 40 && green[1] > green[2], "the lily pad is green where its rectangle says: {green:?}");
    let at = |x: f64, y: f64| ask("saved", json!({"op": "pick", "w": 400, "h": 300, "x": x, "y": y})).unwrap().0["node"].as_str().unwrap().to_owned();
    assert_eq!(at(lily[0] + lily[2] / 2.0, lily[1] + lily[3] / 2.0), "Lily");
    assert_eq!(at(lily[0] - 20.0, lily[1] + lily[3] / 2.0), "Water");
    // Its place is Godot's own text for the file.
    let (place, _) = ask("saved", json!({"op": "get", "node": "Lily"})).unwrap();
    assert_eq!((place["dim"].as_str(), place["props"]["position"].as_str()), (Some("2d"), Some("Vector2(250, 120)")));
    // Its handles: an X and a Y arm from where it is.
    let pond_gizmo = &flat_head["gizmo"];
    assert_eq!((pond_gizmo["visible"].as_bool(), pond_gizmo["tips"].as_array().map(Vec::len)), (Some(true), Some(2)), "{flat_head}");
    // Moved 10 px along X snapped to 8, turned 0.5 rad snapped to 15°, then twice the size.
    let (slid, _) = ask("saved", json!({"op": "drag", "node": "Lily", "start": place["transform"], "kind": "move", "axis": 0, "amount": 10.0, "snap": 8})).unwrap();
    assert_eq!(slid["props"]["position"], "Vector2(258, 120)", "{slid}");
    let (spun, _) = ask("saved", json!({"op": "drag", "node": "Lily", "start": slid["transform"], "kind": "turn", "axis": 2, "amount": 0.5, "snap": 15})).unwrap();
    assert!(near(floats(&spun["rotation"])[0], 30.0), "{spun}");
    let (grown, _) = ask("saved", json!({"op": "drag", "node": "Lily", "start": spun["transform"], "kind": "size", "axis": 3, "amount": 2.0})).unwrap();
    assert_eq!(grown["props"]["scale"], "Vector2(2, 2)", "{grown}");
    assert_eq!(grown["props"]["position"], "Vector2(258, 120)");
    // Back to where it began, from its six numbers (an undo).
    let (back_2d, _) = ask("saved", json!({"op": "set", "node": "Lily", "transform": place["transform"]})).unwrap();
    assert_eq!((back_2d["props"]["scale"].clone(), back_2d["props"]["rotation"].clone(), back_2d["props"]["position"].clone()), (Value::Null, Value::Null, json!("Vector2(250, 120)")));

    // With scripts running the prop's own script hides its body; as saved it never ran.
    let (ran, _) = ask("run", json!({"op": "open", "scene": "res://prop.tscn", "slot": "main"})).expect("the scripts-running renderer opens the scene");
    assert_eq!((ran["scripts_stripped"].as_u64(), ran["visuals"].as_u64()), (Some(0), Some(0)), "{ran}");
    assert_eq!(scene_view::running(), 2);

    // A scene that isn't there is refused in Godot's words; the renderer stays up.
    let missing = ask("saved", json!({"op": "open", "scene": "res://nope.tscn"})).unwrap_err();
    assert_eq!(missing.to_string(), "Godot couldn't load this scene.");
    assert!(ask("saved", json!({"op": "ping"})).is_ok());

    // Nothing held: a sweep stops both, and the next ask starts a new one.
    assert_eq!(scene_view::sweep(Duration::from_secs(3600), None), 0, "not idle yet");
    assert_eq!(scene_view::sweep(Duration::ZERO, Some(&project)), 2);
    assert_eq!(scene_view::running(), 0);
    assert_eq!(ask("saved", json!({"op": "ping"})).unwrap().0["mode"], "saved");
    assert_eq!(scene_view::stop_all(), 1);
}

/// A move by hand goes through `joinery edit save`: an accepted change of the user's own,
/// on the Timeline in the scene view's words, that reverts to the file to the byte. Needs
/// the Python side: runs when JOINERY_REPO names a Joinery checkout, skipped otherwise.
#[tokio::test(flavor = "multi_thread")]
async fn a_move_by_hand_is_saved_as_the_users_own_change() {
    if std::env::var_os("JOINERY_REPO").is_none() {
        eprintln!("skipped: set JOINERY_REPO to a Joinery checkout to save through its CLI");
        return;
    }
    let dir = tempfile::tempdir().unwrap();
    let project = tiny_project(dir.path());
    std::fs::write(project.join("joinery.lock"), "{}\n").unwrap();
    let p = project.to_string_lossy().into_owned();
    let base = joinery_app_lib::files::sha256_hex(YARD.as_bytes());
    let moved = "Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, -0.5, 0, 1)".to_owned();
    let edits = vec![NodeEdit { node: "Rooms/Prop".into(), props: [("transform".to_owned(), Some(moved.clone()))].into() }];
    let saved = scene_view::scene_save(p.clone(), "yard.tscn".into(), base.clone(), edits.clone(), Some("Moved Prop along X".into())).await.expect("saved");
    assert_eq!(saved["summary"], "You moved Prop along X in yard.tscn", "{saved}");
    assert_eq!(saved["state"], "accepted");
    let text = std::fs::read_to_string(project.join("yard.tscn")).unwrap();
    assert_eq!(text, apply_edits(YARD, &edits).unwrap());
    // Saved against the file as it was read: a second save on the old hash is a conflict, and writes nothing.
    let again = scene_view::scene_save(p.clone(), "yard.tscn".into(), base, edits, None).await.unwrap();
    assert_eq!(again["conflict"], true);
    assert_eq!(std::fs::read_to_string(project.join("yard.tscn")).unwrap(), text);
    // On the Timeline, and the Timeline's revert puts the file back to the byte.
    let id = saved["transaction_id"].as_str().unwrap().to_owned();
    let list = joinery_app_lib::commands::list_transactions(p.clone()).await.unwrap();
    let entry = list["transactions"].as_array().unwrap().iter().find(|t| t["id"] == id.as_str()).cloned().expect("on the Timeline");
    assert_eq!((entry["state"].as_str(), entry["summary"].as_str()), (Some("accepted"), Some("You moved Prop along X in yard.tscn")));
    joinery_app_lib::commands::revert_change(p, id).await.expect("reverted");
    assert_eq!(std::fs::read_to_string(project.join("yard.tscn")).unwrap(), YARD);
}
