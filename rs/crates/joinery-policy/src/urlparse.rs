//! `urllib.parse.urlsplit(url).hostname`, as CPython 3.12 computes it.

use joinery_protocol::py::str_repr;
use std::net::{IpAddr, Ipv6Addr};

fn split_netloc(url: &[char], start: usize) -> String {
    let mut delim = url.len();
    for c in ['/', '?', '#'] {
        if let Some(i) = url[start..].iter().position(|&x| x == c) {
            delim = delim.min(start + i);
        }
    }
    url[start..delim].iter().collect()
}

fn after_at(netloc: &str) -> &str {
    match netloc.rfind('@') {
        Some(i) => &netloc[i + 1..],
        None => netloc,
    }
}

fn not_an_address(hostname: &str) -> String {
    format!(
        "{} does not appear to be an IPv4 or IPv6 address",
        str_repr(hostname)
    )
}

fn check_bracketed_host(hostname: &str) -> Result<(), String> {
    if let Some(rest) = hostname.strip_prefix('v') {
        // \Av[a-fA-F0-9]+\..+\Z
        let hex_end = rest
            .char_indices()
            .find(|(_, c)| !c.is_ascii_hexdigit())
            .map(|(i, _)| i)
            .unwrap_or(rest.len());
        let tail = rest.get(hex_end + 1..).unwrap_or("");
        let ok = hex_end > 0
            && rest[hex_end..].starts_with('.')
            && !tail.is_empty()
            && !tail.contains('\n');
        return if ok {
            Ok(())
        } else {
            Err("IPvFuture address is invalid".into())
        };
    }
    let (address, zone) = match hostname.split_once('%') {
        Some((a, z)) => (a, Some(z)),
        None => (hostname, None),
    };
    if zone == Some("") || zone.is_some_and(|z| z.contains('/')) {
        return Err(not_an_address(hostname));
    }
    match address.parse::<IpAddr>() {
        Ok(IpAddr::V4(_)) if zone.is_none() => Err("An IPv4 address cannot be in brackets".into()),
        Ok(IpAddr::V6(_)) => Ok(()),
        _ => {
            if zone.is_some() && address.parse::<Ipv6Addr>().is_ok() {
                return Ok(());
            }
            Err(not_an_address(hostname))
        }
    }
}

fn check_bracketed_netloc(netloc: &str) -> Result<(), String> {
    let host_port = after_at(netloc);
    let hostname = match host_port.split_once('[') {
        Some((before, bracketed)) => {
            if !before.is_empty() {
                return Err("Invalid IPv6 URL".into());
            }
            let (hostname, port) = bracketed.split_once(']').unwrap_or((bracketed, ""));
            if !port.is_empty() && !port.starts_with(':') {
                return Err("Invalid IPv6 URL".into());
            }
            hostname
        }
        None => host_port
            .split_once(':')
            .map(|(h, _)| h)
            .unwrap_or(host_port),
    };
    check_bracketed_host(hostname)
}

fn check_netloc(netloc: &str) -> Result<(), String> {
    use unicode_normalization::UnicodeNormalization;
    if netloc.is_empty() || netloc.is_ascii() {
        return Ok(());
    }
    let n: String = netloc.chars().filter(|c| !"@:#?".contains(*c)).collect();
    let normalized: String = n.nfkc().collect();
    if n != normalized && normalized.chars().any(|c| "/?#@:".contains(c)) {
        return Err(format!(
            "netloc '{netloc}' contains invalid characters under NFKC normalization"
        ));
    }
    Ok(())
}

/// `urlsplit(url).netloc`, or `Err` with the `ValueError` message Python raises.
pub fn netloc(url: &str) -> Result<String, String> {
    let trimmed = url.trim_start_matches(|c: char| (c as u32) <= 0x20);
    let cleaned: Vec<char> = trimmed
        .chars()
        .filter(|c| !matches!(c, '\t' | '\r' | '\n'))
        .collect();
    let mut rest: &[char] = &cleaned;
    if let Some(i) = rest.iter().position(|&c| c == ':') {
        if i > 0
            && rest[0].is_ascii_alphabetic()
            && rest[..i]
                .iter()
                .all(|c| c.is_ascii_alphanumeric() || "+-.".contains(*c))
        {
            rest = &rest[i + 1..];
        }
    }
    let mut netloc = String::new();
    if rest.len() >= 2 && rest[0] == '/' && rest[1] == '/' {
        netloc = split_netloc(rest, 2);
        let open = netloc.contains('[');
        let close = netloc.contains(']');
        if open != close {
            return Err("Invalid IPv6 URL".into());
        }
        if open {
            check_bracketed_netloc(&netloc)?;
        }
    }
    check_netloc(&netloc)?;
    Ok(netloc)
}

/// `urlsplit(url).hostname`: `None` when there is none.
pub fn hostname(url: &str) -> Result<Option<String>, String> {
    let netloc = netloc(url)?;
    let host_info = after_at(&netloc);
    let host = match host_info.split_once('[') {
        Some((_, bracketed)) => bracketed
            .split_once(']')
            .map(|(h, _)| h)
            .unwrap_or(bracketed),
        None => host_info
            .split_once(':')
            .map(|(h, _)| h)
            .unwrap_or(host_info),
    };
    if host.is_empty() {
        return Ok(None);
    }
    Ok(Some(match host.split_once('%') {
        Some((h, zone)) => format!("{}%{}", h.to_lowercase(), zone),
        None => host.to_lowercase(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hostnames_match_python() {
        let h = |u: &str| hostname(u).unwrap();
        assert_eq!(
            h("https://API.Example.test/v2/x"),
            Some("api.example.test".into())
        );
        assert_eq!(h("https://u:p@host.test:8080/x"), Some("host.test".into()));
        assert_eq!(
            h("https://docs.example.org/?q=other.test"),
            Some("docs.example.org".into())
        );
        assert_eq!(h("example.test/x"), None);
        assert_eq!(h("http://[::1]:80/"), Some("::1".into()));
        assert!(hostname("http://[::1/").is_err());
        assert!(hostname("http://[127.0.0.1]/").is_err());
    }
}
