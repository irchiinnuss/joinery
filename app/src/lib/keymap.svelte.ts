// The keymap: every keyboard command, its default keys, and the user's own
// bindings (Settings › Keyboard shortcuts, kept per machine in lib/prefs). One
// registry drives the key handler (lib/shortcuts.svelte.ts), the native menu
// bar's accelerators (sent to app/src-tauri/src/menu.rs, which rebuilds the
// menu), the tooltips (`tip`), the ⌘K palette's right column and the ⌘/ sheet.
//
// Every shortcut has ⌘ (Ctrl on Linux and Windows), with ⇧ or ⌥ as needed;
// there are no bare letters or digits. Esc, Enter and the arrows are not
// shortcuts of their own: they close, send and move through lists where they
// apply, and show here as fixed rows.
//
// A combo is written "Mod+Alt+Shift+K": modifiers in that order, then the key
// (a letter or digit as on the key, punctuation as typed unshifted, or a key
// name such as Enter, Backspace, ArrowDown).
import { keyPrefs, setKeyOverrides } from "./prefs.svelte";
import { NUMBERED_TABS, visibleTabs } from "./tabs.svelte";

export const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export interface KeyCommand {
  id: string;
  group: string;
  label: string;
  /** Default combos; the first is the one shown in tooltips and the menu. */
  keys: string[];
  /** Can't be rebound (⌘, ⌘W, and the fixed keys below). */
  fixed?: boolean;
  /** A key handled where it applies (Esc, Enter, the arrows), shown for reference. */
  info?: boolean;
  /** False: never fires while typing in a text field (⌘↩, ⌘⌫ and ⌘Z there are the field's own). */
  editing?: false;
}

const tabCommands: KeyCommand[] = [
  ...Array.from({ length: NUMBERED_TABS }, (_, i) => ({ id: `tab-${i + 1}`, group: "Window", label: `Tab ${i + 1}`, keys: [`Mod+${i + 1}`] })),
  { id: "tab-last", group: "Window", label: "Last tab", keys: ["Mod+9"] },
];

