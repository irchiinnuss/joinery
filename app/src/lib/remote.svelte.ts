// Joinery Remote at the desk (ADR 0093). While this app has a project open its chat
// host hands the app what a paired phone asks of "the sidebar": a message, Stop, Go or
// Cancel on a to-do, Accept or Discard on the change in review. Each arrives as
//   {kind: "remote_action", ref, action: {kind, …}, device: {id, name}}
// and is done here through the app's own paths, as if the user had done it at this
// screen (godot_addon/joinery/remote_relay.gd is the reference), then answered with
// `remote_ack` so the phone hears what came of it. The chat on screen never changes:
// a phone's message runs in its own chat, as the host's main turn when that is free or
// beside it as a chat task (lib/sessions.svelte.ts), and the sidebar marks that chat.
//
// Also here: the hand-over offer while a phone's request still holds the project this
// app's host is taking over (`handover`), and chats another process writes (the
// always-on helper's host): the list and the open chat follow the files on disk.
import { untrack } from "svelte";
import * as api from "./api";
import { errorText, oneLine } from "./errors";
import { app, decideFrom, openHooks, openKey, refreshChats, reloadOpenChat, toast, turnHooks } from "./store.svelte";
import { clearLive, dispatch, ensure, host, newKey, session, sessionOfChat, sessions, stop, waiting, working, type Session } from "./sessions.svelte";
import { agentModel, prefs } from "./prefs.svelte";
import { isPrompt } from "./slash.svelte";
import type { Item } from "./transcript";
import type { HostEvent } from "./types";

/** What the addon's sidebar answered, word for word (remote_relay.gd). */
export const SAID = {
  sent: "Sent.",
  queued: "Queued: it goes when Journeyman finishes.",
  full: "The queue is full. Wait for a reply.",
  empty: "Write a message first.",
  commands: "Commands run at the editor.",
  idle: "Journeyman isn't working on anything.",
  stopping: "Stopping.",
  notHere: "That isn't waiting at the editor any more.",
  going: "Going.",
  cancelled: "Cancelled.",
  done: "Done.",
  unknown: "Not available remotely. Use the editor.",
  gone: "That chat is no longer saved.",
  noProject: "No project is open at the editor.",
  failed: "The editor couldn't do it. Look at the machine.",
} as const;

export interface Device {
  id: string;
  name: string;
}
interface Answer {
  ok: boolean;
  text: string;
}
const yes = (text: string): Answer => ({ ok: true, text });
const no = (text: string): Answer => ({ ok: false, text });

export const remote = $state({
  /** Chats another process is working in (their files change, a request in them has
   *  no end yet): chat id → when its file last changed. */
  elsewhere: {} as Record<string, number>,
});

/** Whether a chat is at work in another process: "Your phone has it". */
export function phoneHas(chatId: string): boolean {
  if (!remote.elsewhere[chatId]) return false;
  const s = sessionOfChat(chatId);
  return !s?.busy && !s?.queued;
}

/** The device a chat's latest request came from ("" from this app). */
export function fromDevice(chatId: string): string {
  return sessionOfChat(chatId)?.from ?? "";
}

const selection = () => ({ mode: prefs.mode, model: agentModel(app.agent, app.project?.path ?? "") });
const notice = (text: string): Item => ({ kind: "notice", level: "info", text });

// ---------- a message ----------

/** Messages a phone sent into a chat that was working: each goes when its chat's turn ends. */
const queue: { key: () => string; text: string; device: Device }[] = [];
const QUEUE_MAX = 5;

/** The chat a phone's message is for: the one it names, a new one (`chat_id: ""`), or,
 *  naming none, the chat on screen. */
async function target(action: Record<string, unknown>): Promise<Session | null> {
  if (typeof action.chat_id === "string") {
    const id = action.chat_id.trim();
    if (!id) return ensure(newKey());
    if (!app.chats.some((c) => c.id === id)) await refreshChats();
    if (!app.chats.some((c) => c.id === id) && !sessionOfChat(id)) return null;
    return sessionOfChat(id) ?? ensure(id);
  }
  if (!app.chatId && !app.newKey) app.newKey = newKey();
  return ensure(openKey());
}

/** Start `text` in `s`'s chat as a typed message starts: the main turn when it is free,
 *  else beside it. The transcript says which device sent it. */
async function start(s: Session, text: string, device: Device) {
  // A finished turn's live copy is in the chat's record by now.
  clearLive(s.key);
  if (!s.chatId) await openHooks.beforeNewChat?.(text).catch(() => {});
  const said = `Sent from ${device.name}`;
  s.live.push(notice(said), { kind: "user", text });
  if (!s.chatId) s.firstAsk = text;
  s.from = device.name;
  try {
    await dispatch(s, { text, selection: selection(), targets: [] });
  } catch (e) {
    s.live = s.live.filter((i) => !(i.kind === "notice" && i.text === said) && !(i.kind === "user" && i.text === text));
    throw e;
  }
}

