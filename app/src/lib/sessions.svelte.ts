// Chats at work, several at once. The project's chat host serves every chat: the
// chat a request is sent from runs it as the host's main turn when that is free,
// and beside it as a chat task when another chat is working (`chat_task`,
// bridge/crew.py). There is no limit on chats at once unless the project sets
// `[agents] parallel` (Settings → Agent → Limit chats at once). The host holds the
// project's lease (joinery/transactions.py ProjectLease), so it is one process per
// project, with one turn per chat.
//
// Each chat at work is a session here: its live items, whether it works or (only
// under a set limit) waits for a free turn, and what it needs from the user once it
// ends. Host events are
// routed to their session: a chat task's carry its `task_id` (and `chat_id`), the
// main turn's carry neither.
import * as api from "./api";
import { applyEvent, settleHelpers, type Item } from "./transcript";
import { collect, describe, isSideEvent, type NotifyKind, type TurnFacts } from "./notify";
import type { HostEvent } from "./types";

/** What a chat that finished needs: a change to review, an answer, a Go, or a policy stop. */
export type Attention = "" | "review" | "input" | "go" | "stop" | "finished" | "failed";

export interface Session {
  /** The chat id, or `new:<n>` for a new chat until the host names it. */
  key: string;
  chatId: string;
  /** How its turn runs: the host's main turn, or a chat task beside it. */
  mode: "main" | "task";
  taskId: string;
  busy: boolean;
  /** Every turn is taken: the request waits and is sent when one frees. */
  queued: boolean;
  queuedAt: number;
  /** Items of the turn in progress, shown after the chat's record. */
  live: Item[];
  startedAt: number;
  endedAt: number;
  facts: TurnFacts;
  /** What it needs from the user, set when its turn ends; cleared when it is opened. */
  attention: Attention;
  attentionLine: string;
  /** The request still to send (while queued). */
  pending: Pending | null;
  error: string;
  /** A new chat's first request, for its short name once the host names it. */
  firstAsk: string;
  /** The paired device its latest request came from ("" from this app): the sidebar
   *  marks the chat (lib/remote.svelte.ts). */
  from: string;
  /** The turn's request is shown from the chat's record, not from `live` (a turn the
   *  host started without telling its words). */
  askInRecord: boolean;
  /** Asset work stopped at the art gate: the request to send again, by itself, once the
   *  user approves the look (lib/look.svelte.ts), and what the gate said. */
  gate: { text: string; message: string; look: GateLook } | null;
}

/** The art gate's miniature of the look (joinery/look_preview.py `gate_preview`). */
export interface GateLook {
  palette?: { role?: string; hex?: string }[];
  references?: { id?: string; reference?: string; file?: string }[];
  state?: string;
  note?: string;
}

export interface Pending {
  text: string;
  selection: api.PromptSelection;
  targets: Record<string, string>[];
}

export const sessions = $state<Record<string, Session>>({});

/** The key of the session whose turn is the host's main one ("" none). */
export const host = $state({ main: "" });

let newCount = 0;
export function newKey(): string {
  newCount += 1;
  return `new:${Date.now().toString(36)}${newCount}`;
}

export function session(key: string): Session | undefined {
  return key ? sessions[key] : undefined;
}

/** The session of chat `chatId`, under its own key or a new chat's that the host named. */
export function sessionOfChat(chatId: string): Session | undefined {
  if (!chatId) return undefined;
  return sessions[chatId] ?? Object.values(sessions).find((s) => s.chatId === chatId);
}

export function ensure(key: string): Session {
  let s = sessions[key];
  if (!s) {
    sessions[key] = {
      key, chatId: key.startsWith("new:") ? "" : key, mode: "main", taskId: "", busy: false, queued: false, queuedAt: 0,
      live: [], startedAt: 0, endedAt: 0, facts: {}, attention: "", attentionLine: "", pending: null, error: "", firstAsk: "", from: "", askInRecord: false, gate: null,
    };
    s = sessions[key];
  }
  return s;
}

/** Chats working now (the main turn and chat tasks), and chats waiting for a turn. */
export function working(): Session[] {
  return Object.values(sessions).filter((s) => s.busy);
}
export function waiting(): Session[] {
  return Object.values(sessions).filter((s) => s.queued).sort((a, b) => a.queuedAt - b.queuedAt);
}
export const mainBusy = () => !!host.main && !!sessions[host.main]?.busy;

