// Keyboard shortcuts and the native menu bar: one table, one function per action.
//
// A key press and a menu item (app/src-tauri/src/menu.rs, event "menu://action")
// run the same action. One path per press: when the webview has focus it sees
// the key first, runs the action and calls preventDefault, so the webview reports
// the key as handled and the menu does not get it; where the menu takes the key
// first (GTK on Linux, focus outside the webview) the webview never sees it. As a
// guard for a platform that delivers both, `run` drops the same action coming
// from the other source within DEDUPE_MS.
//
// ⌘ on macOS, Ctrl on Linux and Windows. Plain letters (j/k/a/d/z/c, 1–5) live in
// App.svelte's keymap and never fire while typing; the ⌘ combos here, Esc and
// ⌘Enter (Composer) work in inputs too.
//
// The preview keeps a back stack (preview/stack.svelte.ts): Esc and its × go back
// one level, to the asset a part, the recipe, a file or a diff was opened from,
// and close the pane only at the asset itself. ⌘[ is "Previous chat", except while
// the preview is inside a nested view: then it goes back in the preview instead.
import { untrack } from "svelte";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { cancelTurn } from "./api";
import { app, closePreview, closeProject, go, newChat, openChat, type View } from "./store.svelte";
import { openInGodot } from "./godot.svelte";
import { openSceneMenu, playGame, stopGame } from "./play.svelte";
import { togglePane } from "./panes.svelte";
import { stepFile } from "../diff/state.svelte";
import { backPreview, previewDepth } from "../preview/stack.svelte";
import { cancelVoice, toggleVoice, voice } from "./voice.svelte";
// The Files view (src/files): ⌘4, quick open ⌘P, search in files ⇧⌘F.
import { files, openQuick, openSearch } from "../files/state.svelte";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

/** "Mod+K" as shown: ⌘K on macOS, Ctrl+K elsewhere. */
export function keyLabel(keys: string): string {
  const parts = keys.split("+").filter(Boolean);
  const shift = parts.includes("Shift");
  const alt = parts.includes("Alt");
  const mod = parts.includes("Mod");
  const key = parts.filter((p) => p !== "Shift" && p !== "Alt" && p !== "Mod").join("+") || (keys.endsWith("+") ? "+" : "");
  const shown = key === "Enter" ? "↵" : key.length === 1 ? key.toUpperCase() : key;
  if (isMac) return `${alt ? "⌥" : ""}${shift ? "⇧" : ""}${mod ? "⌘" : ""}${shown}`;
  return [mod ? "Ctrl" : "", alt ? "Alt" : "", shift ? "Shift" : "", shown].filter(Boolean).join("+");
}

/** Overlays owned here: the shortcuts sheet and the chat's find bar. */
export const ui = $state({ sheet: false, find: false, /** bumped to refocus an open find bar */ findSeq: 0 });

/** App.svelte puts its palette opener here (it adds the selected change as context). */
export const shortcutHooks = { openPalette: () => { app.paletteOpen = true; } };

export interface Shortcut {
  id: string;
  group: string;
  label: string;
  /** Display forms, e.g. "Mod+K"; the first is the main one. */
  keys: string[];
}

