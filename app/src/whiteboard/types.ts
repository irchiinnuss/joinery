// The Whiteboard: what the live channel sends and what a tile holds.
// The channel is `live://work`: the Rust side (src-tauri/src/live.rs) multiplexes
// every chat host's work into it, frames downscaled to 512 px, at most 2 a second
// per tile and 12 in all, the newest winning, and none for tiles out of sight
// (docs-rs/whiteboard.md). ⌘K "Whiteboard: demo feed" emits the same events.

/** How a piece of work shows itself: a picture from the tool, a file being written,
 *  sound, or (no picture yet, or none to show) the steps it is taking. A "steps" tile
 *  turns into a "frame" one when its tool sends a frame. */
export type LiveMode = "frame" | "diff" | "wave" | "steps";
/** `done`: its own part finished while the request goes on (or it made no change):
 *  no spinner, no progress bar, nothing to decide yet. `review`: the change waits for you. */
export type WorkState = "live" | "done" | "review" | "accepted" | "discarded" | "failed";

/** One item of a chat's plan: the agent's own to-do list, or Joinery's to-do steps. */
export interface TodoItem {
  text: string;
  /** "" not started, "started", "done" or "skipped". */
  state: string;
}

export interface ChatRef {
  id: string;
  /** Filled from the chat list when the channel leaves them out. */
  title?: string;
  agent?: string;
}

/** One event on `live://work`. `work` keys a piece of work across hosts and chats.
 *  Times are Unix milliseconds. */
export type LiveEvent =
  /** `turn`: the request's own tile (what the agent is doing, step by step). `sub`: a
   *  helper's tile (a subagent, or a task the request started), titled by it. */
  | { kind: "start"; work: string; tool: string; chat: ChatRef; target: string; mode: LiveMode; at: number; turn?: boolean; sub?: string }
  | { kind: "step"; work: string; step: string; progress?: number; at: number }
  /** A frame: `image` is a URL (the demo), `path` a file the app wrote (`rev` counts them). */
  | { kind: "frame"; work: string; image?: string; path?: string; rev?: number; step: string; at: number }
  | { kind: "diff"; work: string; lines: string[]; at: number }
  | { kind: "wave"; work: string; peaks: number[]; seconds: number; at: number }
  /** The piece's own part finished; the request it belongs to goes on. */
  | { kind: "ended"; work: string; at: number }
  /** The request ended: with a change, it waits for you; without, it is just done. */
  | { kind: "done"; work: string; transaction_id: string; files?: string[]; at: number }
  /** A chat's plan as it stands (the whole list each time). */
  | { kind: "todos"; chat: ChatRef; items: TodoItem[]; at: number }
  | { kind: "failed"; work: string; message: string; at: number }
  /** The change was accepted or discarded (from Review, or here). */
  | { kind: "decided"; work: string; accepted: boolean; at: number };

export interface Frame {
  image: string;
  step: string;
  at: number;
}

export interface LogLine {
  at: number;
  step: string;
}

export interface Work {
  id: string;
  tool: string;
  /** The request's own tile (its steps), not a piece made in a tool. */
  turn: boolean;
  /** A helper's title when this is a helper's tile (a subagent or a task); "" otherwise. */
  sub: string;
  chat: ChatRef;
  target: string;
  mode: LiveMode;
  state: WorkState;
  startedAt: number;
  endedAt: number;
  step: string;
  /** 0–1 when the tool says how far it is; -1 when it doesn't. */
  progress: number;
  /** Frames kept for the replay (48 at most, as a change keeps for its review); the last is the live one. */
  frames: Frame[];
  /** Lines written so far (diff mode). */
  lines: string[];
  /** Waveform peaks rendered so far (wave mode), and the sound's full length. */
  peaks: number[];
  seconds: number;
  log: LogLine[];
  txId: string;
  files: string[];
  message: string;
  /** How many tries of the same thing in the same chat failed (this one and the ones
   *  folded into it); 0 while it hasn't failed. */
  fails: number;
  /** Bumped on every new frame, line or peak: the tile pulses on it. */
  seq: number;
  /** Set when the work settles into review, for the settle animation. */
  settledAt: number;
}

export type GroupBy = "chat" | "tool";
export type Show = "all" | "live" | "review";
