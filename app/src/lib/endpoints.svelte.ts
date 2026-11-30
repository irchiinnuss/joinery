// A custom endpoint for the agent (ADR 0101): presets for the servers people run
// (Ollama, LM Studio, llama.cpp, vLLM, OpenRouter, LiteLLM), what each agent can do
// with them, and the endpoint in effect for the open project (the composer's model
// picker groups its models under its name).
import * as api from "./api";

export type Kind = "anthropic" | "openai";

export interface Preset {
  id: string;
  name: string;
  /** The base URL for each API shape it speaks. */
  urls: Partial<Record<Kind, string>>;
  /** Runs on this computer or the local network: no key needed. */
  local: boolean;
  /** A key is needed (a hosted service). */
  needsKey: boolean;
  hint: string;
}

export const PRESETS: Preset[] = [
  { id: "ollama", name: "Ollama", urls: { openai: "http://localhost:11434/v1", anthropic: "http://localhost:11434" }, local: true, needsKey: false, hint: "Models you pulled with ollama, on this computer" },
  { id: "lmstudio", name: "LM Studio", urls: { openai: "http://localhost:1234/v1" }, local: true, needsKey: false, hint: "LM Studio's local server" },
  { id: "llamacpp", name: "llama.cpp server", urls: { openai: "http://localhost:8080/v1" }, local: true, needsKey: false, hint: "llama-server with its OpenAI-compatible API" },
  { id: "vllm", name: "vLLM", urls: { openai: "http://localhost:8000/v1" }, local: true, needsKey: false, hint: "vLLM's OpenAI-compatible server" },
  { id: "openrouter", name: "OpenRouter", urls: { openai: "https://openrouter.ai/api/v1" }, local: false, needsKey: true, hint: "Many hosted models through one key" },
  { id: "litellm", name: "LiteLLM proxy", urls: { openai: "http://localhost:4000/v1", anthropic: "http://localhost:4000" }, local: true, needsKey: false, hint: "A proxy that speaks both APIs to any model, Ollama's too" },
  { id: "other-openai", name: "Other (OpenAI-compatible)", urls: { openai: "" }, local: false, needsKey: false, hint: "Any server with /v1/chat/completions" },
  { id: "other-anthropic", name: "Other (Anthropic-compatible)", urls: { anthropic: "" }, local: false, needsKey: false, hint: "Any server with /v1/messages" },
];

export const presetById = (id: string) => PRESETS.find((p) => p.id === id);

/** The API shape `agent` needs from `preset`, best first. */
export function kindFor(preset: Preset, agent: string): Kind {
  if (agent === "claude" && preset.urls.anthropic !== undefined) return "anthropic";
  return preset.urls.openai !== undefined ? "openai" : "anthropic";
}

export interface Fit {
  ok: boolean;
  text: string;
  /** A preset that would make it work (Claude Code through LiteLLM). */
  instead?: string;
}

/** Whether `agent` can use `preset`, in plain words. `ollamaAnthropic`: the detected
 *  Ollama speaks the Anthropic API (0.14 and newer); undefined when not known. */
export function fit(preset: Preset, agent: string, ollamaAnthropic?: boolean): Fit {
  const anthropic = preset.urls.anthropic !== undefined;
  const openai = preset.urls.openai !== undefined;
  switch (agent) {
    case "gemini":
      return { ok: false, text: "Gemini CLI can't use a custom endpoint. Use Claude Code, Codex or opencode." };
    case "opencode":
      return { ok: true, text: `opencode uses ${preset.name} as ${openai ? "an OpenAI-compatible" : "an Anthropic-compatible"} provider.` };
    case "codex":
      return openai
        ? { ok: true, text: `Codex uses ${preset.name} as an OpenAI-compatible provider.` }
        : { ok: false, text: "Codex needs an OpenAI-compatible endpoint.", instead: "other-openai" };
    case "claude":
      if (preset.id === "ollama") {
        if (ollamaAnthropic === false) return { ok: false, text: "This Ollama has no Anthropic-format API (it came in Ollama 0.14). Update Ollama, or put a proxy such as LiteLLM in front of it.", instead: "litellm" };
        return { ok: true, text: ollamaAnthropic ? "Claude Code talks to Ollama's Anthropic-format API." : "Claude Code needs Ollama 0.14 or newer (its Anthropic-format API); otherwise use a proxy such as LiteLLM.", instead: ollamaAnthropic ? undefined : "litellm" };
      }
      return anthropic
        ? { ok: true, text: `Claude Code talks to ${preset.name} in the Anthropic format.` }
        : { ok: false, text: `Claude Code needs an Anthropic-format endpoint: ${preset.name} speaks only OpenAI's. Put a proxy such as LiteLLM in front of it.`, instead: "litellm" };
    default:
      return { ok: true, text: "" };
  }
}

/** On this computer or the local network (plain http is fine there). */
export function isLocalUrl(url: string): boolean {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^\[|\]$/g, "").toLowerCase();
  } catch {
    return false;
  }
  if (host === "localhost" || host === "::1" || host.endsWith(".local")) return true;
  const m = /^(\d+)\.(\d+)\.\d+\.\d+$/.exec(host);
  if (!m) return false;
  const [a, b] = [Number(m[1]), Number(m[2])];
  return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254);
}

/** A warning for plain http to a host that isn't local, else "". */
export function httpWarning(url: string): string {
  return /^http:\/\//i.test(url.trim()) && !isLocalUrl(url.trim()) ? "Plain http to a host that isn't on this computer or your network: the key and your code travel unencrypted. Use https." : "";
}

export function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return url;
  }
}

/** The endpoint in effect for the open project, for the model picker. */
export const endpoint = $state({ project: "", state: null as api.EndpointState | null });

export function effective(): api.Endpoint | null {
  const s = endpoint.state;
  if (!s?.effective) return null;
  return s.effective === "project" ? s.project : s.global;
}

/** "Ollama · localhost:11434": the endpoint as the picker names its group. */
export function endpointLabel(e: api.Endpoint): string {
  return `${presetById(e.preset ?? "")?.name.replace(/^Other \(.*\)$/, "Custom endpoint") ?? "Custom endpoint"} · ${hostOf(e.base_url)}`;
}

export async function loadEndpoint(project: string) {
  if (!project) return;
  try {
    const state = await api.endpointRead(project);
    endpoint.project = project;
    endpoint.state = state;
  } catch {
    endpoint.project = project;
    endpoint.state = null;
  }
}
