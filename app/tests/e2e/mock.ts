// The mocked backend for the app's end-to-end tests: answers every Tauri command the
// way the Rust side does, from real CLI output captured read-only (tests/fixtures),
// and records each call so tests can check what the UI asked for.
import { test as base, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const fixture = (name: string) => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));

export const PROJECT = "/home/dev/yard-day";
export const CIGARETTE_CHAT = "20261123-234727-5faf1b";
export const SMALL_CHAT = "20261128-203642-3d006b";
export const CIGARETTE_TX = "f47324e8a2fc4951af65d49cde7c2846";

/** The host's `model_catalog` (bridge/model_catalog.py): the other signed-in agents'
 *  models from their own CLI listings, as Codex's `codex debug models` gave them. */
export const MODEL_CATALOG = {
  kind: "model_catalog",
  agents: {
    codex: [
      { id: "gpt-6.3-astra", name: "GPT-6.3-Astra", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default_effort: "low", is_default: false, hint: "Our most capable and intuitive model." },
      { id: "gpt-6.2-sol", name: "GPT-6.2-Sol", efforts: ["low", "medium", "high", "xhigh", "max", "ultra"], default_effort: "low", is_default: true, hint: "Fast, go-to model for coding and everyday work." },
    ],
  },
};
/** A turn's `usage` (bridge/protocol.py Usage) as Claude Code reports it: the context
 *  the chat holds, its tokens and cost, and the account's plan limits. */
export const USAGE_EVENT = {
  kind: "usage",
  model: "claude-opus-5-5",
  context_used: 412_000,
  context_window: 1_000_000,
  input_tokens: 1_388_000,
  output_tokens: 21_400,
  cached_tokens: 1_210_000,
  cost_usd: 2.84,
  limits: [
    { window: "five_hour", used: 0.42, resets_at: 1797190800 },
    { window: "seven_day", used: 0.18, resets_at: 1797732000 },
  ],
};

export interface MockOptions {
  /** Open a project at launch (the app's launch_options). null: the picker shows. */
  project?: string | null;
  view?: string;
  theme?: "dark" | "light";
  chat?: string;
  palette?: boolean;
  /** Transactions shown as waiting for review (a copy of real ones with state "review"). */
  pending?: string[];
  /** Commands that fail with this message, or with a command failure as Rust sends
   *  it ({message, command, code, stderr}: src-tauri/src/error.rs). */
  fail?: Record<string, string | { message: string; command: string; code: number | null; stderr: string }>;
  /** Host events sent, in order, after a message is sent. */
  script?: { event: string; payload: unknown; delay?: number }[];
  /** No chats, no changes, no assets, no timeline (a new project). */
  empty?: boolean;
  /** Recent projects in local storage. */
  recent?: string[];
  /** Local storage entries to start with. */
  storage?: Record<string, string>;
  /** What the folder picker returns. */
  pick?: string | string[] | null;
  /** The new-project wizard: fail these catalogue parts, fail creating at a step, warn at a step. */
  catalogueFail?: Partial<Record<"blueprints" | "tools" | "bible" | "brief", { helper_missing?: boolean; reason?: string; details?: string; noHome?: boolean }>>;
  createFailAt?: number;
  createWarnAt?: number;
  /** connect status: agents ready (default: claude), and a saved API profile. */
  readyAgents?: string[];
  profiles?: boolean;
  /** Fields merged into real transactions, by id (e.g. auto_notes a kept change would carry). */
  txPatch?: Record<string, Record<string, unknown>>;
  /** Add yard-day's reverted change to the history (tests/fixtures/transactions-reverted.json). */
  reverted?: boolean;
  /** Preview at launch (JOINERY_PREVIEW). */
  previewPath?: string;
  /** The Files view: yard-day's tree and a few real files (tests/fixtures/yard-tree.json,
   *  tests/fixtures/yard-files) by default; `bigTree` answers files_list with that many files,
   *  `bigFile` adds game/big.gd with that many lines. */
  bigTree?: number;
  bigFile?: number;
  /** Add assets backed by tests/fixtures/files (a model, texture, sound, script, scene, material). */
  previewFiles?: boolean;
  /** The diff sheet (src-tauri/src/diff.rs): change_files answers by transaction id, file_diff by
   *  path; bigDiff makes file_diff answer a diff of that many lines for any path ending "big.gd". */
  diffs?: { files?: Record<string, unknown>; byPath?: Record<string, unknown> };
  bigDiff?: number;
  /** Scale the listings up: assets to this many, chat entries repeated this many times. */
  bigAssets?: number;
  bigChat?: number;
  /** Extra canned answers: command -> result. */
  answers?: Record<string, unknown>;
  // Settings rows (settings_read / settings_write): answers by "read:<key>" or
  // "write:<key>" over the captured fixtures, and keys whose call fails with a message.
  settings?: Record<string, unknown>;
  settingsFail?: Record<string, string>;
  /** The project is wired to an install older than add-ons (0.8.4) until "Use Joinery 1.0
   *  for this project" runs (use_app_install, mocked: nothing is rewired). */
  oldInstall?: boolean;
  /** Commands that answer only after this many ms (a loading toast shows meanwhile). */
  delay?: Record<string, number>;
  /** The scene view (src-tauri/src/scene_view.rs): `stock` answers scene_renderer as an install
   *  with stock Godot only (the draft view); `conflict` makes scene_save find the file changed;
   *  `frameMs` and `saveMs` make a frame carrying edits, and a save, take that long. */
  scene?: { stock?: boolean; conflict?: boolean; frameMs?: number; saveMs?: number };
  /** The Add-ons hub (src-tauri/src/addons.rs): installed rows, `info` answers by id or
   *  file, local manifest files, settings fields, library items; commands that fail. */
  addons?: AddonsMock;
  /** The look's approval as the listing says it (art_approval.status): default approved. */
  artBible?: Record<string, unknown>;
}

export interface AddonsMock {
  rows: Record<string, unknown>[];
  infos: Record<string, Record<string, unknown>>;
  available: string[];
  fields?: Record<string, unknown[]>;
  library?: { into: string; items: Record<string, unknown>[] };
  fail?: Record<string, string>;
}

export interface Call {
  cmd: string;
  args: Record<string, unknown>;
}

