// The Timeline's numbers, all from data the app already has: the timeline
// (`joinery timeline list`), the change history (`joinery transactions list`,
// accepted, discarded and reverted), which chat each change came from, and the
// asset listing (joinery.lock tools and origins). Pure functions, no state.
import type { Asset, Timeline, Transaction } from "./types";

export type ChangeState = "accepted" | "discarded" | "reverted";
export type Range = "7d" | "30d" | "all";
export const RANGES: Range[] = ["7d", "30d", "all"];
export const RANGE_LABEL: Record<Range, string> = { "7d": "7 days", "30d": "30 days", all: "All" };

/** One change on the Timeline: a decided change, or a timeline entry with no change record. */
export interface TlChange {
  key: string;
  /** The change record's id, when there is one (select() opens it in the inspector). */
  txId: string;
  commit: string;
  short: string;
  title: string;
  state: ChangeState;
  /** When it was decided (or committed), in seconds. */
  time: number;
  tools: string[];
  files: number;
  /** The files listed with the change (the CLI lists the first 20-40). */
  paths: { path: string; change: string }[];
  unplayed: boolean;
  teammate: boolean;
  author: string;
  chatId: string;
  chatTitle: string;
}

const DAY = 86400;

/** Tool ids as the user knows them: Joinery's authoring servers fold into their tool. */
const TOOL_ALIAS: Record<string, string> = { "blender-ops": "blender", materialmaker: "material-maker", "joinery-blender-ops": "blender" };
/** Servers that only operate tools already named beside them. */
const TOOL_HIDDEN = new Set(["paint", "sound", "joinery-paint", "joinery-sound"]);
/** A change with no tools recorded: the tools its files belong to, by extension. */
const EXT_TOOL: Record<string, string> = {
  blend: "blender", glb: "blender", gltf: "blender",
  gd: "godot", tscn: "godot", tres: "godot",
  kra: "krita", ptex: "material-maker", scd: "supercollider", fxp: "surge-xt", aup3: "audacity",
};

export function changeTools(tx: Pick<Transaction, "tools" | "files">): string[] {
  const named = tx.tools.map((t) => TOOL_ALIAS[t] ?? t).filter((t) => !TOOL_HIDDEN.has(t));
  const tools = named.length ? named : (tx.files ?? []).map((f) => EXT_TOOL[f.path.split(".").pop()?.toLowerCase() ?? ""]).filter(Boolean);
  return [...new Set(tools)];
}

function stateOf(tx: Transaction): ChangeState | null {
  if (tx.state === "accepted") return "accepted";
  if (tx.state === "rejected") return "discarded";
  if (tx.state === "reverted") return "reverted";
  return null; // waiting, being made or failed: not history yet
}

type History = { state?: string; commit?: string }[];

/** Decided changes and the timeline's entries as one list, newest first. A
 *  timeline entry that a change made (or reverted) folds into that change. */
export function buildChanges(timeline: Timeline | null, txs: Transaction[], asks: Record<string, { chatId: string; chatTitle: string }> = {}): TlChange[] {
  const entries = timeline?.state === "ready" ? timeline.entries : [];
  const byCommit = new Map(entries.map((e) => [e.commit, e]));
  const claimed = new Set<string>();
  const out: TlChange[] = [];
  for (const tx of txs) {
    const state = stateOf(tx);
    if (!state) continue;
    const history = ((tx as unknown as { history?: History }).history ?? []).filter((h) => h.commit);
    for (const h of history) claimed.add(h.commit!);
    const made = [...history].reverse().find((h) => h.state === "accepted");
    const entry = made ? byCommit.get(made.commit!) : undefined;
    const ask = asks[tx.id];
    out.push({
      key: tx.id,
      txId: tx.id,
      commit: entry?.commit ?? made?.commit ?? "",
      short: entry?.short ?? made?.commit?.slice(0, 7) ?? "",
      title: tx.summary || entry?.subject || tx.id.slice(0, 7),
      state,
      time: tx.decided ?? tx.created,
      tools: changeTools(tx),
      files: tx.file_count ?? tx.files?.length ?? 0,
      paths: tx.files ?? [],
      unplayed: !!entry?.unplayed,
      teammate: !!entry?.teammate,
      author: entry?.author ?? "",
      chatId: ask?.chatId ?? "",
      chatTitle: ask?.chatTitle ?? "",
    });
  }
  for (const e of entries) {
    if (claimed.has(e.commit) || (e as unknown as { reverted_change?: string }).reverted_change) continue;
    out.push({
      key: e.commit, txId: "", commit: e.commit, short: e.short, title: e.subject, state: "accepted", time: e.time,
      tools: [], files: e.files, paths: [], unplayed: !!e.unplayed, teammate: !!e.teammate, author: e.author, chatId: "", chatTitle: "",
    });
  }
  return out.sort((a, b) => b.time - a.time);
}

/** Midnight (local) of the day `t` (seconds) falls in, in seconds. */
export function dayStart(t: number): number {
  const d = new Date(t * 1000);
  d.setHours(0, 0, 0, 0);
  return d.getTime() / 1000;
}

/** The first second the range covers: whole days, today included. */
export function rangeStart(range: Range, now: number, changes: TlChange[]): number {
  if (range === "all") return changes.length ? dayStart(Math.min(...changes.map((c) => c.time))) : dayStart(now);
  return dayStart(now) - ((range === "7d" ? 7 : 30) - 1) * DAY;
}

export function inRange(changes: TlChange[], range: Range, now: number): TlChange[] {
  const from = rangeStart(range, now, changes);
  return changes.filter((c) => c.time >= from);
}

export interface Group {
  label: string;
  items: TlChange[];
}

