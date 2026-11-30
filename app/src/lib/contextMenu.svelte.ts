// The app's own context menu (DESIGN.md menu, components/ContextMenu.svelte).
//
// The webview's default menu (Reload, Inspect Element, …) never shows. A right-click
// on something the app knows (a chat row, an asset, a file, a project) opens that
// target's actions: its component calls openContextMenu(e, items). Anywhere else the
// window's own listener (installContextMenu) decides: a text field gets Cut, Copy,
// Paste and Select all; selected text gets Copy; everything else gets nothing.
import { invoke } from "@tauri-apps/api/core";

export interface MenuAction {
  label: string;
  /** An Icon.svelte name. */
  icon?: string;
  /** A shortcut shown muted on the right (e.g. "⌘C"). */
  hint?: string;
  disabled?: boolean;
  /** A destructive action (Delete): coloured as such. */
  danger?: boolean;
  run: () => void | Promise<void>;
}
export type MenuEntry = MenuAction | "sep";

export const contextMenu = $state<{ open: boolean; x: number; y: number; items: MenuEntry[]; label: string }>({
  open: false,
  x: 0,
  y: 0,
  items: [],
  label: "",
});

/** Where focus was before the menu opened, given back when it closes. */
let returnFocus: HTMLElement | null = null;

/** Open the menu at the pointer (or at `at`, for the keyboard's context-menu key). */
export function openContextMenu(e: MouseEvent | { clientX: number; clientY: number }, items: MenuEntry[], label = "Actions") {
  if ("preventDefault" in e) {
    e.preventDefault();
    e.stopPropagation();
  }
  const list = tidy(items);
  if (!list.length) return closeContextMenu();
  returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
  contextMenu.x = e.clientX;
  contextMenu.y = e.clientY;
  contextMenu.items = list;
  contextMenu.label = label;
  contextMenu.open = true;
}

export function closeContextMenu(restore = true) {
  if (!contextMenu.open) return;
  contextMenu.open = false;
  contextMenu.items = [];
  if (restore && returnFocus?.isConnected) returnFocus.focus({ preventScroll: true });
  returnFocus = null;
}

/** No separator first, last or twice in a row. */
function tidy(items: MenuEntry[]): MenuEntry[] {
  const out: MenuEntry[] = [];
  for (const it of items) {
    if (it === "sep" && (!out.length || out[out.length - 1] === "sep")) continue;
    out.push(it);
  }
  while (out.length && out[out.length - 1] === "sep") out.pop();
  return out;
}

const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
const key = (k: string) => (isMac ? `⌘${k}` : `Ctrl+${k}`);

type Field = HTMLInputElement | HTMLTextAreaElement;
const TEXT_INPUTS = new Set(["text", "search", "url", "email", "tel", "password", "number", ""]);

function editable(el: Element | null): Field | HTMLElement | null {
  if (!el) return null;
  if (el instanceof HTMLTextAreaElement) return el;
  if (el instanceof HTMLInputElement && TEXT_INPUTS.has(el.type)) return el;
  const ce = el.closest<HTMLElement>("[contenteditable=''], [contenteditable='true'], [contenteditable='plaintext-only']");
  return ce;
}

/** Copy text to the clipboard (the webview's own writer; it needs no permission). */
export async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    // An older webview: a hidden field and execCommand.
    const t = document.createElement("textarea");
    t.value = text;
    t.style.position = "fixed";
    t.style.opacity = "0";
    document.body.append(t);
    t.select();
    document.execCommand("copy");
    t.remove();
  }
}

/** The clipboard's text: the backend reads it (no second "Paste" click on macOS). */
async function readClipboard(): Promise<string> {
  try {
    return await invoke<string>("clipboard_read_text");
  } catch {
    return (await navigator.clipboard.readText().catch(() => "")) ?? "";
  }
}

/** Put `text` in place of a field's selection, as typing would (undo and input events kept). */
function insert(el: Field | HTMLElement, text: string) {
  el.focus();
  const done = text ? document.execCommand("insertText", false, text) : document.execCommand("delete");
  if (!done && "setRangeText" in el) {
    el.setRangeText(text, el.selectionStart ?? 0, el.selectionEnd ?? 0, "end");
    el.dispatchEvent(new Event("input", { bubbles: true }));
  }
}

/** The menu for a text field: Cut, Copy, Paste, Select all. */
export function fieldItems(el: Field | HTMLElement): MenuEntry[] {
  const field = "value" in el ? (el as Field) : null;
  const selected = field ? (field.selectionEnd ?? 0) > (field.selectionStart ?? 0) : !!getSelection()?.toString();
  const readOnly = field ? field.readOnly || field.disabled : el.getAttribute("contenteditable") === "false";
  const secret = field instanceof HTMLInputElement && field.type === "password";
  const chosen = () => (field ? field.value.slice(field.selectionStart ?? 0, field.selectionEnd ?? 0) : (getSelection()?.toString() ?? ""));
  return [
    { label: "Cut", icon: "scissors", hint: key("X"), disabled: !selected || readOnly || secret, run: async () => { await copyText(chosen()); insert(el, ""); } },
    { label: "Copy", icon: "copy", hint: key("C"), disabled: !selected || secret, run: () => copyText(chosen()) },
    { label: "Paste", icon: "paste", hint: key("V"), disabled: readOnly, run: async () => { const t = await readClipboard(); if (t) insert(el, t); } },
    "sep",
    { label: "Select all", icon: "selectAll", hint: key("A"), run: () => { el.focus(); if (field) field.select(); else document.execCommand("selectAll"); } },
  ];
}

/** The window's listener: every right-click the app didn't claim. */
function onContextMenu(e: MouseEvent) {
  if (e.defaultPrevented) return; // a target opened its own menu (or a canvas handles it)
  e.preventDefault();
  const target = e.target instanceof Element ? e.target : null;
  const field = editable(target);
  if (field) {
    // A field's selection stays as it is, so Copy copies what the user chose.
    return openContextMenu(e, fieldItems(field), "Edit");
  }
  const text = getSelection()?.toString() ?? "";
  if (text.trim()) return openContextMenu(e, [{ label: "Copy", icon: "copy", hint: key("C"), run: () => copyText(text) }], "Selection");
  closeContextMenu(false);
}

let installed = false;
/** Install once, at start-up (App.svelte). */
export function installContextMenu() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  // Bubble phase: a target's own handler runs first and claims the event.
  window.addEventListener("contextmenu", onContextMenu);
}

/** The selected text inside `root`, if the user selected some there (for target menus). */
export function selectionIn(root: Element): string {
  const s = getSelection();
  if (!s || s.isCollapsed || !s.anchorNode || !root.contains(s.anchorNode)) return "";
  return s.toString();
}

/** A target menu starts with Copy when the user right-clicks their own selection. */
export function withSelection(e: MouseEvent, items: MenuEntry[]): MenuEntry[] {
  const root = e.currentTarget instanceof Element ? e.currentTarget : null;
  const text = root ? selectionIn(root) : "";
  return text.trim() ? [{ label: "Copy", icon: "copy", hint: key("C"), run: () => copyText(text) }, "sep", ...items] : items;
}

/** A small dialog a menu action asks first (Rename…, Delete…), shown by ContextMenu.svelte. */
export interface Ask {
  title: string;
  /** Rename: the field's label and starting text; a confirmation has none. */
  field?: { label: string; value: string };
  body?: string;
  confirm: string;
  danger?: boolean;
  done: (value: string) => void | Promise<void>;
}
export const asking = $state<{ ask: Ask | null }>({ ask: null });
export function ask(a: Ask) {
  asking.ask = a;
}
