//! A real export of a tiny project with the Godot editor the app would use.
//!
//! Runs with the other tests, and only does what this computer can do:
//! * no Godot editor found: skipped, with the reason;
//! * always, with an editor: a pack export (`--export-pack`, the game's data
//!   alone), which needs no export templates;
//! * a release build for this computer's own platform only when its export
//!   templates are installed; otherwise skipped, naming the missing files.
//!
//! Nothing is downloaded. The editor runs headless, muted and in the background
//! (`JOINERY_BACKGROUND=1`), on a project in a temporary folder.

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use joinery_app_lib::export::{self, Event, Finished, Host, Job, Mode};
use joinery_app_lib::export_presets::{self, Document, Op};
use joinery_app_lib::{godot_bin, tools};

fn editor() -> Result<PathBuf, String> {
    let (repo, _) = tools::repo_for(None, None);
    godot_bin::choose(&repo).map(|choice| choice.path).map_err(|e| e.to_string())
}

fn tiny_project(dir: &Path) -> PathBuf {
    let p = dir.join("tiny");
    std::fs::create_dir_all(&p).unwrap();
    std::fs::write(
        p.join("project.godot"),
        "config_version=5\n\n[application]\n\nconfig/name=\"Tiny\"\nrun/main_scene=\"res://main.tscn\"\nconfig/features=PackedStringArray(\"4.7\")\n\n[rendering]\n\ntextures/vram_compression/import_etc2_astc=true\n",
    )
    .unwrap();
    std::fs::write(p.join("main.tscn"), "[gd_scene format=3]\n\n[node name=\"Main\" type=\"Node\"]\n").unwrap();
    p.canonicalize().unwrap()
}

async fn export(bin: &Path, project: &Path, job: Job) -> (Finished, Vec<Event>) {
    let heard: Arc<Mutex<Vec<Event>>> = Arc::default();
    let (tx, rx) = tokio::sync::oneshot::channel();
    let tx = Mutex::new(Some(tx));
    let sink = heard.clone();
    export::start(bin.to_path_buf(), project.to_path_buf(), "tiny", &[job], move |event| {
        if let Event::Exit(finished) = &event {
            if let Some(tx) = tx.lock().unwrap().take() {
                let _ = tx.send(finished.clone());
            }
        }
        sink.lock().unwrap().push(event);
    })
    .expect("the export starts");
    let finished = tokio::time::timeout(Duration::from_secs(300), rx).await.expect("the export should end").unwrap();
    let heard = heard.lock().unwrap().clone();
    (finished, heard)
}

#[tokio::test]
async fn a_tiny_project_really_exports() {
    let bin = match editor() {
        Ok(bin) => bin,
        Err(reason) => {
            eprintln!("skipped: no Godot editor to export with ({reason})");
            return;
        }
    };
    let dir = tempfile::tempdir().unwrap();
    let project = tiny_project(dir.path());
    let platform = if cfg!(target_os = "macos") { "macOS" } else { "Linux" };
    let file = export_presets::change(&project, &[Op::Add { platform: platform.into(), name: None, export_path: None }], "").unwrap();
    let preset = file.presets[0].clone();
    let written = std::fs::read_to_string(project.join(export_presets::FILE)).unwrap();

    let found = export::templates(&bin, &project, &Host::current()).expect("the templates check");
    eprintln!("editor: {} ({})", found.editor, found.editor_version);
    eprintln!("templates: {} in {} (installed: {})", found.version, found.dir, found.installed);
    assert!(!found.version.is_empty(), "the editor's version was read: {:?}", found.editor_version);

    // The game's data alone: no templates needed.
    let (finished, heard) = export(&bin, &project, Job { preset: preset.name.clone(), mode: Mode::Pack, path: Some("build/tiny.pck".into()) }).await;
    let result = &finished.results[0];
    assert!(result.ok, "the pack export failed: {}\n{}\n{}", result.reason, result.command, result.log);
    let pack = project.join("build/tiny.pck");
    assert_eq!(result.path, pack.to_string_lossy());
    assert!(std::fs::metadata(&pack).unwrap().len() > 0);
    assert_eq!(result.files[0].path, result.path);
    assert!(result.size_bytes >= result.files[0].bytes && result.duration_ms > 0);
    assert!(heard.iter().any(|e| matches!(e, Event::Progress(p) if p.task == "savepack")), "Godot's packing steps were heard");
    assert!(heard.iter().any(|e| matches!(e, Event::Log(l) if l.line.contains("Godot Engine v"))));
    eprintln!("pack: {} bytes in {} ms", result.size_bytes, result.duration_ms);
    // Godot read the presets the app wrote, and left the file as it was.
    assert_eq!(std::fs::read_to_string(project.join(export_presets::FILE)).unwrap(), written);
    assert_eq!(Document::parse(&written).presets()[0].name, preset.name);

    // A release build for this platform, when its templates are here.
    let ready = found.presets.iter().find(|p| p.index == preset.index).is_some_and(|p| p.ready_release);
    if !ready {
        let missing: Vec<String> = found.presets[0].files.iter().filter(|f| !f.present && f.mode != "debug").map(|f| f.name.clone()).collect();
        eprintln!("skipped: the {platform} release export, its export templates aren't installed ({} missing in {})", missing.join(", "), found.dir);
        // Without them Godot refuses, and the app says so in Godot's words.
        let (finished, _) = export(&bin, &project, Job { preset: preset.name.clone(), mode: Mode::Release, path: None }).await;
        let result = &finished.results[0];
        assert!(!result.ok && result.missing_templates, "{}\n{}", result.reason, result.log);
        assert!(result.reason.contains("No export template found"), "{}", result.reason);
        return;
    }
    let (finished, _) = export(&bin, &project, Job { preset: preset.name.clone(), mode: Mode::Release, path: None }).await;
    let result = &finished.results[0];
    assert!(result.ok, "the release export failed: {}\n{}\n{}", result.reason, result.command, result.log);
    assert!(Path::new(&result.path).exists() && result.size_bytes > 1_000_000, "a real build is the engine plus the game");
    eprintln!("release: {} ({} bytes in {} ms)", result.path, result.size_bytes, result.duration_ms);
}
