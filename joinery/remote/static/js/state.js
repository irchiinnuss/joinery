// What the phone knows of one project, built from the host's events (ADR 0093). Pure: no
// DOM and no network, so it is tested on its own (tests/remote_page/state.test.mjs).

export const POLICY_STOP = "Stopped by project policy";
const DONE_STATES = new Set(["dropped", "cancelled", "done", "passed", "failed"]);
const TASK_ENDS = new Set(["accepted", "discarded", "stopped", "failed", "done"]);

// The key of a turn whose chat the host hasn't named yet (a new chat's first moments).
export const UNNAMED = "";

export function emptyProject() {
  return {
    // The chat of the host's main turn ("" until the host names one).
    mainChat: "",
    // What each chat has done since the host started, by chat id:
    // {items: [{type: you|reply|step|notice|decision, text, level?}], working, step, taskId}.
    chats: {},
    // Chats running beside the main turn: {task_id: chat key}.
    chatTasks: {},
    // The changes waiting for review, by transaction id (each a file_preview kept up to
    // date, with `chat`: the chat that made it).
    changes: {},
    // Changes opened on this phone (Accept is offered once a change with notes was opened).
    opened: new Set(),
    todo: null,
    // Tasks beside the chats (the lead's lanes, checks): {task_id: {...}}.
    tasks: {},
    // A Rule Zero stop that must be read before it goes.
    stop: "",
    artGate: false,
    // Files under art/ or audio/ with no recorded origin hold Journeyman's saves.
    originGate: false,
    // "Continue with <agent>" after a provider limit: {to, to_name, message} or null.
    offer: null,
    // The last notices worth a badge, newest last.
    alerts: [],
    // Goes up whenever a turn ends or a chat gets its id: the saved list has moved on.
    moved: 0,
    // Stand-in keys that became real chat ids: {old key: id}.
    renamed: {},
  };
}

// The live record of chat [key], made on first use.
export function liveOf(state, key) {
  const id = String(key || UNNAMED);
  if (!state.chats[id]) state.chats[id] = { items: [], working: false, step: "", taskId: "" };
  return state.chats[id];
}

// The chats at work now (their keys).
export function workingChats(state) {
  return Object.keys(state.chats).filter((key) => state.chats[key].working);
}

// The changes waiting, oldest first.
export function waitingChanges(state) {
  return Object.values(state.changes);
}

// A chat got its real id: what it did under the stand-in key moves there.
function rename(state, from, to) {
  if (from === to || !state.chats[from]) return;
  const old = state.chats[from];
  delete state.chats[from];
  const known = state.chats[to];
  if (known) {
    known.items.push(...old.items);
    known.working = known.working || old.working;
    known.step = old.step || known.step;
    known.taskId = old.taskId || known.taskId;
  } else {
    state.chats[to] = old;
  }
  for (const [task, key] of Object.entries(state.chatTasks)) if (key === from) state.chatTasks[task] = to;
  for (const change of Object.values(state.changes)) if (change.chat === from) change.chat = to;
  // For whoever was showing it under the old key.
  state.renamed[from] = to;
  state.moved += 1;
}

// A change carries something to read before it is kept (joinery.remote.actions).
export function needsOpening(preview) {
  if (!preview) return false;
  const notes = preview.review_notes || [];
  if (notes.some((note) => note && (note.severity === "warn" || note.severity === "block"))) {
    return true;
  }
  if ((preview.failed_checks || []).length || (preview.keep_avoid || []).length) return true;
  if (preview.art_gate || (preview.not_as_asked || []).length) return true;
  return (preview.done_when || []).some((result) => result && result.status !== "pass");
}

// Reviewer notes, worst first.
export function notesWorstFirst(preview) {
  const rank = { block: 0, warn: 1, info: 2 };
  return [...((preview && preview.review_notes) || [])].sort(
    (a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3),
  );
}

// The change's facts, at most three (ADR 0040's glanceable review).
export function facts(preview) {
  const found = [...((preview && preview.joinery_facts) || []), ...((preview && preview.facts) || [])];
  return found.map((fact) => (typeof fact === "string" ? fact : fact.text || "")).filter(Boolean).slice(0, 3);
}

