import { mount } from "svelte";
import { perfMark } from "./lib/api";
import "./lib/theme.css";
// Local preferences (text size, reduce motion, accent) apply before the first paint.
import { startPrefs } from "./lib/prefs.svelte";
startPrefs();

// When the UI's code starts running (the webview is up).
void perfMark("ui-start");
import App from "./App.svelte";

const target = document.getElementById("app");
if (!target) throw new Error("No #app element.");

export default mount(App, { target });
