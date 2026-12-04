// The Files view: the project's files. The tree (or search in files) on the left,
// open files as tabs over the editor in the middle, the outline on the right.
// Code and text files are editable; ⌘S saves the user's own edit through the
// change system (`joinery edit save`: a change titled "You edited <path>",
// accepted at once, on the Timeline, revertible). Nothing else here writes to the
// project. The commands are in src-tauri/src/files.rs (files/api.ts).
import { app, data, go, openPreview, pendingTxs, refreshTxs, select, toast } from "../lib/store.svelte";
import { readText } from "../lib/api";
import type { Transaction } from "../lib/types";
import * as api from "./api";
import { fileChip, linesChip } from "../context/chips";
import { addChip } from "../context/state.svelte";
import type { FileRow, Problem, SearchMatch } from "./api";
import { openDiff } from "../diff/state.svelte";

export type { FileRow, Problem, SearchMatch };
/** A question the Files view asks before it saves or closes (EditPrompt.svelte). */
export interface Prompt {
  title: string;
  body: string;
  actions: { label: string; kind?: "primary" | "danger" | "ghost"; run: () => void | Promise<void> }[];
}
export type Filter = "all" | "scenes" | "code" | "art" | "audio" | "recipes";
export const FILTERS: [Filter, string][] = [["all", "All"], ["scenes", "Scenes"], ["code", "Code"], ["art", "Art"], ["audio", "Audio"], ["recipes", "Recipes"]];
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
    case "scenes": return ext === "tscn";
    case "code": return CODE.includes(ext);
    case "art": return ART.includes(ext);
    case "audio": return AUDIO.includes(ext);
    case "recipes": return path.startsWith("recipes/");
  }
}
/** The extensions a search sends to Rust for a filter (Recipes is a folder, filtered here). */
export const filterExts = (f: Filter): string[] => (f === "scenes" ? ["tscn"] : f === "code" ? CODE : f === "art" ? ART : f === "audio" ? AUDIO : []);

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
  /** How .tscn files display in Files: visual scene viewer or raw .tscn text. */
  sceneMode: "scene" as "scene" | "source",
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
  /** The query is a regular expression (the .* chip), not the words as typed. */
  regex: false,
  searching: false,
  results: [] as SearchMatch[],
  searched: 0,
  matched: 0,
  truncated: false,
  elapsed: 0,
  /** Why the regular expression didn't compile ("" when it did). */
  regexError: "",
  minimap: false,
  outline: true,
  /** Open files with edits not saved yet. */
  dirty: [] as string[],
  /** The question being asked (save on close, a conflict, a change waiting for you). */
  prompt: null as Prompt | null,
  /** The file being saved, if any. */
  saving: "",
  /** Godot's problems in each saved file (its check after a save), by path. */
  problems: {} as Record<string, Problem[]>,
  /** Files Godot is checking now. */
  checking: [] as string[],
});

/** The editor's side of an open file (Editor.svelte registers it): its text now, and
 *  putting new text in as saved (after a save, or the disk's copy after a conflict). */
export const editorDocs: { text: (path: string) => string | undefined; replace: (path: string, text: string) => void; forget: (path: string) => void } = {
  text: () => undefined,
  replace: () => {},
  forget: () => {},
};

/** The big lists, replaced whole (thousands of rows; no proxies). */
class Lists {
  rows = $state.raw<FileRow[]>([]);
  /** Text of open files as last read or saved, by path. */
  text = $state.raw<Record<string, string>>({});
  /** Each open file's hash when read or saved, and whether it may be edited. */
  meta = $state.raw<Record<string, { sha256: string; editable: boolean; reason: string }>>({});
}
export const lists = new Lists();

let loadedFor = "";
export async function loadFiles(force = false) {
  const project = app.project?.path;
  if (!project) return;
  const key = `${project}\u0000${files.show.join(",")}`;
  if (!force && loadedFor === key && lists.rows.length) return;
  if (!loadedFor.startsWith(`${project}\u0000`)) resetFor(project, !!loadedFor);
  files.loading = true;
  files.error = "";
  try {
    lists.rows = await api.listFiles(project, [...files.show]);
    loadedFor = key;
    if (!files.expanded.length) {
      files.expanded = lists.rows.some((r) => r.path.startsWith("game/")) ? ["game"] : [];
      // A kind picked before the list came keeps these as the folders to go back to.
      if (expandedBefore && !expandedBefore.length) expandedBefore = files.expanded;
    }
  } catch (e) {
    files.error = String(e);
  } finally {
    files.loading = false;
  }
}

