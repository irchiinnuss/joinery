// Joinery Remote's phone page (ADR 0093): pair, pick a project, follow its chat and direct it.
// Everything the phone may do is an action the server and the chat host check again.
import { Offline, Stream, get, post } from "./api.js";
import {
  POLICY_STOP, apply, checksLine, clock, diffLines, emptyProject, facts, fromHistory,
  needsOpening, notesWorstFirst,
} from "./state.js";
import {
  button, compare, confirmSheet, h, icon, iconButton, mark, reconcile, rich, sheet, single,
  sounds, tap, toast,
} from "./view.js";

// What went wrong in the page, for the browser test (tests/remote_page/drive.mjs).
window.__errors = [];
addEventListener("error", (event) => window.__errors.push(String(event.message || event)));
addEventListener("unhandledrejection", (event) => window.__errors.push(String(event.reason)));
document.documentElement.dataset.ui = "2";

const app = document.getElementById("app");
const ui = {
  me: null,
  project: null, // {id, name, agent, editor, ...}
  state: emptyProject(),
  stream: null,
  link: "connecting", // live | connecting | asleep | gone
  lastSeen: 0,
  editor: false,
  // A saved chat shown instead of the open one: {id, title, items}, or null.
  other: null,
  details: false,
  unseen: 0,
  draft: "",
  sending: false,
  // The change a message is about, after "Ask for changes" (its summary), or "".
  askAbout: "",
};
let frame = 0;

function render() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    if (ui.project) chatScreen();
  });
}

function screen(...children) {
  layout.project = "";
  app.className = "";
  app.replaceChildren(...children);
}

// What this phone may do (Settings → Remote on the Mac); the server checks it again.
function can(scope) {
  return !ui.me || !Array.isArray(ui.me.scopes) || ui.me.scopes.includes(scope);
}

function badge(glyph, cls = "") {
  return h("span", { class: `badge-icon ${cls}`.trim(), "aria-hidden": "true" }, icon(glyph));
}

function spinner() {
  return h("span", { class: "spinner", "aria-hidden": "true" });
}

// --- Pairing ---------------------------------------------------------------------------

function guessName() {
  const agent = navigator.userAgent;
  if (/iPhone/.test(agent)) return "iPhone";
  if (/iPad/.test(agent)) return "iPad";
  if (/Android/.test(agent)) return "Android phone";
  return "Browser";
}

function pairScreen(message = "") {
  closeProject();
  const code = new URLSearchParams(location.hash.slice(1)).get("pair") || "";
  const status = h("p", { class: "status", role: "status", text: message });
  const codeInput = h("input", {
    id: "pair-code", name: "code", value: code, autocomplete: "one-time-code",
    autocapitalize: "characters", spellcheck: "false", required: true, maxlength: "11",
    class: "code", inputmode: "text", placeholder: "ABCDE-FGHJK", "aria-describedby": "pair-help",
  });
  const nameInput = h("input", { id: "pair-name", name: "name", value: guessName(), maxlength: "60", required: true, autocomplete: "off" });
  const pair = h("button", { type: "submit", class: "button primary wide" }, "Pair");
  const form = h("form", { class: "card form", onsubmit: (event) => submitPair(event, codeInput, nameInput, pair, status) },
    h("div", { class: "field" }, h("label", { for: "pair-code", text: "Code" }), codeInput),
    h("div", { class: "field" }, h("label", { for: "pair-name", text: "This phone's name" }), nameInput),
    pair, status);
  screen(h("main", { class: "page narrow pair" },
    h("div", { class: "hero" },
      mark("mark hero-mark"),
      h("h1", { text: "Pair this phone" }),
      h("p", { class: "muted", id: "pair-help", text: "Use the code from Settings → Remote on your Mac. The Mac asks you before anything is paired." })),
    form,
    h("ol", { class: "how" },
      h("li", {}, h("span", { class: "how-n", "aria-hidden": "true", text: "1" }), h("span", { text: "On your Mac, open Settings → Remote → Pair a device." })),
      h("li", {}, h("span", { class: "how-n", "aria-hidden": "true", text: "2" }), h("span", { text: "Scan its QR code with this phone's camera, or type the code." })),
      h("li", {}, h("span", { class: "how-n", "aria-hidden": "true", text: "3" }), h("span", { text: "Answer “Pair …?” on the Mac." })))));
}

function setStatus(status, text, kind = "") {
  status.className = `status ${kind}`.trim();
  status.replaceChildren(...(kind === "waiting" ? [spinner(), text] : [text]));
}

async function submitPair(event, codeInput, nameInput, pair, status) {
  event.preventDefault();
  pair.disabled = true;
  tap();
  setStatus(status, "Asking the Mac…", "waiting");
  let asked;
  try {
    asked = await post("/api/pair", {
      code: codeInput.value, name: nameInput.value, platform: platformName(),
    });
  } catch (error) {
    setStatus(status, "The Mac can't be reached. Is Tailscale on?", "warn");
    pair.disabled = false;
    return;
  }
  if (!asked.ok) {
    setStatus(status, asked.data.error || "Couldn't pair.", "warn");
    pair.disabled = false;
    return;
  }
  setStatus(status, "Answer on your Mac: Settings → Remote → Pair.", "waiting");
  const until = Date.now() + 5 * 60 * 1000;
  while (Date.now() < until) {
    await new Promise((done) => setTimeout(done, 1500));
    let poll;
    try {
      poll = await post("/api/pair/status", { request_id: asked.data.request_id, secret: asked.data.secret });
    } catch (error) {
      continue;
    }
    const answer = poll.data.state;
    if (answer === "allowed") {
      history.replaceState(null, "", "/");
      toast("Paired.", "success");
      return projectsScreen();
    }
    if (answer === "denied") {
      setStatus(status, "The Mac said no.", "warn");
      pair.disabled = false;
      return;
    }
    if (answer === "expired" || answer === "unknown") break;
  }
  setStatus(status, "That request expired. Make a new code on the Mac.", "warn");
  pair.disabled = false;
}