/** Every command, grouped, in the order the sheet and Settings list them. */
export const COMMANDS: KeyCommand[] = [
  { id: "palette", group: "General", label: "Command palette", keys: ["Mod+K"] },
  { id: "settings", group: "General", label: "Settings", keys: ["Mod+,"], fixed: true },
  { id: "shortcuts", group: "General", label: "Keyboard shortcuts", keys: ["Mod+/"] },
  { id: "close", group: "General", label: "Close the preview or pane", keys: ["Mod+W"], fixed: true },
  { id: "escape", group: "General", label: "Close a popover or the palette; in the preview, go back; with nothing open, stop the chat's turn", keys: ["Escape"], fixed: true, info: true },
  ...tabCommands,
  { id: "toggle-sidebar", group: "Window", label: "Expand or collapse the sidebar", keys: ["Mod+B"] },
  { id: "toggle-right-pane", group: "Window", label: "Show or hide the right pane", keys: ["Mod+Alt+B", "Mod+\\"] },
  { id: "new-chat", group: "Chat", label: "New chat", keys: ["Mod+N"] },
  { id: "chat-back", group: "Chat", label: "Previous chat (in a nested preview: back)", keys: ["Mod+["] },
  { id: "chat-forward", group: "Chat", label: "Next chat", keys: ["Mod+]"] },
  { id: "find", group: "Chat", label: "Find in chat", keys: ["Mod+F"] },
  { id: "jump-latest", group: "Chat", label: "Jump to the latest message", keys: ["Mod+ArrowDown"], editing: false },
  { id: "stop", group: "Chat", label: "Stop the running turn (or the game)", keys: ["Mod+."] },
  { id: "add-to-chat", group: "Chat", label: "Add the selection to the chat", keys: ["Mod+L"] },
  { id: "voice", group: "Chat", label: "Voice input: start or stop", keys: ["Mod+Alt+V"] },
  { id: "send", group: "Chat", label: "Send", keys: ["Enter", "Mod+Enter"], fixed: true, info: true },
  { id: "review-move", group: "Review", label: "Next / previous change in the list", keys: ["ArrowDown", "ArrowUp"], fixed: true, info: true },
  { id: "review-accept", group: "Review", label: "Accept the selected change", keys: ["Mod+Enter"], editing: false },
  { id: "review-discard", group: "Review", label: "Discard the selected change", keys: ["Mod+Backspace"], editing: false },
  { id: "review-undo", group: "Review", label: "Undo the last decision", keys: ["Mod+Z"], editing: false },
  // The diff sheet (src/diff): a change's files, opened from the inspector's Files tab.
  { id: "diff-next-file", group: "Changes", label: "Next file", keys: ["Mod+Alt+ArrowDown"] },
  { id: "diff-prev-file", group: "Changes", label: "Previous file", keys: ["Mod+Alt+ArrowUp"] },
  { id: "diff-mode", group: "Changes", label: "Unified or split", keys: ["Mod+Alt+U"], editing: false },
  { id: "diff-expand", group: "Changes", label: "Expand every unchanged run", keys: ["Mod+Alt+E"], editing: false },
  { id: "diff-preview", group: "Changes", label: "Preview the file", keys: ["Mod+Alt+P"], editing: false },
  // The Files view (src/files): code and text files are editable; a save is your own change.
  { id: "quick-open", group: "Files", label: "Go to file (: a line, @ a symbol)", keys: ["Mod+P"] },
  { id: "find-in-files", group: "Files", label: "Search in files", keys: ["Mod+Shift+F"] },
  { id: "go-to-line", group: "Files", label: "Go to line", keys: ["Mod+G"] },
  { id: "files-move", group: "Files", label: "Move through the files, assets or timeline", keys: ["ArrowDown", "ArrowUp"], fixed: true, info: true },
  // The editor's own keys (files/Editor.svelte): shown in the sheet, handled in the editor.
  { id: "files-save", group: "Files", label: "Save your edit (a change on the Timeline)", keys: ["Mod+S"], fixed: true, info: true },
  { id: "files-find", group: "Files", label: "Find in the file", keys: ["Mod+F"], fixed: true, info: true },
  { id: "files-replace", group: "Files", label: "Find and replace in the file", keys: ["Mod+Alt+F"], fixed: true, info: true },
  { id: "files-undo", group: "Files", label: "Undo, redo an edit", keys: ["Mod+Z", "Mod+Shift+Z"], fixed: true, info: true },
  // The scene view (src/scene): a scene open beside its chat.
  { id: "scene-open", group: "Scenes", label: "Open a scene beside the chat", keys: ["Mod+Shift+O"] },
  { id: "scene-nodes", group: "Scenes", label: "Show or hide the scene's nodes", keys: ["Mod+Shift+L"] },
  { id: "scene-undo", group: "Scenes", label: "Undo, redo your move of a node", keys: ["Mod+Z", "Mod+Shift+Z"], fixed: true, info: true },
  // The Whiteboard (src/whiteboard): only while it shows.
  { id: "board-fit", group: "Whiteboard", label: "Fit everything", keys: ["Mod+0"], editing: false },
  { id: "board-zoom-in", group: "Whiteboard", label: "Zoom in", keys: ["Mod+=", "Mod+Shift+="], editing: false },
  { id: "board-zoom-out", group: "Whiteboard", label: "Zoom out", keys: ["Mod+-"], editing: false },
  { id: "new-project", group: "Projects", label: "New project", keys: ["Mod+Shift+N"] },
  { id: "open-project", group: "Projects", label: "Open project", keys: ["Mod+O"] },
  { id: "open-godot", group: "Projects", label: "Open in Godot", keys: ["Mod+Shift+G"] },
  // Play (lib/play.svelte.ts): the game runs as a process of the app's own.
  { id: "play", group: "Run", label: "Play the main scene", keys: ["Mod+R"] },
  { id: "play-scene", group: "Run", label: "Play a scene…", keys: ["Mod+Shift+R"] },
  { id: "play-stop", group: "Run", label: "Stop the game", keys: [] },
];

const BY_ID = new Map(COMMANDS.map((c) => [c.id, c]));
export const command = (id: string): KeyCommand | undefined => BY_ID.get(id);
/** Groups in order, for the sheet and Settings. */
export const GROUPS = [...new Set(COMMANDS.map((c) => c.group))];

/** Whether a command takes a binding of the user's. */
export const rebindable = (c: KeyCommand) => !c.fixed && !c.info;

// ---------- combos ----------

