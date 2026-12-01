// Spike: read a Godot 4 text scene (.tscn) into a plain tree the browser can draw,
// follow instanced scenes, and say what kind of scene it is. Not product code.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// --- values ---------------------------------------------------------------------------------

/** One Godot variant from its text form: numbers, strings, Vector3(...), ExtResource("id"), arrays, dictionaries. */
export function parseValue(text) {
  let i = 0;
  const ws = () => { while (i < text.length && /\s/.test(text[i])) i++; };
  const string = () => {
    let out = "";
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\") { i++; out += text[i] === "n" ? "\n" : text[i]; } else out += text[i];
      i++;
    }
    i++;
    return out;
  };
  const value = () => {
    ws();
    const c = text[i];
    if (c === '"') return string();
    if (c === "&" || c === "^") { i++; return string(); }
    if (c === "[") {
      i++; const items = [];
      for (;;) { ws(); if (text[i] === "]") { i++; break; } items.push(value()); ws(); if (text[i] === ",") i++; }
      return items;
    }
    if (c === "{") {
      i++; const map = {};
      for (;;) { ws(); if (text[i] === "}") { i++; break; } const k = value(); ws(); i++; map[String(k)] = value(); ws(); if (text[i] === ",") i++; }
      return map;
    }
    const start = i;
    while (i < text.length && /[A-Za-z0-9_.+\-]/.test(text[i])) i++;
    const word = text.slice(start, i);
    ws();
    if (text[i] === "(") {
      i++; const args = [];
      for (;;) { ws(); if (text[i] === ")") { i++; break; } args.push(value()); ws(); if (text[i] === ",") i++; }
      return { t: word, a: args };
    }
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    const n = Number(word);
    return Number.isNaN(n) ? word : n;
  };
  try { return value(); } catch { return text; }
}

// --- sections -------------------------------------------------------------------------------

function attributes(header) {
  const out = {};
  const re = /([a-z_]+)=("(?:[^"\\]|\\.)*"|[A-Za-z]+\("[^"]*"\)|\[[^\]]*\]|[^\s\]]+)/g;
  let m;
  while ((m = re.exec(header))) out[m[1]] = parseValue(m[2]);
  return out;
}

/** The sections of a .tscn or .tres: [{tag, attrs, props}], properties still as parsed values. */
export function sections(source) {
  const out = [];
  let current = null;
  let key = null, buffer = "", depth = 0, inString = false;
  const flush = () => { if (key !== null && current) current.props[key] = parseValue(buffer); key = null; buffer = ""; depth = 0; };
  const scan = (line) => {
    for (let j = 0; j < line.length; j++) {
      const c = line[j];
      if (inString) { if (c === "\\") j++; else if (c === '"') inString = false; continue; }
      if (c === '"') inString = true;
      else if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth--;
    }
  };
  for (const line of source.split("\n")) {
    if (key !== null) {
      buffer += "\n" + line; scan(line);
      if (depth <= 0 && !inString) flush();
      continue;
    }
    if (line.startsWith("[") && !inString) {
      const m = /^\[([a-z_]+)\s*(.*)\]\s*$/.exec(line);
      if (m) { current = { tag: m[1], attrs: attributes(m[2]), props: {} }; out.push(current); continue; }
    }
    const eq = line.indexOf(" = ");
    if (eq > 0 && current) {
      key = line.slice(0, eq); buffer = line.slice(eq + 3); scan(buffer);
      if (depth <= 0 && !inString) flush();
    }
  }
  return out;
}

// --- one scene file ---------------------------------------------------------------------------

