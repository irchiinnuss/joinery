// The phone page's state model (joinery/remote/static/js/state.js), run by
// tests/test_remote_page.py with `node --test`.
import assert from "node:assert/strict";
import test from "node:test";

import {
  apply, chatStatus, checksLine, diffLines, emptyProject, facts, fromHistory, liveOf, mergeHistory,
  needsOpening, notesWorstFirst, titleOf, waitingChanges, workingChats,
  approveLabel, asksForLook, asksForOrigin, asksOfUser, byFolder, lookDiff, lookReason, openSections,
  originBinding, listed,
} from "../../joinery/remote/static/js/state.js";

test("a malformed to-do or change reads its lists as lists", () => {
  const state = play(
    { kind: "todo", todo_id: "t1", state: "waiting", steps: "abc", step_states: 5, done_when: [null, { text: "x" }] },
    { kind: "file_preview", transaction_id: "tx", review_notes: "x", media: { a: 1 }, failed_checks: "abc", changes: null },
  );
  assert.deepEqual(state.todo.steps, []);
  assert.deepEqual(state.todo.step_states, []);
  assert.deepEqual(state.todo.done_when, [{ text: "x" }]);
  const change = state.changes.tx;
  assert.deepEqual([change.review_notes, change.media, change.failed_checks, change.changes], [[], [], [], []]);
  const fine = { kind: "todo", steps: ["a"] };
  assert.equal(listed(fine), fine);
});

function play(...events) {
  const state = emptyProject();
  for (const event of events) apply(state, event);
  return state;
}

test("a turn: the request, steps, a streamed reply and the end", () => {
  const state = play(
    { kind: "chat", chat_id: "c1", mode: "fresh" },
    { kind: "request", chat_id: "c1", text: "Make the hedge taller" },
    { kind: "execution", name: "Sol" },
    { kind: "trail", text: "Opening hedge.blend", state: "running" },
    { kind: "trail", text: "Opening hedge.blend", state: "done" },
    { kind: "message_delta", text: "Made it ", new_message: true },
    { kind: "message_delta", text: "taller." },
  );
  assert.equal(state.mainChat, "c1");
  assert.equal(state.chats.c1.working, true);
  assert.deepEqual(workingChats(state), ["c1"]);
  assert.deepEqual(state.chats.c1.items.map((item) => [item.type, item.text]), [
    ["you", "Make the hedge taller"],
    ["step", "Opening hedge.blend"],
    ["reply", "Made it taller."],
  ]);
  const moved = state.moved;
  apply(state, { kind: "done", ok: true });
  assert.equal(state.chats.c1.working, false);
  assert.equal(state.chats.c1.step, "");
  assert.ok(state.moved > moved, "a turn ending says the saved list moved on");
});

test("a new chat's first moments are kept until the host names it", () => {
  const state = play({ kind: "execution" }, { kind: "message_delta", text: "Hello", new_message: true });
  assert.equal(liveOf(state, "").items.length, 1);
  apply(state, { kind: "request", chat_id: "c9", text: "Hi" });
  assert.equal(state.mainChat, "c9");
  assert.equal(state.chats[""], undefined);
  assert.deepEqual(state.chats.c9.items.map((item) => item.text), ["Hello", "Hi"]);
  assert.equal(state.renamed[""], "c9");
});