// One line for the checks: "Checks passed", "2 checks failed", or "".
export function checksLine(preview) {
  if (!preview) return "";
  const failed = (preview.failed_checks || []).length;
  if (failed) return failed === 1 ? "1 check failed" : `${failed} checks failed`;
  if (preview.done_when_summary) return String(preview.done_when_summary);
  return preview.checks ? "Checks passed" : "";
}

function push(live, item) {
  live.items.push(item);
  if (live.items.length > 500) live.items.splice(0, live.items.length - 500);
}

function alert(state, kind, text) {
  state.alerts.push({ kind, text });
  if (state.alerts.length > 20) state.alerts.shift();
}

function task(state, event) {
  const id = String(event.task_id);
  const known = state.tasks[id] || { task_id: id, title: "", state: "", step: "", chat_id: "" };
  if (event.kind === "task") {
    for (const key of ["title", "state", "step", "message", "transaction_id", "summary", "chat_id", "origin"]) {
      if (event[key] !== undefined && event[key] !== "") known[key] = event[key];
    }
  } else if (event.kind === "progress" || event.kind === "trail") {
    known.step = String(event.text || known.step);
  }
  state.tasks[id] = known;
  if (TASK_ENDS.has(known.state) && event.kind === "task" && !known.transaction_id) {
    // Kept as a line of its own for a moment; the next snapshot drops it.
    known.ended = true;
  }
}

// A chat's own turn running beside the main one (`task` with origin "chat"): its state.
function chatTask(state, event) {
  const id = String(event.task_id);
  const before = state.chatTasks[id];
  const key = String(event.chat_id || "") || (before !== undefined ? before : `task:${id}`);
  if (before !== undefined && before !== key) rename(state, before, key);
  state.chatTasks[id] = key;
  const live = liveOf(state, key);
  if (before === undefined) {
    // The request that started it: the transcript's own line, as for the main turn.
    if (event.request) push(live, { type: "you", text: String(event.request) });
    state.moved += 1;
  }
  live.taskId = id;
  if (event.step) live.step = String(event.step);
  if (CHAT_TURN_ENDS.has(String(event.state || ""))) {
    if (event.state === "failed" && event.error) push(live, { type: "notice", level: "warn", text: String(event.error) });
    if (live.working) state.moved += 1;
    live.working = false;
    live.step = "";
    live.taskId = "";
    delete state.chatTasks[id];
  } else {
    live.working = true;
  }
}

function changed(state, event, key) {
  const kind = event.kind;
  const tx = String(event.transaction_id || "");
  if (!tx) return;
  if (kind === "file_preview") {
    const known = state.changes[tx];
    state.changes[tx] = { ...event, chat: (known && known.chat) || String(event.chat_id || "") || key };
    if (!known) alert(state, "change_ready", "A change waits for review.");
    return;
  }
  const known = state.changes[tx];
  if (kind === "file_decision") {
    delete state.changes[tx];
    const words = event.message || (event.accepted ? "Change accepted" : "Change discarded");
    push(liveOf(state, known ? known.chat : key), { type: "decision", accepted: !!event.accepted, text: String(words) });
    return;
  }
  if (known) {
    state.changes[tx] = { ...known, ...event, kind: "file_preview", chat: known.chat };
    if (kind === "review_media") state.changes[tx].media_pending = false;
  }
}

const CHANGE_KINDS = new Set(["file_preview", "review_media", "review_notes", "file_decision"]);
const CHAT_TURN_ENDS = new Set(["in_review", "accepted", "discarded", "done", "failed", "stopped", "cancelled"]);

// The fields the cards read as lists. One that isn't a list (or holds a null) reads as
// what it can: a malformed event never stops the chat from drawing.
const LIST_FIELDS = ["steps", "step_states", "done_when", "review_notes", "failed_checks",
  "not_as_asked", "keep_avoid", "changes", "media", "joinery_facts", "facts", "checks"];

