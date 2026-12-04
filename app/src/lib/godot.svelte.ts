// "Open in Godot": the whole project in the Joinery Godot editor (src-tauri/src/godot_editor.rs).
//
// The editor opens in its own window; an editor already open on the project is
// brought forward instead. The button's dot shows whether an editor is open. The
// app's chat host has no editor peer yet (editor_link.rs is a stub), so "open" is
// all it can say, not "linked".
import * as api from "./api";
import { app } from "./store.svelte";
import { toast } from "./toast";

export const godot = $state({ running: false, opening: false, project: "" });

/** Ask whether an editor is open on the current project. */
export async function refreshGodot() {
  const project = app.project?.path;
  if (!project) return;
  try {
    const state = await api.godotEditorState(project);
    if (app.project?.path !== project) return;
    godot.running = state.running;
    godot.project = project;
  } catch {
    godot.running = false;
  }
}

export async function openInGodot(scenePath?: string) {
  const project = app.project?.path;
  if (!project || godot.opening) return;
  godot.opening = true;
  const sceneName = scenePath ? scenePath.split("/").pop() ?? scenePath : "";
  try {
    const r = await toast.promise(api.openProjectInGodot(project, scenePath), {
      loading: sceneName ? `Opening ${sceneName} in Godot…` : "Starting Godot…",
      success: (r) =>
        r.action === "focused"
          ? sceneName
            ? `Brought Godot forward — open ${sceneName}`
            : "Brought the Godot editor forward"
          : sceneName
            ? `Opening ${sceneName} in Godot`
            : "Opening the project in Godot",
      // One short line; the command, exit code and stderr are behind Details.
      error: "Couldn't open Godot",
      retry: () => void openInGodot(scenePath),
    });
    godot.running = true;
    godot.project = project;
    // A stock Godot (no Joinery editor found): it opens, and the user is told what's missing.
    if (r?.warning) toast.warning("Opened in a stock Godot", { id: "godot:stock", description: r.warning });
  } catch {
    /* the toast says why, with Retry */
  } finally {
    godot.opening = false;
  }
}

/** Words from the host or the app saying the agent needed an editor that isn't there. */
const NEEDS_EDITOR = /\bno (?:live |godot )?editor is (?:connected|open)\b|\bnot connected to (?:the|a) (?:godot )?editor\b|\bopen (?:the project )?in godot first\b/i;
export const needsEditor = (text: string) => NEEDS_EDITOR.test(text);

/** Keep the dot current while a project is open: now, every few seconds, and on focus. */
export function watchGodot(): () => void {
  void refreshGodot();
  const timer = setInterval(() => {
    if (document.visibilityState === "visible") void refreshGodot();
  }, 5000);
  const onFocus = () => void refreshGodot();
  window.addEventListener("focus", onFocus);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", onFocus);
  };
}
