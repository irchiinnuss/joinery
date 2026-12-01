// The Export tab's backend for tests (src-tauri/src/export.rs, export_presets.rs),
// installed as window.__export before the app starts (tests/e2e/mock.ts hands every
// `export_*` command to it). Presets live in the page and change the way the Rust
// side changes them; a run starts and then waits for the test to send its events
// (`export://log`, `export://progress`, `export://job`, `export://exit`).
import type { Page } from "@playwright/test";
import { PROJECT } from "./mock";

export interface MockPreset {
  name: string;
  platform: string;
  export_path: string;
  exclude_filter?: string;
  dedicated_server?: boolean;
  options?: Record<string, string | boolean | number>;
}
export interface ExportMock {
  presets?: MockPreset[];
  /** Templates for the editor's version are installed (default true). */
  templates?: boolean;
  /** Other versions' templates beside them. */
  otherVersions?: string[];
  /** "Import ETC2 ASTC" is on in the project (default true). */
  etc2?: boolean;
  /** Each preset's last build on disk, by name: [bytes, ms ago]. */
  builds?: Record<string, [number, number]>;
  /** What this computer lacks: need keys per platform. */
  unmet?: Record<string, string[]>;
  /** export_start fails with this. */
  startFails?: string;
}

/** Yard Day's presets as the design board shows them. */
export const YARD_PRESETS: MockPreset[] = [
  { name: "macOS", platform: "macOS", export_path: "build/macos/Yard Day.zip", exclude_filter: "addons/joinery/*, share/*, recipes/*, design/*, tests/*", options: { "custom_template/debug": "", "binary_format/architecture": "universal", "codesign/codesign": 1, "notarization/notarization": 0, "application/bundle_identifier": "games.yard.day", "display/high_res": true } },
  { name: "Windows Desktop", platform: "Windows Desktop", export_path: "build/windows/Yard Day.exe", options: { "binary_format/architecture": "x86_64", "codesign/enable": false } },
  { name: "Linux", platform: "Linux", export_path: "build/linux/yard-day.x86_64", options: { "binary_format/architecture": "x86_64" } },
  { name: "Web", platform: "Web", export_path: "build/web/index.html", options: { "variant/thread_support": false } },
  { name: "Linux Dedicated Server", platform: "Linux", export_path: "build/server/server.x86_64", exclude_filter: "tests/*", dedicated_server: true, options: { "binary_format/architecture": "x86_64" } },
];
export const YARD_BUILDS: Record<string, [number, number]> = {
  macOS: [212 * 1024 * 1024, 2 * 86400_000],
  "Windows Desktop": [198 * 1024 * 1024, 2 * 86400_000],
  Linux: [201 * 1024 * 1024, 2 * 86400_000],
  "Linux Dedicated Server": [74 * 1024 * 1024, 5 * 86400_000],
};

