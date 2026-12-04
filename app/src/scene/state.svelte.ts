// The scene view: a scene open beside its chat, drawn by a hidden Godot (or, where
// that Godot isn't installed, a draft the app draws itself), with a node list, a
// picked node you can move by hand, and the change waiting on it shown before and after.
//
// A scene belongs to the chat it was opened from: each chat keeps its own open scenes
// (per project, in local storage). Moving a node by hand is the user's own edit: it is
// saved at once through the change system like a Files save (scene_save), so it is on
// the Timeline and can be reverted; ⌘Z here undoes it with another such save.
import { emit, listen } from "@tauri-apps/api/event";
import { app, data, go, pendingTxs, refreshTxs, requestHooks, toast } from "../lib/store.svelte";
// The open scene and the picked node ride along on the chat's draft as context chips.
import { fileChip, nodeChip } from "../context/chips";
import { addChip, chips, ctx, removeChip } from "../context/state.svelte";
import { errorText, oneLine } from "../lib/errors";
import * as api from "./api";
import type { FrameHead, Mode, Opened, Placed, Renderer, SceneInfo, SceneRow } from "./api";

export type Tool = "move" | "turn" | "size";
export interface Camera {
  yaw: number;
  pitch: number;
  /** Distance, as a multiple of the fitted one. */
  dist: number;
  /** Where the camera looks, moved from the fitted centre (metres; 2D: scene units). */
  pan: number[];
  /** One of the scene's own cameras, by node path ("" for the free view). */
  own: string;
  /** A node to frame in place of the whole scene. */
  focus: string;
}
/** One move by hand: the node's place before and after, as Godot's numbers and as its file text. */
export interface Edit {
  node: string;
  label: string;
  before: { transform: number[]; props: Record<string, string | null> };
  after: { transform: number[]; props: Record<string, string | null> };
}
/** Where a scene was opened from: the scene and the node that places it. */
export interface Origin {
  scene: string;
  node: string;
}
interface ChatScenes {
  tabs: string[];
  active: string;
  from: Record<string, Origin>;
}

const freshCamera = (): Camera => ({ yaw: 35, pitch: -28, dist: 1, pan: [0, 0, 0], own: "", focus: "" });

export const scene = $state({
  /** Open scenes per chat ("project\0chat"). */
  chats: {} as Record<string, ChatScenes>,
  /** The node list drawer (remembered per project). */
  drawer: true,
  /** The Scenes picker. */
  picker: false,
  rows: null as SceneRow[] | null,
  rowsFailed: "",
  renderer: null as Renderer | null,
  /** The scene shown: what its file says, and what Godot said on opening it. */
  info: null as SceneInfo | null,
  opened: null as Opened | null,
  loading: false,
  error: "",
  mode: "saved" as Mode,
  tool: "move" as Tool,
  space: "world" as "world" | "local",
  camera: freshCamera(),
  /** The newest frame's picture (an object URL) and what came with it. */
  picture: "",
  head: null as FrameHead | null,
  /** The same view of the scene before the change waiting on it. */
  before: "",
  beforeReady: false,
  showBefore: true,
  picked: "",
  placed: null as Placed | null,
  undo: [] as Edit[],
  redo: [] as Edit[],
  saving: false,
  /** A handle is being dragged. */
  dragging: false,
  /** Frames asked of the renderer (tests wait on it). */
  frames: 0,
  /** This window shows one scene and its chat only (a popped-out scene). */
  popped: false,
  /** A .tscn shown inline inside the Files view (instead of beside the chat). */
  inline: "",
  /** Whether the chat column beside the scene is collapsed. */
  chatCollapsed: (() => { try { return localStorage.getItem("joinery.sceneChatCollapsed") === "1"; } catch { return false; } })(),
  /** Most recently closed scene path, so Chat can switch back to Scene + Chat in one click. */
  lastClosed: "",
});

// ---------- which scenes are open, per chat ----------

