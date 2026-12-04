// The drawer and assets helpers (state.js) and the side panels' physics (gestures.js),
// run by tests/test_remote_page.py with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";

import {
  ago, assetKinds, assetSections, filterChats, greeting, isUnread, markSeen, provider, withContext,
} from "../../joinery/remote/static/js/state.js";
import {
  FLICK, RUBBER, rubber, settle, settleMs, stretched, velocityOf,
} from "../../joinery/remote/static/js/gestures.js";

const CHATS = [
  { id: "a", title: "Lamp posts along the quay", updated: "2026-11-30T09:00:00+00:00" },
  { id: "b", title: "A creak for the harbour gate", updated: "2026-11-29T17:00:00+00:00" },
  { id: "c", title: "", updated: "2026-11-26T09:00:00+00:00" },
];

test("search keeps chats with every word typed, in any case", () => {
  assert.deepEqual(filterChats(CHATS, "").map((c) => c.id), ["a", "b", "c"]);
  assert.deepEqual(filterChats(CHATS, "  GATE creak ").map((c) => c.id), ["b"]);
  assert.deepEqual(filterChats(CHATS, "untitled").map((c) => c.id), ["c"]);
  assert.deepEqual(filterChats(CHATS, "hedge"), []);
});

test("unread: only a chat that moved on since this phone looked, never the open one", () => {
  const seen = markSeen({}, CHATS);
  assert.equal(CHATS.some((chat) => isUnread(chat, seen, "")), false);
  const moved = { ...CHATS[0], updated: "2026-11-30T10:00:00+00:00" };
  assert.equal(isUnread(moved, seen, ""), true);
  assert.equal(isUnread(moved, seen, "a"), false);
  // A chat never seen here is not news; the first look sets its mark.
  assert.equal(isUnread({ id: "new", updated: "2027" }, seen, ""), false);
  const after = markSeen(seen, [moved], ["a"]);
  assert.equal(isUnread(moved, after, ""), false);
  // Looking again without opening keeps the old mark.
  assert.equal(markSeen(seen, [moved]).a, seen.a);
});

test("provider names and glyphs, with a plain fallback", () => {
  assert.deepEqual(provider("claude"), { name: "Claude", glyph: "p-claude" });
  assert.equal(provider("codex-mini").name, "Codex");
  assert.deepEqual(provider("aider"), { name: "aider", glyph: "chat" });
  assert.equal(provider("").name, "Journeyman");
});

test("greeting: by the hour, late is a question, never an exclamation", () => {
  const at = (hour, day = 2) => new Date(2026, 10, day, hour, 0);
  assert.equal(greeting(at(23)), "Working late?");
  assert.equal(greeting(at(9, 3)), "Good morning");
  assert.equal(greeting(at(14, 3)), "Good afternoon");
  assert.equal(greeting(at(19, 3)), "Good evening");
  for (let day = 1; day < 8; day += 1) assert.ok(!greeting(at(10, day), "Harbour").includes("!"));
  assert.ok([0, 1, 2, 3, 4, 5, 6].some((d) => greeting(at(10, d + 1), "Harbour") === "Back to Harbour?"));
});

test("ago: short words for recent, a date for old", () => {
  const now = new Date(2026, 10, 30, 12, 0).getTime() / 1000;
  assert.equal(ago(now - 20, now), "Just now");
  assert.equal(ago(now - 5 * 60, now), "5 min ago");
  assert.equal(ago(now - 3 * 3600, now), "3 h ago");
  assert.equal(ago(now - 24 * 3600, now), "Yesterday");
  assert.equal(ago(0, now), "");
});

test("assets: sections newest first, empty ones left out, kinds in a fixed order", () => {
  const now = new Date(2026, 10, 30, 12, 0).getTime() / 1000;
  const assets = [
    { key: "old", kind: "image", changed: now - 30 * 86400 },
    { key: "now", kind: "sound", changed: now - 60 },
    { key: "yday", kind: "model", changed: now - 86400 },
    { key: "unknown", kind: "model", changed: 0 },
  ];
  const sections = assetSections(assets, now);
  assert.deepEqual(sections.map((s) => s.title), ["Today", "Yesterday", "Earlier"]);
  assert.deepEqual(sections.map((s) => s.assets.map((a) => a.key)), [["now"], ["yday"], ["old", "unknown"]]);
  assert.deepEqual(assetKinds(assets), ["model", "image", "sound"]);
});

test("context: assets are named at the end of the message; a change is not", () => {
  assert.equal(withContext("Longer, please", []), "Longer, please");
  assert.equal(withContext("Longer", [{ type: "change", label: "Gate" }]), "Longer");
  assert.equal(
    withContext("Match these", [{ type: "asset", path: "audio/creak.wav" }, { type: "asset", path: "art/hedge.png" }]),
    "Match these\n\nAbout: audio/creak.wav, art/hedge.png",
  );
});

test("rubber band: free to the end, then ever harder, never past RUBBER", () => {
  assert.equal(stretched(-0.3), 0);
  assert.equal(stretched(0.4), 0.4);
  assert.equal(stretched(1), 1);
  assert.ok(stretched(1.2) > 1 && stretched(1.2) < 1.2);
  assert.ok(rubber(0.1) < rubber(0.5) && rubber(0.5) < rubber(5));
  assert.ok(rubber(1000) < RUBBER);
  // Each extra bit of pull moves it less.
  assert.ok(rubber(0.2) - rubber(0.1) > rubber(0.3) - rubber(0.2));
});

test("settle: a flick decides on its own, otherwise the nearer side", () => {
  assert.equal(settle(0.2, FLICK + 0.1), true);
  assert.equal(settle(0.9, -(FLICK + 0.1)), false);
  assert.equal(settle(0.6, 0.1), true);
  assert.equal(settle(0.4, -0.1), false);
  assert.equal(settle(0.4, 0.2), false);
});

test("settle time: follows the finger, capped at 200 ms in and 160 ms out", () => {
  assert.equal(settleMs(0, 1, true), 0);
  assert.equal(settleMs(300, 0, true), 200);
  assert.equal(settleMs(300, 0, false), 160);
  assert.equal(settleMs(150, 1.5, true), 100);
  assert.equal(settleMs(30, 3, false), 90);
});

test("velocity: from the last 100 ms of the move only", () => {
  const samples = [{ x: 0, t: 0 }, { x: 10, t: 400 }, { x: 20, t: 450 }, { x: 80, t: 500 }];
  assert.equal(velocityOf(samples), (80 - 10) / 100);
  assert.equal(velocityOf(samples, 60), (80 - 20) / 50);
  assert.equal(velocityOf([{ x: 5, t: 1 }]), 0);
  // Moves 150 ms apart (a busy phone): the last two give the speed.
  assert.equal(velocityOf([{ x: 0, t: 0 }, { x: 60, t: 150 }, { x: 120, t: 300 }]), 60 / 150);
  // A finger that rested before it lifted has no speed left.
  assert.equal(velocityOf([{ x: 0, t: 0 }, { x: 60, t: 50 }, { x: 60, t: 500 }]), 0);
});
