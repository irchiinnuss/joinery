//! The chat host's line decoder on a realistic stream: the fixture events from
//! bridge/protocol.py, repeated, fed in read-sized chunks. Run with
//! `cargo bench -p joinery-protocol`; a slower decoder shows up as a regression.

use criterion::{criterion_group, criterion_main, Criterion, Throughput};
use joinery_protocol::{encode, Frame, LineDecoder, UiMessage};
use std::hint::black_box;

const HOST: &str = include_str!("../tests/fixtures/host_events.jsonl");

fn stream() -> Vec<u8> {
    // ~1 MB of host output, plus streamed text deltas as a turn sends them.
    let mut out = Vec::new();
    while out.len() < 1_000_000 {
        out.extend_from_slice(HOST.as_bytes());
        for i in 0..50 {
            out.extend_from_slice(format!("{{\"kind\": \"message_delta\", \"text\": \"word {i} \", \"new_message\": false}}\n").as_bytes());
        }
    }
    out
}

fn decode(c: &mut Criterion) {
    let bytes = stream();
    let mut group = c.benchmark_group("decode");
    group.throughput(Throughput::Bytes(bytes.len() as u64));
    for chunk in [4096usize, 65_536] {
        group.bench_function(format!("chunks of {chunk}"), |b| {
            b.iter(|| {
                let mut decoder = LineDecoder::new();
                let mut events = 0usize;
                for piece in bytes.chunks(chunk) {
                    for frame in decoder.push(black_box(piece)) {
                        if let Ok(Frame::Event(_)) = frame {
                            events += 1;
                        }
                    }
                }
                events
            })
        });
    }
    group.finish();
    c.bench_function("encode decision", |b| {
        let m = UiMessage::Decision {
            transaction_id: "f47324e8a2fc4951af65d49cde7c2846".into(),
            accept: true,
            decided_from: String::new(),
            decided_via: String::new(),
        };
        b.iter(|| encode(black_box(&m)).unwrap())
    });
}

criterion_group!(benches, decode);
criterion_main!(benches);
