// The scene view's commands (app/src-tauri/src/scene_view.rs): scenes read from their
// files, and the hidden Godot that draws them.
import { convertFileSrc } from "@tauri-apps/api/core";
import { invoke } from "../lib/errors";

/** One node the scene itself holds; a placed scene or model is one node. */
export interface SceneNode {
  /** "." for the root, else "Rooms/Hangout/Grill". */
  path: string;
  name: string;
  /** Godot's class ("" for a placed scene or model). */
  type: string;
  depth: number;
  scene: string;
  model: string;
  script: string;
  dim: "3d" | "2d" | "ui" | "";
  line: number;
}
export type SceneKind = "level" | "object" | "ui" | "2d" | "script";
export interface SceneInfo {
  path: string;
  kind: SceneKind;
  dim: "3d" | "2d" | "ui";
  root: string;
  inherits: string;
  nodes: SceneNode[];
  placed: number;
  built_by: string;
  sha256: string;
}
export interface SceneRow {
  path: string;
  kind: SceneKind;
  dim: string;
  nodes: number;
  used_by: number;
  main: boolean;
}
export interface Renderer {
  available: boolean;
  editor: string;
  reason: string;
}
/** "saved": as the file holds it, no game code runs. "run": with the project's scripts running. */
export type Mode = "saved" | "run";
export interface Opened {
  kind: "3d" | "2d" | "ui";
  nodes: number;
  visuals: number;
  scripts_stripped: number;
  ui_size: [number, number];
  cameras: string[];
  added: { light?: boolean; environment?: boolean };
}
export interface Gizmo {
  visible: boolean;
  origin?: [number, number];
  tips?: [number, number][];
  /** How much each axis points at the camera (-1…1): which way a turn looks on screen. */
  facing?: number[];
  /** The handles' length in metres. */
  length?: number;
}
export interface FrameHead {
  w: number;
  h: number;
  kind: string;
  select?: number[];
  gizmo?: Gizmo;
  right?: number[];
  up?: number[];
  metres_per_px?: number;
  units_per_px?: number;
  /** What each edit the frame carried did, in order (scene_view.gd `_apply`). */
  edits?: Applied[];
  /** The picked node's place, when the frame carried edits or asked for it. */
  placed?: Placed;
  /** The picked node's Inspector, when asked for. */
  inspected?: Inspected;
}
/** An edit Godot made: a place (set, drag) or the scene file's lines it changed (props). */
export interface Applied extends Partial<Placed> {
  ok: boolean;
  error?: string;
  /** props: each changed line as [before, after], Godot's text or null (no line). */
  stored?: Record<string, [string | null, string | null]>;
  /** props: the property names in the order Godot writes them, so a new line goes where Godot would put it. */
  order?: string[];
}
/** A node's place as Godot holds it, and the text it writes for it in a scene file. */
export interface Placed {
  node: string;
  type: string;
  owned: boolean;
  dim: "3d" | "2d" | "ui" | "";
  transform?: number[];
  position?: number[];
  rotation?: number[];
  scale?: number[];
  props?: Record<string, string | null>;
}

/** One property as Godot's Inspector lists it (resources/scene_view.gd `_inspect`). */
export interface InspectProp {
  name: string;
  label: string;
  /** Godot's Variant.Type. */
  type: number;
  /** Godot's PropertyHint and its string (range "0,1,0.01", enum "A,B:5"…). */
  hint: number;
  hint_string: string;
  group: string;
  subgroup: string;
  read_only: boolean;
  /** Godot's own text for the value (var_to_str): Resource("res://…") for a resource file,
   *  SubResource("id") for one of the scene's own, "null" for none. */
  value: string;
  default?: string;
  /** Differs from its default (Godot's revert arrow). */
  changed: boolean;
  /** A resource value: its class, and its file, or built in (the scene's `own` opens in place). */
  res?: { class: string; name: string; builtin: boolean; own?: boolean; path?: string; sections?: InspectSection[] };
  /** A layer grid: how many layers, and the project's names for them ("1": "World"). */
  layers?: { count: number; names: Record<string, string> };
  /** Too long to show whole (a long list): shown by its size, changed in Godot. */
  big?: boolean;
  /** A node the script points at, by its path from this one. */
  node_ref?: boolean;
}
export interface InspectSection {
  category: string;
  props: InspectProp[];
}
export interface Inspected {
  node: string;
  name: string;
  type: string;
  owned: boolean;
  script?: string;
  /** The scene this node places, when it places one. */
  scene?: string;
  sections: InspectSection[];
}
/** A project file a resource property can take. */
export interface ResourceFile {
  path: string;
  type: string;
}

