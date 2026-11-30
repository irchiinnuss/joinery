// The Add-ons hub's state (ADR 0097, design/proposals/addons-hub-b.DESIGN.md).
// Every change action here runs from a click handler in the hub; nothing calls them
// on its own, and none is offered to Journeyman.
import * as api from "./api";
import { joineryCaps, joineryAppInstall, useAppInstall } from "../lib/api";
import { failureOf, shortError, type Failure } from "../lib/errors";
import type { AddonEntry, AddonInfo, AddonRow, ConfigField, HubFilter, ImportReport, LibraryItem } from "./types";

const BY_KEY = "joinery.addons.by";
const FILES_KEY = "joinery.addons.files";

function stored(key: string): string {
  try {
    return localStorage.getItem(key) ?? "";
  } catch {
    return "";
  }
}

export const hub = $state({
  project: "",
  loading: false,
  loaded: false,
  rows: [] as AddonRow[],
  infos: {} as Record<string, AddonInfo>,
  /** Local manifest file per add-on id. */
  files: {} as Record<string, string>,
  filter: "all" as HubFilter,
  query: "",
  selected: "",
  /** The add-on's sheet is open over the hub (the list never moves under it). */
  open: false,
  tab: "overview" as "overview" | "permissions" | "settings",
  /** The step built into the inspector: reviewing an install, or confirming a remove. */
  step: null as null | "review" | "remove",
  busy: false,
  /** The last error, one short line (the CLI's own words when they are one). */
  error: "",
  /** The command, exit code and stderr behind `error` (its Details), keyed by that line. */
  detail: null as null | { line: string; failure: Failure },
  /** The project's Joinery is older than add-ons (1.0): the hub shows a notice, not the CLI. */
  tooOld: null as null | { version: string; repo: string },
  /** What the last action did, in a few words. */
  note: "",
  fields: {} as Record<string, ConfigField[]>,
  /** Keys saved this session (configure answers with keys, never values). */
  saved: {} as Record<string, string[]>,
  missing: {} as Record<string, string[]>,
  /** Who is installing or importing (remembered on this computer). */
  by: stored(BY_KEY),
  mode: "hub" as "hub" | "library",
  lib: {
    id: "",
    query: "",
    filter: "" as string,
    into: "",
    items: [] as LibraryItem[],
    chosen: [] as string[],
    loading: false,
    error: "",
    detail: null as null | { line: string; failure: Failure },
    report: null as ImportReport | null,
  },
});

export const KIND_WORD: Record<string, string> = { library: "Library", tool: "Tool", mcp: "Tool", generative: "Generative" };

/** Every add-on the hub knows, installed first, then local manifests, by name. */
export function entries(): AddonEntry[] {
  const ids = new Set<string>([...hub.rows.map((r) => r.id), ...Object.keys(hub.files)]);
  const list = [...ids].map((id) => ({ id, info: hub.infos[id] ?? null, row: hub.rows.find((r) => r.id === id) ?? null, file: hub.files[id] ?? null }));
  return list.sort((a, b) => Number(!!b.row) - Number(!!a.row) || name(a).localeCompare(name(b)));
}

export const name = (e: AddonEntry) => e.info?.name ?? e.id;
export const kindOf = (e: AddonEntry) => e.info?.kind ?? e.row?.kind ?? "tool";
export const isGenerative = (e: AddonEntry) => !!e.info?.generative || kindOf(e) === "generative";

export function matches(e: AddonEntry, filter: HubFilter): boolean {
  const kind = kindOf(e);
  if (filter === "installed") return !!e.row;
  if (filter === "library") return kind === "library";
  if (filter === "tool") return kind === "tool" || kind === "mcp";
  if (filter === "generative") return isGenerative(e);
  return true;
}

export function searched(e: AddonEntry, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [e.id, e.info?.name, e.info?.summary, e.info?.author, KIND_WORD[kindOf(e)]].some((s) => s?.toLowerCase().includes(q));
}

export const visible = () => entries().filter((e) => matches(e, hub.filter) && searched(e, hub.query));
export const selectedEntry = () => entries().find((e) => e.id === hub.selected) ?? null;
/** Installed add-ons that need the user (not set up here, manifest changed). */
export const needsYou = () => hub.rows.filter((r) => r.problem).length;

const clean = (s: string) => s.trim().replace(/[.\s]+$/, "");
const lowerFirst = (s: string) => (s ? s.charAt(0).toLowerCase() + s.slice(1) : s);

/** The cost in a few words: the note's first clause, or the model. */
export function costShort(info: AddonInfo): string {
  const note = info.cost?.note?.split(/[,;]/)[0];
  return clean(note || info.cost?.model || "");
}

