// Chat context chips: what the user adds to a message (an asset, a part of one, a
// texture, a file or some of its lines, a change), resolved against the workspace
// listing to the source, part, owning tool and recipe the agent should work on.
// Pure functions only; the per-draft list lives in state.svelte.ts.
import { fileTitle, itemFor, partName, stripRole, type WorkspaceAsset } from "../lib/assetItems";
import type { Transaction } from "../lib/types";

export type ChipKind = "asset" | "part" | "texture" | "sound" | "material" | "file" | "scene" | "change";

export interface Chip {
  /** Unique in a draft: kind and what it points at. */
  key: string;
  kind: ChipKind;
  /** What the chip reads: "Alligator", "Belly albedo", "hud.gd". */
  label: string;
  /** The project file (relative, no res://). A change has none. */
  path?: string;
  /** Lines of a file (1-based, inclusive). */
  lines?: { from: number; to: number };
  /** A mesh part picked in the 3D preview: the object, or one material slot of it. */
  part?: { object: string; material?: string; slot?: number };
  /** A node of a scene, picked in the scene view: its path from the scene's root. */
  node?: string;
  /** A change: its transaction id and summary (with `lines`: a hunk of that change's diff). */
  tx?: string;
  summary?: string;
  /** A Timeline entry with no change record: its commit. */
  commit?: string;
  /** A mesh part as the registry knows it: `joinery parts --json`'s Part.target() dict,
   *  sent as is. Without it the part is named from the glTF (`named: "gltf"`). */
  registry?: Record<string, string>;
  named?: "registry" | "gltf";
  /** Picture: a project image to thumbnail, else an icon name. */
  image?: string;
  icon: string;
}

/** Where a chip resolves to (joinery-registry: resource → source → part → owning tool → recipe). */
export interface Resolved {
  resource: string;
  source: string;
  part: string;
  tool: string;
  recipe: string;
  origin: string;
}

const ext = (p: string) => (p.includes(".") ? p.slice(p.lastIndexOf(".") + 1).toLowerCase() : "");
const name = (p: string) => p.split("/").pop() ?? p;

/** The word under a chip's name. */
export function kindWord(c: Chip): string {
  if (c.node) return "node";
  if (c.kind === "file" && c.lines) return c.lines.from === c.lines.to ? `file:${c.lines.from}` : `file:${c.lines.from}–${c.lines.to}`;
  return c.kind;
}

/** A chip for a whole item (its source, e.g. art/sources/alligator.blend). */
export function assetChip(asset: WorkspaceAsset, picture?: string | null): Chip {
  return { key: `asset:${asset.path}`, kind: "asset", label: fileTitle(asset.path), path: asset.path, image: picture ?? undefined, icon: "cube" };
}

/** A chip for one file of an item: its model, a texture, a sound, a material. */
export function fileChip(path: string, owner?: string): Chip {
  const role = stripRole(path);
  const label = owner && owner !== path ? `${fileTitle(owner)} · ${role === "model" ? "Model" : partName(owner, path)}` : name(path);
  if (role === "texture") return { key: `texture:${path}`, kind: "texture", label, path, image: path, icon: "image" };
  if (role === "sound") return { key: `sound:${path}`, kind: "sound", label, path, icon: "sound" };
  if (role === "material") return { key: `material:${path}`, kind: "material", label, path, icon: "image" };
  if (role === "model") return { key: `part:${path}`, kind: "part", label, path, icon: "cube" };
  if (ext(path) === "tscn") return { key: `scene:${path}`, kind: "scene", label: name(path), path, icon: "viewport" };
  return { key: `file:${path}`, kind: "file", label: name(path), path, icon: "fileCode" };
}

/** A file pasted or dropped from outside the project (kept in .joinery/attachments): a
 *  plain file to the agent, never a texture or model of the game; a picture shows itself. */
