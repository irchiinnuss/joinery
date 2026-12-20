// The Whiteboard's state: every piece of work the live channel has reported,
// grouping, filter, focus and replay, and which tiles are in sight (reported to
// the Rust side, which sends frames only for those).
// Read-only: nothing here talks back to a tool.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { STATE_WORD } from "./words";
import type { Command } from "../components/Palette.svelte";
import { app, data, go, txById } from "../lib/store.svelte";
import { toolInfo } from "../lib/format";
import type { GroupBy, LiveEvent, Show, TodoItem, Work } from "./types";

export const LIVE_EVENT = "live://work";
/** Frames a piece of work keeps for its replay, as a change keeps for its review (ADR 0096). */
export const MAX_FRAMES = 48;
const MAX_LOG = 200;
const MAX_LINES = 400;
/** Decided work leaves the board once there are more than this many pieces. */
const MAX_WORKS = 64;

export const board = $state({
  groupBy: "chat" as GroupBy,
  /** The focus panel at its wider size, to look closer. */
  wide: false,
  show: "all" as Show,
  /** Tools filtered out (empty: every tool shows). */
  hiddenTools: [] as string[],
  works: [] as Work[],
  /** Each chat's plan as the channel last sent it, by chat id ("" the chat open in the app). */
  todos: {} as Record<string, { items: TodoItem[]; at: number }>,
  /** The focused piece of work ("" none). */
  focus: "",
  /** The focused work's replay: the frame shown, or -1 to follow the live frame. */
  replay: -1,
  playing: false,
  /** The canvas's view, kept while the Whiteboard isn't showing; `moved` once the user moved it. */
  view: { zoom: 1, pan: { x: 40, y: 32 }, moved: false },
  /** Ticks every second, for elapsed times. */
  now: Date.now(),
  demo: false,
});

export function focusWork(id: string) {
  if (board.focus !== id) {
    board.replay = -1;
    board.playing = false;
  }
  board.focus = id;
}
export function closeFocus() {
  board.focus = "";
  board.replay = -1;
  board.playing = false;
}

export const workById = (id: string) => board.works.find((w) => w.id === id);
// ---------- for the chat: which chats have live work, and the board on one chat ----------

/** Whether a piece of work belongs to chat `chatId` ("" is the chat open in the app). */
function inChat(w: Work, chatId: string): boolean {
  return chatOf(w).id === (chatId || app.chatId);
}

/** Whether chat `chatId` has work being made right now (a tile still live, its own or its
 *  helpers'). Stable API for the chat view ("" is the chat open in the app). */
export function chatHasLiveWork(chatId: string): boolean {
  return board.works.some((w) => w.state === "live" && inChat(w, chatId));
}

/** Chat `chatId`'s work on the board, oldest first: its own and its helpers'. */
export function chatWorks(chatId: string): Work[] {
  return board.works.filter((w) => inChat(w, chatId));
}

/** Show the Whiteboard on chat `chatId`: grouped by chat, nothing filtered out, its
 *  newest live tile (else its newest) focused and centred. Stable API for the chat view;
 *  returns false when the chat has nothing on the board (the board still opens). */
export function focusChat(chatId: string): boolean {
  go("whiteboard");
  const list = chatWorks(chatId);
  if (!list.length) return false;
  board.groupBy = "chat";
  board.show = "all";
  board.hiddenTools = [];
  const pick = [...list].reverse().find((w) => w.state === "live" && !w.sub) ?? [...list].reverse().find((w) => w.state === "live") ?? list[list.length - 1];
  focusWork(pick.id);
  return true;
}


export function visibleWorks(): Work[] {
  return board.works.filter(
    (w) =>
      !board.hiddenTools.includes(w.tool) &&
      (board.show === "all" || (board.show === "live" ? w.state === "live" || w.state === "done" : w.state === "review")),
  );
}

/** The chat a piece of work belongs to, its title and agent filled from the chat list. */
export function chatOf(w: Work): { id: string; title: string; agent: string } {
  // The main chat's work comes without a chat id: it is the chat open in the app.
  const id = w.chat.id || app.chatId;
  const c = app.chats.find((x) => x.id === id) as { title?: string; agent?: string } | undefined;
  return { id, title: w.chat.title || c?.title || "This chat", agent: w.chat.agent || c?.agent || app.agent };
}