/** Another project: nothing of the last one stays open. The first load keeps what was
 *  asked before it finished (⇧⌘F pressed as the view opens). */
function resetFor(project: string, another = true) {
  if (another) {
    lists.text = {};
    lists.meta = {};
    Object.assign(files, { tabs: [], active: "", sel: null, expanded: [], results: [], query: "", panel: "tree", dirty: [], problems: {}, prompt: null });
  }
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

/** Forget an open file's edits (its tab closes, or they're discarded). */
function dropEdits(path: string) {
  setDirty(path, false);
  const { [path]: _t, ...text } = lists.text;
  lists.text = text;
  editorDocs.forget(path);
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
    const f = await api.readFile(project, path);
    lists.meta = { ...lists.meta, [path]: { sha256: f.sha256, editable: f.editable, reason: f.reason } };
    lists.text = { ...lists.text, [path]: f.text };
  } catch (e) {
    // An older app side without files_read: the file reads as before, not editable.
    try {
      const text = await readText(project, path);
      lists.meta = { ...lists.meta, [path]: { sha256: "", editable: false, reason: "This file couldn't be opened for editing." } };
      lists.text = { ...lists.text, [path]: text };
    } catch {
      toast.error(`Couldn't read ${nameOf(path)}`, { id: `files:${path}`, description: String(e) });
      lists.meta = { ...lists.meta, [path]: { sha256: "", editable: false, reason: "This file couldn't be read." } };
      lists.text = { ...lists.text, [path]: "" };
    }
  }
}

// ---------- editing ----------

export const isDirty = (path: string) => files.dirty.includes(path);
export const isEditable = (path: string) => !!lists.meta[path]?.editable;

/** The editor says whether its text differs from the saved file. */
export function setDirty(path: string, dirty: boolean) {
  if (dirty === files.dirty.includes(path)) return;
  files.dirty = dirty ? [...files.dirty, path] : files.dirty.filter((p) => p !== path);
}

function ask(prompt: Prompt) {
  files.prompt = prompt;
}

/** ⌘S: save the user's edit as a change of their own, on the Timeline. Before it
 *  saves: a change waiting for you that changes the same file is named (open its
 *  diff instead, or save anyway), and a file changed on disk since it was opened is
 *  a choice (keep yours, or take the disk's). True when saved. */
export async function saveFile(path = files.active, opts: { overwrite?: boolean; pendingOk?: boolean } = {}): Promise<boolean> {
  const project = app.project?.path;
  const text = editorDocs.text(path);
  if (!project || !path || text === undefined || files.saving) return false;
  const meta = lists.meta[path];
  if (!meta?.editable) return false;
  if (!isDirty(path) && !opts.overwrite) return true;
  const waiting = pendingChange(path);
  if (waiting && !opts.pendingOk) {
    return await new Promise<boolean>((done) =>
      ask({
        title: `${nameOf(path)} is in a change waiting for you`,
        body: `“${waiting.summary || "A change"}” changes this file too. Saving your edit now means that change can't be accepted as it is.`,
        actions: [
          { label: "Cancel", kind: "ghost", run: () => done(false) },
          { label: "Open its changes", run: () => { select(waiting.id, false); openDiff(waiting.id, path, (waiting.files ?? []).map((f) => f.path)); done(false); } },
          { label: "Save anyway", kind: "primary", run: async () => done(await saveFile(path, { ...opts, pendingOk: true })) },
        ],
      }),
    );
  }
  files.saving = path;
  try {
    const r = await api.saveFile(project, path, text, opts.overwrite ? "" : meta.sha256);
    if (r.conflict) {
      files.saving = "";
      return await new Promise<boolean>((done) =>
        ask({
          title: `${nameOf(path)} changed on disk`,
          body: "Someone or something changed this file since you opened it. Keep your version (the other one stays on the Timeline as it was), or take the file as it is on disk and lose your edit.",
          actions: [
            { label: "Cancel", kind: "ghost", run: () => done(false) },
            { label: "Use the disk version", kind: "danger", run: async () => { await reload(path); done(false); } },
            { label: "Keep mine", kind: "primary", run: async () => done(await saveFile(path, { overwrite: true, pendingOk: true })) },
          ],
        }),
      );
    }
    lists.text = { ...lists.text, [path]: text };
    lists.meta = { ...lists.meta, [path]: { ...meta, sha256: r.sha256 } };
    editorDocs.replace(path, text);
    setDirty(path, false);
    if (!r.unchanged) {
      toast.success(`Saved ${nameOf(path)}`, { id: `files:save:${path}`, description: "On the Timeline as your own change; revert it there." });
      void refreshTxs();
      void check(path);
    }
    return true;
  } catch (e) {
    toast.error(`Couldn't save ${nameOf(path)}`, { id: `files:save:${path}`, description: String(e) });
    return false;
  } finally {
    if (files.saving === path) files.saving = "";
  }
}

