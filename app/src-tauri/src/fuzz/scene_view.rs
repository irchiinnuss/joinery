//! Property tests of the scene view's pure parts: the renderer's replies, the
//! webview's requests and the strings that go into a window's address.

use std::io::Cursor;

use proptest::prelude::*;
use serde_json::{json, Value};

use super::*;
use crate::fuzzing;

fn json_value() -> impl Strategy<Value = Value> {
    let leaf = prop_oneof![
        Just(Value::Null),
        any::<bool>().prop_map(Value::Bool),
        any::<i64>().prop_map(Value::from),
        ".{0,8}".prop_map(Value::String),
        prop::sample::select(&["frame", "pick", "set", "open", "quit", "eval"][..]).prop_map(|s| Value::String(s.into())),
    ];
    leaf.prop_recursive(3, 24, 6, |inner| {
        prop_oneof![
            prop::collection::vec(inner.clone(), 0..4).prop_map(Value::Array),
            prop::collection::btree_map(prop_oneof![Just("op".to_owned()), Just("slot".to_owned()), Just("scene".to_owned()), Just("node".to_owned()), ".{0,6}"], inner, 0..5)
                .prop_map(|m| Value::Object(m.into_iter().collect())),
        ]
    })
}

proptest! {
    #![proptest_config(fuzzing::config())]

    /// Any bytes from the renderer: no panic, and a reply never takes more than it announced.
    #[test]
    fn fuzz_replies_are_read_without_panics(head in json_value(), extra in prop::collection::vec(any::<u8>(), 0..64), noise in prop::collection::vec(any::<u8>(), 0..64), raw in any::<bool>()) {
        let mut wire = if raw { noise.clone() } else { let mut w = serde_json::to_vec(&head).unwrap(); w.push(b'\n'); w };
        wire.extend_from_slice(&extra);
        let mut pending = Vec::new();
        if let Ok((got, payload)) = read_reply(&mut Cursor::new(wire), &mut pending) {
            let need = got.get("bytes").and_then(Value::as_u64).unwrap_or(0) as usize;
            prop_assert_eq!(payload.len(), need);
        }
        let packed = pack(&head, &extra);
        let n = u32::from_le_bytes(packed[..4].try_into().unwrap()) as usize;
        prop_assert_eq!(serde_json::from_slice::<Value>(&packed[4..4 + n]).unwrap(), head);
        prop_assert_eq!(&packed[4 + n..], &extra[..]);
    }

    /// A webview request passes only with a known op, and only with known keys.
    #[test]
    fn fuzz_requests_carry_only_known_keys(request in json_value()) {
        if let Ok(Value::Object(m)) = checked(&request) {
            let op = m.get("op").and_then(Value::as_str).unwrap_or("");
            prop_assert!(["frame", "pick", "get", "set", "drag", "close"].contains(&op));
            prop_assert!(!m.contains_key("scene"), "{:?}", m);
        }
    }

    /// A query value encodes to unreserved characters and %XX only, and decodes back.
    #[test]
    fn fuzz_percent_encoding_goes_back(value in any::<String>()) {
        let encoded = percent(&value);
        prop_assert!(encoded.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.~%".contains(&b)));
        let mut bytes = Vec::new();
        let mut it = encoded.bytes();
        while let Some(b) = it.next() {
            if b == b'%' {
                let hex = [it.next().unwrap(), it.next().unwrap()];
                bytes.push(u8::from_str_radix(std::str::from_utf8(&hex).unwrap(), 16).unwrap());
            } else {
                bytes.push(b);
            }
        }
        prop_assert_eq!(String::from_utf8(bytes).unwrap(), value.clone());
        let _ = lower_first(&value);
        let request = open_request(&value, &value, true, &value);
        prop_assert!(request.get("frame").is_none() || matches!(value.as_str(), "level" | "object"));
    }

    /// Edits to any scene text: no panic, whatever the nodes and values.
    #[test]
    fn fuzz_edits_to_any_scene_are_safe(text in fuzzing::text(vec!["[gd_scene format=3]\n\n[node name=\"A\" type=\"Node3D\"]\n\n[node name=\"B\" type=\"Node3D\" parent=\".\"]\ntransform = Transform3D(1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0)\n".into()]), node in prop::sample::select(&[".", "B", "A", "", "B/..", "../x"][..]), value in proptest::option::of(".{0,12}")) {
        let edits = [NodeEdit { node: node.to_owned(), resource: Vec::new(), props: [("transform".to_owned(), value)].into_iter().collect(), order: Vec::new() }];
        // (What a write keeps and changes is checked in scene_tscn's own properties.)
        let _ = apply_edits(&text, &edits);
    }
}

#[test]
fn a_reply_announcing_too_much_is_refused_before_reading_it() {
    let wire = format!("{}\n", json!({"ok": true, "bytes": MAX_PAYLOAD + 1}));
    let mut pending = Vec::new();
    assert!(read_reply(&mut Cursor::new(wire.into_bytes()), &mut pending).is_err());
    // A head that never ends is refused once it passes a megabyte.
    let endless = vec![b'x'; 2 * 1024 * 1024];
    assert!(read_reply(&mut Cursor::new(endless), &mut Vec::new()).is_err());
}