test("another chat's turn beside the main one is that chat's own, live", () => {
  const state = play(
    { kind: "request", chat_id: "c1", text: "Taller hedge" },
    { kind: "execution" },
    { kind: "task", task_id: "t1", origin: "chat", chat_id: "", request: "Warmer lamps", state: "working" },
    { kind: "message_delta", task_id: "t1", chat_id: "", text: "Warm", new_message: true },
    // The host saves the new chat and names it.
    { kind: "task", task_id: "t1", origin: "chat", chat_id: "c2", state: "working", step: "Opening lamps.blend" },
    { kind: "message_delta", task_id: "t1", chat_id: "c2", text: "ed." },
    { kind: "message_delta", text: "Main reply", new_message: true },
  );
  assert.deepEqual(workingChats(state).sort(), ["c1", "c2"]);
  assert.deepEqual(state.chats.c2.items.map((item) => [item.type, item.text]), [["you", "Warmer lamps"], ["reply", "Warmed."]]);
  assert.deepEqual(state.chats.c1.items.map((item) => item.text), ["Taller hedge", "Main reply"]);
  assert.equal(state.renamed["task:t1"], "c2");
  assert.equal(state.chats.c2.taskId, "t1");
  assert.deepEqual(chatStatus(state, "c2"), { working: true, waiting: false, step: "Opening lamps.blend" });
  // Its change waits under its own chat; its turn ending leaves the main one at work.
  apply(state, { kind: "file_preview", task_id: "t1", chat_id: "c2", transaction_id: "tx9", summary: "Warmer" });
  apply(state, { kind: "task", task_id: "t1", origin: "chat", chat_id: "c2", state: "in_review" });
  assert.deepEqual(workingChats(state), ["c1"]);
  assert.equal(waitingChanges(state)[0].chat, "c2");
  assert.deepEqual(chatStatus(state, "c2"), { working: false, waiting: true, step: "" });
  apply(state, { kind: "file_decision", transaction_id: "tx9", accepted: true });
  assert.equal(state.chats.c2.items.at(-1).type, "decision");
  assert.equal(state.chats.c1.items.some((item) => item.type === "decision"), false);
});

test("the main turn moving to another chat keeps each chat's own transcript", () => {
  const state = play(
    { kind: "request", chat_id: "c1", text: "One" },
    { kind: "done", ok: true },
    { kind: "chat", chat_id: "c2", mode: "resumed" },
    { kind: "request", chat_id: "c2", text: "Two" },
    { kind: "message", text: "Second" },
  );
  assert.deepEqual(state.chats.c1.items.map((item) => item.text), ["One"]);
  assert.deepEqual(state.chats.c2.items.map((item) => item.text), ["Two", "Second"]);
});

test("saved turns and the live ones the host replays are shown once", () => {
  const saved = [
    { request: "Plant a hedge", reply: ["Planted."] },
    { request: "Make it taller", reply: ["Raised it."] },
    { request: "Trim it", reply: [] },
  ];
  const live = { working: true, items: [
    { type: "you", text: "Make it taller" }, { type: "reply", text: "Raised it." },
    { type: "you", text: "Trim it" }, { type: "reply", text: "Trimm" },
  ] };
  assert.deepEqual(mergeHistory(saved, live).map((item) => item.text), ["Plant a hedge", "Planted.", "Make it taller", "Raised it.", "Trim it", "Trimm"]);
  // Nothing live: the record alone. Nothing saved yet: the live turn alone.
  assert.equal(mergeHistory(saved, undefined).length, 5);
  assert.deepEqual(mergeHistory([], live).map((item) => item.text), ["Make it taller", "Raised it.", "Trim it", "Trimm"]);
  // The same words asked twice: only the tail the host really replayed is taken as live.
  const twice = [{ request: "Again", reply: ["One."] }, { request: "Again", reply: ["Two."] }];
  assert.deepEqual(mergeHistory(twice, { working: false, items: [{ type: "you", text: "Again" }, { type: "reply", text: "Two." }] }).map((item) => item.text), ["Again", "One.", "Again", "Two."]);
  // A turn that began before the host's memory: its request from the record, its reply live.
  const tail = { working: true, items: [{ type: "reply", text: "Still going" }] };
  assert.deepEqual(mergeHistory(saved, tail).map((item) => item.text), ["Plant a hedge", "Planted.", "Make it taller", "Raised it.", "Trim it", "Still going"]);
  // The caller's own items for the saved turns are the ones returned (their nodes stay).
  const built = saved.map((turn) => fromHistory([turn]));
  assert.equal(mergeHistory(saved, live, built)[0], built[0][0]);
});

test("a chat not saved yet is named by its first request", () => {
  assert.equal(titleOf({ items: [{ type: "you", text: "Plant ivy on the harbour wall\n\nAbout: art/wall.png" }] }), "Plant ivy on the harbour wall");
  assert.equal(titleOf({ items: [] }), "New chat");
  assert.equal(titleOf({ items: [{ type: "you", text: "x".repeat(80) }] }).length, 48);
});