const ORDER = ["Mod", "Alt", "Shift"];
/** A combo in its one written form ("Shift+Mod+n" → "Mod+Shift+N"). */
export function normalize(combo: string): string {
  const parts = combo.split("+");
  // "Mod++" would be a plus key; we write it "=" with Shift instead.
  const key = parts.pop() ?? "";
  const mods = new Set(parts.map((p) => (p === "Ctrl" || p === "Cmd" || p === "Meta" ? "Mod" : p === "Option" ? "Alt" : p)));
  const k = key.length === 1 ? key.toUpperCase() : key;
  return [...ORDER.filter((m) => mods.has(m)), k].join("+");
}

const CODE_CHARS: Record<string, string> = {
  Period: ".", Comma: ",", Slash: "/", Backslash: "\\", BracketLeft: "[", BracketRight: "]",
  Equal: "=", Minus: "-", Backquote: "`", Semicolon: ";", Quote: "'", NumpadAdd: "=", NumpadSubtract: "-",
};
const NAMED = new Set([
  "Enter", "Backspace", "Delete", "Escape", "Tab", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight",
  "Home", "End", "PageUp", "PageDown", ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
]);
const MODIFIER_KEYS = new Set(["Meta", "Control", "Shift", "Alt", "AltGraph", "CapsLock", "Fn", "OS", "Hyper", "Super"]);

/** The key a press is on: by its place for letters, digits and punctuation, since ⌥
 *  and ⇧ change what they type (⌥B is "∫" on a Mac layout). */
function keyName(e: KeyboardEvent): string | null {
  const code = e.code ?? "";
  const letter = /^Key([A-Z])$/.exec(code);
  if (letter) return letter[1];
  const digit = /^(?:Digit|Numpad)([0-9])$/.exec(code);
  if (digit) return digit[1];
  if (code in CODE_CHARS) return CODE_CHARS[code];
  if (e.key === " " || code === "Space") return "Space";
  if (NAMED.has(e.key)) return e.key;
  if (e.key && e.key.length === 1) return e.key === "+" ? "=" : e.key.toUpperCase();
  return null;
}

/** The combo a key press means; null for a modifier on its own. ⌘ or Ctrl is Mod
 *  (Playwright and some keyboards send Ctrl on macOS too). */
export function comboOf(e: KeyboardEvent): string | null {
  if (MODIFIER_KEYS.has(e.key)) return null;
  const key = keyName(e);
  if (!key) return null;
  return [e.metaKey || e.ctrlKey ? "Mod" : "", e.altKey ? "Alt" : "", e.shiftKey ? "Shift" : "", key].filter(Boolean).join("+");
}

const GLYPH_MAC: Record<string, string> = {
  ArrowUp: "↑", ArrowDown: "↓", ArrowLeft: "←", ArrowRight: "→", Enter: "↩", Backspace: "⌫", Delete: "⌦", Escape: "Esc", Tab: "⇥", Space: "Space",
};
const GLYPH: Record<string, string> = { ...GLYPH_MAC, Enter: "Enter", Backspace: "Backspace", Delete: "Delete", Tab: "Tab" };

/** A combo as shown: ⌥⇧⌘K on macOS, Ctrl+Alt+Shift+K elsewhere. */
export function keyLabel(combo: string): string {
  const parts = normalize(combo).split("+");
  const key = parts.pop() ?? "";
  const shown = (isMac ? GLYPH_MAC : GLYPH)[key] ?? key;
  if (isMac) return `${parts.includes("Alt") ? "⌥" : ""}${parts.includes("Shift") ? "⇧" : ""}${parts.includes("Mod") ? "⌘" : ""}${shown}`;
  return [parts.includes("Mod") ? "Ctrl" : "", parts.includes("Alt") ? "Alt" : "", parts.includes("Shift") ? "Shift" : "", shown].filter(Boolean).join("+");
}

/** Combos a text field keeps for itself: they never run a command while typing. */
const TEXT_COMBOS = new Set([
  "Mod+Z", "Mod+Shift+Z", "Mod+Y", "Mod+A", "Mod+C", "Mod+V", "Mod+X", "Mod+Enter", "Mod+Backspace", "Mod+Delete",
  "Mod+ArrowLeft", "Mod+ArrowRight", "Mod+ArrowUp", "Mod+ArrowDown",
  "Mod+Shift+ArrowLeft", "Mod+Shift+ArrowRight", "Mod+Shift+ArrowUp", "Mod+Shift+ArrowDown",
]);

