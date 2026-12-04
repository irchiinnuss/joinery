//! The user's own approval for one stopped generative target
//! (`joinery/generative_approval.py`, ADR 0095): the read side the gate uses.
//!
//! Recording an approval (`joinery approve generation`) stays with the Python
//! command for now; the Rust CLI hands that command to it unchanged.

use crate::policy::{generative_names, load_denylist, normalise, Denylist};
use crate::verdict::{Severity, Verdict};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// Where a project's approvals live.
pub const RECORD: &str = ".joinery/generative-approval.json";

/// `art_approval.owner`: the project a change's stage belongs to.
pub fn owner(project: &Path) -> PathBuf {
    let parts: Vec<String> = project
        .components()
        .map(|c| c.as_os_str().to_string_lossy().into_owned())
        .collect();
    let n = parts.len();
    if n >= 4
        && parts[n - 1] == "stage"
        && parts[n - 3] == "transactions"
        && parts[n - 4] == ".joinery"
    {
        let mut out = project.to_path_buf();
        for _ in 0..4 {
            out.pop();
        }
        return out;
    }
    project.to_path_buf()
}

/// `_canon(target)`: the target as a stop would name it.
pub fn canon(target: &str, denylist: &Denylist) -> String {
    let text = crate::pyre::strip(target).to_lowercase();
    if text.is_empty() {
        return String::new();
    }
    for host in denylist.hosts.iter().chain(&denylist.assets) {
        if text == *host || text.ends_with(&format!(".{host}")) {
            return host.clone();
        }
    }
    let name = normalise(&text);
    if denylist.packages.contains(&name) || generative_names(denylist).contains(&name) {
        return name;
    }
    if let Some((server, tool)) = text.split_once('/') {
        if !tool.is_empty() {
            return format!("{}/{}", canon(server, denylist), tool);
        }
    }
    name
}

fn covers(grant: &str, target: &str) -> bool {
    !grant.is_empty()
        && !target.is_empty()
        && (grant == target || target.starts_with(&format!("{grant}/")))
}

fn grants(project: &Path) -> Vec<serde_json::Map<String, Value>> {
    let Some(Value::Object(raw)) = joinery_protocol::fsio::read_json(&owner(project).join(RECORD))
    else {
        return Vec::new();
    };
    match raw.get("grants") {
        Some(Value::Array(items)) => items
            .iter()
            .filter_map(|g| g.as_object().cloned())
            .collect(),
        _ => Vec::new(),
    }
}

fn field(grant: &serde_json::Map<String, Value>, key: &str) -> String {
    match grant.get(key) {
        None => String::new(),
        some => joinery_protocol::py::str_of(some),
    }
}

fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn digits(text: &str, at: usize, n: usize) -> Option<i64> {
    let part = text.get(at..at + n)?;
    part.chars()
        .all(|c| c.is_ascii_digit())
        .then(|| part.parse().ok())?
}

/// `datetime.fromisoformat(text)` as microseconds since the epoch (UTC for a
/// naive time). Only a subset Python certainly accepts is read; anything else is
/// `None`, which leaves the stop in place (the safe direction).
pub fn fromisoformat_micros(text: &str) -> Option<i64> {
    if !text.is_ascii() {
        return None;
    }
    let year = digits(text, 0, 4)?;
    if text.get(4..5)? != "-" || text.get(7..8)? != "-" {
        return None;
    }
    let month = digits(text, 5, 2)?;
    let day = digits(text, 8, 2)?;
    let dim = [
        31,
        if (year % 4 == 0 && year % 100 != 0) || year % 400 == 0 {
            29
        } else {
            28
        },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    if !(1..=12).contains(&month) || day < 1 || day > dim[(month - 1) as usize] || year < 1 {
        return None;
    }
    let mut micros = days_from_civil(year, month, day) * 86_400_000_000;
    let rest = &text[10..];
    if rest.is_empty() {
        return Some(micros);
    }
    let sep = rest.as_bytes()[0];
    if sep != b'T' && sep != b' ' {
        return None;
    }
    let time = &rest[1..];
    let hour = digits(time, 0, 2)?;
    let mut at = 2;
    let (mut minute, mut second, mut frac) = (0, 0, 0);
    if time.get(at..at + 1) == Some(":") {
        minute = digits(time, at + 1, 2)?;
        at += 3;
        if time.get(at..at + 1) == Some(":") {
            second = digits(time, at + 1, 2)?;
            at += 3;
            if time.get(at..at + 1) == Some(".") {
                let start = at + 1;
                let len = time[start..]
                    .chars()
                    .take_while(|c| c.is_ascii_digit())
                    .count();
                if len != 3 && len != 6 {
                    return None;
                }
                let value: i64 = time[start..start + len].parse().ok()?;
                frac = if len == 3 { value * 1000 } else { value };
                at = start + len;
            }
        }
    }
    if hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    micros += ((hour * 60 + minute) * 60 + second) * 1_000_000 + frac;
    let zone = &time[at..];
    let offset = match zone {
        "" | "Z" => 0,
        _ => {
            let sign = match zone.as_bytes()[0] {
                b'+' => 1,
                b'-' => -1,
                _ => return None,
            };
            if zone.len() != 6 || zone.get(3..4) != Some(":") {
                return None;
            }
            let h = digits(zone, 1, 2)?;
            let m = digits(zone, 4, 2)?;
            if h > 23 || m > 59 {
                return None;
            }
            sign * (h * 60 + m) * 60_000_000
        }
    };
    Some(micros - offset)
}

fn now_micros() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_micros() as i64)
        .unwrap_or(0)
}

