// Joinery Remote's phone page (ADR 0093): pair, then a project's chats. One chat is on
// screen; the Chats button (or a swipe right) brings the drawer with the others, New chat
// and the project switcher; the Assets button (or a swipe left) the project's assets.
// Chats and assets are read from the project on the Mac; the live events and everything
// the phone may do go through the project's chat host, which the server and the host
// check again.
import { Offline, Stream, get, post } from "./api.js";
import { AssetsPanel } from "./assets.js";
import { Panels } from "./gestures.js";
import {
  POLICY_STOP, ago, apply, approveLabel, asksOfUser, byFolder, chatStatus, checksLine, clock,
  diffLines, emptyProject, facts, filterChats, fromHistory, greeting, isUnread, listed, lookDiff,
  lookReason, markSeen, mergeHistory, needsOpening, notesWorstFirst, openSections,
  originBinding, provider, titleOf, waitingChanges, withContext, workingChats,
} from "./state.js";
import {
  button, compare, confirmSheet, h, icon, iconButton, mark, reconcile, rich, sheet, single,
  sounds, tap, toast,
} from "./view.js";

// What went wrong in the page, for the browser tests (tests/remote_ui, tests/remote_page).
window.__errors = [];
addEventListener("error", (event) => window.__errors.push(String(event.message || event)));
addEventListener("unhandledrejection", (event) => window.__errors.push(String(event.reason)));
document.documentElement.dataset.ui = "4";

// The chat on screen when it is a new one, not yet sent.
const NEW = "new";
const app = document.getElementById("app");
const ui = {
  me: null,
  project: null, // {id, name, agent, editor, open, can_open, ...}
  projects: [],
  state: emptyProject(),
  stream: null,
  // live | connecting | waking | idle (no host; it wakes on send) | closed (no host, and
  // nothing here can start one) | asleep (the Mac can't be reached)
  link: "connecting",
  lastSeen: 0,
  editor: false,
  agent: "",
  // The chat on screen: its id, NEW, or "" until the list has come.
  chat: "",
  // The project's saved chats (null until they come; false when they couldn't).
  chats: null,
  // Each opened chat's saved turns: id → {state: loading|ready|failed, turns, built, title}.
  history: new Map(),
  // A new chat's first message is on its way: the chat it becomes takes the screen.
  adopt: null,
  // Chats whose turn ended while another was on screen.
  unread: new Set(),
  // The new chat on screen was only a stand-in for "nothing to show yet".
  placeholder: false,
  // Why the project's chat couldn't be started, when it couldn't.
  wake: "",
  // The change whose details are open ("" none).
  details: "",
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
// one there is. Otherwise the list of projects.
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
  const found = projects.find((project) => project.id === wanted)
    || (open.length === 1 ? open[0] : projects.length === 1 ? projects[0] : null);
  if (found) return openProject(found);
  projectsScreen();
}

function projectsScreen() {
  closeProject();
  kept.set("project", "");
  if (location.hash) history.replaceState(null, "", "/");
  const projects = ui.projects;
  screen(h("main", { class: "page" },
    h("header", { class: "large-title" },
      h("h1", { text: "Projects" }),
      button("Settings", settingsSheet, "quiet", { "aria-haspopup": "dialog", glyph: "settings" })),
    projects.length
      ? h("ul", { class: "group" }, projects.map((project, index) => h("li", { class: "row-wrap", vars: { "--i": Math.min(index, 12) } },
        projectRow(project, false, () => {}, { more: !project.open }),
        project.open ? null : iconButton("more", `More for ${project.name}`, () => projectSheet(project), "quiet row-more", { "aria-haspopup": "dialog" }))))
      : emptyState("No projects yet", "Open a project in Joinery on your Mac and it shows here", button("Look again", () => start(), "secondary", { glyph: "refresh" })),
    ui.me && ui.me.name ? h("p", { class: "footnote", text: `Paired as ${ui.me.name}` }) : null));
}

function projectRow(project, current = false, picked = () => {}, { more = false } = {}) {
  const state = project.waiting ? "waiting" : project.working ? "working" : project.open ? "idle" : "closed";
  return h("button", {
    type: "button", class: `row ${project.open ? "" : "closed"} ${current ? "current" : ""}`.replace(/\s+/g, " ").trim(),
    onclick: () => {
      picked();
      if (!current) openProject(project);
    },
    "aria-current": current ? "true" : null,
  },
  h("span", { class: `avatar ${state}`, "aria-hidden": "true", text: (project.name || "?").slice(0, 1).toUpperCase() }),
  h("span", { class: "row-main" },
    h("span", { class: "row-title", text: project.name }),
    h("span", { class: "row-sub", text: projectLine(project) })),
  project.waiting ? h("span", { class: "pill accent tabular", text: String(project.waiting), "aria-hidden": "true" }) : null,
  // A row with More beside it ends at More, so every row's last control lines up.
  current ? icon("check", "chevron") : more ? null : icon("next", "chevron"));
}

function projectLine(project) {
  if (!project.open) {
    const when = project.last ? ago(project.last) : "";
    return [project.can_open ? "Asleep" : "Closed on your Mac", when].filter(Boolean).join(" · ");
  }
  const parts = [];
  if (project.waiting) parts.push(project.waiting === 1 ? "A change waits" : `${project.waiting} changes wait`);
  else if (project.working) parts.push("Working");
  if (project.todo) parts.push("To-do waits for Go");
  if (!parts.length) parts.push(project.editor ? "Open on your Mac" : "Awake");
  return parts.join(" · ");
}

// A closed project's own actions: take it off this list.
function projectSheet(project) {
  const made = sheet(project.name, {});
  made.body.append(
    h("div", { class: "group first" },
      h("button", { type: "button", class: "row danger-row", onclick: async () => {
        made.close();
        const sure = await confirmSheet({
          title: `Remove ${project.name} from this list?`,
          text: "The project stays on your Mac. It comes back here the next time you open it in Joinery.",
          yes: "Remove", kind: "danger", glyph: "trash",
        });
        if (!sure) return;
        const answer = await post(`/api/projects/${project.id}/forget`, {}).catch(() => null);
        if (!answer || !answer.ok) toast((answer && (answer.data.text || answer.data.error)) || "It couldn't be removed.", "warn");
        else toast(`${project.name} removed`, "success");
        start();
      } }, badge("trash", "danger"), h("span", { class: "row-main" }, h("span", { class: "row-title", text: "Remove from this list" })))),
    h("p", { class: "group-note", text: "Only this list changes: nothing in the project is touched." }));
}