function backend({ opts, project }: { opts: ExportMock; project: string }) {
  type Value = string | boolean | number | string[];
  interface P {
    name: string;
    platform: string;
    fields: Record<string, Value>;
    options: Record<string, Value>;
  }
  const w = window as unknown as { __export: unknown; __emit: (e: string, p: unknown) => Promise<void>; __exportState: unknown };
  const PLATFORMS = ["macOS", "Linux", "Windows Desktop", "Web", "Android", "iOS"];
  const make = (m: { name: string; platform: string; export_path: string; exclude_filter?: string; dedicated_server?: boolean; options?: Record<string, Value> }, runnable = true): P => ({
    name: m.name,
    platform: m.platform,
    fields: {
      name: m.name,
      platform: m.platform,
      runnable,
      dedicated_server: !!m.dedicated_server,
      custom_features: "",
      export_filter: "all_resources",
      include_filter: "",
      exclude_filter: m.exclude_filter ?? "",
      export_path: m.export_path,
    },
    options: { ...(m.options ?? { "custom_template/debug": "", "custom_template/release": "" }) },
  });
  const st = {
    presets: (opts.presets ?? []).map((m) => make(m)),
    version: 1,
    exists: (opts.presets ?? []).length > 0,
    installed: opts.templates !== false,
    etc2: opts.etc2 !== false,
    run: null as null | { id: number; project: string; jobs: { preset: string; platform: string; mode: string; path: string }[]; started_ms: number },
    nextId: 1,
  };
  w.__exportState = st;
  const raw = (v: Value) => (Array.isArray(v) ? `PackedStringArray(${v.map((s) => JSON.stringify(s)).join(", ")})` : typeof v === "string" ? JSON.stringify(v) : String(v));
  const fields = (o: Record<string, Value>) => Object.entries(o).map(([key, value]) => ({ key, value, raw: raw(value) }));
  const sha = () => (st.exists ? `sha-${st.version}` : "");
  const file = (conflict = false) => ({
    exists: st.exists,
    sha256: sha(),
    conflict,
    platforms: PLATFORMS,
    presets: st.presets.map((p, index) => ({
      index,
      name: p.name,
      platform: p.platform,
      runnable: !!p.fields.runnable,
      dedicated_server: !!p.fields.dedicated_server,
      export_filter: String(p.fields.export_filter),
      include_filter: String(p.fields.include_filter),
      exclude_filter: String(p.fields.exclude_filter),
      export_path: String(p.fields.export_path),
      custom_features: String(p.fields.custom_features),
      fields: fields(p.fields),
      options: fields(p.options),
    })),
  });
  const slug = "yard-day";
  const defaults: Record<string, string> = { macOS: "build/macos/Yard Day.zip", Linux: `build/linux/${slug}.x86_64`, "Windows Desktop": "build/windows/Yard Day.exe", Web: "build/web/index.html", Android: `build/android/${slug}.apk`, iOS: `build/ios/${slug}.ipa` };
  const unique = (wanted: string) => {
    const taken = new Set(st.presets.map((p) => p.name));
    if (!taken.has(wanted)) return wanted;
    for (let n = 2; ; n++) if (!taken.has(`${wanted} ${n}`)) return `${wanted} ${n}`;
  };
  const templateFiles: Record<string, [string, string][]> = {
    macOS: [["macos.zip", "both"]],
    iOS: [["ios.zip", "both"]],
    Linux: [["linux_debug.x86_64", "debug"], ["linux_release.x86_64", "release"]],
    "Windows Desktop": [["windows_debug_x86_64.exe", "debug"], ["windows_release_x86_64.exe", "release"]],
    Web: [["web_nothreads_debug.zip", "debug"], ["web_nothreads_release.zip", "release"]],
    Android: [["android_debug.apk", "debug"], ["android_release.apk", "release"]],
  };
  const filesOf = (platform: string) => (templateFiles[platform] ?? []).map(([name, mode]) => ({ name, mode, present: st.installed }));
  const templates = () => ({
    editor: "/home/dev/joinery/bin/godot.linuxbsd.editor.x86_64",
    editor_version: "4.7.2.stable.custom_build.ba6e08c89",
    version: "4.7.2.stable",
    custom_build: true,
    dir: "/home/dev/.local/share/godot/export_templates/4.7.2.stable",
    installed: st.installed,
    other_versions: opts.otherVersions ?? [],
    platforms: PLATFORMS.map((platform) => ({
      platform,
      files: filesOf(platform),
      ready_debug: st.installed,
      ready_release: st.installed,
      needs: (opts.unmet?.[platform] ?? []).map((key) => ({ key, met: false, required: key !== "rcedit" })),
    })),
    presets: st.presets.map((p, index) => ({ index, files: filesOf(p.platform), ready_debug: st.installed, ready_release: st.installed })),
  });
  w.__export = async (cmd: string, args: Record<string, unknown>) => {
    switch (cmd) {
      case "export_presets_read":
        return file();
      case "export_presets_apply": {
        if (args.base !== sha()) return file(true);
        for (const op of args.ops as { op: string; platform?: string; index?: number; key?: string; value?: Value; option?: boolean }[]) {
          if (op.op === "add") {
            const platform = String(op.platform);
            const runnable = !st.presets.some((p) => p.platform === platform && p.fields.runnable);
            st.presets.push(make({ name: unique(platform === "Windows Desktop" ? "Windows" : platform), platform, export_path: defaults[platform] }, runnable));
          } else if (op.op === "duplicate") {
            const from = st.presets[op.index!];
            if (!from) throw "That preset is no longer in the file.";
            const copy: P = JSON.parse(JSON.stringify(from));
            copy.name = unique(`${from.name} copy`);
            copy.fields.name = copy.name;
            copy.fields.runnable = false;
            st.presets.push(copy);
          } else if (op.op === "remove") {
            if (!st.presets[op.index!]) throw "That preset is no longer in the file.";
            st.presets.splice(op.index!, 1);
          } else {
            const p = st.presets[op.index!];
            if (!p) throw "That preset is no longer in the file.";
            if (!op.option && op.key === "name") {
              const name = String(op.value).trim();
              if (!name) throw "A preset needs a name.";
              if (name !== p.name && st.presets.some((x) => x.name === name)) throw `Another preset is already named ${name}.`;
              p.name = name;
            }
            (op.option ? p.options : p.fields)[op.key!] = op.value!;
          }
        }
        st.exists = true;
        st.version++;
        return file();
      }
      case "export_templates":
        return templates();
      case "export_templates_install":
        if (String(args.file).includes("old")) throw "These templates are for Godot 4.6.stable. This editor needs 4.7.2.stable.";
        st.installed = true;
        return templates();
      case "export_show_templates_folder":
      case "export_reveal":
        return null;
      case "export_builds":
        return st.presets.map((p, index) => {
          const b = opts.builds?.[p.name];
          return { index, path: `${project}/${p.fields.export_path}`, exists: !!b, bytes: b?.[0] ?? 0, modified_ms: b ? Date.now() - b[1] : 0 };
        });
      case "export_project_settings":
        return { etc2_astc: st.etc2 };
      case "export_turn_on_etc2_astc":
        st.etc2 = true;
        return { etc2_astc: true };
      case "export_start": {
        if (opts.startFails) throw opts.startFails;
        if (st.run) throw "An export is already running.";
        const jobs = (args.jobs as { preset: string; mode: string; path?: string }[]).map((j) => {
          const p = st.presets.find((x) => x.name === j.preset);
          if (!p) throw `This project has no export preset named ${j.preset}.`;
          let path = `${project}/${j.path ?? p.fields.export_path}`;
          if (j.mode === "pack") path = path.replace(/\.[^./]+$/, ".pck");
          return { preset: p.name, platform: p.platform, mode: j.mode, path };
        });
        st.run = { id: st.nextId++, project: String(args.project), jobs, started_ms: Date.now() };
        return st.run;
      }
      case "export_cancel": {
        const run = st.run;
        if (!run) return false;
        st.run = null;
        const results = run.jobs.map((j, job) => ({ id: run.id, job, ...j, ok: false, cancelled: true, code: null, size_bytes: 0, files: [], duration_ms: 400, command: "godot --headless", reason: "", missing_templates: false, log: "" }));
        setTimeout(() => {
          for (const r of results) void w.__emit("export://job", r);
          void w.__emit("export://exit", { id: run.id, project: run.project, ok: false, cancelled: true, duration_ms: 400, results });
        }, 10);
        return true;
      }
      case "export_state":
        return st.run;
      default:
        throw `Unmocked command: ${cmd}`;
    }
  };
}