fn unexpired(grant: &serde_json::Map<String, Value>, now: i64) -> bool {
    if crate::pyre::strip(&field(grant, "approved_by")).is_empty() {
        return false;
    }
    match fromisoformat_micros(&field(grant, "expires")) {
        Some(expires) => expires > now,
        None => false,
    }
}

/// `granted(project, target)`.
pub fn granted(project: &Path, target: &str) -> Result<bool, String> {
    if target.is_empty() {
        return Ok(false);
    }
    let denylist = load_denylist()?;
    let want = canon(target, &denylist);
    if want.is_empty() {
        return Ok(false);
    }
    let now = now_micros();
    Ok(grants(project)
        .iter()
        .any(|g| covers(&canon(&field(g, "target"), &denylist), &want) && unexpired(g, now)))
}

/// `released(project, verdict)`: a generative stop on a target the user approved.
pub fn released(project: &Path, verdict: Option<&Verdict>) -> Result<bool, String> {
    match verdict {
        Some(v) if v.severity == Severity::Stop => granted(project, &v.target),
        _ => Ok(false),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn grant_file(dir: &Path, target: &str, by: &str, expires: &str) {
        joinery_protocol::fsio::atomic_json(
            &dir.join(RECORD),
            &json!({"version": 1, "grants": [{"target": target, "approved_by": by, "expires": expires}]}),
        )
        .unwrap();
    }

    #[test]
    fn a_grant_covers_only_its_own_target_until_it_expires() {
        let denylist = load_denylist().unwrap();
        let host = denylist.hosts[0].clone();
        let other = denylist.hosts[1].clone();
        let dir = tempfile::tempdir().unwrap();
        grant_file(dir.path(), &host, "Ana", "2999-01-01T00:00:00+00:00");
        assert!(granted(dir.path(), &host).unwrap());
        assert!(granted(dir.path(), &format!("api.{host}")).unwrap());
        assert!(!granted(dir.path(), &other).unwrap());
        grant_file(dir.path(), &host, "Ana", "2000-01-01T00:00:00+00:00");
        assert!(!granted(dir.path(), &host).unwrap());
        grant_file(dir.path(), &host, " ", "2999-01-01T00:00:00+00:00");
        assert!(!granted(dir.path(), &host).unwrap());
    }

    #[test]
    fn a_stage_reads_its_owners_approvals() {
        let p = Path::new("/p/.joinery/transactions/abc/stage");
        assert_eq!(owner(p), Path::new("/p"));
        assert_eq!(owner(Path::new("/p/x")), Path::new("/p/x"));
    }

    #[test]
    fn isoformat_subset() {
        assert_eq!(
            fromisoformat_micros("1970-01-01T00:00:01+00:00"),
            Some(1_000_000)
        );
        assert_eq!(fromisoformat_micros("1970-01-01T01:00:00+01:00"), Some(0));
        assert_eq!(fromisoformat_micros("1970-01-01"), Some(0));
        assert_eq!(fromisoformat_micros("nonsense"), None);
    }
}
