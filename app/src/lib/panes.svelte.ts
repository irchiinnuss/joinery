// The two side panes: the chats sidebar and the right pane (inspector or preview).
//
// Each pane is open or collapsed and has a width the user can drag. Both are kept
// per window in localStorage. The sidebar never goes away: collapsed, it is a
// RAIL-wide strip of icons (project, New chat, Add-ons, the chats, the footer), so
// `side` means "full" and false means "rail". The right pane collapses to nothing.
// Narrow windows collapse the panes by themselves: below NARROW_RIGHT the right
// pane, below NARROW_SIDE the sidebar too (to the rail). Widening restores them,
// unless the user toggled a pane meanwhile: a toggle is the user's choice and
// stands at every width.
//
// The titlebar: on macOS the window draws its traffic lights over the app's top
// row (tauri.conf.json titleBarStyle "Overlay"), so that row leaves an inset for
// them, except in full screen, where macOS hides them. Linux and Windows keep the
// system's own title bar (GNOME draws client-side decorations, KDE server-side;
// both already give users their own buttons, theme and gestures), so no inset.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { cubicInOut, cubicOut } from "svelte/easing";
import { MS, reduced } from "./motion";

/** macOS (the same test as shortcuts.svelte.ts, kept here so the store can import this file). */
const isMac = typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
// The title row's metrics follow the platform (theme.css --titlebar-*): macOS's 52px row.
if (isMac && typeof document !== "undefined") document.documentElement.dataset.platform = "mac";

export type Pane = "side" | "right";

/** Width limits in px. The right pane is also held to half the window (rightMax). */
export const LIMITS: Record<Pane, { min: number; max: number }> = {
  side: { min: 200, max: 420 },
  right: { min: 320, max: 720 },
};
/** The collapsed sidebar: an icon rail this wide (DESIGN.md spacing.sidebar-rail). */
export const RAIL = 52;
/** Dragging the sidebar's edge in past this (from the window's left) folds it to
 *  the rail; dragging the rail's edge out past it opens the sidebar again. Between
 *  it and the sidebar's minimum the edge holds at the minimum, so it never flickers. */
export const SNAP = 120;
/** The centre column is never narrower than this while the panes can give way. */
export const CENTRE_MIN = 480;
/** Below these window widths a pane collapses by itself. */
export const NARROW_RIGHT = 1100;
export const NARROW_SIDE = 860;
/** One keyboard step on a focused resize handle; Shift moves four. */
export const STEP = 16;

/** The width a pane has until the user drags it (DESIGN.md spacing.sidebar / spacing.inspector). */
export function defaultWidth(pane: Pane, windowWidth = innerWidth): number {
  if (pane === "side") return windowWidth > 1440 ? 248 : windowWidth > NARROW_RIGHT ? 224 : 208;
  return windowWidth > 1440 ? 392 : windowWidth > NARROW_RIGHT ? 360 : 320;
}

interface Saved {
  side: boolean;
  right: boolean;
  sideW: number | null;
  rightW: number | null;
}

function windowLabel(): string {
  try {
    return getCurrentWindow().label || "main";
  } catch {
    return "main"; // not in the desktop app
  }
}
const key = () => `joinery.panes:${windowLabel()}`;

function read(): Saved {
  const out: Saved = { side: true, right: true, sideW: null, rightW: null };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(key()) ?? "{}");
    if (raw && typeof raw === "object") {
      const r = raw as Record<string, unknown>;
      if (typeof r.side === "boolean") out.side = r.side;
      if (typeof r.right === "boolean") out.right = r.right;
      if (typeof r.sideW === "number") out.sideW = limit("side", r.sideW);
      if (typeof r.rightW === "number") out.rightW = limit("right", r.rightW);
    }
  } catch {
    /* unreadable: the defaults */
  }
  return out;
}

/** Within the pane's fixed limits (what is saved; the window may hold it narrower). */
function limit(pane: Pane, w: number): number {
  return Math.round(Math.min(LIMITS[pane].max, Math.max(LIMITS[pane].min, w)));
}