function emptyState(title, text, ...actions) {
  return h("div", { class: "empty" }, h("h2", { text: title }), h("p", { class: "muted", text }), ...actions);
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

function skeleton(lines, cls = "") {
  return h("div", { class: `skeleton ${cls}`.trim(), "aria-busy": "true", "aria-label": "Loading" },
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

// --- A project: its host, its chats ------------------------------------------------------

function openProject(project) {
  closeProject();
  ui.project = { ...project };
  ui.state = emptyProject();
  ui.chat = "";
  ui.chats = null;
  ui.history = new Map();
  ui.adopt = null;
  ui.unread = new Set();
  ui.wake = "";
  ui.draft = kept.get(`draft:${project.id}`, "");
  ui.context = [];
  ui.details = "";
  ui.link = "connecting";
  ui.editor = !!project.editor;
  ui.agent = project.agent || "";
  kept.set("project", project.id);
  history.replaceState(null, "", `/#p=${project.id}`);
  const id = project.id;
  const mine = () => ui.project && ui.project.id === id;
  ui.stream = new Stream(project.id, {
    hello: (hello, fresh) => {
      if (!mine()) return;
      // Another host than before (the helper's gave way to the app's, or it restarted):
      // what the old one's events built is in the saved chats now.
      if (fresh) {
        ui.state = emptyProject();
        ui.details = "";
      }
      if (hello.snapshot && typeof hello.snapshot === "object") {
        for (const preview of hello.snapshot.previews || []) {
          if (preview && typeof preview === "object") apply(ui.state, preview);
        }
        if (hello.snapshot.todo && typeof hello.snapshot.todo === "object") {
          apply(ui.state, hello.snapshot.todo);
        }
      }
      ui.editor = !!hello.editor;
      if (hello.agent) ui.agent = hello.agent;
      ui.lastSeen = Date.now() / 1000;
      ui.wake = "";
      retryMs = 1500;
      setLink("live");
      settle(true);
      if (fresh || hello.gap) refreshChats(0);
    },
    event: (event, catchingUp) => {
      if (!mine()) return;
      const alerts = ui.state.alerts.length;
      const moved = ui.state.moved;
      const before = new Set(workingChats(ui.state));
      apply(ui.state, event);
      followRename();
      adoptNew(event);
      if (ui.placeholder && ui.chat === NEW && !ui.draft && liveChat()) showChat(liveChat());
      if (!catchingUp) {
        for (const key of before) {
          if (key !== ui.chat && ui.state.chats[key] && !ui.state.chats[key].working) ui.unread.add(key);
        }
      }
      ui.lastSeen = Date.now() / 1000;
      if (ui.state.moved !== moved) refreshChats(catchingUp ? 600 : 250);
      if (ui.state.alerts.length > alerts && !catchingUp) notify(ui.state.alerts[ui.state.alerts.length - 1]);
      render();
    },
    notice: () => {},
    gone: (reason) => {
      if (!mine()) return;
      if (reason === "revoked") return pairScreen("This phone was unpaired at the Mac.");
      // The host ended: the app closed, the helper's went to sleep, or one is taking
      // over from the other. Look again in a moment; nothing is started from here.
      setLink("connecting");
      clearTimeout(retryTimer);
      retryTimer = setTimeout(() => connect(false), 1200);
    },
    down: () => {
      if (!mine()) return;
      connect(false);
    },
  });
  chatScreen();
  loadChats().then(() => { if (mine()) pickChat(); });
  connect(true);
}

function closeProject() {
  if (ui.stream) ui.stream.close();
  ui.stream = null;
  ui.project = null;
  clearTimeout(retryTimer);
  clearTimeout(chatsTimer);
  settle(false);
  dropLayout();
}

function setLink(link) {
  if (ui.link === link) return;
  ui.link = link;
  render();
}

// Reaching the project's host. The page first asks the Mac what is there, so a host that
// has ended is never taken for a Mac that is offline: [wake] starts one (the always-on
// helper's) when none is open; without it the page only waits for one to appear.
let connecting = false;
let retryTimer = 0;
let retryMs = 1500;
let waiters = [];

function settle(ok) {
  const waiting = waiters;
  waiters = [];
  for (const done of waiting) done(ok);
}

async function connect(wake) {
  const project = ui.project;
  if (!project) return;
  if (connecting) {
    connecting.wake = connecting.wake || wake;
    return;
  }
  clearTimeout(retryTimer);
  const mine = () => ui.project === project;
  const again = (ms) => {
    clearTimeout(retryTimer);
    retryTimer = setTimeout(() => connect(false), ms);
  };
  connecting = { wake };
  try {
    let list;
    try {
      list = await loadProjects();
    } catch (error) {
      if (!mine()) return;
      setLink("asleep");
      settle(false);
      again(retryMs);
      retryMs = Math.min(retryMs * 2, 15000);
      return;
    }
    if (!mine()) return;
    if (list === null) {
      pairScreen("This phone was unpaired at the Mac.");
      return;
    }
    const now = list.find((other) => other.id === project.id);
    if (!now) {
      // Taken off the list (or this phone may no longer see it).
      toast(`${project.name} isn't on your Mac's list any more`, "warn");
      projectsScreen();
      return;
    }
    Object.assign(project, now);
    if (now.open) {
      if (!ui.stream.live) {
        setLink("connecting");
        ui.stream.open();
      }
      return;
    }
    if (!(wake || connecting.wake) || !now.can_open || !can("chat")) {
      setLink(now.can_open ? "idle" : "closed");
      settle(false);
      if (!document.hidden) again(5000);
      return;
    }
    setLink("waking");
    let answer;
    try {
      answer = await post(`/api/projects/${project.id}/open`, {});
    } catch (error) {
      if (!mine()) return;
      setLink("asleep");
      settle(false);
      again(retryMs);
      return;
    }
    if (!mine()) return;
    if (!answer.ok || !answer.data.ok) {
      ui.wake = answer.data.text || answer.data.error || "Journeyman couldn't be started.";
      setLink("idle");
      settle(false);
      again(8000);
      return;
    }
    Object.assign(project, answer.data.project || {}, { open: true });
    setLink("connecting");
    ui.stream.open();
  } finally {
    connecting = false;
  }
}

// True once the project's host is live, starting it first when it must be.
function ensureLive() {
  if (ui.link === "live") return Promise.resolve(true);
  return new Promise((done) => {
    waiters.push(done);
    setTimeout(() => done(false), 100000);
    connect(true);
  });
}

addEventListener("online", () => { if (ui.project && ui.link !== "live") connect(false); });

// --- Chats ------------------------------------------------------------------------------

async function loadChats() {
  const project = ui.project;
  if (!project) return;
  const answer = await get(`/api/projects/${project.id}/chats`).catch(() => null);
  if (ui.project !== project) return;
  if (answer && answer.ok) ui.chats = answer.data.chats || [];
  else if (!ui.chats) ui.chats = false;
  if (layout.fillDrawer) layout.fillDrawer();
  render();
}

// The saved list (and the chat on screen's record) again, a moment after things moved.
let chatsTimer = 0;
function refreshChats(ms) {
  clearTimeout(chatsTimer);
  chatsTimer = setTimeout(() => {
    loadChats();
    const live = ui.state.chats[ui.chat];
    if (isChat(ui.chat) && !(live && live.working)) loadHistory(ui.chat, true);
  }, ms);
}

function isChat(id) {
  return !!id && id !== NEW;
}

// The first chat shown: the one in the link, the last one read here, else the newest.
function pickChat() {
  if (ui.chat) return;
  const list = ui.chats || [];
  const wanted = new URLSearchParams(location.hash.slice(1)).get("c") || kept.get(`chat:${ui.project.id}`, "");
  const found = list.find((chat) => chat.id === wanted) || list[0];
  const live = liveChat();
  showChat(found ? found.id : live || NEW);
  // Nothing saved and nothing live yet: a new chat, until the host says what it is in.
  ui.placeholder = !found && !live;
}

// A chat the host is in that has something to show ("" none).
function liveChat() {
  const has = (key) => key && ui.state.chats[key] && ui.state.chats[key].items.length;
  if (has(ui.state.mainChat)) return ui.state.mainChat;
  return Object.keys(ui.state.chats).find(has) || "";
}

function showChat(id, { focus = false } = {}) {
  if (!ui.project) return;
  ui.placeholder = false;
  if (layout.body && ui.chat) layout.scrolls.set(ui.chat, { top: layout.body.scrollTop, pinned: nearBottom(80) });
  ui.chat = id;
  ui.unread.delete(id);
  if (isChat(id)) {
    kept.set(`chat:${ui.project.id}`, id);
    const listed = (ui.chats || []).find((chat) => chat.id === id);
    if (listed) kept.set(seenKey(), markSeen(kept.get(seenKey(), {}), [listed], [id]));
    if (!ui.history.has(id)) loadHistory(id);
  }
  layout.restore = true;
  render();
  if (focus && layout.composer) layout.composer.focus();
}

async function loadHistory(id, quiet = false) {
  const project = ui.project;
  const known = ui.history.get(id);
  if (!known) ui.history.set(id, { state: "loading", turns: [], built: [], title: "" });
  else if (!quiet) known.state = known.turns.length ? "ready" : "loading";
  if (!quiet) render();
  const answer = await get(`/api/projects/${project.id}/chats/${id}`).catch(() => null);
  if (ui.project !== project) return;
  const entry = ui.history.get(id);
  if (!entry) return;
  if (answer && answer.ok) {
    const turns = answer.data.turns || [];
    // A turn already shown keeps its nodes: only what is new is built.
    const built = turns.map((turn, index) => {
      const old = entry.turns[index];
      return old && JSON.stringify(old) === JSON.stringify(turn) ? entry.built[index] : fromHistory([turn]);
    });
    Object.assign(entry, { state: "ready", turns, built, title: answer.data.title || entry.title });
  } else if (answer && answer.status === 404) {
    // Not saved yet (a chat in its first moments): what the host says is all there is.
    Object.assign(entry, { state: "ready" });
  } else if (!quiet || entry.state === "loading") {
    entry.state = entry.turns.length ? "ready" : "failed";
  }
  render();
}

// A new chat got its id under the stand-in the screen was showing.
function followRename() {
  const to = ui.state.renamed && ui.state.renamed[ui.chat];
  if (to) {
    ui.chat = to;
    kept.set(`chat:${ui.project.id}`, to);
    if (!ui.history.has(to)) ui.history.set(to, { state: "ready", turns: [], built: [], title: "" });
  }
}

// The first message of a new chat went out from here: the chat it started is the one to
// show, whether the host ran it as its main turn or beside another.
function adoptNew(event) {
  if (!ui.adopt) return;
  const text = ui.adopt.text;
  let key = "";
  if (event.kind === "request" && !event.task_id && event.text === text) key = ui.state.mainChat;
  else if (event.kind === "task" && event.origin === "chat" && event.request === text) key = ui.state.chatTasks[String(event.task_id)] || "";
  if (!key) return;
  ui.adopt = null;
  if (!ui.history.has(key)) ui.history.set(key, { state: "ready", turns: [], built: [], title: "" });
  if (ui.chat === NEW) {
    ui.chat = key;
    if (!key.startsWith("task:")) kept.set(`chat:${ui.project.id}`, key);
    layout.restore = true;
  }
}

// What the chat on screen shows: its saved turns, then what it has done since.
function itemsOnScreen() {
  if (!isChat(ui.chat)) return [];
  const entry = ui.history.get(ui.chat);
  return mergeHistory(entry ? entry.turns : [], ui.state.chats[ui.chat], entry ? entry.built : []);
}

function liveNow() {
  return ui.state.chats[ui.chat] || null;
}

function chatTitle(id = ui.chat) {
  if (id === NEW || !id) return "New chat";
  const listed = (ui.chats || []).find((chat) => chat.id === id);
  if (listed && listed.title) return listed.title;
  const entry = ui.history.get(id);
  if (entry && entry.title) return entry.title;
  return titleOf(ui.state.chats[id], "Chat");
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
  if (document.hidden) return;
  ui.unseen = 0;
  document.title = "Joinery Remote";
  // Back in front: phones drop a page's connections while it is away.
  if (ui.project && ui.link !== "live" && ui.link !== "waking") connect(false);
});

function linkWords() {
  return {
    live: ui.editor ? "Open on your Mac" : "Live",
    connecting: "Connecting…",
    waking: "Starting Journeyman…",
    idle: "Asleep",
    closed: "Closed on your Mac",
    asleep: "Offline",
  }[ui.link] || "";
}

// The chat's layout is made once per project. Each event updates only what changed: a
// message already shown keeps its node, so nothing re-animates, jumps or loses focus, and
// the message box is never redrawn, so typing, the cursor and the keyboard stay put.
const layout = {
  project: "", ready: false, header: null, headerKey: "", body: null, inner: null, log: null,
  tail: null, composer: null, jump: null, slots: new Map(), blocks: new WeakMap(), working: null,
  stage: null, drawer: null, assets: null, panels: null, banner: null, bannerKey: "",
  scrolls: new Map(), restore: false, shown: "", fillDrawer: null,
};

function dropLayout() {
  if (layout.panels) layout.panels.destroy();
  layout.panels = null;
  layout.project = "";
  layout.fillDrawer = null;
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
    layout.scrolls = new Map();
    layout.headerKey = "";
    layout.bannerKey = "";
    layout.working = null;
    layout.writing = null;
    layout.pinned = true;
    layout.limit = WINDOW;
    layout.firstKey = null;
    layout.hidden = 0;
    layout.shown = "";
    layout.header = h("header", { class: "topbar" });
    layout.banner = h("div", { class: "banner", role: "status", hidden: true });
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
        if (name === "drawer") {
          drawerView();
          loadChats();
        } else {
          layout.assets.refresh();
        }
      },
      onchange: (name) => {
        app.dataset.panel = name || "";
      },
    });
    drawerView();
    syncViewport();
  }
  // Another chat on screen: its own place in its own transcript.
  const switched = layout.shown !== ui.chat;
  if (switched) {
    layout.shown = ui.chat;
    layout.limit = WINDOW;
    layout.firstKey = null;
  }
  const saved = switched || layout.restore ? layout.scrolls.get(ui.chat) : null;
  const pinned = fresh || ((switched || layout.restore) ? !saved || saved.pinned : nearBottom(80));
  layout.restore = false;
  header(project);
  logView(pinned);
  tailView();
  layout.composer.sync();
  if (pinned) toBottom(false);
  else {
    if (saved) {
      // Now, and once more when what was just put back (cards, pictures) has its size.
      const chat = ui.chat;
      const put = () => { if (ui.chat === chat && layout.body) layout.body.scrollTop = saved.top; };
      put();
      requestAnimationFrame(put);
    }
    layout.jump.hidden = nearBottom(240);
  }
  layout.pinned = pinned || nearBottom(80);
  layout.ready = true;
  app.dataset.link = ui.link;
  app.dataset.chat = ui.chat;
}

