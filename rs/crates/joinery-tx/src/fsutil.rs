//! Inventory hashing, copy-on-write clones and copies (`joinery/transactions.py`).

use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::io::{self, Read};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const EXCLUDED: &[&str] = &[
    ".git",
    ".godot",
    ".joinery",
    "__pycache__",
    ".pytest_cache",
    ".venv",
];
pub const SYSTEM_FILES: &[&str] = &[".DS_Store", "Thumbs.db", "desktop.ini"];
pub const DIRECTORY: &str = "directory";
pub const SYMLINK_REFUSED: &str = "Project transactions do not follow symbolic links.";

/// `system_file(path)`: a file the system keeps in folders by itself.
pub fn system_file(path: &str) -> bool {
    let name = path.rsplit('/').next().unwrap_or(path);
    SYSTEM_FILES.contains(&name) || name.starts_with("._")
}

/// `_sha256(path)`.
pub fn sha256(path: &Path) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut digest = Sha256::new();
    let mut buffer = vec![0u8; 1 << 20];
    loop {
        let n = file.read(&mut buffer)?;
        if n == 0 {
            break;
        }
        digest.update(&buffer[..n]);
    }
    Ok(hex::encode(digest.finalize()))
}

fn is_symlink(path: &Path) -> bool {
    fs::symlink_metadata(path)
        .map(|m| m.file_type().is_symlink())
        .unwrap_or(false)
}

/// One `os.walk` step: (dirs, files) in directory-listing order. Like `os.walk`,
/// a folder that can't be listed is skipped.
fn listing(dir: &Path) -> (Vec<String>, Vec<String>) {
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    let Ok(entries) = fs::read_dir(dir) else {
        return (dirs, files);
    };
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        // os.walk's entry.is_dir() follows a symlink.
        let is_dir = fs::metadata(entry.path())
            .map(|m| m.is_dir())
            .unwrap_or(false);
        if is_dir {
            dirs.push(name);
        } else {
            files.push(name);
        }
    }
    (dirs, files)
}

/// What `walk` calls for each folder: the folder, its subfolders and its files.
pub type Visit<'a> = dyn FnMut(&Path, &[String], &[String]) -> io::Result<()> + 'a;

/// `os.walk(root, followlinks=False)` with EXCLUDED folders pruned, top-down and
/// depth-first, calling `visit(dir, dirs, files)` for each folder.
pub fn walk(root: &Path, visit: &mut Visit<'_>) -> io::Result<()> {
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let (mut dirs, files) = listing(&dir);
        dirs.retain(|d| !EXCLUDED.contains(&d.as_str()));
        visit(&dir, &dirs, &files)?;
        for child in dirs.iter().rev() {
            let path = dir.join(child);
            if !is_symlink(&path) {
                stack.push(path);
            }
        }
    }
    Ok(())
}

fn refused() -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, SYMLINK_REFUSED)
}

fn relative(path: &Path, root: &Path) -> String {
    joinery_protocol::paths::relative_posix(path, root).unwrap_or_default()
}

/// `inventory(root, include_dirs=)`: path -> sha256 (or DIRECTORY), walk order.
pub fn inventory(
    root: &Path,
    include_dirs: bool,
) -> io::Result<serde_json::Map<String, serde_json::Value>> {
    let mut found = serde_json::Map::new();
    walk(root, &mut |dir, dirs, files| {
        if include_dirs && dir != root {
            found.insert(relative(dir, root), DIRECTORY.into());
        }
        for name in dirs.iter().chain(files) {
            if is_symlink(&dir.join(name)) {
                return Err(refused());
            }
        }
        for name in files {
            if system_file(name) {
                continue;
            }
            let path = dir.join(name);
            found.insert(relative(&path, root), sha256(&path)?.into());
        }
        Ok(())
    })?;
    Ok(found)
}

fn check_links(root: &Path) -> io::Result<()> {
    walk(root, &mut |dir, dirs, files| {
        for name in dirs.iter().chain(files) {
            if is_symlink(&dir.join(name)) {
                return Err(refused());
            }
        }
        Ok(())
    })
}