const saved = $state<Saved>(read());
const win = $state({
  width: typeof innerWidth === "number" ? innerWidth : 1440,
  fullscreen: false,
  /** A toggle made while the window was narrow, until it is widened again. */
  sideOverride: null as boolean | null,
  rightOverride: null as boolean | null,
  /** Whether the right pane is on screen (its handle is mounted): the current
   *  view may have none, and then the sidebar has the room. */
  rightShown: false,
});
/** The right-pane toggle's target. A view whose right-hand panel is its own (the
 *  Whiteboard's focus panel) claims the toggle while it shows; otherwise it is the
 *  right pane, and a view with no right pane at all (App's `hasRight`) hides it. */
export interface RightOwner {
  /** Whether there is a panel to show now (the Whiteboard: some work on it). */
  has(): boolean;
  open(): boolean;
  toggle(): void;
}
// Raw: the owner is kept as given (a proxy of it would never equal it on release).
let right = $state.raw({ owner: null as RightOwner | null, available: true });
/** Claim the right-pane toggle for a view's own panel; returns the release. */
export function claimRight(owner: RightOwner): () => void {
  right = { ...right, owner };
  return () => {
    if (right.owner === owner) right = { ...right, owner: null };
  };
}
/** Whether the current view has a right pane (App.svelte says, from its view). */
export function setRightAvailable(available: boolean) {
  if (right.available !== available) right = { ...right, available };
}

/** Right-pane handles mounted (one leaving while another arrives counts both). */
let rightHandles = 0;

function save() {
  try {
    localStorage.setItem(key(), JSON.stringify(saved));
  } catch {
    /* a convenience only */
  }
}

const narrow = (pane: Pane) => win.width < (pane === "side" ? NARROW_SIDE : NARROW_RIGHT);

/** The right pane's widest: 720px, and never more than half the window. */
const rightMax = () => Math.max(LIMITS.right.min, Math.min(LIMITS.right.max, Math.floor(win.width / 2)));
/** Room the panes share, leaving the centre its minimum. */
const room = () => win.width - CENTRE_MIN;

/** The widths on screen, worked out from the saved ones and the window: the right
 *  pane gives way first, down to its minimum, then the sidebar. Saved widths stay
 *  as they are, so widening the window brings them back. */
function fit(): { side: number; right: number } {
  const sideOpen = panes.side;
  let side = sideOpen ? limit("side", saved.sideW ?? defaultWidth("side", win.width)) : RAIL;
  let right = Math.min(limit("right", saved.rightW ?? defaultWidth("right", win.width)), rightMax());
  const shown = win.rightShown ? right : 0;
  let over = side + shown - room();
  if (over > 0 && win.rightShown) {
    const give = Math.min(over, right - LIMITS.right.min);
    right -= give;
    over -= give;
  }
  if (over > 0 && sideOpen) side -= Math.min(over, side - LIMITS.side.min);
  return { side, right };
}

/** Read-only view of the panes for components. */
export const panes = {
  get side(): boolean {
    return narrow("side") ? (win.sideOverride ?? false) : saved.side;
  },
  get right(): boolean {
    return narrow("right") ? (win.rightOverride ?? false) : saved.right;
  },
  /** The full sidebar's width (also while it is a rail: the width it opens to). */
  get sideWidth(): number {
    return this.side ? fit().side : limit("side", saved.sideW ?? defaultWidth("side", win.width));
  },
  /** The sidebar's column: its width when full, the rail's when collapsed. */
  get sideColumn(): number {
    return this.side ? fit().side : RAIL;
  },
  get rightWidth(): number {
    return fit().right;
  },
  /** Whether the right-pane toggle has anything to show or hide in this view. */
  get rightAvailable(): boolean {
    return right.owner ? right.owner.has() : right.available;
  },
  /** Whether what the toggle controls is open: the right pane, or the view's own panel. */
  get rightOpen(): boolean {
    return right.owner ? right.owner.open() : this.right && right.available;
  },
  /** Whether a view's own panel has the toggle (the Whiteboard's focus panel). */
  get rightOwned(): boolean {
    return !!right.owner;
  },
  /** Whether the top row leaves room for the macOS traffic lights. */
  get inset(): boolean {
    return isMac && !win.fullscreen;
  },
};