function platformName() {
  const agent = navigator.userAgent;
  if (/iPhone|iPad/.test(agent)) return "iOS";
  if (/Android/.test(agent)) return "Android";
  if (/Mac OS X/.test(agent)) return "macOS";
  return navigator.platform || "";
}

// --- Projects --------------------------------------------------------------------------

function projectsHeader() {
  return h("header", { class: "large-title" },
    h("h1", { text: "Projects" }),
    button("Settings", settingsSheet, "quiet", { "aria-haspopup": "dialog", glyph: "settings" }));
}

async function projectsScreen({ resume = false } = {}) {
  closeProject();
  const wanted = resume ? new URLSearchParams(location.hash.slice(1)).get("p") : "";
  if (!resume && location.hash) history.replaceState(null, "", "/");
  screen(h("main", { class: "page" }, projectsHeader(), skeleton(3)));
  let answer;
  try {
    [answer, ui.me] = await Promise.all([get("/api/projects"), get("/api/me").then((me) => me.data)]);
  } catch (error) {
    return asleepScreen();
  }
  if (answer.status === 401) return pairScreen();
  const projects = answer.data.projects || [];
  const resumed = wanted && projects.find((project) => project.id === wanted && project.open);
  if (resumed) return openProject(resumed);
  screen(h("main", { class: "page" },
    projectsHeader(),
    projects.length
      ? h("ul", { class: "group" }, projects.map((project, index) => h("li", { vars: { "--i": index } }, projectRow(project))))
      : emptyState("folder", "No project is open on your Mac", "Open one in Joinery, then come back.", button("Look again", () => projectsScreen(), "secondary", { glyph: "refresh" })),
    ui.me && ui.me.name ? h("p", { class: "footnote", text: `Paired as ${ui.me.name}` }) : null));
}

function projectRow(project, current = false, picked = () => {}) {
  const state = project.waiting ? "waiting" : project.working ? "working" : project.open ? "idle" : "closed";
  return h("button", {
    type: "button", class: `row ${project.open ? "" : "closed"} ${current ? "current" : ""}`.trim(),
    onclick: () => {
      picked();
      if (current) return;
      if (project.open) openProject(project);
      else wakeProject(project);
    },
    disabled: !project.open && !project.can_open,
    "aria-current": current ? "true" : null,
  },
  h("span", { class: `avatar ${state}`, "aria-hidden": "true", text: (project.name || "?").slice(0, 1).toUpperCase() }),
  h("span", { class: "row-main" },
    h("span", { class: "row-title", text: project.name }),
    h("span", { class: "row-sub", text: projectLine(project) })),
  project.waiting ? h("span", { class: "pill accent tabular", text: String(project.waiting), "aria-hidden": "true" }) : null,
  icon("next", "chevron"));
}

function projectLine(project) {
  if (!project.open) return project.can_open ? "Closed · tap to open it without the editor" : "Closed · open it in Joinery on your Mac";
  const parts = [];
  if (project.waiting) parts.push(project.waiting === 1 ? "A change waits" : `${project.waiting} changes wait`);
  else if (project.working) parts.push("Working");
  if (project.todo) parts.push("To-do waits for Go");
  if (!parts.length) parts.push(project.editor ? "Open in the editor" : "Running without the editor");
  return parts.join(" · ");
}

function emptyState(glyph, title, text, ...actions) {
  return h("div", { class: "empty" }, badge(glyph, "large"), h("h2", { text: title }), h("p", { class: "muted", text }), ...actions);
}

// A project no editor has open: the always-on helper starts its chat.
async function wakeProject(project) {
  toast(`Opening ${project.name}…`);
  let answer;
  try {
    answer = await post(`/api/projects/${project.id}/open`, {});
  } catch (error) {
    return asleepScreen();
  }
  if (!answer.ok || !answer.data.ok) {
    toast(answer.data.text || answer.data.error || "It couldn't be opened.", "warn");
    return;
  }
  openProject({ ...project, ...answer.data.project, open: true });
}

// --- Settings: notifications ------------------------------------------------------------

function keyBytes(text) {
  const padded = (text + "===".slice((text.length + 3) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0));
}

function scopeWords() {
  if (!ui.me || !Array.isArray(ui.me.scopes)) return "";
  const words = [];
  if (ui.me.scopes.includes("watch")) words.push("follow");
  if (ui.me.scopes.includes("chat")) words.push("chat");
  if (ui.me.scopes.includes("decide")) words.push("accept or discard");
  if (!words.length) return "Can't do anything yet";
  const last = words.pop();
  const text = words.length ? `${words.join(", ")} and ${last}` : last;
  return `Can ${text}`;
}

