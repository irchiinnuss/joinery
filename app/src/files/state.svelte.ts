// The Files view: the project's files, read-only. The tree (or search in files) on
// the left, open files as tabs over the code in the middle, the outline on the
// right. Nothing here writes to the project: changes go through Journeyman and
// review. The commands are in src-tauri/src/files.rs (files/api.ts).
import { app, data, go, openPreview, pendingTxs, toast } from "../lib/store.svelte";
import { readText } from "../lib/api";
import type { Transaction } from "../lib/types";
import * as api from "./api";
import { fileChip, linesChip } from "../context/chips";
import { addChip } from "../context/state.svelte";
import type { FileRow, SearchMatch } from "./api";

export type { FileRow, SearchMatch };
export type Filter = "all" | "code" | "art" | "audio" | "recipes";
export const FILTERS: [Filter, string][] = [["all", "All"], ["code", "Code"], ["art", "Art"], ["audio", "Audio"], ["recipes", "Recipes"]];
/** The folders hidden by default, each with its own toggle. */
export const HIDDEN = [".godot", ".joinery"] as const;
export type Hidden = (typeof HIDDEN)[number];

const CODE = ["gd", "tscn", "tres", "gdshader", "gdshaderinc", "cs", "toml", "json", "md"];
const ART = ["png", "jpg", "jpeg", "webp", "svg", "glb", "gltf", "blend", "kra", "ptex", "exr", "hdr", "pxo"];
const AUDIO = ["wav", "ogg", "mp3", "flac", "scd", "fxp"];
/** Text the viewer shows itself; everything else opens in the asset preview. */
const TEXT = new Set([...CODE, "shader", "py", "scd", "cfg", "godot", "import", "txt", "uid", "csv", "yml", "yaml", "gitignore", "gitattributes", "gdignore", "lock", "sh", "ini"]);

export const extOf = (path: string) => {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
};
export const nameOf = (path: string) => path.split("/").pop() ?? path;
export const isText = (path: string) => TEXT.has(extOf(path)) || !extOf(path);
export const hiddenRoot = (path: string): Hidden | undefined => HIDDEN.find((h) => path === h || path.startsWith(`${h}/`));

export function inFilter(path: string, f: Filter): boolean {
  const ext = extOf(path);
  switch (f) {
    case "all": return true;
    case "code": return CODE.includes(ext);
    case "art": return ART.includes(ext);
    case "audio": return AUDIO.includes(ext);
    case "recipes": return path.startsWith("recipes/");
  }
}
/** The extensions a search sends to Rust for a filter (Recipes is a folder, filtered here). */
export const filterExts = (f: Filter): string[] => (f === "code" ? CODE : f === "art" ? ART : f === "audio" ? AUDIO : []);

const recentKey = (project: string) => `joinery.recentFiles:${project}`;

export const files = $state({
  loading: false,
  error: "",
  /** Hidden folders shown in the tree. */
  show: [] as Hidden[],
  /** The tree's kind filter. */
  treeFilter: "all" as Filter,
  /** Open folders in the tree. */
  expanded: [] as string[],
  /** Open tabs, in order. */
  tabs: [] as string[],
  /** The file shown. */
  active: "",
  /** A line to bring into view (1-based), bumped by `seq` so the same line can be asked again. */
  line: 0,
  seq: 0,
  /** Lines picked in the viewer (1-based, inclusive), for "Ask Journeyman about these lines". */
  sel: null as null | { from: number; to: number },
  recent: [] as string[],
  quickOpen: false,
  /** What quick open starts with (":" go to line, "@" symbols, a folder). */
  quickSeed: "",
  /** The left column: the tree or search in files. */
  panel: "tree" as "tree" | "search",
  query: "",
  /** Bumped to focus the search field (⇧⌘F). */
  searchFocus: 0,
  filter: "all" as Filter,
  searching: false,
  results: [] as SearchMatch[],
  searched: 0,
  matched: 0,
  truncated: false,
  elapsed: 0,
  minimap: false,
  outline: true,
});

/** The big lists, replaced whole (thousands of rows; no proxies). */
class Lists {
  rows = $state.raw<FileRow[]>([]);
  /** Text of open files, by path. */
  text = $state.raw<Record<string, string>>({});
}
export const lists = new Lists();

