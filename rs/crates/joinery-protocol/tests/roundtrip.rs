//! Round trips against fixtures written by bridge/protocol.py (tests/gen_fixtures.py):
//! every line decodes to its typed message, and encodes back to the same JSON.

use joinery_protocol::{encode, Frame, HostEvent, Incoming, LineDecoder, UiMessage};
use serde_json::Value;

const HOST: &str = include_str!("fixtures/host_events.jsonl");
const UI: &str = include_str!("fixtures/ui_messages.jsonl");

fn frames(text: &str, chunk: usize) -> Vec<Frame> {
    let mut decoder = LineDecoder::new();
    let mut out = Vec::new();
    for piece in text.as_bytes().chunks(chunk) {
        for frame in decoder.push(piece) {
            out.push(frame.expect("fixture line decodes"));
        }
    }
    out.extend(decoder.finish());
    out
}

#[test]
fn every_host_event_is_typed_and_round_trips() {
    let originals: Vec<Value> = HOST
        .lines()
        .map(|l| serde_json::from_str(l).unwrap())
        .collect();
    // Odd chunk sizes cut lines (and multi-byte escapes) at every place.
    for chunk in [1, 7, 64, 4096] {
        let decoded = frames(HOST, chunk);
        assert_eq!(decoded.len(), originals.len(), "chunk {chunk}");
        for (frame, original) in decoded.iter().zip(&originals) {
            let Frame::Event(incoming) = frame else {
                panic!("noise for {original}");
            };
            let Incoming::Known(event) = incoming else {
                panic!("untyped: {original}");
            };
            assert_eq!(incoming.kind(), original["kind"].as_str().unwrap());
            let line = encode(event).unwrap();
            let back: Value = serde_json::from_slice(&line).unwrap();
            assert_eq!(&back, original);
            // And decodes once more to the same typed event.
            assert_eq!(&serde_json::from_value::<HostEvent>(back).unwrap(), event);
        }
    }
}

#[test]
fn every_protocol_kind_is_covered_by_a_fixture() {
    let kinds: std::collections::BTreeSet<String> = HOST
        .lines()
        .map(|l| {
            serde_json::from_str::<Value>(l).unwrap()["kind"]
                .as_str()
                .unwrap()
                .to_owned()
        })
        .collect();
    for kind in HostEvent::KINDS {
        assert!(kinds.contains(*kind), "no fixture for {kind}");
    }
}

#[test]
fn ui_messages_round_trip() {
    for line in UI.lines() {
        let original: Value = serde_json::from_str(line).unwrap();
        let message: UiMessage = serde_json::from_value(original.clone()).unwrap();
        match original["kind"].as_str().unwrap() {
            "decision" => assert!(matches!(message, UiMessage::Decision { .. })),
            // Cancel() dumps no fields; the typed form omits `all` when false.
            "cancel" => assert!(matches!(message, UiMessage::Cancel { all: false })),
            _ => {}
        }
        let back: Value = serde_json::from_slice(&encode(&message).unwrap()).unwrap();
        assert_eq!(back, original);
    }
}

#[test]
fn unknown_kinds_pass_through_untouched() {
    let line = r#"{"kind": "connection", "state": "connected", "agent": "claude", "models": [], "parallel": 2}"#;
    let decoded = frames(&format!("{line}\n"), 5);
    let Frame::Event(incoming @ Incoming::Other { .. }) = &decoded[0] else {
        panic!("{decoded:?}");
    };
    assert_eq!(incoming.kind(), "connection");
    assert_eq!(
        incoming.to_value(),
        serde_json::from_str::<Value>(line).unwrap()
    );
}

#[test]
fn a_known_kind_with_extra_fields_is_kept_raw() {
    // The host adds fields to some events (a notice's task_id); nothing is lost.
    let line =
        r#"{"kind": "message", "text": "x", "level": "warn", "details": "", "task_id": "t"}"#;
    let incoming = Incoming::from_value(serde_json::from_str(line).unwrap());
    assert!(matches!(incoming, Incoming::Other { .. }));
    assert_eq!(incoming.to_value()["task_id"], "t");
}