test("a change waits, gets its pictures, then is decided", () => {
  const state = play({ kind: "file_preview", transaction_id: "tx1", summary: "Taller", media_pending: true, media: [] });
  const change = () => state.changes.tx1;
  assert.equal(change().summary, "Taller");
  assert.equal(state.alerts.at(-1).kind, "change_ready");
  apply(state, { kind: "review_media", transaction_id: "tx1", media: [{ after: "media/tx1/0/after" }] });
  assert.equal(change().media_pending, false);
  assert.equal(change().media[0].after, "media/tx1/0/after");
  apply(state, { kind: "review_media", transaction_id: "other", media: [] });
  assert.equal(change().media.length, 1);
  apply(state, { kind: "file_decision", transaction_id: "tx1", accepted: true });
  assert.equal(change(), undefined);
  assert.deepEqual(waitingChanges(state), []);
  assert.equal(liveOf(state, "").items.at(-1).text, "Change accepted");
});

test("a Rule Zero stop is kept until read, with no retry", () => {
  const state = play({ kind: "message", level: "warn", text: "Stopped by project policy: a generative service" });
  assert.match(state.stop, /generative service/);
  assert.equal(state.alerts.at(-1).kind, "needs_you");
  apply(state, { kind: "message", level: "warn", text: "Something else" });
  assert.match(state.stop, /generative service/);
});

test("a to-do waits for Go, then goes away when done", () => {
  const state = play({ kind: "todo", todo_id: "t1", state: "waiting", steps: ["Model", "Paint"], done_when: [] });
  assert.equal(state.todo.todo_id, "t1");
  apply(state, { kind: "todo", todo_id: "t1", state: "going" });
  assert.equal(state.todo.state, "going");
  assert.deepEqual(state.todo.steps, ["Model", "Paint"]);
  apply(state, { kind: "todo", todo_id: "t1", state: "done" });
  assert.equal(state.todo, null);
});

test("tasks and other chats' turns stay out of the open chat", () => {
  const state = play(
    { kind: "task", task_id: "k1", title: "Fix the menu", state: "working", chat_id: "c2" },
    { kind: "message_delta", task_id: "k1", text: "elsewhere", new_message: true },
  );
  assert.deepEqual(Object.keys(state.chats), []);
  assert.equal(state.tasks.k1.title, "Fix the menu");
});

test("the art gate and a provider offer", () => {
  const state = play({ kind: "art_gate" }, { kind: "provider_switch", state: "offer", to: "codex", to_name: "Codex CLI" });
  assert.equal(state.artGate, true);
  assert.equal(state.offer.to_name, "Codex CLI");
  apply(state, { kind: "art_approved" });
  apply(state, { kind: "provider_switch", state: "switched" });
  assert.equal(state.artGate, false);
  assert.equal(state.offer, null);
});

test("what needs opening before Accept", () => {
  assert.equal(needsOpening({ review_notes: [{ severity: "info" }] }), false);
  assert.equal(needsOpening({ review_notes: [{ severity: "block" }] }), true);
  assert.equal(needsOpening({ done_when: [{ status: "inconclusive" }] }), true);
  assert.equal(needsOpening({ done_when: [{ status: "pass" }] }), false);
  assert.equal(needsOpening({ failed_checks: [{}] }), true);
});

test("notes worst first, three facts, one checks line, a diff", () => {
  const notes = notesWorstFirst({ review_notes: [{ severity: "info", text: "a" }, { severity: "block", text: "b" }, { severity: "warn", text: "c" }] });
  assert.deepEqual(notes.map((note) => note.text), ["b", "c", "a"]);
  assert.deepEqual(facts({ joinery_facts: ["1", "2"], facts: [{ text: "3" }, "4"] }), ["1", "2", "3"]);
  assert.equal(checksLine({ failed_checks: [{}, {}] }), "2 checks failed");
  assert.equal(checksLine({ checks: ["lint"] }), "Checks passed");
  assert.deepEqual(diffLines("--- a\n+++ b\n@@ x\n-old\n+new\n same").map((line) => line.kind),
    ["file", "file", "hunk", "remove", "add", "context"]);
});

test("a saved chat as transcript items", () => {
  const items = fromHistory([{ request: "Hi", reply: ["Hello"], changes: [{ summary: "Door" }], outcome: "cancelled" }]);
  assert.deepEqual(items.map((item) => item.type), ["you", "reply", "step", "notice"]);
  assert.equal(items[3].text, "Stopped");
});