export const sceneList = (project: string) => invoke<SceneRow[]>("scene_list", { project });
export const sceneInfo = (project: string, path: string) => invoke<SceneInfo>("scene_info", { project, path });
export const sceneRenderer = (project: string) => invoke<Renderer>("scene_renderer", { project });
/** `frame`: the scene's kind from its file; a level frames the middle 90% of what it places, an object all of it. */
export const sceneOpen = (project: string, path: string, mode: Mode, slot = "main", beforeOf?: string, fresh = false, frame: SceneKind | "" = "") =>
  invoke<Opened>("scene_open", { project, path, mode, slot, beforeOf: beforeOf ?? null, fresh, frame });
export const sceneCall = <T>(project: string, mode: Mode, request: Record<string, unknown>) => invoke<T>("scene_call", { project, mode, request });
export const sceneHold = (project: string, held: boolean) => invoke<void>("scene_hold", { project, held }).catch(() => {});
export const sceneStop = (project: string) => invoke<number>("scene_stop", { project }).catch(() => 0);
export interface NodeEdit {
  node: string;
  /** The property path to one of the scene's own built-in resources the node holds (["mesh"]). */
  resource?: string[];
  props: Record<string, string | null>;
  /** Godot's order for the section's lines (Applied.order). */
  order?: string[];
}
/** The project's files of the types a resource property takes (its hint: "Mesh,Material"). */
export const sceneResources = (project: string, mode: Mode, types: string) =>
  invoke<{ files: ResourceFile[] }>("scene_call", { project, mode, request: { op: "resources", types } }).then((r) => r.files ?? []);
export interface Saved {
  conflict?: boolean;
  unchanged?: boolean;
  sha256?: string;
  transaction_id?: string;
  summary?: string;
}
/** `summary`: what the toast says ("Moved Grill along X"); the Timeline says "You moved Grill along X in <scene>".
 *  `waiting`: the batch it writes, as told to `sceneWaiting`. */
export const sceneSave = (project: string, path: string, base: string, edits: NodeEdit[], summary = "", waiting = "") =>
  invoke<Saved>("scene_save", { project, path, base, edits, summary: summary || null, waiting: waiting || null });
/** A batch of edits waiting for its quiet spell, told to the app as it grows (null: nothing
 *  waits), so quitting before the spell ends still writes it (scene_view.rs `write_waiting`). */
export interface Waiting {
  project: string;
  path: string;
  base: string;
  edits: NodeEdit[];
  summary: string;
}
export const sceneWaiting = (key: string, batch: Waiting | null) => invoke<void>("scene_waiting", { key, batch }).catch(() => {});
export const scenePopOut = (project: string, chat: string, scene: string) => invoke<string>("scene_pop_out", { project, chat, scene });

const thumbs = new Map<string, Promise<string | null>>();
/** A scene's small picture for the picker, as a URL (null: show its kind's icon). */
export function sceneThumb(project: string, path: string): Promise<string | null> {
  const key = `${project}\u0000${path}`;
  let p = thumbs.get(key);
  if (!p) {
    p = invoke<string | null>("scene_thumb", { project, path })
      .then((file) => (file ? convertFileSrc(file) : null))
      .catch(() => null);
    thumbs.set(key, p);
  }
  return p;
}
/** A saved scene's picture is stale. */
export const forgetThumb = (project: string, path: string) => thumbs.delete(`${project}\u0000${path}`);

/** A frame: the reply's head and its picture, unpacked from one buffer (scene_view.rs `pack`). */
export async function sceneFrame(project: string, mode: Mode, request: Record<string, unknown>): Promise<{ head: FrameHead; picture: Blob }> {
  const raw = await invoke<ArrayBuffer | number[]>("scene_frame", { project, mode, request });
  const bytes = raw instanceof ArrayBuffer ? new Uint8Array(raw) : new Uint8Array(raw);
  const n = new DataView(bytes.buffer, bytes.byteOffset, 4).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + n))) as FrameHead;
  const type = request.fmt === "png" ? "image/png" : "image/jpeg";
  return { head, picture: new Blob([bytes.slice(4 + n)], { type }) };
}
