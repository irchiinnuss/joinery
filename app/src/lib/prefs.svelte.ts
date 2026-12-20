// Settings kept on this machine only (the addon's journeyman.cfg): reply mode,
// text size, reduce motion, accent, reply times, review details, and the model
// per agent. Stored in localStorage; text size, reduce motion and accent are
// applied to <html> as data attributes (theme.css "local preferences").
import { onHostEvent } from "./api";

export type Mode = "auto" | "fast" | "thorough";
export type TextSize = "small" | "normal" | "large";
export type Accent = "ink" | "brass" | "blue" | "green";

export interface Prefs {
  mode: Mode;
  textSize: TextSize;
  reduceMotion: boolean;
  accent: Accent;
  showTimings: boolean;
  detailsOpen: boolean;
}

export const DEFAULTS: Prefs = { mode: "auto", textSize: "normal", reduceMotion: false, accent: "brass", showTimings: true, detailsOpen: false };
export const TEXT_SCALE: Record<TextSize, number> = { small: 0.9, normal: 1, large: 1.15 };
/** Accent swatches: [dark, light]. */
// "brass" is DESIGN.md's accent, from the Joinery mark (no attribute); the
// others retint focus, selection and links only, when the user picks one.
export const ACCENTS: Record<Accent, [string, string]> = {
  brass: ["#e6b66b", "#8a5f22"],
  ink: ["#efebe4", "#1f1d1a"],
  blue: ["#6aaee0", "#1c64a0"],
  green: ["#79c48f", "#2a7044"],
};
export const SAVE_FAILED = "Couldn't save this setting. Check that your settings folder can be written.";

const KEY = "joinery.prefs";
const ALLOWED: { [K in keyof Prefs]: readonly Prefs[K][] } = {
  mode: ["auto", "fast", "thorough"],
  textSize: ["small", "normal", "large"],
  reduceMotion: [true, false],
  accent: ["ink", "brass", "blue", "green"],
  showTimings: [true, false],
  detailsOpen: [true, false],
};

function read(): Prefs {
  const out = { ...DEFAULTS };
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? "{}");
    if (raw && typeof raw === "object") {
      for (const k of Object.keys(DEFAULTS) as (keyof Prefs)[]) {
        const v = (raw as Record<string, unknown>)[k];
        if ((ALLOWED[k] as readonly unknown[]).includes(v)) (out as Record<string, unknown>)[k] = v;
      }
    }
  } catch {
    /* unreadable: the defaults */
  }
  return out;
}

export const prefs = $state<Prefs>(read());

/** Apply the prefs that change how the app looks. */
export function applyPrefs() {
  const root = document.documentElement;
  root.style.setProperty("--text-scale", String(TEXT_SCALE[prefs.textSize]));
  root.setAttribute("data-text-size", prefs.textSize);
  if (prefs.reduceMotion) root.setAttribute("data-reduce-motion", "");
  else root.removeAttribute("data-reduce-motion");
  if (prefs.accent === "brass") root.removeAttribute("data-accent");
  else root.setAttribute("data-accent", prefs.accent);
}

/** Change one pref; false (and the old value back) when it couldn't be saved. */
export function setPref<K extends keyof Prefs>(key: K, value: Prefs[K]): boolean {
  const old = prefs[key];
  prefs[key] = value;
  try {
    localStorage.setItem(KEY, JSON.stringify(prefs));
  } catch {
    prefs[key] = old;
    applyPrefs();
    return false;
  }
  applyPrefs();
  return true;
}

// ---------- keyboard shortcuts (Settings › Keyboard shortcuts) ----------

// The user's own bindings, per command id: the key combos that replace the
// command's defaults ([] = no shortcut). Per machine, not per project; the
// registry (lib/keymap.svelte.ts) drops ids and combos it doesn't know.
const KEYS_KEY = "joinery.keys";
function readKeys(): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEYS_KEY) ?? "{}");
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      for (const [id, combos] of Object.entries(raw as Record<string, unknown>)) {
        if (Array.isArray(combos) && combos.every((c) => typeof c === "string")) out[id] = combos as string[];
      }
    }
  } catch {
    /* unreadable: every default */
  }
  return out;
}
export const keyPrefs = $state<{ overrides: Record<string, string[]> }>({ overrides: readKeys() });
/** Replace the saved bindings; false (and the old ones back) when they couldn't be saved. */
export function setKeyOverrides(overrides: Record<string, string[]>): boolean {
  const old = keyPrefs.overrides;
  keyPrefs.overrides = overrides;
  try {
    if (Object.keys(overrides).length) localStorage.setItem(KEYS_KEY, JSON.stringify(overrides));
    else localStorage.removeItem(KEYS_KEY);
  } catch {
    keyPrefs.overrides = old;
    return false;
  }
  return true;
}

