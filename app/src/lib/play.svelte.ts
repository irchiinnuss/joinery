// Play: run the game from the app (src-tauri/src/play.rs).
//
// The old Joinery played from the editor's run bar (patch 0032: Play, with a ▾
// menu for this scene and another scene). The app's editor link is a stub, so it
// can't ask an editor to play; it runs the project's own Godot binary on the
// main scene or a chosen one, as a child process it owns, with no audio flags.
// One game at a time: Play again restarts it, Stop (⌘.) ends it. A crash shows
// a toast whose "View log" opens the end of what the game printed.
import * as api from "./api";
import { app, txById } from "./store.svelte";
import { toast } from "./toast";

export const play = $state({
  /** A game started from here is running. */
  running: false,
  starting: false,
  project: "",
  /** The scene it runs, project-relative; null for the main scene. */
  scene: null as string | null,
  startedAt: 0,
  /** Ticks once a second while running (the button's elapsed time). */
  now: Date.now(),
  /** The scene menu, and a bump to focus its search ("Play scene…", ⇧⌘R). */
  menu: false,
  searchSeq: 0,
  /** The project's scenes and main scene, read when the menu opens. */
  scenes: [] as string[],
  main: null as string | null,
  scenesFor: "",
  /** Live console output streamed while the game runs. */
  logs: [] as api.PlayLogLine[],
  consoleOpen: false,
  errorCount: 0,
  warnCount: 0,
});

export function clearPlayLogs() {
  const was = { logs: play.logs, errorCount: play.errorCount, warnCount: play.warnCount };
  play.logs = [];
  play.errorCount = 0;
  play.warnCount = 0;
  return was;
}

/** Clear, with Undo for a moment: the lines come back as they were (and settle in),
 *  ahead of anything the game printed since. */
export function clearPlayLogsWithUndo(onUndo?: () => void) {
  const was = clearPlayLogs();
  if (!was.logs.length) return;
  toast("Console cleared", "info", () => {
    play.logs = [...was.logs, ...play.logs].slice(-500);
    play.errorCount += was.errorCount;
    play.warnCount += was.warnCount;
    onUndo?.();
  });
}

export function togglePlayConsole(force?: boolean) {
  play.consoleOpen = force !== undefined ? force : !play.consoleOpen;
}

const RECENT_KEY = "joinery.recentScenes";

function readRecent(): Record<string, string[]> {
  try {
    const all = JSON.parse(localStorage.getItem(RECENT_KEY) || "{}");
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

/** The scenes played last in this project, newest first. */
export function recentScenes(project = app.project?.path ?? ""): string[] {
  const list = readRecent()[project];
  return Array.isArray(list) ? list.filter((s) => typeof s === "string").slice(0, 5) : [];
}

function remember(project: string, scene: string) {
  const all = readRecent();
  all[project] = [scene, ...(all[project] ?? []).filter((s) => s !== scene)].slice(0, 5);
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify(all));
  } catch {
    /* not kept */
  }
}

const isScene = (p: string | null | undefined): p is string => !!p && /\.tscn$/i.test(p);

/** The scene in front of you: the preview or selected asset when it is a .tscn,
 *  else the first scene the selected change adds or edits. */
export function currentScene(): string | null {
  if (isScene(app.preview)) return app.preview;
  if (app.focus === "asset" && isScene(app.asset)) return app.asset;
  const tx = app.selected ? txById(app.selected) : undefined;
  return tx?.files?.find((f) => isScene(f.path) && f.change !== "deleted")?.path ?? null;
}

export const sceneName = (scene: string | null) => (scene ? (scene.split("/").pop() ?? scene).replace(/\.tscn$/i, "") : "Main scene");

/** Read the project's scenes for the menu (once per project, again on `force`). */
export async function loadScenes(force = false) {
  const project = app.project?.path;
  if (!project || (!force && play.scenesFor === project)) return;
  try {
    const r = await api.playScenes(project);
    if (app.project?.path !== project) return;
    play.scenes = r.scenes;
    play.main = r.main;
    play.scenesFor = project;
  } catch {
    play.scenes = [];
    play.main = null;
  }
}

let ticker: ReturnType<typeof setInterval> | undefined;
function tick(on: boolean) {
  clearInterval(ticker);
  ticker = undefined;
  play.now = Date.now();
  if (on) ticker = setInterval(() => (play.now = Date.now()), 1000);
}

function running(p: api.Playing) {
  Object.assign(play, { running: true, project: p.project, scene: p.scene, startedAt: p.started_ms || Date.now() });
  tick(true);
}

/** Play the main scene, or `scene` (project-relative). A running game restarts. */
export async function playGame(scene: string | null = null) {
  const project = app.project?.path;
  if (!project || play.starting) return;
  play.menu = false;
  play.starting = true;
  clearPlayLogs();
  try {
    running(await api.playStart(project, scene));
    if (scene) remember(project, scene);
  } catch (e) {
    toast.failure("Couldn't start the game", e, { id: "play", retry: () => void playGame(scene) });
  } finally {
    play.starting = false;
  }
}

/** Stop the running game. True when one was running. */
export function stopGame(): boolean {
  if (!play.running) return false;
  void api.playStop().catch(() => {});
  return true;
}

/** "Play scene…": the menu, with its search focused. */
export function openSceneMenu() {
  if (!app.project) return;
  play.menu = true;
  play.searchSeq++;
  void loadScenes();
}

export const elapsed = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor((s % 3600) / 60)).padStart(h ? 2 : 1, "0");
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

let started = false;
/** Hear games end, and pick up one still running after a reload; once, from the button. */
export function initPlay() {
  if (started) return;
  started = true;
  void api
    .onPlayLog((entry) => {
      play.logs.push(entry);
      if (play.logs.length > 500) play.logs.splice(0, play.logs.length - 500);
      // Counted as the console shows them: Godot's "at: …" lines belong to the error
      // above, and a "WARNING:" on stderr is a warning (components/PlayConsole.svelte).
      if (/^\s+(at:|GDScript backtrace|\[\d+\])/.test(entry.text)) return;
      if (/^\s*WARNING:/.test(entry.text) || entry.level === "warn") play.warnCount++;
      else if (entry.level === "error") play.errorCount++;
    })
    .catch(() => {});
  void api
    .onPlayExit((e) => {
      Object.assign(play, { running: false, scene: null, startedAt: 0 });
      tick(false);
      if (e.crashed) {
        const what = e.scene ? sceneName(e.scene) : "The game";
        const line = e.code !== null ? `${what} stopped with exit code ${e.code}` : `${what} quit unexpectedly`;
        toast.failure(line, { message: line, command: e.command, code: e.code, stderr: e.log }, {
          id: "play",
          detailsLabel: "View log",
          detailsKind: "Log",
          retry: () => void playGame(e.scene),
        });
      }
    })
    .catch(() => {});
  void api
    .playState()
    .then((p) => p && running(p))
    .catch(() => {});
}
