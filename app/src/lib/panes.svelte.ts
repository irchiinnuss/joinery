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

export type Pane = "side" | "right";

/** Width limits in px (DESIGN.md Layout). */
export const LIMITS: Record<Pane, { min: number; max: number }> = {
  side: { min: 200, max: 360 },
  right: { min: 320, max: 560 },
};
/** The collapsed sidebar: an icon rail this wide (DESIGN.md spacing.sidebar-rail). */
export const RAIL = 52;
/** Below these window widths a pane collapses by itself. */
export const NARROW_RIGHT = 1100;
export const NARROW_SIDE = 860;
/** One keyboard step on a focused resize handle; Shift moves four. */
export const STEP = 8;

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
      if (typeof r.sideW === "number") out.sideW = clamp("side", r.sideW);
      if (typeof r.rightW === "number") out.rightW = clamp("right", r.rightW);
    }
  } catch {
    /* unreadable: the defaults */
  }
  return out;
}

function clamp(pane: Pane, w: number): number {
  return Math.round(Math.min(LIMITS[pane].max, Math.max(LIMITS[pane].min, w)));
}

const saved = $state<Saved>(read());
const win = $state({
  width: typeof innerWidth === "number" ? innerWidth : 1440,
  fullscreen: false,
  /** A toggle made while the window was narrow, until it is widened again. */
  sideOverride: null as boolean | null,
  rightOverride: null as boolean | null,
});

function save() {
  try {
    localStorage.setItem(key(), JSON.stringify(saved));
  } catch {
    /* a convenience only */
  }
}

const narrow = (pane: Pane) => win.width < (pane === "side" ? NARROW_SIDE : NARROW_RIGHT);

/** Read-only view of the panes for components. */
export const panes = {
  get side(): boolean {
    return narrow("side") ? (win.sideOverride ?? false) : saved.side;
  },
  get right(): boolean {
    return narrow("right") ? (win.rightOverride ?? false) : saved.right;
  },
  get sideWidth(): number {
    return saved.sideW ?? defaultWidth("side", win.width);
  },
  /** The sidebar's column: its width when full, the rail's when collapsed. */
  get sideColumn(): number {
    return this.side ? this.sideWidth : RAIL;
  },
  get rightWidth(): number {
    return saved.rightW ?? defaultWidth("right", win.width);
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
  setPane(pane, !panes[pane]);
}
/** Show the right pane for something the user just picked (a change, an asset, a file). */
export function revealRight() {
  if (!panes.right) setPane("right", true);
}

export function setWidth(pane: Pane, w: number) {
  if (pane === "side") saved.sideW = clamp(pane, w);
  else saved.rightW = clamp(pane, w);
  save();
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
