// The Export tab (src-tauri/src/export.rs): the project's export presets, the
// templates its editor needs, and one export run at a time.
//
// Presets are Godot's own (`export_presets.cfg`); every change here is the user's
// click and is saved as their own edit, on the Timeline. A run is the editor
// exporting headless in the background; its lines, steps and endings arrive as
// events. The app looks for export templates and installs them from a file the
// user picks; it never downloads any.
import * as api from "./api";
import { app } from "../lib/store.svelte";
import { toast } from "../lib/toast";
import { showDetails } from "../lib/details.svelte";

/** The most log lines kept in the view. */
const LOG_LINES = 2000;
const MODE_KEY = "joinery.exportMode";

export interface Run {
  id: number;
  jobs: api.Planned[];
  /** The job under way, from 0. */
  job: number;
  startedAt: number;
  task: string;
  percent: number;
  message: string;
  lines: string[];
  results: api.JobResult[];
  stopping: boolean;
}

function savedMode(): "release" | "debug" {
  try {
    return localStorage.getItem(MODE_KEY) === "debug" ? "debug" : "release";
  } catch {
    return "release";
  }
}

export const ex = $state({
  /** The project this was read for. */
  project: "",
  loading: false,
  /** Why the presets couldn't be read (the short line), with the error for Details. */
  error: null as unknown,
  file: null as api.PresetsFile | null,
  templates: null as api.Templates | null,
  templatesError: "",
  builds: [] as api.Build[],
  etc2: true,
  /** The selected preset's number in the file. */
  selected: null as number | null,
  mode: savedMode(),
  saving: false,
  /** Bumped when a save is refused: the fields show the file again, not what was typed. */
  rev: 0,
  installing: false,
  run: null as Run | null,
  /** How the last run ended, until the next one starts or it is dismissed. */
  last: null as api.Finished | null,
  /** The jobs of the last run, for Retry. */
  lastJobs: [] as api.Job[],
  /** The finished run's log shows under its summary. */
  showLog: false,
  lastLines: [] as string[],
  now: Date.now(),
});

export const presets = () => ex.file?.presets ?? [];
export const selectedPreset = () => presets().find((p) => p.index === ex.selected) ?? null;
export const buildOf = (index: number) => ex.builds.find((b) => b.index === index && b.exists) ?? null;
export const templatesOf = (index: number) => ex.templates?.presets.find((p) => p.index === index) ?? null;
export const resultOf = (name: string) => ex.last?.results.find((r) => r.preset === name) ?? null;

/** Whether `mode` of this preset can be exported with the templates here (true while unknown). */
export function ready(index: number, mode = ex.mode): boolean {
  const t = templatesOf(index);
  return !t || (mode === "debug" ? t.ready_debug : t.ready_release);
}

/** The template files a preset still misses for `mode`. */
export function missingFiles(index: number, mode = ex.mode): string[] {
  return (templatesOf(index)?.files ?? []).filter((f) => !f.present && (f.mode === mode || f.mode === "both")).map((f) => f.name);
}

/** A macOS export for Apple silicon needs "Import ETC2 ASTC" on in the project. */
export function needsEtc2(p: api.Preset): boolean {
  if (p.platform !== "macOS" || ex.etc2) return false;
  const arch = p.options.find((o) => o.key === "binary_format/architecture")?.value;
  return arch !== "x86_64";
}

export function setMode(mode: "release" | "debug") {
  ex.mode = mode;
  try {
    localStorage.setItem(MODE_KEY, mode);
  } catch {
    /* not kept */
  }
}

function keepSelection() {
  const list = presets();
  if (!list.some((p) => p.index === ex.selected)) ex.selected = list[0]?.index ?? null;
}

async function loadSide(project: string) {
  const [t, b, s] = await Promise.allSettled([api.templates(project), api.builds(project), api.projectSettings(project)]);
  if (app.project?.path !== project) return;
  if (t.status === "fulfilled") {
    ex.templates = t.value;
    ex.templatesError = "";
  } else {
    ex.templates = null;
    ex.templatesError = String(t.reason);
  }
  ex.builds = b.status === "fulfilled" ? b.value : [];
  ex.etc2 = s.status === "fulfilled" ? s.value.etc2_astc : true;
}

