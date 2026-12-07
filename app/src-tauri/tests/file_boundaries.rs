//! Regression tests for the project's file boundaries and caches (docs/audit-2026-12-04.md
//! B1–B3): search never reads outside the project, big files are read only in part,
//! and a thumbnail follows a change made within the same second. No user files are used.

use joinery_app_lib::{cache, commands, files};
use std::time::{Duration, SystemTime};

fn set_modified(path: &std::path::Path, at: SystemTime) {
    std::fs::File::options()
        .write(true)
        .open(path)
        .unwrap()
        .set_times(std::fs::FileTimes::new().set_modified(at))
        .unwrap();
}

#[test]
fn thumbnail_changes_with_source_within_one_second() {
    let temp = tempfile::tempdir().unwrap();
    std::env::set_var("JOINERY_APP_CACHE", temp.path().join("cache"));
    let source = temp.path().join("asset.png");
    let stamp = SystemTime::UNIX_EPOCH + Duration::from_secs(1_800_000_000);
    image::RgbImage::from_pixel(8, 8, image::Rgb([255, 0, 0])).save(&source).unwrap();
    set_modified(&source, stamp + Duration::from_millis(100));
    let old_key = cache::file_key(&source).unwrap();
    let old_model = cache::model_thumb_path(&source).unwrap();
    let first = cache::thumbnail(&source).unwrap();
    image::RgbImage::from_pixel(8, 8, image::Rgb([0, 0, 255])).save(&source).unwrap();
    set_modified(&source, stamp + Duration::from_millis(900));
    assert_ne!(cache::file_key(&source).unwrap(), old_key, "a change in the same second is a new key");
    assert_ne!(cache::model_thumb_path(&source).unwrap(), old_model, "model thumbnails share the key");
    let second = cache::thumbnail(&source).unwrap();
    assert_ne!(first, second);
    let pixel = image::open(&second).unwrap().to_rgb8().get_pixel(0, 0).0;
    assert!(pixel[2] > pixel[0], "thumbnail must show the new blue source, not the old red one");
}

#[test]
fn a_same_second_edit_of_the_same_size_still_changes_the_key() {
    let temp = tempfile::tempdir().unwrap();
    let source = temp.path().join("a.txt");
    let stamp = SystemTime::UNIX_EPOCH + Duration::from_secs(1_800_000_000);
    std::fs::write(&source, "aaaa").unwrap();
    set_modified(&source, stamp + Duration::from_millis(1));
    let one = cache::file_key(&source).unwrap();
    std::fs::write(&source, "bbbb").unwrap();
    set_modified(&source, stamp + Duration::from_millis(2));
    assert_ne!(one, cache::file_key(&source).unwrap());
}

#[cfg(unix)]
mod search {
    use super::*;
    use std::os::unix::fs::symlink;
    use std::path::Path;
    use std::process::Command;

    const SECRET: &str = "OUTSIDE_SECRET_42";

    fn git(project: &Path, args: &[&str]) {
        let out = Command::new("git")
            .arg("-C")
            .arg(project)
            .args(["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false"])
            .args(args)
            .output()
            .unwrap();
        assert!(out.status.success(), "git {args:?}: {}", String::from_utf8_lossy(&out.stderr));
    }

    /// A git project beside a folder outside it that holds the secret.
    fn setup() -> (tempfile::TempDir, std::path::PathBuf, std::path::PathBuf) {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("project");
        let outside = temp.path().join("outside");
        std::fs::create_dir_all(&project).unwrap();
        std::fs::create_dir_all(&outside).unwrap();
        std::fs::write(outside.join("secret.txt"), format!("{SECRET}\n")).unwrap();
        std::fs::write(project.join("project.godot"), "config_version=5\n").unwrap();
        std::fs::write(project.join("inside.txt"), "inside only\n").unwrap();
        git(&project, &["init", "-q"]);
        (temp, project, outside)
    }

