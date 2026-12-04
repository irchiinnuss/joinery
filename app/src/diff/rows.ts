// What the text diff draws: rows folded into hunks with "expand" gaps, in
// unified or split form, and each line's syntax tokens cut at its changed words.
import { highlight, type Token } from "../preview/kinds";
import type { Row, TextDiff } from "./api";

/** A row (unified), a pair of rows (split; -1 is an empty side), or a folded gap of unchanged rows. */
export type Item =
  | { t: "row"; i: number }
  | { t: "pair"; l: number; r: number }
  | { t: "gap"; from: number; to: number };

/** Row ranges shown: the hunks, plus every gap the user expanded. */
function shown(diff: TextDiff, expanded: ReadonlySet<number>): [number, number][] {
  const n = diff.rows.length;
  const out: [number, number][] = [];
  const add = (s: number, e: number) => {
    if (e <= s) return;
    const last = out[out.length - 1];
    if (last && last[1] >= s) last[1] = Math.max(last[1], e);
    else out.push([s, e]);
  };
  let at = 0;
  for (const [s, e] of diff.hunks) {
    if (s > at && expanded.has(at)) add(at, s);
    add(s, e);
    at = e;
  }
  if (at < n && expanded.has(at)) add(at, n);
  return out;
}

/** The items drawn, top to bottom. A gap is keyed by its first row, which stays put as others expand. */
export function items(diff: TextDiff, mode: "unified" | "split", expanded: ReadonlySet<number>): Item[] {
  const rows = diff.rows;
  const out: Item[] = [];
  let at = 0;
  const gap = (s: number, e: number) => {
    if (e > s) out.push({ t: "gap", from: s, to: e });
  };
  for (const [s, e] of shown(diff, expanded)) {
    gap(at, s);
    if (mode === "unified") for (let i = s; i < e; i++) out.push({ t: "row", i });
    else pairs(rows, s, e, out);
    at = e;
  }
  gap(at, rows.length);
  return out;
}

/** Split rows: same lines side by side; each run of removed lines beside the added lines after it. */
function pairs(rows: Row[], s: number, e: number, out: Item[]) {
  let i = s;
  while (i < e) {
    if (rows[i].k === "c") {
      out.push({ t: "pair", l: i, r: i });
      i++;
      continue;
    }
    const dels: number[] = [];
    const adds: number[] = [];
    while (i < e && rows[i].k === "d") dels.push(i++);
    while (i < e && rows[i].k === "a") adds.push(i++);
    for (let j = 0; j < Math.max(dels.length, adds.length); j++) out.push({ t: "pair", l: dels[j] ?? -1, r: adds[j] ?? -1 });
  }
}

/** All gaps' keys, for "Expand all". */
export function allGaps(diff: TextDiff): number[] {
  const keys = [0];
  for (const [, e] of diff.hunks) keys.push(e);
  return keys;
}

export interface Seg { t: string; c: string; w: boolean }

/** A line's syntax tokens, cut where its changed word ranges start and end. */
export function segments(row: Row, path: string): Seg[] {
  const toks: Token[] = highlight(row.s, path)[0] ?? [];
  const ranges = row.w ?? [];
  if (!ranges.length) return toks.map((t) => ({ t: t.t, c: t.c, w: false }));
  const out: Seg[] = [];
  let pos = 0;
  let r = 0;
  for (const tok of toks) {
    let start = 0;
    const end = tok.t.length;
    while (start < end) {
      const abs = pos + start;
      while (r < ranges.length && ranges[r][1] <= abs) r++;
      const inWord = r < ranges.length && ranges[r][0] <= abs;
      const stop = r < ranges.length ? (inWord ? ranges[r][1] : ranges[r][0]) - pos : end;
      const cut = Math.min(end, Math.max(start + 1, stop));
      out.push({ t: tok.t.slice(start, cut), c: tok.c, w: inWord });
      start = cut;
    }
    pos += end;
  }
  return out;
}