/** Read the file again from disk, dropping unsaved edits. */
export async function reload(path: string) {
  const project = app.project?.path;
  if (!project) return;
  try {
    const f = await api.readFile(project, path);
    lists.meta = { ...lists.meta, [path]: { sha256: f.sha256, editable: f.editable, reason: f.reason } };
    lists.text = { ...lists.text, [path]: f.text };
    editorDocs.replace(path, f.text);
    setDirty(path, false);
  } catch (e) {
    toast.error(`Couldn't read ${nameOf(path)}`, { id: `files:${path}`, description: String(e) });
  }
}

/** Godot's own check of a saved script, shader or scene (`joinery edit check`, in the
 *  offline worker). Problems show on their lines; nothing blocks the save. */
const CHECKED = /\.(gd|gdshader|tscn|tres)$/;
export async function check(path: string) {
  const project = app.project?.path;
  if (!project || !CHECKED.test(path) || files.checking.includes(path)) return;
  files.checking = [...files.checking, path];
  try {
    const r = await api.checkFile(project, path);
    files.problems = { ...files.problems, [path]: r.checked ? r.problems : [] };
  } catch {
    /* the check is a help, never a gate */
  } finally {
    files.checking = files.checking.filter((p) => p !== path);
  }
}

/** Close a tab; one with unsaved edits asks first (Save, Don't save, Cancel). */
export function closeTab(path: string, force = false) {
  if (!force && isDirty(path)) {
    ask({
      title: `Save your changes to ${nameOf(path)}?`,
      body: "Your edits are lost if you don't save them.",
      actions: [
        { label: "Cancel", kind: "ghost", run: () => {} },
        { label: "Don't save", kind: "danger", run: () => { dropEdits(path); closeTab(path, true); } },
        { label: "Save", kind: "primary", run: async () => { if (await saveFile(path)) closeTab(path, true); } },
      ],
    });
    return;
  }
  dropEdits(path);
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
  // A pattern can be one character (`\d`); the words wait for two.
  if (!project || query.length < (files.regex ? 1 : 2)) {
    Object.assign(files, { results: [], searched: 0, matched: 0, truncated: false, searching: false, regexError: "" });
    return;
  }
  files.searching = true;
  files.regexError = "";
  try {
    const r = await api.searchFiles(project, query, filterExts(files.filter), files.regex);
    if (seq !== searchSeq) return;
    files.results = files.filter === "recipes" ? r.matches.filter((m) => inFilter(m.path, "recipes")) : r.matches;
    files.searched = r.files_searched;
    files.matched = new Set(files.results.map((m) => m.path)).size;
    files.truncated = r.truncated;
    files.elapsed = r.elapsed_ms;
    files.regexError = r.error ?? "";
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
  if (path.endsWith(".tscn")) {
    await openInGodot(path);
    return;
  }
  await openInGodot();
  if (godot.running) toast.info(`Godot can't be sent to a line yet: open ${nameOf(path)} and go to line ${line || 1}`, { id: "files:godot-line" });
}