export function attachmentChip(path: string): Chip {
  const picture = /\.(png|jpe?g|webp|gif)$/i.test(path);
  return { key: `file:${path}`, kind: "file", label: name(path), path, icon: picture ? "image" : "fileText", ...(picture ? { image: path } : {}) };
}

/** A node picked in the scene view: the scene's file and the node's path in it. */
export function nodeChip(scene: string, node: string, label: string): Chip {
  return { key: `node:${scene}#${node}`, kind: "scene", label, path: scene, node, icon: "target" };
}

/** Some lines of a file ("hud.gd:12-30"). */
export function linesChip(path: string, from: number, to: number): Chip {
  const [a, b] = from <= to ? [from, to] : [to, from];
  return { key: `file:${path}:${a}-${b}`, kind: "file", label: name(path), path, lines: { from: a, to: b }, icon: "fileCode" };
}

/** A hunk of a change's diff: the after-side lines of a file, with the change. */
export function hunkChip(path: string, from: number, to: number, tx: string): Chip {
  const c = linesChip(path, from, to);
  return { ...c, key: `hunk:${tx}:${path}:${c.lines!.from}-${c.lines!.to}`, tx };
}

/** A mesh part picked in the model viewer: an object, or a material slot of it. With the
 *  registry's own part (joinery parts), that is what's sent; else the glTF's names. */
export function meshPartChip(model: string, object: string, material?: string, slot?: number, registry?: Record<string, string>): Chip {
  const what = material ? `${object} · ${material}` : object;
  return {
    key: `part:${model}#${object}${material ? `/${material}` : ""}`,
    kind: "part",
    label: registry?.label || what,
    path: model,
    part: { object, material, slot },
    icon: "layers",
    ...(registry ? { registry, named: "registry" as const } : { named: "gltf" as const }),
  };
}

/** The registry part a pick names: by material (a material pick) or object, in `joinery
 *  parts --json`'s list. Names are the owning tool's own (the art bible's). */
export function findPart(parts: Record<string, string>[], object: string, material?: string): Record<string, string> | undefined {
  if (material) return parts.find((p) => p.part_kind === "material" && p.material === material && (!p.object || p.object === object)) ?? parts.find((p) => p.part_kind === "material" && p.material === material);
  return parts.find((p) => p.part_kind === "object" && p.object === object) ?? parts.find((p) => p.part_kind === "region" && p.object === object);
}

export function changeChip(tx: Pick<Transaction, "id" | "summary">): Chip {
  return { key: `change:${tx.id}`, kind: "change", label: tx.summary || tx.id.slice(0, 7), tx: tx.id, summary: tx.summary, icon: "commit" };
}

/** A Timeline entry that has no change record: its commit. */
export function commitChip(commit: string, subject: string): Chip {
  return { key: `commit:${commit}`, kind: "change", label: subject || commit.slice(0, 7), commit, summary: subject, icon: "commit" };
}

/** "art/x.glb", "res://art/x.glb", "game/hud.gd:12-30", "game/hud.gd:12": a chip, or null. */
export function chipFromRef(ref: string, assets: WorkspaceAsset[] = []): Chip | null {
  const m = /^(?:res:\/\/)?([^\s:]+?\.[A-Za-z0-9]+)(?::(\d+)(?:-(\d+))?)?$/.exec(ref.trim());
  if (!m) return null;
  const [, path, a, b] = m;
  if (a) return linesChip(path, Number(a), Number(b ?? a));
  const item = assets.find((x) => x.path === path && !x.part_of);
  if (item) return assetChip(item);
  const owner = itemFor(assets, path);
  return fileChip(path, owner?.path);
}

/** What the chip resolves to in the workspace listing: its item's source, the part, the
 *  owning tool and the recipe. The registry (joinery registry) is the authority; the
 *  listing carries the same fields for every listed asset. */