export function listed(event) {
  let out = event;
  for (const name of LIST_FIELDS) {
    if (!(name in event)) continue;
    const value = event[name];
    const kept = Array.isArray(value) ? value.filter((item) => item !== null && item !== undefined) : [];
    if (kept.length !== (Array.isArray(value) ? value.length : -1)) {
      if (out === event) out = { ...event };
      out[name] = kept;
    }
  }
  return out;
}

// Take one host event into [state]; returns state.
export function apply(state, event) {
  if (!event || typeof event !== "object") return state;
  event = listed(event);
  const kind = String(event.kind || "");
  if (kind === "chat_wait") return state;
  let key = state.mainChat || UNNAMED;
  if (event.task_id) {
    const id = String(event.task_id);
    if (kind === "task" && event.origin === "chat") {
      chatTask(state, event);
      return state;
    }
    if (!(id in state.chatTasks)) {
      // The lead's lanes and checks: a card each; their changes wait like any other.
      if (CHANGE_KINDS.has(kind)) changed(state, event, key);
      else task(state, event);
      return state;
    }
    key = state.chatTasks[id];
  } else if (event.chat_id && (kind === "chat" || kind === "request")) {
    // The host names the chat of its main turn (a new one gets its id here).
    const id = String(event.chat_id);
    if (id !== state.mainChat) {
      rename(state, UNNAMED, id);
      state.mainChat = id;
      state.moved += 1;
    }
    key = id;
  }
  if (CHANGE_KINDS.has(kind)) {
    changed(state, event, key);
    return state;
  }
  const live = liveOf(state, key);
  switch (kind) {
    case "request":
      push(live, { type: "you", text: String(event.text || "") });
      break;
    case "execution":
      live.working = true;
      live.step = "Thinking…";
      break;
    case "turn_state":
      if (event.state === "working") live.working = true;
      break;
    case "progress":
      live.step = String(event.text || "");
      break;
    case "trail":
      if (event.note === "thought") break;
      if (event.state === "running") live.step = String(event.text || "");
      else if (event.state === "done" && event.text) push(live, { type: "step", text: String(event.text) });
      break;
    case "message_delta": {
      const last = live.items[live.items.length - 1];
      if (!event.new_message && last && last.type === "reply") last.text += String(event.text || "");
      else push(live, { type: "reply", text: String(event.text || "") });
      break;
    }
    case "message": {
      const text = String(event.text || "");
      if (event.level === "warn") {
        if (text.startsWith(POLICY_STOP)) {
          state.stop = text;
          alert(state, "needs_you", "Journeyman stopped: project policy.");
        }
        push(live, { type: "notice", level: "warn", text });
      } else {
        push(live, { type: "reply", text });
      }
      break;
    }
    case "notice":
      if (event.text) push(live, { type: "notice", level: event.level === "warn" ? "warn" : "info", text: String(event.text) });
      if (asksForOrigin(event.text)) state.originGate = true;
      break;
    case "todo":
      if (DONE_STATES.has(event.state) && (!state.todo || state.todo.todo_id === event.todo_id)) {
        state.todo = null;
      } else if (event.steps || (state.todo && state.todo.todo_id === event.todo_id)) {
        state.todo = { ...(state.todo && state.todo.todo_id === event.todo_id ? state.todo : {}), ...event };
        if (event.state === "waiting") alert(state, "needs_you", "A to-do waits for Go.");
      }
      break;
    case "art_gate":
      state.artGate = true;
      alert(state, "needs_you", "Waiting for the art direction to be approved.");
      break;
    case "art_approved":
      // Said in the transcript, and it settles any earlier ask for approval of the look.
      push(live, { type: "notice", level: "info", settles: "look", text: `You approved the look${event.from ? ` from ${event.from}` : ""}.` });
      state.artGate = false;
      state.lookApproved = (state.lookApproved || 0) + 1;
      break;
    case "origin_recorded":
      if (event.recorded) push(live, { type: "notice", level: "info", settles: event.left ? "" : "origin", text: `You recorded where ${event.recorded} file${event.recorded === 1 ? "" : "s"} came from${event.from ? ` (from ${event.from})` : ""}.` });
      if (!event.left) state.originGate = false;
      state.originRecorded = (state.originRecorded || 0) + 1;
      break;
    case "provider_switch":
      state.offer = event.state === "offer" ? { ...event } : null;
      if (event.state === "offer") alert(state, "needs_you", String(event.message || "Journeyman needs you."));
      break;
    case "done":
      if (live.working) state.moved += 1;
      live.working = false;
      live.step = "";
      if (!event.task_id) for (const [id, known] of Object.entries(state.tasks)) if (known.ended) delete state.tasks[id];
      break;
    case "connection":
      if (event.state === "error") push(live, { type: "notice", level: "warn", text: String(event.message || "Journeyman lost its connection.") });
      break;
    default:
      break;
  }
  return state;
}

