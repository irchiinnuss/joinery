// The Whiteboard's state: every piece of work the live channel has reported,
// grouping, filter, focus and replay, and which tiles are in sight (reported to
// the Rust side, which sends frames only for those).
// Read-only: nothing here talks back to a tool.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import type { Command } from "../components/Palette.svelte";
import { app, data, go, txById } from "../lib/store.svelte";
import type { GroupBy, LiveEvent, Show, Work } from "./types";

export const LIVE_EVENT = "live://work";
/** Frames a piece of work keeps for its replay, as a change keeps for its review (ADR 0096). */
export const MAX_FRAMES = 48;
const MAX_LOG = 200;
const MAX_LINES = 400;
/** Decided work leaves the board once there are more than this many pieces. */
const MAX_WORKS = 64;

export const board = $state({
  groupBy: "chat" as GroupBy,
  show: "all" as Show,
  /** Tools filtered out (empty: every tool shows). */
  hiddenTools: [] as string[],
  works: [] as Work[],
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

export function visibleWorks(): Work[] {
  return board.works.filter(
    (w) =>
      !board.hiddenTools.includes(w.tool) &&
      (board.show === "all" || (board.show === "live" ? w.state === "live" : w.state === "review")),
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
  works: Work[];
}

/** Work grouped by chat (with its agent) or by tool, in the order it started:
 *  tiles keep their place on the canvas as they settle. */
export function groups(list: Work[] = visibleWorks()): Group[] {
  const out = new Map<string, Group>();
  for (const w of [...list].sort((a, b) => a.startedAt - b.startedAt)) {
    const key = board.groupBy === "chat" ? w.chat.id : w.tool;
    let g = out.get(key);
    if (!g) {
      const c = chatOf(w);
      g = board.groupBy === "chat" ? { key, label: c.title, agent: c.agent, works: [] } : { key, label: w.tool, tool: w.tool, works: [] };
      out.set(key, g);
    }
    g.works.push(w);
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
  if (e.kind === "start") {
    if (workById(e.work)) return;
    board.works.push({
      id: e.work, tool: e.tool, chat: e.chat, target: e.target, mode: e.mode, state: "live",
      startedAt: e.at, endedAt: 0, step: "Starting", progress: -1, frames: [], lines: [], peaks: [], seconds: 0,
      log: [{ at: e.at, step: "Started" }], txId: "", files: [], message: "", seq: 0, settledAt: 0,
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
    case "done":
      if (w.state !== "live") break;
      w.state = e.transaction_id ? "review" : "accepted";
      w.endedAt = e.at;
      w.settledAt = Date.now();
      w.txId = e.transaction_id;
      w.files = e.files ?? [];
      w.progress = 1;
      w.step = "Done";
      w.log.push({ at: e.at, step: e.transaction_id ? "Done, waiting for you" : "Done" });
      break;
    case "decided":
      settle(w.id, e.accepted, e.at);
      break;
    case "failed":
      w.state = "failed";
      w.endedAt = e.at;
      w.message = e.message;
      w.log.push({ at: e.at, step: e.message });
      break;
  }
  if (w.log.length > MAX_LOG) w.log.splice(0, w.log.length - MAX_LOG);
}

/** Mark a decided piece of work (the decision itself goes through the store). */
export function settle(id: string, accepted: boolean, at = Date.now()) {
  const w = workById(id);
  if (!w || (w.state !== "review" && w.state !== "live")) return;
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