async function settingsSheet() {
  const made = sheet("Settings", { action: button("Done", () => made.close(), "quiet") });
  const status = h("p", { class: "group-note", role: "status" });
  const toggle = h("input", { type: "checkbox", role: "switch", id: "push", class: "switch" });
  const can = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
  const standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
  made.body.append(
    h("div", { class: "group first" },
      h("label", { class: "switch-row", for: "push" },
        badge("bell"),
        h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Notifications" }),
          h("span", { class: "row-sub", text: "When a change waits, Journeyman needs you, or something goes wrong" })),
        toggle)),
    status,
    h("h3", { class: "group-label", text: "This phone" }),
    h("div", { class: "group" },
      h("div", { class: "info-row" }, badge("phone"),
        h("span", { class: "row-main" },
          h("span", { class: "row-title", text: (ui.me && ui.me.name) || "This phone" }),
          scopeWords() ? h("span", { class: "row-sub", text: scopeWords() }) : null))),
    h("p", { class: "group-note", text: "To unpair it, use Revoke in Settings → Remote on your Mac." }));
  if (!can) {
    toggle.disabled = true;
    status.textContent = /iPhone|iPad/.test(navigator.userAgent) && !standalone
      ? "Add Joinery to your Home Screen first (Share → Add to Home Screen), then open it from there."
      : "This browser can't show notifications.";
    return;
  }
  const info = await get("/api/push").catch(() => null);
  toggle.checked = !!(info && info.data.subscribed && Notification.permission === "granted");
  toggle.addEventListener("change", async () => {
    toggle.disabled = true;
    tap();
    try {
      if (toggle.checked) await pushOn(info.data.public_key, status);
      else await pushOff(status);
    } catch (error) {
      status.textContent = String(error.message || error);
      toggle.checked = !toggle.checked;
    }
    toggle.disabled = false;
  });
}

