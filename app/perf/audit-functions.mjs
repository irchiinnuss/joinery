// Reproduce CPU-only audit measurements against the checked-in source functions.
// Run: node app/perf/audit-functions.mjs
// This does not measure browser layout, GPU work, or Tauri IPC.
import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import ts from '../node_modules/typescript/lib/typescript.js';
import { Marked } from '../node_modules/marked/lib/marked.esm.js';
import * as THREE from '../node_modules/three/build/three.module.js';

const root = path.resolve(import.meta.dirname, '..');
function moduleOf(rel) {
  const src = fs.readFileSync(path.join(root, rel), 'utf8');
  const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const out = { exports: {} };
  new Function('module', 'exports', js)(out, out.exports);
  return out.exports;
}
function measure(name, fn, n = 7) {
  fn(); // warm-up, excluded
  const times = [];
  for (let i = 0; i < n; i++) {
    const t = performance.now(); fn(); times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  console.log(JSON.stringify({ name, n, median_ms: +times[Math.floor(n / 2)].toFixed(3), min_ms: +times[0].toFixed(3), max_ms: +times.at(-1).toFixed(3) }));
}
console.log(JSON.stringify({ node: process.version, platform: process.platform, arch: process.arch, cpus: (await import('node:os')).cpus()[0].model }));
const { buildTree, flatten, rank } = moduleOf('src/files/tree.ts');
for (const n of [1000, 10000, 50000]) {
  const rows = Array.from({ length: n }, (_, i) => ({ path: `game/area${i % 40}/actor${n - i}.gd`, size: 100 }));
  measure(`buildTree/${n}`, () => buildTree(rows));
  // What the view pays to show the tree: a fresh build, then its rows with folders
  // closed (the usual first view) or all open (each folder sorted on first show).
  measure(`build+flatten-closed/${n}`, () => flatten(buildTree(rows), new Set()));
  measure(`build+flatten-all/${n}`, () => { const t = buildTree(rows); return flatten(t, new Set(t.keys())); });
  const tree = buildTree(rows);
  measure(`flatten-all/${n}`, () => flatten(tree, new Set(tree.keys())));
  measure(`quick-open-rank-sort/${n}`, () => rows.map(r => [r.path, rank('actor', r.path)]).filter(([, s]) => s > 0).sort((a, b) => b[1] - a[1]).slice(0, 50));
  // Diagnostic comparison only; production source is unchanged.
  const strings = rows.map(r => r.path);
  const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });
  measure(`localeCompare-sort/${n}`, () => [...strings].sort((a,b) => a.localeCompare(b, undefined, { sensitivity: 'base', numeric: true })));
  measure(`collator-sort/${n}`, () => [...strings].sort(collator.compare));
}
const { outline } = moduleOf('src/files/outline.ts');
const { detectIndent } = moduleOf('src/files/indent.ts');
for (const n of [10000, 100000]) {
  const text = Array.from({length: n}, (_, i) => i % 4 === 0 ? `func action_${i}():` : '\tprint("hello")').join('\n');
  measure(`file-outline/${n}-lines`, () => outline(text, 'game.gd'));
  measure(`file-indent/${n}-lines`, () => detectIndent(text, 'game.gd'));
}
// The renderer lexes the complete source on each update, even on a block cache hit.
const marked = new Marked();
for (const n of [100, 1000, 5000]) {
  const text = Array.from({length: n}, (_, i) => `Paragraph ${i} with **bold** and [link](https://example.com).\n\n`).join('');
  measure(`markdown-full-lexer/${n}-paragraphs/${text.length}-chars`, () => marked.lexer(text));
}
// Execute the viewer's actual unlight/light closures with real Three materials,
// tracking disposal without needing a WebGL context.
const viewer = fs.readFileSync(path.join(root, 'src/preview/ModelViewer.svelte'), 'utf8');
const chunk = viewer.slice(viewer.indexOf('let lit:'), viewer.indexOf('const hit ='));
const js = ts.transpileModule(chunk, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const closures = new Function(js + '\nreturn { light, unlight };')();
let clones = 0, disposed = 0;
const material = new THREE.MeshStandardMaterial();
const originalClone = material.clone.bind(material);
material.clone = () => { const m = originalClone(); clones++; m.addEventListener('dispose', () => disposed++); return m; };
const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
for (let i = 0; i < 1000; i++) closures.light([mesh]);
closures.unlight();
console.log(JSON.stringify({ name: 'model-hover-materials/1000-moves', clones, disposed, original_restored: mesh.material === material }));
mesh.geometry.dispose(); material.dispose();
const loopChunk = viewer.slice(viewer.indexOf('const loop ='), viewer.indexOf('const dispose ='));
let draws = 0;
const queued = [];
const loopJs = ts.transpileModule(loopChunk, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText;
const idleLoop = new Function('animator', 'delta', 'controls', 'renderer', 'scene', 'camera', 'requestAnimationFrame', 'let frame = 0;\n' + loopJs + '\nreturn loop;')(
  { tick: () => false }, () => 1 / 60, { update() {} }, { render() { draws++; } }, {}, {}, fn => { queued.push(fn); return queued.length; }
);
idleLoop();
for (let i = 0; i < 119; i++) queued.shift()();
console.log(JSON.stringify({name: 'model-idle/120-animation-frame-callbacks', draws, pending_callbacks: queued.length, animator_playing: false}));