// The saved turns of a chat (GET /chats/{id}) as transcript items.
export function fromHistory(turns) {
  const items = [];
  for (const turn of turns || []) {
    items.push({ type: "you", text: String(turn.request || "") });
    for (const reply of turn.reply || []) items.push({ type: "reply", text: String(reply) });
    for (const change of turn.changes || []) items.push({ type: "step", text: `Change: ${change.summary}` });
    if (turn.outcome && turn.outcome !== "done") items.push({ type: "notice", level: "info", text: outcomeWords(turn.outcome) });
  }
  return items;
}

// A chat on screen: its saved turns, then what it has done since the host started.
// The host replays its recent events to a phone that connects, so the newest saved turns
// and the first live ones are often the same turns: those are shown once, live (a turn
// still streaming has more in its live copy than in the record).
// [built]: each saved turn's items, made once by the caller so a turn already on screen
// keeps its nodes (left out, they are made here).
export function mergeHistory(turns, live, built = null) {
  const saved = turns || [];
  const made = (from, to) => (built && built.length === saved.length
    ? built.slice(from, to).flat()
    : fromHistory(saved.slice(from, to)));
  const items = (live && live.items) || [];
  const asks = items.filter((item) => item.type === "you").map((item) => same(item.text));
  let rest = items;
  let cut = saved.length;
  if (asks.length) {
    // The earliest saved turn from which the record reads exactly as the live asks begin.
    for (let start = 0; start < saved.length; start += 1) {
      const tail = saved.slice(start).map((turn) => same(turn.request));
      if (tail.length <= asks.length && tail.every((text, index) => text === asks[index])) {
        cut = start;
        break;
      }
    }
  }
  const first = items.findIndex((item) => item.type === "you");
  const head = first < 0 ? items.length : first;
  if (head > 0) {
    // What came before the first live request belongs to a turn that began before the
    // host's memory does. Once that turn is over the record has it whole.
    const over = first >= 0 || !(live && live.working);
    const lastSaved = saved[cut - 1];
    if (over && lastSaved && (lastSaved.reply || []).length) rest = items.slice(head);
    else if (lastSaved) {
      // Still running: the record has its request, the live copy its reply so far.
      return [...made(0, cut - 1), made(cut - 1, cut)[0], ...items];
    }
  }
  return [...made(0, cut), ...rest];
}

function same(text) {
  return String(text || "").trim().replace(/\s+/g, " ").slice(0, 400);
}

// What a chat list row says of a chat: {working, waiting, step}.
export function chatStatus(state, id) {
  const live = state.chats[id];
  const waiting = Object.values(state.changes).some((change) => change.chat === id);
  return { working: !!(live && live.working), waiting, step: (live && live.step) || "" };
}

// A title for a chat the saved list doesn't have yet: its first request, shortened.
export function titleOf(live, fallback = "New chat") {
  const first = live && live.items.find((item) => item.type === "you");
  const text = first ? String(first.text).split("\n")[0].trim() : "";
  if (!text) return fallback;
  return text.length > 48 ? `${text.slice(0, 47).trimEnd()}…` : text;
}

function outcomeWords(outcome) {
  return { cancelled: "Stopped", failed: "Didn't finish", stopped: "Stopped" }[outcome] || outcome;
}