/** The row's one line: what a generative add-on sends where and its cost; else its summary. */
export function detailLine(e: AddonEntry): string {
  const info = e.info;
  if (!info) return e.row?.problem ? "" : "Reading its manifest…";
  if (info.generative) return `Sends ${lowerFirst(clean(info.sends ?? ""))} to ${clean(info.sends_to ?? "")} · ${costShort(info)}`;
  return info.summary;
}

export const shortSha = (sha: string) => (sha && sha.length > 12 ? `${sha.slice(0, 4)}…${sha.slice(-4)}` : sha);
export const licenceShort = (licence: string) => licence.replace(/-\d+(\.\d+)*$/, "");
/** The command the user runs in their own terminal to allow one generating call (ADR 0095). */
export const approveCommand = (server: string, tool: string) => `joinery approve generation ${server}/${tool} --by <name>`;

function remember(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* private window */
  }
}

function pickedFiles(project: string): string[] {
  try {
    const all = JSON.parse(stored(FILES_KEY) || "{}") as Record<string, string[]>;
    return Array.isArray(all[project]) ? all[project] : [];
  } catch {
    return [];
  }
}

function rememberFile(project: string, file: string) {
  try {
    const all = JSON.parse(stored(FILES_KEY) || "{}") as Record<string, string[]>;
    all[project] = [...new Set([...(all[project] ?? []), file])].slice(-20);
    remember(FILES_KEY, JSON.stringify(all));
  } catch {
    /* ignore */
  }
}

/** An error as one short line, its command, exit code and stderr kept for Details. */
function fail(e: unknown, fallback = "The add-ons command didn't finish.") {
  const line = shortError(e, fallback);
  const failure = failureOf(e);
  hub.error = line;
  hub.detail = failure ? { line, failure } : null;
}
function failLib(e: unknown) {
  const line = shortError(e, "Couldn't search this library.");
  const failure = failureOf(e);
  hub.lib.error = line;
  hub.lib.detail = failure ? { line, failure } : null;
}

/** Read the installed add-ons and the local manifests (read-only `list` and `info`). */
export async function loadHub(project: string, force = false) {
  if (!project || (hub.loading && hub.project === project) || (hub.loaded && hub.project === project && !force)) return;
  if (hub.project !== project) {
    Object.assign(hub, { rows: [], infos: {}, files: {}, selected: "", step: null, error: "", note: "", mode: "hub", fields: {}, saved: {}, missing: {} });
  }
  hub.project = project;
  hub.loading = true;
  try {
    // An install without `addons` (before 1.0) would only answer with usage text:
    // ask what it can do first, and show a calm notice instead of calling it.
    const caps = await joineryCaps(project).catch(() => null);
    if (caps?.version && !caps.addons) {
      hub.tooOld = { version: caps.version, repo: caps.repo };
      hub.error = "";
      hub.loaded = true;
      return;
    }
    hub.tooOld = null;
    const [list, files] = await Promise.all([api.listAddons(project), api.availableManifests(project).catch(() => [] as string[])]);
    hub.rows = list.addons;
    const infos: Record<string, AddonInfo> = {};
    const byFile: Record<string, string> = {};
    await Promise.all([
      ...list.addons.filter((r) => !r.problem).map(async (r) => {
        try {
          infos[r.id] = await api.addonInfo(project, r.id);
        } catch {
          /* listed without details */
        }
      }),
      ...[...files, ...pickedFiles(project)].map(async (file) => {
        try {
          const info = await api.addonInfo(project, file);
          byFile[info.id] ??= file;
          infos[info.id] ??= info;
        } catch {
          /* a manifest that doesn't read is left out */
        }
      }),
    ]);
    hub.infos = infos;
    hub.files = byFile;
    hub.loaded = true;
    if (hub.selected && !entries().some((e) => e.id === hub.selected)) {
      hub.selected = "";
      hub.open = false;
    }
  } catch (e) {
    fail(e, "Couldn't read the add-ons.");
  } finally {
    hub.loading = false;
  }
}

/** The install this app came with, for the confirm sheet ("Use Joinery 1.0 for this project"). */
export const appInstall = () => joineryAppInstall();

/** Only on the user's click, after the confirm sheet: repoint the project's agent hooks
 *  (all four agents) at this app's install with its own wiring, then reload. */
export async function useThisInstall(project: string, reload: () => Promise<void>) {
  hub.busy = true;
  hub.error = "";
  hub.detail = null;
  try {
    await useAppInstall(project);
    hub.tooOld = null;
    hub.loaded = false;
    await reload();
    await loadHub(project, true);
    return true;
  } catch (e) {
    fail(e, "Couldn't repoint this project's agent hooks.");
    return false;
  } finally {
    hub.busy = false;
  }
}

/** Open an add-on's sheet (a click on its row or card, or its "…" menu). */
export function select(id: string, tab: typeof hub.tab = "overview", step: typeof hub.step = null) {
  if (hub.selected !== id) {
    hub.error = "";
    hub.note = "";
  }
  hub.selected = id;
  hub.tab = tab;
  hub.step = step;
  hub.open = true;
  void loadFields(id);
}

