// Small pure helpers: status mapping, tool glyphs, times, markdown.
import type { Transaction } from "./types";

export type Status = "pending" | "making" | "accepted" | "discarded" | "failed";

/** The five status words (DESIGN.md Voice). */
export const STATUS_WORD: Record<Status, string> = {
  pending: "Waiting for you",
  making: "Being made",
  accepted: "Accepted",
  discarded: "Discarded",
  failed: "Failed",
};

/** A change's status in the design's five states. */
export function txStatus(state: string): Status {
  switch (state) {
    case "review":
      return "pending";
    case "accepted":
      return "accepted";
    case "new":
    case "staging":
    case "validating":
    case "applying":
    case "committing":
      return "making";
    case "failed":
    case "error":
      return "failed";
    default:
      return "discarded";
  }
}

/** The decided status as words; how it was decided goes in the tooltip. */
export function verdictText(tx: Transaction): string {
  if (tx.state === "reverted") return "Reverted";
  return STATUS_WORD[txStatus(tx.state)];
}
export function verdictDetail(tx: Transaction): string {
  switch (tx.state) {
    case "accepted":
      return tx.auto_accepted ? "Accepted automatically (this project keeps changes without asking)" : "Accepted; the files are in the project";
    case "rejected":
      return "Discarded; the files were restored";
    case "reverted":
      return "Accepted, then reverted";
    default:
      return "";
  }
}

/** "1 file", "3 files". */
export const plural = (n: number, word: string, many = `${word}s`) => `${n.toLocaleString()} ${n === 1 ? word : many}`;

/** An asset kind in sentence case ("model" -> "Model"). */
export const kindLabel = (kind: string) => (kind ? kind.charAt(0).toUpperCase() + kind.slice(1).replace(/[-_]/g, " ") : "");

export interface ToolInfo {
  name: string;
  glyph: string;
  cls: string;
}

const TOOLS: Record<string, ToolInfo> = {
  godot: { name: "Godot", glyph: "G", cls: "g-godot" },
  blender: { name: "Blender", glyph: "B", cls: "g-blender" },
  krita: { name: "Krita", glyph: "K", cls: "g-krita" },
  "material-maker": { name: "Material Maker", glyph: "M", cls: "g-mm" },
  supercollider: { name: "SuperCollider", glyph: "SC", cls: "g-sc" },
  "surge-xt": { name: "Surge XT", glyph: "S", cls: "g-surge" },
  audacity: { name: "Audacity", glyph: "Au", cls: "g-aud" },
  gimp: { name: "GIMP", glyph: "Gi", cls: "g-code" },
  inkscape: { name: "Inkscape", glyph: "In", cls: "g-code" },
  code: { name: "Code", glyph: "GD", cls: "g-code" },
};

/** Joinery's own work, by the id a change or a step records it under (the first-party
 *  server's name without "joinery-", or the part of Joinery that made the change).
 *  They all draw the Joinery mark; the name says which part it was. */
const JOINERY_TOOLS: Record<string, string> = {
  joinery: "Journeyman",
  journeyman: "Journeyman",
  registry: "Joinery registry",
  verify: "Joinery checks",
  reviews: "Joinery reviews",
  gate: "Joinery gate",
  claims: "Joinery claims",
  authoring: "Joinery authoring",
  blockout: "Joinery blockout",
  paint: "Joinery paint",
  sound: "Joinery sound",
};

/** A first-party server named after the app it drives. */
const TOOL_ALIAS: Record<string, string> = { "blender-ops": "blender", materialmaker: "material-maker" };

/** The id a tool is looked up by: without the "joinery-" of a first-party server,
 *  and an app's server as the app itself. */
export function toolKey(id: string): string {
  const bare = id.startsWith("joinery-") ? id.slice("joinery-".length) : id;
  return TOOL_ALIAS[bare] ?? bare;
}

/** Whether a tool id is Joinery's own work (it draws the Joinery mark, never a letter). */
export function isJoineryTool(id: string): boolean {
  return id.startsWith("joinery-") ? !(toolKey(id) in TOOLS) : id in JOINERY_TOOLS;
}

const joineryName = (id: string): string => {
  const key = toolKey(id);
  return JOINERY_TOOLS[key] ?? `Joinery ${key.replace(/[-_]/g, " ")}`;
};

/** The tool a work-trail line is about, from its words ("Working in Blender…",
 *  "Checking player.gd in Godot…"); "joinery" for Journeyman's own steps. */
