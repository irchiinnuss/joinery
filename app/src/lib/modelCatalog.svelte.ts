// The other agents' models, as the host lists them from each CLI (its
// `model_catalog` event, bridge/model_catalog.py), and which agents the picker
// offers: set up for the project, installed and signed in.
import { onHostEvent } from "./api";
import { takeModels, type ModelChoice } from "./prefs.svelte";
import type { AgentStatus } from "./types";

export const catalog = $state({ agents: {} as Record<string, ModelChoice[]>, asked: false });

let started = false;
/** Follow the host's listings. Once. */
export function startCatalog() {
  if (started) return;
  started = true;
  void onHostEvent((event) => {
    const e = event as { kind?: string; agents?: unknown };
    // A new host (another agent, perhaps): ask it for the listings again.
    if (e.kind === "connection") catalog.asked = false;
    if (e.kind !== "model_catalog" || !e.agents || typeof e.agents !== "object") return;
    catalog.agents = Object.fromEntries(Object.entries(e.agents as Record<string, unknown>).map(([agent, list]) => [agent, takeModels(list)]));
  }).catch(() => {});
}

/** The agents the picker lists: the project's, installed and signed in (the current one always). */
export function readyAgents(current: string, projectAgents: string[], status: AgentStatus[]): string[] {
  const ok = (id: string) => {
    const s = status.find((a) => a.id === id);
    return !!s && s.installed && s.supported !== false && (s.authenticated || s.connected);
  };
  return [current, ...projectAgents.filter((a) => a !== current && ok(a))];
}