export function resolve(c: Chip, assets: WorkspaceAsset[]): Resolved | null {
  if (!c.path) return null;
  const own = assets.find((a) => a.path === c.path);
  const item = itemFor(assets, c.path) ?? own;
  const source = (item?.sources ?? [])[0] ?? (item && ext(item.path) !== "glb" ? item.path : "");
  const part = c.part ? (c.part.material ? `${c.part.object}/${c.part.material}` : c.part.object) : item && item.path !== c.path ? partName(item.path, c.path) : "";
  return {
    resource: c.path,
    source: source || (own?.sources ?? [])[0] || c.path,
    part,
    tool: own?.tool || item?.tool || "",
    recipe: own?.recipe || item?.recipe || "",
    origin: own?.origin || item?.origin || "",
  };
}

/** The addon's chip kinds (target_chip.gd KIND_ICONS / for_resource). */
const ADDON_KIND: Record<ChipKind, string> = { asset: "Object", part: "Object", texture: "Image", sound: "Audio", material: "Material", file: "Resource", scene: "Scene", change: "Change" };

/** The target as the prompt carries it: one flat string dict per chip in UiPrompt.targets,
 *  the shape the Godot addon's target chips send (target_chip.gd for_resource / for_part,
 *  joinery/parts.py Part.target). The host flattens every value to a string and shows the
 *  dicts to the agent verbatim under "Selection:" (bridge/provider_process.py turn_part).
 *  `lines` and `transaction_id` are new keys: the addon had no line or change chips. */
export function toTarget(c: Chip, assets: WorkspaceAsset[]): Record<string, string> {
  // The registry's own part chip, as target_chip.gd for_part sends it.
  if (c.registry) {
    const owner = c.registry.owner ?? "";
    return { ...c.registry, tool: owner ? owner.charAt(0).toUpperCase() + owner.slice(1) : "" };
  }
  if (c.commit) return { id: `commit:${c.commit}`, label: c.label, kind: "Change", commit: c.commit };
  const r = resolve(c, assets);
  const res = c.path ? `res://${c.path}` : "";
  const out: Record<string, string> = { id: c.tx ? `change:${c.tx}` : res, label: c.label, kind: ADDON_KIND[c.kind] };
  if (res) out.resource = res;
  if (r?.source) out.source = `res://${r.source}`;
  if (c.lines) {
    out.lines = `${c.lines.from}-${c.lines.to}`;
    out.id = `${res}:${out.lines}`;
  }
  if (c.node) {
    // A node of the scene, by its path from the scene's root (new: the addon picked nodes in its own tree).
    out.node = c.node;
    out.id = `${res}#node=${c.node}`;
  }
  if (c.part) {
    // A mesh part (part_pick.gd part_for): the object, or one material of it.
    out.part_kind = c.part.material ? "material" : "object";
    out.object = c.part.object;
    if (c.part.material) out.material = c.part.material;
    if (c.part.slot !== undefined) out.slot = String(c.part.slot);
    out.id = `${res}#object=${c.part.object}${c.part.material ? `&material=${c.part.material}` : ""}`;
  }
  if (r?.tool) {
    out.owner = r.tool;
    out.tool = r.tool.charAt(0).toUpperCase() + r.tool.slice(1);
  }
  if (r?.recipe) out.recipe = `res://${r.recipe}`;
  if (c.tx) out.transaction_id = c.tx;
  return out;
}

/** The chip's line in the request text, after "Context:". */
export function contextLine(c: Chip): string {
  if (c.commit) return `- Commit ${c.commit.slice(0, 7)}: ${c.summary ?? c.label}`;
  if (c.kind === "change") return `- Change ${(c.tx ?? "").slice(0, 7)}: ${c.summary ?? c.label}`;
  const where = c.lines ? `${c.path}:${c.lines.from}${c.lines.to !== c.lines.from ? `-${c.lines.to}` : ""}` : (c.path ?? "");
  if (c.node) return `- ${where} › node ${c.node}`;
  if (c.part) return `- ${where} › ${c.part.material ? `${c.part.object}/${c.part.material}` : c.part.object}`;
  return c.tx ? `- ${where} (in change ${c.tx.slice(0, 7)})` : `- ${where}`;
}
