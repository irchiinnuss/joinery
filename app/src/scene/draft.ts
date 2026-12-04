// The draft view's reader: a Godot text scene as a plain tree three.js can draw, with
// placed scenes followed. Used only where Joinery's Godot editor isn't installed and
// Godot can't draw the scene hidden (SceneDraft.svelte). It reads what the files hold:
// models, primitive meshes, CSG shapes, lights and plain materials. What scripts build,
// shaders, particles, UI layout and anything Godot changes on import are not in it.

export type Value = number | string | boolean | null | Value[] | { [key: string]: Value } | Call;
export interface Call { t: string; a: Value[] }
export interface Res { res: "ext" | "sub"; type: string; path?: string; props?: Record<string, Value | Res> }
export interface DraftNode {
  name: string;
  type: string;
  props: Record<string, Value | Res>;
  children: DraftNode[];
  /** A model file this node places. */
  model?: string;
  scene?: string;
}
export const isCall = (v: unknown, t: string): v is Call => !!v && typeof v === "object" && !Array.isArray(v) && (v as Call).t === t && Array.isArray((v as Call).a);
export const isRes = (v: unknown): v is Res => !!v && typeof v === "object" && ((v as Res).res === "ext" || (v as Res).res === "sub");

/** One Godot variant from its text form: numbers, strings, Vector3(...), ExtResource("id"), arrays, dictionaries. */
export function parseValue(text: string): Value {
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
  const value = (): Value => {
    ws();
    const c = text[i];
    if (c === '"') return string();
    if (c === "&" || c === "^") { i++; return string(); }
    if (c === "[") {
      i++;
      const items: Value[] = [];
      for (let guard = 0; guard < 1e6; guard++) { ws(); if (i >= text.length || text[i] === "]") { i++; break; } items.push(value()); ws(); if (text[i] === ",") i++; }
      return items;
    }
    if (c === "{") {
      i++;
      const map: Record<string, Value> = {};
      for (let guard = 0; guard < 1e6; guard++) { ws(); if (i >= text.length || text[i] === "}") { i++; break; } const k = value(); ws(); i++; map[String(k)] = value(); ws(); if (text[i] === ",") i++; }
      return map;
    }
    const start = i;
    while (i < text.length && /[A-Za-z0-9_.+-]/.test(text[i])) i++;
    const word = text.slice(start, i);
    if (i === start) { i++; return null; }
    ws();
    if (text[i] === "(") {
      i++;
      const args: Value[] = [];
      for (let guard = 0; guard < 1e6; guard++) { ws(); if (i >= text.length || text[i] === ")") { i++; break; } args.push(value()); ws(); if (text[i] === ",") i++; }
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

interface Section { tag: string; attrs: Record<string, Value>; props: Record<string, Value> }
function attributes(header: string): Record<string, Value> {
  const out: Record<string, Value> = {};
  const re = /([a-z_]+)=("(?:[^"\\]|\\.)*"|[A-Za-z]+\("[^"]*"\)|\[[^\]]*\]|[^\s\]]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(header))) out[m[1]] = parseValue(m[2]);
  return out;
}
/** The sections of a .tscn or .tres with their properties parsed. */
export function sections(source: string): Section[] {
  const out: Section[] = [];
  let current: Section | null = null;
  let key: string | null = null;
  let buffer = "";
  let depth = 0;
  let inString = false;
  const flush = () => { if (key !== null && current) current.props[key] = parseValue(buffer); key = null; buffer = ""; depth = 0; };
  const scan = (line: string) => {
    for (let j = 0; j < line.length; j++) {
      const c = line[j];
      if (inString) { if (c === "\\") j++; else if (c === '"') inString = false; continue; }
      if (c === '"') inString = true;
      else if (c === "(" || c === "[" || c === "{") depth++;
      else if (c === ")" || c === "]" || c === "}") depth--;
    }
  };
  for (const raw of source.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (key !== null) {
      buffer += "\n" + line;
      scan(line);
      if (depth <= 0 && !inString) flush();
      continue;
    }
    if (line.startsWith("[")) {
      const m = /^\[([a-z_]+)\s*(.*)\]\s*$/.exec(line);
      if (m) { current = { tag: m[1], attrs: attributes(m[2]), props: {} }; out.push(current); continue; }
    }
    const eq = line.indexOf(" = ");
    if (eq > 0 && current) {
      key = line.slice(0, eq);
      buffer = line.slice(eq + 3);
      scan(buffer);
      if (depth <= 0 && !inString) flush();
    }
  }
  return out;
}

