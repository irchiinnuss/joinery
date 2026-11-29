// The new-project wizard's rules, as the Godot project manager has them
// (project_dialog.cpp): folder names, Steam IDs, feature captions and
// dependencies, app groups and connector labels, the footer summary.
import type { Blueprint, Feature, McpOption, Tool } from "./setup-types";

/** The folder name for a project name: Godot 4.7's default (kebab-case). */
export function dirName(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

/** A path for display: $HOME as "~". */
export function tilde(path: string, home: string): string {
  return home && path.startsWith(home) ? "~" + path.slice(home.length) : path;
}

export function steamError(id: string): string {
  const v = id.trim();
  if (!v) return "";
  if (!/^\d+$/.test(v)) return "Use digits only, like 480.";
  if (v.length > 10) return "A Steam app ID has at most 10 digits.";
  if (Number(v) > 4294967295) return "Too big for a Steam app ID.";
  return "";
}

/** The features a blueprint offers; older catalogues only list ids. */
export function blueprintFeatures(bp: Blueprint, all: Feature[]): Feature[] {
  if (bp.features?.length) return bp.features;
  const supported = new Set(bp.features_supported ?? []);
  return all.map((f) => ({
    ...f,
    default: (bp.default_features ?? []).includes(f.id),
    available: supported.has(f.id),
    reason: supported.has(f.id) ? "" : `Not available for ${bp.name}.`,
  }));
}

/** "Adds: 6 files · Accessibility · 2 settings", or the caption. */
export function addsLine(f: Feature): string {
  const files = (f.adds?.files ?? []).filter((p) => !p.endsWith(".uid")).length;
  const settings = f.adds?.settings ?? [];
  const autoloads = settings.filter((s) => s.startsWith("autoload/")).map((s) => s.slice("autoload/".length));
  const plain = settings.length - autoloads.length;
  const parts: string[] = [];
  if (files) parts.push(`${files} ${files === 1 ? "file" : "files"}`);
  parts.push(...autoloads);
  if (plain) parts.push(`${plain} ${plain === 1 ? "setting" : "settings"}`);
  return parts.length ? `Adds: ${parts.join(" · ")}` : f.caption || f.summary || "";
}

/** Turn a feature on or off, following requires/conflicts. Returns the new set
 *  and a note per feature that changed as a consequence. */
export function toggleFeature(features: Feature[], on: Set<string>, id: string, value: boolean) {
  const next = new Set(on);
  const notes: Record<string, string> = {};
  const byId = new Map(features.map((f) => [f.id, f]));
  const name = (fid: string) => byId.get(fid)?.name ?? fid;
  if (value) {
    next.add(id);
    for (const req of byId.get(id)?.requires ?? []) {
      if (byId.get(req)?.available === false) {
        next.delete(id);
        notes[id] = `Turned off: it needs ${name(req)}.`;
        return { on: next, notes };
      }
      if (!next.has(req)) {
        next.add(req);
        notes[req] = `Turned on: ${name(id)} needs it.`;
      }
    }
    for (const f of features) {
      const clash = (byId.get(id)?.conflicts ?? []).includes(f.id) || (f.conflicts ?? []).includes(id);
      if (clash && next.has(f.id)) {
        next.delete(f.id);
        notes[f.id] = `Turned off: it doesn't work with ${name(id)}.`;
      }
    }
  } else {
    next.delete(id);
  }
  return { on: next, notes };
}

export const GROUPS: [string, string][] = [
  ["engine", "Engine"],
  ["3d", "3D"],
  ["2d", "2D"],
  ["audio", "Audio"],
];

export function toolGroup(t: Tool): string {
  if (t.group) return t.group;
  const first = (t.domains ?? "").split("/")[0];
  return first === "materials" ? "3d" : first || "engine";
}

/** "3 ready · 2 needs docker" for the chosen apps. */
export function readiness(tools: Tool[], chosen: Set<string>): string {
  const counts = new Map<string, number>();
  for (const t of tools) {
    if (!chosen.has(t.id)) continue;
    const label = (t.status_label || t.status || "").toLowerCase();
    if (label) counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  return [...counts].map(([l, n]) => `${n} ${l}`).join(" · ");
}

const UPPER = new Set(["ai", "mcp", "api", "gimp", "midi", "ui"]);
/** A connector's label: its display name, else the last path part, title-cased. */
export function connectorLabel(o: McpOption): string {
  const base = o.display_name || (o.label.split("/").pop() ?? o.label)
    .split(/[-_]/)
    .filter(Boolean)
    .map((w) => (UPPER.has(w.toLowerCase()) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)))
    .join(" ");
  const suffix = o.state === "chosen" ? " (recommended)" : o.state === "candidate" ? " (not reviewed)" : o.state === "alternative" ? " (community)" : "";
  return base + suffix;
}

/** Shell-like argument splitting: quotes keep spaces. null for an open quote. */
export function splitArgs(text: string): string[] | null {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  let any = false;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = null;
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      any = true;
    } else if (/\s/.test(ch)) {
      if (cur || any) out.push(cur);
      cur = "";
      any = false;
    } else cur += ch;
  }
  if (quote) return null;
  if (cur || any) out.push(cur);
  return out;
}

