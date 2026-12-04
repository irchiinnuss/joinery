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
  props: Record<string, string | null>;
}
export interface Saved {
  conflict?: boolean;
  unchanged?: boolean;
  sha256?: string;
  transaction_id?: string;
  summary?: string;
}
/** `summary`: what the toast says ("Moved Grill along X"); the Timeline says "You moved Grill along X in <scene>". */
export const sceneSave = (project: string, path: string, base: string, edits: NodeEdit[], summary = "") => invoke<Saved>("scene_save", { project, path, base, edits, summary: summary || null });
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