/** Put the Export backend in place. Call before `app.open`. */
export async function mockExport(page: Page, opts: ExportMock = {}) {
  await page.addInitScript(backend, { opts, project: PROJECT });
}

/** The run the page thinks is going. */
export const currentRun = (page: Page) =>
  page.evaluate(() => (window as unknown as { __exportState: { run: { id: number; project: string; jobs: { preset: string; platform: string; mode: string; path: string }[] } | null } }).__exportState.run);

/** A job's ending as the Rust side reports it. */
export function jobResult(run: { id: number; jobs: { preset: string; platform: string; mode: string; path: string }[] }, job: number, over: Record<string, unknown> = {}) {
  const j = run.jobs[job];
  return {
    id: run.id,
    job,
    ...j,
    ok: true,
    cancelled: false,
    code: 0,
    size_bytes: 212 * 1024 * 1024,
    files: [{ path: j.path, bytes: 212 * 1024 * 1024 }],
    duration_ms: 108_000,
    command: `godot --headless --audio-driver Dummy --path ${PROJECT} --export-${j.mode} "${j.preset}" "${j.path}"`,
    reason: "",
    missing_templates: false,
    log: "[ DONE ] savepack",
    ...over,
  };
}

/** End the run with these results (and forget it, as the backend does). */
export async function finish(page: Page, emit: (event: string, payload: unknown) => Promise<void>, run: { id: number; project: string }, results: ReturnType<typeof jobResult>[]) {
  await page.evaluate(() => ((window as unknown as { __exportState: { run: unknown } }).__exportState.run = null));
  for (const r of results) await emit("export://job", r);
  await emit("export://exit", { id: run.id, project: run.project, ok: results.every((r) => r.ok), cancelled: results.some((r) => r.cancelled), duration_ms: 108_000, results });
}

/** Lines Godot really prints while it exports (design/export/notes.md). */
export const LOG = [
  "[  16% ] first_scan_filesystem | Loading global class names...",
  "[ DONE ] first_scan_filesystem",
  "[   0% ] savepack | Started Packing (102 steps)",
  "[   1% ] savepack | Storing File: res://.godot/exported/133200997/export-3070c538c03ee49b7677ff960a3f5195-main.scn",
  "[  12% ] savepack | Storing File: res://.godot/imported/push_mower.glb-5d1c0b7e.scn",
  "[  24% ] savepack | Storing File: res://.godot/imported/fence_post_albedo.png-91ae22.ctex",
  "[  38% ] savepack | Storing File: res://.godot/imported/bee_buzz.wav-0c7d41.sample",
];

/** Send the log and Godot's progress up to 38%. */
export async function progress(emit: (event: string, payload: unknown) => Promise<void>, run: { id: number }, job = 0) {
  for (const line of LOG) {
    await emit("export://log", { id: run.id, job, stream: "out", line });
    const m = /^\[\s*(\d+)% \] (\S+) \| (.*)$/.exec(line);
    if (m) await emit("export://progress", { id: run.id, job, task: m[2], percent: Number(m[1]), done: false, message: m[3] });
  }
}

/** What Godot printed when it refused the macOS export on this Mac. */
export const ETC2_REASON = "Cannot export for universal or arm64 if ETC2 ASTC texture format is disabled. Enable it in the Project Settings (Rendering > Textures > VRAM Compression > Import ETC2 ASTC).";
