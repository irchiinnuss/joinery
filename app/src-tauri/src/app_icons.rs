//! Each tool's own app icon, read from its local install and kept as a small
//! PNG in the app cache: the macOS bundle's .icns (Info.plist
//! `CFBundleIconFile`/`CFBundleIconName`, converted with the system `sips`), or
//! on Linux the `.desktop` file's `Icon=` resolved through the hicolor theme.
//! Apps are found the way apps.rs (and joinery/desktop.py `launcher`) finds
//! them; no icon (the app isn't installed) leaves the letter badge.

use std::path::{Path, PathBuf};

use crate::apps::{overrides, which};
use crate::commands::resolve_project;

/// Where to look for a tool: programs on PATH, macOS app names, Linux
/// desktop-file ids.
struct Spec {
    id: &'static str,
    programs: &'static [&'static str],
    mac: &'static [&'static str],
    desktop: &'static [&'static str],
}

/// macOS bundle identifiers: LaunchServices finds the app wherever it is installed
/// (joinery/desktop.py BUNDLE_IDS).
const BUNDLE_IDS: [(&str, &[&str]); 9] = [
    ("godot", &["org.godotengine.godot"]),
    ("blender", &["org.blenderfoundation.blender"]),
    ("krita", &["org.kde.krita"]),
    ("gimp", &["org.gimp.gimp-3", "org.gimp.gimp-3.0", "org.gimp.gimp-2.10", "org.gimp.gimp"]),
    ("inkscape", &["org.inkscape.Inkscape"]),
    ("audacity", &["org.audacityteam.audacity"]),
    ("supercollider", &["net.sourceforge.supercollider"]),
    ("material-maker", &["com.rodzlabs.materialmaker"]),
    ("surge-xt", &["org.surge-synthesizer.surge-xt"]),
];

/// The tool's `.app` by bundle id, through Spotlight's LaunchServices index
/// (`mdfind`); /Applications first; never a build template inside a source tree.
pub(crate) fn mac_app_by_id(tool: &str) -> Option<PathBuf> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let ids = BUNDLE_IDS.iter().find(|(t, _)| *t == tool)?.1;
    for id in ids {
        let out = std::process::Command::new("/usr/bin/mdfind").arg(format!("kMDItemCFBundleIdentifier == '{id}'")).output().ok()?;
        let mut apps: Vec<PathBuf> = String::from_utf8_lossy(&out.stdout)
            .lines()
            .map(PathBuf::from)
            .filter(|p| p.extension().is_some_and(|e| e == "app") && p.is_dir() && !p.to_string_lossy().contains("/godot-src/"))
            .collect();
        apps.sort_by_key(|p| !p.starts_with("/Applications"));
        if let Some(app) = apps.into_iter().next() {
            return Some(app);
        }
    }
    None
}

const SPECS: [Spec; 9] = [
    Spec { id: "godot", programs: &["godot", "godot4"], mac: &["Godot", "Godot_mono"], desktop: &["org.godotengine.Godot", "org.godotengine.Godot4", "godot", "godot4"] },
    Spec { id: "blender", programs: &["blender"], mac: &["Blender"], desktop: &["blender", "org.blender.Blender"] },
    Spec { id: "krita", programs: &["krita"], mac: &["krita", "Krita"], desktop: &["org.kde.krita", "krita"] },
    Spec { id: "gimp", programs: &["gimp"], mac: &["GIMP", "GIMP-2.10"], desktop: &["gimp", "org.gimp.GIMP"] },
    Spec { id: "inkscape", programs: &["inkscape"], mac: &["Inkscape"], desktop: &["org.inkscape.Inkscape", "inkscape"] },
    Spec { id: "audacity", programs: &["audacity"], mac: &["Audacity"], desktop: &["audacity", "org.audacityteam.Audacity"] },
    Spec { id: "supercollider", programs: &["scide"], mac: &["SuperCollider"], desktop: &["SuperCollider", "scide", "supercollider"] },
    Spec { id: "material-maker", programs: &["material-maker", "material_maker"], mac: &["Material Maker", "material_maker"], desktop: &["material-maker", "material_maker"] },
    Spec { id: "surge-xt", programs: &["surge-xt"], mac: &["Surge XT"], desktop: &["surge-xt", "Surge XT"] },
];

