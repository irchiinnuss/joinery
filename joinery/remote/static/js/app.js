// Joinery Remote's phone page (ADR 0093): pair, then the current project's chat, with the
// chats drawer to the left and the assets panel to the right (swipe, or the header
// buttons). Everything the phone may do is an action the server and the chat host check
// again.
import { Offline, Stream, get, post } from "./api.js";
import { AssetsPanel } from "./assets.js";
import { Panels } from "./gestures.js";
import {
  POLICY_STOP, ago, apply, checksLine, clock, diffLines, emptyProject, facts, filterChats,
  fromHistory, greeting, isUnread, markSeen, needsOpening, notesWorstFirst, provider,
  withContext,
} from "./state.js";
import {
  button, compare, confirmSheet, h, icon, iconButton, mark, reconcile, rich, sheet, single,
  sounds, tap, toast,
} from "./view.js";

// What went wrong in the page, for the browser tests (tests/remote_ui, tests/remote_page).
window.__errors = [];
addEventListener("error", (event) => window.__errors.push(String(event.message || event)));
addEventListener("unhandledrejection", (event) => window.__errors.push(String(event.reason)));
document.documentElement.dataset.ui = "3";

const app = document.getElementById("app");
const ui = {
  me: null,
  project: null, // {id, name, agent, editor, ...}
  projects: [],
  state: emptyProject(),
  stream: null,
  link: "connecting", // live | connecting | asleep | gone
  lastSeen: 0,
  editor: false,
  agent: "",
  // A saved chat shown instead of the open one: {id, title, items}, or null.
  other: null,
  // New chat: the next message starts one; the transcript shows from [since].
  fresh: false,
  since: 0,
  details: false,
  unseen: 0,
  draft: "",
  sending: false,
  // What the next message is about: [{type: "change", label} | {type: "asset", key, path, name, kind}].
  context: [],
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
  dropLayout();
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

// This phone's own small memory: the last project and which chats were seen.
const kept = {
  get(key, fallback) {
    try {
      const raw = localStorage.getItem(`joinery-remote:${key}`);
      return raw === null ? fallback : JSON.parse(raw);
    } catch (error) {
      return fallback;
    }
  },
  set(key, value) {
    try { localStorage.setItem(`joinery-remote:${key}`, JSON.stringify(value)); } catch (error) { /* private mode */ }
  },
};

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
  const form = h("form", { class: "form", onsubmit: (event) => submitPair(event, codeInput, nameInput, pair, status) },
    h("div", { class: "field" }, h("label", { for: "pair-code", text: "Pairing code" }), codeInput),
    h("div", { class: "field" }, h("label", { for: "pair-name", text: "Name for this phone" }), nameInput),
    pair, status);
  screen(h("main", { class: "page narrow pair" },
    h("div", { class: "hero" },
      mark("mark hero-mark"),
      h("h1", { text: "Pair this phone with your Mac" }),
      h("p", { class: "muted", id: "pair-help", text: "Then you can follow Journeyman, answer it and review changes from here." })),
    form,
    h("ol", { class: "how", "aria-label": "How to pair" },
      h("li", {}, h("span", { class: "how-n", "aria-hidden": "true", text: "1" }), h("span", { text: "On your Mac, open Joinery’s Settings → Remote → Pair a device." })),
      h("li", {}, h("span", { class: "how-n", "aria-hidden": "true", text: "2" }), h("span", { text: "Scan its QR code with this phone’s camera, or type the code above." })),
      h("li", {}, h("span", { class: "how-n", "aria-hidden": "true", text: "3" }), h("span", { text: "Allow this phone on the Mac. Nothing is paired until you do." })))));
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
      toast("Paired", "success");
      return start();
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

// --- Start and the project picker --------------------------------------------------------

async function loadProjects() {
  const [answer, me] = await Promise.all([get("/api/projects"), get("/api/me")]);
  if (answer.status === 401) return null;
  ui.me = me.data;
  ui.projects = answer.data.projects || [];
  return ui.projects;
}

// Straight into a project's chat: the one in the link, the last one here, or the only
// one open. Otherwise the picker.
async function start() {
  closeProject();
  screen(h("main", { class: "page" }, h("div", { class: "large-title" }, h("h1", { text: "Projects" })), skeleton(3)));
  let projects;
  try {
    projects = await loadProjects();
  } catch (error) {
    return asleepScreen();
  }
  if (projects === null) return pairScreen();
  const wanted = new URLSearchParams(location.hash.slice(1)).get("p") || kept.get("project", "");
  const open = projects.filter((project) => project.open);
  const found = projects.find((project) => project.id === wanted && project.open)
    || (open.length === 1 && !projects.some((project) => !project.open && project.id === wanted) ? open[0] : null);
  if (found) return openProject(found);
  projectsScreen();
}

function projectsScreen() {
  closeProject();
  if (location.hash) history.replaceState(null, "", "/");
  const projects = ui.projects;
  screen(h("main", { class: "page" },
    h("header", { class: "large-title" },
      h("h1", { text: "Projects" }),
      button("Settings", settingsSheet, "quiet", { "aria-haspopup": "dialog", glyph: "settings" })),
    projects.length
      ? h("ul", { class: "group" }, projects.map((project, index) => h("li", { vars: { "--i": Math.min(index, 12) } }, projectRow(project))))
      : emptyState("No project is open on your Mac", "Open one in Joinery, then look again", button("Look again", () => start(), "secondary", { glyph: "refresh" })),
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
  current ? icon("check", "chevron") : icon("next", "chevron"));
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

function emptyState(title, text, ...actions) {
  return h("div", { class: "empty" }, h("h2", { text: title }), h("p", { class: "muted", text }), ...actions);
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

function asleepScreen() {
  const retry = () => {
    removeEventListener("online", retry);
    start();
  };
  addEventListener("online", retry);
  screen(h("main", { class: "page narrow center offline" },
    h("div", { class: "offline-mark", "aria-hidden": "true" }, icon("offline")),
    h("h1", { text: "Can't reach your Mac" }),
    h("p", { class: "muted", text: "It may be asleep or offline, or Tailscale is off on this phone. This page looks again when the phone is back online." }),
    button("Try again", retry, "primary", { glyph: "refresh" })));
}

function skeleton(lines) {
  return h("div", { class: "skeleton", "aria-busy": "true", "aria-label": "Loading" },
    ...Array.from({ length: lines }, () => h("div", { class: "bar" })));
}

// --- Settings ---------------------------------------------------------------------------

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
  const able = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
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
    h("p", { class: "group-note", text: "What it may do is set on your Mac. To unpair it, use Revoke in Settings → Remote there." }),
    h("p", { class: "group-note", text: "Light or dark follows this phone’s setting." }));
  if (!able) {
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

// The agent in use. Choosing another stays at the Mac (ADR 0093: settings are editor-only).
function modelSheet() {
  const made = sheet("Model", { action: button("Done", () => made.close(), "quiet") });
  const current = provider(ui.agent);
  made.body.append(
    h("div", { class: "group first" },
      h("div", { class: "info-row" }, badge(current.glyph),
        h("span", { class: "row-main" },
          h("span", { class: "row-title", text: current.name }),
          h("span", { class: "row-sub", text: "Journeyman runs on it, on your Mac" })),
        icon("check", "chevron"))),
    h("p", { class: "group-note", text: "Pick another agent in Joinery on your Mac. When this one runs out of quota, Journeyman offers the switch here." }));
}

// --- A project's chat ------------------------------------------------------------------

function openProject(project) {
  closeProject();
  ui.project = project;
  ui.state = emptyProject();
  ui.other = null;
  ui.fresh = false;
  ui.since = 0;
  ui.draft = "";
  ui.context = [];
  ui.details = false;
  ui.link = "connecting";
  ui.editor = project.editor;
  ui.agent = project.agent || "";
  kept.set("project", project.id);
  history.replaceState(null, "", `/#p=${project.id}`);
  ui.stream = new Stream(project.id, {
    hello: (hello) => {
      ui.link = "live";
      ui.editor = hello.editor;
      if (hello.agent) ui.agent = hello.agent;
      ui.lastSeen = Date.now() / 1000;
      if (hello.gap) loadOpenChatHistory();
      render();
    },
    event: (event, catchingUp) => {
      const alerts = ui.state.alerts.length;
      const chat = ui.state.chatId;
      apply(ui.state, event);
      if (ui.state.chatId !== chat || ui.since > ui.state.items.length) {
        // Another chat opened at the host (a new one, or one picked at the editor).
        ui.since = 0;
        ui.fresh = false;
      }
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
  dropLayout();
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

function linkWords() {
  if (ui.link === "live") return ui.editor ? "Live · editor open" : "Live · no editor";
  if (ui.link === "connecting") return "Connecting…";
  if (ui.link === "gone") return "Chat closed on the Mac";
  return "Offline";
}

// The chat's layout is made once per project. Each event updates only what changed: a
// message already shown keeps its node, so nothing re-animates, jumps or loses focus, and
// the message box is never redrawn, so typing, the cursor and the keyboard stay put.
const layout = {
  project: "", ready: false, header: null, headerKey: "", body: null, inner: null, log: null,
  tail: null, composer: null, jump: null, slots: new Map(), blocks: new WeakMap(), working: null,
  stage: null, drawer: null, assets: null, panels: null, banner: null,
};

function dropLayout() {
  if (layout.panels) layout.panels.destroy();
  layout.panels = null;
  layout.project = "";
}

function chatScreen() {
  const project = ui.project;
  let fresh = false;
  if (layout.project !== project.id || !app.contains(layout.body)) {
    fresh = true;
    dropLayout();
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
    layout.banner = h("p", { class: "banner", role: "status", hidden: true });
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
    layout.stage = h("div", { class: "stage" }, layout.header, layout.banner, layout.body, layout.jump, layout.composer.form);
    layout.drawer = h("aside", { class: "panel left", id: "drawer", role: "dialog", "aria-modal": "true", "aria-label": "Chats", tabindex: "-1" });
    layout.assetsNode = h("aside", { class: "panel right", id: "assets", role: "dialog", "aria-modal": "true", tabindex: "-1" });
    const scrim = h("div", { class: "scrim", "aria-hidden": "true" });
    app.className = "chat-app";
    app.replaceChildren(layout.stage, scrim, layout.drawer, layout.assetsNode);
    layout.assets = new AssetsPanel({
      node: layout.assetsNode, projectId: project.id, can,
      close: () => layout.panels.close(),
      ask: (asset) => askAboutAsset(asset),
    });
    layout.panels = new Panels({
      root: app, stage: layout.stage, scrim,
      panels: { drawer: { node: layout.drawer, side: "left" }, assets: { node: layout.assetsNode, side: "right" } },
      blocked: () => !!document.querySelector("dialog[open]"),
      // Fresh every time it comes out: chats move on at the Mac.
      onopening: (name) => {
        if (name === "drawer") drawerView();
        else layout.assets.refresh();
      },
      onchange: (name) => {
        app.dataset.panel = name || "";
      },
    });
    drawerView();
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

function openDrawer(event) {
  layout.panels.show("drawer", event && event.currentTarget);
}

function openAssets(event) {
  layout.panels.show("assets", event && event.currentTarget);
}

function header(project) {
  const viewing = ui.other;
  const title = viewing ? viewing.title || "Saved chat" : project.name;
  const key = JSON.stringify([title, linkWords(), ui.link, !!viewing, ui.lastSeen && ui.link === "asleep" ? clock(ui.lastSeen) : ""]);
  if (key === layout.headerKey) return;
  layout.headerKey = key;
  layout.header.replaceChildren(
    iconButton("menu", "Chats", openDrawer, "", { "aria-haspopup": "dialog", "aria-controls": "drawer" }),
    h("div", { class: "topbar-title" },
      h("h1", { text: title }),
      h("p", { class: `link ${viewing ? "saved" : ui.link}`, role: "status" },
        h("span", { class: "link-dot", "aria-hidden": "true" }),
        h("span", { text: viewing ? `${project.name} · saved chat` : linkWords() }))),
    iconButton("assets", "Assets", openAssets, "", { "aria-haspopup": "dialog", "aria-controls": "assets" }));
  const away = !viewing && (ui.link === "asleep" || ui.link === "gone");
  layout.banner.hidden = !away;
  if (away) {
    layout.banner.replaceChildren(spinner(), h("span", {
      text: ui.link === "gone"
        ? "The chat closed on your Mac. Waiting for it to open again"
        : `Reconnecting to your Mac${ui.lastSeen ? ` · last seen ${clock(ui.lastSeen)}` : ""}`,
    }));
  }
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
  const items = viewing ? viewing.items : ui.state.items.slice(ui.since);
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
  if (!items.length) nodes.push(viewing ? slot("empty-saved", "e", () => h("li", { class: "empty-log", text: "Nothing in this chat yet" })) : slot("empty-chat", `${ui.fresh}`, emptyChat));
  reconcile(layout.log, nodes);
}

function loadEarlier() {
  if (!layout.hidden) return;
  const body = layout.body;
  // Kept in place by the message being read, not by the height added above it: anything
  // that settles a moment later (a line wrapping, a rule above a turn) can't move it.
  const edge = body.getBoundingClientRect().top;
  const anchor = [...layout.log.children].find((node) => node.getBoundingClientRect().bottom > edge);
  const before = anchor ? anchor.getBoundingClientRect().top : 0;
  layout.limit += WINDOW;
  logView(false);
  const keep = () => {
    if (anchor && anchor.isConnected) body.scrollTop += anchor.getBoundingClientRect().top - before;
  };
  keep();
  requestAnimationFrame(keep);
}

// A new or empty chat: one plain greeting, no icon or paragraph.
function emptyChat() {
  return h("li", { class: "empty-chat" },
    h("h2", { class: "greeting", text: greeting(new Date(), ui.project ? ui.project.name : "") }),
    h("p", { class: "muted", text: ui.fresh ? "A new chat starts with your next message" : "Ask Journeyman for the next thing" }));
}

function savedBar() {
  return h("li", { class: "saved-bar" },
    h("span", { text: "A saved chat. A message here runs beside the live one" }),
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
  if (layout.ready) entering(made.node);
  layout.blocks.set(block.key, { ...made, sig });
  return made.node;
}

function makeBlock(block) {
  const item = block.item;
  // Document style: the request is a quoted block that opens its turn; no bubbles.
  if (block.type === "you") return { node: h("li", { class: "msg you" }, h("p", { class: "ask", text: item.text })) };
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
        h("summary", {}, icon("steps", "steps-glyph"), h("span", { class: "steps-text" }, label, latest), icon("down", "chevron")),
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

// The entrance plays once: the class goes when it ends, so the node never replays it.
function entering(node) {
  node.classList.add("enter");
  const done = () => {
    if (!node.getAnimations({ subtree: true }).some((a) => a.playState === "running" && a.effect && a.effect.getComputedTiming().iterations !== Infinity)) {
      node.classList.remove("enter");
      node.removeEventListener("animationend", done);
    }
  };
  node.addEventListener("animationend", done);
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
  if (layout.ready && !known) entering(node);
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
  if (counts.changed) chips.push(h("span", { class: "chip" }, `${counts.changed} changed`));
  if (counts.new) chips.push(h("span", { class: "chip add" }, `${counts.new} new`));
  if (counts.removed) chips.push(h("span", { class: "chip remove" }, `${counts.removed} removed`));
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
  const card = h("section", { class: "card change", "aria-label": "Change waiting for you" },
    mediaView(change),
    h("div", { class: "change-body" },
      h("p", { class: "eyebrow" }, h("span", { class: "eyebrow-dot", "aria-hidden": "true" }), "Waiting for you"),
      h("h2", { text: change.summary || "Changes" }),
      chips.length ? h("div", { class: "chips" }, chips) : null,
      lines.length ? h("ul", { class: "facts" }, lines.map((fact) => h("li", { text: fact }))) : null,
      notes.length ? h("ul", { class: "notes" }, notes.slice(0, ui.details ? notes.length : 2).map((note) => h("li", { class: note.severity }, icon(note.severity === "info" ? "chat" : "alert"), h("span", { text: note.text })))) : null));
  const body = card.querySelector(".change-body");
  if (ui.details) body.append(detailsView(change));
  if (can("decide")) {
    const accept = mustOpen
      ? button("Open the change", () => openChange(tx), "primary", { trailing: "next" })
      : button("Accept", () => decide(tx, true, change), "primary", { glyph: "check" });
    body.append(h("div", { class: "decide" },
      button("Discard", () => decide(tx, false, change), "secondary"),
      accept));
  } else {
    body.append(h("p", { class: "muted small", text: "Accept or Discard it at the editor: this phone may not decide." }));
  }
  const more = [];
  if (can("chat")) more.push(button("Ask for changes", () => askForChanges(change), "quiet small", { glyph: "pencil" }));
  if (!mustOpen && !ui.details) more.push(button("Details", () => openChange(tx), "quiet small", { glyph: "steps" }));
  if (more.length) body.append(h("div", { class: "more" }, more));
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
  ui.context = [...ui.context.filter((item) => item.type !== "change"), { type: "change", label: change.summary || "this change" }];
  layout.composer.sync();
  layout.composer.focus();
}

// "Ask about this" in the assets panel: the asset goes into the message as context.
function askAboutAsset(asset) {
  if (!ui.context.some((item) => item.type === "asset" && item.key === asset.key)) {
    ui.context = [...ui.context, { type: "asset", key: asset.key, path: asset.path, name: asset.name, kind: asset.kind }].slice(-4);
  }
  layout.panels.close(false);
  layout.composer.sync();
  layout.composer.focus();
}

// --- Composer --------------------------------------------------------------------------

function composer() {
  // The phone's own keyboard dictation fills this box: nothing custom listens here.
  const input = h("textarea", {
    id: "message", rows: "1", "aria-label": "Message", enterkeyhint: "enter",
    autocapitalize: "sentences", autocomplete: "off", spellcheck: "true",
  });
  const send = h("button", { type: "submit", class: "round send", "aria-label": "Send", title: "Send" }, icon("up"));
  const grow = () => {
    input.style.height = "auto";
    input.style.height = `${Math.min(input.scrollHeight, 168)}px`;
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
  const chips = h("div", { class: "context", "aria-label": "About" });
  const pickerName = h("span", { class: "picker-name" });
  const pickerGlyph = h("span", { class: "picker-glyph", "aria-hidden": "true" });
  const picker = h("button", { type: "button", class: "picker", "aria-haspopup": "dialog", onclick: modelSheet },
    pickerGlyph, pickerName, icon("down", "picker-chevron"));
  const box = h("div", { class: "composer-box" }, chips, input,
    h("div", { class: "composer-bar" }, picker, h("span", { class: "grow" }), stop, send));
  const note = h("p", { class: "composer-note", hidden: true, text: "This phone may follow only. Chat from the editor, or allow chat in Settings → Remote on your Mac." });
  const form = h("form", { class: "composer", onsubmit: (event) => { event.preventDefault(); sendDraft(); } }, box, note);
  let shownKey = "";
  let agentKey = "";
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
    const shown = ui.other ? [] : ui.context;
    const key = JSON.stringify(shown);
    if (key !== shownKey) {
      shownKey = key;
      chips.hidden = !shown.length;
      chips.replaceChildren(...shown.map((item) => h("span", { class: `context-chip ${item.type}` },
        icon(item.type === "change" ? "pencil" : item.kind || "other"),
        h("span", { class: "context-text", text: item.type === "change" ? `About “${item.label}”` : item.name }),
        iconButton("close", item.type === "change" ? "Not about the change" : `Remove ${item.name}`, () => {
          ui.context = ui.context.filter((other) => other !== item);
          sync();
          input.focus();
        }, "quiet small"))));
    }
    const agent = provider(ui.agent);
    if (agentKey !== agent.name) {
      agentKey = agent.name;
      pickerName.textContent = agent.name;
      pickerGlyph.replaceChildren(icon(agent.glyph));
      picker.setAttribute("aria-label", `Model: ${agent.name}`);
    }
  }
  return { form, sync, focus: () => input.focus() };
}

function placeholder() {
  if (ui.link === "asleep") return "Write now, send when it's back";
  if (ui.other) return `Message “${ui.other.title || "this chat"}”`;
  if (ui.context.some((item) => item.type === "change")) return "What should change?";
  if (ui.context.length) return "What about it?";
  if (ui.fresh) return "Start a new chat";
  return ui.state.working ? "Queue a message" : "Ask Journeyman";
}

async function sendDraft() {
  const typed = ui.draft.trim();
  if (!typed || ui.sending) return;
  const text = ui.other ? typed : withContext(typed, ui.context);
  const action = ui.other && ui.other.id !== ui.state.chatId
    ? { kind: "chat_task", text, chat_id: ui.other.id }
    : ui.fresh ? { kind: "prompt", text, chat_id: "" } : { kind: "prompt", text };
  ui.sending = true;
  tap();
  render();
  const done = await act(action);
  ui.sending = false;
  // Pending: it is the editor's to send now, and the outcome shows in the chat.
  if (done && (done.ok || done.pending)) {
    ui.draft = "";
    if (!ui.other) ui.context = [];
    ui.fresh = false;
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

// --- The drawer: the project switcher, New chat, search and this project's chats ---------

let drawerToken = 0;

function seenKey() {
  return `seen:${ui.project.id}`;
}

function drawerView() {
  const node = layout.drawer;
  const project = ui.project;
  const token = ++drawerToken;
  const projectList = h("ul", { class: "project-list", id: "project-list", hidden: true });
  const switcher = h("button", {
    type: "button", class: "project-switch", "aria-expanded": "false", "aria-controls": "project-list", "data-autofocus": "",
    onclick: () => {
      const open = projectList.hidden;
      projectList.hidden = !open;
      switcher.setAttribute("aria-expanded", String(open));
      if (open) fillProjects(projectList);
    },
  },
  mark("mark small"),
  h("span", { class: "row-main" },
    h("span", { class: "row-title", text: project.name }),
    h("span", { class: "row-sub", text: "Switch project" })),
  icon("down", "chevron"));
  const search = h("input", { type: "search", id: "chat-search", placeholder: "Search chats", "aria-label": "Search chats", autocomplete: "off", enterkeyhint: "search" });
  const list = h("ul", { class: "chat-list", "aria-label": "Chats" }, h("li", {}, skeleton(3)));
  const newChat = can("chat")
    ? h("button", { type: "button", class: "new-chat", onclick: startNewChat }, icon("compose"), h("span", { text: "New chat" }))
    : null;
  node.replaceChildren(
    h("div", { class: "panel-head drawer-head" }, switcher),
    projectList,
    newChat,
    h("label", { class: "search", for: "chat-search" }, icon("search"), search),
    h("div", { class: "panel-scroll" }, h("h3", { class: "section-title", text: "Chats" }), list),
    h("div", { class: "panel-foot" },
      h("button", { type: "button", class: "settings-row", "aria-haspopup": "dialog", onclick: () => { layout.panels.close(); settingsSheet(); } },
        badge("phone"),
        h("span", { class: "row-main" },
          h("span", { class: "row-title", text: (ui.me && ui.me.name) || "This phone" }),
          h("span", { class: "row-sub", text: "Settings" })),
        icon("settings", "chevron"))));
  let chats = [];
  const fill = () => {
    if (token !== drawerToken) return;
    const seen = kept.get(seenKey(), {});
    const live = ui.state.chatId;
    const shown = filterChats(chats, search.value);
    const rows = [];
    if (!ui.fresh && live && !chats.some((chat) => chat.id === live) && !search.value.trim()) {
      rows.push(chatRow({ id: live, title: "Current chat", provider: ui.agent, updated: "" }, { live: true, current: !ui.other }));
    }
    for (const chat of shown) {
      rows.push(chatRow(chat, {
        live: chat.id === live, current: ui.other ? ui.other.id === chat.id : !ui.fresh && chat.id === live,
        unread: isUnread(chat, seen, ui.other ? ui.other.id : live),
      }));
    }
    if (!rows.length) rows.push(h("li", { class: "panel-empty", text: search.value.trim() ? "No chat has that in its title" : "No chats yet" }));
    list.replaceChildren(...rows);
  };
  search.addEventListener("input", fill);
  get(`/api/projects/${project.id}/chats`).catch(() => null).then((answer) => {
    if (token !== drawerToken || !ui.project || ui.project.id !== project.id) return;
    chats = (answer && answer.ok && answer.data.chats) || [];
    fill();
    const current = ui.other ? ui.other.id : ui.state.chatId;
    kept.set(seenKey(), markSeen(kept.get(seenKey(), {}), chats, current ? [current] : []));
  });
}

function chatRow(chat, { live = false, current = false, unread = false }) {
  const who = provider(chat.provider);
  const when = chat.updated ? ago(Date.parse(chat.updated) / 1000) : "";
  const sub = [live ? "Live" : "", chat.turns ? `${chat.turns} ${chat.turns === 1 ? "request" : "requests"}` : "", live ? "" : when].filter(Boolean).join(" · ");
  return h("li", {}, h("button", {
    type: "button", class: `chat-row ${current ? "current" : ""} ${unread ? "unread" : ""}`.replace(/\s+/g, " ").trim(),
    "aria-current": current ? "true" : null,
    "aria-label": `${chat.title || "Untitled chat"}${unread ? ", new activity" : ""}${live ? ", live" : ""}`,
    onclick: () => {
      layout.panels.close();
      if (live) {
        ui.other = null;
        ui.fresh = false;
        ui.since = 0;
        render();
      } else {
        openSaved(chat);
      }
      kept.set(seenKey(), markSeen(kept.get(seenKey(), {}), [chat], [chat.id]));
    },
  },
  h("span", { class: "provider", title: who.name, "aria-hidden": "true" }, icon(who.glyph)),
  h("span", { class: "row-main" },
    h("span", { class: "row-title", text: chat.title || "Untitled chat" }),
    sub ? h("span", { class: "row-sub tabular", text: sub }) : null),
  unread ? h("span", { class: "unread-dot", "aria-hidden": "true" }) : null));
}

async function fillProjects(list) {
  list.replaceChildren(h("li", {}, skeleton(1)));
  let projects = ui.projects;
  try {
    projects = (await loadProjects()) || ui.projects;
  } catch (error) { /* the last list */ }
  const id = ui.project && ui.project.id;
  list.replaceChildren(...(projects.length
    ? projects.map((project) => h("li", {}, projectRow(project, project.id === id, () => layout.panels.close())))
    : [h("li", { class: "panel-empty", text: "No projects to show" })]));
}

function startNewChat() {
  tap();
  ui.other = null;
  ui.fresh = true;
  ui.since = ui.state.items.length;
  ui.context = [];
  layout.panels.close(false);
  render();
  layout.composer.focus();
}

async function openSaved(chat) {
  ui.fresh = false;
  ui.since = 0;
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
else start();