const resPath = (p) => (typeof p === "string" ? p.replace(/^res:\/\//, "") : "");

export class Project {
  constructor(root) { this.root = root; this.files = new Map(); this.scripts = new Map(); }

  read(rel) { const p = join(this.root, rel); return existsSync(p) ? readFileSync(p, "utf8") : null; }

  /** A parsed .tscn: its external and sub resources by id, and its node sections in order. */
  file(rel) {
    if (this.files.has(rel)) return this.files.get(rel);
    const source = this.read(rel);
    if (source === null) { this.files.set(rel, null); return null; }
    const parsed = { rel, ext: {}, sub: {}, nodes: [], bytes: source.length };
    for (const s of sections(source)) {
      if (s.tag === "ext_resource") parsed.ext[s.attrs.id] = { type: s.attrs.type, path: resPath(s.attrs.path) };
      else if (s.tag === "sub_resource") parsed.sub[s.attrs.id] = { type: s.attrs.type, props: s.props };
      else if (s.tag === "node") parsed.nodes.push(s);
    }
    this.files.set(rel, parsed);
    return parsed;
  }

  /** What a script does that changes the picture: "builds" (adds nodes, meshes or draws), "tweaks", or "". */
  script(rel) {
    if (this.scripts.has(rel)) return this.scripts.get(rel);
    const source = this.read(rel) ?? "";
    let verdict = "";
    if (/\badd_child\(|\.instantiate\(|MeshInstance3D\.new\(|ArrayMesh\.new\(|ImmediateMesh|SurfaceTool|MultiMesh\.new\(|func _draw\(|draw_(rect|line|circle|texture|polygon|string)\(/.test(source)) verdict = "builds";
    else if (/material_override|set_surface_override_material|\.visible\s*=|\.mesh\s*=|albedo_color|\.texture\s*=|\.modulate\s*=/.test(source)) verdict = "tweaks";
    this.scripts.set(rel, verdict);
    return verdict;
  }

  /** Follow references so a value holds the resource itself: {res:"ext",type,path} or {res:"sub",type,props}. */
  resolve(file, v, depth = 0) {
    if (v && typeof v === "object" && !Array.isArray(v) && v.t === "ExtResource") {
      const e = file.ext[v.a[0]];
      if (!e) return null;
      if (e.type !== "PackedScene" && e.path.endsWith(".tres") && depth < 4) {
        const inner = this.file(e.path);
        const main = inner && sections(this.read(e.path)).find((s) => s.tag === "resource");
        const head = inner && /^\[gd_resource type="([^"]+)"/.exec(this.read(e.path));
        if (main && head) return { res: "sub", type: head[1], path: e.path, props: this.resolveProps(inner, main.props, depth + 1) };
      }
      return { res: "ext", type: e.type, path: e.path };
    }
    if (v && typeof v === "object" && !Array.isArray(v) && v.t === "SubResource") {
      const s = file.sub[v.a[0]];
      return s && depth < 6 ? { res: "sub", type: s.type, props: this.resolveProps(file, s.props, depth + 1) } : null;
    }
    return v;
  }

  resolveProps(file, props, depth = 0) {
    const out = {};
    for (const [k, v] of Object.entries(props)) out[k] = this.resolve(file, v, depth);
    return out;
  }

  /**
   * The whole tree of a scene with instanced scenes expanded in place.
   * Each node: {name, type, props, children, scene?, model?, script?, inherited?, overridden?}
   */
  expand(rel, stack = []) {
    const file = this.file(rel);
    if (!file || stack.includes(rel) || stack.length > 12) return null;
    let root = null;
    const find = (path) => {
      if (path === ".") return root;
      let at = root;
      for (const part of String(path).split("/")) { at = at?.children.find((c) => c.name === part); if (!at) return null; }
      return at;
    };
    for (const section of file.nodes) {
      const a = section.attrs;
      const props = this.resolveProps(file, section.props);
      let node = null;
      const instance = a.instance && typeof a.instance === "object" ? file.ext[a.instance.a[0]] : null;
      if (instance) {
        if (instance.path.endsWith(".tscn")) {
          node = this.expand(instance.path, [...stack, rel]) ?? { type: "MissingScene", props: {}, children: [] };
          node.scene = instance.path;
        } else {
          node = { type: "Model", model: instance.path, props: {}, children: [] };
        }
        node.name = a.name;
        Object.assign(node.props, props);
      } else if (!a.type) {
        // No type and no instance: a change to a node that an instanced or inherited scene brought.
        const target = find(a.parent === undefined ? "." : a.parent === "." ? a.name : `${a.parent}/${a.name}`);
        if (target) { Object.assign(target.props, props); target.overridden = true; }
        else if (root) (root.unresolved ??= []).push(`${a.parent}/${a.name}`);
        continue;
      } else {
        node = { name: a.name, type: a.type, props, children: [] };
      }
      const script = props.script;
      if (script && script.res === "ext") node.script = script.path;
      if (a.parent === undefined) {
        if (instance) node.inherited = instance.path;
        root = node;
      } else {
        const parent = find(a.parent);
        if (parent) parent.children.push(node);
        else if (root) (root.unresolved ??= []).push(`${a.parent}/${a.name}`);
      }
    }
    return root;
  }
}

// --- what kind of scene, and how much of it can be drawn without Godot -----------------------

const UI = new Set(["Control", "Container", "Panel", "PanelContainer", "Label", "Button", "ColorRect", "TextureRect", "NinePatchRect", "VBoxContainer", "HBoxContainer", "GridContainer", "MarginContainer", "CenterContainer", "ScrollContainer", "RichTextLabel", "LineEdit", "TextEdit", "TabContainer", "ProgressBar", "HSlider", "VSlider", "CheckBox", "CheckButton", "OptionButton", "TextureButton", "SubViewportContainer", "AspectRatioContainer", "FlowContainer", "HSeparator", "VSeparator", "ItemList", "Tree"]);
const TWO = new Set(["TileMap", "TileMapLayer", "ParallaxBackground", "ParallaxLayer", "Parallax2D", "CanvasModulate"]);
export const dimension = (type) => (type.endsWith("3D") || type === "WorldEnvironment" || type === "Model" || type === "GridMap" ? "3d" : type.endsWith("2D") || TWO.has(type) ? "2d" : UI.has(type) ? "ui" : "");

const DRAWN_3D = new Set(["MeshInstance3D", "CSGBox3D", "CSGCylinder3D", "CSGSphere3D", "Model"]);
const NOT_DRAWN = new Set(["Node3D", "Node", "Marker3D", "StaticBody3D", "CharacterBody3D", "RigidBody3D", "AnimatableBody3D", "Area3D", "CollisionShape3D", "CollisionPolygon3D", "RayCast3D", "ShapeCast3D", "AudioStreamPlayer3D", "AudioStreamPlayer", "Timer", "AnimationPlayer", "AnimationTree", "NavigationRegion3D", "Camera3D", "DirectionalLight3D", "OmniLight3D", "SpotLight3D", "WorldEnvironment", "ReflectionProbe", "VisibleOnScreenNotifier3D", "RemoteTransform3D", "Skeleton3D", "BoneAttachment3D", "CanvasLayer", "Node2D"]);
const PRIMITIVES = new Set(["BoxMesh", "SphereMesh", "CylinderMesh", "CapsuleMesh", "PlaneMesh", "QuadMesh", "PrismMesh", "TorusMesh"]);

/** Walk a tree: counts, the things three.js can't draw as Godot does, and the scripts that build content. */
export function assess(project, root) {
  const out = { nodes: 0, drawable: 0, kinds: { "3d": 0, "2d": 0, ui: 0 }, models: new Set(), scenes: new Set(), gaps: {}, builders: [], tweakers: [], scripts: 0 };
  const gap = (why) => { out.gaps[why] = (out.gaps[why] ?? 0) + 1; };
  const walk = (node, hidden) => {
    out.nodes++;
    const d = dimension(node.type);
    if (d) out.kinds[d]++;
    const invisible = hidden || node.props.visible === false;
    if (node.scene) out.scenes.add(node.scene);
    if (node.script) {
      out.scripts++;
      const verdict = project.script(node.script);
      if (verdict === "builds") out.builders.push(node.script);
      else if (verdict === "tweaks") out.tweakers.push(node.script);
    }
    if (node.type === "Model") { out.models.add(node.model); if (!invisible) out.drawable++; }
    else if (DRAWN_3D.has(node.type)) {
      if (!invisible) out.drawable++;
      const mesh = node.props.mesh;
      if (node.type === "MeshInstance3D") {
        if (!mesh) gap("mesh set by script");
        else if (mesh.res === "sub" && !PRIMITIVES.has(mesh.type)) gap(`mesh: ${mesh.type}`);
        else if (mesh.res === "ext" && !/\.(obj)$/.test(mesh.path)) gap(`mesh file: ${mesh.path.split(".").pop()}`);
      }
      if (node.props.operation) gap("CSG subtract/intersect");
      for (const [k, v] of Object.entries(node.props)) {
        if (/material/.test(k) && v && v.type === "ShaderMaterial") gap("shader material");
      }
      if (mesh && mesh.res === "sub" && mesh.props.material && mesh.props.material.type === "ShaderMaterial") gap("shader material");
    } else if (d === "ui") { if (!invisible) { out.drawable++; gap("UI layout, theme and fonts"); } }
    else if (d === "2d") {
      if (node.type === "Sprite2D" || node.type === "Polygon2D") { if (!invisible) out.drawable++; }
      else if (node.type !== "Node2D" && !/Collision|Area|Body|Marker|Camera|Audio|RayCast|Path|Timer/.test(node.type)) { if (!invisible) out.drawable++; gap(`2D: ${node.type}`); }
    } else if (!NOT_DRAWN.has(node.type)) {
      if (!invisible) gap(node.type);
    }
    if (node.overridden && node.type === "Model") gap("override inside a model");
    for (const child of node.children) walk(child, invisible);
  };
  walk(root, false);
  for (const lost of root.unresolved ?? []) if (lost) gap("change to a node inside a model");
  return out;
}

/** "level" | "object" | "ui" | "2d" | "empty": what the view should call the scene and how to frame it. */
export function kindOf(root, facts, usedBy) {
  const d = dimension(root.type) || (facts.kinds["3d"] >= facts.kinds.ui && facts.kinds["3d"] >= facts.kinds["2d"] && facts.kinds["3d"] > 0 ? "3d" : facts.kinds["2d"] > facts.kinds.ui ? "2d" : facts.kinds.ui > 0 ? "ui" : "3d");
  if (d !== "3d") return d;
  let world = false;
  const walk = (n) => { if (n.type === "WorldEnvironment" || n.type === "DirectionalLight3D") world = true; n.children.forEach(walk); };
  walk(root);
  // A level brings its own world (sky or sun) or places many other scenes and nobody places it.
  if (world || (facts.scenes.size >= 4 && usedBy === 0)) return "level";
  return "object";
}