/** Read the project's presets, templates and builds (again on `force`). */
export async function loadExport(force = false) {
  const project = app.project?.path;
  if (!project || ex.loading || (!force && ex.project === project && ex.file)) return;
  if (ex.project !== project) Object.assign(ex, { file: null, templates: null, builds: [], selected: null, last: null, error: null, showLog: false });
  ex.project = project;
  ex.loading = true;
  try {
    ex.file = await api.readPresets(project);
    ex.error = null;
    keepSelection();
    await loadSide(project);
  } catch (e) {
    ex.error = e;
  } finally {
    ex.loading = false;
  }
}

/** Make changes to the presets and save them. False when nothing was saved. */
export async function change(ops: api.Op[]): Promise<boolean> {
  const project = app.project?.path;
  if (!project || !ex.file || ex.saving) return false;
  ex.saving = true;
  try {
    const next = await api.applyPresets(project, ops, ex.file.sha256);
    ex.file = next;
    keepSelection();
    if (next.conflict) {
      ex.rev++;
      toast.warning("The presets changed on disk", { id: "export:save", description: "Showing them as they are now. Make your change again." });
      return false;
    }
    void loadSide(project);
    return true;
  } catch (e) {
    ex.rev++;
    toast.failure("Couldn't save the presets", e, { id: "export:save" });
    return false;
  } finally {
    ex.saving = false;
  }
}

export async function addPreset(platform: string) {
  const before = new Set(presets().map((p) => p.index));
  if (await change([{ op: "add", platform }])) ex.selected = presets().find((p) => !before.has(p.index))?.index ?? ex.selected;
}

export async function duplicatePreset(index: number) {
  const before = new Set(presets().map((p) => p.index));
  if (await change([{ op: "duplicate", index }])) ex.selected = presets().find((p) => !before.has(p.index))?.index ?? ex.selected;
}

export async function removePreset(index: number) {
  const list = presets();
  const at = list.findIndex((p) => p.index === index);
  if (!(await change([{ op: "remove", index }]))) return;
  // The ones after it moved up by one: stay where the removed one was.
  const left = presets();
  ex.selected = left[Math.min(at, left.length - 1)]?.index ?? null;
}

/** Set one key of a preset; a value that is already there saves nothing. */
export function setField(p: api.Preset, key: string, value: string | boolean | number | string[], option = false): Promise<boolean> {
  const now = (option ? p.options : p.fields).find((f) => f.key === key)?.value;
  if (JSON.stringify(now) === JSON.stringify(value)) return Promise.resolve(false);
  return change([{ op: "set", index: p.index, key, value, option }]);
}

// ---------- templates ----------

export async function installTemplates() {
  const project = app.project?.path;
  if (!project || ex.installing) return;
  const file = await api.pickTemplates();
  if (!file) return;
  ex.installing = true;
  try {
    ex.templates = await api.installTemplates(project, file);
    toast.success(`Export templates for Godot ${shortVersion()} installed`, { id: "export:templates" });
  } catch (e) {
    toast.failure("Couldn't install the templates", e, { id: "export:templates" });
  } finally {
    ex.installing = false;
  }
}

export function showTemplatesFolder() {
  const project = app.project?.path;
  if (project) void api.showTemplatesFolder(project).catch((e) => toast.failure("Couldn't show the folder", e, { id: "export:templates" }));
}

/** "4.7.2" of "4.7.2.stable". */
export const shortVersion = () => (ex.templates?.version ?? "").replace(/\.stable(\.mono)?$/, "");