// The keyboard opening (or the phone turning) shrinks the chat: keep the latest in view.
// iOS Safari doesn't resize the page for its keyboard; it slides the page up instead,
// which would carry the top bar off screen. The chat is sized to what is really visible
// (visualViewport) and kept at the top of it.
function syncViewport() {
  const root = document.documentElement;
  const view = window.visualViewport;
  if (view) {
    root.style.setProperty("--vvh", `${Math.round(view.height)}px`);
    root.style.setProperty("--vvt", `${Math.max(0, Math.round(view.offsetTop))}px`);
    root.classList.toggle("keyboard", window.innerHeight - view.height > 120);
  }
  if (ui.project && layout.body && layout.pinned) layout.body.scrollTop = layout.body.scrollHeight;
}
addEventListener("resize", syncViewport);
if (window.visualViewport) {
  visualViewport.addEventListener("resize", syncViewport);
  visualViewport.addEventListener("scroll", syncViewport);
}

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
  else {
    // A long way down on a slow phone the glide can stop short (or the log grows under
    // it): it ends at the latest unless a finger took over meanwhile.
    clearTimeout(layout.landing);
    const cancel = () => clearTimeout(layout.landing);
    body.addEventListener("touchstart", cancel, { once: true, passive: true });
    body.addEventListener("wheel", cancel, { once: true, passive: true });
    layout.landing = setTimeout(() => {
      body.removeEventListener("touchstart", cancel);
      body.removeEventListener("wheel", cancel);
      if (layout.body === body) body.scrollTo({ top: body.scrollHeight, behavior: "instant" });
    }, 800);
  }
  layout.jump.hidden = true;
}