/** The footer summary: collapsed line and full text. */
export function summary(bp: Blueprint | undefined, features: Feature[], on: Set<string>) {
  if (!bp) return { short: "", long: "" };
  const chosen = features.filter((f) => on.has(f.id));
  const added = chosen.reduce((n, f) => n + (f.adds?.files ?? []).filter((p) => !p.endsWith(".uid")).length, 0);
  const files = (bp.files ?? 0) + added;
  const licences = [...new Set([bp.licence || "MIT", ...chosen.flatMap((f) => [f.licence, ...(f.external ?? []).map((e) => e.licence)])].filter((l): l is string => !!l))];
  const steam = on.has("steam");
  const head = files ? `${files} files` : bp.name;
  const short = `${head} · ${licences.join(", ")}${steam ? " · downloads GodotSteam" : ""} ›`;
  const start = bp.files ? (added ? `Starts from ${bp.name} and adds ${added} files` : `Creates ${files} files`) : `Starts from ${bp.name}`;
  const long = `${start} · ${licences.length > 1 ? "Licences" : "Licence"}: ${licences.join(", ")} · Network: ${steam ? "downloads GodotSteam" : "none"}`;
  return { short, long };
}

/** Five palette colours from reference images: k-means over 32x24 samples, dark to light. */
export async function paletteFrom(urls: string[]): Promise<string[]> {
  const pixels: [number, number, number][] = [];
  for (const url of urls) {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.src = url;
    try {
      await img.decode();
    } catch {
      continue;
    }
    const canvas = document.createElement("canvas");
    canvas.width = 32;
    canvas.height = 24;
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    ctx.drawImage(img, 0, 0, 32, 24);
    const data = ctx.getImageData(0, 0, 32, 24).data;
    for (let i = 0; i < data.length; i += 4) pixels.push([data[i], data[i + 1], data[i + 2]]);
  }
  if (!pixels.length) return [];
  let centres = Array.from({ length: 5 }, (_, k) => pixels[Math.floor(((k + 0.5) * pixels.length) / 5)]);
  for (let iter = 0; iter < 12; iter++) {
    const sums = centres.map(() => [0, 0, 0, 0]);
    for (const p of pixels) {
      let best = 0;
      let bd = Infinity;
      centres.forEach((c, i) => {
        const d = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2;
        if (d < bd) [bd, best] = [d, i];
      });
      sums[best][0] += p[0];
      sums[best][1] += p[1];
      sums[best][2] += p[2];
      sums[best][3]++;
    }
    centres = sums.map((s, i) => (s[3] ? [s[0] / s[3], s[1] / s[3], s[2] / s[3]] : centres[i])) as [number, number, number][];
  }
  const lum = (c: number[]) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  return centres
    .sort((a, b) => lum(a) - lum(b))
    .map((c) => "#" + c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join(""));
}
