//! `joinery.catalog.ROOT`: the engine checkout whose `policy/` the gate reads.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

fn has_policy(dir: &Path) -> bool {
    dir.join("policy").join("denylist.toml").is_file()
}

fn find() -> Option<PathBuf> {
    if let Some(value) = std::env::var_os("JOINERY_ROOT") {
        if !value.is_empty() {
            return Some(joinery_protocol::paths::resolve(Path::new(&value)));
        }
    }
    if let Ok(exe) = std::env::current_exe() {
        let exe = joinery_protocol::paths::resolve(&exe);
        for dir in exe.ancestors().skip(1) {
            if has_policy(dir) {
                return Some(dir.to_path_buf());
            }
        }
    }
    let built = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../..");
    let built = joinery_protocol::paths::resolve(&built);
    if has_policy(&built) {
        return Some(built);
    }
    None
}

/// The engine root: `$JOINERY_ROOT`, the nearest ancestor of this binary with
/// `policy/denylist.toml`, or the checkout it was built from. Without one the
/// policy files can't be read, and the gate refuses every call (fail-closed).
pub fn root() -> Result<&'static Path, String> {
    static ROOT: OnceLock<Option<PathBuf>> = OnceLock::new();
    ROOT.get_or_init(find)
        .as_deref()
        .ok_or_else(|| "Joinery's policy folder was not found (set JOINERY_ROOT)".to_string())
}
