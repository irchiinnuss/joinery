// A file's symbols for the outline: GDScript classes, signals, constants, variables
// and functions; a scene's nodes; a shader's uniforms and functions. Line-based,
// like Godot's own script outline, so it never needs a parser.

export type SymbolKind = "class" | "signal" | "const" | "var" | "func" | "enum" | "node" | "uniform";
export interface Sym {
  kind: SymbolKind;
  name: string;
  /** 1-based. */
  line: number;
  /** Inside an inner class. */
  depth: number;
  detail?: string;
}

export const KIND_LETTER: Record<SymbolKind, string> = { class: "C", signal: "S", const: "K", var: "V", func: "F", enum: "E", node: "N", uniform: "U" };
export const KIND_WORD: Record<SymbolKind, string> = { class: "Class", signal: "Signal", const: "Constant", var: "Variable", func: "Function", enum: "Enum", node: "Node", uniform: "Uniform" };

const GD = [
  [/^class_name\s+(\w+)/, "class"],
  [/^class\s+(\w+)/, "class"],
  [/^signal\s+(\w+)\s*(\(.*\))?/, "signal"],
  [/^enum\s+(\w+)/, "enum"],
  [/^const\s+(\w+)/, "const"],
  [/^(?:@\w+(?:\([^)]*\))?\s+)*var\s+(\w+)\s*(?::\s*([\w.[\]]+))?/, "var"],
  [/^(?:static\s+)?func\s+(\w+)\s*(\([^)]*\))?/, "func"],
] as const;

export function outline(text: string, path: string): Sym[] {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const lines = text.split("\n");
  const out: Sym[] = [];
  if (ext === "gd") {
    let inner = false;
    lines.forEach((raw, i) => {
      const indent = /^\t|^ {4}/.test(raw) ? 1 : 0;
      if (indent && !inner) return; // a body line
      if (!indent && raw.trim() && !raw.startsWith("#")) inner = false;
      if (indent && /^(\t\t| {8})/.test(raw)) return;
      const line = raw.trim();
      for (const [re, kind] of GD) {
        const m = re.exec(line);
        if (!m) continue;
        out.push({ kind, name: m[1], line: i + 1, depth: indent, detail: kind === "var" ? m[2] : kind === "func" || kind === "signal" ? m[2]?.replace(/\s+/g, " ") : undefined });
        if (kind === "class" && line.startsWith("class ")) inner = true;
        break;
      }
    });
  } else if (ext === "tscn") {
    lines.forEach((raw, i) => {
      const m = /^\[node name="([^"]+)"(?: type="(\w+)")?(?: parent="([^"]*)")?/.exec(raw);
      if (m) out.push({ kind: "node", name: m[1], line: i + 1, depth: m[3] === undefined ? 0 : m[3] === "." ? 1 : m[3].split("/").length + 1, detail: m[2] });
    });
  } else if (ext === "gdshader" || ext === "gdshaderinc") {
    lines.forEach((raw, i) => {
      const u = /^\s*(?:global\s+|instance\s+)?uniform\s+\w+\s+(\w+)/.exec(raw);
      if (u) out.push({ kind: "uniform", name: u[1], line: i + 1, depth: 0 });
      const f = /^(?:void|float|vec[234]|int|bool|mat[234])\s+(\w+)\s*\(/.exec(raw);
      if (f) out.push({ kind: "func", name: f[1], line: i + 1, depth: 0 });
    });
  }
  return out;
}

/** The symbol a line sits in (the last one at or above it), for the breadcrumb. */
export function symbolAt(syms: Sym[], line: number): Sym | undefined {
  let found: Sym | undefined;
  for (const s of syms) {
    if (s.line > line) break;
    if (s.kind === "func" || s.kind === "class" || s.kind === "node") found = s;
  }
  return found;
}