/** A chat's state for the sidebar: working, waiting for a turn, or what it needs. */
export function chatState(chatId: string): { working: boolean; queued: boolean; attention: Attention; line: string } {
  const s = sessionOfChat(chatId);
  return { working: !!s?.busy, queued: !!s?.queued, attention: s?.attention ?? "", line: s?.attentionLine ?? "" };
}

/** The chat was opened: what it needed has been seen. */
export function seen(chatId: string) {
  const s = sessionOfChat(chatId);
  if (s && !s.busy) {
    s.attention = "";
    s.attentionLine = "";
  }
}

/** A new chat's key became its id: the session moves under it. */
function rekey(s: Session, chatId: string) {
  if (!chatId || s.chatId === chatId) return;
  s.chatId = chatId;
  if (s.key === chatId) return;
  const old = s.key;
  delete sessions[old];
  s.key = chatId;
  const other = sessions[chatId];
  // An older idle session of that chat gives way to the one at work.
  if (!other || !other.busy) sessions[chatId] = s;
  if (host.main === old) host.main = chatId;
  hooks.named(old, chatId);
}

/** Set by the store: what happens around a session (it runs no Tauri events itself). */
export const hooks = {
  /** A new chat's key became its id. */
  named: (_key: string, _chatId: string) => {},
  /** A turn ended in chat `chatId` (`key` its session's key then). */
  ended: (_s: Session, _ok: boolean) => {},
  /** The chat on screen, for routing events nobody claimed. */
  openKey: (): string => "",
  /** A turn nobody here sent began in `s`'s chat (a paired device's, run by the host). */
  adopted: (_s: Session) => {},
};

/** Who a turn the app didn't send is from, when the host doesn't name the device. */
export const ELSEWHERE = "your phone";

/** A turn this app didn't send is at work in `s`'s chat: the chat shows as working,
 *  with that turn's events as its live transcript. `ask`: its words, when the host told them. */
function adopt(s: Session, mode: "main" | "task", ask = "") {
  s.live = ask ? [{ kind: "user", text: ask }] : [];
  s.askInRecord = !ask;
  s.facts = {};
  s.attention = "";
  s.attentionLine = "";
  s.error = "";
  s.pending = null;
  s.queued = false;
  s.startedAt = Date.now();
  s.endedAt = 0;
  s.mode = mode;
  s.busy = true;
  s.from ||= ELSEWHERE;
  if (!s.chatId && ask) s.firstAsk = ask;
  hooks.adopted(s);
}

const endListeners: ((s: Session, ok: boolean) => void)[] = [];
/** Be told when any chat's turn ends (desktop notifications). */
export function onTurnEnded(fn: (s: Session, ok: boolean) => void) {
  endListeners.push(fn);
}

/** The session a host event belongs to. Main-turn events go to the main session; a
 *  chat task's to its chat's; other tasks (the lead's lanes) are part of the main turn.
 *  A turn nobody here sent (a paired device's chat task, which the host runs itself, or
 *  a main turn it started) gets its chat's session, never the chat on screen. */
function route(event: HostEvent): Session | undefined {
  const task = typeof event.task_id === "string" ? event.task_id : "";
  const chat = typeof event.chat_id === "string" ? event.chat_id : "";
  if (task) {
    const byTask = Object.values(sessions).find((s) => s.taskId === task);
    if (byTask) return byTask;
    const ref = typeof event.ref === "string" ? event.ref : "";
    if (event.kind === "task" && event.origin === "chat") {
      let s = (ref && sessions[ref]) || sessionOfChat(chat);
      const starting = !ENDED.has(String(event.state ?? ""));
      // Not sent from here: its chat (a new one until the host names it) is at work.
      if (starting && (!s || (!s.busy && !s.queued))) {
        s ??= ensure(chat || newKey());
        adopt(s, "task", typeof event.request === "string" ? event.request.trim() : "");
      }
      // The main turn's own chat keeps its turn: only a chat beside it takes the task.
      if (s && !(s.busy && s.mode === "main" && host.main === s.key && !s.pending)) {
        s.taskId = task;
        s.mode = "task";
        return s;
      }
      if (!starting) return undefined;
    }
  }
  const main = host.main && sessions[host.main];
  if (main) return main;
  // A main turn the host started by itself names its chat first.
  if (!task && event.kind === "chat" && chat) {
    const s = sessionOfChat(chat) ?? ensure(chat);
    if (!s.busy && !s.queued) {
      adopt(s, "main");
      host.main = s.key;
      return s;
    }
  }
  // Events nobody sent a request for (another client's, or a test's): the chat on screen.
  const open = hooks.openKey();
  return open ? ensure(open) : undefined;
}