function openDrawer(event) {
  layout.panels.show("drawer", event && event.currentTarget);
}

function openAssets(event) {
  layout.panels.show("assets", event && event.currentTarget);
}

// Whether anything waits in a chat other than the one on screen.
function newsElsewhere() {
  if ([...ui.unread].some((id) => id !== ui.chat)) return true;
  return waitingChanges(ui.state).some((change) => change.chat && change.chat !== ui.chat);
}

function header(project) {
  const title = chatTitle();
  const others = workingChats(ui.state).filter((key) => key !== ui.chat).length;
  const news = newsElsewhere();
  const key = JSON.stringify([title, project.name, ui.link, ui.editor, others, news, can("chat"), ui.chat === NEW]);
  if (key !== layout.headerKey) {
    layout.headerKey = key;
    const chats = h("button", {
      type: "button", class: "nav-button", onclick: openDrawer, "aria-haspopup": "dialog", "aria-controls": "drawer",
      "aria-label": `Chats${news ? ", something new" : others ? ", Journeyman is working in another chat" : ""}`,
    }, icon("menu"), h("span", { text: "Chats" }),
    news ? h("span", { class: "nav-dot", "aria-hidden": "true" }) : others ? h("span", { class: "nav-dot working", "aria-hidden": "true" }) : null);
    layout.header.replaceChildren(
      chats,
      h("div", { class: "topbar-title" },
        h("h1", { text: title }),
        h("p", { class: `link ${ui.link}`, role: "status" },
          h("span", { class: "link-dot", "aria-hidden": "true" }),
          h("span", { text: `${project.name} · ${linkWords()}` }))),
      h("div", { class: "topbar-actions" },
        can("chat") ? iconButton("compose", "New chat", startNewChat, "", { disabled: ui.chat === NEW }) : null,
        iconButton("assets", "Assets", openAssets, "", { "aria-haspopup": "dialog", "aria-controls": "assets" })));
  }
  bannerView();
}

