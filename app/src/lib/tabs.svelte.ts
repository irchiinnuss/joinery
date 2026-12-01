// The top row's view tabs, in the order shown (SegNav.svelte). ⌘1–⌘8 go to the
// tab at that place and ⌘9 to the last one, as in a browser; the menu bar's View
// items follow the same list (lib/keymap.svelte.ts sends it to menu.rs). A tab
// added later goes through `addTab`, and every
// index, the menu and the ⌘/ sheet follow.
import type { View } from "./store.svelte";

export interface Tab {
  view: View;
  label: string;
}

const BASE: Tab[] = [
  { view: "chat", label: "Chat" },
  { view: "review", label: "Review" },
  { view: "assets", label: "Assets" },
  { view: "files", label: "Files" },
  { view: "timeline", label: "Timeline" },
  { view: "whiteboard", label: "Whiteboard" },
  // Always shown: before the project has a remote it offers "Share with a team…".
  { view: "team", label: "Team" },
  // Export: the game built for the platforms it runs on, with Godot's own exporter.
  { view: "export", label: "Export" },
];

const extra = $state<{ list: Tab[] }>({ list: [] });

/** The tabs shown, left to right. */
export function visibleTabs(): Tab[] {
  return extra.list.length ? [...BASE, ...extra.list] : BASE;
}

/** Show another tab after the others (and the tests' stand-in for a future one). */
export function addTab(tab: Tab) {
  if (!visibleTabs().some((t) => t.label === tab.label)) extra.list = [...extra.list, tab];
}
export function removeTab(label: string) {
  extra.list = extra.list.filter((t) => t.label !== label);
}

/** Numbered tabs with a shortcut of their own; ⌘9 is always the last tab. */
export const NUMBERED_TABS = 8;