/** Combos the system or the app keeps: they can't be taken. */
const RESERVED: Record<string, string> = {
  "Mod+Q": "quits apps", "Mod+H": "hides the app", "Mod+Alt+H": "hides other apps", "Mod+M": "minimises the window",
  "Mod+W": "closes", "Mod+,": "opens Settings", "Mod+Alt+Escape": "force-quits apps", "Mod+Tab": "switches apps",
  "Mod+Shift+Tab": "switches apps", "Mod+`": "switches windows", "Mod+Space": "opens system search",
  "Mod+Shift+3": "takes a screenshot", "Mod+Shift+4": "takes a screenshot", "Mod+Shift+5": "takes a screenshot",
  "Mod+C": "copies", "Mod+V": "pastes", "Mod+X": "cuts", "Mod+A": "selects all",
};

/** Why a combo can't be a shortcut, or "" when it can. */
export function refusal(combo: string): string {
  const c = normalize(combo);
  if (!c.startsWith("Mod+")) return `Shortcuts use ${isMac ? "⌘" : "Ctrl"} with another key`;
  if (c in RESERVED) return `${keyLabel(c)} is reserved: it ${RESERVED[c]}`;
  return "";
}

/** Whether a field takes typing (no shortcut but the ⌘ combos meant for inputs fires there). */
export function isEditable(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null;
  if (!el || !el.tagName) return false;
  if (el.isContentEditable || el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
  if (el.tagName !== "INPUT") return false;
  const type = (el as HTMLInputElement).type;
  return !["checkbox", "radio", "button", "submit", "reset", "range", "color", "file"].includes(type);
}

/** Whether `combo` may run `id` while typing in a field. */
export function firesWhileTyping(id: string, combo: string): boolean {
  return command(id)?.editing !== false && !TEXT_COMBOS.has(combo);
}

// ---------- bindings ----------

interface Table {
  byId: Map<string, string[]>;
  byCombo: Map<string, string>;
}
let source: Record<string, string[]> | null = null;
let table: Table = { byId: new Map(), byCombo: new Map() };

/** The user's bindings, cleaned: known, rebindable ids; valid, unique combos. */
function cleaned(overrides: Record<string, string[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  const taken = new Set<string>();
  for (const [id, combos] of Object.entries(overrides)) {
    const c = command(id);
    if (!c || !rebindable(c)) continue;
    out[id] = [...new Set(combos.map(normalize))].filter((k) => !refusal(k) && !taken.has(k));
    for (const k of out[id]) taken.add(k);
  }
  return out;
}

/** Effective bindings, rebuilt when the saved ones change. Reading it subscribes to them. */
function current(): Table {
  const overrides = keyPrefs.overrides;
  if (overrides === source) return table;
  const own = cleaned(overrides);
  const byId = new Map<string, string[]>();
  const byCombo = new Map<string, string>();
  // The user's own first: a default they took elsewhere gives way.
  for (const [id, combos] of Object.entries(own)) {
    byId.set(id, combos);
    for (const k of combos) byCombo.set(k, id);
  }
  for (const c of COMMANDS) {
    if (byId.has(c.id)) continue;
    const combos = c.info ? c.keys : c.keys.filter((k) => !byCombo.has(k));
    byId.set(c.id, combos);
    if (!c.info) for (const k of combos) byCombo.set(k, c.id);
  }
  source = overrides;
  table = { byId, byCombo };
  return table;
}

/** The combos bound to a command, main one first. */
export function bindings(id: string): string[] {
  return current().byId.get(id) ?? [];
}
/** The command a combo runs, if any. */
export function commandAt(combo: string): string | undefined {
  return current().byCombo.get(combo);
}
/** The main combo of a command as shown ("" when it has none). */
export function shortcutLabel(id: string): string {
  const k = bindings(id)[0];
  return k ? keyLabel(k) : "";
}
/** A tooltip: "New chat (⌘N)", or just the text when the command has no shortcut. */
export function tip(text: string, id: string): string {
  const k = shortcutLabel(id);
  return k ? `${text} (${k})` : text;
}
/** Whether the user changed a command's keys. */
export function isCustom(id: string): boolean {
  return id in cleaned(keyPrefs.overrides);
}
/** A command's name as listed; a tab adds the view it goes to ("Tab 2: Review"). */
export function commandLabel(c: KeyCommand): string {
  const tabs = visibleTabs();
  const m = /^tab-(\d+|last)$/.exec(c.id);
  if (!m) return c.label;
  const t = m[1] === "last" ? tabs.at(-1) : tabs[Number(m[1]) - 1];
  return t ? `${c.label}: ${t.label}` : c.label;
}

/** Whether a command does anything now: a numbered tab only while that tab shows. */
export function applies(c: KeyCommand): boolean {
  const m = /^tab-(\d+)$/.exec(c.id);
  return !m || Number(m[1]) <= visibleTabs().length;
}

/** The other command a combo is bound to, if any. */
export function holder(combo: string, except: string): KeyCommand | undefined {
  const id = commandAt(normalize(combo));
  return id && id !== except ? command(id) : undefined;
}

function same(a: string[], b: string[]) {
  return a.length === b.length && a.every((k, i) => k === b[i]);
}
/** Save `own`, leaving out what equals a command's defaults. */
function save(own: Record<string, string[]>): boolean {
  const out: Record<string, string[]> = {};
  for (const [id, combos] of Object.entries(own)) if (!same(combos, command(id)?.keys ?? [])) out[id] = combos;
  return setKeyOverrides(out);
}

/** Bind `combo` to `id`. A command already on it gives it up: with `swap`, it takes
 *  `id`'s old main combo instead. False when it couldn't be saved or isn't allowed. */
export function bind(id: string, combo: string, swap = false): boolean {
  const c = command(id);
  const k = normalize(combo);
  if (!c || !rebindable(c) || refusal(k)) return false;
  const own: Record<string, string[]> = Object.fromEntries([...current().byId].filter(([i]) => rebindable(command(i)!)));
  const was = own[id] ?? [];
  const other = holder(k, id);
  if (other && !rebindable(other)) return false;
  if (other) {
    const give = swap ? was.find((w) => w !== k) : undefined;
    own[other.id] = [...new Set(own[other.id].map((x) => (x === k ? give : x)).filter((x): x is string => !!x))];
  }
  own[id] = [k];
  return save(own);
}

/** Back to the defaults; a command holding one of them gives it up (and goes back to
 *  its own defaults when that leaves it with none and they're free). */
export function resetBinding(id: string): boolean {
  const c = command(id);
  if (!c) return false;
  const own: Record<string, string[]> = Object.fromEntries([...current().byId].filter(([i]) => rebindable(command(i)!)));
  own[id] = c.keys;
  for (const [other, combos] of Object.entries(own)) {
    if (other === id || !combos.some((k) => c.keys.includes(k))) continue;
    const rest = combos.filter((k) => !c.keys.includes(k));
    const taken = (k: string) => Object.entries(own).some(([i, ks]) => i !== other && ks.includes(k));
    own[other] = rest.length ? rest : (command(other)?.keys ?? []).filter((k) => !taken(k));
  }
  return save(own);
}

/** Every command back to its defaults. */
export function resetAll(): boolean {
  return setKeyOverrides({});
}

// ---------- the menu bar ----------

const ACCEL_KEYS: Record<string, string> = { ArrowUp: "Up", ArrowDown: "Down", ArrowLeft: "Left", ArrowRight: "Right" };
/** A combo as a Tauri accelerator: "Mod+Alt+ArrowDown" → "CmdOrCtrl+Alt+Down". */
export function toAccelerator(combo: string): string {
  const parts = normalize(combo).split("+");
  const key = parts.pop() ?? "";
  return [...parts.map((p) => (p === "Mod" ? "CmdOrCtrl" : p)), ACCEL_KEYS[key] ?? key].join("+");
}

/** What menu.rs rebuilds the menu from: each command's main accelerator, and the tabs in order. */
export function menuBindings(): { bindings: Record<string, string | null>; tabs: string[] } {
  const out: Record<string, string | null> = {};
  for (const c of COMMANDS) {
    if (c.info) continue;
    const k = bindings(c.id)[0];
    out[c.id] = k ? toAccelerator(k) : null;
  }
  return { bindings: out, tabs: visibleTabs().map((t) => t.label) };
}