fn device(path: &Path) -> u64 {
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        fs::metadata(path).map(|m| m.dev()).unwrap_or(0)
    }
    #[cfg(not(unix))]
    {
        let _ = path;
        0
    }
}

fn unclonable() -> &'static Mutex<HashSet<(u64, u64)>> {
    static SET: std::sync::OnceLock<Mutex<HashSet<(u64, u64)>>> = std::sync::OnceLock::new();
    SET.get_or_init(|| Mutex::new(HashSet::new()))
}

#[cfg(unix)]
fn no_clone(code: i32) -> bool {
    [
        libc::ENOTSUP,
        libc::EOPNOTSUPP,
        libc::EXDEV,
        libc::EINVAL,
        libc::ENOTTY,
        libc::ENOSYS,
        libc::EPERM,
    ]
    .contains(&code)
}

#[cfg(target_os = "macos")]
extern "C" {
    fn clonefile(src: *const libc::c_char, dst: *const libc::c_char, flags: u32) -> libc::c_int;
}

/// `clone_file(source, target)`: a copy-on-write clone, or false (leaving no
/// target) where the platform or filesystem can't clone.
pub fn clone_file(source: &Path, target: &Path) -> io::Result<bool> {
    if std::env::var_os("JOINERY_NO_CLONE").is_some_and(|v| !v.is_empty()) {
        return Ok(false);
    }
    let key = (
        device(source),
        device(target.parent().unwrap_or(Path::new("."))),
    );
    if unclonable()
        .lock()
        .map(|s| s.contains(&key))
        .unwrap_or(false)
    {
        return Ok(false);
    }
    #[cfg(target_os = "macos")]
    {
        use std::os::unix::ffi::OsStrExt;
        let src = std::ffi::CString::new(source.as_os_str().as_bytes())?;
        let dst = std::ffi::CString::new(target.as_os_str().as_bytes())?;
        // SAFETY: both arguments are valid NUL-terminated paths for the call's duration.
        let result = unsafe { clonefile(src.as_ptr(), dst.as_ptr(), 0x0001) };
        if result == 0 {
            return Ok(true);
        }
        let error = io::Error::last_os_error();
        if !no_clone(error.raw_os_error().unwrap_or(0)) {
            return Err(error);
        }
    }
    #[cfg(target_os = "linux")]
    {
        use std::os::unix::io::AsRawFd;
        let attempt = (|| -> io::Result<()> {
            let reader = fs::File::open(source)?;
            let writer = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(target)?;
            // SAFETY: FICLONE takes the source descriptor; both files stay open.
            let result =
                unsafe { libc::ioctl(writer.as_raw_fd(), 0x4004_9409, reader.as_raw_fd()) };
            if result != 0 {
                return Err(io::Error::last_os_error());
            }
            copystat(source, target)
        })();
        match attempt {
            Ok(()) => return Ok(true),
            Err(error) => {
                let _ = fs::remove_file(target);
                if !no_clone(error.raw_os_error().unwrap_or(0)) {
                    return Err(error);
                }
            }
        }
    }
    if let Ok(mut set) = unclonable().lock() {
        set.insert(key);
    }
    Ok(false)
}

/// `shutil.copystat`: permissions and access/modification times.
#[allow(deprecated)]
pub fn copystat(source: &Path, target: &Path) -> io::Result<()> {
    let meta = fs::metadata(source)?;
    fs::set_permissions(target, meta.permissions())?;
    let atime = filetime::FileTime::from_last_access_time(&meta);
    let mtime = filetime::FileTime::from_last_modification_time(&meta);
    filetime::set_file_times(target, atime, mtime)
}

/// `copy_file(source, target)`: clone where possible, else `shutil.copy2`.
pub fn copy_file(source: &Path, target: &Path) -> io::Result<()> {
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent)?;
    }
    if target.exists() || is_symlink(target) {
        fs::remove_file(target)?;
    }
    if !clone_file(source, target)? {
        fs::copy(source, target)?;
        copystat(source, target)?;
    }
    Ok(())
}

