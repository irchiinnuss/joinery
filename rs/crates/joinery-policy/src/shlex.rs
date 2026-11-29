//! `shlex.quote`, `shlex.join` and `shlex.split` (POSIX mode), as CPython 3.12.

/// `shlex.quote(s)`.
pub fn quote(text: &str) -> String {
    if text.is_empty() {
        return "''".into();
    }
    let safe = text
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || "_@%+=:,./-".contains(c));
    if safe {
        return text.into();
    }
    format!("'{}'", text.replace('\'', "'\"'\"'"))
}

/// `shlex.join(argv)`.
pub fn join(argv: &[String]) -> String {
    argv.iter().map(|a| quote(a)).collect::<Vec<_>>().join(" ")
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum State {
    Space,
    Word,
    Quote(char),
    Escape,
    Done,
}

/// `shlex.split(s)`: `Err` with Python's message where it raises `ValueError`.
pub fn split(text: &str) -> Result<Vec<String>, String> {
    let chars: Vec<char> = text.chars().collect();
    let mut pos = 0usize;
    let mut tokens = Vec::new();
    loop {
        // One `read_token` call.
        let mut state = State::Space;
        let mut token = String::new();
        let mut quoted = false;
        let mut escaped_state = State::Word;
        loop {
            let next = chars.get(pos).copied();
            if next.is_some() {
                pos += 1;
            }
            match state {
                State::Done => break,
                State::Space => match next {
                    None => {
                        state = State::Done;
                        break;
                    }
                    Some(c) if " \t\r\n".contains(c) => {
                        if !token.is_empty() || quoted {
                            break;
                        }
                    }
                    Some('\\') => {
                        escaped_state = State::Word;
                        state = State::Escape;
                    }
                    Some(c) if c == '\'' || c == '"' => state = State::Quote(c),
                    Some(c) => {
                        token.push(c);
                        state = State::Word;
                    }
                },
                State::Quote(q) => {
                    quoted = true;
                    match next {
                        None => return Err("No closing quotation".into()),
                        Some(c) if c == q => state = State::Word,
                        Some('\\') if q == '"' => {
                            escaped_state = state;
                            state = State::Escape;
                        }
                        Some(c) => token.push(c),
                    }
                }
                State::Escape => match next {
                    None => return Err("No escaped character".into()),
                    Some(c) => {
                        if let State::Quote(q) = escaped_state {
                            if c != '\\' && c != q {
                                token.push('\\');
                            }
                        }
                        token.push(c);
                        state = escaped_state;
                    }
                },
                State::Word => match next {
                    None => {
                        state = State::Done;
                        break;
                    }
                    Some(c) if " \t\r\n".contains(c) => {
                        if !token.is_empty() || quoted {
                            break;
                        }
                        state = State::Space;
                    }
                    Some(c) if c == '\'' || c == '"' => state = State::Quote(c),
                    Some('\\') => {
                        escaped_state = State::Word;
                        state = State::Escape;
                    }
                    Some(c) => token.push(c),
                },
            }
        }
        if state == State::Done && token.is_empty() && !quoted {
            return Ok(tokens);
        }
        tokens.push(token);
        if state == State::Done {
            return Ok(tokens);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn s(v: &[&str]) -> Vec<String> {
        v.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn split_matches_python() {
        assert_eq!(
            split("a 'b c' \"d\\\"e\" f\\ g").unwrap(),
            s(&["a", "b c", "d\"e", "f g"])
        );
        assert_eq!(split("''").unwrap(), s(&[""]));
        assert_eq!(split("  ").unwrap(), Vec::<String>::new());
        assert_eq!(split("\"a\\b\"").unwrap(), s(&["a\\b"]));
        assert!(split("'oops").is_err());
        assert_eq!(split("x'y'z").unwrap(), s(&["xyz"]));
        assert_eq!(split("a  b ").unwrap(), s(&["a", "b"]));
    }

    #[test]
    fn quote_matches_python() {
        assert_eq!(quote("pkg==0.30"), "pkg==0.30");
        assert_eq!(quote("a b"), "'a b'");
        assert_eq!(quote("it's"), "'it'\"'\"'s'");
        assert_eq!(quote("é"), "'é'");
    }
}