const key = () => `${app.project?.path ?? ""}\u0000${app.chatId}`;
const storeKey = (project: string) => `joinery.scenes:${project}`;
const drawerKey = (project: string) => `joinery.sceneDrawer:${project}`;
function read(k: string): string | null {
  try {
    return localStorage.getItem(k);
  } catch {
    return null;
  }
}
function write(k: string, v: string) {
  try {
    localStorage.setItem(k, v);
  } catch {
    /* a convenience only */
  }
}
let loadedFor = "";
/** Read the project's remembered scenes and drawer once. */
function remember() {
  const project = app.project?.path ?? "";
  if (!project || loadedFor === project) return;
  loadedFor = project;
  scene.drawer = read(drawerKey(project)) !== "0";
  try {
    const raw = JSON.parse(read(storeKey(project)) ?? "{}") as Record<string, ChatScenes>;
    for (const [chat, value] of Object.entries(raw)) {
      if (value && Array.isArray(value.tabs)) scene.chats[`${project}\u0000${chat}`] = { tabs: value.tabs, active: value.active ?? "", from: value.from ?? {} };
    }
  } catch {
    /* start with none */
  }
}
function persist() {
  const project = app.project?.path ?? "";
  if (!project || scene.popped) return;
  const out: Record<string, ChatScenes> = {};
  for (const [k, v] of Object.entries(scene.chats)) {
    const [p, chat] = k.split("\u0000");
    if (p === project && v.tabs.length) out[chat] = v;
  }
  write(storeKey(project), JSON.stringify(out));
}
/** The open chat's scenes. */
export function open(): ChatScenes | undefined {
  return scene.chats[key()];
}
/** The scene showing (inline in Files, or beside the open chat; "" for none). */
export const active = () => (app.view === "files" && scene.inline ? scene.inline : open()?.active ?? "");

