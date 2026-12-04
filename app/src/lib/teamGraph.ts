// The Team tab's branch-line graph (ADR 0100, design/collab version A): rows in
// sections, newest on top, and lanes assigned top to bottom. Pure functions, no
// Svelte, so the layout is unit-tested on its own (tests/e2e/team-graph.spec.ts).

export type Where = "incoming" | "local" | "base" | "branch" | "waiting";

export interface GraphCommit {
  commit: string;
  parents: string[];
  title: string;
  author: string;
  email: string;
  time: number;
  refs: string[];
  files: string[];
  more_files?: number;
  tools: string[];
  change?: string;
  joinery?: boolean;
  where: Where;
  branch: string;
}

export type SectionId = "incoming" | "waiting" | "local" | "review" | "working" | "base";

export interface Section {
  id: SectionId;
  label: string;
  /** Distinct things in it (commits, or branches for review and working). */
  count: number;
  rows: GraphCommit[];
}

/** Lay the rows into sections: what isn't pulled yet, what waits for you, what
 *  isn't pushed, branches shared for review, other branches, then the history. */
export function sections(graph: GraphCommit[], opts: { reviewed: string[]; waiting?: GraphCommit[]; historyLabel?: string }): Section[] {
  const reviewed = new Set(opts.reviewed);
  const pick = (f: (c: GraphCommit) => boolean) => graph.filter(f);
  const incoming = pick((c) => c.where === "incoming");
  const local = pick((c) => c.where === "local");
  const review = pick((c) => c.where === "branch" && reviewed.has(c.branch));
  const working = pick((c) => c.where === "branch" && !reviewed.has(c.branch));
  const base = pick((c) => c.where === "base");
  const branches = (rows: GraphCommit[]) => new Set(rows.map((r) => r.branch)).size;
  // Each branch's commits stay together, newest branch first.
  const grouped = (rows: GraphCommit[]) => {
    const order: string[] = [];
    for (const r of rows) if (!order.includes(r.branch)) order.push(r.branch);
    return order.flatMap((b) => rows.filter((r) => r.branch === b));
  };
  const out: Section[] = [
    { id: "incoming", label: "On origin, not here yet", count: incoming.length, rows: incoming },
    { id: "waiting", label: "Waiting for you", count: opts.waiting?.length ?? 0, rows: opts.waiting ?? [] },
    { id: "local", label: "Only on this computer", count: local.length, rows: local },
    { id: "review", label: "Shared for review", count: branches(review), rows: grouped(review) },
    { id: "working", label: "Working on", count: branches(working), rows: grouped(working) },
    { id: "base", label: opts.historyLabel ?? "On origin", count: base.length, rows: base },
  ];
  return out.filter((s) => s.rows.length);
}

export interface Edge {
  /** Row index of the child (the edge starts at its node). */
  from: number;
  /** Row index of the parent, or -1 when the parent is past the last row. */
  to: number;
  /** Lane of the child's node, the lane the edge runs down, the parent's lane. */
  fromLane: number;
  lane: number;
  toLane: number;
  /** A teammate's commit not pulled yet: drawn dashed. */
  dashed: boolean;
  /** On a branch shared for your review: the brass lane. */
  shared: boolean;
}

export interface Layout {
  /** Each row's lane. */
  lanes: number[];
  edges: Edge[];
  /** Lanes used. */
  width: number;
}

/** Assign lanes to `rows` (in shown order, children above parents): a commit takes
 *  the lane already waiting for it (the leftmost when several converge), or the first
 *  free one; its first parent continues its lane, other parents fork into new ones. */