/** Open or close a pane, as the user's choice. */
export function setPane(pane: Pane, open: boolean) {
  if (pane === "side") {
    saved.side = open;
    if (narrow("side")) win.sideOverride = open;
  } else {
    saved.right = open;
    if (narrow("right")) win.rightOverride = open;
  }
  save();
}
export function togglePane(pane: Pane) {
  if (pane === "right") {
    // The view's own panel, when it has one; nothing at all in a view without a right pane.
    if (right.owner) return right.owner.has() ? right.owner.toggle() : undefined;
    if (!right.available) return;
  }
  setPane(pane, !panes[pane]);
}
/** Show the right pane for something the user just picked (a change, an asset, a file). */
export function revealRight() {
  if (!panes.right) setPane("right", true);
}

/** The widest a pane can be dragged now: its limit, half the window for the right
 *  pane, and what leaves the centre its minimum beside the other pane. */
export function maxWidth(pane: Pane): number {
  if (pane === "side") {
    const other = win.rightShown ? fit().right : 0;
    return Math.max(LIMITS.side.min, Math.min(LIMITS.side.max, room() - other));
  }
  return Math.max(LIMITS.right.min, Math.min(rightMax(), room() - panes.sideColumn));
}

/** Set a pane's width (held within its limits and the window's room). `persist`
 *  false while dragging: the width is saved once, when the drag ends. */
export function setWidth(pane: Pane, w: number, persist = true) {
  const v = Math.round(Math.max(LIMITS[pane].min, Math.min(maxWidth(pane), w)));
  if (pane === "side") saved.sideW = v;
  else saved.rightW = v;
  if (persist) save();
}
/** Save the panes now (the end of a drag). */
export function savePanes() {
  save();
}
/** The right pane's handle says when the pane is on screen (it is mounted with it). */
export function setRightShown(shown: boolean) {
  rightHandles = Math.max(0, rightHandles + (shown ? 1 : -1));
  win.rightShown = rightHandles > 0;
}
/** Back to the default width (double-click on the edge). */
export function resetWidth(pane: Pane) {
  if (pane === "side") saved.sideW = null;
  else saved.rightW = null;
  save();
}

let started = false;
/** Follow the window's width and full screen; once, from App.svelte. */
export function initPanes() {
  if (started || typeof window === "undefined") return;
  started = true;
  let wasNarrow = { side: narrow("side"), right: narrow("right") };
  const onResize = () => {
    win.width = innerWidth;
    // Crossing a breakpoint ends a toggle made on the other side of it, so a
    // pane the window collapsed comes back when it is wide again.
    const now = { side: narrow("side"), right: narrow("right") };
    if (now.side !== wasNarrow.side) win.sideOverride = null;
    if (now.right !== wasNarrow.right) win.rightOverride = null;
    wasNarrow = now;
    void checkFullscreen();
  };
  addEventListener("resize", onResize);
  void checkFullscreen();
}

async function checkFullscreen() {
  if (!isMac) return;
  try {
    // The window command itself: getCurrentWindow() needs metadata a test harness doesn't have.
    win.fullscreen = Boolean(await invoke("plugin:window|is_fullscreen", { label: windowLabel() }));
  } catch {
    win.fullscreen = false; // not in the desktop app
  }
}

// ---------- motion ----------
// A pane's column appears or goes in one step (one reflow of the centre); only
// its content moves, with transform and opacity: it slides 12px in from its
// window edge and fades (200ms ease-out), and leaves the same way, 20% quicker
// (140ms ease-in-out). Nothing moves with reduced motion.
//
// The sidebar between full and rail: its column also changes in one step, while
// the sidebar itself (absolutely placed in the column, over the centre while it
// shrinks) eases its width and fades its labels (Sidebar.svelte's CSS).

/** Svelte in:/out: transition for a pane slot. `edge` is the window edge it folds into. */
export function paneSlide(_node: Element, { edge, out = false }: { edge: Pane; out?: boolean }) {
  const dx = edge === "side" ? -12 : 12;
  return {
    duration: reduced() ? 0 : out ? MS.exit : MS.slow,
    easing: out ? cubicInOut : cubicOut,
    css: (t: number) => `opacity: ${t}; transform: translateX(${(1 - t) * dx}px);`,
  };
}