/// The `.app` bundle a file sits in (a Homebrew `blender` resolves into one).
fn enclosing_app(path: &Path) -> Option<PathBuf> {
    let real = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    real.ancestors().find(|a| a.extension().is_some_and(|e| e == "app") && a.is_dir()).map(Path::to_path_buf)
}

fn mac_app(name: &str) -> Option<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    [PathBuf::from("/Applications"), home.join("Applications")]
        .into_iter()
        .map(|f| f.join(format!("{name}.app")))
        .find(|p| p.is_dir())
}

/// The string value after `<key>KEY</key>` in an XML property list.
pub fn plist_string(xml: &str, key: &str) -> Option<String> {
    let at = xml.find(&format!("<key>{key}</key>"))? + key.len() + 11;
    let rest = xml[at..].trim_start();
    let rest = rest.strip_prefix("<string>")?;
    let value = &rest[..rest.find("</string>")?];
    let value = value.replace("&amp;", "&").replace("&lt;", "<").replace("&gt;", ">");
    let value = value.trim();
    (!value.is_empty()).then(|| value.to_owned())
}

/// A bundle's .icns: `CFBundleIconFile`, else `CFBundleIconName`, else the
/// only (first) .icns in Contents/Resources.
pub fn bundle_icns(app: &Path) -> Option<PathBuf> {
    let plist = app.join("Contents/Info.plist");
    let bytes = std::fs::read(&plist).ok()?;
    let xml = if bytes.starts_with(b"bplist") {
        // A binary plist: the system converter gives XML (no new dependency).
        let out = std::process::Command::new("/usr/bin/plutil").args(["-convert", "xml1", "-o", "-"]).arg(&plist).output().ok()?;
        String::from_utf8_lossy(&out.stdout).into_owned()
    } else {
        String::from_utf8_lossy(&bytes).into_owned()
    };
    let res = app.join("Contents/Resources");
    for key in ["CFBundleIconFile", "CFBundleIconName"] {
        if let Some(name) = plist_string(&xml, key) {
            for candidate in [res.join(&name), res.join(format!("{name}.icns"))] {
                if candidate.is_file() && candidate.extension().is_some_and(|e| e == "icns") {
                    return Some(candidate);
                }
            }
        }
    }
    let mut all: Vec<PathBuf> = std::fs::read_dir(&res)
        .ok()?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "icns"))
        .collect();
    all.sort();
    all.into_iter().next()
}

/// `Exec=` (its program) and `Icon=` of a desktop file's `[Desktop Entry]`.
pub fn parse_desktop(text: &str) -> (Option<String>, Option<String>) {
    let (mut exec, mut icon, mut inside) = (None, None, false);
    for line in text.lines() {
        let line = line.trim();
        if line.starts_with('[') {
            inside = line == "[Desktop Entry]";
            continue;
        }
        if !inside {
            continue;
        }
        if let Some(v) = line.strip_prefix("Exec=") {
            let program = v.trim().trim_start_matches("env ").split_whitespace().find(|w| !w.contains('=')).unwrap_or("");
            let program = program.trim_matches('"');
            if exec.is_none() && !program.is_empty() {
                exec = Some(program.to_owned());
            }
        } else if let Some(v) = line.strip_prefix("Icon=") {
            if icon.is_none() && !v.trim().is_empty() {
                icon = Some(v.trim().to_owned());
            }
        }
    }
    (exec, icon)
}

/// An `Icon=` name as a file under the XDG data dirs: hicolor PNGs largest
/// useful size first, then the scalable SVG, then pixmaps.
pub fn resolve_icon(name: &str, data_dirs: &[PathBuf]) -> Option<PathBuf> {
    let p = Path::new(name);
    if p.is_absolute() {
        return p.is_file().then(|| p.to_path_buf());
    }
    const SIZES: [&str; 8] = ["128x128", "256x256", "96x96", "64x64", "512x512", "48x48", "32x32", "24x24"];
    for d in data_dirs {
        let hicolor = d.join("icons/hicolor");
        for s in SIZES {
            let f = hicolor.join(s).join("apps").join(format!("{name}.png"));
            if f.is_file() {
                return Some(f);
            }
        }
        let f = hicolor.join("scalable/apps").join(format!("{name}.svg"));
        if f.is_file() {
            return Some(f);
        }
        for ext in ["png", "svg"] {
            let f = d.join("pixmaps").join(format!("{name}.{ext}"));
            if f.is_file() {
                return Some(f);
            }
        }
    }
    None
}