export interface Group {
  key: string;
  label: string;
  agent?: string;
  tool?: string;
  /** The chat's own tiles with something to see (grouped by tool: every such tile). */
  works: Work[];
  /** Its settled tiles with nothing to see: compact rows under the others. */
  plain: Work[];
  /** Grouped by chat: its helpers' tiles (subagents, tasks), shown under its own. */
  subs: Work[];
  subPlain: Work[];
  /** How many finished runs of the same thing a tile stands for (2 and up only). */
  times: Record<string, number>;
}

/** The step a call began with ("Run project in Godot"), past "Started". */
function firstStep(w: Work): string {
  return w.log.find((l) => l.step !== "Started")?.step ?? w.step;
}

/** A tile worth its picture: a frame, lines, a waveform, a request's own steps, or
 *  work still going or waiting for you. Finished work with none of these ("Done",
 *  one line of steps) shows as a compact row instead of an empty well. */
export function hasView(w: Work): boolean {
  if (w.state === "live" || w.state === "review" || w.turn) return true;
  if (w.frames.length || w.lines.length || w.peaks.length) return true;
  // A file written with no lines to show: its diff is in the focus panel.
  if (w.tool === "code") return false;
  // Steps of its own, not the words for where it stands ("Written", "Accepted").
  const words = new Set(["Started", "Written", "Done", "Done, waiting for you", ...Object.values(STATE_WORD)]);
  return w.log.filter((l) => !words.has(l.step)).length > 3;
}

/** Work grouped by chat (with its agent) or by tool, in the order it started:
 *  tiles keep their place on the canvas as they settle. Finished runs of the same
 *  thing in the same chat (the same file, the same call) fold into the newest one,
 *  counted. */
export function groups(list: Work[] = visibleWorks()): Group[] {
  const out = new Map<string, Group>();
  const kept = new Map<string, { g: Group; w: Work }>();
  const times: Record<string, number> = {};
  for (const w of [...list].sort((a, b) => a.startedAt - b.startedAt)) {
    const key = board.groupBy === "chat" ? chatOf(w).id : w.tool;
    let g = out.get(key);
    if (!g) {
      const c = chatOf(w);
      g = board.groupBy === "chat" ? { key, label: c.title, agent: c.agent, works: [], plain: [], subs: [], subPlain: [], times } : { key, label: w.tool, tool: w.tool, works: [], plain: [], subs: [], subPlain: [], times };
      out.set(key, g);
    }
    if ((w.state === "done" || w.state === "accepted" || w.state === "discarded") && !w.turn) {
      const same = `${chatOf(w).id}\n${w.tool}\n${w.sub}\n${w.target || firstStep(w)}`;
      const was = kept.get(same);
      if (was && was.g === g) {
        // One tile for them all: the newest run.
        for (const arr of [g.works, g.plain, g.subs, g.subPlain]) {
          const i = arr.indexOf(was.w);
          if (i >= 0) arr.splice(i, 1);
        }
        times[w.id] = (times[was.w.id] ?? 1) + 1;
        delete times[was.w.id];
      }
      kept.set(same, { g, w });
    }
    const sub = board.groupBy === "chat" && !!w.sub;
    const rich = hasView(w);
    (sub ? (rich ? g.subs : g.subPlain) : rich ? g.works : g.plain).push(w);
  }
  return [...out.values()];
}

export function counts() {
  let live = 0;
  let review = 0;
  for (const w of board.works) {
    if (w.state === "live") live++;
    else if (w.state === "review") review++;
  }
  return { live, review };
}

/** The tools that have work on the board, for the filter. */
export function toolsOnBoard(): string[] {
  return [...new Set(board.works.map((w) => w.tool))];
}
export function toggleTool(tool: string) {
  board.hiddenTools = board.hiddenTools.includes(tool) ? board.hiddenTools.filter((t) => t !== tool) : [...board.hiddenTools, tool];
}

/** A frame's URL: the demo's own, or the file the app wrote (a new name per revision). */
function frameUrl(e: { image?: string; path?: string }): string {
  if (e.path) {
    try {
      return convertFileSrc(e.path);
    } catch {
      return e.path;
    }
  }
  return e.image ?? "";
}

