// App state and actions. One store, fed by the Rust commands and host events.
import * as api from "./api";
import { SvelteSet } from "svelte/reactivity";
import { fromEntries, type Item } from "./transcript";
import { agentSelection } from "./prefs.svelte";
import { revealRight } from "./panes.svelte";
import { dispatch, ensure, holdQueue, hooks, host, ingest, newKey, reset as resetSessions, seen, session, sessionOfChat, stop as stopSession, clearLive, waiting, working, type Queued, type Session } from "./sessions.svelte";
import { isRequestTitle, shortTitle } from "./chatTitle";
import { loadEndpoint } from "./endpoints.svelte";
import { toast } from "./toast";
import type {
  PaneApp,
  AgentStatus,
  ChatSummary,
  HostLog,
  HostStatus,
  ProjectInfo,
  Timeline,
  Transaction,
  Workspace,
} from "./types";

// "files": the Files view prototype (src/files), shown only while its layout flag is set.
// "whiteboard": live work across chats and tools (src/whiteboard).
// "team": teammates, sync and the branch graph (src/team), once the project has a remote.
// "export": the project's export presets and the export run (src/export).
export type View = "chat" | "review" | "assets" | "files" | "timeline" | "settings" | "addons" | "whiteboard" | "team" | "export";
export const VIEWS: View[] = ["chat", "review", "assets", "files", "timeline", "settings", "addons", "whiteboard", "team", "export"];

export interface Ask {
  chatId: string;
  chatTitle: string;
  text: string;
  at?: string;
}

function readStore(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStore(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* a convenience only */
  }
}

export const app = $state({
  /** Before a project is open: connect an agent first, then the projects list. */
  stage: "connect" as "connect" | "projects",
  /** Whether a ready agent continues to the projects by itself (off after "Change agent…"). */
  autoContinue: true,
  /** The projects screen opens straight into New project / Open existing project. */
  startAction: "" as "" | "new" | "import",
  /** Launch flag: show the zero-projects empty state without touching saved projects. */
  emptyProjects: false,
  project: null as ProjectInfo | null,
  view: "chat" as View,
  agent: "claude",
  chats: [] as ChatSummary[],
  /** The open chat; "" is a new chat. */
  chatId: "",
  /** A new chat's session key while it has no id yet (lib/sessions.svelte.ts). */
  newKey: "",
  /** Items of the turn in progress (live host events), shown after `items`. */
  live: [] as Item[],
  historyLoading: false,
  txLoaded: false,
  selected: "",
  itab: "change" as "change" | "files" | "tools",
  focus: "change" as "change" | "asset",
  asset: "",
  assetsLoading: false,
  asks: {} as Record<string, Ask>,
  /** Every chat's record has been read for `asks` (Review shows its rows once they are). */
  asksLoaded: false,
  chatChanges: {} as Record<string, string[]>,
  theme: "dark" as "dark" | "light",
  paletteOpen: false,
  paletteCtx: "",
  menuOpen: false,
  /** `batch`: decided together (Accept all), and undone together. */
  undoStack: [] as { id: string; accept: boolean; batch?: string }[],
  status: { state: "stopped" } as HostStatus,
  agentName: "",
  busy: false,
  logs: [] as HostLog[],
  error: "",
  /** The open chat's record couldn't be read: what failed, for its own message and Retry. */
  chatError: null as unknown,
  /** The chat list couldn't be read (the sidebar says so, not "No chats yet"). */
  chatsFailed: false,
  draft: "",
  /** The asset previewed in the right-hand pane (project path), or null. */
  preview: null as string | null,
  /** The apps documents open in (for "Open in <App>"). */
  paneApps: [] as PaneApp[],
  openMessage: "",
  /** A change card to bring into view once the open chat has drawn. */
  revealCard: "",
  /** Tools enabled in the project's joinery.toml, for the composer's tool picker. */
  tools: [] as string[],
  /** The tools the next request should stick to; empty is "auto" (any enabled tool). */
  toolChoice: [] as string[],
  agentStatus: [] as AgentStatus[],
  /** Whether the selected change rides along as context (the other chips: src/context). */
  contextChange: true,
  /** A phone's request still holds the project this app's host is taking over (Joinery
   *  Remote's `handover` event): "waiting" offers Stop it now or Wait; `hidden` after Wait. */
  handover: null as null | { state: string; text: string; hidden: boolean },
});

/** The big listings, kept raw: each is replaced whole, never changed in place, so
 *  Svelte doesn't wrap thousands of entries in proxies (a long chat, 1351 assets). */
class Listings {
  /** Items of the open chat's record. */
  items = $state.raw<Item[]>([]);
  txs = $state.raw<Transaction[]>([]);
  assets = $state.raw<Workspace | null>(null);
  timeline = $state.raw<Timeline | null>(null);
}
export const data = new Listings();

// ---------- derived lookups ----------

export function txById(id: string): Transaction | undefined {
  return data.txs.find((t) => t.id === id);
}
export function pendingTxs(): Transaction[] {
  return data.txs.filter((t) => t.state === "review").sort((a, b) => b.created - a.created);
}
export function recentTxs(n = 8): Transaction[] {
  return data.txs
    .filter((t) => t.state !== "review")
    .sort((a, b) => (b.decided ?? b.created) - (a.decided ?? a.created))
    .slice(0, n);
}
export function pendingInChat(chatId: string): number {
  return (app.chatChanges[chatId] ?? []).filter((id) => txById(id)?.state === "review").length;
}