/// `place_file(source, target)`: a copy put at `target` in one step, dated now.
#[allow(deprecated)]
pub fn place_file(source: &Path, target: &Path) -> io::Result<()> {
    let parent = target.parent().unwrap_or(Path::new("."));
    fs::create_dir_all(parent)?;
    let (file, temp) = joinery_protocol::fsio::mkstemp(parent, ".joinery-")?;
    drop(file);
    let result = (|| {
        copy_file(source, &temp)?;
        let now = filetime::FileTime::now();
        filetime::set_file_times(&temp, now, now)?;
        fs::rename(&temp, target)
    })();
    if temp.exists() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn copy_tree(
    source: &Path,
    target: &Path,
    ignore_excluded: bool,
    symlinks: bool,
) -> io::Result<()> {
    fs::create_dir_all(target)?;
    let mut dirs: Vec<(PathBuf, PathBuf)> = Vec::new();
    for entry in fs::read_dir(source)? {
        let entry = entry?;
        let name = entry.file_name();
        if ignore_excluded && EXCLUDED.contains(&name.to_string_lossy().as_ref()) {
            continue;
        }
        let from = entry.path();
        let to = target.join(&name);
        let kind = fs::symlink_metadata(&from)?.file_type();
        if kind.is_symlink() && symlinks {
            let link = fs::read_link(&from)?;
            #[cfg(unix)]
            std::os::unix::fs::symlink(link, &to)?;
            #[cfg(not(unix))]
            let _ = link;
        } else if fs::metadata(&from)?.is_dir() {
            dirs.push((from, to));
        } else {
            copy_file(&from, &to)?;
        }
    }
    for (from, to) in dirs {
        copy_tree(&from, &to, ignore_excluded, symlinks)?;
    }
    copystat(source, target)
}

/// `clone_tree(source, target)`: the project minus Joinery's own state.
pub fn clone_tree(source: &Path, target: &Path) -> io::Result<()> {
    check_links(source)?;
    copy_tree(source, target, true, false)
}

/// `seed_import_cache(source, target)`: the project's `.godot` copied into a stage.
pub fn seed_import_cache(source: &Path, target: &Path) -> bool {
    let cache = source.join(".godot");
    let into = target.join(".godot");
    if !cache.is_dir() || is_symlink(&cache) || into.exists() {
        return false;
    }
    if copy_tree(&cache, &into, false, true).is_err() {
        let _ = fs::remove_dir_all(&into);
        return false;
    }
    true
}

/// `tree_bytes(root)`: apparent size of every regular file below `root`.
pub fn tree_bytes(root: &Path) -> u64 {
    let mut total = 0;
    let mut stack = vec![root.to_path_buf()];
    while let Some(dir) = stack.pop() {
        let (dirs, files) = listing(&dir);
        for name in files {
            total += fs::symlink_metadata(dir.join(name))
                .map(|m| m.len())
                .unwrap_or(0);
        }
        for child in dirs {
            let path = dir.join(child);
            if !is_symlink(&path) {
                stack.push(path);
            }
        }
    }
    total
}

/// `_size(path)`: `lstat` size, 0 when missing.
pub fn size(path: &Path) -> u64 {
    fs::symlink_metadata(path).map(|m| m.len()).unwrap_or(0)
}

/// `FileTransaction._discard(*paths)`.
pub fn discard(path: &Path) {
    if path.is_dir() && !is_symlink(path) {
        let _ = fs::remove_dir_all(path);
    } else {
        let _ = fs::remove_file(path);
    }
}

/// `hide_state(project)`: `.gdignore` markers in `.joinery` and its script copies.
pub fn hide_state(project: &Path) {
    if !project.join("project.godot").is_file() {
        return;
    }
    let folder = project.join(".joinery");
    let places = [
        folder.clone(),
        folder.join("addon-backups"),
        folder.join("transactions"),
        folder.join("backup"),
    ];
    for place in places {
        let marker = place.join(".gdignore");
        if marker.exists() || (place != folder && !place.is_dir()) {
            continue;
        }
        if fs::create_dir_all(&place).is_ok() {
            let _ = fs::write(&marker, "");
        }
    }
}