/** A task's state that ends its turn. */
const ENDED = new Set(["in_review", "accepted", "discarded", "done", "failed", "stopped", "cancelled"]);

/** One host event in: its session's items, state and facts. */
export function ingest(event: HostEvent) {
  // Joinery Remote's own lines are lib/remote.svelte.ts's, no chat's.
  if (event.kind === "remote_action" || event.kind === "handover") return;
  if (event.kind === "chat_wait") return wait(event);
  const s = route(event);
  if (!s) return;
  const task = typeof event.task_id === "string" ? event.task_id : "";
  const own = !task || task === s.taskId;
  if (event.kind === "chat" && typeof event.chat_id === "string" && event.chat_id && own) rekey(s, event.chat_id);
  if (event.kind === "task" && own && task) {
    if (typeof event.chat_id === "string" && event.chat_id) rekey(s, event.chat_id);
    if (ENDED.has(String(event.state ?? "")) && s.busy) return end(s, !["failed", "stopped", "cancelled"].includes(String(event.state)), event);
    return;
  }
  if (event.kind === "art_gate") holdForLook(s, event);
  if (event.kind === "file_decision") askForLook(s, event);
  applyEvent(s.live, event);
  // A lane's events (the lead's tasks) are part of the turn's work, not its news.
  if (own || !isSideEvent(event)) collect(s.facts, task && own ? { ...event, task_id: "" } : event);
  if (event.kind === "done" && own) end(s, event.ok === true, event);
}

/** The art gate held `s`'s request: it goes again as it was once the look is approved. */
function holdForLook(s: Session, event: HostEvent) {
  const ask = s.live.findLast((i) => i.kind === "user");
  // Shown with a review (`held: false`) the request isn't held: nothing to send again.
  const held = event.held !== false;
  const text = held ? (ask?.kind === "user" ? ask.text : "") || s.firstAsk || (typeof event.resume === "string" ? event.resume : "") : "";
  const message = typeof event.message === "string" ? event.message : "";
  const look = (event.look && typeof event.look === "object" ? event.look : {}) as GateLook;
  s.gate = { text, message, look };
}

/** A decision that saved the look unapproved (a change editing art/bible.md was
 *  accepted) asks for its approval: the same card, with nothing held. */
function askForLook(s: Session, event: HostEvent) {
  const review = event.art_review as { approved?: boolean; palette?: GateLook["palette"]; references?: GateLook["references"] } | undefined;
  if (!review || typeof review !== "object" || review.approved) return;
  const message = typeof event.message === "string" ? event.message : "";
  s.gate = { text: "", message, look: { palette: review.palette, references: review.references } };
}

function end(s: Session, ok: boolean, _event: HostEvent) {
  if (!s.busy) return;
  s.busy = false;
  s.pending = null;
  s.endedAt = Date.now();
  settleHelpers(s.live, ok);
  const facts = s.facts;
  if (s.chatId) facts.chatId ??= s.chatId;
  const [kind, line] = describe(facts, ok);
  s.attention = facts.stopped ? "" : attentionOf(kind, facts, ok);
  s.attentionLine = line;
  hooks.ended(s, ok);
  for (const fn of endListeners) fn(s, ok);
  if (s.mode === "task") s.taskId = "";
  if (host.main === s.key) host.main = "";
  void drain();
}

function attentionOf(kind: NotifyKind, facts: TurnFacts, ok: boolean): Attention {
  if (facts.stop !== undefined) return "stop";
  if (kind === "review") return "review";
  if (kind === "go") return "go";
  if (kind === "input") return ok || facts.needsUser ? "input" : "failed";
  return "finished";
}