/** Everything, grouped, for the shortcuts sheet (⌘/). */
export const SHORTCUTS: Shortcut[] = [
  { id: "palette", group: "General", label: "Command palette", keys: ["Mod+K"] },
  { id: "settings", group: "General", label: "Settings", keys: ["Mod+,"] },
  { id: "shortcuts", group: "General", label: "Keyboard shortcuts", keys: ["Mod+/"] },
  { id: "escape", group: "General", label: "Close a popover or the palette; in the preview, go back", keys: ["Esc"] },
  // The preview's back stack: from a part, the recipe, a file or a diff opened from an asset.
  { id: "preview-back", group: "General", label: "Preview: back to the asset you came from (closes at the asset)", keys: ["Esc", "Mod+["] },
  { id: "close", group: "General", label: "Close the preview or pane", keys: ["Mod+W"] },
  { id: "new-project", group: "Projects", label: "New project", keys: ["Shift+Mod+N"] },
  { id: "open-project", group: "Projects", label: "Open project", keys: ["Mod+O"] },
  { id: "open-godot", group: "Projects", label: "Open in Godot", keys: ["Shift+Mod+G"] },
  // Play (lib/play.svelte.ts): the game runs as a process of the app's own.
  { id: "play", group: "Run", label: "Play the main scene", keys: ["Mod+R"] },
  { id: "play-scene", group: "Run", label: "Play a scene…", keys: ["Shift+Mod+R"] },
  { id: "play-stop", group: "Run", label: "Stop the game (else the running turn)", keys: ["Mod+."] },
  { id: "new-chat", group: "Chat", label: "New chat", keys: ["Mod+N", "C"] },
  { id: "chat-back", group: "Chat", label: "Previous chat (in a nested preview: back)", keys: ["Mod+["] },
  { id: "chat-forward", group: "Chat", label: "Next chat", keys: ["Mod+]"] },
  { id: "find", group: "Chat", label: "Find in chat", keys: ["Mod+F"] },
  { id: "send", group: "Chat", label: "Send", keys: ["Enter", "Mod+Enter"] },
  { id: "stop", group: "Chat", label: "Stop the running turn", keys: ["Mod+."] },
  { id: "voice", group: "Chat", label: "Voice input: start or stop (Esc cancels)", keys: ["Alt+Mod+V"] },
  { id: "view-chat", group: "Views", label: "Chat", keys: ["Mod+1", "1"] },
  { id: "view-review", group: "Views", label: "Review", keys: ["Mod+2", "2"] },
  { id: "view-assets", group: "Views", label: "Assets", keys: ["Mod+3", "3"] },
  { id: "view-files", group: "Views", label: "Files", keys: ["Mod+4", "4"] },
  { id: "view-timeline", group: "Views", label: "Timeline", keys: ["Mod+5", "5"] },
  { id: "toggle-sidebar", group: "Views", label: "Expand or collapse the sidebar", keys: ["Mod+B"] },
  { id: "toggle-right-pane", group: "Views", label: "Show or hide the right pane", keys: ["Alt+Mod+B", "Mod+\\"] },
  { id: "review-move", group: "Review", label: "Next / previous change", keys: ["J", "K"] },
  { id: "review-accept", group: "Review", label: "Accept the selected change", keys: ["A"] },
  { id: "review-discard", group: "Review", label: "Discard the selected change", keys: ["D"] },
  { id: "review-undo", group: "Review", label: "Undo the last decision", keys: ["Z"] },
  // The diff sheet (src/diff): a change's files, opened from the inspector's Files tab.
  { id: "diff-next-file", group: "Diff", label: "Next / previous file", keys: ["J", "K", "Alt+Mod+↓", "Alt+Mod+↑"] },
  { id: "diff-mode", group: "Diff", label: "Unified or split", keys: ["U"] },
  { id: "diff-expand", group: "Diff", label: "Expand every unchanged run", keys: ["E"] },
  { id: "diff-preview", group: "Diff", label: "Preview the file", keys: ["P"] },
  // The Files view (src/files): read-only; changes go through Journeyman.
  { id: "quick-open", group: "Files", label: "Go to file (: a line, @ a symbol)", keys: ["Mod+P"] },
  { id: "find-in-files", group: "Files", label: "Search in files", keys: ["Shift+Mod+F"] },
  { id: "go-to-line", group: "Files", label: "Go to line", keys: ["Ctrl+G"] },
];

// ---------- actions ----------

/** The cog's toggle: Settings, and from Settings back where you were. */
let beforeSettings: View = "chat";
export function toggleSettings() {
  if (app.view === "settings") go(beforeSettings);
  else {
    beforeSettings = app.view;
    go("settings");
  }
}

export function togglePalette() {
  if (app.paletteOpen) app.paletteOpen = false;
  else shortcutHooks.openPalette();
}