// "10:42", or "Mon 10:42" when not today.
export function clock(seconds, now = Date.now() / 1000) {
  const when = new Date(seconds * 1000);
  const time = when.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (now - seconds < 20 * 3600 && new Date(now * 1000).getDate() === when.getDate()) return time;
  return when.toLocaleDateString([], { weekday: "short" }) + " " + time;
}

// The diff's lines with what each is: {text, kind: add|remove|hunk|context}.
export function diffLines(diff) {
  return String(diff || "").split("\n").filter((line) => line.length).map((text) => ({
    text,
    kind: text.startsWith("+++") || text.startsWith("---") ? "file"
      : text.startsWith("@@") ? "hunk"
      : text.startsWith("+") ? "add"
      : text.startsWith("-") ? "remove" : "context",
  }));
}

// --- The user's own acts: the look's approval and the files' origin --------------------

// A line that says the look (art bible, art direction) waits for the user's approval.
export function asksForLook(text) {
  const words = String(text || "");
  return /approv/i.test(words) && /(\blook\b|art bible|art direction|bible\.md|\/art\b)/i.test(words);
}

// A line that says files have no recorded origin (the asset gate's refusal).
export function asksForOrigin(text) {
  return /no recorded origin|have no record of where|recorded origin/i.test(String(text || ""));
}

// What the chat's last few lines ask of the user: {look, origin}.
export function asksOfUser(items, last = 6) {
  const recent = (items || []).slice(-last);
  // Only what was asked after the user last did it (an approval settles earlier asks).
  const since = (what) => recent.slice(recent.findLastIndex((item) => item && item.settles === what) + 1)
    .filter((item) => item && !item.settles && (item.type === "reply" || item.type === "notice"));
  return {
    look: since("look").some((item) => asksForLook(item.text)),
    origin: since("origin").some((item) => asksForOrigin(item.text)),
  };
}

// Why the look waits, in plain words, from the host's art_review.
export function lookReason(review) {
  if (!review) return "";
  if (review.approved) return "Approved. Nothing waits.";
  switch (review.reason) {
    case "never": return "Never approved: asset work waits until you approve it.";
    case "edited": return "Edited since you approved it: the new version needs your approval.";
    case "change": return "Journeyman's change edits the look: approve the new version first.";
    case "teammate": return `A teammate${review.by_teammate ? ` (${review.by_teammate})` : ""} changed it: it needs your own approval.`;
    default: return "Waiting for your approval.";
  }
}

// The look's diff lines as {kind, text}: add, remove, gap, context.
export function lookDiff(diff) {
  return ((diff && diff.lines) || []).map(([op, text]) => ({
    kind: op === "+" ? "add" : op === "-" ? "remove" : op === "@" ? "gap" : "context",
    text: op === "@" ? "…" : `${op === " " ? " " : op} ${text}`,
  }));
}

// What the Approve button says: kept edit, open sections, or plain.
export function approveLabel(review) {
  if (review && review.keep) return "Approve and keep";
  if (openSections(review).length) return "Approve with open sections";
  return "Approve";
}

// The sections still to fill that the host requires.
export function openSections(review) {
  return ((review && review.gaps) || []).filter((gap) => gap && gap.required);
}

// Files grouped by folder, in order: [{folder, files: [path]}].
export function byFolder(files) {
  const groups = new Map();
  for (const file of files || []) {
    const folder = file.folder || String(file.path || "").split("/").slice(0, -1).join("/") || ".";
    if (!groups.has(folder)) groups.set(folder, []);
    groups.get(folder).push(file.path);
  }
  return [...groups].map(([folder, paths]) => ({ folder, files: paths }));
}

// The binding an origin record sends: the listing's hash when every file is chosen,
// "subset" otherwise (the host still checks each file is unrecorded now).
export function originBinding(listing, chosen) {
  const all = ((listing && listing.files) || []).map((file) => file.path);
  const picked = new Set(chosen || []);
  return all.length && all.every((path) => picked.has(path)) && picked.size === all.length && !listing.cut
    ? listing.sha256 : "subset";
}

// --- The drawer and the assets panel (pure, tested in tests/remote_page/state.test.mjs) ---