async function pushOn(key, status) {
  if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications are off for Joinery in this phone's settings.");
  const registration = await navigator.serviceWorker.ready;
  const subscription = (await registration.pushManager.getSubscription())
    || (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  const answer = await post("/api/push/subscribe", { subscription: subscription.toJSON() });
  if (!answer.ok) throw new Error(answer.data.text || "Your Mac didn't take the subscription.");
  status.textContent = "On. Nothing comes while you're at the editor.";
}

async function pushOff(status) {
  const registration = await navigator.serviceWorker.ready;
  const subscription = await registration.pushManager.getSubscription();
  if (subscription) {
    await post("/api/push/unsubscribe", { endpoint: subscription.endpoint });
    await subscription.unsubscribe();
  }
  status.textContent = "Off.";
}

function asleepScreen() {
  const retry = () => {
    removeEventListener("online", retry);
    projectsScreen();
  };
  addEventListener("online", retry);
  screen(h("main", { class: "page narrow center" },
    emptyState("offline", "Your Mac can't be reached", "It may be asleep or offline, or Tailscale is off on this phone.",
      button("Try again", retry, "primary", { glyph: "refresh" }))));
}

function skeleton(lines) {
  return h("div", { class: "skeleton", "aria-busy": "true", "aria-label": "Loading" },
    ...Array.from({ length: lines }, () => h("div", { class: "bar" })));
}

// --- A project's chat ------------------------------------------------------------------

function openProject(project) {
  closeProject();
  ui.project = project;
  ui.state = emptyProject();
  ui.other = null;
  ui.draft = "";
  ui.askAbout = "";
  ui.details = false;
  ui.link = "connecting";
  ui.editor = project.editor;
  location.hash = `p=${project.id}`;
  ui.stream = new Stream(project.id, {
    hello: (hello) => {
      ui.link = "live";
      ui.editor = hello.editor;
      ui.lastSeen = Date.now() / 1000;
      if (hello.gap) loadOpenChatHistory();
      render();
    },
    event: (event, catchingUp) => {
      const alerts = ui.state.alerts.length;
      apply(ui.state, event);
      ui.lastSeen = Date.now() / 1000;
      if (ui.state.alerts.length > alerts && !catchingUp) notify(ui.state.alerts[ui.state.alerts.length - 1]);
      render();
    },
    notice: () => {},
    gone: (reason) => {
      ui.link = reason === "revoked" ? "revoked" : "gone";
      if (reason === "revoked") return pairScreen("This phone was unpaired at the Mac.");
      render();
    },
    down: () => {
      ui.link = "asleep";
      render();
    },
  });
  ui.stream.open();
  chatScreen();
}

function closeProject() {
  if (ui.stream) ui.stream.close();
  ui.stream = null;
  ui.project = null;
}

async function loadOpenChatHistory() {
  if (!ui.state.chatId) return;
  const answer = await get(`/api/projects/${ui.project.id}/chats/${ui.state.chatId}`).catch(() => null);
  if (answer && answer.ok && !ui.state.items.length) {
    ui.state.items = fromHistory(answer.data.turns);
    render();
  }
}

function notify(alert) {
  if (document.hidden) {
    ui.unseen += 1;
    document.title = `(${ui.unseen}) Joinery Remote`;
  } else {
    toast(alert.text, alert.kind === "change_ready" ? "accent" : "info");
  }
  if (alert.kind !== "finished" && navigator.vibrate) navigator.vibrate(30);
}

document.addEventListener("visibilitychange", () => {
  if (!document.hidden) {
    ui.unseen = 0;
    document.title = "Joinery Remote";
  }
});

function linkLine() {
  if (ui.link === "live") return ui.editor ? "Editor open" : "Running without the editor";
  if (ui.link === "connecting") return "Connecting…";
  if (ui.link === "gone") return "The chat closed on the Mac";
  const seen = ui.lastSeen ? ` · last seen ${clock(ui.lastSeen)}` : "";
  return `Asleep or offline${seen}. Reconnecting…`;
}

// The chat's layout is made once per project. Each event updates only what changed: a
// message already shown keeps its node, so nothing re-animates, jumps or loses focus, and
// the message box is never redrawn, so typing, the cursor and the keyboard stay put.
const layout = {
  project: "", ready: false, header: null, headerKey: "", body: null, inner: null, log: null,
  tail: null, composer: null, jump: null, slots: new Map(), blocks: new WeakMap(), working: null,
};

function chatScreen() {
  const project = ui.project;
  let fresh = false;
  if (layout.project !== project.id || !app.contains(layout.body)) {
    fresh = true;
    layout.project = project.id;
    layout.ready = false;
    layout.slots = new Map();
    layout.blocks = new WeakMap();
    layout.headerKey = "";
    layout.working = null;
    layout.writing = null;
    layout.pinned = true;
    layout.limit = WINDOW;
    layout.firstKey = null;
    layout.hidden = 0;
    layout.header = h("header", { class: "topbar" });
    layout.log = h("ol", { class: "log", "aria-label": "Conversation" });
    layout.tail = h("div", { class: "tail" });
    layout.inner = h("div", { class: "chat-inner" }, layout.log, layout.tail);
    layout.body = h("main", { class: "chat", id: "chat" }, layout.inner);
    layout.jump = iconButton("bottom", "Jump to the latest", () => toBottom(true), "jump", { hidden: true });
    layout.body.addEventListener("scroll", () => {
      layout.pinned = nearBottom(80);
      if (layout.body.scrollTop < 400 && layout.hidden) loadEarlier();
      layout.jump.hidden = nearBottom(240);
    }, { passive: true });
    layout.composer = composer();
    app.className = "chat-app";
    app.replaceChildren(layout.header, layout.body, layout.jump, layout.composer.form);
  }
  const pinned = fresh || nearBottom(80);
  header(project);
  logView(pinned);
  tailView();
  layout.composer.sync();
  if (pinned) toBottom(false);
  else layout.jump.hidden = nearBottom(240);
  layout.pinned = pinned || nearBottom(80);
  layout.ready = true;
}

// The keyboard opening (or the phone turning) shrinks the chat: keep the latest in view.
const keepPinned = () => {
  if (ui.project && layout.body && layout.pinned) layout.body.scrollTop = layout.body.scrollHeight;
};
addEventListener("resize", keepPinned);
if (window.visualViewport) visualViewport.addEventListener("resize", keepPinned);

function nearBottom(slack) {
  const body = layout.body;
  return body.scrollHeight - body.scrollTop - body.clientHeight < slack;
}

function toBottom(smooth) {
  const body = layout.body;
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  body.scrollTo({ top: body.scrollHeight, behavior: smooth && !reduce ? "smooth" : "instant" });
  // Messages measured on the way in can grow the log: land on the real bottom.
  if (!smooth) requestAnimationFrame(() => { body.scrollTop = body.scrollHeight; });
  layout.jump.hidden = true;
}

function header(project) {
  const viewing = ui.other;
  const title = viewing ? viewing.title || "Chat" : project.name;
  const line = viewing ? `${project.name} · saved chat` : linkLine();
  const key = JSON.stringify([title, line, ui.link]);
  if (key === layout.headerKey) return;
  layout.headerKey = key;
  layout.header.replaceChildren(
    iconButton("menu", "Projects and chats", drawer, "", { "aria-haspopup": "dialog" }),
    h("div", { class: "topbar-title" },
      h("h1", { text: title }),
      h("p", { class: `link ${viewing ? "saved" : ui.link}`, role: "status" },
        h("span", { class: "link-dot", "aria-hidden": "true" }), h("span", { text: line }))),
    iconButton("settings", "Settings", settingsSheet, "", { "aria-haspopup": "dialog" }));
}

// The transcript as blocks: a run of steps is one group; everything else is one block.
function blocksOf(items) {
  const blocks = [];
  for (const item of items) {
    const last = blocks[blocks.length - 1];
    if (item.type === "step") {
      if (last && last.type === "steps") last.items.push(item);
      else blocks.push({ type: "steps", key: item, items: [item] });
    } else {
      blocks.push({ type: item.type, key: item, item });
    }
  }
  return blocks;
}

// Long chats: only the latest blocks are in the page; earlier ones come in as you scroll
// up to them, without moving what you are reading.
const WINDOW = 60;

function logView(pinned = true) {
  const viewing = ui.other;
  const items = viewing ? viewing.items : ui.state.items;
  const nodes = [];
  if (viewing) nodes.push(slot("saved-bar", "saved", savedBar));
  const blocks = blocksOf(items);
  // At the bottom the window slides back to the latest; nothing above you moves.
  if (pinned) layout.limit = WINDOW;
  let start = Math.max(0, blocks.length - layout.limit);
  if (!pinned && layout.firstKey) {
    // Reading further up: keep the first block shown where it is.
    const kept = blocks.findIndex((block) => block.key === layout.firstKey);
    if (kept >= 0) start = Math.min(start, kept);
  }
  layout.limit = Math.max(WINDOW, blocks.length - start);
  layout.firstKey = blocks[start] ? blocks[start].key : null;
  layout.hidden = start;
  if (start) nodes.push(slot("earlier", start, () => h("li", { class: "earlier" }, button("Show earlier messages", loadEarlier, "quiet small"))));
  for (const block of blocks.slice(start)) nodes.push(blockNode(block));
  // The caret sits on the reply that is still being written.
  const last = blocks[blocks.length - 1];
  const writing = !viewing && ui.state.working && last && last.type === "reply" ? layout.blocks.get(last.key).node : null;
  if (layout.writing !== writing) {
    if (layout.writing) layout.writing.classList.remove("streaming");
    if (writing) writing.classList.add("streaming");
    layout.writing = writing;
  }
  if (!items.length) nodes.push(viewing ? slot("empty-saved", "e", () => h("li", { class: "empty-log", text: "Nothing in this chat yet." })) : slot("empty-chat", "e", emptyChat));
  reconcile(layout.log, nodes);
}

function loadEarlier() {
  if (!layout.hidden) return;
  const body = layout.body;
  const height = body.scrollHeight;
  layout.limit += WINDOW;
  logView(false);
  body.scrollTop += body.scrollHeight - height;
}

function emptyChat() {
  return h("li", { class: "empty-chat" },
    mark("mark"),
    h("h2", { text: "What should Journeyman do?" }),
    h("p", { class: "muted", text: "Ask Journeyman something. It works on your Mac, and every change waits for you." }));
}

function savedBar() {
  return h("li", { class: "saved-bar" },
    h("span", { text: "A saved chat. A message here runs beside the open one." }),
    button("Back to live", () => { ui.other = null; render(); }, "quiet small"));
}

// One block's node, made once and then only updated (a reply grows as it streams).
function blockNode(block) {
  const known = layout.blocks.get(block.key);
  const sig = block.type === "steps" ? `${block.items.length}:${block.items[block.items.length - 1].text}`
    : block.type === "reply" ? block.item.text
      : block.type === "notice" && isPolicy(block.item) ? (ui.state.stop === block.item.text ? "short" : "full") : "";
  if (known && known.sig === sig) return known.node;
  if (known && known.update) {
    known.update(block);
    known.sig = sig;
    return known.node;
  }
  const made = makeBlock(block);
  if (layout.ready) made.node.classList.add("enter");
  layout.blocks.set(block.key, { ...made, sig });
  return made.node;
}

function makeBlock(block) {
  const item = block.item;
  if (block.type === "you") return { node: h("li", { class: "msg you" }, h("p", { class: "bubble", text: item.text })) };
  if (block.type === "reply") {
    const prose = h("div", { class: "prose" }, rich(item.text));
    return { node: h("li", { class: "msg reply" }, prose), update: (b) => prose.replaceChildren(...rich(b.item.text)) };
  }
  if (block.type === "steps") {
    const label = h("span", { class: "steps-label" });
    const latest = h("span", { class: "steps-latest" });
    const list = h("ol", { class: "step-list" });
    const update = (b) => {
      const count = b.items.length;
      // One step reads as itself; a run as its count and the latest.
      label.textContent = count === 1 ? b.items[0].text : `${count} steps`;
      latest.textContent = count === 1 ? "" : b.items[count - 1].text;
      latest.hidden = count === 1;
      list.replaceChildren(...b.items.map((step) => h("li", {}, icon("check"), h("span", { text: step.text }))));
    };
    update(block);
    const node = h("li", { class: "steps" },
      h("details", {},
        h("summary", {}, badge("steps", "small"), h("span", { class: "steps-text" }, label, latest), icon("down", "chevron")),
        list));
    return { node, update };
  }
  if (block.type === "decision") {
    return { node: h("li", { class: `decision ${item.accepted ? "kept" : "dropped"}` }, h("span", { class: "decision-pill" }, icon(item.accepted ? "check" : "close"), h("span", { text: item.text }))) };
  }
  const stop = isPolicy(item);
  if (stop && ui.state.stop === item.text && !ui.other) {
    // The stop card below says it in full until it is read.
    return { node: h("li", { class: "decision policy" }, h("span", { class: "decision-pill" }, icon("shield"), h("span", { text: POLICY_STOP }))) };
  }
  return {
    node: h("li", { class: `notice-line ${item.level || "info"} ${stop ? "policy" : ""}`.trim() },
      icon(stop ? "shield" : item.level === "warn" ? "alert" : "chat"), h("span", { text: item.text })),
  };
}

function isPolicy(item) {
  return item.level === "warn" && String(item.text).startsWith(POLICY_STOP);
}

// A part of the tail, rebuilt only when its key changes (arrays compare item by item).
function slot(name, key, build) {
  const known = layout.slots.get(name);
  const same = known && (Array.isArray(key)
    ? key.length === known.key.length && key.every((part, i) => part === known.key[i])
    : key === known.key);
  if (same) return known.node;
  const node = build();
  if (layout.ready && !known) node.classList.add("enter");
  layout.slots.set(name, { key, node });
  return node;
}

function tailView() {
  const state = ui.state;
  const nodes = [];
  if (!ui.other) {
    if (state.stop) nodes.push(slot("stop", state.stop, () => stopCard(state.stop)));
    if (state.artGate) {
      nodes.push(slot("art", true, () => h("div", { class: "card note-card", role: "note" }, badge("alert"),
        h("p", { text: "Waiting for the art direction to be approved at the editor (/art → Approve)." }))));
    }
    if (state.working) nodes.push(workingRow(state.step || "Working…"));
    for (const task of Object.values(state.tasks)) nodes.push(slot(`task:${task.task_id}`, JSON.stringify(task), () => taskCard(task)));
    if (state.offer) nodes.push(slot("offer", [state.offer], () => offerCard(state.offer)));
    if (state.todo) nodes.push(slot("todo", [state.todo], () => todoCard(state.todo)));
    if (state.change) {
      const tx = state.change.transaction_id;
      nodes.push(slot("change", [state.change, ui.details, ui.state.opened.has(tx), can("decide"), can("chat")], () => changeCard(state.change)));
    }
  }
  for (const name of [...layout.slots.keys()]) {
    if (!nodes.includes(layout.slots.get(name).node) && !name.startsWith("empty") && name !== "saved-bar" && name !== "earlier") layout.slots.delete(name);
  }
  reconcile(layout.tail, nodes);
}

function workingRow(text) {
  if (!layout.working) {
    const label = h("span", { class: "working-text" });
    layout.working = { label, node: h("div", { class: "working", role: "status" }, h("span", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")), label) };
  }
  if (layout.working.label.textContent !== text) layout.working.label.textContent = text;
  return layout.working.node;
}

function stopCard(text) {
  return h("section", { class: "card stop-card", role: "alert" },
    h("div", { class: "card-head" }, badge("shield", "danger"), h("h2", { text: "Stopped by project policy" })),
    h("p", { text: text.replace(/^Stopped by project policy:\s*/, "") }),
    h("p", { class: "muted small", text: "No tool here can do it? The command above is the user's own approval — only they can run it." }),
    h("div", { class: "actions" }, button("I've read it", () => { ui.state.stop = ""; render(); }, "secondary")));
}

function taskCard(task) {
  const live = task.state === "working" || task.state === "waiting";
  const stop = live && can("chat")
    ? button("Stop", () => act({ kind: "cancel", task_id: task.task_id }), "quiet small", { "aria-label": `Stop ${task.title}` })
    : null;
  return h("section", { class: "card task" },
    live ? spinner() : badge(task.state === "failed" ? "alert" : "check", "small"),
    h("div", { class: "row-main" },
      h("span", { class: "row-title", text: task.title || "Task" }),
      task.step ? h("span", { class: "row-sub", text: task.step }) : null),
    stop);
}

function offerCard(offer) {
  return h("section", { class: "card stack" },
    h("div", { class: "card-head" }, badge("swap"), h("h2", { text: "Journeyman paused" })),
    h("p", { text: offer.message || "Journeyman ran out of quota." }),
    can("chat") ? h("div", { class: "actions" },
      button("Not now", () => act({ kind: "provider_switch", agent: "" }), "secondary"),
      button(`Continue with ${offer.to_name || offer.to}`, () => act({ kind: "provider_switch", agent: offer.to }), "primary")) : null);
}

function todoCard(todo) {
  const steps = (todo.steps || []).map((step, index) => {
    const done = (todo.step_states || [])[index] || "";
    return h("li", { class: `todo-step ${done}` }, h("span", { class: "todo-n", "aria-hidden": "true", text: done === "done" ? "" : String(index + 1) }, done === "done" ? icon("check") : null),
      h("span", { text: typeof step === "string" ? step : step.title || "" }));
  });
  const checks = (todo.done_when || []).map((item) => h("li", { class: `check ${item.status || ""}` },
    icon(item.status === "pass" ? "check" : item.status === "fail" ? "close" : "task"), h("span", { text: item.text })));
  const waiting = todo.state === "waiting";
  return h("section", { class: "card stack todo", "aria-label": "To-do" },
    h("div", { class: "card-head" }, badge("plan"), h("h2", { text: waiting ? "Journeyman's plan" : "Working through the plan" })),
    h("ol", { class: "todo-steps" }, steps),
    checks.length ? h("div", { class: "subsection" }, h("h3", { text: "Done when" }), h("ul", { class: "checks" }, checks)) : null,
    waiting && can("chat") ? h("div", { class: "actions" },
      button("Cancel", () => act({ kind: "todo_cancel", todo_id: todo.todo_id }), "secondary"),
      button("Go", () => { tap(); act({ kind: "todo_go", todo_id: todo.todo_id }); }, "primary")) : null);
}

// "1 changed · 1 new": what the change touches, counted.
function tally(change) {
  const counts = { changed: 0, new: 0, removed: 0 };
  for (const file of change.changes || []) {
    const kind = String(file.change || "");
    if (/creat|add|new/.test(kind)) counts.new += 1;
    else if (/remov|delet/.test(kind)) counts.removed += 1;
    else counts.changed += 1;
  }
  const chips = [];
  if (counts.changed) chips.push(h("span", { class: "chip" }, icon("file"), `${counts.changed} changed`));
  if (counts.new) chips.push(h("span", { class: "chip add" }, icon("file"), `${counts.new} new`));
  if (counts.removed) chips.push(h("span", { class: "chip remove" }, icon("file"), `${counts.removed} removed`));
  return chips;
}

function changeCard(change) {
  const tx = change.transaction_id;
  const mustOpen = needsOpening(change) && !ui.state.opened.has(tx);
  const lines = facts(change);
  const checks = checksLine(change);
  const failed = (change.failed_checks || []).length;
  const notes = notesWorstFirst(change);
  const chips = tally(change);
  if (checks) chips.push(h("span", { class: `chip ${failed ? "warn" : "ok"}` }, icon(failed ? "alert" : "check"), checks));
  const card = h("section", { class: "card change", "aria-label": "Change waiting for review" },
    h("p", { class: "eyebrow" }, h("span", { class: "eyebrow-dot", "aria-hidden": "true" }), "Waiting for you"),
    h("h2", { text: change.summary || "Changes" }),
    chips.length ? h("div", { class: "chips" }, chips) : null,
    lines.length ? h("ul", { class: "facts" }, lines.map((fact) => h("li", { text: fact }))) : null,
    notes.length ? h("ul", { class: "notes" }, notes.slice(0, ui.details ? notes.length : 2).map((note) => h("li", { class: note.severity }, icon(note.severity === "info" ? "chat" : "alert"), h("span", { text: note.text })))) : null,
    mediaView(change));
  if (ui.details) card.append(detailsView(change));
  if (can("decide")) {
    const accept = mustOpen
      ? button("Open the change", () => openChange(tx), "primary", { trailing: "next" })
      : button("Accept", () => decide(tx, true, change), "primary", { glyph: "check" });
    card.append(h("div", { class: "decide" },
      button("Discard", () => decide(tx, false, change), "secondary"),
      accept));
  } else {
    card.append(h("p", { class: "muted small", text: "Accept or Discard it at the editor: this phone may not decide." }));
  }
  const more = [];
  if (can("chat")) more.push(button("Ask for changes", () => askForChanges(change), "quiet small", { glyph: "pencil" }));
  if (!mustOpen && !ui.details) more.push(button("Details", () => openChange(tx), "quiet small", { glyph: "steps" }));
  if (more.length) card.append(h("div", { class: "more" }, more));
  return card;
}

function mediaView(change) {
  if (change.media_pending && !(change.media || []).some((item) => item.after || item.before)) {
    return h("div", { class: "media-pending" }, h("div", { class: "skeleton" }, h("div", { class: "bar tall" })), h("p", { class: "muted small", text: "Rendering the before and after…" }));
  }
  const base = `/api/projects/${ui.project.id}/`;
  const shown = [];
  for (const item of change.media || []) {
    const label = item.label || item.path || "Change";
    const before = item.before ? base + item.before : "";
    const after = item.after ? base + item.after : "";
    if (!before && !after) continue;
    if (item.media === "audio") shown.push(sounds(before, after, label));
    else if (before && after) shown.push(compare(before, after, label));
    else shown.push(single(after || before, label, after ? "after" : "before"));
  }
  return shown.length ? h("div", { class: "media" }, shown) : null;
}

function detailsView(change) {
  const parts = [];
  for (const result of change.done_when || []) {
    parts.push(h("li", { class: `check ${result.status}` }, icon(result.status === "pass" ? "check" : result.status === "fail" ? "close" : "task"),
      h("span", { text: `${result.text}${result.evidence ? ` — ${result.evidence}` : ""}` })));
  }
  const diff = diffLines(change.diff);
  return h("div", { class: "details" },
    (change.not_as_asked || []).length ? h("div", { class: "subsection" }, h("h3", { text: "Not as asked" }), h("ul", { class: "plain" }, change.not_as_asked.map((line) => h("li", { text: line })))) : null,
    (change.failed_checks || []).length ? h("div", { class: "subsection" }, h("h3", { text: "Checks that failed" }), h("ul", { class: "plain" }, change.failed_checks.map((problem) => h("li", { text: problem.text || problem.message || JSON.stringify(problem) })))) : null,
    parts.length ? h("div", { class: "subsection" }, h("h3", { text: "Done when" }), h("ul", { class: "checks" }, parts)) : null,
    (change.changes || []).length ? h("div", { class: "subsection" }, h("h3", { text: "Files" }), h("ul", { class: "files" }, change.changes.map((file) => h("li", {}, icon("file"), h("span", { text: `${file.path}` }))))) : null,
    diff.length ? h("pre", { class: "diff", tabindex: "0", "aria-label": "Changed lines" }, diff.map((line) => h("span", { class: line.kind, text: line.text + "\n" }))) : null);
}

async function openChange(tx) {
  // A POST: opening is what lets Accept through, so no GET may do it.
  const answer = await post(`/api/projects/${ui.project.id}/changes/${tx}/open`, {}).catch(() => null);
  if (!answer || !answer.ok) {
    toast((answer && answer.data.error) || "That change isn't waiting any more.", "warn");
    return;
  }
  ui.state.opened.add(tx);
  if (ui.state.change && ui.state.change.transaction_id === tx) ui.state.change = { ...ui.state.change, ...answer.data };
  ui.details = true;
  render();
}

// Accept and Discard each ask once: a stray tap on a phone shouldn't keep or drop work.
async function decide(tx, accept, change) {
  const sure = await confirmSheet(accept
    ? { title: "Accept this change?", text: `“${change.summary || "This change"}” is kept on your Mac, exactly as if you pressed Accept there.`, yes: "Accept", kind: "primary", glyph: "check" }
    : { title: "Discard this change?", text: "Your Mac puts every file it touched back as it was.", yes: "Discard", kind: "danger", glyph: "close" });
  if (!sure) return;
  tap(12);
  const done = await act({ kind: "decision", transaction_id: tx, accept });
  if (done && done.ok) ui.details = false;
}

// "Ask for changes": the next message is about this change; Journeyman revises it.
function askForChanges(change) {
  ui.askAbout = change.summary || "this change";
  layout.composer.sync();
  layout.composer.focus();
}

// --- Composer --------------------------------------------------------------------------

function composer() {
  const input = h("textarea", {
    id: "message", rows: "1", "aria-label": "Message", enterkeyhint: "send",
  });
  const send = h("button", { type: "submit", class: "round send", "aria-label": "Send", title: "Send" }, icon("up"));
  const grow = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 160)}px`;
  };
  input.addEventListener("input", () => {
    ui.draft = input.value;
    buttons();
    grow();
  });
  // While Journeyman works, Stop takes Send's place until there is something to send.
  function buttons() {
    const typed = !!ui.draft.trim();
    const working = ui.state.working && !ui.other;
    stop.hidden = !working || typed;
    send.hidden = working && !typed;
    send.classList.toggle("ready", typed);
  }
  // On a hardware keyboard, Ctrl or Cmd with Enter sends; Enter alone starts a new line.
  input.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      sendDraft();
    }
  });
  const stop = h("button", { type: "button", class: "round stop", "aria-label": "Stop Journeyman", title: "Stop", onclick: () => { tap(); act({ kind: "cancel" }); } }, icon("stop"));
  const aboutText = h("span", { class: "about-text" });
  const about = h("div", { class: "about", hidden: true },
    icon("pencil"), aboutText,
    iconButton("close", "Not about the change", () => { ui.askAbout = ""; sync(); }, "quiet small"));
  const box = h("div", { class: "composer-box" }, input, stop, send);
  const note = h("p", { class: "composer-note", hidden: true, text: "This phone may follow only. Chat from the editor, or allow chat in Settings → Remote on your Mac." });
  const form = h("form", { class: "composer", onsubmit: (event) => { event.preventDefault(); sendDraft(); } },
    about, box, note);
  function sync() {
    if (input.value !== ui.draft) {
      input.value = ui.draft;
      grow();
    }
    const chat = can("chat");
    box.hidden = !chat;
    note.hidden = chat;
    input.placeholder = placeholder();
    send.disabled = ui.sending;
    buttons();
    about.hidden = !ui.askAbout || !!ui.other;
    aboutText.textContent = ui.askAbout ? `About “${ui.askAbout}”` : "";
  }
  return { form, sync, focus: () => input.focus() };
}

function placeholder() {
  if (ui.link === "asleep") return "Write now, send when it's back";
  if (ui.other) return `Message “${ui.other.title || "this chat"}”`;
  if (ui.askAbout) return "What should change?";
  return ui.state.working ? "Queue a message" : "Ask Journeyman";
}

async function sendDraft() {
  const text = ui.draft.trim();
  if (!text || ui.sending) return;
  const action = ui.other && ui.other.id !== ui.state.chatId
    ? { kind: "chat_task", text, chat_id: ui.other.id }
    : { kind: "prompt", text };
  ui.sending = true;
  tap();
  render();
  const done = await act(action);
  ui.sending = false;
  // Pending: it is the editor's to send now, and the outcome shows in the chat.
  if (done && (done.ok || done.pending)) {
    ui.draft = "";
    ui.askAbout = "";
    if (ui.other) ui.other.items.push({ type: "you", text });
  }
  render();
}

async function act(action) {
  let answer;
  try {
    answer = await post(`/api/projects/${ui.project.id}/actions`, action);
  } catch (error) {
    if (error instanceof Offline) {
      toast("Not sent: your Mac is asleep or offline. Send it again when it's back.", "warn");
      return null;
    }
    throw error;
  }
  if (answer.status === 401) {
    pairScreen("This phone was unpaired at the Mac.");
    return null;
  }
  const text = answer.data.text || answer.data.error || "";
  if (answer.data.pending) toast(text || "Waiting for your Mac.", "info");
  else if (!answer.ok || !answer.data.ok) toast(text || "That didn't work.", "warn");
  else if (text && text !== "Sent." && text !== "Done.") toast(text, "info");
  return answer.data;
}

// --- The drawer: projects and this project's chats ---------------------------------------

async function drawer() {
  const made = sheet(null, { label: "Projects and chats", kind: "drawer" });
  const chats = h("ul", { class: "group" }, h("li", {}, skeleton(2)));
  const projects = h("ul", { class: "group" }, h("li", {}, skeleton(1)));
  made.body.append(
    h("div", { class: "drawer-head" }, mark("mark small"), h("span", { class: "drawer-title", text: "Joinery" }),
      iconButton("close", "Close", made.close, "quiet")),
    h("h3", { class: "group-label", text: `Chats in ${ui.project.name}` }), chats,
    h("h3", { class: "group-label", text: "Projects" }), projects,
    h("div", { class: "drawer-foot" },
      button("All projects", () => { made.close(); projectsScreen(); }, "secondary", { glyph: "folder" }),
      button("Settings", () => { made.close(); settingsSheet(); }, "quiet", { glyph: "settings" })));
  const id = ui.project.id;
  const [chatAnswer, projectAnswer] = await Promise.all([
    get(`/api/projects/${id}/chats`).catch(() => null),
    get("/api/projects").catch(() => null),
  ]);
  if (!ui.project || ui.project.id !== id) return;
  const saved = (chatAnswer && chatAnswer.ok && chatAnswer.data.chats) || [];
  const rows = [h("li", {}, h("button", {
    type: "button", class: `row ${ui.other ? "" : "current"}`, "aria-current": ui.other ? null : "true",
    onclick: () => { ui.other = null; made.close(); render(); },
  },
  badge("chat", "small accent"),
  h("span", { class: "row-main" }, h("span", { class: "row-title", text: "The chat open in the editor" }), h("span", { class: "row-sub", text: "Live" }))))];
  saved.forEach((chat, index) => {
    const current = ui.other && ui.other.id === chat.id;
    rows.push(h("li", { vars: { "--i": index } }, h("button", {
      type: "button", class: `row ${current ? "current" : ""}`.trim(), "aria-current": current ? "true" : null,
      onclick: () => { made.close(); openSaved(chat); },
    },
    badge("chat", "small"),
    h("span", { class: "row-main" }, h("span", { class: "row-title", text: chat.title || "Untitled chat" }),
      h("span", { class: "row-sub tabular", text: `${chat.turns} ${chat.turns === 1 ? "request" : "requests"}` + (chat.id === ui.state.chatId ? " · open in the editor" : "") })))));
  });
  chats.replaceChildren(...rows);
  const list = (projectAnswer && projectAnswer.ok && projectAnswer.data.projects) || [];
  projects.replaceChildren(...(list.length
    ? list.map((project) => h("li", {}, projectRow(project, project.id === id, made.close)))
    : [h("li", { class: "group-empty muted small", text: "No projects to show." })]));
}

async function openSaved(chat) {
  if (chat.id === ui.state.chatId) {
    ui.other = null;
    return render();
  }
  ui.other = { id: chat.id, title: chat.title, items: [] };
  render();
  const answer = await get(`/api/projects/${ui.project.id}/chats/${chat.id}`).catch(() => null);
  if (answer && answer.ok && ui.other && ui.other.id === chat.id) {
    ui.other.items = fromHistory(answer.data.turns);
    render();
  }
}

// --- Start -----------------------------------------------------------------------------

if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
if (location.hash.includes("pair=")) pairScreen();
else projectsScreen({ resume: true });