/** New project / open project: from a project, the start screen; from the start screen, at once. */
function startProject(then: "new" | "import") {
  if (!app.project && app.stage === "connect") return; // connect an agent first
  closeProject(then);
}

export function openFind() {
  if (app.view !== "chat") go("chat");
  ui.find = true;
  ui.findSeq++;
}

/** ⌘W: the topmost thing that's open; the window only when nothing is. */
async function closeSomething() {
  if (ui.sheet) ui.sheet = false;
  else if (app.paletteOpen) app.paletteOpen = false;
  else if (app.preview) closePreview();
  else if (ui.find) ui.find = false;
  else if (app.project && app.view === "settings") toggleSettings();
  else {
    try {
      await getCurrentWindow().close();
    } catch {
      /* not in the desktop app */
    }
  }
}

/** Esc: the topmost overlay. False when nothing was open. */
function escape(): boolean {
  // Listening: cancel it and put the draft back.
  if (voice.state !== "idle") return (cancelVoice(), true);
  // Menus (project menu, composer pickers, context menus) close themselves on Esc.
  if (document.querySelector('[role="menu"]')) return true;
  if (ui.sheet) ui.sheet = false;
  else if (app.paletteOpen) app.paletteOpen = false;
  else if (app.menuOpen) app.menuOpen = false;
  else if (ui.find) ui.find = false;
  else if (app.preview) backPreview();
  else return false;
  return true;
}

// ---------- chat history (⌘[ / ⌘]) ----------

const history = $state({ project: "", list: [] as string[], at: -1 });
function recordChat(project: string, id: string) {
  if (project !== history.project) Object.assign(history, { project, list: [], at: -1 });
  if (!id || history.list[history.at] === id) return; // a new chat isn't a place to go back to
  history.list = [...history.list.slice(0, history.at + 1).filter((c) => c !== id), id].slice(-100);
  history.at = history.list.length - 1;
}
/** Where ⌘[ / ⌘] would go: a chat id, or undefined when there's nowhere to go. */
function stepTarget(dir: -1 | 1): [number, string | undefined] {
  const here = history.list[history.at] === app.chatId;
  // From a new chat (not in the list), back is the chat you were last in.
  const to = !here && dir < 0 ? history.at : history.at + dir;
  return [to, history.list[to]];
}
/** Whether the top bar's back and forward buttons can go anywhere. */
export const chatNav = {
  get back(): boolean {
    return stepTarget(-1)[1] !== undefined;
  },
  get forward(): boolean {
    return stepTarget(1)[1] !== undefined;
  },
};
function stepChat(dir: -1 | 1) {
  if (!app.project) return;
  const [to, id] = stepTarget(dir);
  if (id === undefined) return;
  history.at = to;
  void openChat(id);
}

const needsProject = (fn: () => void) => () => {
  if (app.project) fn();
};
const view = (v: View) => needsProject(() => go(v));

const actions: Record<string, () => void> = {
  "palette": needsProject(togglePalette),
  // ⌘.: a running game first, then the running turn.
  "stop": needsProject(() => {
    if (stopGame()) return;
    if (app.busy) void cancelTurn();
  }),
  "play": needsProject(() => void playGame(null)),
  "play-scene": needsProject(openSceneMenu),
  "play-stop": () => void stopGame(),
  "settings": needsProject(toggleSettings),
  "new-chat": () => (app.project ? newChat() : startProject("new")),
  "new-project": () => startProject("new"),
  "open-project": () => startProject("import"),
  "open-godot": needsProject(() => void openInGodot()),
  "close": () => void closeSomething(),
  "find": needsProject(openFind),
  "view-chat": view("chat"),
  "view-review": view("review"),
  "view-assets": view("assets"),
  "view-timeline": view("timeline"),
  "view-files": view("files"),
  "quick-open": needsProject(() => (files.quickOpen ? (files.quickOpen = false) : openQuick())),
  "find-in-files": needsProject(openSearch),
  // In Settings, ⌘[ goes back to the view you came from (there is no Back button).
  // A nested preview takes ⌘[ to go back to its asset; otherwise it's the previous chat.
  "chat-back": () => (previewDepth() > 1 ? backPreview() : app.view === "settings" ? toggleSettings() : stepChat(-1)),
  "chat-forward": () => stepChat(1),
  "toggle-sidebar": needsProject(() => togglePane("side")),
  "toggle-right-pane": needsProject(() => togglePane("right")),
  "shortcuts": () => (ui.sheet = !ui.sheet),
  "diff-next-file": () => stepFile(1),
  "diff-prev-file": () => stepFile(-1),
  "voice": needsProject(toggleVoice),
};

