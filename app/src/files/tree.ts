// The file tree as flat rows: built once per listing, flattened per open folders,
// so the view only ever draws the rows in sight (FileTree.svelte).
import type { FileRow } from "./state.svelte";

export interface Dir {
  path: string;
  dirs: string[];
  files: FileRow[];
  /** Files under it, at any depth. */
  count: number;
}
export type Tree = Map<string, Dir>;

export interface Row {
  path: string;
  name: string;
  depth: number;
  dir: boolean;
  open?: boolean;
  count?: number;
  size?: number;
}

export function buildTree(rows: FileRow[]): Tree {
  const tree: Tree = new Map([["", { path: "", dirs: [], files: [], count: 0 }]]);
  const dir = (path: string): Dir => {
    let d = tree.get(path);
    if (!d) {
      d = { path, dirs: [], files: [], count: 0 };
      tree.set(path, d);
      const cut = path.lastIndexOf("/");
      dir(cut < 0 ? "" : path.slice(0, cut)).dirs.push(path);
    }
    return d;
  };
  for (const r of rows) {
    const cut = r.path.lastIndexOf("/");
    const parent = cut < 0 ? "" : r.path.slice(0, cut);
    dir(parent).files.push(r);
    let p = parent;
    for (;;) {
      tree.get(p)!.count++;
      if (!p) break;
      const c = p.lastIndexOf("/");
      p = c < 0 ? "" : p.slice(0, c);
    }
  }
  const byName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base", numeric: true });
  for (const d of tree.values()) {
    d.dirs.sort(byName);
    d.files.sort((a, b) => byName(a.path, b.path));
  }
  return tree;
}

/** The rows in sight: folders first, then files, open folders' contents below them. */
export function flatten(tree: Tree, open: Set<string>, root = ""): Row[] {
  const out: Row[] = [];
  const walk = (path: string, depth: number) => {
    const d = tree.get(path);
    if (!d) return;
    for (const sub of d.dirs) {
      const isOpen = open.has(sub);
      out.push({ path: sub, name: sub.slice(sub.lastIndexOf("/") + 1), depth, dir: true, open: isOpen, count: tree.get(sub)?.count ?? 0 });
      if (isOpen) walk(sub, depth + 1);
    }
    for (const f of d.files) out.push({ path: f.path, name: f.path.slice(f.path.lastIndexOf("/") + 1), depth, dir: false, size: f.size });
  };
  walk(root, 0);
  return out;
}

/** Quick open's ranking: name hits beat path hits, a start beats a middle, shorter wins. */
export function rank(query: string, path: string): number {
  const q = query.toLowerCase();
  const p = path.toLowerCase();
  const name = p.slice(p.lastIndexOf("/") + 1);
  if (!q) return 1;
  if (name === q) return 100;
  if (name.startsWith(q)) return 80 - name.length / 100;
  const ni = name.indexOf(q);
  if (ni >= 0) return 60 - ni - name.length / 100;
  const pi = p.indexOf(q);
  if (pi >= 0) return 40 - pi / 50;
  // Letters in order (fuzzy), on the name first.
  const inOrder = (s: string) => {
    let i = 0;
    for (const ch of s) if (ch === q[i]) i++;
    return i === q.length;
  };
  if (inOrder(name)) return 20 - name.length / 100;
  if (inOrder(p)) return 10 - p.length / 1000;
  return 0;
}
