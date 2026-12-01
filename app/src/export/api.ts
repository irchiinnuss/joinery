// The Export tab's Tauri commands (src-tauri/src/export.rs, export_presets.rs): typed wrappers.
import { listen } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import { invoke } from "../lib/errors";

/** One `key=value` of a preset: `value` when it is text, on/off, a number or a list of text. */
export interface Field {
  key: string;
  value: string | boolean | number | string[] | null;
  raw: string;
}
export interface Preset {
  index: number;
  name: string;
  /** Godot's name: "macOS", "Linux", "Windows Desktop", "Web", "Android", "iOS". */
  platform: string;
  runnable: boolean;
  dedicated_server: boolean;
  /** "all_resources", "scenes", "resources", "exclude" or "customized". */
  export_filter: string;
  include_filter: string;
  exclude_filter: string;
  export_path: string;
  custom_features: string;
  fields: Field[];
  options: Field[];
}
export interface PresetsFile {
  exists: boolean;
  sha256: string;
  presets: Preset[];
  platforms: string[];
  /** The file changed on disk since it was read: nothing was written. */
  conflict: boolean;
}
export type Op =
  | { op: "add"; platform: string; name?: string; export_path?: string }
  | { op: "duplicate"; index: number }
  | { op: "remove"; index: number }
  | { op: "set"; index: number; key: string; value: string | boolean | number | string[]; option?: boolean };

export interface TemplateFile {
  name: string;
  mode: "debug" | "release" | "both";
  present: boolean;
}
export interface Need {
  key: "xcode" | "android_sdk" | "java" | "rcedit";
  met: boolean;
  required: boolean;
}
export interface Templates {
  editor: string;
  editor_version: string;
  /** "4.7.2.stable"; "" when the editor's version couldn't be read. */
  version: string;
  custom_build: boolean;
  dir: string;
  installed: boolean;
  other_versions: string[];
  platforms: { platform: string; files: TemplateFile[]; ready_debug: boolean; ready_release: boolean; needs: Need[] }[];
  presets: { index: number; files: TemplateFile[]; ready_debug: boolean; ready_release: boolean }[];
}
export interface Build {
  index: number;
  path: string;
  exists: boolean;
  bytes: number;
  modified_ms: number;
}
export type Mode = "release" | "debug" | "pack";
export interface Job {
  preset: string;
  mode: Mode;
  path?: string | null;
}
export interface Planned {
  preset: string;
  platform: string;
  mode: Mode;
  path: string;
}
export interface Exporting {
  id: number;
  project: string;
  jobs: Planned[];
  started_ms: number;
}
export interface LogLine {
  id: number;
  job: number;
  stream: "out" | "err";
  line: string;
}
export interface Progress {
  id: number;
  job: number;
  task: string;
  percent: number;
  done: boolean;
  message: string;
}
export interface JobResult {
  id: number;
  job: number;
  preset: string;
  platform: string;
  mode: Mode;
  ok: boolean;
  cancelled: boolean;
  code: number | null;
  path: string;
  size_bytes: number;
  files: { path: string; bytes: number }[];
  duration_ms: number;
  command: string;
  reason: string;
  missing_templates: boolean;
  log: string;
}
export interface Finished {
  id: number;
  project: string;
  ok: boolean;
  cancelled: boolean;
  duration_ms: number;
  results: JobResult[];
}

export const readPresets = (project: string) => invoke<PresetsFile>("export_presets_read", { project });
/** Change the presets and save the file as the user's own edit; `base` is the last read's hash. */
export const applyPresets = (project: string, ops: Op[], base: string) => invoke<PresetsFile>("export_presets_apply", { project, ops, base });
export const templates = (project: string) => invoke<Templates>("export_templates", { project });
/** Install export templates from a `.tpz` the user picked. Nothing is downloaded. */
export const installTemplates = (project: string, file: string) => invoke<Templates>("export_templates_install", { project, file });
export const showTemplatesFolder = (project: string) => invoke<void>("export_show_templates_folder", { project });
export const builds = (project: string) => invoke<Build[]>("export_builds", { project });
export const projectSettings = (project: string) => invoke<{ etc2_astc: boolean }>("export_project_settings", { project });
export const turnOnEtc2 = (project: string) => invoke<{ etc2_astc: boolean }>("export_turn_on_etc2_astc", { project });
export const start = (project: string, jobs: Job[]) => invoke<Exporting>("export_start", { project, jobs });
export const cancel = () => invoke<boolean>("export_cancel");
export const state = () => invoke<Exporting | null>("export_state");
export const reveal = (path: string) => invoke<void>("export_reveal", { path });

export const onLog = (fn: (l: LogLine) => void) => listen<LogLine>("export://log", (e) => fn(e.payload));
export const onProgress = (fn: (p: Progress) => void) => listen<Progress>("export://progress", (e) => fn(e.payload));
export const onJob = (fn: (r: JobResult) => void) => listen<JobResult>("export://job", (e) => fn(e.payload));
export const onExit = (fn: (f: Finished) => void) => listen<Finished>("export://exit", (e) => fn(e.payload));

/** A templates archive the user has on this computer. */
export const pickTemplates = async (): Promise<string | null> => {
  const chosen = await open({ multiple: false, title: "Install export templates", filters: [{ name: "Godot export templates", extensions: ["tpz", "zip"] }] });
  return typeof chosen === "string" ? chosen : null;
};
/** The folder a preset exports into. */
export const pickOutputFolder = async (defaultPath: string): Promise<string | null> => {
  const chosen = await open({ directory: true, multiple: false, title: "Export to", defaultPath });
  return typeof chosen === "string" ? chosen : null;
};
