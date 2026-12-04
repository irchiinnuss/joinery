//! Python value semantics for loosely typed JSON payload fields.

use crate::pyjson::float_repr;
use serde_json::{Map, Value};

/// Python truthiness: `None`, `False`, `0`, `""`, `[]` and `{}` are false.
pub fn truthy(value: &Value) -> bool {
    match value {
        Value::Null => false,
        Value::Bool(b) => *b,
        Value::Number(n) => n.as_f64().is_some_and(|f| f != 0.0),
        Value::String(s) => !s.is_empty(),
        Value::Array(a) => !a.is_empty(),
        Value::Object(o) => !o.is_empty(),
    }
}

/// `a or b`: the first truthy value, else the last one.
pub fn or<'a>(values: &[Option<&'a Value>]) -> Option<&'a Value> {
    let mut last = None;
    for value in values {
        last = *value;
        if let Some(v) = value {
            if truthy(v) {
                return Some(v);
            }
        }
    }
    last
}

/// `str(value)` for a JSON value (`None` for a missing one).
pub fn str_of(value: Option<&Value>) -> String {
    match value {
        None | Some(Value::Null) => "None".into(),
        Some(Value::String(s)) => s.clone(),
        Some(other) => repr(other),
    }
}

/// `str(a or b or "")`: the common way the hook reads a field.
pub fn str_or(values: &[Option<&Value>]) -> String {
    match or(values) {
        Some(v) if truthy(v) => str_of(Some(v)),
        _ => String::new(),
    }
}

/// `repr(value)` as Python would print the decoded JSON value.
pub fn repr(value: &Value) -> String {
    match value {
        Value::Null => "None".into(),
        Value::Bool(true) => "True".into(),
        Value::Bool(false) => "False".into(),
        Value::Number(n) => {
            if let Some(i) = n.as_i64() {
                i.to_string()
            } else if let Some(u) = n.as_u64() {
                u.to_string()
            } else {
                float_repr(n.as_f64().unwrap_or(0.0))
            }
        }
        Value::String(s) => str_repr(s),
        Value::Array(items) => {
            let inner: Vec<String> = items.iter().map(repr).collect();
            format!("[{}]", inner.join(", "))
        }
        Value::Object(map) => {
            let inner: Vec<String> = map
                .iter()
                .map(|(k, v)| format!("{}: {}", str_repr(k), repr(v)))
                .collect();
            format!("{{{}}}", inner.join(", "))
        }
    }
}

/// `repr(str)`: single quotes unless the text holds one and no double quote.
pub fn str_repr(text: &str) -> String {
    let quote = if text.contains('\'') && !text.contains('"') {
        '"'
    } else {
        '\''
    };
    let mut out = String::new();
    out.push(quote);
    for ch in text.chars() {
        match ch {
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if c == quote => {
                out.push('\\');
                out.push(c);
            }
            c if (c as u32) < 0x20 || c as u32 == 0x7f => {
                out.push_str(&format!("\\x{:02x}", c as u32));
            }
            c => out.push(c),
        }
    }
    out.push(quote);
    out
}

/// A field as a JSON object, when it is one.
pub fn as_object(value: Option<&Value>) -> Option<&Map<String, Value>> {
    value.and_then(Value::as_object)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn or_picks_the_first_truthy() {
        let a = json!("");
        let b = json!("x");
        assert_eq!(or(&[Some(&a), Some(&b)]), Some(&b));
        assert_eq!(str_or(&[Some(&a), None]), "");
        assert_eq!(str_or(&[Some(&json!(5))]), "5");
    }

    #[test]
    fn repr_matches_python() {
        assert_eq!(
            repr(&json!({"a": [true, null, 1.5, "it's"]})),
            "{'a': [True, None, 1.5, \"it's\"]}"
        );
    }
}
