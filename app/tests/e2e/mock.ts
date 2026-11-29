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

export interface MockOptions {
  /** Open a project at launch (the app's launch_options). null: the picker shows. */
  project?: string | null;
  view?: string;
  theme?: "dark" | "light";
  chat?: string;
  palette?: boolean;
  /** Transactions shown as waiting for review (a copy of real ones with state "review"). */
  pending?: string[];
  /** Commands that fail with this message. */
  fail?: Record<string, string>;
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
  /** Preview at launch (JOINERY_PREVIEW). */
  previewPath?: string;
  /** Add assets backed by tests/fixtures/files (a model, texture, sound, script, scene, material). */
  previewFiles?: boolean;
  /** Scale the listings up: assets to this many, chat entries repeated this many times. */
  bigAssets?: number;
  bigChat?: number;
  /** Extra canned answers: command -> result. */
  answers?: Record<string, unknown>;
}

export interface Call {
  cmd: string;
  args: Record<string, unknown>;
}

function backend(data: {
  opts: MockOptions;
  tx: { transactions: Record<string, unknown>[] };
  chats: unknown[];
  histories: Record<string, unknown>;
  timeline: unknown;
  workspace: unknown;
  connect: unknown;
  project: string;
  catalogue: Record<string, unknown>;
}) {
  const { opts } = data;
  const FIXTURE_ASSETS: { path: string; tool: string; kind: string; origin: string; integrity: string; recipe?: string; sources?: string[]; previews?: string[]; open_options?: { tool: string; name: string; path: string; available: boolean; reason?: string }[] }[] = [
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
    ws.assets = Array.from({ length: opts.bigAssets }, (_, i) => ({ ...base[i % base.length], path: `${String(base[i % base.length].path).replace(/\.[^.]+$/, "")}_${i}.png` }));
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
  const txs = data.tx.transactions.map((t) => ({ ...t, state: (opts.pending ?? []).includes(t.id as string) ? "review" : t.state }));
  let alive = false;
  const later = (ms: number, fn: () => void) => setTimeout(fn, ms);
  const status = (s: unknown) => w.__emit("host://status", s);
  // Every answer is a fresh copy, as real IPC (JSON over the bridge) gives.
  w.__joineryMock = async (cmd: string, args: Record<string, unknown>) => {
    const result = await answer(cmd, args);
    return result === undefined ? undefined : JSON.parse(JSON.stringify(result));
  };
  const answer = async (cmd: string, args: Record<string, unknown>): Promise<unknown> => {
    w.__calls.push({ cmd, args: JSON.parse(JSON.stringify(args ?? {})) });
    if (opts.fail?.[cmd]) throw opts.fail[cmd];
    if (opts.answers && cmd in opts.answers) return opts.answers[cmd];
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
        return { transactions: opts.empty ? [] : txs, art_bible: { state: "approved", by: "you" }, team_documents: [] };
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
      case "cancel_turn":
        later(10, () => w.__emit("host://event", { kind: "done", ok: false }));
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
        return (args.paths as string[]).map((p) => ({ path: p, name: p === data.project ? "Yard Day" : p.split("/").pop(), exists: !p.includes("missing"), modified: p.includes("missing") ? 0 : 1795900000 }));
      case "import_check": {
        const p = String(args.path);
        const folder = p.replace(/\/project\.godot$/, "");
        if (p.endsWith(".zip")) return { ok: false, message: "Opening a game from a \".zip\" file isn't in Joinery yet. Unzip it, then choose its folder.", folder: "" };
        return folder.includes("game") || folder === data.project ? { ok: true, message: "Valid project found at path.", folder } : { ok: false, message: "Please choose a \"project.godot\", a directory with one, or a \".zip\" file.", folder: "" };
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
        return { exists: !!known, size: known ? 1528 : 0, modified: 1795900000, lock: known ? { origin: known.origin, tool: known.tool, recipe: known.recipe ?? "", sha256: "abc" } : null };
      }
      case "read_text": {
        const r = await fetch(`/tests/fixtures/files/${String(args.path).split("/").pop()}`);
        if (!r.ok) throw `${args.path} isn't in the project.`;
        return await r.text();
      }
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
      chats: fixture("chats").chats,
      histories: { [CIGARETTE_CHAT]: fixture("chat-cigarette"), [SMALL_CHAT]: fixture("chat-small") },
      timeline: fixture("timeline"),
      workspace: fixture("workspace"),
      connect: fixture("connect"),
      project: PROJECT,
      catalogue: { blueprints: fixture("blueprints"), tools: fixture("tools"), bible: fixture("bible-questions"), brief: fixture("brief-questions") },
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