/** Close the sheet; the hub stays as it was. */
export function closeSheet() {
  hub.open = false;
  hub.step = null;
}

/** The settings a manifest asks for (from the reviewed copy once installed). */
export async function loadFields(id: string) {
  const e = entries().find((x) => x.id === id);
  if (!e || hub.fields[id]) return;
  const target = e.row && !e.row.problem ? e.id : e.file;
  if (!target) return;
  try {
    hub.fields[id] = await api.configFields(hub.project, target);
  } catch {
    hub.fields[id] = [];
  }
}

async function act(fn: () => Promise<unknown>, done: string): Promise<boolean> {
  hub.busy = true;
  hub.error = "";
  hub.note = "";
  try {
    await fn();
    hub.note = done;
    return true;
  } catch (e) {
    fail(e);
    return false;
  } finally {
    hub.busy = false;
  }
}

/** Install from file…: the user picks a manifest; its review opens. */
export async function installFromFile() {
  const file = await api.pickManifest();
  if (!file) return;
  hub.error = "";
  try {
    const info = await api.addonInfo(hub.project, file);
    rememberFile(hub.project, file);
    hub.infos[info.id] = info;
    hub.files[info.id] = file;
    hub.filter = "all";
    hub.query = "";
    hub.selected = info.id;
    hub.open = true;
    hub.tab = "permissions";
    hub.step = "review";
    void loadFields(info.id);
  } catch (e) {
    fail(e);
  }
}

/** Install pressed on the review step: the only place install runs. */
export async function confirmInstall(id: string) {
  const file = hub.files[id];
  if (!file) return;
  const by = hub.by.trim();
  if (!by) {
    hub.error = "Enter your name.";
    return;
  }
  remember(BY_KEY, by);
  const info = hub.infos[id];
  if (await act(() => api.installAddon(hub.project, file, by), `${info?.name ?? id} is installed and turned on.`)) {
    hub.step = null;
    delete hub.fields[id];
    await loadHub(hub.project, true);
    void loadFields(id);
  }
}

export async function setEnabled(id: string, on: boolean) {
  const n = hub.infos[id]?.name ?? id;
  if (await act(() => api.setAddonEnabled(hub.project, id, on), on ? `${n} is turned on.` : `${n} is turned off.`)) await loadHub(hub.project, true);
}

/** Remove pressed on the confirm step. */
export async function confirmRemove(id: string) {
  const n = hub.infos[id]?.name ?? id;
  if (await act(() => api.removeAddon(hub.project, id), `${n} is removed. Files it made stay, with their records.`)) {
    hub.step = null;
    delete hub.saved[id];
    await loadHub(hub.project, true);
  }
}

/** Save settings pressed: values go to the CLI on stdin. */
export async function saveSettings(id: string, values: Record<string, string | boolean>) {
  await act(async () => {
    const r = await api.configureAddon(hub.project, id, values);
    hub.saved[id] = r.set;
    hub.missing[id] = r.missing;
  }, "Settings saved.");
}

// -- library import ---------------------------------------------------------------

export async function browseLibrary(id: string) {
  hub.open = false;
  hub.step = null;
  hub.mode = "library";
  hub.lib = { id, query: "", filter: "", into: "", items: [], chosen: [], loading: false, error: "", detail: null, report: null };
  await searchLib();
}

export function backToHub() {
  hub.mode = "hub";
}

export async function searchLib() {
  hub.lib.loading = true;
  hub.lib.error = "";
  try {
    const page = await api.searchLibrary(hub.project, hub.lib.id, hub.lib.query);
    hub.lib.items = page.items;
    hub.lib.into = page.into;
  } catch (e) {
    failLib(e);
    hub.lib.items = [];
  } finally {
    hub.lib.loading = false;
  }
}

export function toggleItem(id: string) {
  hub.lib.report = null;
  hub.lib.chosen = hub.lib.chosen.includes(id) ? hub.lib.chosen.filter((x) => x !== id) : [...hub.lib.chosen, id];
}

export const chosenItems = () => hub.lib.chosen.map((id) => hub.lib.items.find((i) => i.id === id)).filter((i): i is LibraryItem => !!i);

/** Import N pressed: the app downloads the chosen items now. */
export async function importChosen() {
  const items = chosenItems();
  const by = hub.by.trim();
  if (!items.length) return;
  if (!by) {
    hub.lib.error = "Enter your name.";
    return;
  }
  remember(BY_KEY, by);
  hub.lib.loading = true;
  hub.lib.error = "";
  try {
    hub.lib.report = await api.importItems(hub.project, hub.lib.id, JSON.parse(JSON.stringify(items)) as LibraryItem[], by);
    hub.lib.chosen = [];
  } catch (e) {
    failLib(e);
  } finally {
    hub.lib.loading = false;
  }
}
