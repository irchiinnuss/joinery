import { mount } from "svelte";
import { perfMark } from "./lib/api";
import "./lib/theme.css";
// Local preferences (text size, reduce motion, accent) apply before the first paint.
import { startPrefs } from "./lib/prefs.svelte";
startPrefs();

// No web page menu (Reload, Inspect Element) on a right-click: a place with its own menu
// opens that (lib/contextMenu.svelte.ts); typed text and a selection keep the system's
// Cut / Copy / Paste.
window.addEventListener("contextmenu", (e) => {
  if (e.defaultPrevented) return;
  const at = e.target instanceof Element ? e.target : null;
  if (at?.closest("input, textarea, [contenteditable], .ed")) return;
  if (window.getSelection()?.toString()) return;
  e.preventDefault();
});

// When the UI's code starts running (the webview is up).
void perfMark("ui-start");
import App from "./App.svelte";

const target = document.getElementById("app");
if (!target) throw new Error("No #app element.");

export default mount(App, { target });