export function layout(rows: GraphCommit[], shared: (c: GraphCommit) => boolean = () => false): Layout {
  const index = new Map(rows.map((r, i) => [r.commit, i]));
  const active: (string | null)[] = [];
  const lanes: number[] = [];
  const open: { from: number; lane: number; parent: string }[] = [];
  let width = 0;
  const free = (not = -1) => {
    for (let k = 0; k < active.length; k++) if (active[k] === null && k !== not) return k;
    active.push(null);
    return active.length - 1;
  };
  rows.forEach((row, i) => {
    const waiting = active.flatMap((c, k) => (c === row.commit ? [k] : []));
    const lane = waiting.length ? waiting[0] : free();
    for (const k of waiting) active[k] = null;
    lanes[i] = lane;
    row.parents.forEach((p, n) => {
      const j = index.get(p);
      // A parent shown above its child (never in a well-ordered feed) gets no edge.
      if (j !== undefined && j <= i) return;
      const k = n === 0 ? lane : free(lane);
      if (j !== undefined) active[k] = p;
      open.push({ from: i, lane: k, parent: p });
    });
    width = Math.max(width, active.length, lane + 1);
  });
  const edges: Edge[] = open.map(({ from, lane, parent }) => {
    const to = index.get(parent) ?? -1;
    const child = rows[from];
    return {
      from,
      to,
      fromLane: lanes[from],
      lane,
      toLane: to >= 0 ? lanes[to] : lane,
      dashed: child.where === "incoming" || child.where === "waiting",
      shared: shared(child),
    };
  });
  return { lanes, edges, width: Math.max(1, width) };
}

/** An SVG path for an edge: out of the child's lane, down its own lane, into the parent's. */
export function edgePath(e: Edge, y: (row: number) => number, x: (lane: number) => number, bottom: number, bend = 12): string {
  const y1 = y(e.from);
  const y2 = e.to >= 0 ? y(e.to) : bottom;
  const [x1, x2, x3] = [x(e.fromLane), x(e.lane), x(e.toLane)];
  let d = `M${x1},${y1}`;
  let top = y1;
  if (x1 !== x2) {
    d += ` C${x1},${y1 + bend} ${x2},${y1 + bend / 2} ${x2},${y1 + bend * 1.5}`;
    top = y1 + bend * 1.5;
  }
  if (x2 !== x3 && e.to >= 0) {
    const turn = Math.max(top, y2 - bend * 1.5);
    d += ` L${x2},${turn} C${x2},${turn + bend} ${x3},${y2 - bend / 2} ${x3},${y2}`;
  } else d += ` L${x2},${y2}`;
  return d;
}

/** The tools a commit used: its Joinery-Tools trailer, else guessed from its files. */
const BY_EXT: Record<string, string> = {
  blend: "blender", glb: "blender", gltf: "blender", kra: "krita", png: "krita", ptex: "material-maker",
  scd: "supercollider", wav: "audio", ogg: "audio", tscn: "godot", tres: "godot", gd: "code", cs: "code", gdshader: "code",
};
export function toolsOf(c: GraphCommit): string[] {
  const named = c.tools.length ? c.tools : c.files.map((f) => BY_EXT[f.split(".").pop()?.toLowerCase() ?? ""]).filter(Boolean);
  return [...new Set(named)].slice(0, 3);
}

/** "12:52" today, "Yesterday", "2 days ago" (the feed's time column). */
export function feedTime(t: number, now: number): string {
  const day = (s: number) => Math.floor(s / 86400);
  const d = day(now) - day(t);
  if (d <= 0) return new Date(t * 1000).toISOString().slice(11, 16);
  if (d === 1) return "Yesterday";
  return `${d} days ago`;
}

/** "12 min ago" for presence: as fresh as the last push, never "online". */
export function ago(t: number, now: number): string {
  const s = Math.max(0, now - t);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 2 * 86400) return "Yesterday";
  return `${Math.floor(s / 86400)} days ago`;
}

/** A person's colour: you, Journeyman, or one of three teammate colours by email. */
export function avatarColour(email: string, me: string): string {
  if (email.toLowerCase() === me.toLowerCase()) return "var(--avatar-me)";
  if (email === "journeyman") return "var(--avatar-jm)";
  let h = 0;
  for (const ch of email.toLowerCase()) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return ["#7e5a93", "#3f6a93", "#94573a"][h % 3];
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] || name;