export function inferTool(text: string): string {
  if (/blender/i.test(text)) return "blender";
  if (/supercollider/i.test(text)) return "supercollider";
  if (/krita/i.test(text)) return "krita";
  if (/material maker/i.test(text)) return "material-maker";
  if (/surge/i.test(text)) return "surge-xt";
  if (/audacity/i.test(text)) return "audacity";
  if (/godot|scene tests|\.(gd|tscn|tres)\b/i.test(text)) return "godot";
  return "joinery";
}

const AGENT_NAMES: Record<string, string> = {
  claude: "Claude Code",
  codex: "Codex CLI",
  gemini: "Gemini CLI",
  opencode: "opencode",
};

/** An agent id's name as the user knows it (joinery/agents.py). */
export function agentName(id: string): string {
  return AGENT_NAMES[id] ?? id;
}

const AGENT_GLYPHS: Record<string, ToolInfo> = {
  claude: { name: "Claude Code", glyph: "CC", cls: "g-code" },
  codex: { name: "Codex CLI", glyph: "Cx", cls: "g-code" },
  gemini: { name: "Gemini CLI", glyph: "Ge", cls: "g-code" },
  opencode: { name: "opencode", glyph: "oc", cls: "g-code" },
};

export function toolInfo(id: string): ToolInfo {
  if (AGENT_GLYPHS[id]) return AGENT_GLYPHS[id];
  if (isJoineryTool(id)) return { name: joineryName(id), glyph: "J", cls: "g-jm" };
  return (
    TOOLS[toolKey(id)] ?? {
      name: id || "Unknown",
      glyph: (id || "?").slice(0, 2).toUpperCase(),
      cls: "g-code",
    }
  );
}

const EXT_TOOL: Record<string, string> = {
  blend: "blender",
  glb: "blender",
  scd: "supercollider",
  kra: "krita",
  ptex: "material-maker",
  fxp: "surge-xt",
  gd: "godot",
  tscn: "godot",
  tres: "godot",
  aup3: "audacity",
};

/** Which of a change's tools each file most likely belongs to, by extension. */
export function filesPerTool(tx: Transaction): Map<string, number> {
  const counts = new Map<string, number>(tx.tools.map((t) => [t, 0]));
  for (const f of tx.files ?? []) {
    const ext = f.path.split(".").pop()?.toLowerCase() ?? "";
    const tool = EXT_TOOL[ext];
    if (tool && counts.has(tool)) counts.set(tool, (counts.get(tool) ?? 0) + 1);
  }
  return counts;
}

export function ago(when: number | string | null | undefined): string {
  if (when == null || when === "") return "";
  const ms = typeof when === "number" ? when * 1000 : Date.parse(when);
  if (Number.isNaN(ms)) return "";
  const s = Math.max(0, (Date.now() - ms) / 1000);
  if (s < 60) return "now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(ms).toLocaleDateString();
}

export function clock(when: string | undefined): string {
  if (!when) return "";
  const d = new Date(when);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function inline(text: string): string {
  return escapeHtml(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
}

/** A small, safe markdown subset for agent replies: paragraphs, lists, bold, code. */
export function markdown(text: string): string {
  const out: string[] = [];
  let list: { tag: "ul" | "ol"; items: string[] } | null = null;
  const flush = () => {
    if (list) out.push(`<${list.tag}>${list.items.map((i) => `<li>${i}</li>`).join("")}</${list.tag}>`);
    list = null;
  };
  let para: string[] = [];
  const endPara = () => {
    if (para.length) out.push(`<p>${para.join("<br>")}</p>`);
    para = [];
  };
  for (const raw of text.split("\n")) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*]\s+(.*)$/.exec(line);
    const numbered = /^\s*\d+[.)]\s+(.*)$/.exec(line);
    if (bullet || numbered) {
      endPara();
      const tag = bullet ? "ul" : "ol";
      if (!list || list.tag !== tag) {
        flush();
        list = { tag, items: [] };
      }
      list.items.push(inline((bullet ?? numbered)![1]));
    } else if (!line.trim()) {
      flush();
      endPara();
    } else {
      flush();
      para.push(inline(line));
    }
  }
  flush();
  endPara();
  return out.join("");
}

export function splitPath(path: string): [string, string] {
  const i = path.lastIndexOf("/");
  return [path.slice(0, i + 1), path.slice(i + 1)];
}

/** The picture to show for an asset: its first preview, or the asset itself when it is an image. */
export function assetImage(asset: { path: string; previews?: string[] }): string | null {
  if (asset.previews?.length) return asset.previews[0];
  return /\.(png|jpe?g|webp)$/i.test(asset.path) ? asset.path : null;
}