/** Today / Yesterday / This week / Earlier, empty groups left out. */
export function groupByPeriod(changes: TlChange[], now: number): Group[] {
  const today = dayStart(now);
  const groups: Group[] = [
    { label: "Today", items: [] },
    { label: "Yesterday", items: [] },
    { label: "This week", items: [] },
    { label: "Earlier", items: [] },
  ];
  for (const c of changes) {
    const i = c.time >= today ? 0 : c.time >= today - DAY ? 1 : c.time >= today - 6 * DAY ? 2 : 3;
    groups[i].items.push(c);
  }
  return groups.filter((g) => g.items.length);
}

export interface Share {
  key: string;
  count: number;
  /** Changes this one was part of (tools) or extra detail (areas: changes touching it). */
  changes: number;
}

export interface Totals {
  accepted: number;
  discarded: number;
  reverted: number;
  decided: number;
  /** Files changed by accepted changes. */
  files: number;
  /** Accepted changes per tool, most first. */
  tools: Share[];
  /** Files changed per top-level folder (game/, art/, audio/…), most first. */
  areas: Share[];
  /** Assets in joinery.lock whose files an accepted change created, per tool. */
  assetsMade: Share[];
  assetsMadeTotal: number;
}

const byCount = (a: Share, b: Share) => b.count - a.count || a.key.localeCompare(b.key);

export function totals(changes: TlChange[], assets: Asset[] = []): Totals {
  const accepted = changes.filter((c) => c.state === "accepted");
  const t: Totals = {
    accepted: accepted.length,
    discarded: changes.filter((c) => c.state === "discarded").length,
    reverted: changes.filter((c) => c.state === "reverted").length,
    decided: changes.length,
    files: accepted.reduce((n, c) => n + c.files, 0),
    tools: [],
    areas: [],
    assetsMade: [],
    assetsMadeTotal: 0,
  };
  const tools = new Map<string, Share>();
  const areas = new Map<string, Share>();
  const created = new Set<string>();
  for (const c of accepted) {
    for (const tool of c.tools) {
      const s = tools.get(tool) ?? { key: tool, count: 0, changes: 0 };
      s.count++;
      s.changes++;
      tools.set(tool, s);
    }
    const touched = new Set<string>();
    for (const f of c.paths) {
      const area = areaOf(f.path);
      if (!area) continue;
      const s = areas.get(area) ?? { key: area, count: 0, changes: 0 };
      s.count++;
      if (!touched.has(area)) s.changes++;
      touched.add(area);
      areas.set(area, s);
      if (f.change === "created") created.add(f.path);
    }
  }
  const made = new Map<string, Share>();
  for (const a of assets) {
    if (a.part_of) continue;
    if (![a.path, ...(a.sources ?? [])].some((p) => created.has(p))) continue;
    const s = made.get(a.tool) ?? { key: a.tool, count: 0, changes: 0 };
    s.count++;
    made.set(a.tool, s);
    t.assetsMadeTotal++;
  }
  t.tools = [...tools.values()].sort(byCount);
  t.areas = [...areas.values()].sort(byCount);
  t.assetsMade = [...made.values()].sort(byCount);
  return t;
}

/** The top-level project folder a path is in ("art/"), "project root" for a file at the
 *  top, or "" for a path that names no real folder: a `res://` or `user://` URL kept as
 *  a path ("res:/…"), an absolute or empty path, or "." and "..". */
export function areaOf(path: string): string {
  if (!path || path.startsWith("/") || /^[a-z]+:/i.test(path)) return "";
  if (!path.includes("/")) return "project root";
  const top = path.split("/")[0];
  return !top || top === "." || top === ".." || top.endsWith(":") ? "" : top + "/";
}

/** The first `n` shares, the rest folded into one "Other" (kept only when it has any). */
export function topShares(rows: Share[], n: number): Share[] {
  if (rows.length <= n) return rows;
  const rest = rows.slice(n - 1);
  return [...rows.slice(0, n - 1), { key: OTHER, count: rest.reduce((a, r) => a + r.count, 0), changes: rest.reduce((a, r) => a + r.changes, 0) }];
}
/** The key of the folded share. */
export const OTHER = "__other__";

/** The project's assets by tool and origin (joinery.lock), items only. */
export function assetOrigins(assets: Asset[]): { tools: Share[]; origins: Share[]; total: number } {
  const items = assets.filter((a) => !a.part_of);
  const count = (key: (a: Asset) => string) => {
    const m = new Map<string, Share>();
    for (const a of items) {
      const k = key(a) || "unknown";
      const s = m.get(k) ?? { key: k, count: 0, changes: 0 };
      s.count++;
      m.set(k, s);
    }
    return [...m.values()].sort(byCount);
  };
  return { tools: count((a) => a.tool), origins: count((a) => a.origin), total: items.length };
}

export interface Day {
  /** Midnight of the day, seconds. */
  day: number;
  accepted: number;
  discarded: number;
  reverted: number;
}

/** One entry per day of the range, oldest first. */
export function series(changes: TlChange[], range: Range, now: number, all: TlChange[] = changes): Day[] {
  const from = rangeStart(range, now, all);
  const to = dayStart(now);
  const days: Day[] = [];
  const index = new Map<number, Day>();
  for (let d = from; d <= to; d = dayStart(d + DAY + 3600)) {
    const day: Day = { day: d, accepted: 0, discarded: 0, reverted: 0 };
    days.push(day);
    index.set(d, day);
  }
  for (const c of changes) {
    const day = index.get(dayStart(c.time));
    if (day) day[c.state]++;
  }
  return days;
}

export const STATE_WORD: Record<ChangeState, string> = { accepted: "Accepted", discarded: "Discarded", reverted: "Reverted" };

export function shortDate(t: number): string {
  return new Date(t * 1000).toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function dayTitle(t: number): string {
  return new Date(t * 1000).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
}
