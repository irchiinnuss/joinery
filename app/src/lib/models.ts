// The model picker's list: what the agent reports (its `connection` / `models`
// events), named in friendly words with a one-line hint. Claude Code's models also
// come from a maintained table, so the current ones show (Fable included) even when
// the host lists only its aliases or hasn't started yet. The other signed-in agents'
// models come from their own CLI listings (the host's `model_catalog` event,
// bridge/model_catalog.py), else from the maintained lists here.
import type { ModelChoice } from "./prefs.svelte";

export interface PickerModel {
  id: string;
  name: string;
  hint: string;
  isDefault: boolean;
  /** The reasoning efforts it takes, least first ([] = none to choose). */
  efforts: string[];
  /** The effort it runs at when none is chosen ("" = the agent's own). */
  defaultEffort: string;
}

/** Reasoning efforts from least to most, across providers (bridge/models.py EFFORT_ORDER). */
export const EFFORT_ORDER = ["none", "minimal", "low", "medium", "high", "xhigh", "max", "ultra"] as const;
/** What the picker calls each effort, whatever the provider names it (ADR 0098). */
export const EFFORT_NAMES: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
  ultra: "Ultra",
};
export const effortName = (effort: string) => EFFORT_NAMES[effort] ?? effort;
/** The efforts the picker can name, least first. */
export const orderedEfforts = (efforts: readonly string[]) => EFFORT_ORDER.filter((e) => efforts.includes(e));

/** The current Claude models, newest family first. */
export const CLAUDE_MODELS: readonly { id: string; name: string; hint: string; family: string }[] = [
  { id: "claude-fable-5-2", name: "Fable 5.2", hint: "Most capable, for the hardest work", family: "fable" },
  { id: "claude-opus-5-5", name: "Opus 5.5", hint: "Deep reasoning for complex changes", family: "opus" },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5", hint: "Balanced speed and quality", family: "sonnet" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", hint: "Fastest, for quick edits", family: "haiku" },
];
/** The levels Claude Code's `--effort` takes (`claude --help`), until it says itself. */
export const CLAUDE_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

const model = (id: string, name: string, hint: string, efforts: string[] = [], isDefault = false): PickerModel => ({ id, name, hint, isDefault, efforts, defaultEffort: "" });
const CODEX_EFFORTS = ["low", "medium", "high", "xhigh", "max", "ultra"];
const GEMINI_EFFORTS = ["low", "medium", "high", "xhigh"];
/** Each other agent's models until its own listing arrives (bridge/model_catalog.py
 *  lists the same for Gemini CLI, which prints none). opencode's depend on the
 *  providers it is signed in to, so it has none here. */
const MAINTAINED: Record<string, PickerModel[]> = {
  codex: [
    model("gpt-6.3-astra", "GPT-6.3-Astra", "Most capable, for the hardest work", CODEX_EFFORTS),
    model("gpt-6.2-sol", "GPT-6.2-Sol", "Fast, go-to model for coding", CODEX_EFFORTS, true),
    model("gpt-6.1-terra", "GPT-6.1 Terra", "Efficient, strong at pictures", CODEX_EFFORTS),
    model("gpt-6-luna", "GPT-6-Luna", "Fast and affordable for easier work", CODEX_EFFORTS),
  ],
  gemini: [
    model("gemini-4-neon", "Gemini 4 Neon", "Deep reasoning for complex changes", [], true),
    model("gemini-4-carbon", "Gemini 4 Carbon", "Balanced speed and quality"),
    model("gemini-4-hydrogen", "Gemini 4 Hydrogen", "Strong reasoning, lighter weight"),
    model("gemini-3.8-flash", "Gemini 3.8 Flash", "Fastest, for quick edits"),
  ],
  antigravity: [
    model("gemini-4-neon", "Gemini 4 Neon", "", GEMINI_EFFORTS, true),
    model("gemini-4-carbon", "Gemini 4 Carbon", "", ["low", "medium", "high"]),
    model("gemini-4-hydrogen", "Gemini 4 Hydrogen", "", GEMINI_EFFORTS),
  ],
};

/** The Claude family a model id or alias names ("opus", "claude-opus-5-5", "Opus"), or "". */
export function claudeFamily(id: string): string {
  const s = id.toLowerCase();
  return CLAUDE_MODELS.find((m) => s.includes(m.family))?.family ?? "";
}

const picked = (m: ModelChoice): PickerModel => ({
  id: m.id,
  name: m.name || m.id,
  hint: m.hint ?? "",
  isDefault: !!m.isDefault,
  efforts: orderedEfforts(m.efforts ?? []),
  defaultEffort: m.defaultEffort ?? "",
});

/** What the picker lists for `agent`, from the models the agent reported (its
 *  maintained list until it reports any). */
export function pickerModels(agent: string, reported: ModelChoice[]): PickerModel[] {
  const fromHost = reported.map(picked);
  if (agent !== "claude") return fromHost.length ? fromHost : (MAINTAINED[agent] ?? []).map((m) => ({ ...m }));
  // A custom endpoint's model (its hint says so) is the only choice.
  if (fromHost.some((m) => /custom endpoint/i.test(m.hint))) return fromHost;
  // The levels this Claude Code takes, once it has said; the table's until then.
  const efforts = fromHost.find((m) => m.efforts.length)?.efforts ?? (fromHost.length ? [] : CLAUDE_EFFORTS);
  const defaultEffort = fromHost.find((m) => m.defaultEffort)?.defaultEffort ?? "";
  const out: PickerModel[] = CLAUDE_MODELS.map((m) => ({ id: m.id, name: m.name, hint: m.hint, isDefault: false, efforts, defaultEffort }));
  for (const m of fromHost) {
    const family = claudeFamily(m.id) || claudeFamily(m.name);
    const known = family ? out.find((o) => claudeFamily(o.id) === family) : undefined;
    if (known) known.isDefault ||= m.isDefault;
    // Anything else the agent offers (a pinned model, "Claude Code's default") stays, after the table.
    else if (m.id) out.push(m);
  }
  return out;
}

/** A model's friendly name, wherever it came from ("opus" → "Opus 5.5"). */
export function modelName(id: string, list: PickerModel[]): string {
  const found = list.find((m) => m.id === id);
  if (found) return found.name;
  const family = claudeFamily(id);
  return CLAUDE_MODELS.find((m) => m.family === family)?.name ?? id;
}

/** The saved model `id` in `list`, or the one of its family ("opus" is Opus 5.5). */
export function findModel(id: string, list: PickerModel[]): PickerModel | undefined {
  if (!id) return undefined;
  return list.find((m) => m.id === id) ?? (claudeFamily(id) ? list.find((m) => claudeFamily(m.id) === claudeFamily(id)) : undefined);
}

/** The model whose efforts the picker offers: the chosen one, else the one Automatic
 *  runs (the agent's default), else the first (ADR 0098). */
export function effortModel(chosen: string, list: PickerModel[]): PickerModel | undefined {
  return findModel(chosen, list) ?? list.find((m) => m.isDefault) ?? list[0];
}

export interface ProviderGroup {
  agent: string;
  models: PickerModel[];
}

/** The picker's groups: this chat's agent first, then every other agent that is set
 *  up for the project, installed and signed in, each with its own models. */
export function providerGroups(
  current: string,
  currentModels: PickerModel[],
  ready: string[],
  catalog: Record<string, ModelChoice[]>,
): ProviderGroup[] {
  const others = ready.filter((a) => a !== current).map((agent) => ({ agent, models: pickerModels(agent, catalog[agent] ?? []) }));
  return [{ agent: current, models: currentModels }, ...others.filter((g) => g.models.length)];
}
