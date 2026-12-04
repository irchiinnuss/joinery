// The agent names and marks the start screens use (agent_connect.gd AGENT_NAMES).
import claude from "../assets/providers/claude.svg";
import codex from "../assets/providers/codex.svg";
import gemini from "../assets/providers/gemini.svg";
import opencode from "../assets/providers/opencode.svg";

export const AGENTS: [string, string][] = [
  ["claude", "Claude Code"],
  ["codex", "Codex"],
  ["gemini", "Gemini"],
  ["opencode", "opencode"],
];
export const ICONS: Record<string, string> = { claude, codex, gemini, opencode };
export const agentTitle = (id: string) => AGENTS.find(([a]) => a === id)?.[1] ?? id;