function backend(data: {
  opts: MockOptions;
  tx: { transactions: Record<string, unknown>[] };
  /** yard-day's reverted change, added with `reverted`. */
  reverted?: Record<string, unknown>[];
  chats: unknown[];
  histories: Record<string, unknown>;
  timeline: unknown;
  workspace: unknown;
  connect: unknown;
  project: string;
  catalogue: Record<string, unknown>;
  /** new_chat_ideas' answer (tests/fixtures/new-chat-ideas.json). */
  ideas?: unknown;
  /** Real `joinery` read outputs for the settings rows (tests/fixtures/settings), by key. */
  settings?: Record<string, unknown>;
  /** The host's `model_catalog` on a model refresh (MODEL_CATALOG). */
  modelCatalog?: unknown;
}) {
  // A blank page between screens (about:blank) has no storage and no app: nothing to mock there.
  if (location.protocol === "about:") return;
  const { opts } = data;
  const FIXTURE_ASSETS: { path: string; tool: string; kind: string; origin: string; integrity: string; recipe?: string; sources?: string[]; previews?: string[]; open_options?: { tool: string; name: string; path: string; available: boolean; reason?: string }[] }[] = [
    { path: "art/props/quad.gltf", tool: "blender", kind: "model", origin: "tool-created", integrity: "in sync" },
    { path: "art/props/cube.glb", tool: "blender", kind: "model", origin: "tool-created", integrity: "in sync", recipe: "recipes/cube.toml", sources: ["art/sources/cube.blend"], open_options: [
      { tool: "blender", name: "Blender", path: "art/sources/cube.blend", available: true },
      { tool: "godot", name: "Godot", path: "art/props/cube.glb", available: true },
    ] },
    { path: "art/textures/texture.png", tool: "krita", kind: "image", origin: "tool-created", integrity: "in sync", recipe: "recipes/tex.toml", sources: ["art/sources/texture.kra"], open_options: [
      { tool: "krita", name: "Krita", path: "art/sources/texture.kra", available: false, reason: "Application not found; configure [desktop.krita] in joinery.toml" },
    ] },
    { path: "audio/sfx/beep.wav", tool: "supercollider", kind: "audio", origin: "tool-created", integrity: "in sync", recipe: "recipes/beep.toml", sources: ["audio/sources/beep.scd"], open_options: [
      { tool: "supercollider", name: "SuperCollider", path: "audio/sources/beep.scd", available: true },
    ] },
    { path: "art/materials/clay.tres", tool: "godot", kind: "material", origin: "tool-created", integrity: "in sync" },
    { path: "game/player/player.gd", tool: "godot", kind: "script", origin: "tool-created", integrity: "in sync" },
    { path: "game/level.tscn", tool: "godot", kind: "scene", origin: "tool-created", integrity: "in sync" },
  ];
  const w = window as unknown as Record<string, unknown> & { __calls: unknown[]; __emit: (e: string, p: unknown) => Promise<void>; __long: number[] };
  w.__calls = [];
  // Long tasks (>50 ms on the main thread), for the perf checks.
  w.__long = [];
  try {
    new PerformanceObserver((list) => { for (const e of list.getEntries()) w.__long.push(e.duration); }).observe({ type: "longtask", buffered: true });
  } catch { /* not supported */ }
  if (opts.previewFiles) {
    (w as unknown as { __fixtureFiles: boolean }).__fixtureFiles = true;
    const ws = data.workspace as { assets: Record<string, unknown>[] };
    ws.assets = [...FIXTURE_ASSETS, ...ws.assets];
  }
  if (opts.bigAssets) {
    const ws = data.workspace as { assets: Record<string, unknown>[] };
    const base = ws.assets;
    // Each copy is an item of its own (assets view: one card per item), so the grid holds this many cards.
    ws.assets = Array.from({ length: opts.bigAssets }, (_, i) => ({ ...base[i % base.length], path: `${String(base[i % base.length].path).replace(/\.[^.]+$/, "")}_${i}.png`, part_of: "", parts: [] }));
  }
  if (opts.bigChat) {
    for (const h of Object.values(data.histories) as { entries: unknown[] }[]) {
      const once = h.entries;
      h.entries = Array.from({ length: opts.bigChat }, () => once).flat();
    }
  }
  // Seeded once per test: a reload keeps what the app stored since.
  if (!sessionStorage.getItem("__seeded")) {
    sessionStorage.setItem("__seeded", "1");
    for (const [k, v] of Object.entries(opts.storage ?? {})) localStorage.setItem(k, v);
    if (opts.recent) localStorage.setItem("joinery.recentProjects", JSON.stringify(opts.recent));
  }
  if (opts.reverted) data.tx.transactions = [...data.tx.transactions, ...(data.reverted ?? [])];
  const txs = data.tx.transactions.map((t) => ({ ...t, ...(opts.txPatch?.[t.id as string] ?? {}), state: (opts.pending ?? []).includes(t.id as string) ? "review" : t.state }));
  let alive = false;
  const later = (ms: number, fn: () => void) => setTimeout(fn, ms);
  /** A fixture file's text as read_text answers it, without recording a read_text call. */
  const fixtureText = async (project: unknown, path: string) => {
    const at = w.__calls.length;
    const text = String(await answer("read_text", { project, path }));
    w.__calls.splice(at, 1);
    return text;
  };
  const sha = async (t: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)))].map((b) => b.toString(16).padStart(2, "0")).join("");
  // ---- the scene view's stand-in project: yard-day's real scene names and nodes ----
  const sceneNode = (path: string, name: string, type: string, extra: Record<string, unknown> = {}) => ({ path, name, type, depth: path === "." ? 0 : path.split("/").length, scene: "", model: "", script: "", dim: type.endsWith("3D") || extra.model ? "3d" : type === "" ? "" : "ui", line: 1, ...extra });
  const placedScene = (path: string, scene: string) => sceneNode(path, path.split("/").pop()!, "", { scene, dim: "" });
  const SCENE_ROWS = [
    { path: "game/lobby/home_yard.tscn", kind: "level", dim: "3d", nodes: 144, used_by: 7, main: false },
    { path: "game/backyard_blockout.tscn", kind: "level", dim: "3d", nodes: 314, used_by: 46, main: false },
    { path: "game/level.tscn", kind: "level", dim: "3d", nodes: 42, used_by: 1, main: false },
    { path: "game/hangout/grill.tscn", kind: "object", dim: "3d", nodes: 5, used_by: 2, main: false },
    { path: "game/hangout/garden_chair.tscn", kind: "object", dim: "3d", nodes: 5, used_by: 2, main: false },
    { path: "game/critters/raccoon.tscn", kind: "object", dim: "3d", nodes: 3, used_by: 1, main: false },
    { path: "game/phone/phone_feed.tscn", kind: "ui", dim: "ui", nodes: 7, used_by: 1, main: false },
    { path: "game/minigames/pond.tscn", kind: "2d", dim: "2d", nodes: 3, used_by: 0, main: false },
    { path: "core/main.tscn", kind: "script", dim: "ui", nodes: 3, used_by: 3, main: true },
    { path: "game/yardgen/generated_yard.tscn", kind: "script", dim: "3d", nodes: 1, used_by: 3, main: false },
  ];
  const SCENE_INFOS: Record<string, { kind: string; dim: string; root: string; nodes: unknown[]; placed: number; built_by: string }> = {
    "game/lobby/home_yard.tscn": {
      kind: "level", dim: "3d", root: "Node3D", placed: 24, built_by: "",
      nodes: [
        sceneNode(".", "HomeYard", "Node3D", { script: "game/blockout/blockout_level.gd" }), sceneNode("Environment", "Environment", "WorldEnvironment", { dim: "3d" }), sceneNode("Sun", "Sun", "DirectionalLight3D"),
        sceneNode("Rooms", "Rooms", "Node3D"), sceneNode("Rooms/Hangout", "Hangout", "Node3D"), sceneNode("Rooms/Hangout/Floor", "Floor", "CSGBox3D"),
        placedScene("Rooms/Hangout/Grill", "game/hangout/grill.tscn"), placedScene("Rooms/Hangout/ChairA", "game/hangout/garden_chair.tscn"), placedScene("Rooms/Hangout/ChairB", "game/hangout/garden_chair.tscn"),
        placedScene("Rooms/Hangout/BeerCooler", "game/hangout/beer_cooler.tscn"), sceneNode("Walls", "Walls", "Node3D"),
      ],
    },
    "game/hangout/grill.tscn": {
      kind: "object", dim: "3d", root: "StaticBody3D", placed: 1, built_by: "",
      nodes: [sceneNode(".", "Grill", "StaticBody3D"), sceneNode("Model", "Model", "", { model: "art/props/grill.glb", dim: "3d" }), sceneNode("KettleCollision", "KettleCollision", "CollisionShape3D"), sceneNode("EatPoint", "EatPoint", "StaticBody3D", { script: "game/hangout/eat_point.gd" }), sceneNode("EatPoint/EatCollision", "EatCollision", "CollisionShape3D")],
    },
    "game/phone/phone_feed.tscn": {
      kind: "ui", dim: "ui", root: "SubViewport", placed: 0, built_by: "",
      nodes: [sceneNode(".", "PhoneFeed", "SubViewport", { script: "game/phone/phone_feed.gd", dim: "" }), sceneNode("Screen", "Screen", "Control"), sceneNode("Screen/Background", "Background", "ColorRect"), sceneNode("Screen/TopBar", "TopBar", "Control"), sceneNode("Screen/TopBar/Title", "Title", "Label")],
    },
    // A 2D scene (app/src-tauri/tests/scene_real.rs draws it with a real Godot: tests/fixtures/scene/pond.jpg).
    "game/minigames/pond.tscn": {
      kind: "2d", dim: "2d", root: "Node2D", placed: 0, built_by: "",
      nodes: [sceneNode(".", "Pond", "Node2D", { dim: "2d" }), sceneNode("Water", "Water", "Polygon2D", { dim: "2d" }), sceneNode("Lily", "Lily", "Polygon2D", { dim: "2d" })],
    },
    "game/yardgen/generated_yard.tscn": { kind: "script", dim: "3d", root: "Node3D", placed: 0, built_by: "game/yardgen/generated_yard.gd", nodes: [sceneNode(".", "Yard", "Node3D", { script: "game/yardgen/generated_yard.gd" })] },
    // tests/fixtures/files/level.tscn: one placed model, the fixture cube.
    "game/level.tscn": { kind: "level", dim: "3d", root: "Node3D", placed: 1, built_by: "", nodes: [sceneNode(".", "Level", "Node3D"), sceneNode("Cube", "Cube", "", { model: "art/props/cube.glb", dim: "3d" })] },
    "game/critters/raccoon.tscn": {
      kind: "object", dim: "3d", root: "StaticBody3D", placed: 1, built_by: "",
      nodes: [sceneNode(".", "Raccoon", "StaticBody3D", { script: "game/critters/raccoon.gd" }), sceneNode("Model", "Model", "", { model: "art/props/raccoon.glb", dim: "3d" }), sceneNode("HitShape", "HitShape", "CollisionShape3D")],
    },
  };
  interface ScenePlace { position: number[]; rotation: number[]; scale: number[]; start_rotation: number[]; start_scale: number[]; undo: Record<string, { position: number[]; rotation: number[]; scale: number[] }> }
  interface SceneState { open: Record<string, { path: string; before: boolean }>; places: Record<string, ScenePlace>; pictures: Record<string, number[]>; saves: number }
  const sceneState = () => ((w as unknown as { __scene?: SceneState }).__scene ??= { open: {}, places: {}, pictures: {}, saves: 0 });
  const scenePlace = (node: string): ScenePlace => {
    const st = sceneState();
    const home: Record<string, number[][]> = { "Rooms/Hangout/Grill": [[-7.4, 0.2, -10.6], [0, 20, 0]], "Rooms/Hangout/ChairA": [[-5.2, 0.2, -8.2], [0, 135, 0]] };
    const [position, rotation] = home[node] ?? [[0, 0, 0], [0, 0, 0]];
    return (st.places[node] ??= { position: [...position], rotation: [...rotation], scale: [1, 1, 1], start_rotation: [...rotation], start_scale: [1, 1, 1], undo: {} });
  };
  /** The part of a 16:10 render a view of another shape shows (fractions of the picture). */
  const sceneCut = (size: { w: number; h: number }) => {
    const aspect = size.w / size.h;
    const wide = Math.min(1, aspect / 1.6);
    const tall = Math.min(1, 1.6 / aspect);
    return { x: (1 - wide) * 0.2, y: (1 - tall) * 0.5, w: wide, h: tall };
  };
  /** Where a node is in the picture: the grill where yard-day's own render has it, moving with its place. */
  const sceneSpot = (node: string, size: { w: number; h: number }): [number, number] => {
    const at = scenePlace(node);
    const home = node.endsWith("ChairA") ? [0.29, 0.46, -5.2, -8.2] : [0.282, 0.43, -7.4, -10.6];
    const cut = sceneCut(size);
    const [fx, fy] = [home[0] + (at.position[0] - home[2]) * 0.05, home[1] + (at.position[2] - home[3]) * 0.04 - (at.position[1] - 0.2) * 0.05];
    return [(size.w * (fx - cut.x)) / cut.w, (size.h * (fy - cut.y)) / cut.h];
  };
  const sceneNumber = (v: number) => String(Math.round(v * 10000) / 10000);
  const sceneDescribe = (node: string, at: ScenePlace) => {
    const yaw = (at.rotation[1] * Math.PI) / 180;
    const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
    const transform = [c * at.scale[0], 0, s * at.scale[2], 0, at.scale[1], 0, -s * at.scale[0], 0, c * at.scale[2], ...at.position];
    const identity = transform.every((v, i) => Math.abs(v - [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0][i]) < 1e-6);
    const owned = !/\/(Model|Body)$/.test(node);
    return { ok: true, node, type: "Node3D", owned, dim: "3d", transform, position: [...at.position], rotation: [...at.rotation], scale: [...at.scale], props: { transform: identity ? null : `Transform3D(${transform.map(sceneNumber).join(", ")})` } };
  };
  // ---- the 2D stand-in: pond.tscn, a 400×240 pond and a 60×40 lily pad on it, drawn as the
  // real render (tests/fixtures/scene/pond.jpg, where Godot fit the pond at 0.9 into 400×300) ----
  const POND = "game/minigames/pond.tscn";
  interface FlatPlace { position: number[]; rotation: number; scale: number[] }
  const flatPlace = (node: string): FlatPlace => {
    const st = sceneState() as SceneState & { flat?: Record<string, FlatPlace> };
    st.flat ??= {};
    return (st.flat[node] ??= { position: node === "Lily" ? [250, 120] : [0, 0], rotation: 0, scale: [1, 1] });
  };
  /** The canvas as the renderer aims it (scene_view.gd `_aim_2d`): the pond fit at 0.9, then zoom and pan. */
  const pondView = (size: { w: number; h: number }, req: Record<string, unknown>) => {
    const zoom = Math.min(size.w / 400, size.h / 240) * 0.9 * Number(req.zoom ?? 1);
    const pan = (req.pan as number[] | undefined) ?? [0, 0];
    const centre = [200 + Number(pan[0] ?? 0), 120 + Number(pan[1] ?? 0)];
    const at = (u: number, v: number): [number, number] => [size.w / 2 + (u - centre[0]) * zoom, size.h / 2 + (v - centre[1]) * zoom];
    const back = (x: number, y: number): [number, number] => [centre[0] + (x - size.w / 2) / zoom, centre[1] + (y - size.h / 2) / zoom];
    return { zoom, at, back };
  };
  const flatRect = (node: string): number[] => {
    if (node !== "Lily") return [0, 0, 400, 240];
    const p = flatPlace(node);
    const [hw, hh] = [30 * Math.abs(p.scale[0]), 20 * Math.abs(p.scale[1])];
    return [p.position[0] - hw, p.position[1] - hh, hw * 2, hh * 2];
  };
  const flatDescribe = (node: string) => {
    const p = flatPlace(node);
    const r = (p.rotation * Math.PI) / 180;
    const [c, s2] = [Math.cos(r), Math.sin(r)];
    const n = (v: number) => sceneNumber(v);
    return {
      ok: true, node, type: node === "." ? "Node2D" : "Polygon2D", owned: true, dim: "2d",
      transform: [c * p.scale[0], s2 * p.scale[0], -s2 * p.scale[1], c * p.scale[1], ...p.position],
      position: [...p.position], rotation: [p.rotation], scale: [...p.scale],
      props: {
        position: p.position.every((v) => Math.abs(v) < 1e-9) ? null : `Vector2(${p.position.map(n).join(", ")})`,
        rotation: Math.abs(r) < 1e-9 ? null : n(r),
        scale: p.scale.every((v) => Math.abs(v - 1) < 1e-9) ? null : `Vector2(${p.scale.map(n).join(", ")})`,
      },
    };
  };
  const flatFrom = (t: number[]): FlatPlace => ({ position: [t[4], t[5]], rotation: Math.round(((Math.atan2(t[1], t[0]) * 180) / Math.PI) * 1000) / 1000, scale: [Math.hypot(t[0], t[1]), Math.hypot(t[2], t[3])] });
  const pondFrame = async (req: Record<string, unknown>, extra: Record<string, unknown> = {}) => {
    const size = { w: Number(req.w ?? 1280), h: Number(req.h ?? 800) };
    const view = pondView(size, req);
    const image = await createImageBitmap(await (await fetch("/tests/fixtures/scene/pond.jpg")).blob());
    const canvas = new OffscreenCanvas(size.w, size.h);
    const g = canvas.getContext("2d")!;
    g.fillStyle = "#4d4d4d";
    g.fillRect(0, 0, size.w, size.h);
    // Picture pixel p is pond unit (p - 20) / 0.9 across, (p - 42) / 0.9 down.
    const s = view.zoom / 0.9;
    const [ox, oy] = view.at(-20 / 0.9, -42 / 0.9);
    g.drawImage(image, ox, oy, 400 * s, 300 * s);
    const lily = flatPlace("Lily");
    if (lily.position[0] !== 250 || lily.position[1] !== 120 || lily.rotation || lily.scale.some((v) => v !== 1)) {
      // The pad leaves its place in the render (water there) and is drawn where it is now.
      const [wx, wy] = view.at(220, 100);
      g.fillStyle = "#3373b3";
      g.fillRect(wx - 1, wy - 1, 60 * view.zoom + 2, 40 * view.zoom + 2);
      const [cx, cy] = view.at(lily.position[0], lily.position[1]);
      g.save();
      g.translate(cx, cy);
      g.rotate((lily.rotation * Math.PI) / 180);
      g.scale(lily.scale[0], lily.scale[1]);
      g.drawImage(image, 20 + 0.9 * 220, 42 + 0.9 * 100, 54, 36, -30 * view.zoom, -20 * view.zoom, 60 * view.zoom, 40 * view.zoom);
      g.restore();
    }
    const head: Record<string, unknown> = { ok: true, kind: "2d", ...size, units_per_px: 1 / view.zoom, ...extra };
    const node = String(req.select ?? "");
    if (node && node !== ".") {
      const r = flatRect(node);
      const [x0, y0] = view.at(r[0], r[1]);
      head.select = [x0, y0, r[2] * view.zoom, r[3] * view.zoom];
      const p = flatPlace(node);
      const o = view.at(p.position[0], p.position[1]);
      const a = req.space === "local" ? (p.rotation * Math.PI) / 180 : 0;
      head.gizmo = { visible: true, origin: o, tips: [[o[0] + 64 * Math.cos(a), o[1] + 64 * Math.sin(a)], [o[0] - 64 * Math.sin(a), o[1] + 64 * Math.cos(a)]], facing: [-1, -1], length: 64 / view.zoom };
    }
    const picture = new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.85 })).arrayBuffer());
    const text = new TextEncoder().encode(JSON.stringify(head));
    return [text.length & 255, (text.length >> 8) & 255, (text.length >> 16) & 255, (text.length >> 24) & 255, ...text, ...picture];
  };
  const pondCall = (req: Record<string, unknown>) => {
    const node = String(req.node ?? "");
    if (req.op === "pick") {
      const view = pondView({ w: Number(req.w ?? 1280), h: Number(req.h ?? 800) }, req);
      const [u, v] = view.back(Number(req.x), Number(req.y));
      for (const candidate of ["Lily", "Water"]) {
        const r = flatRect(candidate);
        if (u >= r[0] && u <= r[0] + r[2] && v >= r[1] && v <= r[1] + r[3]) return { ok: true, node: candidate, inner: candidate };
      }
      return { ok: true, node: "", inner: "" };
    }
    if (req.op === "close") return { ok: true };
    const p = flatPlace(node);
    if (req.op === "drag") {
      const start = flatFrom(req.start as number[]);
      const snap = Number(req.snap ?? 0);
      let amount = Number(req.amount ?? 0);
      Object.assign(p, { position: [...start.position], rotation: start.rotation, scale: [...start.scale] });
      if (req.kind === "move") {
        if (snap) amount = Math.round(amount / snap) * snap;
        p.position[Number(req.axis) === 1 ? 1 : 0] += amount;
      } else if (req.kind === "turn") {
        let deg = (amount * 180) / Math.PI;
        if (snap) deg = Math.round(deg / snap) * snap;
        p.rotation = Math.round((start.rotation + deg) * 1000) / 1000;
      } else {
        if (snap) amount = Math.round(amount / snap) * snap;
        const axis = Number(req.axis);
        p.scale = start.scale.map((v, i) => (axis === 3 || axis === i ? Math.round(v * Math.max(amount, 0.01) * 1000) / 1000 : v));
      }
    } else if (req.op === "set") {
      if (req.transform) Object.assign(p, flatFrom(req.transform as number[]));
      if (req.position && !req.transform) p.position = [...(req.position as number[])];
      if (req.rotation && !req.transform) p.rotation = Number((req.rotation as number[])[0]);
      if (req.scale && !req.transform) p.scale = [...(req.scale as number[])];
    } else if (req.op === "props") {
      // Godot's text for the place (undo puts a side back this way), answered with the lines it changed.
      const was = flatDescribe(node).props;
      const nums = (t: string) => (t.includes("(") ? t.slice(t.indexOf("(") + 1, t.lastIndexOf(")")) : t).split(",").map(Number);
      for (const [name, text] of Object.entries(req.props as Record<string, string | null>)) {
        if (name === "position") p.position = text === null ? [0, 0] : nums(text);
        if (name === "rotation") p.rotation = text === null ? 0 : Math.round(((nums(text)[0] * 180) / Math.PI) * 1000) / 1000;
        if (name === "scale") p.scale = text === null ? [1, 1] : nums(text);
      }
      const now = flatDescribe(node).props;
      const stored = Object.fromEntries((["position", "rotation", "scale"] as const).filter((k) => was[k] !== now[k]).map((k) => [k, [was[k], now[k]]]));
      return { ok: true, node, sub: [], stored };
    }
    return flatDescribe(node);
  };
  const status = (s: unknown) => w.__emit("host://status", s);
  // Every answer is a fresh copy, as real IPC (JSON over the bridge) gives.
  w.__joineryMock = async (cmd: string, args: Record<string, unknown>) => {
    const result = await answer(cmd, args);
    return result === undefined ? undefined : JSON.parse(JSON.stringify(result));
  };
  /** `inner`: asked by the mock itself (a frame's edits), not by the app: not recorded. */
  const answer = async (cmd: string, args: Record<string, unknown>, inner = false): Promise<unknown> => {
    if (!inner) w.__calls.push({ cmd, args: JSON.parse(JSON.stringify(args ?? {})) });
    if (!inner && opts.delay?.[cmd]) await new Promise((r) => setTimeout(r, opts.delay![cmd]));
    if (!inner && opts.fail?.[cmd]) throw opts.fail[cmd];
    if (opts.answers && cmd in opts.answers) return opts.answers[cmd];
    // The Export tab (src-tauri/src/export.rs, export_presets.rs). A test sets window.__export
    // (tests/e2e/export-mock.ts: presets kept in the page, templates, a run it steers);
    // without it the project has no presets and nothing is exporting.
    if (cmd.startsWith("export_")) {
      const own = (w as unknown as { __export?: (cmd: string, args: Record<string, unknown>) => unknown }).__export;
      if (own) return own(cmd, args);
      if (cmd === "export_presets_read") return { exists: false, sha256: "", presets: [], platforms: ["macOS", "Linux", "Windows Desktop", "Web", "Android", "iOS"], conflict: false };
      if (cmd === "export_templates") return { editor: "/home/dev/joinery/bin/godot", editor_version: "4.7.2.stable.custom_build.ba6e08c89", version: "4.7.2.stable", custom_build: true, dir: "/home/dev/.local/share/godot/export_templates/4.7.2.stable", installed: true, other_versions: [], platforms: [], presets: [] };
      if (cmd === "export_builds") return [];
      if (cmd === "export_project_settings") return { etc2_astc: true };
      if (cmd === "export_state") return null;
      if (cmd === "export_cancel") return false;
      throw `Unmocked command: ${cmd}`;
    }
    // Desktop notifications, window attention and the Dock badge (lib/notifier.svelte.ts).
    // window.__focused says whether the app window has focus (default true: silent);
    // window.__notifyChannel is the click listener's channel, for simulating a click.
    if (cmd.startsWith("plugin:notification|") || cmd.startsWith("plugin:window|")) {
      const wn = w as unknown as { __focused?: boolean; __notifyChannel?: number };
      if (cmd === "plugin:window|is_focused") return wn.__focused ?? true;
      // window.__fullscreen: the window is in full screen (the top row drops its traffic-light inset).
      if (cmd === "plugin:window|is_fullscreen") return (w as unknown as { __fullscreen?: boolean }).__fullscreen ?? false;
      if (cmd === "plugin:notification|is_permission_granted") return true;
      if (cmd === "plugin:notification|request_permission") return "granted";
      if (cmd === "plugin:notification|register_listener") wn.__notifyChannel = (args.handler as { id: number }).id;
      return null;
    }
    // Settings rows (src-tauri/src/settings.rs): reads answer from the captured CLI output.
    if (cmd === "settings_read" || cmd === "settings_write") {
      const key = `${cmd === "settings_read" ? "read" : "write"}:${String(args.key)}`;
      if (opts.settingsFail?.[key]) throw opts.settingsFail[key];
      if (opts.settings && key in opts.settings) return opts.settings[key];
      const fixtures = data.settings ?? {};
      if (cmd === "settings_read") {
        if (args.key === "remote_requests") return { requests: [], pairing: "waiting" };
        if (args.key === "update") return { ...(fixtures.update_status as object), cached: false };
        // The project's own slash commands (`joinery command list|render`): none unless given.
        if (args.key === "commands") return { commands: [], problems: [] };
        if (args.key === "command_render") return { name: (args.value as { name: string }).name, request: `Run ${(args.value as { name: string }).name} with ${((args.value as { params: string[] }).params ?? []).join(", ")}` };
        if (args.key in fixtures) return fixtures[String(args.key)];
        throw `Unmocked settings row: ${args.key}`;
      }
      if (args.key === "history_policy_check") return { policy: {}, pruned: 0, freed_bytes: 0 };
      if (args.key === "remote_pair") return { pairing_id: "p_0ab98a065a7a", code: "482913", expires: Date.now() / 1000 + 300, url: "https://dev-mac.tail0000.ts.net/pair#482913", qr: "", qr_data: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" };
      return {};
    }
    // The Add-ons hub: a small stateful copy of `joinery addons` (install, turn on/off, remove).
    if (cmd.startsWith("addons_")) {
      const ad = opts.addons;
      if (!ad) throw `Unmocked command: ${cmd}`;
      if (ad.fail?.[cmd]) throw ad.fail[cmd];
      const id = String(args.id ?? "");
      switch (cmd) {
        case "addons_list": return { addons: ad.rows };
        case "addons_available": return ad.available;
        case "addons_info": {
          const info = ad.infos[String(args.target)];
          if (!info) throw `No add-on ${args.target}.`;
          return info;
        }
        case "addons_config_fields": {
          const t = String(args.target);
          const key = ad.infos[t] ? String(ad.infos[t].id) : t;
          return ad.fields?.[key] ?? [];
        }
        case "addons_install": {
          const info = ad.infos[String(args.file)];
          ad.rows = [...ad.rows.filter((r) => r.id !== info.id), { id: info.id, version: info.version, kind: info.kind, enabled: true, active: true, installed_by: args.by, problem: "" }];
          ad.infos[String(info.id)] = info;
          return { id: info.id, installed: true, enabled: true };
        }
        case "addons_set_enabled":
          ad.rows = ad.rows.map((r) => (r.id === id ? { ...r, enabled: !!args.on, active: !!args.on } : r));
          return { id, enabled: !!args.on };
        case "addons_remove":
          ad.rows = ad.rows.filter((r) => r.id !== id);
          return { id, removed: true };
        case "addons_configure": {
          const keys = Object.keys((args.values as Record<string, unknown>) ?? {});
          return { id, set: keys.sort(), missing: [] };
        }
        case "addons_library_search": return ad.library ?? { into: "", items: [] };
        case "addons_library_import": {
          const items = args.items as { id: string; credit: string; files: { name: string }[] }[];
          const into = ad.library?.into ?? "";
          return { into, files: items.flatMap((i) => i.files.map((f) => `${into}${i.id}/${f.name}`)), skipped: [], credits: items.map((i) => i.credit).filter(Boolean) };
        }
      }
    }
    switch (cmd) {
      case "launch_options":
        return { project: opts.project === undefined ? data.project : opts.project, view: opts.view ?? null, theme: null, chat: opts.chat ?? null, change: null, palette: !!opts.palette, preview_path: opts.previewPath ?? null };
      case "open_project":
        return { path: args.path, name: String(args.path) === data.project ? "Yard Day" : String(args.path).split("/").pop(), agents: ["claude", "codex", "gemini", "opencode"], repo: "/home/dev/joinery", repo_source: "wired" };
      case "list_chats":
        return opts.empty ? [] : data.chats;
      case "chat_history": {
        const h = data.histories[args.chatId as string];
        if (!h) throw `No chat ${args.chatId}`;
        return h;
      }
      case "list_transactions":
        return { transactions: opts.empty ? [] : txs, art_bible: (w as unknown as { __artBible?: unknown }).__artBible ?? opts.artBible ?? { state: "approved", by: "you" }, team_documents: [] };
      case "list_timeline":
        return opts.empty ? { state: "ready", entries: [], more: false } : data.timeline;
      case "list_assets":
        return opts.empty ? { tools: [], assets: [] } : { ...(data.workspace as object), cached: !args.refresh };
      case "connect_status":
        return data.connect;
      case "project_tools":
        return opts.empty ? [] : ["audacity", "blender", "godot", "krita", "material-maker", "supercollider", "surge-xt"];
      case "decide": {
        const t = txs.find((x) => x.id === args.transactionId);
        if (!t || t.state !== "review") throw "No change is waiting for your decision.";
        t.state = args.accept ? "accepted" : "rejected";
        t.decided = Date.now() / 1000;
        t.revertible = !!args.accept;
        return { transaction_id: t.id, state: t.state, changes: [], steps: [] };
      }
      case "revert_change": {
        const t = txs.find((x) => x.id === args.transactionId);
        if (!t) throw "No such change.";
        t.state = "reverted";
        return { transactions: [t] };
      }
      case "start_chat":
        alive = true;
        later(10, () => status({ state: "starting", detail: "Connecting…" }));
        later(60, () => {
          status({ state: "running", detail: "Claude Code" });
          w.__emit("host://event", { kind: "connection", state: "connected", agent: args.agent, name: args.agent === "codex" ? "Codex CLI" : "Claude Code", models: [] });
        });
        return null;
      case "stop_chat":
        if (alive) later(10, () => status({ state: "exited", code: 0, detail: "" }));
        alive = false;
        return null;
      case "host_status":
        return alive ? { state: "running", detail: "Claude Code" } : { state: "stopped" };
      case "send_message": {
        let t = 30;
        for (const step of opts.script ?? []) {
          t += step.delay ?? 30;
          later(t, () => w.__emit(step.event, step.payload));
        }
        return null;
      }
      case "request_models":
        if (!alive) throw "Connect to the agent first.";
        // The other agents' own listings come with it (bridge/model_catalog.py).
        if (data.modelCatalog) later(10, () => w.__emit("host://event", data.modelCatalog));
        return null;
      case "cancel_turn":
        // A chat task's Stop ends that task's turn; otherwise the main turn's.
        later(10, () => w.__emit("host://event", args.taskId ? { kind: "done", ok: false, task_id: args.taskId } : { kind: "done", ok: false }));
        return null;
      case "plugin:dialog|open":
        return opts.pick ?? null;
      case "connect_overview": {
        const c = JSON.parse(JSON.stringify(data.connect));
        const ready = opts.readyAgents ?? ["claude"];
        for (const a of c.agents) {
          a.connected = a.authenticated = ready.includes(a.id) && a.installed;
        }
        c.profiles = opts.profiles ? [{ id: "api_0123456789abcdef", name: "gpt-4.1", driver: "codex", endpoint: "https://api.openai.com/v1", model: "gpt-4.1", profile: true, installed: true, connected: true, authenticated: true, supported: true, reason: "", method: "API: gpt-4.1", requires_key_confirmation: false }] : [];
        return c;
      }
      case "connect_login":
        return { started: true, message: "Finish signing in with your agent, then return here." };
      case "connect_use_key":
        return { started: true, message: "Using the API key configured for this agent." };
      case "connect_configure": {
        const f = args.form as Record<string, string>;
        if (f.key === "bad") throw "The provider rejected the API key or its permissions.";
        return { profile: { id: "api_feedfacecafebeef", name: f.model, driver: f.driver, endpoint: f.endpoint, model: f.model, method: `API: ${f.model}` } };
      }
      case "project_rows":
        return (args.paths as string[]).map((p) => ({
          path: p,
          name: p === data.project ? "Yard Day" : p.split("/").pop(),
          exists: !p.includes("missing"),
          modified: p.includes("missing") ? 0 : 1795900000,
          icon: p === data.project ? "texture.png" : null,
          branch: p.includes("missing") ? null : p === data.project ? "main" : "feat/lantern",
        }));
      case "project_details": {
        const p = String(args.path);
        const missing = p.includes("missing");
        const isYard = p === data.project;
        return {
          path: p,
          name: isYard ? "Yard Day" : p.split("/").pop(),
          exists: !missing,
          modified: missing ? 0 : 1795900000,
          icon: isYard ? "texture.png" : null,
          branch: missing ? null : isYard ? "main" : "feat/lantern",
          description: isYard ? "A sunny yard-care sandbox." : null,
          godot_version: missing ? null : "4.7",
          renderer: missing ? null : "Forward+",
          main_scene: isYard ? "res://game/yard.tscn" : null,
          tools: isYard ? ["blender", "godot", "krita"] : [],
          plugins: isYard ? ["Joinery", "GUT"] : [],
          has_joinery: !missing,
          has_art_bible: isYard,
          chat_count: isYard ? 3 : 0,
          git_dirty: missing ? null : isYard ? 2 : 0,
          git_last_commit: missing ? null : "a1b2c3d Add hedge trimmer",
          git_last_commit_time: missing ? null : 1795899000,
          git_remote: isYard ? "https://github.com/example/yard-day.git" : null,
        };
      }
      case "import_check": {
        const p = String(args.path);
        const folder = p.replace(/\/(project\.godot|[^/]+\.joinery)$/, "");
        if (p.endsWith(".zip")) return { ok: false, message: "Opening a game from a \".zip\" file isn't in Joinery yet. Unzip it, then choose its folder.", folder: "" };
        return folder.includes("game") || folder === data.project ? { ok: true, message: "Valid project found at path.", folder } : { ok: false, message: "Please choose a \".joinery\" file, a \"project.godot\", a directory with one, or a \".zip\" file.", folder: "" };
      }
      case "wizard_catalogue": {
        const part = (k: string) => {
          const f = opts.catalogueFail?.[k as "tools"];
          if (!f) return { ok: data.catalogue[k] };
          if (f.noHome) return { error: { kind: "no-home" } };
          return { error: { kind: "failed", helper_missing: !!f.helper_missing, reason: f.reason ?? "it stopped with code 1", details: f.details ?? "error: something broke" } };
        };
        return { home: "/home/dev/joinery", blueprints: part("blueprints"), tools: part("tools"), bible: part("bible"), brief: part("brief") };
      }
      case "wizard_tools":
        return { ok: data.catalogue.tools };
      case "default_projects_dir":
        return "/home/dev/Documents";
      case "check_new_project_folder": {
        const p = String(args.path);
        if (p.includes("busy")) return "This folder isn't empty. Pick an empty folder for a new game, so nothing already in it gets overwritten.";
        if (p.includes("yard-day")) return "This folder already has a Godot project. Open it from the project list, or pick an empty folder.";
        return "";
      }
      case "create_project": {
        const from = Number(args.from ?? 0);
        const spec = args.spec as Record<string, unknown>;
        let t = 20;
        for (let i = from; i < 6; i++) {
          later((t += 40), () => w.__emit("setup://step", { index: i, state: "running", warning: "", failure: "", details: "" }));
          if (i === opts.createFailAt && from <= i && !(w as unknown as { __retried?: boolean }).__retried) {
            (w as unknown as { __retried?: boolean }).__retried = true;
            const fail = ["Couldn't copy Joinery into the project.", "Couldn't set up git for the project.", "Couldn't copy the starting point.", "Couldn't save your apps.", "Couldn't write the game brief.", "Couldn't write the art direction."][i];
            await new Promise((r) => setTimeout(r, t + 40));
            await w.__emit("setup://step", { index: i, state: "failed", warning: "", failure: fail, details: "uv: error: the GodotSteam mirror didn't answer" });
            throw `${fail}\nuv: error`;
          }
          later((t += 40), () => w.__emit("setup://step", { index: i, state: "done", warning: i === opts.createWarnAt ? "Couldn't download GodotSteam; add it later from Project apps." : "", failure: "", details: "" }));
        }
        await new Promise((r) => setTimeout(r, t + 60));
        return spec.path;
      }
      case "create_plain_project":
        return args.path;
      case "check_updates":
        return { available: false, message: "Joinery is up to date." };
      case "cached_listing":
      case "thumbnail":
        return null;
      // A model's parts from the registry (joinery parts --json): none listed unless a test
      // answers with tests/fixtures/parts-cube.json, so a pick falls back to the glTF's names.
      case "asset_parts":
        throw "art/sources has no part inspection for this model yet.";
      // ---- review pictures: a change's kept sides and model thumbnails (none by default) ----
      case "change_sides":
        return { original: [], stage: [] };
      case "model_thumb":
      case "save_model_thumb":
        return null;
      // ---- end review pictures ----
      // ---- the diff sheet: canned answers, else no counts and nothing kept ----
      case "change_files":
        return opts.diffs?.files?.[String(args.transactionId)] ?? { state: "", pending: false, files: [] };
      case "file_diff": {
        const path = String(args.path);
        if (opts.bigDiff && path.endsWith("big.gd")) {
          const rows: { k: string; o?: number; n?: number; s: string; w?: number[][] }[] = [];
          const hunks: number[][] = [];
          let o = 1, n = 1;
          for (let i = 0; i < opts.bigDiff; i++) {
            if (i % 50 === 25) {
              hunks.push([rows.length - 3, rows.length + 5]);
              rows.push({ k: "d", o: o++, s: `\tvar speed_${i} := ${i}.0`, w: [[16 + String(i).length, 17 + String(i).length + 2]] });
              rows.push({ k: "a", n: n++, s: `\tvar speed_${i} := ${i + 1}.5`, w: [[16 + String(i).length, 17 + String(i + 1).length + 2]] });
            } else rows.push({ k: "c", o: o++, n: n++, s: `func step_${i}(delta: float) -> void:  # line ${i}` });
          }
          return { path, change: "modified", kind: "text", state: "review", pending: true, before: null, after: null, text: { rows, hunks, added: hunks.length, removed: hunks.length }, note: "" };
        }
        if (opts.diffs?.byPath?.[path]) return opts.diffs.byPath[path];
        return { path, change: "modified", kind: null, state: "", pending: false, before: null, after: null, text: null, note: "Neither side of this file is kept any more." };
      }
      case "pane_apps":
        return [
          { id: "godot", name: "Godot", custom: false, available: true, reason: "", process: "Godot", extensions: [".tscn", ".tres", ".gd"] },
          { id: "blender", name: "Blender", custom: false, available: true, reason: "", process: "Blender", extensions: [".blend"] },
          { id: "krita", name: "Krita", custom: false, available: true, reason: "", process: "krita", extensions: [".kra", ".png"] },
          { id: "material-maker", name: "Material Maker", custom: false, available: false, reason: "Application not found; configure [desktop.material-maker] in joinery.toml", process: "Material Maker", extensions: [".ptex"] },
          { id: "supercollider", name: "SuperCollider", custom: false, available: true, reason: "", process: "SuperCollider", extensions: [".scd"] },
          { id: "surge-xt", name: "Surge XT", custom: false, available: false, reason: "Application not found; configure [desktop.surge-xt] in joinery.toml", process: "Surge XT", extensions: [] },
          { id: "pixelorama", name: "Pixelorama", custom: true, available: true, reason: "", process: "Pixelorama", extensions: [".pxo"] },
        ];
      case "open_in_app":
        if (String(args.asset).includes("missing")) throw "path is outside the project: missing";
        return { command: ["/usr/bin/open", "-a", "Blender", String(args.asset)], opened: true };
      case "asset_info": {
        const p = String(args.path);
        const known = FIXTURE_ASSETS.find((a) => a.path === p);
        // Files on disk that aren't listed assets (the channel and animation fixtures).
        if (!known && ["art/textures/channels.png", "art/props/walker.glb"].includes(p)) return { exists: true, size: 1024, modified: 1795900000, lock: null };
        return { exists: !!known, size: known ? 1528 : 0, modified: 1795900000, lock: known ? { origin: known.origin, tool: known.tool, recipe: known.recipe ?? "", sha256: "abc" } : null };
      }
      // ---- the Files view prototype (src-tauri/src/files.rs) over the yard-day snapshot ----
      case "files_list": {
        const show = (args.show as string[]) ?? [];
        if (opts.bigTree) {
          const rows = Array.from({ length: opts.bigTree }, (_, i) => ({ path: `game/area_${Math.floor(i / 500)}/part_${Math.floor(i / 50) % 10}/node_${i}.gd`, size: 900 + i }));
          return opts.bigFile ? [...rows, { path: "game/big.gd", size: opts.bigFile * 30 }] : rows;
        }
        const tree = (await (await fetch("/tests/fixtures/yard-tree.json")).json()) as { files: [string, number][] };
        const root = (p: string) => [".godot", ".joinery"].find((h) => p.startsWith(`${h}/`));
        const rows = tree.files.filter(([p]) => { const h = root(p); return !h || show.includes(h); }).map(([path, size]) => ({ path, size }));
        return opts.bigFile ? [...rows, { path: "game/big.gd", size: opts.bigFile * 30 }] : rows;
      }
      case "files_search": {
        const index = (await (await fetch("/tests/fixtures/yard-files/index.json")).json()) as string[];
        const q = String(args.query);
        const exts = (args.exts as string[]) ?? [];
        const matches: { path: string; line: number; col: number; len: number; text: string }[] = [];
        let searched = 0;
        let re: RegExp | undefined;
        if (args.regex) {
          try {
            re = new RegExp(q, "iu");
          } catch (e) {
            return { matches: [], files_searched: 0, files_matched: 0, truncated: false, elapsed_ms: 1, error: String((e as Error).message).replace(/^Invalid regular expression: [^:]+: /, "") };
          }
        }
        for (const path of index.sort()) {
          if (exts.length && !exts.includes(path.split(".").pop() ?? "")) continue;
          searched++;
          const text = await (await fetch(`/tests/fixtures/yard-files/${path}`)).text();
          text.split("\n").forEach((line, i) => {
            const m = re?.exec(line);
            const col = m ? m.index : line.toLowerCase().indexOf(q.toLowerCase());
            if (col >= 0) matches.push({ path, line: i + 1, col, len: m ? m[0].length : q.length, text: line });
          });
        }
        return { matches, files_searched: searched, files_matched: new Set(matches.map((m) => m.path)).size, truncated: false, elapsed_ms: 3 };
      }
      // ---- the editor (files_read / files_save / files_check): the fixture text, with
      // window.__disk[path] standing for a newer copy on disk and saves written there ----
      case "files_read": {
        const p = String(args.path).replace(/^res:\/\//, "");
        const disk = (w as unknown as { __disk?: Record<string, string> }).__disk ?? {};
        const text = p in disk ? disk[p] : await fixtureText(args.project, p);
        const ro = /^(\.godot|\.joinery|\.git)\//.test(p) || /(^|\/)joinery\.lock$|\.(import|uid)$/.test(p);
        return { text, sha256: await sha(text), editable: !ro, reason: ro ? `${p.split("/").pop()} is written by Joinery or Godot; it isn't edited by hand.` : "" };
      }
      case "files_save": {
        const p = String(args.path);
        const g = w as unknown as { __disk?: Record<string, string> };
        g.__disk ??= {};
        const now = p in g.__disk ? g.__disk[p] : await fixtureText(args.project, p);
        const nowSha = await sha(now);
        if (args.base && args.base !== nowSha) return { conflict: true, sha256: nowSha };
        g.__disk[p] = String(args.text);
        return { transaction_id: "e".repeat(32), summary: `You edited ${p}`, state: "accepted", sha256: await sha(String(args.text)), changes: [p], pending: [] };
      }
      case "files_check":
        return { checked: false, problems: [], note: "" };
      case "files_reveal":
      case "files_open_external":
        return null;
      // ---- end Files view ----
      // Pasted and dropped files (src-tauri/src/attachments.rs): the raw body's head names it.
      case "chat_attach": {
        const body = args as unknown as Uint8Array;
        const len = new DataView(body.buffer, body.byteOffset).getUint32(0);
        const head = JSON.parse(new TextDecoder().decode(body.slice(4, 4 + len))) as { name: string };
        (w as unknown as { __attached: { name: string; size: number }[] }).__attached ??= [];
        (w as unknown as { __attached: { name: string; size: number }[] }).__attached.push({ name: head.name, size: body.length - 4 - len });
        return `.joinery/attachments/1/${head.name}`;
      }
      case "chat_attach_paths":
        return (args.paths as string[]).map((p) => (p.startsWith(`${args.project}/`) ? p.slice(String(args.project).length + 1) : `.joinery/attachments/1/${p.split("/").pop()}`));
      case "read_text": {
        {
          const p = String(args.path).replace(/^res:\/\//, "");
          if (opts.bigFile && p === "game/big.gd") {
            return Array.from({ length: opts.bigFile }, (_, i) => (i % 40 === 0 ? `func step_${i}(delta: float) -> void:` : `\tvar speed_${i} := ${i}.0  # line ${i + 1}, see res://game/fire/fire_field.gd`)).join("\n");
          }
          const index = (await (await fetch("/tests/fixtures/yard-files/index.json")).json()) as string[];
          if (index.includes(p)) return await (await fetch(`/tests/fixtures/yard-files/${p}`)).text();
        }
        const r = await fetch(`/tests/fixtures/files/${String(args.path).split("/").pop()}`);
        if (!r.ok) throw `${args.path} isn't in the project.`;
        return await r.text();
      }
      // New-chat ideas (src-tauri/src/ideas.rs), composed from yard-day's real brief and sound pass.
      case "new_chat_ideas":
        return opts.empty ? { ideas: [] } : data.ideas;
      // Tool app icons: none installed unless a test answers app_icon.
      case "app_icon":
        return null;
      // ---- Open in Godot: no editor open unless a test answers godot_editor_state ----
      // Settings › Advanced › Godot editor (godot_bin.rs).
      case "godot_editor_setting":
        return { setting: "", choice: { path: "/home/dev/godot-builds/godot.linuxbsd.editor.x86_64", source: "install", warning: "" }, error: "" };
      case "set_godot_editor":
        return { setting: String(args.path), choice: args.path ? { path: String(args.path), source: "setting", warning: /Godot\.app/.test(String(args.path)) ? "Using a stock Godot 4.7: Joinery's editor patches are missing." : "" } : null, error: "" };
      case "godot_editor_state":
        return { running: false, pid: null };
      case "open_project_in_godot":
        return { action: "opened", pid: 4242 };
      // ---- end Open in Godot ----
      // What the project's Joinery install can do (src-tauri/src/caps.rs): 1.0 unless a test answers.
      case "joinery_capabilities": {
        const old = opts.oldInstall && !(w as unknown as { __rewired?: boolean }).__rewired;
        return old
          ? { repo: "/home/dev/joinery", version: "0.8.4", commands: ["launch", "playtest", "review-play", "played"], launch_editor: false, addons: false }
          : { repo: "/home/dev/joinery", version: "1.0.0", commands: ["launch", "addons", "playtest"], launch_editor: true, addons: true };
      }
      case "joinery_app_install":
        return { repo: "/home/dev/joinery-rs", version: "1.0.0", commands: ["launch", "addons"], launch_editor: true, addons: true };
      case "use_app_install":
        (w as unknown as { __rewired?: boolean }).__rewired = true;
        return [".claude/settings.json", ".codex/hooks.json", ".gemini/settings.json", ".opencode/plugin/joinery-gate.js"];
      // ---- Play (src-tauri/src/play.rs): a game that runs until Stop or a test's play://exit ----
      case "play_scenes":
        return { main: "game/main.tscn", scenes: ["game/level.tscn", "game/main.tscn", "game/menus/title.tscn", "game/player/player.tscn", "levels/yard.tscn"] };
      case "play_start": {
        const pl = w as unknown as { __playing?: unknown };
        pl.__playing = { project: args.project, scene: args.scene ?? null, pid: 5150, started_ms: Date.now() };
        return pl.__playing;
      }
      case "play_stop": {
        const pl = w as unknown as { __playing?: { project: string; scene: string | null } | null };
        const was = pl.__playing;
        pl.__playing = null;
        if (was) later(10, () => w.__emit("play://exit", { project: was.project, scene: was.scene, code: null, stopped: true, crashed: false, command: "godot --path /home/dev/yard-day", log: "" }));
        return !!was;
      }
      case "play_state":
        return (w as unknown as { __playing?: unknown }).__playing ?? null;
      // ---- end Play ----
      // ---- the Team tab (src-tauri/src/team.rs): not shared unless a test answers team_activity ----
      // A test sets window.__team (team activity, tests/fixtures/team), __teamRun (each action's
      // answer by kind) and __teamAfter (the activity an action leaves behind).
      case "team_activity":
        return (w as unknown as { __team?: unknown }).__team ?? { state: "no-remote", sync: "no-remote", branch: "main", branches: [], people: [], graph: [] };
      case "team_watch":
        return null;
      case "team_run": {
        const t = w as unknown as { __team?: unknown; __teamRun?: Record<string, unknown>; __teamAfter?: Record<string, unknown> };
        const kind = String((args.action as { kind: string }).kind);
        if (t.__teamAfter?.[kind]) t.__team = t.__teamAfter[kind];
        if (kind === "fetch") return t.__team;
        if (t.__teamRun && kind in t.__teamRun) return t.__teamRun[kind];
        throw `Unmocked team action: ${kind}`;
      }
      // ---- end Team ----
      // The menu bar's accelerators and View items, rebuilt from the keymap (menu.rs).
      case "set_menu_bindings":
        return null;
      // The context menu (context.rs): the clipboard's text, a chat's Rename and Delete.
      case "clipboard_read_text":
        return (w as unknown as { __clipboard?: string }).__clipboard ?? "";
      case "chat_rename": {
        const c = (data.chats as { id: string; title: string }[]).find((x) => x.id === args.chatId);
        if (c) c.title = String(args.title);
        return { chat: c };
      }
      case "chat_delete":
        data.chats = (data.chats as { id: string }[]).filter((x) => x.id !== args.chatId);
        return { deleted: args.chatId };
      // ---- chats at work, Settings → Agent (commands.rs, agent_config.rs) ----
      // window.__parallel: chats at once (0, the default, is no limit);
      // window.__endpoint: `joinery endpoint show`.
      case "todo_decide":
      case "host_command":
      // Joinery Remote at the desk (lib/remote.svelte.ts): answers and the chat files' watch.
      case "remote_ack":
      case "handover_stop":
      case "chats_watch":
        return null;
      // The look (lib/look.svelte.ts): the host answers art_review with the bible, and
      // the user's Approve look with art_approved. window.__look replaces the bible.
      case "art_review":
        later(20, () => w.__emit("host://event", (w as unknown as { __look?: unknown }).__look ?? {
          kind: "art_review", sha256: "a".repeat(64), approved: false, approved_on: "",
          text: "<!-- notes for editors -->\n# The look\n\nSun-bleached suburban yard, chunky low-poly shapes, flat colour.\n\n## Palette\n\n| Role | Hex |\n|---|---|\n| Grass | #6E9F3A |\n| Sky | #A8D4F0 |\n",
          palette: [{ role: "Grass", hex: "#6E9F3A" }, { role: "Sky", hex: "#A8D4F0" }, { role: "Brick", hex: "#B5523B" }, { role: "Shade", hex: "#2E3A4A" }],
          references: [], gaps: [], suggestions: [],
        }));
        return null;
      // Chat commands that are a check (src-tauri/src/slash_cli.rs): window.__reports by command.
      case "slash_report": {
        const r = (w as unknown as { __reports?: Record<string, unknown> }).__reports?.[String(args.command)];
        return r ?? { ok: true, text: `${args.command}: all good`, command: `joinery ${args.command} --project /home/dev/yard-day` };
      }
      case "feature_apply":
        return { ok: true, text: `Added ${args.feature}.`, command: `joinery feature ${args.action} ${args.feature}` };
      case "references_add":
        return { ok: true, text: args.plan ? "Would add 1 reference." : "Added 1 reference.", command: "joinery references add" };
      case "art_approve":
        (w as unknown as { __artBible?: unknown }).__artBible = { state: "approved", by: "you" };
        later(20, () => w.__emit("host://event", { kind: "art_approved", sha256: args.sha256 }));
        return null;
      // Files with no recorded origin (joinery/origin_record.py): window.__origin replaces the list.
      case "origin_review":
        later(20, () => w.__emit("host://event", (w as unknown as { __origin?: unknown }).__origin ?? {
          kind: "origin_review", count: 3, cut: false, sha256: "b".repeat(64),
          files: [
            { path: "art/newart/Gemini_Generated_Image_2g6y.jpg", bytes: 812000, folder: "art/newart" },
            { path: "art/newart/Gemini_Generated_Image_5a7n.jpg", bytes: 790000, folder: "art/newart" },
            { path: "art/reference/extracted/fold/crow.png", bytes: 41000, folder: "art/reference/extracted/fold" },
          ],
        }));
        return null;
      case "origin_record":
        later(20, () => w.__emit("host://event", { kind: "origin_recorded", recorded: (args.paths as string[]).length, paths: args.paths, left: 0, reference: args.reference }));
        return null;
      case "parallel_read":
        return { parallel: (w as unknown as { __parallel?: number }).__parallel ?? 0, default: 0 };
      case "parallel_write": {
        const n = Number(args.parallel);
        if (!(Number.isInteger(n) && n >= 0)) throw "Choose a number of chats, or no limit.";
        (w as unknown as { __parallel?: number }).__parallel = n;
        return { parallel: n, default: 0 };
      }
      case "endpoint_read": {
        const e = w as unknown as { __endpoint?: Record<string, unknown> };
        return e.__endpoint ?? { project: null, global: null, effective: "", keychain: true };
      }
      case "endpoint_write": {
        const e = w as unknown as { __endpoint?: Record<string, unknown> };
        const st = (e.__endpoint ??= { project: null, global: null, effective: "", keychain: true });
        const scope = String(args.scopeName);
        const form = args.form as { kind: string; base_url: string; model: string; key?: string } | null;
        const before = st[scope] as { has_key?: boolean } | null;
        st[scope] = form ? { kind: form.kind, base_url: form.base_url, model: form.model, preset: (form as { preset?: string }).preset ?? "", has_key: form.key === undefined ? !!before?.has_key : !!form.key } : null;
        st.effective = st.project ? "project" : st.global ? "global" : "";
        return form ? { endpoint: st[scope] } : { cleared: scope };
      }
      // window.__detect: `joinery endpoint detect`'s servers; __endpointModels / __endpointTest: canned answers.
      case "endpoint_detect":
        return { found: (w as unknown as { __detect?: unknown[] }).__detect ?? [] };
      case "endpoint_models":
        return (w as unknown as { __endpointModels?: unknown }).__endpointModels ?? { models: [], server: "" };
      case "endpoint_test":
        return (w as unknown as { __endpointTest?: unknown }).__endpointTest ?? { ok: false, error: "Couldn't connect.", status: null };
      // ---- end chats at work ----
      // ---- the scene view (src-tauri/src/scene_view.rs). Pictures are yard-day's own scenes as
      // Godot drew them (tests/fixtures/scene, from design/scene/spike). The stand-in renderer
      // keeps each node's place in window.__scene, so a handle drag moves the picked node's
      // rectangle and handles, and a save is recorded like a Files save. ----
      case "scene_list":
        return SCENE_ROWS;
      case "scene_renderer":
        return opts.scene?.stock
          ? { available: false, editor: "/Applications/Godot.app/Contents/MacOS/Godot", reason: "Joinery's Godot editor isn't installed, so this is a draft: grass, shaders and anything scripts build are missing." }
          : { available: true, editor: "/home/dev/joinery/bin/godot.macos.editor.arm64", reason: "" };
      case "scene_info": {
        const p = String(args.path).replace(/^res:\/\//, "");
        const known = SCENE_INFOS[p];
        const row = SCENE_ROWS.find((r) => r.path === p);
        if (!known && !row) throw `${p} isn't a scene.`;
        const base = known ?? { kind: row!.kind, dim: row!.dim, root: "Node3D", nodes: [sceneNode(".", p.split("/").pop()!.replace(".tscn", ""), "Node3D")], placed: 0, built_by: "" };
        return { path: p, inherits: "", ...base, sha256: `${"5c".repeat(30)}${String(sceneState().saves).padStart(4, "0")}` };
      }
      case "scene_open": {
        const p = String(args.path).replace(/^res:\/\//, "");
        const st = sceneState();
        st.open[String(args.slot ?? "main")] = { path: p, before: !!args.beforeOf };
        const ui = SCENE_INFOS[p]?.dim === "ui";
        if (p === POND) return { ok: true, slot: args.slot ?? "main", kind: "2d", root: "Node2D", nodes: 3, visuals: 2, scripts_stripped: 0, ui_size: [1152, 648], cameras: [], added: {} };
        return { ok: true, slot: args.slot ?? "main", kind: ui ? "ui" : "3d", root: SCENE_INFOS[p]?.root ?? "Node3D", nodes: p.endsWith("home_yard.tscn") ? 527 : 8, visuals: 3, scripts_stripped: args.mode === "run" ? 0 : 1, ui_size: ui ? [540, 1080] : [1152, 648], cameras: [], added: {} };
      }
      case "scene_frame": {
        const req = args.request as Record<string, unknown>;
        const st = sceneState();
        const slot = st.open[String(req.slot ?? "main")] ?? { path: "", before: false };
        // Edits the frame carries (scene_view.gd `_apply`): made before it is drawn, each
        // answered in its head, with the picked node's place and Inspector when asked.
        const edits = (req.edits as Record<string, unknown>[] | undefined) ?? [];
        if (edits.length && opts.scene?.frameMs) await new Promise((r) => setTimeout(r, opts.scene!.frameMs));
        const extra: Record<string, unknown> = {};
        const inner = (request: Record<string, unknown>) => answer("scene_call", { ...args, request: { slot: req.slot, ...request } }, true).catch((e) => ({ ok: false, error: String(e) }));
        if (edits.length) {
          extra.edits = [];
          for (const e of edits) (extra.edits as unknown[]).push(await inner(e));
        }
        const chosen = String(req.select ?? "");
        if (chosen && (req.get || edits.length)) extra.placed = edits.some((e) => e.op === "drag") ? (slot.path === POND ? flatDescribe(chosen) : sceneDescribe(chosen, scenePlace(chosen))) : await inner({ op: "get", node: chosen });
        if (chosen && req.inspect) extra.inspected = await inner({ op: "inspect", node: chosen, open: req.open });
        if (slot.path === POND) return pondFrame(req, extra);
        const ui = SCENE_INFOS[slot.path]?.dim === "ui";
        const name = ui ? "phone" : slot.path.endsWith("grill.tscn") ? "grill" : slot.before || !(opts.pending ?? []).length ? "hangout-before" : "hangout-after";
        const size = { w: ui ? 540 : Number(req.w ?? 1280), h: ui ? 1080 : Number(req.h ?? 800) };
        // The real render, cut to the asked shape as a camera of that shape would see it.
        const key = ui ? name : `${name}:${Math.round((size.w / size.h) * 50)}`;
        if (!st.pictures[key]) {
          const blob = await (await fetch(`/tests/fixtures/scene/${name}.jpg`)).blob();
          if (ui) st.pictures[key] = [...new Uint8Array(await blob.arrayBuffer())];
          else {
            const image = await createImageBitmap(blob);
            const cut = sceneCut(size);
            const canvas = new OffscreenCanvas(Math.min(size.w, 1100), Math.round((Math.min(size.w, 1100) * size.h) / size.w));
            canvas.getContext("2d")!.drawImage(image, cut.x * image.width, cut.y * image.height, cut.w * image.width, cut.h * image.height, 0, 0, canvas.width, canvas.height);
            st.pictures[key] = [...new Uint8Array(await (await canvas.convertToBlob({ type: "image/jpeg", quality: 0.8 })).arrayBuffer())];
          }
        }
        const head: Record<string, unknown> = { ok: true, kind: ui ? "ui" : "3d", ...size, right: [1, 0, 0], up: [0, 1, 0], metres_per_px: 0.02, ...extra };
        const node = String(req.select ?? "");
        if (node && !ui) {
          const o = sceneSpot(node, size);
          const half = (size.w * 0.042) / sceneCut(size).w;
          head.select = [o[0] - half, o[1] - size.h * 0.1, half * 2, size.h * 0.12];
          head.gizmo = { visible: true, origin: o, tips: [[o[0] + size.w * 0.06, o[1] + size.h * 0.012], [o[0], o[1] - size.h * 0.11], [o[0] - size.w * 0.03, o[1] + size.h * 0.06]], facing: [0.3, 0.5, 0.8], length: 1.2 };
        }
        const text = new TextEncoder().encode(JSON.stringify(head));
        const n = text.length;
        return [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255, ...text, ...st.pictures[key]];
      }
      case "scene_call": {
        const req = args.request as Record<string, unknown>;
        if (sceneState().open[String(req.slot ?? "main")]?.path === POND) return pondCall(req);
        const node = String(req.node ?? "");
        if (req.op === "pick") {
          const size = { w: Number(req.w ?? 1280), h: Number(req.h ?? 800) };
          for (const candidate of ["Rooms/Hangout/Grill", "Rooms/Hangout/ChairA"]) {
            const o = sceneSpot(candidate, size);
            if (Math.abs(Number(req.x) - o[0]) < (size.w * 0.042) / sceneCut(size).w && Number(req.y) > o[1] - size.h * 0.1 && Number(req.y) < o[1] + size.h * 0.02) return { ok: true, node: candidate, inner: `${candidate}/Model` };
          }
          return { ok: true, node: "", inner: "" };
        }
        if (req.op === "close") return { ok: true };
        // The project's files a resource property can take (scene_view.gd `_resources`).
        if (req.op === "resources") return { ok: true, files: ["grill", "chair", "kettle"].map((n) => ({ path: `res://art/props/${n}.tres`, type: "ArrayMesh" })) };
        // The Inspector (scene_view.gd `_inspect`, `props`): some of Godot's properties of a
        // MeshInstance3D, kept per node (and built-in resource) in the page; null puts one back
        // to its default. An edit answers with the scene-file lines it changed, as Godot does.
        if (req.op === "inspect" || req.op === "props") {
          const store = ((w as unknown as { __sceneProps?: Record<string, Record<string, string | null>> }).__sceneProps ??= {});
          const sub = ((req.sub as string[] | undefined) ?? []).join("/");
          const mine = (store[sub ? `${node}|${sub}` : node] ??= {});
          const at = scenePlace(node);
          const DEFAULTS: Record<string, string> = { visible: "true", process_mode: "0", editor_description: '""', transparency: "0.0", cast_shadow: "1", layers: "1", heat: "180.0", label: '""', mesh: "null", albedo_color: "Color(1, 1, 1, 1)", metallic: "0.0" };
          if (req.op === "props") {
            const nums = (t: string) => t.slice(t.indexOf("(") + 1, t.lastIndexOf(")")).split(",").map(Number);
            const was = sceneDescribe(node, at).props.transform;
            const stored: Record<string, [string | null, string | null]> = {};
            for (const [name, text] of Object.entries(req.props as Record<string, string | null>)) {
              if (!sub && name === "position") at.position = text === null ? [0, 0, 0] : nums(text);
              else if (!sub && name === "rotation") at.rotation = text === null ? [0, 0, 0] : nums(text).map((r) => Math.round(((r * 180) / Math.PI) * 1000) / 1000);
              else if (!sub && name === "scale") at.scale = text === null ? [1, 1, 1] : nums(text);
              else if (!sub && name === "transform") {
                const t = text === null ? [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0] : nums(text);
                at.position = t.slice(9, 12);
                at.rotation = [0, Math.round(((Math.atan2(-t[6], t[0]) * 180) / Math.PI) * 1000) / 1000, 0];
                at.scale = [Math.hypot(t[0], t[6]), t[4], Math.hypot(t[2], t[8])].map((v) => Math.round(v * 1000) / 1000);
              } else {
                // Godot's own text for a string keeps its line breaks and escapes only quotes and backslashes.
                const godot = (t: string) => (/^"/.test(t) ? `"${(JSON.parse(t) as string).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"` : t);
                const after = text === null || text === DEFAULTS[name] ? null : godot(text);
                if ((mine[name] ?? null) !== after) stored[name] = [mine[name] ?? null, after];
                mine[name] = after;
              }
            }
            const now = sceneDescribe(node, at).props.transform;
            if (now !== was) stored.transform = [was, now];
            at.start_rotation = [...at.rotation];
            at.start_scale = [...at.scale];
            return { ok: true, node, sub: req.sub ?? [], stored };
          }
          const prop = (name: string, label: string, type: number, value: string, dflt: string, extra: Record<string, unknown> = {}) =>
            ({ name, label, type, hint: 0, hint_string: "", group: "", subgroup: "", read_only: false, value, default: dflt, changed: value !== dflt, ...extra });
          const val = (name: string) => mine[name] ?? DEFAULTS[name];
          const name = node.split("/").pop() || "Blockout";
          const grill = name === "Grill";
          const mesh = mine.mesh === undefined ? `Resource("res://art/props/${grill ? "grill" : "chair"}.tres")` : (mine.mesh ?? "null");
          const material = store[`${node}|material_override`] ?? {};
          const materialOpen = ((req.open as string[][] | undefined) ?? []).some((o) => o.join("/") === "material_override");
          return {
            ok: true, node, name, type: "MeshInstance3D", owned: !/\/(Model|Body)$/.test(node),
            ...(grill ? { script: "res://game/hangout/grill.gd", scene: "res://game/hangout/grill.tscn" } : {}),
            sections: [
              ...(grill ? [{ category: "grill.gd", props: [
                prop("heat", "Heat", 3, val("heat"), DEFAULTS.heat, { hint: 1, hint_string: "0,400,1,suffix:°C" }),
                prop("label", "Label", 4, mine.label ?? '"Hot grill"', DEFAULTS.label),
                prop("smoke", "Smoke", 20, mine.smoke ?? "Color(0.42, 0.4, 0.38, 0.6)", "Color(1, 1, 1, 1)", { group: "Looks" }),
                prop("chair", "Chair", 24, 'NodePath("../ChairA")', "null", { node_ref: true, read_only: true }),
              ] }] : []),
              { category: "MeshInstance3D", props: [
                prop("mesh", "Mesh", 24, mesh, "null", { hint: 17, hint_string: "Mesh", ...(mesh === "null" ? {} : { res: { class: "ArrayMesh", name: "", builtin: false, path: mesh.slice(10, -2) } }) }),
              ] },
              { category: "GeometryInstance3D", props: [
                prop("material_override", "Material Override", 24, 'SubResource("StandardMaterial3D_k2v7p")', "null", { group: "Geometry", hint: 17, hint_string: "BaseMaterial3D,ShaderMaterial",
                  res: { class: "StandardMaterial3D", name: "", builtin: true, own: true, ...(materialOpen ? { sections: [{ category: "BaseMaterial3D", props: [
                    prop("albedo_color", "Color", 20, material.albedo_color ?? "Color(0.8, 0.3, 0.2, 1)", DEFAULTS.albedo_color, { group: "Albedo" }),
                    prop("metallic", "Metallic", 3, material.metallic ?? DEFAULTS.metallic, DEFAULTS.metallic, { group: "Metallic", hint: 1, hint_string: "0,1,0.01" }),
                  ] }] } : {}) } }),
                prop("transparency", "Transparency", 3, val("transparency"), DEFAULTS.transparency, { group: "Geometry", hint: 1, hint_string: "0,1,0.01" }),
                prop("cast_shadow", "Cast Shadow", 2, val("cast_shadow"), DEFAULTS.cast_shadow, { group: "Geometry", hint: 2, hint_string: "Off,On,Double-Sided,Shadows Only" }),
              ] },
              { category: "VisualInstance3D", props: [
                prop("layers", "Layers", 2, val("layers"), DEFAULTS.layers, { hint: 9, layers: { count: 20, names: { "1": "World", "2": "Props" } } }),
              ] },
              { category: "Node3D", props: [
                prop("position", "Position", 9, `Vector3(${at.position.join(", ")})`, "Vector3(0, 0, 0)", { group: "Transform", hint_string: "suffix:m" }),
                prop("rotation", "Rotation", 9, `Vector3(${at.rotation.map((d) => (d * Math.PI) / 180).join(", ")})`, "Vector3(0, 0, 0)", { group: "Transform", hint: 1, hint_string: "-360,360,0.1,or_less,or_greater,radians_as_degrees" }),
                prop("scale", "Scale", 9, `Vector3(${at.scale.join(", ")})`, "Vector3(1, 1, 1)", { group: "Transform" }),
                prop("visible", "Visible", 1, val("visible"), DEFAULTS.visible, { group: "Visibility" }),
              ] },
              { category: "Node", props: [
                prop("process_mode", "Mode", 2, val("process_mode"), DEFAULTS.process_mode, { group: "Process", hint: 2, hint_string: "Inherit,Pausable,When Paused,Always,Disabled" }),
                prop("editor_description", "Editor Description", 4, val("editor_description"), DEFAULTS.editor_description, { group: "Editor Description", hint: 18 }),
              ] },
            ],
          };
        }
        const at = scenePlace(node);
        if (req.op === "drag") {
          const start = req.start as number[];
          const axis = Number(req.axis);
          const snap = Number(req.snap ?? 0);
          let amount = Number(req.amount ?? 0);
          if (req.kind === "move") {
            if (snap) amount = Math.round(amount / snap) * snap;
            at.position = [start[9], start[10], start[11]];
            at.position[axis] += amount;
          } else if (req.kind === "turn") {
            let deg = (amount * 180) / Math.PI;
            if (snap) deg = Math.round(deg / snap) * snap;
            at.rotation = [...at.rotation];
            at.rotation[axis] = Math.round((at.start_rotation[axis] + deg) * 1000) / 1000;
          } else {
            if (snap) amount = Math.round(amount / snap) * snap;
            at.scale = at.start_scale.map((v, i) => (axis === 3 || axis === i ? Math.round(v * Math.max(amount, 0.01) * 1000) / 1000 : v));
          }
        } else if (req.op === "set") {
          if (req.transform) at.position = (req.transform as number[]).slice(9, 12);
          for (const key of ["position", "rotation", "scale"] as const) if (req[key] && !req.transform) at[key] = [...(req[key] as number[])];
          if (req.transform && at.undo[JSON.stringify(req.transform)]) Object.assign(at, at.undo[JSON.stringify(req.transform)]);
        }
        if (req.op !== "drag") {
          at.start_rotation = [...at.rotation];
          at.start_scale = [...at.scale];
        }
        const described = sceneDescribe(node, at);
        at.undo[JSON.stringify(described.transform)] = { position: [...at.position], rotation: [...at.rotation], scale: [...at.scale] };
        return described;
      }
      case "scene_save": {
        const st = sceneState();
        if (opts.scene?.saveMs) await new Promise((r) => setTimeout(r, opts.scene!.saveMs));
        if (opts.scene?.conflict) return { conflict: true, sha256: "f".repeat(64) };
        st.saves += 1;
        return { transaction_id: "e".repeat(32), summary: `You edited ${args.path}`, state: "accepted", sha256: `${"5c".repeat(30)}${String(st.saves).padStart(4, "0")}`, changes: [args.path], pending: [] };
      }
      case "scene_thumb":
      case "scene_hold":
      case "scene_waiting":
        return null;
      case "scene_stop":
        return 0;
      case "scene_pop_out":
        return "scene-0123456789ab";
      // ---- end scene view ----
      case "open_external":
      case "warm_up":
      case "perf_mark":
        return null;
      default:
        throw `Unmocked command: ${cmd}`;
    }
  };
}

export class AppDriver {
  constructor(readonly page: Page) {}

  async open(opts: MockOptions = {}) {
    const data = {
      opts,
      tx: fixture("transactions"),
      reverted: fixture("transactions-reverted").transactions,
      chats: fixture("chats").chats,
      histories: { [CIGARETTE_CHAT]: fixture("chat-cigarette"), [SMALL_CHAT]: fixture("chat-small") },
      timeline: fixture("timeline"),
      workspace: fixture("workspace"),
      connect: fixture("connect"),
      project: PROJECT,
      ideas: fixture("new-chat-ideas"),
      modelCatalog: MODEL_CATALOG,
      catalogue: { blueprints: fixture("blueprints"), tools: fixture("tools"), bible: fixture("bible-questions"), brief: fixture("brief-questions") },
      settings: Object.fromEntries(
        ([["auto_accept", "auto-accept"], ["todo_go", "todo-go"], ["timeline", "timeline"], ["history", "history"], ["team", "team"], ["reviewer", "reviewer"], ["complex_models", "complex-models"], ["fix_errors", "fix-errors"], ["playtester", "playtester"], ["design", "design"], ["remote", "remote"], ["remote_log", "remote-log"], ["update_status", "update"]] as const).map(([key, file]) => [key, fixture(`settings/${file}`)]),
      ),
    };
    await this.page.emulateMedia({ colorScheme: opts.theme ?? "dark", reducedMotion: "reduce" });
    await this.page.addInitScript(backend, data);
    await this.page.goto("/tests/harness.html");
    await this.page.locator('body[data-ready="true"]').waitFor();
  }

  /** Every call the UI made, in order. */
  calls(cmd?: string): Promise<Call[]> {
    return this.page.evaluate((c) => (window as unknown as { __calls: Call[] }).__calls.filter((x) => !c || x.cmd === c), cmd);
  }

  emit(event: string, payload: unknown) {
    return this.page.evaluate(([e, p]) => (window as unknown as { __emit: (e: string, p: unknown) => Promise<void> }).__emit(e as string, p), [event, payload] as const);
  }
}

export const test = base.extend<{ app: AppDriver }>({
  app: async ({ page }, use) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await use(new AppDriver(page));
    expect(errors, "uncaught errors in the page").toEqual([]);
  },
});
export { expect };