/** Apply one live event. The newest frame is the live one; older ones stay for the replay, capped. */
export function apply(e: LiveEvent) {
  if (e.kind === "todos") {
    board.todos[e.chat.id] = { items: e.items, at: e.at };
    return;
  }
  if (e.kind === "start") {
    if (workById(e.work)) return;
    board.works.push({
      id: e.work, tool: e.tool, turn: !!e.turn, sub: e.sub ?? "", chat: e.chat, target: e.target, mode: e.mode, state: "live",
      startedAt: e.at, endedAt: 0, step: "Starting", progress: -1, frames: [], lines: [], peaks: [], seconds: 0,
      log: [{ at: e.at, step: "Started" }], txId: "", files: [], message: "", fails: 0, seq: 0, settledAt: 0,
    });
    // Old decided work leaves first; live and waiting work always stays.
    while (board.works.length > MAX_WORKS) {
      const i = board.works.findIndex((w) => w.state !== "live" && w.state !== "review");
      if (i < 0) break;
      board.works.splice(i, 1);
    }
    return;
  }
  const w = workById(e.work);
  if (!w) return;
  switch (e.kind) {
    case "step":
      if (e.step !== w.step) w.log.push({ at: e.at, step: e.step });
      w.step = e.step;
      if (e.progress !== undefined) w.progress = e.progress;
      break;
    case "frame": {
      const image = frameUrl(e);
      if (!image) break;
      // A tool call shown by its steps becomes a picture once its tool sends one.
      if (w.mode === "steps") w.mode = "frame";
      w.frames.push({ image, step: e.step, at: e.at });
      // The first frame stays (the "before"); the oldest after it go.
      if (w.frames.length > MAX_FRAMES) w.frames.splice(1, w.frames.length - MAX_FRAMES);
      if (e.step && e.step !== w.step) {
        w.step = e.step;
        w.log.push({ at: e.at, step: e.step });
      }
      w.seq++;
      break;
    }
    case "diff":
      w.lines.push(...e.lines);
      if (w.lines.length > MAX_LINES) w.lines.splice(0, w.lines.length - MAX_LINES);
      w.seq++;
      break;
    case "wave":
      w.peaks = e.peaks;
      w.seconds = e.seconds;
      w.seq++;
      break;
    case "ended":
      if (w.state !== "live") break;
      w.state = "done";
      w.endedAt = e.at;
      w.progress = 1;
      // The channel's own last step ("Written", "Done") already says so.
      if (!["Done", "Written"].includes(w.log[w.log.length - 1]?.step ?? "")) w.log.push({ at: e.at, step: "Done" });
      break;
    case "done":
      // Live work, or work whose own part ended earlier, lands with its request.
      if (w.state !== "live" && !(w.state === "done" && e.transaction_id)) break;
      if (!w.endedAt || w.state === "live") w.endedAt = e.at;
      w.progress = 1;
      w.files = e.files ?? w.files;
      if (e.transaction_id) {
        w.state = "review";
        w.settledAt = Date.now();
        w.txId = e.transaction_id;
        w.step = "Done";
        w.log.push({ at: e.at, step: "Done, waiting for you" });
      } else {
        w.state = "done";
        w.step = "Done";
        if (w.log[w.log.length - 1]?.step !== "Done") w.log.push({ at: e.at, step: "Done" });
      }
      break;
    case "decided":
      settle(w.id, e.accepted, e.at);
      break;
    case "failed":
      if (w.state !== "live" && w.state !== "done") break;
      w.state = "failed";
      w.endedAt = e.at;
      w.message = e.message;
      w.fails = 1 + dropFailedTries(w);
      w.log.push({ at: e.at, step: e.message });
      break;
  }
  // A try that went through makes the failed tries before it moot.
  if (e.kind === "done" || e.kind === "ended") dropFailedTries(w);
  if (w.log.length > MAX_LOG) w.log.splice(0, w.log.length - MAX_LOG);
}

/** Retries of one thing (same chat, tool and target) fold into one tile: the earlier
 *  failed tries leave the board and their count goes to `w`, so an agent trying again
 *  and again shows one tile "failed 3 times", not a wall of red. Returns the tries
 *  dropped (with the ones they had folded in). */
function dropFailedTries(w: Work): number {
  if (w.turn) return 0;
  const chat = chatOf(w).id;
  let dropped = 0;
  for (let i = board.works.length - 1; i >= 0; i--) {
    const o = board.works[i];
    if (o === w || o.state !== "failed" || o.turn || o.tool !== w.tool || o.target !== w.target || o.sub !== w.sub || chatOf(o).id !== chat) continue;
    dropped += Math.max(1, o.fails);
    if (board.focus === o.id) board.focus = w.id;
    board.works.splice(i, 1);
  }
  return dropped;
}

