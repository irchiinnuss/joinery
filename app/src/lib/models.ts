// The model picker's list: what the agent reports (its `connection` / `models`
// events), named in friendly words with a one-line hint. Claude Code's models also
// come from a maintained table, so the current ones show (Fable included) even when
// the host lists only its aliases or hasn't started yet.
import type { ModelChoice } from "./prefs.svelte";

export interface PickerModel {
  id: string;
  name: string;
  hint: string;
  isDefault: boolean;
}

/** The current Claude models, newest family first. */
export const CLAUDE_MODELS: readonly { id: string; name: string; hint: string; family: string }[] = [
  { id: "claude-fable-5-2", name: "Fable 5.2", hint: "Most capable, for the hardest work", family: "fable" },
  { id: "claude-opus-5-5", name: "Opus 5.5", hint: "Deep reasoning for complex changes", family: "opus" },
  { id: "claude-sonnet-5-5", name: "Sonnet 5.5", hint: "Balanced speed and quality", family: "sonnet" },
  { id: "claude-haiku-5-5", name: "Haiku 5.5", hint: "Fastest, for quick edits", family: "haiku" },
];

/** The Claude family a model id or alias names ("opus", "claude-opus-5-5", "Opus"), or "". */
export function claudeFamily(id: string): string {
  const s = id.toLowerCase();
  return CLAUDE_MODELS.find((m) => s.includes(m.family))?.family ?? "";
}

/** What the picker lists for `agent`, from the models the agent reported. */
export function pickerModels(agent: string, reported: ModelChoice[]): PickerModel[] {
  const fromHost = reported.map((m) => ({ id: m.id, name: m.name || m.id, hint: m.hint ?? "", isDefault: !!m.isDefault }));
  if (agent !== "claude") return fromHost;
  // A custom endpoint's model (its hint says so) is the only choice.
  if (fromHost.some((m) => /custom endpoint/i.test(m.hint))) return fromHost;
  const out: PickerModel[] = CLAUDE_MODELS.map((m) => ({ id: m.id, name: m.name, hint: m.hint, isDefault: false }));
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
