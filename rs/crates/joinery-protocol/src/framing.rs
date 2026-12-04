//! Newline-delimited JSON framing, as bridge/stdio.py reads and writes it.
//!
//! The host writes `json.dumps(event)` followed by `\n` and reads lines of at
//! most 1,000,000 bytes (`asyncio.StreamReader(limit=1_000_000)`).

use crate::messages::Incoming;
use serde::Serialize;
use serde_json::Value;

/// The longest line either side accepts, newline excluded.
pub const MAX_LINE: usize = 1_000_000;

#[derive(Debug, thiserror::Error)]
pub enum FrameError {
    #[error("chat line exceeds the message size limit ({0} bytes)")]
    TooLong(usize),
    #[error("could not encode chat line: {0}")]
    Encode(#[from] serde_json::Error),
    #[error("chat input failed: {0}")]
    Io(#[from] std::io::Error),
}

/// One decoded line. Each is handed on once as it is read, so the size of the
/// event variant (a trail line's fields) costs nothing worth boxing for.
#[derive(Debug, Clone, PartialEq)]
#[allow(clippy::large_enum_variant)]
pub enum Frame {
    /// A JSON object line.
    Event(Incoming),
    /// A line that isn't a JSON object (a stray print from a tool, uv's own
    /// output). Kept for logs, never treated as an event.
    Noise(String),
}

impl Frame {
    pub fn parse(line: &[u8]) -> Frame {
        let mut end = line.len();
        while end > 0 && matches!(line[end - 1], b'\r' | b'\n') {
            end -= 1;
        }
        let line = &line[..end];
        // Straight from the bytes; text is only made for a line that isn't JSON.
        match serde_json::from_slice::<Value>(line) {
            Ok(value @ Value::Object(_)) => Frame::Event(Incoming::from_value(value)),
            _ => Frame::Noise(String::from_utf8_lossy(line).into_owned()),
        }
    }
}

/// One message as a line: compact JSON plus `\n`. serde_json escapes control
/// characters, so the JSON itself never holds a raw newline.
pub fn encode<T: Serialize>(message: &T) -> Result<Vec<u8>, FrameError> {
    let mut bytes = serde_json::to_vec(message)?;
    if bytes.len() > MAX_LINE {
        return Err(FrameError::TooLong(bytes.len()));
    }
    bytes.push(b'\n');
    Ok(bytes)
}

/// Splits a byte stream into frames, however the reads cut it.
#[derive(Debug, Default)]
pub struct LineDecoder {
    buffer: Vec<u8>,
    /// Skipping the rest of an over-long line until its newline.
    discarding: bool,
}

impl LineDecoder {
    pub fn new() -> Self {
        Self::default()
    }

    /// Feed bytes; returns the frames completed by them. An over-long line is
    /// reported once as an error and its bytes are dropped.
    pub fn push(&mut self, bytes: &[u8]) -> Vec<Result<Frame, FrameError>> {
        let mut out = Vec::new();
        let mut rest = bytes;
        while let Some(at) = rest.iter().position(|b| *b == b'\n') {
            let (head, tail) = rest.split_at(at);
            rest = &tail[1..];
            if self.discarding {
                self.discarding = false;
                self.buffer.clear();
                continue;
            }
            self.buffer.extend_from_slice(head);
            if self.buffer.len() > MAX_LINE {
                out.push(Err(FrameError::TooLong(self.buffer.len())));
            } else if !self.buffer.iter().all(u8::is_ascii_whitespace) {
                out.push(Ok(Frame::parse(&self.buffer)));
            }
            self.buffer.clear();
        }
        if !self.discarding {
            self.buffer.extend_from_slice(rest);
            if self.buffer.len() > MAX_LINE {
                out.push(Err(FrameError::TooLong(self.buffer.len())));
                self.buffer.clear();
                self.discarding = true;
            }
        }
        out
    }

    /// The stream ended: a last line without a newline still counts.
    pub fn finish(&mut self) -> Option<Frame> {
        let line = std::mem::take(&mut self.buffer);
        let discarded = std::mem::replace(&mut self.discarding, false);
        if discarded || line.iter().all(u8::is_ascii_whitespace) {
            None
        } else {
            Some(Frame::parse(&line))
        }
    }
}

/// Read frames from an async stream until EOF, calling `on_frame` for each.
#[cfg(feature = "async")]
pub async fn read_frames<R, F>(mut reader: R, mut on_frame: F) -> Result<(), FrameError>
where
    R: tokio::io::AsyncRead + Unpin,
    F: FnMut(Result<Frame, FrameError>),
{
    use tokio::io::AsyncReadExt;
    let mut decoder = LineDecoder::new();
    let mut chunk = vec![0u8; 64 * 1024];
    loop {
        let read = reader.read(&mut chunk).await?;
        if read == 0 {
            if let Some(frame) = decoder.finish() {
                on_frame(Ok(frame));
            }
            return Ok(());
        }
        for frame in decoder.push(&chunk[..read]) {
            on_frame(frame);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::messages::{HostEvent, UiMessage};

    #[test]
    fn splits_across_reads() {
        let mut decoder = LineDecoder::new();
        let line = br#"{"kind":"done","ok":true}"#;
        assert!(decoder.push(&line[..7]).is_empty());
        let frames = decoder.push(&[&line[7..], b"\n{\"kind\":\"quiet\"}\n".as_slice()].concat());
        assert_eq!(frames.len(), 2);
        match frames[0].as_ref().unwrap() {
            Frame::Event(Incoming::Known(HostEvent::Done(done))) => assert!(done.ok),
            other => panic!("{other:?}"),
        }
        match frames[1].as_ref().unwrap() {
            Frame::Event(Incoming::Other { kind, .. }) => assert_eq!(kind, "quiet"),
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn over_long_line_is_dropped_once() {
        let mut decoder = LineDecoder::new();
        let big = vec![b'x'; MAX_LINE + 10];
        let frames = decoder.push(&big);
        assert_eq!(frames.len(), 1);
        assert!(matches!(frames[0], Err(FrameError::TooLong(_))));
        assert!(decoder.push(b"yyy").is_empty());
        let frames = decoder.push(b"zz\n{\"kind\":\"quiet\"}\n");
        assert_eq!(frames.len(), 1);
        assert!(matches!(frames[0], Ok(Frame::Event(_))));
    }

    #[test]
    fn noise_and_crlf() {
        let mut decoder = LineDecoder::new();
        let frames = decoder.push(b"warning: something\r\n{\"kind\":\"quiet\"}\r\n\n");
        assert_eq!(frames.len(), 2);
        assert!(matches!(frames[0], Ok(Frame::Noise(ref s)) if s == "warning: something"));
        assert!(matches!(frames[1], Ok(Frame::Event(_))));
    }

    #[test]
    fn last_line_without_newline() {
        let mut decoder = LineDecoder::new();
        assert!(decoder.push(br#"{"kind":"done","ok":false}"#).is_empty());
        assert!(matches!(decoder.finish(), Some(Frame::Event(_))));
    }

    #[test]
    fn ui_messages_encode_as_chat_bridge_does() {
        let line = encode(&UiMessage::Decision {
            transaction_id: "tx1".into(),
            accept: false,
            decided_from: String::new(),
            decided_via: String::new(),
        })
        .unwrap();
        assert_eq!(
            line,
            b"{\"kind\":\"decision\",\"transaction_id\":\"tx1\",\"accept\":false}\n"
        );
        let line = encode(&UiMessage::Shutdown { keep_reviews: true }).unwrap();
        assert_eq!(line, b"{\"kind\":\"shutdown\",\"keep_reviews\":true}\n");
        let line = encode(&UiMessage::ModelsRequest).unwrap();
        assert_eq!(line, b"{\"kind\":\"models_request\"}\n");
        let line = encode(&UiMessage::Cancel { all: false }).unwrap();
        assert_eq!(line, b"{\"kind\":\"cancel\"}\n");
        let prompt = UiMessage::Prompt(crate::messages::UiPrompt {
            text: "hi\nthere".into(),
            ..Default::default()
        });
        let line = encode(&prompt).unwrap();
        assert_eq!(line.iter().filter(|b| **b == b'\n').count(), 1);
        let back: Value = serde_json::from_slice(&line).unwrap();
        assert_eq!(back["selection"]["mode"], "auto");
        assert_eq!(back["text"], "hi\nthere");
    }

    /// Joinery Remote (ADR 0093): the lines the sidebar answers a paired device's
    /// relayed action and a hand-over offer with, as chat_bridge.gd sends them.
    #[test]
    fn remote_lines_encode_as_chat_bridge_does() {
        let line = encode(&UiMessage::RemoteAck {
            reference: "a1b2c3d4e5f60718".into(),
            ok: true,
            text: "Sent.".into(),
        })
        .unwrap();
        assert_eq!(
            line,
            b"{\"kind\":\"remote_ack\",\"ref\":\"a1b2c3d4e5f60718\",\"ok\":true,\"text\":\"Sent.\"}\n"
        );
        let line = encode(&UiMessage::HandoverStop).unwrap();
        assert_eq!(line, b"{\"kind\":\"handover_stop\"}\n");
        // A device's decision names the device; the user's own click names none.
        let line = encode(&UiMessage::Decision {
            transaction_id: "tx1".into(),
            accept: true,
            decided_from: "Ana's iPhone".into(),
            decided_via: "remote:d_4f2a".into(),
        })
        .unwrap();
        let back: Value = serde_json::from_slice(&line).unwrap();
        assert_eq!(
            back,
            serde_json::json!({"kind": "decision", "transaction_id": "tx1", "accept": true,
                "decided_from": "Ana's iPhone", "decided_via": "remote:d_4f2a"})
        );
    }

    #[test]
    fn remote_lines_decode_typed() {
        let ack: UiMessage =
            serde_json::from_str(r#"{"kind":"remote_ack","ref":"r1","ok":false,"text":"Commands run at the editor."}"#).unwrap();
        assert_eq!(
            ack,
            UiMessage::RemoteAck { reference: "r1".into(), ok: false, text: "Commands run at the editor.".into() }
        );
        // `text` may be left out, as the host reads it (`data.get("text", "")`).
        let bare: UiMessage = serde_json::from_str(r#"{"kind":"remote_ack","ref":"r2","ok":true}"#).unwrap();
        assert_eq!(bare, UiMessage::RemoteAck { reference: "r2".into(), ok: true, text: String::new() });
        let stop: UiMessage = serde_json::from_str(r#"{"kind":"handover_stop"}"#).unwrap();
        assert_eq!(stop, UiMessage::HandoverStop);
        // A decision without the device fields is the user's own.
        let own: UiMessage = serde_json::from_str(r#"{"kind":"decision","transaction_id":"tx1","accept":true}"#).unwrap();
        assert!(matches!(own, UiMessage::Decision { decided_from, decided_via, .. } if decided_from.is_empty() && decided_via.is_empty()));
    }
}
