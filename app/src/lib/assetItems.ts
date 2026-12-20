// Assets as items, not files: the `joinery workspace` listing already says which
// files belong together (an item is a top-level asset with no `part_of`; its
// `parts` are the game model, textures, sounds it makes). This ports the Godot
// addon's grouping (godot_addon/joinery: tool_workspace.gd _top_level/_kind_of/
// _matches_tool, asset_groups.gd plan/matches/chips_for, asset_wording.gd
// readable/file_title/is_copy, parts_panel.gd _files/_file_name) and reads the
// user's categories and tags (design/asset_categories.toml, design/asset_tags.toml)
// the way asset_categories.gd and asset_tags.gd do. Nothing here writes a file.
import type { Asset } from "./types";

/** A workspace row with the fields the grouping reads (joinery workspace, 0.8.2+). */
export interface WorkspaceAsset extends Asset {
  parts?: string[];
  folder?: string[];
  family?: string;
  tags?: string[];
  kit?: { label?: string };
  pending?: string;
}

export type ItemKind = "concept" | "model" | "sound" | "image" | "material" | "scene" | "other";

/** Group titles in the addon's order (tool_workspace.gd SECTIONS), with Concept art. */
export const SECTIONS: [ItemKind, string][] = [
  ["concept", "Concept art"],
  ["model", "Models"],
  ["sound", "Sounds"],
  ["image", "Images"],
  ["material", "Materials"],
  ["scene", "Scenes"],
  ["other", "Other files"],
];
/** Automatic tags that say what an asset is; shown as a chip on its card. */
export const KIND_TAGS = ["character", "cosmetic", "plant", "critter", "tool", "decor", "prop"];

const IMAGES = ["png", "jpg", "jpeg", "webp", "bmp", "tga", "svg"];
const SOUNDS = ["wav", "ogg", "mp3", "flac", "aif", "aiff"];
const MODELS = ["glb", "gltf"];
const ACRONYM_WORDS = new Set(["ao", "crt", "fx", "gui", "hdr", "hud", "id", "lcd", "led", "lod", "npc", "orm", "pbr", "rgb", "sfx", "tv", "ui", "uv", "vfx"]);
const FOLDER_ACRONYMS: Record<string, string> = { sfx: "SFX", vfx: "VFX", ui: "UI", fx: "FX", hud: "HUD" };

const ext = (path: string) => (path.includes(".") ? path.slice(path.lastIndexOf(".") + 1).toLowerCase() : "");
const base = (path: string) => {
  const file = path.slice(path.lastIndexOf("/") + 1);
  const dot = file.lastIndexOf(".");
  return dot > 0 ? file.slice(0, dot) : file;
};

/** "aged_grey_trim" and "AgedGreyTrim" read "Aged grey trim"; "crt-station" reads "CRT station". */
export function readable(name: string): string {
  let copy = "";
  const found = /\.\d{3}$/.exec(name);
  if (found) {
    copy = found[0];
    name = name.slice(0, found.index);
  }
  const spaced = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2");
  const words = spaced.replace(/[_\-.]/g, " ").split(" ").filter(Boolean).map((word, i) => {
    if (ACRONYM_WORDS.has(word.toLowerCase())) word = word.toUpperCase();
    else if (word.slice(1) === word.slice(1).toLowerCase()) word = word.toLowerCase();
    return i === 0 ? word.charAt(0).toUpperCase() + word.slice(1) : word;
  });
  const text = words.join(" ");
  return (text || name) + copy;
}

/** "crt_station.blend" reads "CRT station". */
export const fileTitle = (path: string) => readable(base(path));