const DEDUPE_MS = 300;
const lastRun = new Map<string, { at: number; from: string }>();
/** Run an action by id; "key", "menu" or "ui" says where it came from. */
export function run(id: string, from: "key" | "menu" | "ui" = "ui") {
  const fn = actions[id];
  if (!fn) return;
  const now = performance.now();
  const last = lastRun.get(id);
  // Only a key and its menu item can arrive as a double; a click in the UI never is one.
  if (last && from !== "ui" && last.from !== "ui" && last.from !== from && now - last.at < DEDUPE_MS) return;
  lastRun.set(id, { at: now, from });
  fn();
}

/** The ⌘ combo a key press means, if any. */
function match(e: KeyboardEvent): string | null {
  const k = e.key.toLowerCase();
  // ⌥ changes e.key (⌥B is "∫" on a Mac layout), so the panes go by the key's place.
  if (e.altKey) return e.shiftKey ? null : e.code === "KeyB" ? "toggle-right-pane" : e.code === "KeyV" ? "voice" : e.key === "ArrowDown" ? "diff-next-file" : e.key === "ArrowUp" ? "diff-prev-file" : null;
  if (e.code === "Backslash" || k === "\\") return "toggle-right-pane";
  if (e.shiftKey) return k === "n" ? "new-project" : k === "g" ? "open-godot" : k === "r" ? "play-scene" : k === "f" ? "find-in-files" : null;
  if (k === "p") return "quick-open";
  const views = ["view-chat", "view-review", "view-assets", "view-files", "view-timeline"];
  const digit = /^Digit([1-9])$/.exec(e.code)?.[1] ?? (/^[1-9]$/.test(k) ? k : "");
  if (digit && Number(digit) <= views.length) return views[Number(digit) - 1];
  switch (k) {
    case "k": return "palette";
    case "r": return "play";
    case ".": return "stop";
    case ",": return "settings";
    case "n": return "new-chat";
    case "o": return "open-project";
    case "f": return "find";
    case "w": return "close";
    case "/": return "shortcuts";
    case "[": return "chat-back";
    case "]": return "chat-forward";
    case "b": return "toggle-sidebar";
  }
  switch (e.code) {
    case "Period": return "stop";
    case "Comma": return "settings";
    case "Slash": return "shortcuts";
    case "BracketLeft": return "chat-back";
    case "BracketRight": return "chat-forward";
  }
  return null;
}

/** The window's keydown, before App.svelte's plain-letter keymap. True when handled. */
export function handleKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false;
  // Either modifier, as before (Playwright and some keyboards send Ctrl on macOS too).
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === "Escape" && !mod) {
    if (escape()) {
      e.preventDefault();
      return true;
    }
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) t.blur();
    return false;
  }
  if (!mod) return false;
  const id = match(e);
  if (!id) return false;
  e.preventDefault();
  run(id, "key");
  return true;
}

let started = false;
/** Listen for menu items and keep the chat history; once, from App.svelte. */
export function initShortcuts() {
  if (started) return;
  started = true;
  void listen<string>("menu://action", (e) => run(String(e.payload), "menu")).catch(() => {});
  $effect.root(() => {
    $effect(() => {
      const project = app.project?.path ?? "";
      const id = app.chatId;
      untrack(() => recordChat(project, id));
    });
  });
}