// Chats whose title has every word typed, in order of the list.
export function filterChats(chats, query) {
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [...(chats || [])];
  return (chats || []).filter((chat) => {
    const title = String(chat.title || "Untitled chat").toLowerCase();
    return words.every((word) => title.includes(word));
  });
}

// Whether [chat] has news since it was last looked at on this phone. A chat never seen
// before here is not news (the first look sets the mark), nor is the one on screen.
export function isUnread(chat, seen, currentId) {
  if (!chat || chat.id === currentId) return false;
  const mark = seen && seen[chat.id];
  return typeof mark === "string" && String(chat.updated || "") > mark;
}

// The marks after a look at [chats]: new ones start as seen, [opened] is seen now.
export function markSeen(seen, chats, opened = []) {
  const next = { ...(seen || {}) };
  for (const chat of chats || []) {
    if (!(chat.id in next) || opened.includes(chat.id)) next[chat.id] = String(chat.updated || "");
  }
  return next;
}

// Who Journeyman runs on, by the agent's id: {name, glyph}.
const PROVIDERS = {
  claude: { name: "Claude", glyph: "p-claude" },
  codex: { name: "Codex", glyph: "p-codex" },
  gemini: { name: "Gemini", glyph: "p-gemini" },
  opencode: { name: "opencode", glyph: "p-opencode" },
};
export function provider(id) {
  const key = String(id || "").toLowerCase().split(/[^a-z]/)[0];
  return PROVIDERS[key] || { name: id ? String(id) : "Journeyman", glyph: "chat" };
}

// A new chat's one line: by the hour, the same all hour for a project.
export function greeting(date, project = "") {
  const hour = date.getHours();
  if (hour >= 22 || hour < 4) return "Working late?";
  const pick = (date.getDate() + String(project).length) % 3;
  if (project && pick === 0) return `Back to ${project}?`;
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}

// "Just now", "5 min ago", "3 h ago", "Yesterday", "Mon", "12 Nov".
export function ago(seconds, now = Date.now() / 1000) {
  if (!seconds) return "";
  const gap = Math.max(0, now - seconds);
  if (gap < 60) return "Just now";
  if (gap < 3600) return `${Math.floor(gap / 60)} min ago`;
  const day = (t) => Math.floor((t - new Date(t * 1000).getTimezoneOffset() * 60) / 86400);
  const days = day(now) - day(seconds);
  if (days === 0) return `${Math.floor(gap / 3600)} h ago`;
  if (days === 1) return "Yesterday";
  const when = new Date(seconds * 1000);
  if (days < 7) return when.toLocaleDateString([], { weekday: "short" });
  return when.toLocaleDateString([], { day: "numeric", month: "short" });
}

// Assets in sections, newest first: Today, Yesterday, This week, Earlier (empty ones go).
export function assetSections(assets, now = Date.now() / 1000) {
  const day = (t) => Math.floor((t - new Date(t * 1000).getTimezoneOffset() * 60) / 86400);
  const order = ["Today", "Yesterday", "This week", "Earlier"];
  const groups = new Map(order.map((name) => [name, []]));
  for (const asset of [...(assets || [])].sort((a, b) => (b.changed || 0) - (a.changed || 0))) {
    const days = asset.changed ? day(now) - day(asset.changed) : 99;
    const name = days <= 0 ? "Today" : days === 1 ? "Yesterday" : days < 7 ? "This week" : "Earlier";
    groups.get(name).push(asset);
  }
  return order.filter((name) => groups.get(name).length).map((name) => ({ title: name, assets: groups.get(name) }));
}

// The kinds present, for the filter row, in a fixed order.
export function assetKinds(assets) {
  const order = ["model", "image", "material", "sound", "scene", "other"];
  const present = new Set((assets || []).map((asset) => asset.kind));
  return order.filter((kind) => present.has(kind));
}

// A message with the assets it is about named at its end (a device sends text only).
export function withContext(text, context) {
  const named = (context || []).filter((item) => item.type === "asset").map((item) => item.path);
  if (!named.length) return text;
  return `${text}\n\nAbout: ${named.join(", ")}`;
}