async function prompt(action: Record<string, unknown>, device: Device): Promise<Answer> {
  const text = typeof action.text === "string" ? action.text.trim() : "";
  if (!text) return no(SAID.empty);
  if (text.startsWith("/") && !isPrompt(text)) return no(SAID.commands);
  if (!app.project) return no(SAID.noProject);
  const s = await target(action);
  if (!s) return no(SAID.gone);
  if (s.busy || s.queued) {
    // Its chat is working: it waits its turn, as a message typed there would have to.
    const key = () => s.key;
    if (queue.filter((q) => q.key() === s.key).length >= QUEUE_MAX) return no(SAID.full);
    queue.push({ key, text, device });
    return yes(SAID.queued);
  }
  await start(s, text, device);
  // Beside the main turn the host may have no turn free (the project's limit): it says
  // so at once, and the request waits (lib/sessions.svelte.ts `wait`).
  if (s.mode === "task") await new Promise((r) => setTimeout(r, 200));
  if (s.error && !s.busy && !s.queued) return no(s.error);
  return yes(s.queued ? SAID.queued : SAID.sent);
}

/** Lines to keep in a chat's transcript once its turn has settled (its record is read
 *  again then, and the live copy with the line in it is gone): "Stopped from …". */
const after: { key: () => string; text: string }[] = [];

/** A turn settled: what a phone did to it stays said, and the next message a phone
 *  sent into that chat meanwhile goes. */
function next(s: Session) {
  for (let i = after.length - 1; i >= 0; i--) {
    if (after[i].key() !== s.key) continue;
    const [line] = after.splice(i, 1);
    if (!s.live.some((item) => item.kind === "notice" && item.text === line.text)) s.live.push(notice(line.text));
  }
  if (s.busy || s.queued) return;
  const at = queue.findIndex((q) => q.key() === s.key);
  if (at < 0) return;
  const [q] = queue.splice(at, 1);
  void start(s, q.text, q.device).catch((e) => {
    s.live.push({ kind: "notice", level: "warn", text: `A message from ${q.device.name} couldn't start: ${oneLine(errorText(e))}` });
  });
}

// ---------- Stop ----------

async function cancel(action: Record<string, unknown>, device: Device): Promise<Answer> {
  const all = action.all === true;
  const busy = [...working(), ...waiting()];
  if (!busy.length) return no(SAID.idle);
  const main = session(host.main);
  const open = session(openKey());
  // Stop is the main turn's; with none, the chat on screen's, else the one at work.
  const one = main?.busy ? main : open && (open.busy || open.queued) ? open : busy[0];
  const targets = all ? busy : [one];
  for (const s of targets) {
    const key = s.key;
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].key() === key) queue.splice(i, 1);
    const line = `Stopped from ${device.name}`;
    const working = s.busy;
    await stop(key, all);
    s.live.push(notice(line));
    if (working) after.push({ key: () => s.key, text: line });
  }
  return yes(SAID.stopping);
}

// ---------- a to-do's Go and Cancel ----------

/** Joinery's to-dos by id, as the host last said: only one "waiting" takes Go or Cancel. */
const todos = new Map<string, string>();
function followTodo(event: HostEvent) {
  const id = typeof event.todo_id === "string" && event.todo_id ? event.todo_id : "";
  const state = typeof event.state === "string" ? event.state : "";
  if (id && state) todos.set(id, state);
}
/** The session whose turn shows to-do `id`. */
function todoSession(id: string): Session | undefined {
  const has = (items: Item[]): boolean => items.some((i) => (i.kind === "todo" && i.id === id) || (i.kind === "helper" && has(i.items)));
  return Object.values(sessions).find((s) => has(s.live));
}

async function todo(action: Record<string, unknown>, go: boolean, device: Device): Promise<Answer> {
  const id = typeof action.todo_id === "string" ? action.todo_id : "";
  if (!id || todos.get(id) !== "waiting") return no(SAID.notHere);
  await api.todoDecide(id, go, selection());
  todos.delete(id);
  todoSession(id)?.live.push(notice(go ? `Go from ${device.name}` : `To-do cancelled from ${device.name}`));
  return yes(go ? SAID.going : SAID.cancelled);
}

// ---------- Accept and Discard ----------

async function decision(action: Record<string, unknown>, device: Device): Promise<Answer> {
  const id = typeof action.transaction_id === "string" ? action.transaction_id : "";
  const accept = action.accept === true;
  if (!id) return no(SAID.notHere);
  const did = await decideFrom(id, accept, { from: device.name, via: device.id ? `remote:${device.id}` : "" });
  if (!did) return no(SAID.notHere);
  const line = `${accept ? "Accepted" : "Discarded"} from ${device.name}`;
  // In the transcript of the chat that made the change, when it is at hand.
  const chat = app.asks[id]?.chatId ?? "";
  const s = !chat || chat === app.chatId ? ensure(openKey()) : sessionOfChat(chat);
  s?.live.push(notice(line));
  toast.info(line);
  return yes(SAID.done);
}