test("the look waiting: an art gate until approved, and asks in words until then", () => {
  const state = play({ kind: "art_gate" });
  assert.equal(state.artGate, true);
  apply(state, { kind: "message", text: "Please approve the look in /art first." });
  assert.equal(asksOfUser(liveOf(state, "").items).look, true);
  apply(state, { kind: "art_approved", sha256: "a", from: "Ana's iPhone" });
  assert.equal(state.artGate, false);
  assert.equal(state.lookApproved, 1);
  assert.equal(liveOf(state, "").items.at(-1).text, "You approved the look from Ana's iPhone.");
  // The approval settles the earlier ask; a new ask counts again.
  assert.equal(asksOfUser(liveOf(state, "").items).look, false);
  apply(state, { kind: "message", text: "The art bible changed again: it needs your approval." });
  assert.equal(asksOfUser(liveOf(state, "").items).look, true);
});

test("asking in words: the look and files with no recorded origin", () => {
  assert.ok(asksForLook("Approve the art direction in /art"));
  assert.ok(asksForLook("bible.md waits for approval"));
  assert.ok(!asksForLook("Approve the change to the gate"));
  assert.ok(!asksForLook("Nice look!"));
  assert.ok(asksForOrigin("12 files have no recorded origin"));
  assert.ok(!asksForOrigin("Saved the crate"));
  assert.deepEqual(asksOfUser([{ type: "you", text: "approve the look" }]), { look: false, origin: false });
});

test("files with no recorded origin: a notice sets it, recording all clears it", () => {
  const state = play({ kind: "notice", level: "warn", text: "3 files under art/ have no recorded origin." });
  assert.equal(state.originGate, true);
  apply(state, { kind: "origin_recorded", recorded: 1, paths: ["art/a.png"], left: 2 });
  assert.equal(state.originGate, true);
  assert.equal(asksOfUser(liveOf(state, "").items).origin, true);
  apply(state, { kind: "origin_recorded", recorded: 2, paths: ["art/b.png", "art/c.png"], left: 0 });
  assert.equal(state.originGate, false);
  assert.equal(asksOfUser(liveOf(state, "").items).origin, false);
});

test("the look's review: reason, diff, open sections and the Approve label", () => {
  assert.equal(lookReason({ reason: "change" }), "Journeyman's change edits the look: approve the new version first.");
  assert.equal(lookReason({ reason: "never" }), "Never approved: asset work waits until you approve it.");
  assert.equal(lookReason({ approved: true, reason: "change" }), "Approved. Nothing waits.");
  assert.deepEqual(lookDiff({ lines: [["@", ""], ["+", "a"], ["-", "b"], [" ", "c"]] }), [
    { kind: "gap", text: "…" }, { kind: "add", text: "+ a" }, { kind: "remove", text: "- b" }, { kind: "context", text: "  c" },
  ]);
  const gaps = [{ heading: "Lighting", required: true }, { heading: "Notes", required: false }];
  assert.deepEqual(openSections({ gaps }).map((gap) => gap.heading), ["Lighting"]);
  assert.equal(approveLabel({ gaps }), "Approve with open sections");
  assert.equal(approveLabel({ gaps: [], keep: true }), "Approve and keep");
  assert.equal(approveLabel({ gaps: [] }), "Approve");
});

test("origin records: grouped by folder, bound to the list or to a subset", () => {
  const files = [
    { path: "art/newart/a.jpg", folder: "art/newart" },
    { path: "art/ref/b.png", folder: "art/ref" },
    { path: "art/newart/c.jpg", folder: "art/newart" },
  ];
  assert.deepEqual(byFolder(files), [
    { folder: "art/newart", files: ["art/newart/a.jpg", "art/newart/c.jpg"] },
    { folder: "art/ref", files: ["art/ref/b.png"] },
  ]);
  const listing = { files, sha256: "h", cut: false };
  assert.equal(originBinding(listing, files.map((file) => file.path)), "h");
  assert.equal(originBinding(listing, ["art/ref/b.png"]), "subset");
  assert.equal(originBinding({ ...listing, cut: true }, files.map((file) => file.path)), "subset");
});