let loadedFor = "";
export async function loadFiles(force = false) {
  const project = app.project?.path;
  if (!project) return;
  const key = `${project}\u0000${files.show.join(",")}`;
  if (!force && loadedFor === key && lists.rows.length) return;
  if (!loadedFor.startsWith(`${project}\u0000`)) resetFor(project);
  files.loading = true;
  files.error = "";
  try {
    lists.rows = await api.listFiles(project, [...files.show]);
    loadedFor = key;
    if (!files.expanded.length) files.expanded = lists.rows.some((r) => r.path.startsWith("game/")) ? ["game"] : [];
  } catch (e) {
    files.error = String(e);
  } finally {
    files.loading = false;
  }
}

/** Another project: nothing of the last one stays open. */
function resetFor(project: string) {
  lists.text = {};
  Object.assign(files, { tabs: [], active: "", sel: null, expanded: [], results: [], query: "", panel: "tree" });
  try {
    files.recent = JSON.parse(localStorage.getItem(recentKey(project)) ?? "[]");
  } catch {
    files.recent = [];
  }
}

export function toggleShown(folder: Hidden) {
  files.show = files.show.includes(folder) ? files.show.filter((f) => f !== folder) : [...files.show, folder];
  void loadFiles(true);
}

/** The tree's kind filter. Filtering opens the folders it leaves; back to All, the
 *  folders are open as they were before. */
let expandedBefore: string[] | null = null;
export function setTreeFilter(f: Filter) {
  if (f === files.treeFilter) return;
  if (files.treeFilter === "all") expandedBefore = files.expanded;
  files.treeFilter = f;
  if (f === "all" && expandedBefore) {
    files.expanded = expandedBefore;
    expandedBefore = null;
  }
}

export function toggleDir(dir: string) {
  files.expanded = files.expanded.includes(dir) ? files.expanded.filter((d) => d !== dir) : [...files.expanded, dir];
}

/** Open every folder above a file, so the tree shows it. */
export function revealInTree(path: string) {
  const parts = path.split("/");
  const dirs = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join("/"));
  files.expanded = [...new Set([...files.expanded, ...dirs])];
}

function remember(path: string) {
  files.recent = [path, ...files.recent.filter((p) => p !== path)].slice(0, 12);
  const project = app.project?.path;
  if (!project) return;
  try {
    localStorage.setItem(recentKey(project), JSON.stringify(files.recent));
  } catch {
    /* a convenience only */
  }
}