    fn found(project: &Path) -> Vec<String> {
        let result = files::search(project, SECRET, &[], false);
        result.matches.into_iter().map(|m| m.path).collect()
    }

    #[test]
    fn an_untracked_file_link_out_of_the_project_is_not_searched_or_listed() {
        let (_t, project, outside) = setup();
        symlink(outside.join("secret.txt"), project.join("linked.txt")).unwrap();
        assert!(found(&project).is_empty());
        assert!(!files::listing(&project, &[]).iter().any(|r| r.path == "linked.txt"));
        assert_eq!(files::search(&project, "inside only", &[], false).matches.len(), 1);
    }

    #[test]
    fn a_tracked_file_link_out_of_the_project_is_not_searched() {
        let (_t, project, outside) = setup();
        symlink(outside.join("secret.txt"), project.join("linked.txt")).unwrap();
        git(&project, &["add", "-A"]);
        git(&project, &["commit", "-q", "-m", "link"]);
        assert!(found(&project).is_empty());
    }

    #[test]
    fn a_linked_folder_out_of_the_project_is_not_searched() {
        let (_t, project, outside) = setup();
        symlink(&outside, project.join("linked_dir")).unwrap();
        assert!(found(&project).is_empty());
        git(&project, &["add", "-A"]);
        git(&project, &["commit", "-q", "-m", "link"]);
        assert!(found(&project).is_empty());
        // Without git the walk doesn't follow it either.
        std::fs::remove_dir_all(project.join(".git")).unwrap();
        assert!(found(&project).is_empty());
    }

    #[test]
    fn a_link_inside_the_project_is_still_searched() {
        let (_t, project, _outside) = setup();
        std::fs::create_dir(project.join("real")).unwrap();
        std::fs::write(project.join("real/kept.txt"), format!("{SECRET}\n")).unwrap();
        symlink(project.join("real/kept.txt"), project.join("alias.txt")).unwrap();
        let paths = found(&project);
        assert!(paths.contains(&"real/kept.txt".to_owned()), "{paths:?}");
    }
}

#[test]
fn a_large_file_is_read_only_in_part() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("large.txt");
    std::fs::write(&path, vec![b'x'; 64 * 1024 * 1024]).unwrap();
    let started = std::time::Instant::now();
    let result = files::read_for_edit(&path, "large.txt").unwrap();
    assert!(!result.editable);
    assert!(result.sha256.is_empty(), "a file that can't be edited needs no save hash");
    assert!(result.text.len() <= 400_000, "returned {} bytes", result.text.len());
    assert!(serde_json::to_vec(&result).unwrap().len() < 401_000);
    assert!(started.elapsed() < Duration::from_secs(5), "took {:?}", started.elapsed());
}

#[test]
fn a_file_just_over_the_edit_limit_is_shown_not_edited() {
    let temp = tempfile::tempdir().unwrap();
    let path = temp.path().join("big.gd");
    std::fs::write(&path, vec![b'a'; files::MAX_EDIT_BYTES + 1]).unwrap();
    let result = files::read_for_edit(&path, "big.gd").unwrap();
    assert!(!result.editable);
    assert!(result.reason.contains("too big"));
    let small = temp.path().join("small.gd");
    std::fs::write(&small, "extends Node\n").unwrap();
    let result = files::read_for_edit(&small, "small.gd").unwrap();
    assert!(result.editable && result.sha256.len() == 64);
}

#[test]
fn the_preview_reads_at_most_its_cap() {
    let temp = tempfile::tempdir().unwrap();
    let project = temp.path().join("p");
    std::fs::create_dir(&project).unwrap();
    std::fs::write(project.join("project.godot"), "config_version=5\n").unwrap();
    std::fs::write(project.join("big.txt"), vec![b'y'; 16 * 1024 * 1024]).unwrap();
    let text = commands::read_text(project.to_string_lossy().into_owned(), "big.txt".into()).unwrap();
    assert_eq!(text.len(), 400_000);
}
