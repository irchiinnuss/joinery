//! `pathlib` semantics the ported modules rely on.

use std::path::{Component, Path, PathBuf};

/// `Path(text)` as Python normalises it: repeated and trailing separators and
/// `.` components dropped (`..` kept). An empty path is `.`.
pub fn py_path(text: &str) -> PathBuf {
    if text.is_empty() {
        return PathBuf::from(".");
    }
    let mut out = PathBuf::new();
    for component in Path::new(text).components() {
        match component {
            Component::CurDir => {}
            other => out.push(other.as_os_str()),
        }
    }
    if out.as_os_str().is_empty() {
        PathBuf::from(".")
    } else {
        out
    }
}

/// `str(Path(...))` of a joined path, with `.` components dropped.
pub fn py_str(path: &Path) -> String {
    py_path(&path.to_string_lossy())
        .to_string_lossy()
        .into_owned()
}

/// `Path(text).name`: the last component, "" for the root or `.`.
pub fn py_name(text: &str) -> String {
    let path = py_path(text);
    match path.components().next_back() {
        Some(Component::Normal(name)) => name.to_string_lossy().into_owned(),
        Some(Component::ParentDir) => "..".into(),
        _ => String::new(),
    }
}

/// `Path(name).suffix`: from the last dot of the name, unless it leads or ends it.
pub fn py_suffix(path: &Path) -> String {
    let name = py_name(&path.to_string_lossy());
    match name.rfind('.') {
        Some(i) if i > 0 && i < name.len() - 1 => name[i..].to_string(),
        _ => String::new(),
    }
}

/// `path.is_absolute()`.
pub fn is_absolute(path: &Path) -> bool {
    path.is_absolute()
}

/// `Path.resolve()` (non-strict `os.path.realpath`): absolute, symlinks of the
/// existing prefix followed, `..` applied after them, missing parts kept.
pub fn resolve(path: &Path) -> PathBuf {
    let absolute = if path.is_absolute() {
        path.to_path_buf()
    } else {
        std::env::current_dir().unwrap_or_default().join(path)
    };
    let mut seen = 0usize;
    realpath(&absolute, &mut seen)
}

fn realpath(path: &Path, links: &mut usize) -> PathBuf {
    let mut out = PathBuf::from("/");
    for component in path.components() {
        match component {
            Component::RootDir | Component::Prefix(_) | Component::CurDir => {}
            Component::ParentDir => {
                out.pop();
            }
            Component::Normal(name) => {
                let candidate = out.join(name);
                match std::fs::symlink_metadata(&candidate) {
                    Ok(meta) if meta.file_type().is_symlink() && *links < 40 => {
                        *links += 1;
                        match std::fs::read_link(&candidate) {
                            Ok(target) => {
                                let joined = if target.is_absolute() {
                                    target
                                } else {
                                    out.join(target)
                                };
                                out = realpath(&joined, links);
                            }
                            Err(_) => out = candidate,
                        }
                    }
                    _ => out = candidate,
                }
            }
        }
    }
    out
}

/// `path.as_posix()` relative to `root`, when `path` lies under it.
pub fn relative_posix(path: &Path, root: &Path) -> Option<String> {
    let rest = path.strip_prefix(root).ok()?;
    let parts: Vec<String> = rest
        .components()
        .filter_map(|c| match c {
            Component::Normal(n) => Some(n.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect();
    Some(if parts.is_empty() {
        ".".into()
    } else {
        parts.join("/")
    })
}

/// `os.path.expanduser` for `~` and `~/...` (other forms are left as they are).
pub fn expanduser(text: &str) -> String {
    if text == "~" || text.starts_with("~/") {
        if let Some(home) = std::env::var_os("HOME") {
            return format!("{}{}", home.to_string_lossy(), &text[1..]);
        }
    }
    text.to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_and_suffixes_match_pathlib() {
        assert_eq!(py_name("/usr/bin/git"), "git");
        assert_eq!(py_name("a/"), "a");
        assert_eq!(py_name(".."), "..");
        assert_eq!(py_name("."), "");
        assert_eq!(py_name(""), "");
        assert_eq!(py_suffix(Path::new("a/b.TXT")), ".TXT");
        assert_eq!(py_suffix(Path::new(".bashrc")), "");
        assert_eq!(py_suffix(Path::new("a.")), "");
        assert_eq!(py_str(Path::new("a/./b//c")), "a/b/c");
    }
}