/// A tool's icon file through its desktop file: one named after an id first,
/// then one whose `Exec=` runs one of the programs.
pub fn desktop_icon(data_dirs: &[PathBuf], ids: &[&str], programs: &[&str]) -> Option<PathBuf> {
    let mut files: Vec<PathBuf> = data_dirs
        .iter()
        .filter_map(|d| std::fs::read_dir(d.join("applications")).ok())
        .flatten()
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|e| e == "desktop"))
        .collect();
    files.sort();
    let stem = |p: &Path| p.file_stem().map(|s| s.to_string_lossy().to_lowercase()).unwrap_or_default();
    let by_id = ids.iter().find_map(|id| files.iter().find(|f| stem(f) == id.to_lowercase()));
    let chosen = by_id.cloned().or_else(|| {
        files.iter().find(|f| {
            let text = std::fs::read_to_string(f).unwrap_or_default();
            parse_desktop(&text).0.is_some_and(|exec| {
                let base = Path::new(&exec).file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
                programs.iter().any(|p| *p == base)
            })
        }).cloned()
    })?;
    let (_, icon) = parse_desktop(&std::fs::read_to_string(chosen).ok()?);
    resolve_icon(&icon?, data_dirs)
}

/// XDG data dirs, plus Flatpak and Snap exports.
fn data_dirs() -> Vec<PathBuf> {
    let home = std::env::var_os("HOME").map(PathBuf::from).unwrap_or_default();
    let mut out = vec![std::env::var_os("XDG_DATA_HOME").filter(|v| !v.is_empty()).map_or_else(|| home.join(".local/share"), PathBuf::from)];
    let sys = std::env::var("XDG_DATA_DIRS").ok().filter(|v| !v.is_empty()).unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    out.extend(std::env::split_paths(&sys));
    out.push(home.join(".local/share/flatpak/exports/share"));
    out.push(PathBuf::from("/var/lib/flatpak/exports/share"));
    out.push(PathBuf::from("/var/lib/snapd/desktop"));
    out
}

/// "Open in Godot" means the Joinery editor (desktop.py `this_editor`).
fn joinery_editor(project: Option<&Path>) -> Option<PathBuf> {
    if let Some(bin) = std::env::var_os("JOINERY_GODOT_BIN").map(PathBuf::from).filter(|p| p.is_file()) {
        return Some(bin);
    }
    let (repo, _) = crate::tools::repo_for(project, None);
    if repo.parent().is_some_and(|p| p.file_name().is_some_and(|n| n == "Resources")) {
        let bundled = repo.join("../../MacOS/Godot");
        if bundled.is_file() {
            return Some(bundled);
        }
    }
    for folder in [repo.join("bin"), repo.join("godot_patches/godot-src/bin")] {
        let Ok(rd) = std::fs::read_dir(&folder) else { continue };
        let mut found: Vec<PathBuf> = rd
            .filter_map(|e| e.ok().map(|e| e.path()))
            .filter(|p| p.file_name().is_some_and(|n| {
                let n = n.to_string_lossy();
                n.starts_with("godot.") && n.contains(".editor.") && !n.ends_with(".console.exe")
            }))
            .collect();
        found.sort();
        if let Some(p) = found.into_iter().next() {
            return Some(p);
        }
    }
    None
}

