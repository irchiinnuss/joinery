// Keyboard shortcuts and the native menu bar: one function per action, keyed by
// the command ids of the keymap (lib/keymap.svelte.ts), which holds every
// command's keys, the user's own bindings and the menu's accelerators.
//
// A key press and a menu item (app/src-tauri/src/menu.rs, event "menu://action")
// run the same action. One path per press: when the webview has focus it sees
// the key first, runs the action and calls preventDefault, so the webview reports
// the key as handled and the menu does not get it; where the menu takes the key
// first (GTK on Linux, focus outside the webview) the webview never sees it. As a
// guard for a platform that delivers both, `run` drops the same action coming
// from the other source within DEDUPE_MS.
//
// Every shortcut has ⌘ (Ctrl on Linux and Windows). No shortcut fires while
// typing in a field, except the ⌘ combos meant for inputs too (keymap
// `firesWhileTyping`): ⌘↩, ⌘⌫ and ⌘Z stay the field's own. Esc closes; the
// arrows move through lists (App.svelte, the views' own handlers).
//
// The preview keeps a back stack (preview/stack.svelte.ts): Esc and its × go back
// one level, to the asset a part, the recipe, a file or a diff was opened from,
// and close the pane only at the asset itself. ⌘[ is "Previous chat", except while
// the preview is inside a nested view: then it goes back in the preview instead.
import { closeLook, look } from "./look.svelte";
import { closeOrigin, origin } from "./origin.svelte";
import { closeSetup, setup } from "./commands.svelte";
import { untrack } from "svelte";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { app, closePreview, closeProject, decide, go, newChat, openChat, stopOpen, undo, type View } from "./store.svelte";
import { openInGodot } from "./godot.svelte";
import { openSceneMenu, playGame, stopGame } from "./play.svelte";
import { togglePane } from "./panes.svelte";
import { stepFile } from "../diff/state.svelte";
import { backPreview, previewDepth } from "../preview/stack.svelte";
import { cancelVoice, toggleVoice, voice } from "./voice.svelte";
// Chat context (src/context): ⌘L adds what's selected as a chip.
import { addSelection } from "../context/state.svelte";
// The Files view (src/files): quick open ⌘P, search in files ⇧⌘F, go to line ⌘G.
import { files, openQuick, openSearch } from "../files/state.svelte";
import { NUMBERED_TABS, visibleTabs } from "./tabs.svelte";
// The scene view: the Scenes picker, the node list drawer, and ⌘W closing the scene.
import { active as activeScene, closeScene, openPicker, scene, toggleDrawer } from "../scene/state.svelte";
import { commandAt, comboOf, firesWhileTyping, isEditable, menuBindings } from "./keymap.svelte";

export { isMac, keyLabel, shortcutLabel, tip } from "./keymap.svelte";

/** Overlays owned here: the shortcuts sheet and the chat's find bar. */
export const ui = $state({ sheet: false, find: false, /** bumped to refocus an open find bar */ findSeq: 0 });

/** App.svelte puts its palette opener here (it adds the selected change as context). */
export const shortcutHooks = {
  openPalette: () => { app.paletteOpen = true; },
  /** The chat view's "jump to the latest message" (set while it shows). */
  jumpLatest: (): boolean => false,
};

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
  else if (look.open) closeLook();
  else if (setup.open) closeSetup();
  else if (origin.open) closeOrigin();
  else if (app.paletteOpen) app.paletteOpen = false;
  else if (app.preview) closePreview();
  else if (ui.find) ui.find = false;
  else if (scene.picker) scene.picker = false;
  else if (app.project && app.view === "chat" && activeScene() && !scene.popped) void closeScene();
  else if (app.project && app.view === "settings") toggleSettings();
  else {
    try {
      await getCurrentWindow().close();
    } catch {
      /* not in the desktop app */
    }
  }
}

/** Esc with nothing open stops the chat's turn: from the message box, the chat, or
 *  nowhere in particular; never from another field or the scene, whose Esc is their own. */
function stopTurn(target: EventTarget | null): boolean {
  if (app.view !== "chat" || !app.busy) return false;
  // A dialog on screen takes its own Esc (true: handled, the turn goes on).
  if (dialogShown()) return true;
  const el = target instanceof Element && target !== document.body ? target : null;
  if (el && (!el.closest(".chat-wrap, .composer-wrap") || el.closest("[data-testid='scene-stage']"))) return false;
  if (el && isEditable(el) && !el.closest(".composer")) return false;
  void stopOpen();
  return true;
}

/** A dialog on screen that answers Esc itself: a question asked mid-turn (the lock
 *  prompt), the usage popover, Details. */
function dialogShown(): boolean {
  return [...document.querySelectorAll('[role="dialog"], [role="alertdialog"], [aria-modal="true"]')].some((d) => d.getClientRects().length > 0);
}