// ---------- asset preview ----------

export async function loadPaneApps() {
  if (!app.project) return;
  try {
    app.paneApps = await api.paneApps(app.project.path);
  } catch {
    app.paneApps = [];
  }
}
/** Preview a project file in the right-hand pane. */
/** A project file named as the project sees it: Godot's `res://art/x.png` is `art/x.png`. */
export const projectPath = (path: string) => path.replace(/^res:\/\//, "");
export function openPreview(path: string) {
  app.preview = projectPath(path);
  revealRight();
  app.openMessage = "";
  if (app.view === "timeline" || app.view === "settings") app.view = "chat";
}
export function closePreview() {
  app.preview = null;
}
/** Set by the Team tab (lib/team.svelte.ts): asks for an LFS lock before a binary opens. */
export const openHooks: { beforeOpen?: (path: string) => Promise<void>; beforeNewChat?: (text: string) => Promise<void>; flush?: () => Promise<void> } = {};
/** Open a project file in its owning tool, in that tool's own window (`joinery open`). */
export async function openInTool(tool: string, path: string, name: string) {
  if (!app.project) return;
  app.openMessage = "";
  try {
    await openHooks.beforeOpen?.(projectPath(path)).catch(() => {});
    const file = path.split("/").pop();
    await toast.promise(api.openInApp(app.project.path, tool, projectPath(path)), {
      loading: `Opening ${file} in ${name}…`,
      success: `Opened ${file} in ${name}`,
      error: `Couldn't open ${file} in ${name}`,
      retry: () => void openInTool(tool, path, name),
    });
  } catch (e) {
    app.openMessage = String(e);
  }
}

// ---------- timeline ----------

/** Whether a change clicked on the Timeline shows in the inspector column. */
export const timelineLayout = $state({ inspect: false });

// ---------- toasts: svelte-sonner, through lib/toast.ts ----------

export { toast };

// ---------- theme ----------

const THEME_KEY = "joinery.theme";
export function setTheme(theme: "dark" | "light", remember = true) {
  app.theme = theme;
  document.documentElement.setAttribute("data-theme", theme);
  if (remember) writeStore(THEME_KEY, theme);
}
export function initTheme(override?: string | null) {
  const stored = readStore(THEME_KEY);
  const system = matchMedia("(prefers-color-scheme: light)").matches ? "light" : "dark";
  const pick = override === "light" || override === "dark" ? override : stored === "light" || stored === "dark" ? stored : system;
  setTheme(pick, false);
}
export const toggleTheme = () => setTheme(app.theme === "dark" ? "light" : "dark");

// ---------- project ----------

const RECENT_KEY = "joinery.recentProjects";
export function recentProjects(): string[] {
  try {
    const list: unknown = JSON.parse(readStore(RECENT_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}
const lastChatKey = (project: string) => `joinery.lastChat:${project}`;
const agentKey = (project: string) => `joinery.agent:${project}`;
/** The agent chosen on the connect screen (EditorSettings joinery/agent in the editor). */
export const GLOBAL_AGENT = "joinery.agent";
export const globalAgent = () => readStore(GLOBAL_AGENT) ?? "";
/** Connected: remember the agent and how, and go on to the projects. */
export function connected(agent: string, method: string, profile = "") {
  writeStore(GLOBAL_AGENT, agent);
  writeStore("joinery.authMethod", method);
  writeStore("joinery.connection", profile);
  app.agent = agent;
  app.stage = "projects";
}
export function changeAgent() {
  app.autoContinue = false;
  app.stage = "connect";
}
export function backToProjects() {
  app.autoContinue = true;
  app.stage = "projects";
}
/** Add a project to the top of the projects list. */
export function rememberProject(path: string) {
  writeStore(RECENT_KEY, JSON.stringify([path, ...recentProjects().filter((p) => p !== path)].slice(0, 50)));
}
export function forgetProject(path: string) {
  writeStore(RECENT_KEY, JSON.stringify(recentProjects().filter((p) => p !== path)));
}

export async function openProject(path: string, wantChat?: string | null) {
  // Decisions still in their Undo window belong to the project being left: send them now.
  await flushDecisions();
  const project = await api.openProject(path);
  if (app.status.state === "running" || app.status.state === "starting") await api.stopChat();
  resetSessions(true);
  app.newKey = "";
  rememberProject(project.path);
  data.items = [];
  data.txs = [];
  data.assets = null;
  data.timeline = null;
  Object.assign(app, {
    project,
    chats: [],
    chatId: "",
    live: [],
    txLoaded: false,
    selected: "",
    asks: {},
    asksLoaded: false,
    chatChanges: {},
    undoStack: [],
    error: "",
    handover: null,
    tools: [],
    toolChoice: [],
    preview: null,
    paneApps: [],
  });
  const agent = readStore(agentKey(project.path)) || globalAgent();
  app.agent = agent && project.agents.includes(agent) ? agent : project.agents.includes("claude") ? "claude" : project.agents[0];
  // Open at once with what the project showed last time; fresh listings follow.
  const cached = await api.cachedListing<{ transactions: Transaction[] }>("transactions", project.path).catch(() => null);
  if (cached?.transactions) {
    data.txs = cached.transactions;
    app.txLoaded = true;
  }
  const fresh = refreshTxs();
  await refreshChats();
  if (!cached) await fresh;
  void loadPaneApps();
  void loadEndpoint(project.path);
  void api
    .projectTools(project.path)
    .then((t) => { app.tools = t; })
    .catch(() => { app.tools = []; });
  void api
    .connectStatus(project.path)
    .then((s) => { app.agentStatus = s.agents; })
    .catch(() => { app.agentStatus = []; });
  // Reopen the chat this project had open last; a new project opens its newest chat.
  const remembered = wantChat ?? readStore(lastChatKey(project.path));
  const chat = app.chats.find((c) => c.id === remembered) ?? app.chats[0];
  if (chat) await openChat(chat.id);
  void indexAsks();
}

export function closeProject(then: "" | "new" | "import" = "") {
  void flushDecisions();
  if (app.status.state === "running" || app.status.state === "starting") void api.stopChat();
  resetSessions(true);
  app.handover = null;
  app.startAction = then;
  app.project = null;
  app.stage = "projects";
}

/** Choose the agent for this project. A connected host on another agent ends;
 *  the next message starts the chosen one. */
export async function setAgent(agent: string) {
  if (agent === app.agent) return;
  app.agent = agent;
  app.agentName = "";
  if (app.project) writeStore(agentKey(app.project.path), agent);
  if (isAlive() && !anyWorking()) await api.stopChat();
}

/** Whether any chat is working or waiting for a turn. */
export function anyWorking(): boolean {
  return working().length > 0 || waiting().length > 0;
}

export async function refreshChats() {
  if (!app.project) return;
  try {
    app.chats = await api.listChats(app.project.path);
    app.chatsFailed = false;
  } catch (e) {
    app.chatsFailed = true;
    refreshFailed("chats", refreshChats, e);
  }
}

export async function refreshTxs() {
  if (!app.project) return;
  try {
    const list = await api.listTransactions(app.project.path);
    data.txs = withHeld(list.transactions);
    app.txLoaded = true;
  } catch (e) {
    refreshFailed("changes", refreshTxs, e);
  }
}

/** A listing refreshed in the background couldn't be read: one toast per listing,
 *  with Retry and Details (the raw reason is behind Details, never in the view). */
function refreshFailed(what: "chats" | "changes" | "assets" | "timeline", retry: () => Promise<void>, e?: unknown) {
  toast.failure(`Couldn't refresh the ${what}`, e, { id: `refresh:${what}`, retry: () => void retry() });
}

/** Counts openChat calls: only the newest one's read ends the loading. */
let opening = 0;

/** Open a chat and show its record. */
/** `keepPlace`: a turn ended in the chat on screen; its record is read again where the
 *  user is (at the bottom it stays there), not scrolled to its newest change. */
export async function openChat(chatId: string, { keepPlace = false } = {}) {
  if (!app.project) return;
  const project = app.project.path;
  const run = ++opening;
  // The chat left behind isn't this one: none of its record stays on screen (or under
  // Accept all) while this one's is read.
  if (chatId !== app.chatId) data.items = [];
  app.chatId = chatId;
  app.view = "chat";
  app.chatError = null;
  writeStore(lastChatKey(project), chatId);
  if (!chatId) {
    data.items = [];
    app.historyLoading = false;
    return;
  }
  // What it needed is seen now; a finished turn's live copy gives way to its record.
  seen(chatId);
  const live = sessionOfChat(chatId);
  if (live) clearLive(live.key);
  app.historyLoading = true;
  try {
    const history = await api.chatHistory(project, chatId);
    if (app.chatId !== chatId) return;
    data.items = recordItems(chatId, history.entries);
    recordChat(chatId, history.chat.title, history.entries);
    const firstChange = [...data.items].reverse().find((i) => i.kind === "change");
    if (firstChange && firstChange.kind === "change") {
      select(firstChange.id, false);
      if (!keepPlace) app.revealCard = firstChange.id;
    }
  } catch (e) {
    if (app.chatId !== chatId) return;
    app.chatError = e ?? "error";
    data.items = [];
  } finally {
    // A chat opened since is still loading: its own read ends that.
    if (run === opening) app.historyLoading = false;
  }
}

/** A record's times are whole seconds, and the host writes the ask as the turn starts. */
const ASK_SLACK_MS = 5000;

/** A chat's record as shown beside its turn at work, which is shown live: that turn's
 *  request once (from the live copy, or from the record when the host started the turn
 *  without telling its words), and nothing of what the record already holds of its reply. */
function recordItems(chatId: string, entries: Parameters<typeof fromEntries>[0]): Item[] {
  const items = fromEntries(entries);
  const at = sessionOfChat(chatId);
  if (!at?.busy) return items;
  const ask = items.findLastIndex((i) => i.kind === "user");
  const last = ask >= 0 ? (items[ask] as Extract<Item, { kind: "user" }>) : undefined;
  // The record's newest ask is the turn's own only once the host has written it. Read
  // before that (as the last turn ended and a message went straight after it), it is the
  // turn before's, and stays with its reply.
  const its = !!last && !(last.at && Date.parse(last.at) < at.startedAt - ASK_SLACK_MS);
  const live = at.live.find((i): i is Extract<Item, { kind: "user" }> => i.kind === "user");
  if (live) return its && last!.text.trim() === live.text.trim() ? items.slice(0, ask) : items;
  if (at.askInRecord) return its ? items.slice(0, ask + 1) : items;
  return items;
}

/** Read the open chat's record again, in place (no skeleton, nothing selected or
 *  scrolled): another process wrote it, or a turn nobody here sent began in it. */
export async function reloadOpenChat(chatId: string) {
  const project = app.project?.path;
  if (!project || !chatId || app.chatId !== chatId) return;
  try {
    const history = await api.chatHistory(project, chatId);
    if (app.chatId !== chatId || app.project?.path !== project) return;
    data.items = recordItems(chatId, history.entries);
    app.chatError = null;
    recordChat(chatId, history.chat.title, history.entries);
  } catch {
    /* what is on screen stays; the next change or opening the chat reads it again */
  }
}

export function newChat() {
  app.chatError = null;
  app.chatId = "";
  app.contextChange = false;
  // A new chat of its own, even while another new chat is still at work.
  app.newKey = newKey();
  data.items = [];
  app.view = "chat";
  requestHooks.newChat();
  if (app.project) writeStore(lastChatKey(app.project.path), "");
}

/** Open a new chat that is still at work before the host named it (its sidebar row). */
export function openNewSession(key: string) {
  app.chatError = null;
  app.chatId = "";
  app.newKey = key;
  data.items = [];
  app.view = "chat";
}

/** Which request each change came from, for the Review feed, from every chat's record. */
function recordChat(chatId: string, title: string, entries: { type: string; text?: string; at?: string; transaction_id?: string }[]) {
  let ask: { text: string; at?: string } | null = null;
  const ids: string[] = [];
  for (const e of entries) {
    if (e.type === "user") ask = { text: e.text ?? "", at: e.at };
    if (e.type === "change" && e.transaction_id) {
      ids.push(e.transaction_id);
      app.asks[e.transaction_id] = { chatId, chatTitle: title, text: ask?.text ?? "", at: ask?.at };
    }
  }
  app.chatChanges[chatId] = ids;
}

async function indexAsks() {
  const project = app.project?.path;
  if (!project) return;
  // A few chats read at a time, so the Review rows get their requests together, not one by one.
  const todo = app.chats.filter((c) => !app.chatChanges[c.id]);
  const reader = async () => {
    for (let chat = todo.shift(); chat; chat = todo.shift()) {
      // Each record is taken in a task of its own: long chats never add up to one long stall.
      await new Promise((r) => setTimeout(r));
      if (app.project?.path !== project) return;
      try {
        const history = await api.chatHistory(project, chat.id);
        if (app.project?.path === project) recordChat(chat.id, chat.title, history.entries);
      } catch {
        /* a chat that can't be read just has no asks */
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, todo.length) }, reader));
  if (app.project?.path === project) app.asksLoaded = true;
}

export async function loadAssets(refresh = false) {
  if (!app.project) return;
  app.assetsLoading = true;
  try {
    data.assets = await api.listAssets(app.project.path, refresh);
    if (!app.asset && data.assets.assets.length) app.asset = data.assets.assets[0].path;
  } catch (e) {
    refreshFailed("assets", () => loadAssets(refresh), e);
  } finally {
    app.assetsLoading = false;
  }
}

export async function loadTimeline() {
  if (!app.project) return;
  if (!data.timeline) {
    const cached = await api.cachedListing<Timeline>("timeline", app.project.path).catch(() => null);
    if (cached && !data.timeline) data.timeline = cached;
  }
  try {
    data.timeline = await api.listTimeline(app.project.path);
  } catch (e) {
    refreshFailed("timeline", loadTimeline, e);
  }
}

// ---------- selection & decisions ----------

/** Select a change. A pick by the user also opens a collapsed right pane;
 *  a selection the app makes by itself (`reveal` false) leaves it as it is. */
export function select(id: string, reveal = true) {
  app.selected = id;
  app.focus = "change";
  if (reveal) revealRight();
}

export function go(view: View) {
  app.view = view;
  if (view === "review") {
    const pending = pendingTxs();
    if (pending.length && !pending.some((t) => t.id === app.selected)) select(pending[0].id, false);
  }
  if (view === "assets") {
    app.focus = "asset";
    if (!data.assets) void loadAssets();
  } else if (view !== "settings" && view !== "timeline") app.focus = "change";
  if (view === "timeline" && !data.timeline) void loadTimeline();
}

/** Decisions shown before the backend has them. Accept and Discard both wait out
 *  their Undo window before they are sent: an accepted change's files go into the
 *  project and its stage is gone, so the backend can't put it back to waiting
 *  (`joinery transactions` can only revert it, which is a new change on the
 *  Timeline). Undo inside the window calls the decision off and the change is
 *  waiting for you again; after it, an accepted change is undone with Revert. */
type Held = { state: string; accept: boolean; project: string; at: number; timer?: ReturnType<typeof setTimeout> };
const held = new Map<string, Held>();
/** How long a decision waits, with Undo, before it is sent (Review, and Accept into main). */
export const UNDO_WINDOW = 4200;
function withHeld(txs: Transaction[]): Transaction[] {
  // A held decision is dated now, so the Timeline lists it among today's changes.
  return held.size ? txs.map((t) => (held.has(t.id) && t.state === "review" ? { ...t, state: held.get(t.id)!.state, decided: held.get(t.id)!.at } : t)) : txs;
}
function showHeld() {
  data.txs = withHeld(data.txs);
}
function nextPending() {
  if (app.view === "review") {
    const rest = pendingTxs();
    if (rest.length) select(rest[0].id, false);
  }
}

export async function decide(accept: boolean, id = app.selected) {
  const tx = txById(id);
  const project = app.project?.path;
  if (!project || !tx || tx.state !== "review" || held.has(id)) return;
  // Optimistic: the change leaves the queue now; the toast offers Undo (⌘Z) until it is sent.
  const h: Held = { state: accept ? "accepted" : "rejected", accept, project, at: Date.now() / 1000 };
  held.set(id, h);
  showHeld();
  app.undoStack.push({ id, accept });
  toast(accept ? "Accepted" : "Discarded", accept ? "success" : "discarded", { id: `decision:${id}`, action: { label: "Undo", run: () => undoDecision(id) } });
  nextPending();
  h.timer = setTimeout(() => void sendDecision(project, id, accept), UNDO_WINDOW);
}

let batches = 0;
/** Decide several waiting changes at once (Review's Accept all): one toast and one Undo
 *  for them all. Once the Undo window has passed they are sent one after another. */
export function decideAll(accept: boolean, ids: string[]) {
  const project = app.project?.path;
  const todo = ids.filter((id) => txById(id)?.state === "review" && !held.has(id));
  if (!project || !todo.length) return;
  if (todo.length === 1) return void decide(accept, todo[0]);
  const batch = `all-${++batches}`;
  const at = Date.now() / 1000;
  const timer = setTimeout(() => void sendAll(project, todo, accept), UNDO_WINDOW);
  for (const id of todo) held.set(id, { state: accept ? "accepted" : "rejected", accept, project, at, timer });
  showHeld();
  for (const id of todo) app.undoStack.push({ id, accept, batch });
  toast(`${accept ? "Accepted" : "Discarded"} ${todo.length} changes`, accept ? "success" : "discarded", { id: `decision:${batch}`, action: { label: "Undo", run: () => undoDecision(batch) } });
  nextPending();
}

async function sendAll(project: string, ids: string[], accept: boolean) {
  // From here Undo no longer applies to any of them.
  const go = ids.filter((id) => held.get(id)?.timer);
  for (const id of go) held.get(id)!.timer = undefined;
  app.undoStack = app.undoStack.filter((u) => !go.includes(u.id));
  for (const id of go) await sendDecision(project, id, accept);
}

/** Send every decision still in its Undo window now (the project is closing or
 *  another one opening): what the user decided is kept, not dropped. */
export async function flushDecisions() {
  await openHooks.flush?.().catch(() => {});
  const pending = [...held].filter(([, h]) => h.timer);
  await Promise.all(
    pending.map(([id, h]) => {
      clearTimeout(h.timer);
      h.timer = undefined;
      return sendDecision(h.project, id, h.accept);
    }),
  );
}

async function sendDecision(project: string, id: string, accept: boolean, device?: { from: string; via: string }): Promise<boolean> {
  const h = held.get(id);
  if (h) h.timer = undefined;
  // Sent: Undo no longer applies (an accepted change is reverted from then on).
  app.undoStack = app.undoStack.filter((u) => u.id !== id);
  try {
    await api.decide(project, id, accept, device);
  } catch (e) {
    held.delete(id);
    // A device hears why itself (lib/remote.svelte.ts); the user's own click gets the toast.
    if (!device) toast.failure(`Couldn't ${accept ? "accept" : "discard"} the change`, e, { id: `decision:${id}`, retry: () => void decide(accept, id) });
    if (app.project?.path === project) data.txs = data.txs.map((t) => (t.id === id ? { ...t, state: "review", decided: null } : t));
    if (device) throw e;
    return false;
  }
  if (app.project?.path === project) await refreshTxs();
  held.delete(id);
  return true;
}

/** A paired device's Accept or Discard (lib/remote.svelte.ts): the same decision as a
 *  click here, sent at once (the person who decided isn't at this screen to Undo it)
 *  and naming the device. False: that change isn't waiting for a decision here. */
export async function decideFrom(id: string, accept: boolean, device: { from: string; via: string }): Promise<boolean> {
  const project = app.project?.path;
  if (!project) return false;
  if (!txById(id)) await refreshTxs();
  const tx = txById(id);
  if (!tx || tx.state !== "review" || held.has(id)) return false;
  held.set(id, { state: accept ? "accepted" : "rejected", accept, project, at: Date.now() / 1000 });
  showHeld();
  nextPending();
  await sendDecision(project, id, accept, device);
  return true;
}

/** Undo the last decision still in its Undo window (⌘Z): it is called off, and the
 *  change is waiting for you again. Nothing has reached the project yet. */
export async function undo() {
  const last = app.undoStack.at(-1);
  if (last) undoDecision(last.batch ?? last.id);
}

/** Undo one decision: a change's (its id), or an Accept all's (its batch), whose changes
 *  come back together. A toast's own Undo is its decision's, whatever was decided since. */
function undoDecision(key: string) {
  if (!app.project) return;
  const mine = app.undoStack.filter((u) => (u.batch ?? u.id) === key);
  if (!mine.length) return;
  app.undoStack = app.undoStack.filter((u) => (u.batch ?? u.id) !== key);
  const back = mine.map((u) => u.id).filter((id) => held.get(id)?.timer);
  if (!back.length) return;
  for (const id of back) {
    clearTimeout(held.get(id)!.timer);
    held.delete(id);
  }
  // The decision's toast (and its Undo) gives way to what the undo says.
  toast.dismiss(`decision:${key}`);
  data.txs = data.txs.map((t) => (back.includes(t.id) ? { ...t, state: "review", decided: null } : t));
  select(back[0]);
  const all = back.length > 1 ? " all" : "";
  toast.info(mine[0].accept ? `Accept${all} undone` : `Discard${all} undone`);
}

/** Revert an accepted change: its files go back to how they were before it. */
export async function revert(id = app.selected) {
  if (!app.project || !id) return;
  try {
    await api.revertChange(app.project.path, id);
    toast.success("Reverted");
  } catch (e) {
    toast.failure("Couldn't revert the change", e, { retry: () => void revert(id) });
    return;
  }
  await refreshTxs();
}

// ---------- chat host ----------

const isAlive = () => app.status.state === "running" || app.status.state === "starting";

/** Read the chat host's state as it is now (a second window joining a host the first started). */
export async function syncHostStatus() {
  const status = await api.hostStatus().catch(() => null);
  if (status) app.status = status;
}

export async function connect() {
  if (!app.project) return;
  app.error = "";
  try {
    await api.startChat(app.project.path, app.agent);
  } catch (e) {
    app.error = String(e);
  }
}
export async function disconnect() {
  await api.stopChat();
}

/** Wait until the host says it's connected. A host that ends first, or never
 *  connects, is an error; "stopped" before it started is just the state before. */
function waitForRunning(timeoutMs = 180_000): Promise<void> {
  return new Promise((resolve, reject) => {
    let started = Date.now();
    const tick = () => {
      const s = app.status;
      if (s.state === "running") resolve();
      else if (s.state === "exited") reject(new Error(`The chat host ended before it connected. ${s.detail}`.trim()));
      // A phone's request still holds the project: the host connects once it lets go.
      else if (app.handover) {
        started = Date.now();
        setTimeout(tick, 100);
      } else if (Date.now() - started > timeoutMs) reject(new Error("The chat host didn't connect in time."));
      else setTimeout(tick, 100);
    };
    tick();
  });
}

/** Start the chat host when it isn't running and wait until it connects (a slash
 *  command the host runs itself, lib/slash.svelte.ts). */
export async function ensureHost() {
  if (!app.project) throw new Error("Open a project first.");
  if (!isAlive()) {
    app.status = { state: "starting", detail: "Connecting…" };
    await api.startChat(app.project.path, app.agent);
  }
  await waitForRunning();
}

/** Chat context (src/context/state.svelte.ts): the chips' lines in the text, the prompt's
 *  structured targets, clearing the draft once sent, and the draft's chips to put back
 *  (a request that couldn't go, a queued message taken back to edit). */
export const requestHooks = {
  lines: (): string[] => [],
  targets: (): Record<string, string>[] => [],
  sent: () => {},
  newChat: () => {},
  draft: (): unknown[] => [],
  restore: (_chips: unknown[]) => {},
};

/** The request as sent: the user's words, then the context and tool choice they set. */
export function composeRequest(text: string): string {
  const parts = [text.trim()];
  const lines = requestHooks.lines();
  if (lines.length) parts.push(`Context:\n${lines.join("\n")}`);
  if (app.toolChoice.length) parts.push(`Use only these tools: ${app.toolChoice.join(", ")}.`);
  return parts.join("\n\n");
}

/** The session key of the chat on screen: its id, or this new chat's key. */
export function openKey(): string {
  if (app.chatId) return sessionOfChat(app.chatId)?.key ?? app.chatId;
  return app.newKey || "new:";
}
/** The open chat's session, if it has worked in this run. */
export function openSession(): Session | undefined {
  return session(openKey());
}

/** Send a request from the chat on screen. Another chat working doesn't stop it: it
 *  runs beside that one (lib/sessions.svelte.ts), or waits for a free turn. While this
 *  chat works it queues behind the turn; `now` (⌘Enter) stops the turn and sends it first. */
export async function send(text: string, now = false) {
  const body = composeRequest(text);
  if (!body || !app.project) return;
  // A new chat's request gets its own key (several new chats may work at once).
  if (!app.chatId && !app.newKey) app.newKey = newKey();
  const s = ensure(openKey());
  const chips = requestHooks.draft();
  const targets = requestHooks.targets();
  // The request takes the draft's chips now: any added while it is on its way are the next one's.
  requestHooks.sent();
  if (behind(s)) {
    // The chat is working, its request is on its way (the host still connecting), or
    // messages queued earlier are about to go: this one waits its turn, with the context of now.
    const q = enqueue(s, { text: text.trim(), body, targets, chips });
    if (now) await interruptWith(q.id);
    return;
  }
  // It couldn't go (the error is shown): its chips are back on the draft.
  if (!(await sendTo(s, text, body, targets)) && openSession() === s) requestHooks.restore(chips);
}

let queuedSeq = 0;
/** Sessions whose request is on its way but not yet working: words sent meanwhile queue. */
const onItsWay = new SvelteSet<Session>();
/** Sessions whose turn just ended, while its record is read again: a message queued
 *  behind that turn goes next, and words sent meanwhile queue behind it. */
const settling = new SvelteSet<Session>();

/** Whether a message sent in `s` now waits in its queue: the chat is working or waiting for
 *  a turn, its request is on its way, or its turn just ended and the queue is about to go. */
function behind(s: Session): boolean {
  return s.busy || s.queued || onItsWay.has(s) || (settling.has(s) && s.next.some((q) => !q.held));
}
/** A message sent from the open chat now would queue (the round button says Queue). */
export function queuesOpen(): boolean {
  const s = openSession();
  return !!s && behind(s);
}

/** Queue a message in `s`: after the others that go, ahead of any held. */
function enqueue(s: Session, q: Omit<Queued, "id" | "held">): Queued {
  const item: Queued = { id: ++queuedSeq, held: false, ...q };
  const at = s.next.findIndex((x) => x.held);
  s.next.splice(at < 0 ? s.next.length : at, 0, item);
  return item;
}

/** Send `body` in session `s` now (its turn is free). */
async function sendTo(s: Session, text: string, body: string, targets: Record<string, string>[]): Promise<boolean> {
  if (!app.project) return false;
  app.error = "";
  s.error = "";
  onItsWay.add(s);
  try {
    if (!isAlive()) {
      // A host that can't start says why (uv missing, no such agent…).
      app.status = { state: "starting", detail: "Connecting…" };
      await api.startChat(app.project.path, app.agent);
    }
    await waitForRunning();
    // A new chat may start its own branch first (`[team] branch_per_chat`, lib/team.svelte.ts).
    if (!s.chatId) await openHooks.beforeNewChat?.(text).catch(() => {});
    s.live.push({ kind: "user", text: body });
    if (!s.chatId) s.firstAsk = text.trim();
    // Asked here: the chat is no longer marked as the phone's.
    s.from = "";
    // Working from here on (dispatch marks it busy before it awaits the host).
    const going = dispatch(s, { text: body, selection: agentSelection(app.agent, app.project.path), targets });
    onItsWay.delete(s);
    await going;
    return true;
  } catch (e) {
    const last = s.live.at(-1);
    if (last?.kind === "user" && last.text === body) s.live.pop();
    app.error = e instanceof Error ? e.message : String(e);
    if (app.status.state === "starting") app.status = { state: "stopped" };
    // Words queued behind a request that couldn't go wait for the user.
    holdQueue(s);
    return false;
  } finally {
    onItsWay.delete(s);
  }
}

/** Stop the open chat's turn (a waiting request is dropped). Messages queued behind it
 *  stay, held, until the user sends them. Pressed again while it stops, nothing changes:
 *  a message sent now (⌘Enter, Send now) still goes. */
export async function stopOpen() {
  const s = openSession();
  if (!s || stoppingOpen()) return;
  holdQueue(s);
  await stopNow(s);
}

/** The open chat's turn is ending after Stop: shown the moment it is pressed, before the
 *  host has stopped the agent. */
export function stoppingOpen(): boolean {
  const s = openSession();
  return !!s && (s.busy || s.queued) && !!s.facts.stopped;
}

/** Stop `s`'s turn. The chat shows it stopping at once (`facts.stopped`); a Stop the host
 *  never got is said, and the chat goes back to working. */
async function stopNow(s: Session) {
  try {
    await stopSession(s.key);
  } catch (e) {
    s.facts.stopped = false;
    toast.failure("Couldn't stop Journeyman", e, { retry: () => void stopNow(s) });
  }
}

/** Send the open chat's queued message `id` now: its turn stops (a request still waiting
 *  for a turn is dropped) and this one goes first, as soon as the chat is free. */
export async function interruptWith(id: number) {
  const s = openSession();
  const i = s?.next.findIndex((q) => q.id === id) ?? -1;
  if (!s || i < 0) return;
  const [q] = s.next.splice(i, 1);
  q.held = false;
  s.next.unshift(q);
  if (!s.busy && !s.queued) return void sendQueued(s);
  if (!s.facts.stopped) await stopNow(s);
}

/** Drop queued message `id` from the open chat; returns it (to edit it again). */
export function unqueue(id: number): Queued | undefined {
  const s = openSession();
  const i = s?.next.findIndex((q) => q.id === id) ?? -1;
  return i >= 0 ? s!.next.splice(i, 1)[0] : undefined;
}

/** The chat is free: its oldest queued message goes, unless it is held. */
async function sendQueued(s: Session) {
  const q = s.next[0];
  if (!q || q.held || s.busy || s.queued || onItsWay.has(s)) return;
  s.next.shift();
  // It couldn't go (the error is shown): it stays first in line, held with the rest, never lost.
  if (!(await sendTo(s, q.text, q.body, q.targets))) {
    s.next.unshift(q);
    holdQueue(s);
  }
}

let listening = false;
export async function listen() {
  if (listening) return;
  listening = true;
  hooks.openKey = openKey;
  hooks.named = named;
  hooks.ended = (s, ok) => void afterTurn(s, ok);
  hooks.adopted = adopted;
  // A request stopped before it started: what is queued behind it goes, unless held.
  hooks.freed = (s) => void sendQueued(s);
  // What the chat view and the sidebar show of the chat on screen.
  $effect.root(() => {
    $effect(() => {
      const s = session(openKey());
      app.live = s ? s.live : [];
      app.busy = !!s && (s.busy || s.queued);
    });
  });
  await api.onHostEvent((event) => {
    if (event.kind === "connection") app.agentName = String(event.name ?? event.agent ?? "");
    ingest(event);
    if (event.kind === "decision" || event.kind === "preview" || event.kind === "review" || event.kind === "file_preview") void refreshTxs();
  });
  await api.onHostStatus((status) => {
    app.status = status;
    // Connected (or ended), nothing is left of a hand-over to offer.
    if (status.state !== "starting") app.handover = null;
    if (status.state !== "running" && status.state !== "starting") {
      const s = session(host.main) ?? openSession();
      if (status.state === "exited" && status.code && s) {
        s.live.push({ kind: "notice", level: "warn", text: `The chat host ended (exit ${status.code}). ${status.detail}`.trim() });
      }
      resetSessions(false);
    }
  });
  await api.onHostLog((log) => {
    app.logs.push(log);
    if (app.logs.length > 500) app.logs.splice(0, app.logs.length - 500);
  });
  await api.onEditorAction(() => {
    ensure(host.main || openKey()).live.push({ kind: "notice", level: "warn", text: "The agent asked for a live edit in the editor; no Godot editor is connected yet, so it was declined." });
  });
}

/** A turn nobody here sent began (a paired device's, run by the host, or Go on a to-do):
 *  the list has its chat, and on screen its record is read again, since the request is in it. */
function adopted(s: Session) {
  void refreshChats();
  const chatId = s.chatId;
  // Its request is shown live when the host told it; otherwise it is read from the
  // record, where the host writes it as the turn starts (a beat later it is there).
  if (!chatId || chatId !== app.chatId || !s.askInRecord) return;
  setTimeout(() => void reloadOpenChat(chatId), 300);
}

/** What lib/remote.svelte.ts does once a turn has settled (its record read again). */
export const turnHooks = { settled: (_s: Session) => {} };

/** A new chat was named by the host: on screen it becomes that chat, and its name is
 *  made short from its first request ("Enemy ideas"), unless the user named it. */
function named(key: string, chatId: string) {
  const s = sessionOfChat(chatId);
  if (app.newKey === key && !app.chatId && app.view === "chat") {
    app.chatId = chatId;
    if (app.project) writeStore(lastChatKey(app.project.path), chatId);
  }
  if (app.newKey === key) app.newKey = "";
  const ask = s?.firstAsk ?? "";
  void refreshChats().then(() => nameChat(chatId, ask));
}

/** Give a chat its short name once, from its first request. */
async function nameChat(chatId: string, ask: string) {
  const project = app.project?.path;
  const chat = app.chats.find((c) => c.id === chatId);
  if (!project || !chat || !ask || !isRequestTitle(chat.title)) return;
  const title = shortTitle(ask);
  if (!title || title === chat.title) return;
  chat.title = title;
  try {
    await api.renameChat(project, chatId, title);
  } catch {
    /* the sidebar still shows the short name; the record keeps the request */
  }
}

/** Rename a chat (the sidebar's double-click, the palette). */
export async function renameChat(chatId: string, title: string) {
  const project = app.project?.path;
  const name = title.replace(/\s+/g, " ").trim();
  const chat = app.chats.find((c) => c.id === chatId);
  if (!project || !chat || !name || name === chat.title) return;
  const old = chat.title;
  chat.title = name;
  try {
    await api.renameChat(project, chatId, name);
  } catch (e) {
    chat.title = old;
    toast.failure("Couldn't rename the chat", e, { retry: () => void renameChat(chatId, name) });
  }
}

/** A turn ended: its record is now in the chat file, so show that instead of the live copy.
 *  Then the chat's next queued message goes; words sent meanwhile queue behind it. */
async function afterTurn(s: Session, _ok: boolean) {
  settling.add(s);
  // The changes list is the slow read (Joinery's command line): the record and a queued
  // message don't wait for it.
  const changes = refreshTxs();
  try {
    await reread(s);
  } finally {
    settling.delete(s);
  }
  await sendQueued(s);
  await changes;
}

/** Read a chat's record again once its turn ended. */
async function reread(s: Session) {
  const onScreen = !app.chatId && app.newKey === s.key;
  await refreshChats();
  let id = s.chatId;
  // A new chat the host never named (an older host): the newest chat is the one.
  if (!id && onScreen && app.chats.length) {
    id = [...app.chats].sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))[0].id;
    s.chatId = id;
    if (app.chatId === "" && app.newKey === s.key) app.chatId = id;
  }
  // A chat on screen reads its record again; one elsewhere keeps what it needs for its row.
  if (id && id === app.chatId && app.view === "chat") {
    s.attention = s.attention === "review" || s.attention === "stop" || s.attention === "go" ? s.attention : "";
    await openChat(id, { keepPlace: true });
  } else if (id) {
    const history = await api.chatHistory(app.project?.path ?? "", id).catch(() => null);
    if (history) recordChat(id, history.chat.title, history.entries);
  }
  turnHooks.settled(s);
}

// ---------- notification targets (lib/notifier.svelte.ts) ----------

/** Bring the app to the chat a desktop notification was about, and to its change when it
 *  was a review. An empty chat id is the newest chat (a request started in a new chat). */
export async function openNotificationTarget(target: { chatId?: string; txId?: string }) {
  void api.focusWindow().catch(() => {});
  if (!app.project) return;
  let chatId = target.chatId ?? "";
  if (!chatId) {
    await refreshChats();
    chatId = [...app.chats].sort((a, b) => Date.parse(b.updated) - Date.parse(a.updated))[0]?.id ?? "";
  }
  if (chatId && chatId !== app.chatId) await openChat(chatId);
  else if (app.view !== "chat") app.view = "chat";
  if (target.txId) {
    if (!txById(target.txId)) await refreshTxs();
    select(target.txId);
    app.revealCard = target.txId;
  }
}