/// Where a tool's icon comes from: an `.app` bundle or an icon file.
fn icon_source(project: Option<&Path>, tool: &str) -> Option<PathBuf> {
    let mac = cfg!(target_os = "macos");
    let spec = SPECS.iter().find(|s| s.id == tool);
    let from_program = |program: &Path, ids: &[&str], programs: &[&str]| -> Option<PathBuf> {
        if let Some(app) = enclosing_app(program) {
            return Some(app);
        }
        (!mac).then(|| desktop_icon(&data_dirs(), ids, programs)).flatten()
    };
    if let Some((_, command, _)) = project.and_then(|d| overrides(d).into_iter().find(|(id, ..)| id == tool)) {
        let p = PathBuf::from(&command);
        if p.extension().is_some_and(|e| e == "app") && p.is_dir() {
            return Some(p);
        }
        let base = p.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
        let program = which(&command).or_else(|| p.is_file().then(|| p.clone()));
        return match program {
            Some(prog) => from_program(&prog, &[tool, base.as_str()], &[base.as_str()]),
            None => None,
        };
    }
    if tool == "godot" {
        if let Some(app) = joinery_editor(project).and_then(|e| enclosing_app(&e)) {
            return Some(app);
        }
    }
    let spec = spec?;
    if mac {
        if let Some(app) = mac_app_by_id(tool) {
            return Some(app);
        }
    }
    for program in spec.programs {
        if let Some(found) = which(program).and_then(|p| from_program(&p, spec.desktop, spec.programs)) {
            return Some(found);
        }
    }
    if mac {
        spec.mac.iter().find_map(|n| mac_app(n))
    } else {
        desktop_icon(&data_dirs(), spec.desktop, spec.programs)
    }
}

/// A PNG (or SVG) of the tool's icon in the cache, remade when the bundle or
/// icon file changes: `app-icons/<tool>.png` with its key beside it.
fn cached_icon(tool: &str, source: &Path, cache: &Path) -> Option<PathBuf> {
    let (file, bundle) = if source.extension().is_some_and(|e| e == "app") {
        (bundle_icns(source)?, true)
    } else {
        (source.to_path_buf(), false)
    };
    let stamp_of = if bundle { source.join("Contents/Info.plist") } else { file.clone() };
    let key = format!("{:016x}\n{}", crate::cache::file_key(&stamp_of)?, file.display());
    let svg = file.extension().is_some_and(|e| e == "svg");
    let out = cache.join(format!("{tool}.{}", if svg { "svg" } else { "png" }));
    let key_file = cache.join(format!("{tool}.key"));
    if out.is_file() && std::fs::read_to_string(&key_file).is_ok_and(|k| k == key) {
        return Some(out);
    }
    std::fs::create_dir_all(cache).ok()?;
    let tmp = cache.join(format!("{tool}.tmp.{}", if svg { "svg" } else { "png" }));
    if bundle {
        let ok = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "png", "--resampleHeightWidth", "64", "64"])
            .arg(&file)
            .arg("--out")
            .arg(&tmp)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .is_ok_and(|s| s.success());
        if !ok || !tmp.is_file() {
            return None;
        }
    } else if svg {
        std::fs::copy(&file, &tmp).ok()?;
    } else {
        let img = image::open(&file).ok()?;
        let img = if img.width() > 64 || img.height() > 64 { img.thumbnail(64, 64) } else { img };
        img.save_with_format(&tmp, image::ImageFormat::Png).ok()?;
    }
    std::fs::rename(&tmp, &out).ok()?;
    let _ = std::fs::write(&key_file, key);
    Some(out)
}

/// The tool's app icon as a local file path, or None (not installed: the
/// letter badge shows). `project` may be empty (no project open yet).
#[tauri::command]
pub async fn app_icon(project: String, tool: String) -> Option<String> {
    if tool.is_empty() || !tool.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return None;
    }
    tokio::task::spawn_blocking(move || {
        let dir = (!project.is_empty()).then(|| resolve_project(&project).ok()).flatten();
        let source = icon_source(dir.as_deref(), &tool)?;
        let cache = crate::cache::dir()?.join("app-icons");
        cached_icon(&tool, &source, &cache).map(|p| p.to_string_lossy().into_owned())
    })
    .await
    .ok()
    .flatten()
}

#[cfg(test)]
mod tests {
    use super::*;

    const PLIST: &str = r#"<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0">
<dict>
	<key>CFBundleExecutable</key>
	<string>Blender</string>
	<key>CFBundleIconFile</key>
	<string>blender icon</string>
	<key>CFBundleIconName</key>
	<string>AppIcon</string>
</dict>
</plist>"#;

    #[test]
    fn plist_icon_names() {
        assert_eq!(plist_string(PLIST, "CFBundleIconFile").as_deref(), Some("blender icon"));
        assert_eq!(plist_string(PLIST, "CFBundleIconName").as_deref(), Some("AppIcon"));
        assert_eq!(plist_string(PLIST, "CFBundleExecutable").as_deref(), Some("Blender"));
        assert!(plist_string(PLIST, "CFBundleVersion").is_none());
    }