/** Mark a decided piece of work (the decision itself goes through the store). */
export function settle(id: string, accepted: boolean, at = Date.now()) {
  const w = workById(id);
  if (!w || (w.state !== "review" && w.state !== "live" && w.state !== "done")) return;
  w.state = accepted ? "accepted" : "discarded";
  if (!w.endedAt) w.endedAt = at;
  w.log.push({ at, step: accepted ? "Accepted" : "Discarded" });
}

/** The change's files, for the diff sheet: the channel's, else the change record's. */
export function filesOf(w: Work): string[] {
  if (w.files.length) return w.files;
  return (txById(w.txId)?.files ?? []).map((f) => f.path);
}

// ---------- tiles in sight ----------

let lastSeen: string | null = null;
/** The tiles in sight as the canvas last said, sent again when the window shows. */
let inSight: string[] = [];
let seenTimer: ReturnType<typeof setTimeout> | null = null;
/** Tell the live channel which tiles are in sight; it sends frames only for those.
 *  Debounced while the canvas moves. */
export function reportVisible(ids: string[], remember = true) {
  if (remember) inSight = ids;
  const key = [...ids].sort().join("\n");
  if (seenTimer) clearTimeout(seenTimer);
  seenTimer = setTimeout(() => {
    if (key === lastSeen) return;
    lastSeen = key;
    invoke("live_visibility", { works: key ? key.split("\n") : [] }).catch(() => {
      /* no live channel (tests, the demo in a browser) */
    });
  }, 120);
}

// ---------- start ----------

let unlisten: UnlistenFn | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
/** Listen to the live channel and tick the clock; once, from App.svelte. A change
 *  decided anywhere (Review, the inspector) settles its tile too. */
export async function startBoard() {
  if (!ticker) {
    ticker = setInterval(() => (board.now = Date.now()), 1000);
    $effect.root(() => {
      $effect(() => {
        void data.txs;
        for (const w of board.works) {
          if (!w.txId || w.state === "live" || w.state === "failed") continue;
          const t = txById(w.txId);
          if (!t) continue;
          const next = t.state === "accepted" ? "accepted" : t.state === "rejected" || t.state === "discarded" ? "discarded" : t.state === "review" ? "review" : w.state;
          if (next === w.state) continue;
          w.state = next;
          w.log.push({ at: Date.now(), step: next === "review" ? "Back to waiting for you" : next === "accepted" ? "Accepted" : "Discarded" });
        }
      });
    });
    document.addEventListener("visibilitychange", () => {
      // A hidden window takes no frames.
      reportVisible(document.hidden ? [] : inSight, false);
    });
  }
  if (unlisten) return;
  unlisten = await listen<LiveEvent | LiveEvent[]>(LIVE_EVENT, (ev) => {
    for (const e of Array.isArray(ev.payload) ? ev.payload : [ev.payload]) apply(e);
  });
}

/** Start the demo feed: real frames saved by yard-day. Never on by default. */
export async function startDemo() {
  if (board.demo) return;
  board.demo = true;
  await startBoard();
  const { startDemoFeed } = await import("./demoFeed");
  await startDemoFeed();
}

export function whiteboardCommands(): Command[] {
  return board.demo
    ? []
    : [{ group: "Whiteboard", label: "Whiteboard: demo feed", icon: "whiteboard", run: () => { go("whiteboard"); void startDemo(); } }];
}

/** "1:05" or "12 s". */
export function elapsed(from: number, to: number): string {
  const s = Math.max(0, Math.round((to - from) / 1000));
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}:${String(s % 60).padStart(2, "0")}`;
  return `${Math.floor(m / 60)} h ${m % 60} min`;
}

export function workEnd(w: Work): number {
  return w.endedAt || board.now;
}

export function fileName(path: string): string {
  return path.split("/").pop() ?? path;
}

/** What a tile is called: a helper by its title, the request's own tile by the request,
 *  anything else by the file it makes (or its tool when it names none). */
export function workName(w: Work): string {
  if (w.sub) return w.sub;
  if (w.turn) return w.target || "This request";
  return fileName(w.target) || w.target || toolInfo(w.tool).name;
}
