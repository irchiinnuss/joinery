//! Python `re` behaviour on top of `fancy-regex` (lookaround) and `regex`.

pub use fancy_regex::Regex;

/// A lazily compiled, process-wide pattern.
#[macro_export]
macro_rules! lazy_re {
    ($name:ident, $pattern:expr) => {
        fn $name() -> &'static $crate::pyre::Regex {
            static RE: std::sync::OnceLock<$crate::pyre::Regex> = std::sync::OnceLock::new();
            RE.get_or_init(|| $crate::pyre::Regex::new($pattern).expect("valid pattern"))
        }
    };
}

/// `re.search(pattern, text) is not None`.
pub fn search(re: &Regex, text: &str) -> bool {
    re.is_match(text).unwrap_or(false)
}

/// Python's `str.isspace` for one character (`\x1c`..`\x1f` count, unlike Rust).
pub fn is_space(c: char) -> bool {
    c.is_whitespace() || ('\u{1c}'..='\u{1f}').contains(&c)
}

/// `str.strip()`.
pub fn strip(text: &str) -> &str {
    text.trim_matches(is_space)
}

/// `str.split()`: runs of whitespace separate words.
pub fn split_ws(text: &str) -> Vec<String> {
    text.split(is_space)
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

/// Python's `\w` for one character.
pub fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Round half to even, as Python's `round(x)` does for a float.
pub fn round_half_even(value: f64) -> i64 {
    let floor = value.floor();
    let diff = value - floor;
    let rounded = if diff > 0.5 {
        floor + 1.0
    } else if diff < 0.5 || (floor as i64) % 2 == 0 {
        floor
    } else {
        floor + 1.0
    };
    rounded as i64
}

/// `re.fullmatch(r"[A-Za-z_][A-Za-z0-9_]*=\S*", word)`: a `VAR=value` word.
pub fn is_env_assignment(word: &str) -> bool {
    let mut chars = word.chars();
    match chars.next() {
        Some(c) if c.is_ascii_alphabetic() || c == '_' => {}
        _ => return false,
    }
    let rest: String = chars.collect();
    let Some(eq) = rest.find('=') else {
        return false;
    };
    rest[..eq]
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || c == '_')
        && !rest[eq + 1..].chars().any(is_space)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rounding_is_bankers() {
        assert_eq!(round_half_even(32.5), 32);
        assert_eq!(round_half_even(33.5), 34);
        assert_eq!(round_half_even(0.4), 0);
        assert_eq!(round_half_even(2.6), 3);
    }

    #[test]
    fn env_assignments() {
        assert!(is_env_assignment("LC_ALL=C"));
        assert!(is_env_assignment("A="));
        assert!(!is_env_assignment("=x"));
        assert!(!is_env_assignment("1A=x"));
        assert!(!is_env_assignment("A-B=x"));
    }
}
