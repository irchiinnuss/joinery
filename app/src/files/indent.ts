// A file's own indentation, so the editor indents the way the file already does:
// tabs (Godot's default for GDScript) or a number of spaces.

export interface Indent {
  /** What one level inserts: "\t" or some spaces. */
  unit: string;
  /** For the status line: "Tabs" or "Spaces: 4". */
  label: string;
}

const TABS: Indent = { unit: "\t", label: "Tabs" };
const spaces = (n: number): Indent => ({ unit: " ".repeat(n), label: `Spaces: ${n}` });

/** Godot writes GDScript and shaders with tabs; the rest default to 4 spaces, JSON to 2. */
function fallback(path: string): Indent {
  const ext = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  if (["gd", "gdshader", "gdshaderinc", "shader", "tscn", "tres", "godot", "cfg"].includes(ext)) return TABS;
  if (["json", "yml", "yaml", "md"].includes(ext)) return spaces(2);
  return spaces(4);
}

/** The indentation most of the file's indented lines use (the first 4,000 lines). */
export function detectIndent(text: string, path: string): Indent {
  let tabs = 0;
  let spaced = 0;
  const steps = new Map<number, number>();
  let prev = 0;
  let i = 0;
  for (const line of text.split("\n", 4000)) {
    i++;
    if (!line.trim()) continue;
    if (line.startsWith("\t")) {
      tabs++;
      prev = 0;
      continue;
    }
    const n = line.length - line.trimStart().length;
    if (n > 0) spaced++;
    const step = Math.abs(n - prev);
    if (step >= 2 && step <= 8) steps.set(step, (steps.get(step) ?? 0) + 1);
    prev = n;
  }
  if (!tabs && !spaced) return fallback(path);
  if (tabs >= spaced) return TABS;
  const best = [...steps.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? 4;
  return spaces(best);
}