/** The host couldn't start a chat task: every turn is taken (it waits), or it said why. */
function wait(event: HostEvent) {
  const ref = typeof event.ref === "string" ? event.ref : "";
  const chat = typeof event.chat_id === "string" ? event.chat_id : "";
  const s = (ref && sessions[ref]) || sessionOfChat(chat);
  if (!s) return;
  s.busy = false;
  if (event.full === true && s.pending) {
    s.queued = true;
    s.queuedAt ||= Date.now();
    return;
  }
  s.pending = null;
  s.queued = false;
  s.error = typeof event.text === "string" ? event.text : "The request couldn't start.";
  s.live.push({ kind: "notice", level: "warn", text: s.error });
}

/** Send `s`'s request: the main turn when it is free, else beside it as a chat task. */
export async function dispatch(s: Session, p: Pending): Promise<void> {
  s.error = "";
  s.pending = p;
  // A new request puts down one the art gate held (lib/look.svelte.ts).
  s.gate = null;
  s.facts = {};
  s.attention = "";
  s.attentionLine = "";
  s.startedAt = Date.now();
  s.endedAt = 0;
  s.askInRecord = false;
  const asTask = mainBusy() && host.main !== s.key;
  s.mode = asTask ? "task" : "main";
  s.busy = true;
  s.queued = false;
  if (!asTask) host.main = s.key;
  try {
    await api.sendMessage(p.text, s.chatId || undefined, p.selection, p.targets, asTask ? { task: true, reference: s.key } : undefined);
  } catch (e) {
    s.busy = false;
    if (host.main === s.key) host.main = "";
    throw e;
  }
  if (!asTask) s.pending = null;
}

let draining = false;
/** A turn freed: the oldest waiting request goes. */
export async function drain() {
  if (draining) return;
  draining = true;
  try {
    const next = waiting()[0];
    if (next?.pending) await dispatch(next, next.pending).catch((e) => {
      next.queued = false;
      next.error = e instanceof Error ? e.message : String(e);
    });
  } finally {
    draining = false;
  }
}

/** Stop chat `key`'s turn: its chat task's, or the main turn; a waiting request is dropped. */
export async function stop(key: string, all = false) {
  const s = sessions[key];
  if (!s) return;
  s.facts.stopped = true;
  if (s.queued) {
    s.queued = false;
    s.pending = null;
    s.live.push({ kind: "notice", level: "info", text: "Stopped before it started." });
    return;
  }
  if (!s.busy) return;
  // `all`: the main turn's tasks too (a paired device's "Stop all").
  await api.cancelTurn(s.mode === "task" ? s.taskId || undefined : undefined, all && s.mode !== "task");
}

/** The host ended or another project opened: nothing is at work any more. */
export function reset(clear = true) {
  for (const s of Object.values(sessions)) {
    if (s.busy) settleHelpers(s.live, false);
    s.busy = false;
    s.queued = false;
    s.pending = null;
    s.taskId = "";
  }
  host.main = "";
  if (clear) for (const k of Object.keys(sessions)) delete sessions[k];
}

/** A session's live items are in its chat's record now: they go. */
export function clearLive(key: string) {
  const s = sessions[key];
  if (s && !s.busy && !s.queued) s.live = [];
}

// ---------- what the chat and the Whiteboard read about a chat at work ----------

export interface HelperInfo {
  id: string;
  title: string;
  state: string;
  started: number;
  ended: number;
}

/** A chat's activity now: working, its to-do (the newest) and its helpers. A small
 *  stable API for views outside the chat (the Whiteboard's focus panel). */
export function chatActivity(chatId: string): { working: boolean; queued: boolean; startedAt: number; todo: { text: string; state: string }[]; helpers: HelperInfo[] } {
  const s = sessionOfChat(chatId);
  const todo: { text: string; state: string }[] = [];
  const helpers: HelperInfo[] = [];
  const walk = (items: Item[]) => {
    for (const i of items) {
      if (i.kind === "todo") todo.splice(0, todo.length, ...i.steps.map((x) => ({ ...x })));
      if (i.kind === "helper") {
        helpers.push({ id: i.id, title: i.title, state: i.state, started: i.started, ended: i.ended });
        walk(i.items);
      }
    }
  };
  if (s) walk(s.live);
  return { working: !!s?.busy, queued: !!s?.queued, startedAt: s?.startedAt ?? 0, todo, helpers };
}