// ---------- the model per agent (assistant_<agent> = {mode, model, effort}) ----------

export interface ModelChoice {
  id: string;
  name: string;
  /** The agent's own default (what "Automatic" runs when nothing routes elsewhere). */
  isDefault?: boolean;
  /** One line on what it's good for (bridge/models.py ModelChoice.hint). */
  hint?: string;
  /** The reasoning efforts it takes, least first ([] = none to choose). */
  efforts?: string[];
  /** The effort it runs at when none is chosen ("" = the agent's own). */
  defaultEffort?: string;
}
/** The models the connected agent offers (its `connection` / `models` events). */
export const agentModels = $state({ list: [] as ModelChoice[], agent: "" });

// The addon keeps assistant_<agent> = {mode, model, effort} per project; here it is
// joinery.assistant.<agent>:<project>. A choice saved before it was per project
// (joinery.assistant.<agent>) is where each project starts.
const modelKey = (agent: string, project = "") => `joinery.assistant.${agent}` + (project ? `:${project}` : "");
function savedField(key: string, field: "model" | "effort"): string | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw === null) return null;
    const v: unknown = JSON.parse(raw);
    const value = v && typeof v === "object" ? (v as Record<string, unknown>)[field] : undefined;
    return typeof value === "string" ? value : null;
  } catch {
    return null;
  }
}
const saved = (agent: string, project: string, field: "model" | "effort") =>
  (project ? savedField(modelKey(agent, project), field) : null) ?? savedField(modelKey(agent), field) ?? "";
/** The model chosen for `agent` in `project` ("" = Automatic). */
export function agentModel(agent: string, project = ""): string {
  return saved(agent, project, "model");
}
/** The reasoning effort chosen for `agent` in `project` ("" = Automatic: the mode decides). */
export function agentEffort(agent: string, project = ""): string {
  return saved(agent, project, "effort");
}
function save(agent: string, project: string, model: string, effort: string): boolean {
  try {
    localStorage.setItem(modelKey(agent, project), JSON.stringify({ mode: prefs.mode, model, effort }));
    return true;
  } catch {
    return false;
  }
}
/** Remember `model` for `agent` in `project` (its effort stays); false when it couldn't be saved. */
export function setAgentModel(agent: string, model: string, project = ""): boolean {
  return save(agent, project, model, agentEffort(agent, project));
}
/** Remember `effort` for `agent` in `project` (its model stays); false when it couldn't be saved. */
export function setAgentEffort(agent: string, effort: string, project = ""): boolean {
  return save(agent, project, agentModel(agent, project), effort);
}
/** What a request runs with: the reply mode, and the model and effort chosen for `agent`. */
export function agentSelection(agent: string, project = "") {
  return { mode: prefs.mode, model: agentModel(agent, project), effort: agentEffort(agent, project) };
}

/** The models in a host event, as the picker reads them. */
export function takeModels(raw: unknown): ModelChoice[] {
  if (!Array.isArray(raw)) return [];
  const words = (v: unknown) => (Array.isArray(v) ? v.filter((e): e is string => typeof e === "string" && !!e) : []);
  return raw
    .filter((m): m is { id: string; name?: string; is_default?: unknown; hint?: unknown; efforts?: unknown; default_effort?: unknown } => !!m && typeof m === "object" && typeof (m as { id?: unknown }).id === "string" && !!(m as { id: string }).id)
    .map((m) => ({
      id: m.id,
      name: typeof m.name === "string" && m.name ? m.name : m.id,
      isDefault: m.is_default === true,
      hint: typeof m.hint === "string" ? m.hint : "",
      efforts: words(m.efforts),
      defaultEffort: typeof m.default_effort === "string" ? m.default_effort : "",
    }));
}

let started = false;
/** Apply the prefs and follow the agent's model list. Once, at start. */
export function startPrefs() {
  applyPrefs();
  if (started) return;
  started = true;
  void onHostEvent((event) => {
    const e = event as { kind?: string; models?: unknown; agent?: unknown };
    if (e.kind === "connection" || e.kind === "models") {
      agentModels.list = takeModels(e.models);
      if (typeof e.agent === "string") agentModels.agent = e.agent;
    }
  }).catch(() => {});
}
