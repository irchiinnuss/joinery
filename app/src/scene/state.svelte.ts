// The scene view: a scene open beside its chat, drawn by a hidden Godot (or, where
// that Godot isn't installed, a draft the app draws itself), with a node list, a
// picked node you can move by hand, and the change waiting on it shown before and after.
//
// A scene belongs to the chat it was opened from: each chat keeps its own open scenes
// (per project, in local storage). Moving a node by hand is the user's own edit: it is
// drawn at once and saved a moment later through the change system like a Files save
// (scene_save), so it is on the Timeline and can be reverted; ⌘Z here undoes it with
// another such save.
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
/** One edit by hand (a move, a turn, an Inspector change): the scene file's lines it changed,
 *  before and after, as Godot writes them. Undo puts the before back, live and in the file. */
export interface Edit {
  label: string;
  lines: Lines[];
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
  /** The Inspector beside the picture: the picked node's properties, as Godot lists them.
   *  null: shown when the scene view is wide enough (SceneView); the header button sets it. */
  inspector: null as boolean | null,
  /** The Inspector is on screen now (SceneView keeps this). */
  inspecting: false,
  inspected: null as api.Inspected | null,
  /** The picked node's built-in resources opened in the Inspector (their property paths). */
  inspectOpen: [] as string[][],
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
  /** Edits are being written into the scene file (in the background; nothing waits on it). */
  saving: false,
  /** Edits are drawn but not yet written (they wait for a quiet spell). */
  unsaved: false,
  /** Saves written (tests wait on it). */
  saves: 0,
  /** A handle is being dragged. */
  dragging: false,
  /** A number in the Inspector is being scrubbed. */
  scrubbing: false,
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
  scene.inspected = null;
  scene.inspectOpen = [];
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
/** The renderer's slot this window draws its scene in ("main", or "before" for the scene as it
 *  was before a waiting change). A popped-out window has slots of its own: the renderer is
 *  the project's, and two windows in one slot would draw, and edit, each other's scene. */
const slotOf = (name: "main" | "before") => (scene.popped ? `${name}-${windowId}` : name);
let run = 0;
/** Load the active scene: its nodes from the file at once, then the picture. */
export async function load(fresh = false, flush = true) {
  const mine = ++run;
  // Edits still being made in Godot are made in the scene they were made in, before it goes.
  await settled();
  if (mine !== run) return;
  const project = app.project?.path;
  const path = active();
  // Edits still waiting are written into the scene they were made in, in the background:
  // leaving a scene doesn't wait for that (only reading the same scene again does, below).
  if (flush) writeWaiting(!!scene.info && scene.info.path !== path);
  if (!project || !path) return reset();
  hold(true);
  const same = scene.info?.path === path;
  if (!same) {
    scene.picked = "";
    scene.placed = null;
    scene.inspected = null;
    scene.inspectOpen = [];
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
    // This scene's own edits still being written: it is read once they are in the file.
    if (flush) await writes.get(`${project}\u0000${path}`);
    if (mine !== run) return;
    const [info, renderer] = await Promise.all([api.sceneInfo(project, path), scene.renderer ? Promise.resolve(scene.renderer) : api.sceneRenderer(project)]);
    if (mine !== run) return;
    scene.info = info;
    scene.renderer = renderer;
    syncChips();
    if (!renderer.available || scriptOnly()) return;
    const opened = await api.sceneOpen(project, path, scene.mode, slotOf("main"), undefined, fresh || same, info.kind);
    if (mine !== run) return;
    scene.opened = opened;
    const tx = waiting();
    if (tx) {
      // The scene as it was before the waiting change, in a slot of its own.
      scene.beforeReady = await api.sceneOpen(project, path, scene.mode, slotOf("before"), tx.id, false, info.kind).then(() => true, () => false);
      if (mine !== run) return;
    }
    await frame({ get: true, inspect: true });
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
//
// One frame at a time. An edit (a handle dragged, a number scrubbed, a switch flipped) rides
// on the next frame: Godot makes it and draws it in the same trip, so the picture shows it
// at once. Edits made while a frame is out wait for the next one, merged: only the latest
// place or value of each is sent (a drag is many moves, one request each frame).

/** The viewport's size in picture pixels (set by the viewport as it is laid out). */
export const view = { w: 0, h: 0, scale: 1 };
/** Something is held (a handle, a scrubbed number): frames are smaller until it is let go. */
const holding = () => scene.dragging || scene.scrubbing || moving;
function request(extra: Record<string, unknown> = {}): Record<string, unknown> {
  const c = scene.camera;
  const s = holding() ? 0.6 : 1;
  return {
    slot: slotOf("main"),
    w: Math.max(16, Math.round(view.w * s)),
    h: Math.max(16, Math.round(view.h * s)),
    quality: holding() ? 0.7 : 0.9,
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

/** An edit Godot makes live: a place from numbers, a handle's drag, or properties. */
type LiveEdit = { op: "set" | "drag" | "props"; node: string; sub?: string[]; props?: Record<string, string | null> } & Record<string, unknown>;
/** Edits waiting for the next frame, merged by what they change. */
const queued = new Map<string, LiveEdit>();
/** Who waits for the next frame, and for which edit's answer. */
let waiters: { key: string; done: (got: api.Applied | null) => void }[] = [];
let wantPlaced = false;
let wantInspect = false;
let busy = false;
let idle: (() => void)[] = [];
const editKey = (e: LiveEdit) => `${e.op}\u0000${e.node}\u0000${(e.sub ?? []).join("\u001f")}`;

/** Make an edit in Godot and draw it in the next frame. Resolves with what Godot made of it. */
function live(edit: LiveEdit, want: { inspect?: boolean } = {}): Promise<api.Applied | null> {
  const k = editKey(edit);
  const was = queued.get(k);
  queued.set(k, was && edit.op === "props" ? { ...edit, props: { ...was.props, ...edit.props } } : edit);
  if (want.inspect) wantInspect = true;
  const answer = new Promise<api.Applied | null>((done) => waiters.push({ key: k, done }));
  void pump();
  return answer;
}
/** Ask for a frame of the current view (with the picked node's place or Inspector when asked). */
export function frame(want: { get?: boolean; inspect?: boolean } = {}): Promise<void> {
  if (want.get) wantPlaced = true;
  if (want.inspect) wantInspect = true;
  const drawn = new Promise<void>((done) => waiters.push({ key: "", done: () => done() }));
  void pump();
  return drawn;
}
/** Everything asked so far is drawn (a drag let go waits for its last move). */
const settled = () => (busy || queued.size ? new Promise<void>((r) => idle.push(r)) : Promise.resolve());

async function pump() {
  if (busy) return;
  const project = app.project?.path;
  // No scene open to make them in (another is being opened in this window's slot): they go.
  if (!project || !scene.opened) return dropEdits();
  if (!view.w || !view.h) return void (await applyUndrawn());
  busy = true;
  try {
    while (queued.size || waiters.length) {
      const edits = [...queued.entries()];
      queued.clear();
      const mine = waiters;
      waiters = [];
      const inspect = wantInspect && scene.inspecting;
      const get = wantPlaced;
      wantInspect = wantPlaced = false;
      const mode = scene.mode;
      const picked = scene.picked;
      let head: FrameHead | null = null;
      try {
        const extra: Record<string, unknown> = {};
        if (edits.length) extra.edits = edits.map(([, e]) => e);
        if (get) extra.get = true;
        if (inspect) Object.assign(extra, { inspect: true, open: scene.inspectOpen });
        const got = await api.sceneFrame(project, mode, { op: "frame", ...request(extra) });
        head = got.head;
        scene.frames++;
        if (scene.opened) {
          scene.head = head;
          setPicture(URL.createObjectURL(got.picture));
        }
      } catch (e) {
        scene.error = oneLine(errorText(e));
      }
      if (head && scene.picked === picked && picked) {
        if (head.placed?.node !== undefined) scene.placed = head.placed;
        // Newer edits are on their way: their own frame brings the Inspector they leave.
        if (head.inspected?.sections && !queued.size) scene.inspected = head.inspected;
      }
      const keys = edits.map(([k]) => k);
      for (const w of mine) w.done(w.key ? (head?.edits?.[keys.indexOf(w.key)] ?? null) : null);
      for (const [i, applied] of (head?.edits ?? []).entries()) if (!applied.ok) toast.error(applied.error ?? `Godot couldn't change ${nodeName(edits[i]?.[1].node ?? "")}.`);
      if (head && scene.beforeReady && scene.showBefore && !holding() && !queued.size) {
        const was = await api.sceneFrame(project, mode, { op: "frame", ...request({ slot: slotOf("before"), w: 432, h: Math.round((432 * view.h) / view.w), select: undefined }) }).catch(() => null);
        if (was) setBefore(URL.createObjectURL(was.picture));
      }
    }
  } finally {
    busy = false;
    const done = idle;
    idle = [];
    for (const d of done) d();
  }
}
/** No picture to draw into yet (the viewport isn't laid out): the edits are still made. */
async function applyUndrawn() {
  const project = app.project?.path;
  const edits = [...queued.entries()];
  queued.clear();
  const mine = waiters;
  waiters = [];
  const answers = new Map<string, api.Applied | null>();
  for (const [k, e] of edits) answers.set(k, project ? await api.sceneCall<api.Applied>(project, scene.mode, { ...e, slot: slotOf("main") }).catch((err) => ({ ok: false, error: oneLine(errorText(err)) })) : null);
  for (const w of mine) w.done(answers.get(w.key) ?? null);
  const done = idle;
  idle = [];
  for (const d of done) d();
}
/** Nothing is open to make edits in: those waiting are let go unmade (their scene is gone). */
function dropEdits() {
  queued.clear();
  const mine = waiters;
  waiters = [];
  for (const w of mine) w.done(null);
  const done = idle;
  idle = [];
  for (const d of done) d();
}

// ---------- picking ----------

/** Read the picked node's properties again (the Inspector was opened, or a resource in it). */
export async function refreshInspected() {
  const project = app.project?.path;
  if (!project || !scene.picked || !scene.opened || !scene.inspecting) return;
  const node = scene.picked;
  const got = await api.sceneCall<api.Inspected>(project, scene.mode, { op: "inspect", slot: slotOf("main"), node, open: scene.inspectOpen }).catch(() => null);
  if (scene.picked === node && !queued.size) scene.inspected = got?.sections ? got : null;
}
/** Open or fold one of the picked node's built-in resources in the Inspector (its property path). */
export async function toggleResource(path: string[]) {
  const k = JSON.stringify(path);
  const open = scene.inspectOpen.some((p) => JSON.stringify(p) === k);
  scene.inspectOpen = open ? scene.inspectOpen.filter((p) => JSON.stringify(p).slice(0, k.length - 1) !== k.slice(0, -1)) : [...scene.inspectOpen, path];
  if (!open) await refreshInspected();
}
/** Pick a node by its path (the node list), or nothing (""). Its place and Inspector come with the next frame. */
export async function pick(node: string) {
  scene.picked = node;
  scene.placed = null;
  scene.inspected = null;
  scene.inspectOpen = [];
  if (drawn() && scene.opened) await frame({ get: true, inspect: true });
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

// ---------- edits by hand ----------
//
// Every edit is the user's own change: drawn at once (above), pushed on this scene's undo
// list, and written into the scene file through the change system (scene_save, so it is on
// the Timeline and can be reverted). The writing waits for a short quiet spell and takes
// every edit made meanwhile in one save: a burst of edits is one change, and nothing on
// screen waits for it.

/** One section of the scene file an edit touched: a node's, or a built-in resource's it holds. */
export interface Lines {
  node: string;
  resource: string[];
  before: Record<string, string | null>;
  after: Record<string, string | null>;
  /** Godot's order for the section's lines, when Godot gave it (a new line goes where Godot would put it). */
  order?: string[];
}
/** The scene file an edit goes into: the scene showing when it was made, kept, since
 *  Godot's answer can come back after the view moved on to another scene. */
interface Target {
  project: string;
  info: SceneInfo;
}
const here = (): Target | null => (app.project?.path && scene.info ? { project: app.project.path, info: scene.info } : null);
const TOOL_WORD: Record<Tool, string> = { move: "Moved", turn: "Turned", size: "Sized" };
const AXES = ["X", "Y", "Z", "all"];
let dragStart: Placed | null = null;
let dragTarget: Target | null = null;

/** Why the picked node can't be moved by hand right now ("" when it can). */
export function lockReason(): string {
  if (!drawn()) return "Moving things needs Joinery's Godot editor.";
  if (scene.mode === "run") return "Switch to As saved to move things: with scripts running, the game moves them too.";
  if (waiting()) return "Decide the change waiting on this scene first.";
  if (scene.placed && !scene.placed.owned) return "This is inside a placed scene. Open that scene to change it.";
  if (scene.placed && scene.placed.dim !== "3d" && scene.placed.dim !== "2d") return "Only 2D and 3D nodes can be moved by hand here; a UI's layout is changed in the Inspector.";
  return "";
}
/** Why the Inspector can't change the picked node now ("" when it can). */
export function editReason(): string {
  if (!drawn()) return "Editing needs Joinery's Godot editor.";
  if (scene.mode === "run") return "Switch to As saved to edit: with scripts running, the game changes things too.";
  if (waiting()) return "Decide the change waiting on this scene first.";
  if (scene.inspected && !scene.inspected.owned) return "This is inside a placed scene. Open that scene to change it.";
  return "";
}

export function beginDrag(): boolean {
  if (lockReason() || !scene.placed?.transform) return false;
  dragStart = $state.snapshot(scene.placed) as Placed;
  dragTarget = here();
  scene.dragging = true;
  return true;
}
/** How far a held ⌘ snaps: a quarter metre (8 pixels in 2D), 15°, or a tenth of the size. */
export const snapStep = (tool: Tool, dim = scene.placed?.dim) => (tool === "move" ? (dim === "2d" ? 8 : 0.25) : tool === "turn" ? 15 : 0.1);
/** A handle moved: `amount` in metres or 2D units (move), radians (turn) or as a factor (size). */
export function dragTo(axis: number, amount: number, snap: boolean) {
  if (!dragStart) return;
  const snapBy = snapStep(scene.tool, dragStart.dim);
  void live({ op: "drag", node: dragStart.node, start: dragStart.transform, kind: scene.tool, axis, space: scene.space, amount, snap: snap ? snapBy : 0 });
}
/** The handle was let go: the move is the user's own edit. */
export async function endDrag(axis: number) {
  const start = dragStart;
  const target = dragTarget;
  dragStart = null;
  dragTarget = null;
  await settled();
  scene.dragging = false;
  const now = scene.placed;
  if (start?.transform && now?.transform && now.node === start.node) {
    commit(`${TOOL_WORD[scene.tool]} ${nodeName(start.node)}${axis < 3 ? ` along ${AXES[axis]}` : ""}`, [{ node: start.node, resource: [], before: start.props ?? {}, after: $state.snapshot(now.props) ?? {} }], target);
  }
  // The full-size picture of where it was let go.
  await frame({ inspect: true });
}
/** Where a scrub of the place numbers began, by node. */
const numbersStart = new Map<string, Placed>();
/** Numbers typed or scrubbed for the picked node's place (rotation in degrees). `final`: the
 *  last of a scrub, or a typed number: it becomes an edit of its own. */
export async function setNumbers(what: "position" | "rotation" | "scale", values: number[], final = true) {
  const start = scene.placed;
  const target = here();
  if (!start?.transform || lockReason() || values.some((v) => !Number.isFinite(v))) return;
  const before = $state.snapshot(start) as Placed;
  const k = `place\u0000${before.node}`;
  if (!numbersStart.has(k)) numbersStart.set(k, before);
  const got = await live({ op: "set", node: before.node, position: before.position, rotation: before.rotation, scale: before.scale, [what]: values }, { inspect: final });
  if (!final) return;
  const first = numbersStart.get(k) ?? before;
  numbersStart.delete(k);
  if (got?.ok && got.props && first.props) {
    const word = what === "position" ? "Moved" : what === "rotation" ? "Turned" : "Sized";
    commit(`${word} ${nodeName(before.node)}`, [{ node: before.node, resource: [], before: first.props, after: got.props }], target);
  }
}
/** The lines a run of live edits changed, kept until the run ends (a scrub let go): first before, last after. */
const gesture = new Map<string, Lines>();
/** The scene the run began in. */
let gestureTarget: Target | null = null;
function gather(node: string, resource: string[], got: api.Applied, target: Target | null) {
  if (!gesture.size) gestureTarget = target;
  const k = `${node}\u0000${resource.join("\u001f")}`;
  const lines = gesture.get(k) ?? { node, resource, before: {}, after: {} };
  for (const [name, [before, after]] of Object.entries(got.stored ?? {})) {
    if (!(name in lines.before)) lines.before[name] = before;
    lines.after[name] = after;
  }
  if (got.order?.length) lines.order = got.order;
  gesture.set(k, lines);
}

/** Properties changed in the Inspector, as Godot's text (null: back to the default), on the
 *  picked node or on a built-in resource it holds (`sub`, its property path). Shown at once
 *  (the field and the picture); `final` false while a number is being scrubbed or a colour
 *  dragged: the run becomes one edit when it ends. */
export async function setProps(props: Record<string, string | null>, label: string, opts: { sub?: string[]; final?: boolean } = {}) {
  const shown = scene.inspected;
  const target = here();
  if (!target || !shown) return;
  const why = editReason();
  if (why) return void toast.error(why);
  const sub = opts.sub ?? [];
  const final = opts.final !== false;
  showValues(sub, props);
  const got = await live({ op: "props", node: shown.node, sub, props }, { inspect: final });
  if (got?.ok) gather(shown.node, sub, got, target);
  else if (got) void refreshInspected();
  if (!final) return;
  const changes = [...gesture.values()];
  gesture.clear();
  commit(label, changes, gestureTarget ?? target);
  gestureTarget = null;
}
/** The Inspector shows new values before Godot's answer comes (it replaces them with its own). */
function showValues(sub: string[], props: Record<string, string | null>) {
  let sections = scene.inspected?.sections;
  for (const step of sub) sections = sections?.flatMap((s) => s.props).find((p) => p.name === step)?.res?.sections;
  for (const p of sections?.flatMap((s) => s.props) ?? []) {
    if (!(p.name in props)) continue;
    const text = props[p.name];
    p.value = text ?? p.default ?? p.value;
    p.changed = text !== null && text !== p.default;
  }
}

const nodeName = (path: string) => (path === "." ? (scene.info?.nodes[0]?.name ?? "the root") : (path.split("/").pop() ?? path));
/** Only the lines that differ, per section; nothing at all when nothing does. */
function differing(changes: Lines[]): Lines[] {
  const out: Lines[] = [];
  for (const c of changes) {
    const names = Object.keys(c.after).filter((n) => (c.before[n] ?? null) !== (c.after[n] ?? null));
    if (names.length) out.push({ node: c.node, resource: c.resource, before: Object.fromEntries(names.map((n) => [n, c.before[n] ?? null])), after: Object.fromEntries(names.map((n) => [n, c.after[n] ?? null])), ...(c.order ? { order: c.order } : {}) });
  }
  return out;
}
/** An edit is made: it goes on its scene's undo list, and its lines are written soon, into
 *  the scene it was made in. */
function commit(label: string, changes: Lines[], target: Target | null) {
  const lines = differing(changes);
  if (!lines.length || !target) return;
  // The view moved on to another scene meanwhile: that one's undo list isn't this edit's.
  if (scene.info?.path === target.info.path && app.project?.path === target.project) {
    scene.undo = [...scene.undo, { label, lines }];
    scene.redo = [];
  }
  queueWrite(lines, "after", label, target);
}
/** Show one side of an edit in Godot again (undo, redo), drawn in the next frame. */
async function putBack(edit: Edit, side: "before" | "after") {
  const answers = await Promise.all(edit.lines.map((l) => live({ op: "props", node: l.node, sub: l.resource, props: l[side] }, { inspect: true })));
  return answers.every((a) => a?.ok);
}
const undoable = () => drawn() && scene.mode === "saved" && !waiting() && !scene.dragging && !scene.scrubbing;
export const canUndo = () => scene.undo.length > 0 && undoable();
export const canRedo = () => scene.redo.length > 0 && undoable();
/** Undo the last edit by hand: it goes back at once, and that is saved as your change too. */
export async function undoEdit() {
  const edit = scene.undo.at(-1);
  const target = here();
  if (!edit || !canUndo()) return;
  scene.undo = scene.undo.slice(0, -1);
  scene.redo = [...scene.redo, edit];
  const names = [...new Set(edit.lines.map((l) => nodeName(l.node)))];
  if (await putBack(edit, "before")) queueWrite(edit.lines, "before", `Put ${names.length > 2 ? `${names[0]} and ${names.length - 1} more` : names.join(" and ")} back`, target);
}
export async function redoEdit() {
  const edit = scene.redo.at(-1);
  const target = here();
  if (!edit || !canRedo()) return;
  scene.redo = scene.redo.slice(0, -1);
  scene.undo = [...scene.undo, edit];
  if (await putBack(edit, "after")) queueWrite(edit.lines, "after", edit.label, target);
}

// ---------- writing edits into the scene file, batched ----------

/** How long the edits wait for a quiet spell before they are written as one change. */
export const SAVE_AFTER = 700;
const unsaved = new Map<string, api.NodeEdit>();
/** The project and scene the waiting edits belong to (kept: the view may move on before they are written). */
let unsavedFor: Target | null = null;
let labels: string[] = [];
let saveTimer: ReturnType<typeof setTimeout> | undefined;
/** The last write, and the last write of each scene ("project\0path"): writes go one at a time. */
let writing: Promise<void> | null = null;
const writes = new Map<string, Promise<void>>();
/** The waiting batch's number in this window: the app keeps each batch by it until written. */
let batch = 1;
const batchKey = () => `${windowId}:${String(batch).padStart(8, "0")}`;

function queueWrite(lines: Lines[], side: "before" | "after", label: string, target: Target | null) {
  if (!target) return;
  // Edits of another scene still waiting are written first, on their own.
  if (unsavedFor && (unsavedFor.info !== target.info || unsavedFor.project !== target.project)) writeWaiting(true);
  unsavedFor ??= target;
  for (const l of lines) {
    const k = `${l.node}\u0000${l.resource.join("\u001f")}`;
    const e: api.NodeEdit = unsaved.get(k) ?? { node: l.node, ...(l.resource.length ? { resource: l.resource } : {}), props: {} };
    Object.assign(e.props, l[side]);
    if (l.order?.length) e.order = l.order;
    unsaved.set(k, e);
  }
  labels.push(label);
  scene.unsaved = true;
  // The app is told what waits, so quitting before the quiet spell ends still writes it.
  const edits = [...unsaved.values()];
  void api.sceneWaiting(batchKey(), { project: unsavedFor.project, path: unsavedFor.info.path, base: unsavedFor.info.sha256, edits, summary: batchLabel(labels, edits) });
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => void flushSaves(), SAVE_AFTER);
}
/** What the Timeline and the toast call a batch: its one edit's words, else what it touched. */
function batchLabel(all: string[], edits: api.NodeEdit[]): string {
  const words = [...new Set(all)];
  if (words.length === 1) return words[0];
  const nodes = [...new Set(edits.map((e) => nodeName(e.node)))];
  return nodes.length === 1 ? `Changed ${nodes[0]}` : nodes.length === 2 ? `Changed ${nodes[0]} and ${nodes[1]}` : `Changed ${nodes[0]} and ${nodes.length - 1} more`;
}
/** Start writing the waiting edits (a quiet spell came, or the scene is being left), in the
 *  background. The batch is taken at once, so edits made while an earlier write is still
 *  going wait for the next one. `force`: even with a handle or number still held (another
 *  scene's edits are leaving). */
function writeWaiting(force = false) {
  clearTimeout(saveTimer);
  if (!unsaved.size || !unsavedFor) return;
  if (!force && (scene.dragging || scene.scrubbing)) {
    // Still held: it is written when let go.
    saveTimer = setTimeout(() => void flushSaves(), SAVE_AFTER);
    return;
  }
  const edits = [...unsaved.values()];
  const label = batchLabel(labels, edits);
  const target = unsavedFor;
  const key = batchKey();
  batch++;
  unsaved.clear();
  labels = [];
  unsavedFor = null;
  scene.unsaved = false;
  const before = writing;
  const mine: Promise<void> = (async () => {
    await before;
    const ok = await save(target.project, target.info, edits, label, key);
    if (!ok && scene.info === target.info) {
      // The file wasn't written: show it as it is, and forget edits it never had.
      scene.undo = [];
      scene.redo = [];
      await load(true, false);
    }
  })();
  const file = `${target.project}\u0000${target.info.path}`;
  writing = mine;
  writes.set(file, mine);
  void mine.finally(() => {
    if (writing === mine) writing = null;
    if (writes.get(file) === mine) writes.delete(file);
  });
}
/** Write the waiting edits now and wait until every write is in its file. */
export async function flushSaves(force = false): Promise<void> {
  writeWaiting(force);
  while (writing) await writing;
  scene.unsaved = unsaved.size > 0;
}
/** Write edits into the scene file as the user's own change (one save, one change). `key`:
 *  the batch as the app keeps it until written. */
async function save(project: string, info: SceneInfo, edits: api.NodeEdit[], label: string, key: string): Promise<boolean> {
  scene.saving = true;
  try {
    const saved = await api.sceneSave(project, info.path, info.sha256, edits, label, key);
    if (saved.conflict) {
      toast.error(`${sceneName(info.path)} changed on disk. It was read again; nothing of yours was written.`);
      return false;
    }
    if (saved.sha256) info.sha256 = saved.sha256;
    scene.saves++;
    if (saved.unchanged) return true;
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

// ---------- staying true to the file ----------

/** Unique per window: a window ignores its own announcements. */
const windowId = Math.random().toString(36).slice(2);
let listening = false;
/** Hear the other window (a popped-out scene and the main one show the same file). */
export function startScenes() {
  if (listening) return;
  listening = true;
  // A window that closes writes what waits, lets go of the renderer it was keeping, and of
  // the slots it drew in (a popped-out window's are its own).
  addEventListener("beforeunload", () => {
    void flushSaves(true);
    const project = app.project?.path;
    if (project && scene.popped) for (const slot of [slotOf("main"), slotOf("before")]) void api.sceneCall(project, scene.mode, { op: "close", slot }).catch(() => {});
    hold(false);
  });
  void listen<{ project: string; scene: string; from: string }>("scene://saved", (e) => {
    if (e.payload.from !== windowId && e.payload.project === app.project?.path && e.payload.scene === active()) void load(true);
  }).catch(() => {});
  void listen<{ scene: string; node: string; from: string }>("scene://picked", (e) => {
    if (e.payload.from !== windowId && e.payload.scene === active() && e.payload.node !== scene.picked) {
      scene.picked = e.payload.node;
      scene.inspectOpen = [];
      void frame({ get: true, inspect: true });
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
  // Edits still waiting go into the project they were made in.
  void flushSaves();
  if (previous) void api.sceneStop(previous);
  held = "";
  loadedFor = "";
  scene.rows = null;
  scene.renderer = null;
  scene.picker = false;
  reset();
  remember();
}