/** Open a project file: text in the viewer (at a line), anything else in the asset preview. */
export async function openFile(path: string, line = 0) {
  path = path.replace(/^res:\/\//, "");
  if (!isText(path)) {
    remember(path);
    openPreview(path);
    return;
  }
  if (app.view !== "files") go("files");
  if (!files.tabs.includes(path)) files.tabs = [...files.tabs, path];
  files.active = path;
  files.sel = line ? { from: line, to: line } : null;
  files.line = line;
  files.seq++;
  revealInTree(path);
  remember(path);
  if (lists.text[path] !== undefined) return;
  const project = app.project?.path;
  if (!project) return;
  try {
    const text = await readText(project, path);
    lists.text = { ...lists.text, [path]: text };
  } catch (e) {
    toast.error(`Couldn't read ${nameOf(path)}`, { id: `files:${path}`, description: String(e) });
    lists.text = { ...lists.text, [path]: "" };
  }
}

export function closeTab(path: string) {
  const i = files.tabs.indexOf(path);
  files.tabs = files.tabs.filter((p) => p !== path);
  if (files.active === path) {
    files.active = files.tabs[Math.min(i, files.tabs.length - 1)] ?? "";
    files.sel = null;
    files.line = 0;
  }
}

export function goToLine(line: number) {
  files.line = line;
  files.seq++;
  files.sel = { from: line, to: line };
}

export function openQuick(seed = "") {
  files.quickSeed = seed;
  files.quickOpen = true;
}

/** ⇧⌘F: search in files, with the selected words when there are any. */
export function openSearch() {
  if (app.view !== "files") go("files");
  files.panel = "search";
  const picked = String(globalThis.getSelection?.() ?? "").trim();
  if (picked && !picked.includes("\n") && picked.length < 200) files.query = picked;
  if (files.query) void runSearch();
  files.searchFocus++;
}

let searchSeq = 0;
export async function runSearch() {
  const project = app.project?.path;
  const query = files.query.trim();
  const seq = ++searchSeq;
  if (!project || query.length < 2) {
    Object.assign(files, { results: [], searched: 0, matched: 0, truncated: false, searching: false });
    return;
  }
  files.searching = true;
  try {
    const r = await api.searchFiles(project, query, filterExts(files.filter));
    if (seq !== searchSeq) return;
    files.results = files.filter === "recipes" ? r.matches.filter((m) => inFilter(m.path, "recipes")) : r.matches;
    files.searched = r.files_searched;
    files.matched = new Set(files.results.map((m) => m.path)).size;
    files.truncated = r.truncated;
    files.elapsed = r.elapsed_ms;
  } catch (e) {
    if (seq === searchSeq) toast.error("Search in files failed", { id: "files:search", description: String(e) });
  } finally {
    if (seq === searchSeq) files.searching = false;
  }
}

// ---------- history per file, from the change records ----------

const touches = (t: Transaction, path: string) => (t.files ?? []).some((f) => f.path === path);

/** The last accepted change that touched the file, and the chat it came from. */
export function lastChange(path: string): { tx: Transaction; chatId: string; chatTitle: string } | null {
  let best: Transaction | undefined;
  for (const t of data.txs) {
    if ((t.state !== "accepted" && t.state !== "reverted") || !touches(t, path)) continue;
    if (!best || (t.decided ?? t.created) > (best.decided ?? best.created)) best = t;
  }
  if (!best) return null;
  const ask = app.asks[best.id];
  return { tx: best, chatId: ask?.chatId ?? "", chatTitle: ask?.chatTitle ?? "" };
}

/** A change waiting for you that changes the file. */
export const pendingChange = (path: string): Transaction | undefined => pendingTxs().find((t) => touches(t, path));

/** Every file in a change waiting for you, for the tree's dots. */
export function pendingPaths(): Set<string> {
  return new Set(pendingTxs().flatMap((t) => (t.files ?? []).map((f) => f.path)));
}

// ---------- actions ----------

/** "Add to chat" for this file / these lines: a context chip on the composer.
 *  Nothing is sent; the chat opens with the chip in place. */
export function askAbout(path: string, sel: { from: number; to: number } | null = files.sel) {
  addChip(sel ? linesChip(path, sel.from, sel.to) : fileChip(path), { quiet: true });
  go("chat");
  toast.info(sel ? `Lines ${sel.from}${sel.to !== sel.from ? `–${sel.to}` : ""} of ${nameOf(path)} added to your message` : `${nameOf(path)} added to your message`, { id: "files:ask" });
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("main textarea")?.focus());
}

export async function copyPath(path: string) {
  try {
    await navigator.clipboard.writeText(`res://${path}`);
    toast.success(`Copied res://${path}`, { id: "files:copy" });
  } catch {
    toast.error("Couldn't copy the path", { id: "files:copy" });
  }
}

export async function reveal(path: string) {
  if (!app.project) return;
  try {
    await api.revealFile(app.project.path, path);
  } catch (e) {
    toast.error(`Couldn't show ${nameOf(path)} in Finder`, { description: String(e) });
  }
}

export async function openExternal(path: string) {
  if (!app.project) return;
  try {
    await api.openFileExternally(app.project.path, path);
  } catch (e) {
    toast.error(`Couldn't open ${nameOf(path)}`, { description: String(e) });
  }
}

/** "Open in Godot" at a line. The app has no editor link yet (editor_link.rs is a
 *  stub), so it can't move the editor to a line: it opens the project in Godot
 *  (godot_editor.rs) and says which line to go to. */
export async function openInGodotAt(path: string, line: number) {
  const { openInGodot, godot } = await import("../lib/godot.svelte");
  await openInGodot();
  if (godot.running) toast.info(`Godot can't be sent to a line yet: open ${nameOf(path)} and go to line ${line || 1}`, { id: "files:godot-line" });
}
