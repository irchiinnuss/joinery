// Ideas for a new chat: short requests the user can click to write in the message box.
// Never sent by themselves. Sources, in this order:
//   1. the chat host's `suggestions` event (bridge/stdio.py game_suggestions, the same
//      offers the editor sidebar shows one at a time: godot_addon/joinery/sidebar_suggestions.gd);
//   2. the brief and its open features (src-tauri/src/ideas.rs: `joinery brief --json`,
//      `joinery brief --status --json`);
//   3. recent discarded changes and ones that came out not as asked (data.txs);
//   4. assets missing for the game (src-tauri/src/ideas.rs: `joinery sound-pass --json`);
//   and, when those run short, the sidebar's starting requests (sidebar_start.gd NOTHING, SCENE).
import * as api from "./api";
import { app, data } from "./store.svelte";
import type { Transaction } from "./types";

export type IdeaSource = "host" | "brief" | "retry" | "assets" | "start";
export interface Idea {
  /** The short, verb-first line shown. */
  text: string;
  /** What fills the message box. */
  prompt: string;
  /** The tool that would do the work (a ToolGlyph id). */
  tool: string;
  source: IdeaSource;
}

/** How many ideas the line above the composer shows at once. */
export const PAGE = 4;

// ---------- sources ----------

/** Two lines of a chip (NewChatIdeas.svelte) read whole. */
const LABEL = 88;
/** `text` cut to a short line at a word, with an ellipsis. */
export function label(text: string): string {
  const t = text.trim().replace(/\.$/, "");
  if (t.length <= LABEL) return t;
  const cut = t.slice(0, LABEL);
  const at = cut.lastIndexOf(" ");
  return `${(at > 0 ? cut.slice(0, at) : cut).replace(/[,;:]$/, "")}…`;
}

const ART_TOOLS = ["blender", "krita", "material-maker", "supercollider", "surge-xt", "audacity"];
/** The tool a change was mostly about: its first art tool, else Godot. */
function txTool(tx: Transaction): string {
  return tx.tools.find((t) => ART_TOOLS.includes(t)) ?? "godot";
}

/** The host's offers ({text, command}): the command plans the feature; its words say why. */
export function fromHost(items: unknown): Idea[] {
  if (!Array.isArray(items)) return [];
  const out: Idea[] = [];
  for (const item of items) {
    const text = String((item as { text?: unknown })?.text ?? "").trim();
    const command = String((item as { command?: unknown })?.command ?? "").trim();
    if (!text) continue;
    const feature = /^\/feature add ([a-z0-9-]+)$/.exec(command)?.[1];
    out.push({
      text: label(feature ? `Add the ${feature.replace(/-/g, " ")} feature` : text),
      prompt: feature ? `Add the ${feature} feature (${command}). ${text}` : command ? `${text} (${command})` : text,
      tool: "godot",
      source: "host",
    });
  }
  return out;
}

/** Recent changes the user discarded or that came out not as asked: "Try again: …". */
export function fromChanges(txs: readonly Transaction[], max = 3): Idea[] {
  const out: Idea[] = [];
  const recent = txs
    .filter((t) => t.state === "rejected" || (t.not_as_asked?.length ?? 0) > 0)
    // Joinery's own updates aren't work to retry.
    .filter((t) => t.summary.trim() && !(t.tools.length && t.tools.every((x) => x === "joinery")))
    .sort((a, b) => (b.decided ?? b.created) - (a.decided ?? a.created));
  for (const t of recent) {
    const summary = t.summary.trim();
    const note = t.not_as_asked?.[0];
    const idea: Idea = note
      ? { text: label(`Fix: ${note}`), prompt: `This came out not as asked: ${note}\nThe change was: ${summary}\nFix it so it matches what I asked.`, tool: txTool(t), source: "retry" }
      : { text: label(`Try again: ${summary}`), prompt: `Try this again, a different way. I discarded the last attempt: ${summary}`, tool: txTool(t), source: "retry" };
    if (out.some((i) => i.text === idea.text)) continue;
    out.push(idea);
    if (out.length >= max) break;
  }
  return out;
}

/** The sidebar's starting requests (godot_addon/joinery/sidebar_start.gd NOTHING and SCENE). */
const START: Idea[] = [
  { text: "Make a new level", prompt: "Make a new level", tool: "godot", source: "start" },
  { text: "Add a player character", prompt: "Add a player character", tool: "blender", source: "start" },
  { text: "Add background music", prompt: "Add background music", tool: "surge-xt", source: "start" },
  { text: "Add ambient sound", prompt: "Add ambient sound to the level", tool: "supercollider", source: "start" },
  { text: "Make the lighting warmer", prompt: "Make the lighting warmer", tool: "godot", source: "start" },
  { text: "Check the level against the look", prompt: "Check the level against the art bible", tool: "joinery", source: "start" },
];

// ---------- state ----------

export const ideas = $state({
  /** The host's latest offers, for the open project. */
  host: [] as Idea[],
  /** The brief's and the missing assets' ideas (src-tauri/src/ideas.rs), for `project`. */
  fromProject: [] as Idea[],
  project: "",
  loading: false,
  loaded: false,
  /** Where the shown page starts in the pool. */
  offset: 0,
});

let listening = false;
/** Take the host's `suggestions` events (sent when it connects). */
export function listenForIdeas() {
  if (listening) return;
  listening = true;
  void api.onHostEvent((event) => {
    if (event.kind === "suggestions") ideas.host = fromHost((event as { items?: unknown }).items);
  });
}

/** Read the project's ideas; again with `fresh` (More ideas). One read at a time. */
export async function loadIdeas(fresh = false) {
  const project = app.project?.path ?? "";
  if (project !== ideas.project) {
    Object.assign(ideas, { host: [], fromProject: [], project, loaded: false, offset: 0 });
  }
  if (!project || ideas.loading || (ideas.loaded && !fresh)) return;
  ideas.loading = true;
  try {
    const got = await api.newChatIdeas(project);
    if (ideas.project === project) ideas.fromProject = got.ideas ?? [];
  } catch {
    // The other sources still give ideas.
  } finally {
    if (ideas.project === project) {
      ideas.loading = false;
      ideas.loaded = true;
    }
  }
}

/** Every idea, in source order, each line once. */
export function pool(): Idea[] {
  const all = [
    ...ideas.host,
    ...ideas.fromProject.filter((i) => i.source === "brief"),
    ...fromChanges(data.txs),
    ...ideas.fromProject.filter((i) => i.source === "assets"),
  ];
  const out: Idea[] = [];
  for (const i of [...all, ...START]) {
    if (!out.some((o) => o.text === i.text)) out.push(i);
  }
  // The starting requests only fill up a short list.
  const own = out.filter((i) => i.source !== "start");
  return own.length >= 6 ? own : out.slice(0, Math.max(6, own.length));
}

/** The `n` ideas shown now: the pool from `offset`, wrapping round. */
export function page(list: Idea[], offset: number, n: number): Idea[] {
  if (list.length <= n) return list;
  const start = offset % list.length;
  return [...list.slice(start), ...list.slice(0, start)].slice(0, n);
}

/** More ideas: the next ones, and the project's read again for what changed. */
export function moreIdeas(n: number) {
  ideas.offset += n;
  void loadIdeas(true);
}