/** Show a .tscn inline inside the Files view. */
export async function showInlineScene(path: string) {
  if (!app.project) return;
  const rel = path.replace(/^res:\/\//, "");
  remember();
  if (scene.inline === rel && scene.info?.path === rel) return;
  scene.inline = rel;
  await load();
}

/** Leave the inline .tscn viewer in Files. */
export function clearInlineScene() {
  if (!scene.inline) return;
  scene.inline = "";
  if (!open()?.active) reset();
}
export const origin = (): Origin | undefined => open()?.from[active()];
export const sceneName = (path: string) => path.split("/").pop() ?? path;

export function toggleDrawer() {
  scene.drawer = !scene.drawer;
  if (app.project) write(drawerKey(app.project.path), scene.drawer ? "1" : "0");
}

export function toggleSceneChat() {
  scene.chatCollapsed = !scene.chatCollapsed;
  write("joinery.sceneChatCollapsed", scene.chatCollapsed ? "1" : "0");
}

// ---------- the picker's list ----------

export async function loadScenes(force = false) {
  if (!app.project || (scene.rows && !force)) return;
  try {
    scene.rows = await api.sceneList(app.project.path);
    scene.rowsFailed = "";
  } catch (e) {
    scene.rowsFailed = oneLine(errorText(e));
  }
}
export function openPicker() {
  if (!app.project) return;
  scene.picker = true;
  void loadScenes(true);
}

// ---------- opening and closing ----------

let held = "";
function hold(on: boolean) {
  const project = app.project?.path ?? "";
  if (on && project && held !== project) {
    if (held) void api.sceneHold(held, false);
    held = project;
    void api.sceneHold(project, true);
  } else if (!on && held) {
    void api.sceneHold(held, false);
    held = "";
  }
}

/** Open a scene beside the open chat (from the picker, ⌘K, Files, Assets, a placed node). */
export async function openScene(path: string, from?: Origin) {
  if (!app.project) return;
  const rel = path.replace(/^res:\/\//, "");
  remember();
  const k = key();
  const mine = scene.chats[k] ?? { tabs: [], active: "", from: {} };
  if (!mine.tabs.includes(rel)) mine.tabs = [...mine.tabs, rel];
  if (from) mine.from = { ...mine.from, [rel]: from };
  mine.active = rel;
  scene.chats[k] = mine;
  scene.picker = false;
  persist();
  if (app.view !== "chat") go("chat");
  await load();
}
/** Show another of this chat's open scenes. */
export async function showScene(path: string) {
  const mine = open();
  if (!mine || mine.active === path) return;
  mine.active = path;
  persist();
  await load();
}
export async function closeScene(path = active()) {
  const mine = open();
  if (!mine) return;
  if (path) scene.lastClosed = path;
  const at = mine.tabs.indexOf(path);
  mine.tabs = mine.tabs.filter((t) => t !== path);
  const { [path]: _gone, ...rest } = mine.from;
  mine.from = rest;
  if (mine.active === path) mine.active = mine.tabs[Math.max(0, at - 1)] ?? "";
  persist();
  if (mine.active) await load();
  else reset();
}
/** Switch back from Chat-only to the last closed scene beside the chat. */
export async function reopenScene() {
  if (!scene.lastClosed) return;
  if (scene.chatCollapsed) {
    scene.chatCollapsed = false;
    write("joinery.sceneChatCollapsed", "0");
  }
  await openScene(scene.lastClosed);
}
/** A new chat was given its id by its first request: the scenes opened in it stay with it. */
export function adoptNewChat(chatId: string) {
  const project = app.project?.path ?? "";
  const fresh = `${project}\u0000`;
  const named = `${project}\u0000${chatId}`;
  if (!project || !chatId || !scene.chats[fresh]?.tabs.length || scene.chats[named]?.tabs.length) return;
  scene.chats[named] = scene.chats[fresh];
  delete scene.chats[fresh];
  persist();
}
/** Back to the scene this one was opened from, with the node that places it picked. */
export async function goBack() {
  const from = origin();
  if (!from) return;
  await showScene(from.scene);
  await pick(from.node);
}

function reset() {
  scene.info = null;
  scene.opened = null;
  scene.error = "";
  scene.picked = "";
  scene.placed = null;
  scene.head = null;
  scene.undo = [];
  scene.redo = [];
  setPicture("");
  setBefore("");
  scene.beforeReady = false;
  if (!Object.values(scene.chats).some((c) => c.tabs.length)) hold(false);
}
function setPicture(url: string) {
  if (scene.picture) URL.revokeObjectURL(scene.picture);
  scene.picture = url;
}
function setBefore(url: string) {
  if (scene.before) URL.revokeObjectURL(scene.before);
  scene.before = url;
}

/** The change waiting for review that touches the shown scene, if any. */
export function waiting() {
  const path = active();
  if (!path) return undefined;
  return pendingTxs().find((t) => (t.files ?? []).some((f) => f.path === path));
}
/** Whether the scene is drawn by Godot (else: the app's own draft). */
export const drawn = () => scene.renderer?.available === true;
/** Nothing in the file draws until its script runs, and scripts aren't running. */
export const scriptOnly = () => scene.info?.kind === "script" && scene.mode === "saved";
/** Why the picked node can't be moved by hand right now ("" when it can). */
export function lockReason(): string {
  if (!drawn()) return "Moving things needs Joinery's Godot editor.";
  if (scene.mode === "run") return "Switch to As saved to move things: with scripts running, the game moves them too.";
  if (waiting()) return "Decide the change waiting on this scene first.";
  if (scene.placed && !scene.placed.owned) return "This is inside a placed scene. Open that scene to change it.";
  if (scene.placed && scene.placed.dim !== "3d" && scene.placed.dim !== "2d") return "Only 2D and 3D nodes can be moved by hand here; a UI's layout is changed in Godot.";
  return "";
}

let run = 0;
/** Load the active scene: its nodes from the file at once, then the picture. */
export async function load(fresh = false) {
  const project = app.project?.path;
  const path = active();
  const mine = ++run;
  if (!project || !path) return reset();
  hold(true);
  const same = scene.info?.path === path;
  if (!same) {
    scene.picked = "";
    scene.placed = null;
    scene.undo = [];
    scene.redo = [];
    scene.camera = freshCamera();
    scene.mode = "saved";
    setPicture("");
  }
  setBefore("");
  scene.beforeReady = false;
  scene.error = "";
  scene.loading = true;
  scene.opened = null;
  try {
    const [info, renderer] = await Promise.all([api.sceneInfo(project, path), scene.renderer ? Promise.resolve(scene.renderer) : api.sceneRenderer(project)]);
    if (mine !== run) return;
    scene.info = info;
    scene.renderer = renderer;
    syncChips();
    if (!renderer.available || scriptOnly()) return;
    const opened = await api.sceneOpen(project, path, scene.mode, "main", undefined, fresh || same, info.kind);
    if (mine !== run) return;
    scene.opened = opened;
    const tx = waiting();
    if (tx) {
      // The scene as it was before the waiting change, in a slot of its own.
      scene.beforeReady = await api.sceneOpen(project, path, scene.mode, "before", tx.id, false, info.kind).then(() => true, () => false);
      if (mine !== run) return;
    }
    if (scene.picked) await refreshPlaced();
    await frame();
  } catch (e) {
    if (mine === run) scene.error = oneLine(errorText(e));
  } finally {
    if (mine === run) scene.loading = false;
  }
}

export async function setMode(mode: Mode) {
  if (scene.mode === mode) return;
  scene.mode = mode;
  scene.placed = null;
  await load(true);
}

// ---------- context: the open scene and the picked node, as chips on the chat's draft ----------

/** Put the shown scene, and the node picked in it, on the open chat's draft. One picked
 *  node of a scene at a time; ⌘L adds the same. The user can take either off again. */
export function syncChips() {
  const path = active();
  if (!path) return;
  const node = scene.picked ? nodeChip(path, scene.picked, nodeName(scene.picked)) : null;
  for (const c of chips()) if (c.node && c.path === path && c.key !== node?.key) removeChip(c.key);
  if (!chips().some((c) => c.key === `scene:${path}`)) addChip(fileChip(path), { quiet: true });
  if (node && !chips().some((c) => c.key === node.key)) addChip(node, { quiet: true });
  ctx.selection = node ?? fileChip(path);
}
// A request takes the chips with it; the scene still showing goes onto the next draft.
const sent = requestHooks.sent;
requestHooks.sent = () => {
  sent();
  queueMicrotask(syncChips);
};

// ---------- frames ----------

/** The viewport's size in picture pixels (set by the viewport as it is laid out). */
export const view = { w: 0, h: 0, scale: 1 };
let busy = false;
let again = false;
function request(extra: Record<string, unknown> = {}): Record<string, unknown> {
  const c = scene.camera;
  const s = scene.dragging || moving ? 0.6 : 1;
  return {
    w: Math.max(16, Math.round(view.w * s)),
    h: Math.max(16, Math.round(view.h * s)),
    quality: scene.dragging || moving ? 0.7 : 0.9,
    yaw: c.yaw,
    pitch: c.pitch,
    dist: c.dist,
    zoom: 1 / c.dist,
    pan: scene.opened?.kind === "2d" ? c.pan.slice(0, 2) : c.pan,
    ...(c.own ? { camera: c.own } : {}),
    ...(c.focus ? { focus: c.focus } : {}),
    ...(scene.picked ? { select: scene.picked, space: scene.space } : {}),
    ...extra,
  };
}
/** The camera is being moved: frames are smaller until it rests. */
let moving = false;
let rest: ReturnType<typeof setTimeout> | undefined;
export function cameraMoved() {
  moving = true;
  clearTimeout(rest);
  rest = setTimeout(() => {
    moving = false;
    void frame();
  }, 140);
  void frame();
}

/** Ask for a frame of the current view. One at a time: a view that changed meanwhile is drawn next. */
export async function frame() {
  const project = app.project?.path;
  if (!project || !scene.opened || !view.w || !view.h) return;
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  try {
    do {
      again = false;
      const mode = scene.mode;
      const { head, picture } = await api.sceneFrame(project, mode, { op: "frame", ...request() });
      scene.frames++;
      if (!scene.opened) break;
      scene.head = head;
      setPicture(URL.createObjectURL(picture));
      if (scene.beforeReady && scene.showBefore && !moving && !scene.dragging) {
        const was = await api.sceneFrame(project, mode, { op: "frame", ...request({ slot: "before", w: 432, h: Math.round((432 * view.h) / view.w), select: undefined }) }).catch(() => null);
        if (was) setBefore(URL.createObjectURL(was.picture));
      }
    } while (again);
  } catch (e) {
    scene.error = oneLine(errorText(e));
  } finally {
    busy = false;
  }
}

// ---------- picking ----------

async function refreshPlaced() {
  const project = app.project?.path;
  if (!project || !scene.picked || !scene.opened) return void (scene.placed = null);
  scene.placed = await api.sceneCall<Placed>(project, scene.mode, { op: "get", node: scene.picked }).catch(() => null);
}
/** Pick a node by its path (the node list), or nothing (""). */
export async function pick(node: string) {
  scene.picked = node;
  scene.placed = null;
  if (drawn() && scene.opened) {
    await refreshPlaced();
    await frame();
  }
  syncChips();
  void emit("scene://picked", { scene: active(), node, from: windowId }).catch(() => {});
}
/** Pick whatever is drawn at a point of the picture (picture pixels). */
export async function pickAt(x: number, y: number) {
  const project = app.project?.path;
  if (!project || !scene.opened) return;
  const { w, h } = scene.head ?? { w: view.w, h: view.h };
  const found = await api.sceneCall<{ node: string }>(project, scene.mode, { op: "pick", ...request({ w, h, x, y }) }).catch(() => null);
  if (found) await pick(found.node);
}

// ---------- moving a node by hand ----------

const TOOL_WORD: Record<Tool, string> = { move: "Moved", turn: "Turned", size: "Sized" };
const AXES = ["X", "Y", "Z", "all"];
let dragStart: Placed | null = null;
let dragBusy = false;
let dragNext: Record<string, unknown> | null = null;

export function beginDrag(): boolean {
  if (lockReason() || !scene.placed?.transform) return false;
  dragStart = $state.snapshot(scene.placed) as Placed;
  scene.dragging = true;
  return true;
}
/** How far a held ⌘ snaps: a quarter metre (8 pixels in 2D), 15°, or a tenth of the size. */
export const snapStep = (tool: Tool, dim = scene.placed?.dim) => (tool === "move" ? (dim === "2d" ? 8 : 0.25) : tool === "turn" ? 15 : 0.1);
/** A handle moved: `amount` in metres or 2D units (move), radians (turn) or as a factor (size). */
export function dragTo(axis: number, amount: number, snap: boolean) {
  if (!dragStart) return;
  const snapBy = snapStep(scene.tool, dragStart.dim);
  dragNext = { op: "drag", node: dragStart.node, start: dragStart.transform, kind: scene.tool, axis, space: scene.space, amount, snap: snap ? snapBy : 0 };
  void pump();
}
async function pump() {
  const project = app.project?.path;
  if (dragBusy || !project) return;
  dragBusy = true;
  try {
    while (dragNext) {
      const next = dragNext;
      dragNext = null;
      const placed = await api.sceneCall<Placed>(project, scene.mode, next).catch(() => null);
      if (placed) scene.placed = placed;
      await frame();
    }
  } finally {
    dragBusy = false;
  }
}
/** The handle was let go: the move becomes the user's own edit, saved at once. */
export async function endDrag(axis: number) {
  const start = dragStart;
  dragStart = null;
  while (dragBusy) await new Promise((r) => setTimeout(r, 8));
  scene.dragging = false;
  const now = scene.placed;
  if (!start || !now?.transform || !start.transform) return void frame();
  await commit({
    node: start.node,
    label: `${TOOL_WORD[scene.tool]} ${nodeName(start.node)}${axis < 3 ? ` along ${AXES[axis]}` : ""}`,
    before: { transform: start.transform, props: start.props ?? {} },
    after: { transform: now.transform, props: now.props ?? {} },
  });
  await frame();
}
/** Numbers typed into the picked node's line. */
export async function setNumbers(what: "position" | "rotation" | "scale", values: number[]) {
  const project = app.project?.path;
  const start = scene.placed;
  if (!project || !start?.transform || lockReason()) return;
  if (values.some((v) => !Number.isFinite(v))) return;
  const before = $state.snapshot(start) as Placed;
  try {
    const placed = await api.sceneCall<Placed>(project, scene.mode, { op: "set", node: start.node, position: before.position, rotation: before.rotation, scale: before.scale, [what]: values });
    scene.placed = placed;
    if (placed.transform && before.transform) {
      const word = what === "position" ? "Moved" : what === "rotation" ? "Turned" : "Sized";
      await commit({ node: before.node, label: `${word} ${nodeName(before.node)}`, before: { transform: before.transform, props: before.props ?? {} }, after: { transform: placed.transform, props: placed.props ?? {} } });
    }
  } catch (e) {
    toast.error(oneLine(errorText(e)));
  }
  await frame();
}
const nodeName = (path: string) => (path === "." ? (scene.info?.nodes[0]?.name ?? "the root") : (path.split("/").pop() ?? path));
const sameProps = (a: Record<string, string | null>, b: Record<string, string | null>) => JSON.stringify(a) === JSON.stringify(b);

async function commit(edit: Edit) {
  if (sameProps(edit.before.props, edit.after.props)) return;
  if (await save(edit.node, edit.after.props, edit.label)) {
    scene.undo = [...scene.undo, edit];
    scene.redo = [];
  } else {
    await restore(edit.node, edit.before.transform);
  }
}
/** Write one node's lines into the scene file as the user's own change. */
async function save(node: string, props: Record<string, string | null>, label: string): Promise<boolean> {
  const project = app.project?.path;
  const info = scene.info;
  if (!project || !info) return false;
  scene.saving = true;
  try {
    const saved = await api.sceneSave(project, info.path, info.sha256, [{ node, props }], label);
    if (saved.conflict) {
      toast.error(`${sceneName(info.path)} changed on disk. It was read again; nothing of yours was written.`);
      await load(true);
      return false;
    }
    if (saved.sha256) info.sha256 = saved.sha256;
    api.forgetThumb(project, info.path);
    toast.success(`${label}. Saved as your change.`, { id: "scene:saved" });
    void refreshTxs();
    void emit("scene://saved", { project, scene: info.path, from: windowId }).catch(() => {});
    return true;
  } catch (e) {
    toast.error(`Couldn't save ${sceneName(info.path)}: ${oneLine(errorText(e))}`);
    return false;
  } finally {
    scene.saving = false;
  }
}
async function restore(node: string, transform: number[]) {
  const project = app.project?.path;
  if (!project) return;
  const placed = await api.sceneCall<Placed>(project, scene.mode, { op: "set", node, transform }).catch(() => null);
  if (placed && scene.picked === node) scene.placed = placed;
}
export const canUndo = () => scene.undo.length > 0 && !scene.saving && !scene.dragging;
export const canRedo = () => scene.redo.length > 0 && !scene.saving && !scene.dragging;
/** Undo the last move by hand: the node goes back, and that is saved as your change too. */
export async function undoEdit() {
  const edit = scene.undo.at(-1);
  if (!edit || !canUndo()) return;
  await restore(edit.node, edit.before.transform);
  if (await save(edit.node, edit.before.props, `Put ${nodeName(edit.node)} back`)) {
    scene.undo = scene.undo.slice(0, -1);
    scene.redo = [...scene.redo, edit];
  } else await restore(edit.node, edit.after.transform);
  await frame();
}
export async function redoEdit() {
  const edit = scene.redo.at(-1);
  if (!edit || !canRedo()) return;
  await restore(edit.node, edit.after.transform);
  if (await save(edit.node, edit.after.props, edit.label)) {
    scene.redo = scene.redo.slice(0, -1);
    scene.undo = [...scene.undo, edit];
  } else await restore(edit.node, edit.before.transform);
  await frame();
}

// ---------- staying true to the file ----------

/** Unique per window: a window ignores its own announcements. */
const windowId = Math.random().toString(36).slice(2);
let listening = false;
/** Hear the other window (a popped-out scene and the main one show the same file). */
export function startScenes() {
  if (listening) return;
  listening = true;
  // A window that closes lets go of the renderer it was keeping.
  addEventListener("beforeunload", () => hold(false));
  void listen<{ project: string; scene: string; from: string }>("scene://saved", (e) => {
    if (e.payload.from !== windowId && e.payload.project === app.project?.path && e.payload.scene === active()) void load(true);
  }).catch(() => {});
  void listen<{ scene: string; node: string; from: string }>("scene://picked", (e) => {
    if (e.payload.from !== windowId && e.payload.scene === active() && e.payload.node !== scene.picked) {
      scene.picked = e.payload.node;
      void refreshPlaced().then(frame);
    }
  }).catch(() => {});
}
let lastWaiting = "";
let lastTxs: unknown = null;
/** The changes were read again: a change that landed on, or left, the shown scene redraws it. */
export function changesMoved() {
  if (data.txs === lastTxs) return;
  const first = lastTxs === null;
  lastTxs = data.txs;
  const id = waiting()?.id ?? "";
  if (first || !active()) return void (lastWaiting = id);
  if (id !== lastWaiting) {
    lastWaiting = id;
    scene.undo = [];
    scene.redo = [];
    void load(true);
  }
}
/** Another project: nothing of the last one stays, and its renderers stop. */
export function projectChanged(previous: string) {
  if (previous) void api.sceneStop(previous);
  held = "";
  loadedFor = "";
  scene.rows = null;
  scene.renderer = null;
  scene.picker = false;
  reset();
  remember();
}
