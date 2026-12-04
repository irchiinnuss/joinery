// Spike: draw every 3D scene with viewer.js in a real browser, and compare its silhouette
// with Godot's (masks.py) under the same camera. Writes <out>/three.json and pictures.
//   node compare.mjs <project-copy> <out-dir>     (after survey.mjs and ../godot/masks.py)
import { spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../../../app/package.json"));
const { chromium } = require("@playwright/test");
const [project, out] = process.argv.slice(2);
const PORT = 47200, W = 480, H = 300;
const server = spawn(process.execPath, [join(here, "serve.mjs"), project, join(out, "..", "three"), String(PORT)], { stdio: "ignore" });
await new Promise((r) => setTimeout(r, 600));
const bounds = JSON.parse(readFileSync(join(out, "masks.json"), "utf8"));
const browser = await chromium.launch({ args: ["--use-angle=metal", "--enable-gpu", "--ignore-gpu-blocklist", "--enable-unsafe-swiftshader"] });
const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
const gpu = await page.evaluate(() => { const gl = document.createElement("canvas").getContext("webgl2"); const e = gl.getExtension("WEBGL_debug_renderer_info"); return e ? gl.getParameter(e.UNMASKED_RENDERER_WEBGL) : "?"; });
mkdirSync(join(out, "three-shots"), { recursive: true });
const rows = {};
const big = new Set(["game__level", "game__backyard_blockout", "game__lobby__home_yard", "game__critters__raccoon", "game__hangout__beer_cooler", "game__garden_bed__garden_bed", "game__pool__pool", "game__grass__grass", "game__tools__pressure_washer", "game__repair__plank_pile"]);
for (const [name, b] of Object.entries(bounds)) {
  const url = `http://127.0.0.1:${PORT}/viewer.html?tree=${name}&bounds=${b.join(",")}`;
  await page.goto(`${url}&w=${W}&h=${H}`);
  await page.waitForFunction(() => window.__result, null, { timeout: 120000 });
  const r = await page.evaluate(() => window.__result);
  const godot = readFileSync(join(out, "masks", `${name}.txt`), "utf8");
  let both = 0, either = 0, g = 0, t = 0;
  for (let i = 0; i < godot.length; i++) { const a = godot[i] === "1", c = r.mask[i] === "1"; if (a) g++; if (c) t++; if (a && c) both++; if (a || c) either++; }
  rows[name] = { iou: either ? Math.round((both / either) * 1000) / 1000 : 1, godot_px: g, three_px: t, load_ms: r.load_ms, frame_ms: r.frame_ms, triangles: r.triangles, calls: r.calls, stats: r.stats };
  if (big.has(name)) {
    await page.goto(`${url}&w=1280&h=800`);
    await page.waitForFunction(() => window.__result, null, { timeout: 120000 });
    const full = await page.evaluate(() => window.__result);
    rows[name].full = { load_ms: full.load_ms, frame_ms: full.frame_ms, triangles: full.triangles, calls: full.calls };
    await page.screenshot({ path: join(out, "three-shots", `${name}.png`) });
  }
}
await browser.close();
server.kill();
const list = Object.values(rows);
const share = (f) => list.filter(f).length;
const summary = {
  gpu, scenes: list.length,
  "iou >= 0.95": share((r) => r.iou >= 0.95), "iou 0.80-0.95": share((r) => r.iou >= 0.8 && r.iou < 0.95), "iou 0.50-0.80": share((r) => r.iou >= 0.5 && r.iou < 0.8), "iou < 0.50": share((r) => r.iou < 0.5),
  load_ms_median: list.map((r) => r.load_ms).sort((a, b) => a - b)[Math.floor(list.length / 2)],
  load_ms_max: Math.max(...list.map((r) => r.load_ms)),
};
writeFileSync(join(out, "three.json"), JSON.stringify({ summary, rows }, null, 1));
console.log(JSON.stringify(summary, null, 1));
for (const [name, r] of Object.entries(rows)) console.log(String(r.iou).padEnd(6), name.padEnd(40), `load=${r.load_ms}ms frame=${r.frame_ms}ms tris=${r.triangles}`, JSON.stringify(r.stats.skipped), r.stats.failed.length ? `failed ${r.stats.failed.length}` : "");