const rel = (p: unknown) => (typeof p === "string" ? p.replace(/^res:\/\//, "") : "");
interface File { ext: Record<string, { type: string; path: string }>; sub: Record<string, { type: string; props: Record<string, Value> }>; nodes: Section[] }

/** Reads scenes through `read` (a project file's text, or null) and follows what they place. */
export class DraftReader {
  private files = new Map<string, Promise<File | null>>();
  constructor(private read: (path: string) => Promise<string | null>) {}

  private file(path: string): Promise<File | null> {
    let got = this.files.get(path);
    if (!got) {
      got = this.read(path).then((source) => {
        if (source === null) return null;
        const parsed: File = { ext: {}, sub: {}, nodes: [] };
        for (const s of sections(source)) {
          if (s.tag === "ext_resource") parsed.ext[String(s.attrs.id)] = { type: String(s.attrs.type ?? ""), path: rel(s.attrs.path) };
          else if (s.tag === "sub_resource") parsed.sub[String(s.attrs.id)] = { type: String(s.attrs.type ?? ""), props: s.props };
          else if (s.tag === "node") parsed.nodes.push(s);
        }
        return parsed;
      });
      this.files.set(path, got);
    }
    return got;
  }

  /** Follow references so a value holds the resource itself. */
  private resolve(file: File, v: Value, depth = 0): Value | Res {
    if (isCall(v, "ExtResource")) {
      const e = file.ext[String(v.a[0])];
      return e ? { res: "ext", type: e.type, path: e.path } : null;
    }
    if (isCall(v, "SubResource")) {
      const s = file.sub[String(v.a[0])];
      return s && depth < 6 ? { res: "sub", type: s.type, props: this.resolveProps(file, s.props, depth + 1) } : null;
    }
    return v;
  }
  private resolveProps(file: File, props: Record<string, Value>, depth = 0): Record<string, Value | Res> {
    const out: Record<string, Value | Res> = {};
    for (const [k, v] of Object.entries(props)) out[k] = this.resolve(file, v, depth);
    return out;
  }

  /** The whole tree of a scene, placed scenes expanded in place (null: the file isn't there). */
  async expand(path: string, stack: string[] = []): Promise<DraftNode | null> {
    const file = await this.file(path);
    if (!file || stack.includes(path) || stack.length > 12) return null;
    let root: DraftNode | null = null;
    const find = (p: string): DraftNode | null => {
      if (p === ".") return root;
      let at: DraftNode | null | undefined = root;
      for (const part of p.split("/")) { at = at?.children.find((c) => c.name === part); if (!at) return null; }
      return at;
    };
    for (const section of file.nodes) {
      const a = section.attrs;
      const props = this.resolveProps(file, section.props);
      const name = String(a.name ?? "");
      const parent = a.parent === undefined ? undefined : String(a.parent);
      const instance = isCall(a.instance, "ExtResource") ? file.ext[String(a.instance.a[0])] : null;
      let node: DraftNode;
      if (instance) {
        if (instance.path.endsWith(".tscn")) {
          node = (await this.expand(instance.path, [...stack, path])) ?? { name, type: "Missing", props: {}, children: [] };
          node.scene = instance.path;
        } else node = { name, type: "Model", model: instance.path, props: {}, children: [] };
        node.name = name;
        Object.assign(node.props, props);
      } else if (!a.type) {
        // A change to a node that a placed or inherited scene brought.
        const target = find(parent === undefined ? "." : parent === "." ? name : `${parent}/${name}`);
        if (target) Object.assign(target.props, props);
        continue;
      } else node = { name, type: String(a.type), props, children: [] };
      if (parent === undefined) root = node;
      else find(parent)?.children.push(node);
    }
    return root;
  }
}