export async function turnOnEtc2() {
  const project = app.project?.path;
  if (!project) return;
  try {
    ex.etc2 = (await api.turnOnEtc2(project)).etc2_astc;
    toast.success("Import ETC2 ASTC is on", { id: "export:etc2", description: "On the Timeline as your own change; revert it there." });
  } catch (e) {
    toast.failure("Couldn't change the project setting", e, { id: "export:etc2" });
  }
}

// ---------- the run ----------

let ticker: ReturnType<typeof setInterval> | undefined;
function tick(on: boolean) {
  clearInterval(ticker);
  ticker = undefined;
  ex.now = Date.now();
  if (on) ticker = setInterval(() => (ex.now = Date.now()), 1000);
}

function running(e: api.Exporting) {
  ex.run = { id: e.id, jobs: e.jobs, job: 0, startedAt: e.started_ms || Date.now(), task: "", percent: 0, message: "", lines: [], results: [], stopping: false };
  ex.last = null;
  ex.showLog = false;
  tick(true);
}

/** Export these presets, one after another. */
export async function startExport(jobs: api.Job[]) {
  const project = app.project?.path;
  if (!project || ex.run || !jobs.length) return;
  initExport();
  ex.lastJobs = jobs;
  try {
    running(await api.start(project, jobs));
  } catch (e) {
    toast.failure("Couldn't start the export", e, { id: "export:run", retry: () => void startExport(jobs) });
  }
}

export const exportPreset = (p: api.Preset, mode: api.Mode = ex.mode) => startExport([{ preset: p.name, mode }]);

/** Every preset that has somewhere to go, in the chosen mode. */
export async function exportAll() {
  if (!ex.file) await loadExport();
  const jobs = presets().filter((p) => p.export_path.trim()).map((p) => ({ preset: p.name, mode: ex.mode as api.Mode }));
  if (!jobs.length) {
    toast.info("No presets to export yet", { id: "export:run" });
    return;
  }
  await startExport(jobs);
}

export function stopExport(): boolean {
  if (!ex.run) return false;
  ex.run.stopping = true;
  void api.cancel().catch(() => {});
  return true;
}

export const retryExport = () => startExport(ex.lastJobs);

export function revealBuild(path: string) {
  void api.reveal(path).catch((e) => toast.failure("Couldn't show the build", e, { id: "export:reveal" }));
}

/** The first line of Godot's reason, as the one short line. */
export function failureLine(r: api.JobResult): string {
  if (r.missing_templates) return `${r.preset} needs export templates for Godot ${shortVersion() || "this version"}`;
  if (/ETC2 ASTC/.test(r.reason)) return `${r.preset} needs ETC2 ASTC textures turned on`;
  return `${r.preset} didn't export`;
}

/** Godot's own words under the short line: its first sentence, without a path dump. */
export function failureHint(r: api.JobResult): string {
  if (r.missing_templates) return "Install them from a file, then try again";
  if (/ETC2 ASTC/.test(r.reason)) return "Turn on Import ETC2 ASTC in the preset's warning, then try again";
  return (r.reason.split("\n")[0] ?? "").trim();
}

export function showFailure(r: api.JobResult) {
  showDetails(failureLine(r), { message: r.reason, command: r.command, code: r.code, stderr: r.log || r.reason }, "Log");
}

let started = false;
/** Hear exports from the start (a run begun from ⌘K shows when the tab opens), and
 *  pick up one still running after a reload. */