    #[test]
    fn bundle_icns_follows_the_plist_then_any_icns() {
        let d = tempfile::tempdir().unwrap();
        let app = d.path().join("Blender.app");
        let res = app.join("Contents/Resources");
        std::fs::create_dir_all(&res).unwrap();
        std::fs::write(app.join("Contents/Info.plist"), PLIST).unwrap();
        std::fs::write(res.join("blender icon.icns"), b"icns").unwrap();
        std::fs::write(res.join("other.icns"), b"icns").unwrap();
        assert_eq!(bundle_icns(&app).unwrap(), res.join("blender icon.icns"));
        // Named without the extension in the plist, by CFBundleIconName.
        std::fs::remove_file(res.join("blender icon.icns")).unwrap();
        std::fs::write(res.join("AppIcon.icns"), b"icns").unwrap();
        assert_eq!(bundle_icns(&app).unwrap(), res.join("AppIcon.icns"));
        // Neither named: the first .icns there.
        std::fs::remove_file(res.join("AppIcon.icns")).unwrap();
        assert_eq!(bundle_icns(&app).unwrap(), res.join("other.icns"));
        assert_eq!(enclosing_app(&app.join("Contents/MacOS/Blender")).map(|p| p.file_name().unwrap().to_owned()), Some("Blender.app".into()));
    }

    #[test]
    fn desktop_files_give_the_hicolor_icon() {
        let d = tempfile::tempdir().unwrap();
        let share = d.path().join("share");
        let apps = share.join("applications");
        std::fs::create_dir_all(&apps).unwrap();
        std::fs::write(
            apps.join("org.kde.krita.desktop"),
            "[Desktop Entry]\nName=Krita\nExec=krita %F\nIcon=krita\n\n[Desktop Action New]\nIcon=other\n",
        )
        .unwrap();
        std::fs::write(apps.join("whatever.desktop"), "[Desktop Entry]\nExec=env FOO=1 /opt/surge/surge-xt\nIcon=surge-xt\n").unwrap();
        assert_eq!(parse_desktop("[Desktop Entry]\nExec=\"/opt/x y/z\" %u\nIcon=z\n"), (Some("/opt/x".into()), Some("z".into())));
        let png = share.join("icons/hicolor/128x128/apps/krita.png");
        std::fs::create_dir_all(png.parent().unwrap()).unwrap();
        std::fs::write(&png, b"png").unwrap();
        let svg = share.join("icons/hicolor/scalable/apps/surge-xt.svg");
        std::fs::create_dir_all(svg.parent().unwrap()).unwrap();
        std::fs::write(&svg, b"<svg/>").unwrap();
        let dirs = vec![share.clone()];
        assert_eq!(desktop_icon(&dirs, &["org.kde.krita", "krita"], &["krita"]).unwrap(), png);
        // Found by its Exec= program; only an SVG there.
        assert_eq!(desktop_icon(&dirs, &["surge-xt"], &["surge-xt"]).unwrap(), svg);
        assert!(desktop_icon(&dirs, &["gimp"], &["gimp"]).is_none());
        // A PNG of the same name wins over the SVG.
        let p48 = share.join("icons/hicolor/48x48/apps/surge-xt.png");
        std::fs::create_dir_all(p48.parent().unwrap()).unwrap();
        std::fs::write(&p48, b"png").unwrap();
        assert_eq!(resolve_icon("surge-xt", &dirs).unwrap(), p48);
    }

    #[test]
    fn png_icons_are_cached_until_they_change() {
        let d = tempfile::tempdir().unwrap();
        let src = d.path().join("krita.png");
        image::RgbaImage::from_pixel(256, 256, image::Rgba([10, 20, 30, 255])).save(&src).unwrap();
        let cache = d.path().join("app-icons");
        let out = cached_icon("krita", &src, &cache).unwrap();
        assert_eq!(out, cache.join("krita.png"));
        let img = image::open(&out).unwrap();
        assert_eq!((img.width(), img.height()), (64, 64));
        assert_eq!(cached_icon("krita", &src, &cache).unwrap(), out);
        assert!(cached_icon("gimp", &d.path().join("missing.png"), &cache).is_none());
    }
}
