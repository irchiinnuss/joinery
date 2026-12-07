// Desktop notifications: what a finished request says, and the user's two settings.
// Ported from the Godot addon (godot_addon/joinery/desktop_notify.gd): one line per
// request, said when it ends, and only while the app is in the background. The
// runtime side (when to send, throttling, clicks) lives in notifier.svelte.ts.
import type { HostEvent } from "./types";

/** review: a change to Accept or Discard; go: a to-do waiting for Go; input: a question
 *  or a stop; finished: the reply is done. */
export type NotifyKind = "review" | "go" | "input" | "finished";
/** Kinds that need the user (the "Only when you're needed" setting keeps these). */
export const NEEDS_YOU: readonly NotifyKind[] = ["review", "go", "input"];
/** One notification per kind in this time; a newer one replaces the one held back. */
export const SPACING_MS = 5000;
export const MAX_CHARS = 120;
export const POLICY_STOP = "Stopped by project policy:";

/** What one request came to, collected from its host events. */
export interface TurnFacts {
  reply?: string;
  stop?: string;
  error?: string;
  review?: boolean;
  summary?: string;
  /** The change waiting for review, for opening it from the notification. */
  txId?: string;
  /** Steps of a to-do waiting for Go. */
  go?: number;
  needsUser?: boolean;
  /** The user stopped the request: it says nothing. */
  stopped?: boolean;
  /** The chat the host says the request runs in. */
  chatId?: string;
}

/** A field's words: what isn't text says nothing (never "[object Object]"), as in the chat. */
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** Events that belong to a background job (a task, playtest, design check or variants
 *  group), not to the request in the chat: they never notify. */
export function isSideEvent(event: HostEvent): boolean {
  return ["task_id", "playtest_id", "design_id", "group_id"].some((k) => event[k] != null && event[k] !== "");
}

/** Fold one host event into `turn`. */
export function collect(turn: TurnFacts, event: HostEvent): void {
  if (isSideEvent(event)) return;
  switch (event.kind) {
    case "message_delta":
      turn.reply = event.new_message ? str(event.text) : (turn.reply ?? "") + str(event.text);
      break;
    case "message": {
      const text = str(event.text);
      if (text.startsWith(POLICY_STOP)) turn.stop = text;
      else if (event.level === "warn") turn.error = text;
      else turn.reply = text;
      break;
    }
    case "notice": {
      const text = str(event.text);
      if (text.startsWith(POLICY_STOP)) turn.stop = text;
      else if (event.level === "warn" || event.level === "error") turn.error = text;
      break;
    }
    case "turn_state": {
      const state = str(event.state);
      const reason = str(event.reason);
      if (state === "in_review" && !reason && !event.auto_accept) turn.review = true;
      else if (state === "idle" && reason === "needs_user") turn.needsUser = true;
      break;
    }
    case "file_preview":
    case "preview":
      if (!event.auto_accept && (event.kind === "file_preview" || event.transaction_id)) {
        turn.review = true;
        turn.summary = str(event.summary);
        if (event.transaction_id) turn.txId = str(event.transaction_id);
      }
      break;
    case "todo": {
      const state = str(event.state);
      if (state === "waiting" && Array.isArray(event.steps)) turn.go = event.steps.length;
      else if (state === "dropped" || state === "cancelled" || state === "going") delete turn.go;
      break;
    }
    case "chat":
      if (event.chat_id) turn.chatId = str(event.chat_id);
      break;
  }
}

/** The text's first line of words, without Markdown marks. */
export function firstLine(text: string): string {
  for (const line of text.split("\n")) {
    const plain = line.trim().replace(/^[#>\-*• ]+/, "").replaceAll("**", "").replaceAll("`", "").trim();
    if (plain) return plain;
  }
  return "";
}

/** The reply's last line when it asks something. */
export function question(text: string): string {
  const lines = text.trim().split("\n").filter((l) => l !== "");
  const last = lines.length ? firstLine(lines[lines.length - 1]) : "";
  return last.endsWith("?") ? last : "";
}

/** [kind, line] for a request that ended (`ok`) with `turn`'s facts; `elsewhere` when its
 *  chat isn't the one on screen. */
export function describe(turn: TurnFacts, ok: boolean, elsewhere = false): [NotifyKind, string] {
  const reply = firstLine(turn.reply ?? "");
  if (turn.stop !== undefined) return ["input", turn.stop];
  if (turn.review) return ["review", "Change ready for review" + (turn.summary ? `: ${turn.summary}` : "")];
  if (turn.go !== undefined) {
    const count = turn.go === 1 ? "1 step" : `${turn.go} steps`;
    return ["go", `Waiting for your Go on the to-do (${count})`];
  }
  if (turn.needsUser) return ["input", "Needs your input" + (reply ? `: ${reply}` : "")];
  if (!ok) {
    const why = turn.error !== undefined ? turn.error : reply;
    return ["input", why ? `Stopped: ${why}` : "Journeyman stopped"];
  }
  const asked = question(turn.reply ?? "");
  if (asked) return ["input", `Needs your answer: ${asked}`];
  const done = elsewhere ? "Finished in another chat" : "Finished";
  return ["finished", done + (reply ? `: ${reply}` : "")];
}

/** `text` on one line, without control characters, at most MAX_CHARS long. */
export function clean(text: string): string {
  let out = "";
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    out += code < 32 || (code >= 127 && code < 160) ? " " : ch;
  }
  const words = out.split(" ").filter(Boolean).join(" ");
  const chars = [...words];
  return chars.length <= MAX_CHARS ? words : chars.slice(0, MAX_CHARS - 1).join("") + "…";
}

/** "Journeyman — <project>". */
export function title(project: string): string {
  return clean(project ? `Journeyman — ${project}` : "Journeyman");
}

// ---------- settings (per user, in the app's local storage) ----------

export type NotifyPref = "desktop_notifications" | "desktop_notifications_input_only";
export interface NotifyPrefs {
  desktop_notifications: boolean;
  desktop_notifications_input_only: boolean;
}
const PREF_KEY = (key: NotifyPref) => `joinery.${key}`;
const DEFAULTS: NotifyPrefs = { desktop_notifications: true, desktop_notifications_input_only: false };

export function notifyPrefs(): NotifyPrefs {
  const read = (key: NotifyPref): boolean => {
    try {
      const v = localStorage.getItem(PREF_KEY(key));
      return v === null ? DEFAULTS[key] : v === "true";
    } catch {
      return DEFAULTS[key];
    }
  };
  return { desktop_notifications: read("desktop_notifications"), desktop_notifications_input_only: read("desktop_notifications_input_only") };
}

export function setNotifyPref(key: NotifyPref, on: boolean): void {
  try {
    localStorage.setItem(PREF_KEY(key), on ? "true" : "false");
  } catch {
    /* a convenience only */
  }
}

/** Whether the settings let a notification of `kind` go out. */
export function allowed(kind: NotifyKind, prefs: NotifyPrefs = notifyPrefs()): boolean {
  return prefs.desktop_notifications && (!prefs.desktop_notifications_input_only || NEEDS_YOU.includes(kind));
}