export function initExport() {
  if (started) return;
  started = true;
  void api
    .onLog((l) => {
      const run = ex.run;
      if (!run || run.id !== l.id) return;
      run.job = l.job;
      run.lines.push(l.line);
      if (run.lines.length > LOG_LINES) run.lines.splice(0, run.lines.length - LOG_LINES);
    })
    .catch(() => {});
  void api
    .onProgress((p) => {
      const run = ex.run;
      if (!run || run.id !== p.id) return;
      Object.assign(run, { job: p.job, task: p.task, percent: p.percent, message: p.message });
    })
    .catch(() => {});
  void api
    .onJob((r) => {
      const run = ex.run;
      if (!run || run.id !== r.id) return;
      run.results.push(r);
      Object.assign(run, { job: Math.min(r.job + 1, run.jobs.length - 1), percent: 0, task: "", message: "" });
    })
    .catch(() => {});
  void api
    .onExit((f) => {
      const run = ex.run;
      if (run && run.id !== f.id) return;
      ex.lastLines = run?.lines ?? [];
      ex.run = null;
      tick(false);
      // A Stop is not an error and leaves nothing behind.
      ex.last = f.cancelled && !f.results.some((r) => r.ok || (!r.cancelled && !r.ok)) ? null : f;
      const project = app.project?.path;
      if (project) {
        void api
          .builds(project)
          .then((b) => {
            if (app.project?.path === project) ex.builds = b;
          })
          .catch(() => {});
      }
      if (app.view === "export") return;
      // Elsewhere in the app, the ending is a toast.
      const failed = f.results.filter((r) => !r.ok && !r.cancelled);
      const done = f.results.filter((r) => r.ok);
      if (failed.length) {
        const r = failed[0];
        toast.failure(failed.length > 1 ? `${failed.length} presets didn't export` : failureLine(r), { message: r.reason, command: r.command, code: r.code, stderr: r.log || r.reason }, { id: "export:run", detailsKind: "Log", retry: () => void retryExport() });
      } else if (done.length) {
        toast.success(done.length > 1 ? `${done.length} presets exported` : `${done[0].preset} exported`, { id: "export:run", action: { label: "Open", run: () => revealBuild(done[0].path) } });
      }
    })
    .catch(() => {});
  void api
    .state()
    .then((e) => e && !ex.run && running(e))
    .catch(() => {});
}

// ---------- words ----------

/** The six platforms, by Godot's name, with the short name the UI shows. */
export const PLATFORM_LABEL: Record<string, string> = { macOS: "macOS", Linux: "Linux", "Windows Desktop": "Windows", Web: "Web", Android: "Android", iOS: "iOS" };

/** What a platform's builds need, in one quiet line. */
export const PLATFORM_NOTE: Record<string, string> = {
  macOS: "Signing and notarisation are optional. Unsigned builds show a warning on other Macs",
  Linux: "Nothing else needed",
  "Windows Desktop": "The icon and file details need rcedit",
  Web: "Runs from a web server, not from a file",
  Android: "Needs the Android SDK, Java and a keystore, set in Godot's Editor Settings",
  iOS: "Exports an Xcode project. Needs a Mac with Xcode",
};

const NEED_LABEL: Record<api.Need["key"], string> = { xcode: "Xcode isn't installed", android_sdk: "The Android SDK isn't set up", java: "Java isn't set up", rcedit: "Icon needs rcedit" };

/** What this computer still lacks for a platform, required things first. */
export function unmet(platform: string): { text: string; required: boolean }[] {
  const needs = ex.templates?.platforms.find((p) => p.platform === platform)?.needs ?? [];
  return needs.filter((n) => !n.met).sort((a, b) => Number(b.required) - Number(a.required)).map((n) => ({ text: NEED_LABEL[n.key], required: n.required }));
}

export function size(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let n = bytes / 1024;
  let u = 0;
  while (n >= 1024 && u < units.length - 1) {
    n /= 1024;
    u++;
  }
  return `${n >= 100 || u === 0 ? Math.round(n) : n.toFixed(1)} ${units[u]}`;
}

/** "1m 48s", "42s". */
export function took(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  return s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`;
}

/** "just now", "2h ago", "3d ago". */
export function since(ms: number, now = ex.now): string {
  const s = Math.max(0, (now - ms) / 1000);
  if (s < 90) return "just now";
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return `${Math.round(s / 86400)}d ago`;
}

/** A path as the UI shows it: from the project when inside it, ~ for home otherwise. */
export function shownPath(path: string): string {
  const project = app.project?.path ?? "";
  if (project && path.startsWith(`${project}/`)) return path.slice(project.length + 1);
  return path.replace(/^\/(Users|home)\/[^/]+/, "~");
}