/** Esc: the topmost overlay. False when nothing was open. */
function escape(): boolean {
  // Listening: cancel it and put the draft back.
  if (voice.state !== "idle") return (cancelVoice(), true);
  // Menus (project menu, composer pickers, context menus) close themselves on Esc.
  if (document.querySelector('[role="menu"]')) return true;
  if (ui.sheet) ui.sheet = false;
  else if (look.open) closeLook();
  else if (setup.open) closeSetup();
  else if (origin.open) closeOrigin();
  else if (app.paletteOpen) app.paletteOpen = false;
  else if (app.menuOpen) app.menuOpen = false;
  else if (scene.picker) scene.picker = false;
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
/** The tab at a place in the top row (-1: the last one), as shown now. */
const tabAt = (i: number) =>
  needsProject(() => {
    const tabs = visibleTabs();
    const t = i < 0 ? tabs.at(-1) : tabs[i];
    if (t) go(t.view);
  });
/** Review's keys: not over the palette, a menu or the sheet. */
const onChange = (fn: () => void) => () => {
  if (app.project && !app.paletteOpen && !app.menuOpen && !ui.sheet) fn();
};

const actions: Record<string, () => void> = {
  "palette": needsProject(togglePalette),
  // ⌘.: a running game first, then the running turn.
  "stop": needsProject(() => {
    if (stopGame()) return;
    if (app.busy) void stopOpen();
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
  ...Object.fromEntries(Array.from({ length: NUMBERED_TABS }, (_, i) => [`tab-${i + 1}`, tabAt(i)])),
  "tab-last": tabAt(-1),
  "review-accept": onChange(() => app.view !== "assets" && void decide(true)),
  "review-discard": onChange(() => app.view !== "assets" && void decide(false)),
  "review-undo": onChange(() => void undo()),
  "go-to-line": needsProject(() => {
    if (app.view === "files" && files.active) openQuick(":");
  }),
  "quick-open": needsProject(() => (files.quickOpen ? (files.quickOpen = false) : openQuick())),
  "find-in-files": needsProject(openSearch),
  // In Settings, ⌘[ goes back to the view you came from (there is no Back button).
  // A nested preview takes ⌘[ to go back to its asset; otherwise it's the previous chat.
  "chat-back": () => (previewDepth() > 1 ? backPreview() : app.view === "settings" ? toggleSettings() : stepChat(-1)),
  "chat-forward": () => stepChat(1),
  "jump-latest": needsProject(() => void shortcutHooks.jumpLatest()),
  "toggle-sidebar": needsProject(() => togglePane("side")),
  "toggle-right-pane": needsProject(() => togglePane("right")),
  "shortcuts": () => (ui.sheet = !ui.sheet),
  "diff-next-file": () => stepFile(1),
  "diff-prev-file": () => stepFile(-1),
  "voice": needsProject(toggleVoice),
  "add-to-chat": needsProject(() => void addSelection()),
  "scene-open": needsProject(() => (scene.picker ? (scene.picker = false) : openPicker())),
  "scene-nodes": needsProject(() => { if (app.view === "chat" && activeScene()) toggleDrawer(); }),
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

/** Double-Shift opens/closes the Scenes quick switcher (like JetBrains Search Everywhere). */
const DOUBLE_SHIFT_MS = 320;
let shiftClean = false;
let lastShiftTap = 0;

/** The window's keydown, before App.svelte's list keys. True when handled. */
export function handleKey(e: KeyboardEvent): boolean {
  if (e.defaultPrevented) return false;
  if (e.key === "Shift") {
    if (!e.repeat && !e.metaKey && !e.ctrlKey && !e.altKey) shiftClean = true;
    return false;
  }
  shiftClean = false;
  lastShiftTap = 0;
  const mod = e.metaKey || e.ctrlKey;
  if (e.key === "Escape" && !mod) {
    // Esc while composing (an IME's candidates) cancels the composition, nothing more.
    if (e.isComposing || e.keyCode === 229) return false;
    if (escape() || stopTurn(e.target)) {
      e.preventDefault();
      return true;
    }
    if (isEditable(e.target)) (e.target as HTMLElement).blur();
    return false;
  }
  // Every shortcut has ⌘ (Ctrl): a plain key is never one.
  if (!mod) return false;
  const combo = comboOf(e);
  const id = combo ? commandAt(combo) : undefined;
  if (!combo || !id || !actions[id]) return false;
  if (isEditable(e.target) && !firesWhileTyping(id, combo)) return false;
  e.preventDefault();
  run(id, "key");
  return true;
}

/** Rebuild the menu bar's accelerators and View items (menu.rs `set_menu_bindings`). */
function syncMenu(spec: ReturnType<typeof menuBindings>) {
  void invoke("set_menu_bindings", spec).catch(() => {});
}

let started = false;
/** Listen for menu items and keep the chat history; once, from App.svelte. */
export function initShortcuts() {
  if (started) return;
  started = true;
  if (typeof window !== "undefined") {
    window.addEventListener("keyup", (e) => {
      if (e.key !== "Shift" || !shiftClean) return;
      shiftClean = false;
      if (!app.project || app.paletteOpen || files.quickOpen || ui.sheet) {
        lastShiftTap = 0;
        return;
      }
      const now = performance.now();
      if (now - lastShiftTap < DOUBLE_SHIFT_MS) {
        lastShiftTap = 0;
        run("scene-open", "key");
      } else {
        lastShiftTap = now;
      }
    });
    window.addEventListener("pointerdown", () => {
      shiftClean = false;
      lastShiftTap = 0;
    });
  }
  void listen<string>("menu://action", (e) => run(String(e.payload), "menu")).catch(() => {});
  $effect.root(() => {
    // The menu follows the keymap and the tabs: at start, and on every change.
    $effect(() => {
      const spec = menuBindings();
      untrack(() => syncMenu(spec));
    });
    $effect(() => {
      const project = app.project?.path ?? "";
      const id = app.chatId;
      untrack(() => recordChat(project, id));
    });
  });
}