/** "kits" reads "Kits", "sfx" reads "SFX", "night_props" reads "Night props". */
export function folderTitle(name: string): string {
  const known = FOLDER_ACRONYMS[name.toLowerCase()];
  if (known) return known;
  const spaced = name.replace(/[_-]/g, " ").trim();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** A numbered copy ("albedo_001.png") of another file in `paths`. */
export function isCopy(path: string, paths: string[]): boolean {
  const found = /^(.*)[._ ]\d{3}$/.exec(base(path));
  if (!found) return false;
  const original = `${found[1]}.${ext(path)}`;
  return paths.some((p) => p.slice(p.lastIndexOf("/") + 1) === original);
}

const CONCEPT_DIR = /(^|\/)(concept|concepts|concept_art|concept-art|references?)\//i;
const CONCEPT_NAME = /(^|[/_-])(concept|ref|turnaround|sheet)(\.[^.]+)?$/i;

/** The asset's kind from the listing, else from its extension (tool_workspace.gd _kind_of). */
export function kindOfAsset(asset: { kind?: string; path: string; generated_by?: string }): ItemKind {
  const kind = asset.kind ?? "";
  if (SECTIONS.some(([k]) => k === kind)) return kind as ItemKind;
  const e = ext(asset.path);
  if (["blend", ...MODELS].includes(e)) return "model";
  if (["tscn", "scn"].includes(e)) return "scene";
  if (IMAGES.includes(e) || ["kra", "ora"].includes(e)) {
    if (CONCEPT_DIR.test(asset.path) || CONCEPT_NAME.test(asset.path)) return "concept";
    return "image";
  }
  if (SOUNDS.includes(e) || ["scd", "sc"].includes(e)) return "sound";
  return e === "ptex" ? "material" : "other";
}

export type PartRole = "source" | "model" | "texture" | "sound" | "recipe" | "file";

export interface Part {
  path: string;
  role: PartRole;
  /** "Model", "Belly albedo", "Tool steps" (the recipe: "recipe" stays out of primary UI). */
  label: string;
}

export interface Item {
  /** The item's own path (its source: a .blend, .kra, .scd), the key for categories and tags. */
  path: string;
  asset: WorkspaceAsset;
  kind: ItemKind;
  title: string;
  /** The file a click shows first: its game model, texture or sound. */
  main: string;
  /** The card's picture: a model to render, an image, or nothing (a glyph). */
  picture: { model: string | null; image: string | null };
  parts: Part[];
  tags: string[];
}

/** The item's own files besides its source, without numbered copies (parts_panel.gd _files). */
function files(asset: WorkspaceAsset): string[] {
  const parts = asset.parts ?? [];
  return parts.filter((p) => !isCopy(p, parts));
}

/** A part's name with the item's name taken off ("alligator_belly_albedo" in alligator reads "Belly albedo"). */
export function partName(owner: string, part: string): string {
  const b = base(owner);
  const name = base(part);
  const trimmed = name.startsWith(b) ? name.slice(b.length).replace(/^[_\-. ]+/, "") : name;
  return readable(trimmed || name);
}

/** Every part of an item, in the parts panel's order: source, model, other files, textures, recipe. */
export function partsOf(asset: WorkspaceAsset): Part[] {
  const out: Part[] = [{ path: asset.path, role: "source", label: "Source" }];
  const textures: Part[] = [];
  for (const p of files(asset)) {
    const e = ext(p);
    if (MODELS.includes(e)) out.push({ path: p, role: "model", label: "Model" });
    else if (IMAGES.includes(e)) textures.push({ path: p, role: "texture", label: partName(asset.path, p) });
    else if (SOUNDS.includes(e)) out.push({ path: p, role: "sound", label: partName(asset.path, p) });
    else out.push({ path: p, role: "file", label: partName(asset.path, p) });
  }
  out.push(...textures);
  if (asset.recipe) out.push({ path: asset.recipe, role: "recipe", label: "Tool steps" });
  return out;
}

const MATERIALS = ["tres", "material"];
/** Godot scenes, scripts and shaders: shown as code. */
const CODE = ["tscn", "gd", "gdshader", "shader", "cs"];

export type StripRole = "model" | "texture" | "sound" | "material" | "code";

export interface StripPart {
  path: string;
  role: StripRole;
  label: string;
}

/** What a file shows as in the preview's strip, or null when nothing renders it here
 *  (a .blend, .kra, .ptex, .scd: a source, opened in its own tool). */
export function stripRole(path: string): StripRole | null {
  const e = ext(path);
  if (MODELS.includes(e)) return "model";
  if (IMAGES.includes(e)) return "texture";
  if (SOUNDS.includes(e)) return "sound";
  if (MATERIALS.includes(e)) return "material";
  if (CODE.includes(e)) return "code";
  return null;
}

/** The parts the preview's strip shows: only files that render something there, in the
 *  parts panel's order (model, sounds, materials, code, then textures). The recipe and
 *  the sources stay out (the details card names them). */
export function stripOf(asset: WorkspaceAsset): StripPart[] {
  const own = stripRole(asset.path) ? [asset.path] : [];
  const lead: StripPart[] = [];
  const textures: StripPart[] = [];
  for (const p of [...own, ...files(asset)]) {
    const role = stripRole(p);
    if (!role || lead.some((x) => x.path === p) || textures.some((x) => x.path === p)) continue;
    const label = role === "model" ? "Model" : partName(asset.path, p);
    (role === "texture" ? textures : lead).push({ path: p, role, label });
  }
  const order: StripRole[] = ["model", "sound", "material", "code"];
  lead.sort((a, b) => order.indexOf(a.role) - order.indexOf(b.role));
  return [...lead, ...textures];
}

/** The strip's first pick: the model when there is one, else the first part. */
export const defaultPart = (strip: StripPart[]): StripPart | undefined => strip.find((p) => p.role === "model") ?? strip[0];

/** The item's sources that don't preview here: the item's own file and its listed sources. */
export function sourcesOf(asset: WorkspaceAsset): string[] {
  const out: string[] = [];
  for (const p of [asset.path, ...(asset.sources ?? []), ...files(asset)]) {
    if (!stripRole(p) && !out.includes(p) && p !== asset.recipe) out.push(p);
  }
  return out;
}

function makeItem(asset: WorkspaceAsset, userTags: Record<string, string[]>): Item {
  const kind = kindOfAsset(asset);
  const parts = partsOf(asset);
  const own = (role: PartRole) => parts.find((p) => p.role === role)?.path ?? null;
  const self = (list: string[]) => (list.includes(ext(asset.path)) ? asset.path : null);
  const model = self(MODELS) ?? own("model");
  const image = self(IMAGES) ?? asset.previews?.[0] ?? own("texture");
  const sound = self(SOUNDS) ?? own("sound");
  const main = (kind === "model" ? model : kind === "sound" ? sound : kind === "image" || kind === "material" ? image : null) ?? model ?? image ?? sound ?? asset.path;
  const tags = [...new Set([...(asset.tags ?? []), ...(userTags[asset.path] ?? [])])];
  return { path: asset.path, asset, kind, title: fileTitle(asset.path), main, picture: { model, image }, parts, tags };
}

/** One item per top-level asset; a part whose owner isn't listed stands on its own. */
export function itemsOf(assets: WorkspaceAsset[], userTags: Record<string, string[]> = {}): Item[] {
  const listed = new Set(assets.map((a) => a.path));
  return assets.filter((a) => !a.part_of || !listed.has(a.part_of)).map((a) => makeItem(a, userTags));
}

/** The item a file belongs to: the item itself, its owner, or the item listing it as a part. */
export function itemFor(assets: WorkspaceAsset[], path: string): WorkspaceAsset | null {
  const own = assets.find((a) => a.path === path);
  if (own?.part_of) return assets.find((a) => a.path === own.part_of) ?? own;
  if (own) return own;
  return assets.find((a) => !a.part_of && (a.parts ?? []).includes(path)) ?? null;
}

/** The tool filter's rows (tool_workspace.gd _matches_tool): "" every app, an app id, imports, unassigned. */
export function matchesTool(asset: WorkspaceAsset, tool: string): boolean {
  if (tool === "__imports") return asset.origin === "human-import";
  if (tool === "__unassigned") return !asset.tool && asset.origin !== "human-import";
  return !tool || asset.tool === tool;
}

/** Whether an item passes the search (asset_groups.gd matches): every tag:word names one of its
 *  tags; the rest is in its name, a part's name, or starts a tag. */
export function matches(item: Item, query: string): boolean {
  const words: string[] = [];
  for (const word of query.toLowerCase().split(" ").filter(Boolean)) {
    if (word.startsWith("tag:")) {
      const wanted = word.slice(4);
      if (wanted && !item.tags.includes(wanted)) return false;
    } else words.push(word);
  }
  const rest = words.join(" ");
  if (!rest || item.title.toLowerCase().includes(rest)) return true;
  if ((item.asset.parts ?? []).some((p) => fileTitle(p).toLowerCase().includes(rest))) return true;
  return item.tags.some((t) => t.startsWith(rest));
}

/** The chips on an item's card: its kind tag, then the user's own tags (asset_groups.gd chips_for). */
export function chipsFor(item: Item, userTags: Record<string, string[]>): string[] {
  const chips: string[] = [];
  const kindTag = (item.asset.tags ?? []).find((t) => KIND_TAGS.includes(t));
  if (kindTag) chips.push(kindTag);
  for (const t of userTags[item.path] ?? []) if (!chips.includes(t)) chips.push(t);
  return chips;
}

export interface Plan {
  rows: Item[];
  groups: { title: string; key: string; plan: Plan }[];
}

const byTitle = (a: Item, b: Item) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" });

/** Sub-groups of one group's members (asset_groups.gd plan): by the folders they sit in, one level
 *  per folder, then by a family two or more of the rest share, unless that family is all of them.
 *  A level with one folder and nothing else is skipped. */
export function plan(members: Item[], key: string, level = 0): Plan {
  const rows: Item[] = [];
  const folders = new Map<string, Item[]>();
  for (const item of members) {
    const folder = item.asset.folder ?? [];
    if (folder.length > level) {
      const name = String(folder[level]);
      folders.set(name, [...(folders.get(name) ?? []), item]);
    } else rows.push(item);
  }
  const groups: Plan["groups"] = [];
  for (const [name, inside] of folders) {
    const inner = `${key}/${name}`;
    groups.push({ title: folderTitle(name), key: inner, plan: plan(inside, inner, level + 1) });
  }
  const counts = new Map<string, number>();
  for (const item of rows) {
    const family = item.asset.family ?? "";
    if (family) counts.set(family, (counts.get(family) ?? 0) + 1);
  }
  const loose: Item[] = [];
  const families = new Map<string, Item[]>();
  for (const item of rows) {
    const family = item.asset.family ?? "";
    const shared = counts.get(family) ?? 0;
    if (!family || shared < 2 || shared === members.length) {
      loose.push(item);
      continue;
    }
    families.set(family, [...(families.get(family) ?? []), item]);
  }
  for (const [family, together] of families) {
    groups.push({ title: folderTitle(family), key: `${key}/~${family}`, plan: { rows: together.sort(byTitle), groups: [] } });
  }
  // A family never holds every asset there, so a lone group here is a folder.
  if (!loose.length && groups.length === 1) return groups[0].plan;
  groups.sort((a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: "base" }));
  loose.sort(byTitle);
  return { rows: loose, groups };
}

