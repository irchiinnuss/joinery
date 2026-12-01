// Spike: every scene of a project through tscn.mjs. Writes <out>/trees/<name>.json for the
// viewer and <out>/survey.json with the kind and the reconstruction verdict of each scene.
//   node survey.mjs <project-copy> <out-dir>
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { Project, assess, kindOf } from "./tscn.mjs";

const [root, out] = process.argv.slice(2);
const skip = new Set([".godot", ".joinery", ".git", "addons", "res:", "node_modules"]);
const files = [];
const walk = (dir, rel) => {
  for (const name of readdirSync(dir)) {
    if (rel === "" && skip.has(name)) continue;
    const full = join(dir, name), r = rel ? `${rel}/${name}` : name;
    if (statSync(full).isDirectory()) walk(full, r);
    else if (/\.(tscn|gd)$/.test(name)) files.push(r);
  }
};
walk(root, "");
const scenes = files.filter((f) => f.endsWith(".tscn")).sort();

// Who places or loads each scene: other scenes (instances) and scripts (preload, load, strings).
const usedBy = Object.fromEntries(scenes.map((s) => [s, { scenes: 0, scripts: 0 }]));
for (const f of files) {
  const text = readFileSync(join(root, f), "utf8");
  const seen = new Set();
  for (const m of text.matchAll(/res:\/\/([^"'\s]+\.tscn)/g)) if (m[1] !== f && usedBy[m[1]] && !seen.has(m[1])) { seen.add(m[1]); usedBy[m[1]][f.endsWith(".gd") ? "scripts" : "scenes"]++; }
}
const main = /run\/main_scene="res:\/\/([^"]+)"/.exec(readFileSync(join(root, "project.godot"), "utf8"))?.[1];

mkdirSync(join(out, "trees"), { recursive: true });
const project = new Project(root);
const rows = [];
let parseMs = 0;
for (const scene of scenes) {
  const t0 = performance.now();
  const tree = project.expand(scene);
  const ms = performance.now() - t0;
  parseMs += ms;
  const facts = assess(project, tree);
  const kind = kindOf(tree, facts, usedBy[scene].scenes + usedBy[scene].scripts);
  const gaps = Object.keys(facts.gaps);
  const builders = [...new Set(facts.builders)];
  // faithful: all of it can be drawn and no script builds more. partial: some of it. empty: nothing to draw from the file.
  const verdict = facts.drawable === 0 ? "empty" : gaps.length === 0 && builders.length === 0 ? "faithful" : "partial";
  rows.push({
    scene, kind, main: scene === main, root: tree.type, inherits: tree.inherited ?? "", usedBy: usedBy[scene],
    nodes: facts.nodes, drawable: facts.drawable, models: facts.models.size, placed: facts.scenes.size, scripts: facts.scripts,
    gaps: facts.gaps, builders, tweakers: [...new Set(facts.tweakers)], verdict, parse_ms: Math.round(ms * 10) / 10,
  });
  writeFileSync(join(out, "trees", scene.replace(/\//g, "__").replace(/\.tscn$/, ".json")), JSON.stringify({ scene, kind, tree }));
}
const tally = (key) => rows.reduce((acc, r) => { acc[r[key]] = (acc[r[key]] ?? 0) + 1; return acc; }, {});
const summary = { scenes: rows.length, kinds: tally("kind"), verdicts: tally("verdict"), parse_ms_total: Math.round(parseMs), gaps: {}, builders: rows.filter((r) => r.builders.length).length };
for (const r of rows) for (const g of Object.keys(r.gaps)) summary.gaps[g] = (summary.gaps[g] ?? 0) + 1;
writeFileSync(join(out, "survey.json"), JSON.stringify({ summary, rows }, null, 1));
console.log(JSON.stringify(summary, null, 1));
for (const r of rows) console.log(r.verdict.padEnd(9), r.kind.padEnd(7), r.scene.padEnd(44), `n=${r.nodes} draw=${r.drawable} used=${r.usedBy.scenes}+${r.usedBy.scripts}`, Object.keys(r.gaps).join("; "), r.builders.length ? `builds: ${r.builders.map((b) => b.split("/").pop()).join(",")}` : "");
