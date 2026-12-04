//! The last answer of each listing, kept on disk so a project opens with what
//! it showed last time while a fresh listing is made in the background.

use std::path::{Path, PathBuf};

use serde_json::Value;

/// ~/Library/Caches/dev.joinery.app (macOS), $XDG_CACHE_HOME or ~/.cache
/// (Linux), %LOCALAPPDATA% (Windows); `JOINERY_APP_CACHE` overrides.
pub fn dir() -> Option<PathBuf> {
    if let Some(d) = std::env::var_os("JOINERY_APP_CACHE") {
        return Some(PathBuf::from(d));
    }
    let base = if cfg!(target_os = "macos") {
        std::env::var_os("HOME").map(|h| PathBuf::from(h).join("Library/Caches"))
    } else if cfg!(windows) {
        std::env::var_os("LOCALAPPDATA").map(PathBuf::from)
    } else {
        std::env::var_os("XDG_CACHE_HOME").map(PathBuf::from).or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".cache")))
    };
    base.map(|b| b.join("dev.joinery.app"))
}

fn file(kind: &str, project: &Path) -> Option<PathBuf> {
    // A stable, filesystem-safe name per project.
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in project.to_string_lossy().bytes() {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    Some(dir()?.join("listings").join(format!("{kind}-{h:016x}.json")))
}

pub fn get(kind: &str, project: &Path) -> Option<Value> {
    serde_json::from_slice(&std::fs::read(file(kind, project)?).ok()?).ok()
}

pub fn put(kind: &str, project: &Path, value: &Value) {
    let Some(path) = file(kind, project) else { return };
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let tmp = path.with_extension("tmp");
    if std::fs::write(&tmp, value.to_string()).is_ok() {
        let _ = std::fs::rename(tmp, path);
    }
}

/// A small JPEG of a project image for the Assets grid: at most 320 px wide,
/// made once and kept in the cache while the source is unchanged.
/// A stable key for a file's current content: its path, change time (with
/// subsecond precision), and byte length.
pub fn file_key(source: &Path) -> Option<u64> {
    let meta = std::fs::metadata(source).ok()?;
    let dur = meta.modified().ok()?.duration_since(std::time::UNIX_EPOCH).ok()?;
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for b in source
        .to_string_lossy()
        .bytes()
        .chain(dur.as_secs().to_le_bytes())
        .chain(dur.subsec_nanos().to_le_bytes())
        .chain(meta.len().to_le_bytes())
    {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    Some(h)
}

/// Where a model's rendered thumbnail (made in the webview with three.js) is
/// kept: `thumbs/<key>-model.png`, next to the image thumbnails.
pub fn model_thumb_path(source: &Path) -> Option<PathBuf> {
    Some(dir()?.join("thumbs").join(format!("{:016x}-model.png", file_key(source)?)))
}

pub fn thumbnail(source: &Path) -> Option<PathBuf> {
    let h = file_key(source)?;
    let out = dir()?.join("thumbs").join(format!("{h:016x}.jpg"));
    if out.is_file() {
        return Some(out);
    }
    let img = image::open(source).ok()?;
    let small = if img.width() > 320 { img.thumbnail(320, 320 * img.height() / img.width().max(1)) } else { img };
    std::fs::create_dir_all(out.parent()?).ok()?;
    let tmp = out.with_extension("tmp");
    small.to_rgb8().save_with_format(&tmp, image::ImageFormat::Jpeg).ok()?;
    std::fs::rename(&tmp, &out).ok()?;
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_per_project() {
        let d = tempfile::tempdir().unwrap();
        std::env::set_var("JOINERY_APP_CACHE", d.path());
        put("transactions", Path::new("/a"), &serde_json::json!({"n": 1}));
        put("transactions", Path::new("/b"), &serde_json::json!({"n": 2}));
        assert_eq!(get("transactions", Path::new("/a")).unwrap()["n"], 1);
        assert_eq!(get("transactions", Path::new("/b")).unwrap()["n"], 2);
        assert!(get("timeline", Path::new("/a")).is_none());
        // A thumbnail is made once, smaller than its source.
        let src = d.path().join("big.png");
        image::RgbImage::from_pixel(1024, 512, image::Rgb([200, 100, 50])).save(&src).unwrap();
        let thumb = thumbnail(&src).unwrap();
        let t = image::open(&thumb).unwrap();
        assert_eq!((t.width(), t.height()), (320, 160));
        assert_eq!(thumbnail(&src).unwrap(), thumb);
        assert!(thumbnail(&d.path().join("missing.png")).is_none());
    }
}