// ---------- one action in, one answer out ----------

async function perform(action: Record<string, unknown>, device: Device): Promise<Answer> {
  switch (action.kind) {
    case "prompt":
      return prompt(action, device);
    case "cancel":
      return cancel(action, device);
    case "todo_go":
    case "todo_cancel":
      return todo(action, action.kind === "todo_go", device);
    case "decision":
      return decision(action, device);
    default:
      return no(SAID.unknown);
  }
}

const record = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

/** Do what a paired device asked and answer it. It is always answered, whatever
 *  happens here, so the phone never waits for nothing. */
export async function onRemoteAction(event: HostEvent): Promise<Answer> {
  const ref = typeof event.ref === "string" ? event.ref : "";
  const from = record(event.device);
  const device: Device = {
    id: typeof from.id === "string" ? from.id : "",
    name: (typeof from.name === "string" && from.name.replace(/\s+/g, " ").trim()) || "A paired device",
  };
  let answer: Answer;
  try {
    answer = await perform(record(event.action), device);
  } catch (e) {
    answer = no(oneLine(errorText(e)) || SAID.failed);
  }
  if (ref) await api.remoteAck(ref, answer.ok, answer.text).catch(() => {});
  return answer;
}

// ---------- the hand-over ----------

/** {state: waiting|stopping|done, text}: a phone's request still holds the project. */
function onHandover(event: HostEvent) {
  const state = typeof event.state === "string" ? event.state : "";
  const text = typeof event.text === "string" ? event.text : "";
  if (state === "waiting" || state === "stopping") {
    app.handover = { state, text, hidden: false };
    return;
  }
  // Over: the offer gives way to a line in the chat on screen.
  app.handover = null;
  if (text) ensure(openKey()).live.push(notice(text));
}

/** "Stop it now": the phone's request stops, as its own Stop would. */
export async function stopPhoneRequest() {
  try {
    await api.handoverStop();
    if (app.handover) app.handover.hidden = true;
  } catch (e) {
    toast.failure("Couldn't stop the phone's request", e);
  }
}
/** "Wait": the offer goes; the app takes over when the request finishes. */
export function waitForPhone() {
  if (app.handover) app.handover.hidden = true;
}

// ---------- chats another process writes ----------

/** How long a chat stays "at work elsewhere" after its file last changed, if its
 *  request never got an end (the other process died). */
const ELSEWHERE_MS = 90_000;
/** Changes settle for this long before the list and the open chat read the files. */
const SETTLE_MS = 350;
const changed = new Map<string, boolean>();
let settle: ReturnType<typeof setTimeout> | undefined;

function onChatsChanged(e: api.ChatsChanged) {
  if (!app.project || e.project !== app.project.path) return;
  for (const c of e.chats) changed.set(c.id, c.open);
  for (const id of e.removed) {
    changed.delete(id);
    delete remote.elsewhere[id];
  }
  clearTimeout(settle);
  settle = setTimeout(() => void follow(e.project), SETTLE_MS);
}

async function follow(project: string) {
  const batch = [...changed];
  changed.clear();
  if (app.project?.path !== project) return;
  const now = Date.now();
  for (const [id, open] of batch) {
    const s = sessionOfChat(id);
    // A chat at work here is written by this app's own host: nothing to follow.
    if (open && !s?.busy && !s?.queued) remote.elsewhere[id] = now;
    else delete remote.elsewhere[id];
  }
  await refreshChats();
  // The open chat's record, unless its turn is live here (never out from under it).
  const id = app.chatId;
  const s = sessionOfChat(id);
  if (id && batch.some(([c]) => c === id) && !s?.busy && !s?.queued) await reloadOpenChat(id);
}

function sweep() {
  const old = Date.now() - ELSEWHERE_MS;
  for (const [id, at] of Object.entries(remote.elsewhere)) if (at < old) delete remote.elsewhere[id];
}

let started = false;
/** Follow the host's Remote lines and the project's chat files. Once. */
export function startRemote() {
  if (started) return;
  started = true;
  turnHooks.settled = next;
  void api
    .onHostEvent((event) => {
      if (event.kind === "remote_action") void onRemoteAction(event);
      else if (event.kind === "handover") onHandover(event);
      else if (event.kind === "todo") followTodo(event);
    })
    .catch(() => {});
  void api.onChatsChanged(onChatsChanged).catch(() => {});
  const watch = () => void api.chatsWatch(app.project?.path ?? null, document.visibilityState !== "hidden");
  document.addEventListener("visibilitychange", watch);
  setInterval(sweep, 5_000);
  $effect.root(() => {
    $effect(() => {
      // Another project (or none): its chats are the ones followed, and nothing of the last one's waits.
      void app.project?.path;
      untrack(() => {
        queue.length = 0;
        after.length = 0;
        todos.clear();
        changed.clear();
        for (const id of Object.keys(remote.elsewhere)) delete remote.elsewhere[id];
        watch();
      });
    });
  });
}
