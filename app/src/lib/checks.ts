// What a change's Checks section says, grouped by meaning rather than by where each
// line came from: the reviewer's verdict on one line, then what needs the user's eye,
// the agent's assumptions, the reviewer's notes, and how the change was kept.
// The same sentence from two sources (a guess the auto-accept notes repeat as
// "Guessed: ...") shows once.
import { sameText } from "./sameText";
import type { Transaction } from "./types";

export type CheckGroupId = "eye" | "assume" | "note" | "kept";

export interface CheckItem {
  text: string;
  /** A short lead naming what kind of line it is ("Not as asked"), shown before the text. */
  lead?: string;
}

export interface CheckGroup {
  id: CheckGroupId;
  title: string;
  items: CheckItem[];
}

export interface ReviewSummary {
  /** warn: the review didn't finish; ok: reviewed, with something to say; skipped: not reviewed. */
  tone: "warn" | "ok" | "skipped";
  text: string;
}

export interface ChecksModel {
  summary?: ReviewSummary;
  groups: CheckGroup[];
}

const TITLES: Record<CheckGroupId, string> = {
  eye: "Needs your eye",
  assume: "Assumptions",
  note: "Notes",
  kept: "How it was kept",
};

/** The prefixes the auto-accept notes put on a line (joinery/auto_accept.py). */
const PREFIX = /^\s*(guessed|warning|note|not as asked|kept automatically|blocking note|blocking)\s*[:\-–—]\s*/i;

/** A line as compared for duplicates: no source prefix, case, spacing or closing stop. */
export function normalise(text: string): string {
  return text.replace(PREFIX, "").replace(/\s+/g, " ").trim().replace(/[.。]+$/, "").toLowerCase();
}

const strip = (text: string) => text.replace(PREFIX, "").trim();

export const KEPT_AUTOMATICALLY = "Accepted automatically: this project keeps changes without asking.";

function reviewSummary(tx: Transaction): ReviewSummary | undefined {
  const status = (tx.reviewer?.status ?? "").toLowerCase();
  const message = tx.reviewer?.message?.trim() ?? "";
  if (!status && !message) return undefined;
  if (/timeout|fail|error|crash/.test(status)) return { tone: "warn", text: message || "The reviewer didn't finish, so this opened without its notes." };
  if (status === "skipped") return { tone: "skipped", text: message || "Not reviewed: the reviewer was skipped." };
  // "reviewed" says nothing the notes below don't; only a message adds to it.
  return message ? { tone: "ok", text: message } : undefined;
}

/** `shown`: text the panel already shows above the checks (the change's title, the
 *  request); a check that only repeats it is left out. */
export function checksModel(tx: Transaction | undefined, shown: (string | undefined)[] = []): ChecksModel {
  if (!tx) return { groups: [] };
  const seen = new Set<string>(shown.filter(Boolean).map((s) => normalise(s!)));
  const groups: Record<CheckGroupId, CheckItem[]> = { eye: [], assume: [], note: [], kept: [] };
  const add = (id: CheckGroupId, raw: string | undefined, lead?: string) => {
    const text = strip(raw ?? "");
    const key = normalise(text);
    if (!key || seen.has(key) || shown.some((s) => sameText(s, text))) return;
    seen.add(key);
    groups[id].push(lead ? { text, lead } : { text });
  };

  let summary = reviewSummary(tx);
  if (summary && summary.tone === "ok" && shown.some((s) => sameText(s, summary!.text))) summary = undefined;
  if (summary) seen.add(normalise(summary.text));

  // What needs the user's eye comes first, so a later duplicate stays there.
  for (const n of tx.not_as_asked ?? []) add("eye", n, "Not as asked");
  for (const n of tx.review_notes ?? []) if (n.severity === "block") add("eye", n.text, "Blocking");
  for (const n of tx.review_notes ?? []) if (n.severity === "warn") add("eye", n.text);
  for (const n of tx.auto_notes ?? []) if (/^\s*warning\s*:/i.test(n)) add("eye", n);
  // A note that already says the checks didn't run covers the unchecked flag.
  if (tx.unchecked && !groups.eye.some((i) => /checks? (did not|didn't) run|before its checks ran/i.test(i.text))) add("eye", "Joinery's checks didn't run on it.");
  if (tx.unplayed) add("eye", "Not played since it changed the game.");

  for (const n of tx.guessed ?? []) add("assume", n);
  for (const n of tx.auto_notes ?? []) if (/^\s*guessed\s*:/i.test(n)) add("assume", n);

  for (const n of tx.review_notes ?? []) if (n.severity !== "block" && n.severity !== "warn") add("note", n.text);
  for (const n of tx.auto_notes ?? []) if (/^\s*note\s*:/i.test(n)) add("note", n);

  if (tx.auto_accepted) add("kept", KEPT_AUTOMATICALLY);
  for (const n of tx.auto_notes ?? []) add("kept", n);

  return {
    summary,
    groups: (Object.keys(groups) as CheckGroupId[])
      .filter((id) => groups[id].length)
      .map((id) => ({ id, title: TITLES[id], items: groups[id] })),
  };
}