// One line under the top bar when the project can't be reached or isn't awake, with the
// one thing to do about it.
function bannerView() {
  const seen = ui.lastSeen && ui.link === "asleep" ? clock(ui.lastSeen) : "";
  const key = JSON.stringify([ui.link, ui.wake, seen, can("chat")]);
  if (key === layout.bannerKey) return;
  layout.bannerKey = key;
  const say = (text, action = null, busy = false) => {
    layout.banner.hidden = false;
    layout.banner.replaceChildren(...[busy ? spinner() : null, h("span", { class: "banner-text", text }), action].filter(Boolean));
  };
  layout.banner.className = `banner ${ui.link}`;
  if (ui.link === "asleep") {
    say(`Can't reach your Mac${seen ? ` · last seen ${seen}` : ""}. Trying again`, button("Retry", () => { retryMs = 1500; connect(false); }, "quiet small"), true);
  } else if (ui.link === "waking") {
    say("Starting Journeyman on your Mac. This can take a minute", null, true);
  } else if (ui.link === "idle" && ui.wake) {
    say(ui.wake, button("Try again", () => { ui.wake = ""; connect(true); }, "quiet small"));
  } else if (ui.link === "idle") {
    say(can("chat") ? "Journeyman is asleep on your Mac. It wakes when you send a message" : "Journeyman is asleep on your Mac");
  } else {
    layout.banner.hidden = true;
    layout.banner.replaceChildren();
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
  const items = itemsOnScreen();
  const entry = isChat(ui.chat) ? ui.history.get(ui.chat) : null;
  const live = liveNow();
  const nodes = [];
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
  const writing = live && live.working && last && last.type === "reply" ? layout.blocks.get(last.key).node : null;
  if (layout.writing !== writing) {
    if (layout.writing) layout.writing.classList.remove("streaming");
    if (writing) writing.classList.add("streaming");
    layout.writing = writing;
  }
  if (!items.length) {
    if (!ui.chat || (entry && entry.state === "loading")) {
      nodes.push(slot("empty-loading", "l", () => h("li", { class: "log-loading" }, skeleton(4, "lines"))));
    } else if (entry && entry.state === "failed") {
      nodes.push(slot("empty-failed", ui.chat, () => h("li", { class: "empty-chat" },
        h("h2", { text: "This chat didn't load" }),
        h("p", { class: "muted", text: "Your Mac didn't answer in time" }),
        button("Try again", () => loadHistory(ui.chat), "secondary", { glyph: "refresh" }))));
    } else {
      nodes.push(slot("empty-chat", `${ui.chat === NEW}:${can("chat")}`, emptyChat));
    }
  }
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

// A new or empty chat: one plain greeting and the one thing to do.
function emptyChat() {
  return h("li", { class: "empty-chat" },
    h("h2", { class: "greeting", text: greeting(new Date(), ui.project ? ui.project.name : "") }),
    h("p", { class: "muted", text: can("chat") ? "Tell Journeyman what to make or change. It works on your Mac." : "Nothing here yet" }));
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
  if (stop && ui.state.stop === item.text) {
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
  const live = liveNow();
  const nodes = [];
  if (state.stop) nodes.push(slot("stop", state.stop, () => stopCard(state.stop)));
  // The user's own acts, wherever the chat says they wait: the art gate, a change held
  // by it, or a line of Journeyman's or Joinery's asking for them.
  const asks = asksOfUser(itemsOnScreen());
  const lookWaits = state.artGate || asks.look || waitingChanges(state).some((change) => change.art_gate);
  if (lookWaits) nodes.push(slot("art", [can("decide"), state.lookApproved || 0], () => userActCard("look")));
  if (state.originGate || asks.origin) nodes.push(slot("origin", [can("decide"), state.originRecorded || 0], () => userActCard("origin")));
  if (live && live.working) nodes.push(workingRow(live.step || "Working…"));
  for (const task of Object.values(state.tasks)) nodes.push(slot(`task:${task.task_id}`, JSON.stringify(task), () => taskCard(task)));
  if (state.offer) nodes.push(slot("offer", [state.offer], () => offerCard(state.offer)));
  if (state.todo) nodes.push(slot("todo", [state.todo], () => todoCard(state.todo)));
  for (const change of waitingChanges(state)) {
    const tx = change.transaction_id;
    const from = change.chat && change.chat !== ui.chat ? chatTitle(change.chat) : "";
    nodes.push(slot(`change:${tx}`, [change, ui.details === tx, ui.state.opened.has(tx), can("decide"), can("chat"), from], () => changeCard(change, from)));
  }
  const keep = new Set(nodes);
  for (const name of [...layout.slots.keys()]) {
    if (!keep.has(layout.slots.get(name).node) && !name.startsWith("empty") && name !== "earlier") layout.slots.delete(name);
  }
  reconcile(layout.tail, nodes);
}

// "Review and approve" / "Record where they came from": only a device allowed to decide
// does the user's own acts; any other says where they are done.
function userActCard(what) {
  const look = what === "look";
  const title = look ? "The look waits for your approval" : "Files with no recorded origin";
  const text = look
    ? "Asset work waits until you approve the look (the art bible) as it is now."
    : "Joinery won't save a model while files under art/ have no recorded origin. Only you can say where they came from.";
  const action = !can("decide")
    ? h("p", { class: "muted small", text: "Only a device allowed to decide can approve; ask on the Mac." })
    : h("div", { class: "actions" }, look
      ? button("Review and approve", () => lookSheet(), "primary", { trailing: "next" })
      : button("Record where they came from", () => originSheet(), "primary", { trailing: "next" }));
  return h("section", { class: "card stack user-act", "aria-label": title },
    h("div", { class: "card-head" }, badge("alert"), h("h2", { text: title })),
    h("p", { text }),
    action);
}

// A confirm row in a sheet: [question] with Cancel (focused) and [yes].
function confirmRow(question, yes, onyes, oncancel) {
  const cancel = button("Cancel", () => { row.remove(); oncancel(); }, "secondary");
  const row = h("div", { class: "confirm-row", role: "group", "aria-label": "Confirm" },
    h("p", { text: question }),
    h("div", { class: "sheet-actions" }, button(yes, onyes, "primary wide", { glyph: "check" }), cancel));
  requestAnimationFrame(() => cancel.focus());
  return row;
}

// The look as the asset gate judges it: why it waits, what changed, then Approve… and a
// confirmation. The approval is bound to the hash shown (the host checks it again).
async function lookSheet() {
  const made = sheet("The look", { label: "The look" });
  made.body.append(skeleton(4));
  const answer = await act({ kind: "art_review" });
  const review = answer && answer.event;
  if (!review || !review.sha256) {
    made.body.replaceChildren(h("p", { class: "muted", text: (answer && answer.text) || "The look couldn't be read. Try again." }));
    return;
  }
  const lines = lookDiff(review.diff);
  const gaps = openSections(review);
  const status = h("p", { class: "status", role: "status" });
  const foot = h("div", { class: "sheet-actions" });
  const parts = [
    h("p", { class: "look-reason", text: lookReason(review) }),
    review.source === "change" && review.summary ? h("p", { class: "muted small", text: `In “${review.summary}”.` }) : null,
  ];
  if (review.diff && review.diff.known === false) {
    parts.push(h("p", { class: "muted small", text: "Nothing approved before: the whole look is new." }));
  } else if (lines.length) {
    parts.push(h("div", { class: "subsection" },
      h("h3", { text: `What changed · ${review.diff.added} added, ${review.diff.removed} removed` }),
      h("pre", { class: "diff look-diff", tabindex: "0", "aria-label": "What changed in the look" },
        lines.map((line) => h("span", { class: line.kind, text: line.text + "\n" })))));
  }
  if (gaps.length) {
    parts.push(h("div", { class: "subsection" }, h("h3", { text: "Still to fill" }),
      h("ul", { class: "plain" }, gaps.map((gap) => h("li", { text: gap.heading || gap.section })))));
  }
  parts.push(h("details", { class: "look-text" }, h("summary", { text: "The whole look" }),
    h("div", { class: "prose" }, rich(String(review.text || "").replace(/<!--[\s\S]*?-->\s*/g, "")))));
  if (review.approved) {
    foot.append(button("Close", () => made.close(), "secondary wide"));
  } else {
    const yes = approveLabel(review);
    const ask = button("Approve…", () => {
      ask.hidden = true;
      foot.append(confirmRow(`Approve this look for ${ui.project.name}? Asset work starts with it.`, yes, async () => {
        status.textContent = "Approving…";
        const sent = { kind: "art_approval", sha256: review.sha256 };
        if (gaps.length) sent.allow_open = true;
        const done = await act(sent);
        if (done && done.ok) {
          ui.state.artGate = false;
          toast("Approved from this phone", "success");
          made.close();
          render();
        } else {
          status.textContent = (done && done.text) || "It wasn't approved.";
          ask.hidden = false;
          foot.querySelector(".confirm-row")?.remove();
        }
      }, () => { ask.hidden = false; }));
    }, "primary wide", { glyph: "check" });
    foot.append(ask);
  }
  made.body.replaceChildren(...parts.filter(Boolean), status, foot);
}

// The files with no recorded origin: chosen by folder, recorded as references (never
// shipped) or the user's own, with their note; then a confirmation.
async function originSheet() {
  const made = sheet("Files with no recorded origin", { label: "Files with no recorded origin" });
  made.body.append(skeleton(4));
  const answer = await act({ kind: "origin_review" });
  const listing = answer && answer.event;
  if (!listing || !Array.isArray(listing.files)) {
    made.body.replaceChildren(h("p", { class: "muted", text: (answer && answer.text) || "The list couldn't be read. Try again." }));
    return;
  }
  if (!listing.files.length) {
    made.body.replaceChildren(h("p", { class: "muted", text: "Every file has a recorded origin." }));
    return;
  }
  const chosen = new Set(listing.files.map((file) => file.path));
  const status = h("p", { class: "status", role: "status" });
  const groups = byFolder(listing.files).map((group) => {
    const box = h("input", { type: "checkbox", checked: true, "aria-label": `Record ${group.folder}` });
    box.addEventListener("change", () => {
      for (const path of group.files) if (box.checked) chosen.add(path); else chosen.delete(path);
      count.textContent = `${chosen.size} of ${listing.count} chosen`;
    });
    return h("li", { class: "origin-group" },
      h("label", { class: "origin-folder" }, box, h("span", { class: "mono", text: `${group.folder}/` }), h("span", { class: "chip", text: String(group.files.length) })),
      h("ul", { class: "origin-files" }, group.files.slice(0, 50).map((path) => h("li", { class: "mono small", text: path.split("/").pop() })),
        group.files.length > 50 ? h("li", { class: "muted small", text: `and ${group.files.length - 50} more` }) : null));
  });
  const count = h("p", { class: "muted small", text: `${chosen.size} of ${listing.count} chosen` });
  const reference = h("input", { type: "radio", name: "origin-as", value: "reference", checked: true, id: "origin-reference" });
  const own = h("input", { type: "radio", name: "origin-as", value: "own", id: "origin-own" });
  const note = h("input", { id: "origin-note", maxlength: "300", autocomplete: "off", placeholder: "e.g. made with Gemini" });
  const foot = h("div", { class: "sheet-actions" });
  const ask = button("Record…", () => {
    if (!chosen.size) { status.textContent = "Choose at least one folder."; return; }
    ask.hidden = true;
    const n = chosen.size;
    foot.append(confirmRow(`Record ${n} file${n === 1 ? "" : "s"} as your import? Only you can say where they came from.`, "Record", async () => {
      status.textContent = "Recording…";
      const paths = [...chosen];
      const done = await act({ kind: "origin_record", paths, sha256: originBinding(listing, paths), note: note.value.trim(), reference: reference.checked });
      if (done && done.ok) {
        if (!(listing.count - n)) ui.state.originGate = false;
        toast(`Recorded ${n} file${n === 1 ? "" : "s"} from this phone`, "success");
        made.close();
        render();
      } else {
        status.textContent = (done && done.text) || "Nothing was recorded.";
        ask.hidden = false;
        foot.querySelector(".confirm-row")?.remove();
      }
    }, () => { ask.hidden = false; }));
  }, "primary wide");
  foot.append(ask);
  made.body.replaceChildren(
    h("p", { class: "muted", text: "Only you can say where these came from. Recorded, they stop holding Journeyman's saves." }),
    count,
    h("ul", { class: "origin-groups", "aria-label": "Files by folder" }, groups),
    ...(listing.cut ? [h("p", { class: "muted small", text: `Showing the first ${listing.files.length} of ${listing.count}.` })] : []),
    h("fieldset", { class: "origin-as" }, h("legend", { text: "Record them" }),
      h("label", { for: "origin-reference" }, reference, h("span", { text: "As references (not shipped)" })),
      h("label", { for: "origin-own" }, own, h("span", { text: "As my own files" }))),
    h("div", { class: "field" }, h("label", { for: "origin-note", text: "Where did they come from? (optional)" }), note),
    status, foot);
}

function workingRow(text) {
  if (!layout.working) {
    const label = h("span", { class: "working-text" });
    layout.working = { label, node: h("div", { class: "working", role: "status" }, h("span", { class: "dots", "aria-hidden": "true" }, h("i"), h("i"), h("i")), label) };
  }
  if (layout.working.label.textContent !== text) layout.working.label.textContent = text;
  return layout.working.node;
}

// A Rule Zero stop: the user's own approval is a command in their own terminal at the Mac
// (ADR 0095), never a button here, so the card names it exactly.
function stopCard(text) {
  const found = /joinery approve generation\s+([^\s`'"]+)/i.exec(text);
  const target = found && found[1] !== "<target>" ? found[1].replace(/[.,;:)]+$/, "") : "";
  return h("section", { class: "card stop-card", role: "alert" },
    h("div", { class: "card-head" }, badge("shield", "danger"), h("h2", { text: "Stopped by project policy" })),
    h("p", { text: text.replace(/^Stopped by project policy:\s*/, "") }),
    target
      ? h("div", { class: "stack" },
        h("p", { class: "muted small", text: "Only you can allow this one call, for a day, by running this in your own terminal on the Mac. This phone can't approve it, and neither can Journeyman." }),
        h("code", { class: "stop-command", text: `joinery approve generation ${target} --by <your name>` }))
      : h("p", { class: "muted small", text: "No tool here can do it? The command above is the user's own approval — only they can run it." }),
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

function changeCard(change, from = "") {
  const tx = change.transaction_id;
  const open = ui.details === tx;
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
      h("p", { class: "eyebrow" }, h("span", { class: "eyebrow-dot", "aria-hidden": "true" }), from ? `Waiting for you · from “${from}”` : "Waiting for you"),
      h("h2", { text: change.summary || "Changes" }),
      chips.length ? h("div", { class: "chips" }, chips) : null,
      lines.length ? h("ul", { class: "facts" }, lines.map((fact) => h("li", { text: fact }))) : null,
      notes.length ? h("ul", { class: "notes" }, notes.slice(0, open ? notes.length : 2).map((note) => h("li", { class: note.severity }, icon(note.severity === "info" ? "chat" : "alert"), h("span", { text: note.text })))) : null));
  const body = card.querySelector(".change-body");
  if (open) body.append(detailsView(change));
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
  if (!mustOpen && !open) more.push(button("Details", () => openChange(tx), "quiet small", { glyph: "steps" }));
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
  const known = ui.state.changes[tx];
  if (known) ui.state.changes[tx] = { ...known, ...listed(answer.data || {}), chat: known.chat };
  ui.details = tx;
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
  if (done && done.ok && ui.details === tx) ui.details = "";
}

// "Ask for changes": the next message is about this change; Journeyman revises it.
function askForChanges(change) {
  if (change.chat && change.chat !== ui.chat && ui.state.chats[change.chat]) showChat(change.chat);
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
    if (ui.project) kept.set(`draft:${ui.project.id}`, ui.draft);
    buttons();
    grow();
  });
  // While Journeyman works, Stop takes Send's place until there is something to send.
  function buttons() {
    const typed = !!ui.draft.trim();
    const live = liveNow();
    const working = !!(live && live.working);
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
  const stop = h("button", { type: "button", class: "round stop", "aria-label": "Stop Journeyman", title: "Stop", onclick: () => {
    tap();
    const live = liveNow();
    act(live && live.taskId ? { kind: "cancel", task_id: live.taskId } : { kind: "cancel" });
  } }, icon("stop"));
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
  let wired = false;
  function sync() {
    if (input.value !== ui.draft) {
      input.value = ui.draft;
      grow();
    }
    // No message box where a message can't go: a phone that may only follow, or a
    // project nothing here can wake. The line in its place says what would change that.
    const chat = can("chat") && ui.link !== "closed";
    box.hidden = !chat;
    note.hidden = chat;
    const why = can("chat")
      ? "To chat, open this project in Joinery on your Mac. Its chats and assets are here to read."
      : "This phone may follow only. Chat from the editor, or allow chat in Settings → Remote on your Mac.";
    if (note.textContent !== why) note.textContent = why;
    // iOS brings the page back to where it was when the keyboard goes: undo its slide.
    if (!wired) {
      wired = true;
      input.addEventListener("blur", () => setTimeout(() => { if (document.activeElement !== input) window.scrollTo(0, 0); }, 50));
      input.addEventListener("focus", () => setTimeout(syncViewport, 250));
    }
    input.placeholder = placeholder();
    send.disabled = ui.sending;
    send.classList.toggle("busy", ui.sending);
    send.setAttribute("aria-label", ui.sending ? "Sending" : "Send");
    buttons();
    const shown = ui.context;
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
  if (ui.context.some((item) => item.type === "change")) return "What should change?";
  if (ui.context.length) return "What about it?";
  if (ui.chat === NEW) return "Start a new chat";
  const live = liveNow();
  if (live && live.working) return ui.editor ? "Queue a message" : "Write the next message";
  return "Ask Journeyman";
}

async function sendDraft() {
  const typed = ui.draft.trim();
  if (!typed || ui.sending) return;
  if (ui.link === "closed") {
    toast("Open this project in Joinery on your Mac to chat.", "warn");
    return;
  }
  const text = withContext(typed, ui.context);
  const project = ui.project;
  ui.sending = true;
  tap();
  render();
  // No host yet (asleep, or still starting): it comes first, then the message goes.
  const live = await ensureLive();
  if (ui.project !== project) return;
  if (!live) {
    ui.sending = false;
    if (ui.link === "asleep") toast("Not sent: your Mac is asleep or offline. Send it again when it's back.", "warn");
    else if (!ui.wake) toast("Not sent: Journeyman isn't awake yet. Try again in a moment.", "warn");
    render();
    return;
  }
  const target = isChat(ui.chat) && !ui.chat.startsWith("task:") ? ui.chat : "";
  const main = ui.state.chats[ui.state.mainChat || ""];
  const beside = !ui.editor && main && main.working && target !== ui.state.mainChat;
  // With the app open it decides how the message runs; without, the host's main turn
  // takes it when free, and a message for another chat runs beside a turn at work.
  const action = beside
    ? { kind: "chat_task", text, chat_id: target, ref: `phone-${Date.now().toString(36)}` }
    : { kind: "prompt", text, chat_id: target };
  if (!target) ui.adopt = { text };
  const done = await act(action);
  if (ui.project !== project) return;
  ui.sending = false;
  // Pending: it is the app's to send now, and the outcome shows in the chat.
  if (done && (done.ok || done.pending)) {
    ui.draft = "";
    kept.set(`draft:${project.id}`, "");
    ui.context = [];
    layout.pinned = true;
    layout.restore = false;
  } else if (!target) {
    ui.adopt = null;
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
  if (answer.status === 404) {
    // The host ended between the look and the send.
    toast("Journeyman had gone to sleep. Send it again.", "warn");
    connect(false);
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
    type: "button", class: "project-switch", "aria-expanded": "false", "aria-controls": "project-list",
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
  const list = h("ul", { class: "chat-list", "aria-label": "Chats" });
  const newChat = can("chat")
    ? h("button", { type: "button", class: "new-chat", "data-autofocus": "", onclick: startNewChat }, icon("compose"), h("span", { text: "New chat" }))
    : null;
  node.replaceChildren(
    h("div", { class: "panel-head drawer-head" }, switcher, iconButton("close", "Close chats", () => layout.panels.close(), "quiet")),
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
  let listKey = "";
  const fill = () => {
    if (token !== drawerToken) return;
    if (ui.chats === null) {
      list.replaceChildren(h("li", {}, skeleton(3, "rows")));
      return;
    }
    if (ui.chats === false) {
      list.replaceChildren(h("li", { class: "panel-empty" },
        h("p", { class: "panel-empty-title", text: "The chats didn't load" }),
        button("Try again", () => { ui.chats = null; fill(); loadChats(); }, "secondary", { glyph: "refresh" })));
      return;
    }
    const seen = kept.get(seenKey(), {});
    const typed = search.value.trim();
    const saved = filterChats(ui.chats, typed);
    const rows = [];
    // Chats the host knows that the saved list doesn't have yet (a new one's first moments).
    if (!typed) {
      for (const key of Object.keys(ui.state.chats)) {
        if (!key || ui.chats.some((chat) => chat.id === key) || !ui.state.chats[key].items.length) continue;
        rows.push({ id: key, title: titleOf(ui.state.chats[key]), provider: ui.agent, updated: "", turns: 0 });
      }
    }
    rows.push(...saved);
    const key = JSON.stringify([rows.map((chat) => [chat.id, chat.title, chat.updated, chat.turns]), ui.chat, [...ui.unread], rows.map((chat) => chatStatus(ui.state, chat.id)), typed]);
    if (key === listKey) return;
    listKey = key;
    const nodes = rows.map((chat) => chatRow(chat, {
      current: chat.id === ui.chat,
      unread: chat.id !== ui.chat && (ui.unread.has(chat.id) || isUnread(chat, seen, ui.chat)),
      ...chatStatus(ui.state, chat.id),
    }));
    if (!nodes.length) {
      nodes.push(typed
        ? h("li", { class: "panel-empty", text: "No chat has that in its title" })
        : h("li", { class: "panel-empty" },
          h("p", { class: "panel-empty-title", text: "No chats yet" }),
          h("p", { text: can("chat") ? "Start one with New chat" : "Chats started on your Mac show here" })));
    }
    list.replaceChildren(...nodes);
    // What is in the list now has been seen as it is.
    kept.set(seenKey(), markSeen(seen, ui.chats, isChat(ui.chat) ? [ui.chat] : []));
  };
  search.addEventListener("input", fill);
  layout.fillDrawer = fill;
  fill();
}

function chatRow(chat, { current = false, unread = false, working = false, waiting = false, step = "" }) {
  const who = provider(chat.provider);
  const when = chat.updated ? ago(Date.parse(chat.updated) / 1000) : "";
  const sub = working ? (step || "Working…")
    : waiting ? "A change waits for you"
      : [chat.turns ? `${chat.turns} ${chat.turns === 1 ? "request" : "requests"}` : "", when].filter(Boolean).join(" · ");
  const state = working ? "working" : waiting ? "waiting" : unread ? "unread" : "";
  return h("li", {}, h("button", {
    type: "button", class: `chat-row ${current ? "current" : ""} ${state}`.replace(/\s+/g, " ").trim(),
    "aria-current": current ? "true" : null, "data-chat": chat.id,
    "aria-label": `${chat.title || "Untitled chat"}${working ? ", Journeyman is working" : waiting ? ", a change waits for you" : unread ? ", new activity" : ""}`,
    onclick: () => {
      layout.panels.close();
      showChat(chat.id);
    },
  },
  h("span", { class: "provider", title: who.name, "aria-hidden": "true" }, icon(who.glyph)),
  h("span", { class: "row-main" },
    h("span", { class: "row-title", text: chat.title || "Untitled chat" }),
    sub ? h("span", { class: "row-sub tabular", text: sub }) : null),
  working ? h("span", { class: "dots small", "aria-hidden": "true" }, h("i"), h("i"), h("i"))
    : waiting ? h("span", { class: "waiting-dot", "aria-hidden": "true" })
      : unread ? h("span", { class: "unread-dot", "aria-hidden": "true" }) : null));
}

async function fillProjects(list) {
  list.replaceChildren(h("li", {}, skeleton(1)));
  let projects = ui.projects;
  try {
    projects = (await loadProjects()) || ui.projects;
  } catch (error) { /* the last list */ }
  const id = ui.project && ui.project.id;
  list.replaceChildren(
    ...(projects.length
      ? projects.map((project) => h("li", {}, projectRow(project, project.id === id, () => layout.panels.close())))
      : [h("li", { class: "panel-empty", text: "No projects to show" })]),
    h("li", {}, h("button", { type: "button", class: "row all-projects", onclick: () => { layout.panels.close(); projectsScreen(); } },
      h("span", { class: "row-main" }, h("span", { class: "row-title", text: "All projects" })), icon("next", "chevron"))));
}

function startNewChat() {
  tap();
  ui.context = [];
  if (layout.panels) layout.panels.close(false);
  showChat(NEW, { focus: true });
}

// --- Start -----------------------------------------------------------------------------

// A newer page is on the Mac (Joinery was updated): say so once, with the reload.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").then((registration) => {
    const told = () => toast("Joinery Remote was updated", "info", { sticky: true, action: { label: "Reload", run: () => location.reload() } });
    registration.addEventListener("updatefound", () => {
      const next = registration.installing;
      if (!next || !navigator.serviceWorker.controller) return; // The first install: nothing older is on screen.
      next.addEventListener("statechange", () => { if (next.state === "activated") told(); });
    });
  }).catch(() => {});
}
if (location.hash.includes("pair=")) pairScreen();
else start();