export interface Group {
  key: string;
  title: string;
  /** The user's own category (not a kind's group). */
  mine: boolean;
  members: Item[];
}

/** The top-level groups (asset_groups.gd fill): the user's categories first, in their order, then
 *  one per kind for every item in no category. Empty categories stay unless something is hidden. */
export function groupsOf(found: Item[], categories: Category[], filtered: boolean): Group[] {
  const placed = new Set<string>();
  const out: Group[] = [];
  for (const c of categories) {
    const members = found.filter((i) => c.assets.includes(i.path));
    members.forEach((i) => placed.add(i.path));
    if (members.length || !filtered) out.push({ key: `category:${c.name}`, title: c.name, mine: true, members: members.sort(byTitle) });
  }
  for (const [kind, title] of SECTIONS) {
    const members = found.filter((i) => !placed.has(i.path) && i.kind === kind);
    if (members.length) out.push({ key: `kind:${kind}`, title, mine: false, members });
  }
  return out;
}

export interface Category {
  name: string;
  assets: string[];
}

const unquote = (s: string) => s.replace(/\\"/g, '"').replace(/\\\\/g, "\\");

/** design/asset_categories.toml: one [[category]] table per category (asset_categories.gd parse). */
export function parseCategories(text: string): Category[] {
  const raw: Category[] = [];
  let current: Category | null = null;
  let inAssets = false;
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    // A table header; inside an assets array a "[" line is only that array's own bracket.
    if (!inAssets && t.startsWith("[")) {
      current = /^\[\[\s*category\s*\]\]$/.test(t) ? { name: "", assets: [] } : null;
      if (current) raw.push(current);
      continue;
    }
    if (!current) continue;
    const name = /^name\s*=\s*"((?:[^"\\]|\\.)*)"/.exec(t);
    if (name) {
      current.name = unquote(name[1]).trim();
      continue;
    }
    if (/^assets\s*=/.test(t)) inAssets = true;
    if (inAssets) {
      for (const m of t.matchAll(/"((?:[^"\\]|\\.)*)"/g)) current.assets.push(unquote(m[1]).trim().replace(/^res:\/\//, ""));
      if (t.includes("]")) inAssets = false;
    }
  }
  // Merged by name; an asset is in one category at most.
  const merged: Category[] = [];
  const placed = new Set<string>();
  for (const c of raw) {
    if (!c.name) continue;
    let into = merged.find((m) => m.name === c.name);
    if (!into) merged.push((into = { name: c.name, assets: [] }));
    for (const a of c.assets) {
      if (a && !placed.has(a)) {
        placed.add(a);
        into.assets.push(a);
      }
    }
    into.assets.sort();
  }
  return merged;
}

/** design/asset_tags.toml: `"res://path" = ["tag", ...]` lines under [tags] (asset_tags.gd parse). */
export function parseTags(text: string): Record<string, string[]> {
  const found: Record<string, string[]> = {};
  for (const line of text.split("\n")) {
    const m = /^\s*"((?:[^"\\]|\\.)*)"\s*=\s*\[(.*)\]/.exec(line);
    if (!m) continue;
    const asset = unquote(m[1]).replace(/^res:\/\//, "");
    const values: string[] = [];
    for (const v of m[2].matchAll(/"((?:[^"\\]|\\.)*)"/g)) {
      const tag = unquote(v[1]).trim().toLowerCase().split(/\s+/).join("-").replace(/[^a-z0-9_-]/g, "").slice(0, 30);
      if (tag && !values.includes(tag)) values.push(tag);
    }
    values.sort();
    if (asset && values.length) found[asset] = values;
  }
  return found;
}
