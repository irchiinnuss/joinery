// Spike: write design/scene/icons.js from the app's own Lucide package (ISC).
//   node spike/icons.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, "../../../app/node_modules/@lucide/svelte/dist/icons");
const names = `panel-left plus puzzle search message-square box boxes file-code folder chevron-right chevron-down x eye eye-off sun camera lightbulb
mouse-pointer-2 maximize rotate-3d grid-3x3 play check undo-2 arrow-up at-sign paperclip target image clapperboard layers app-window
external-link refresh-cw loader-circle triangle-alert info panel-right panel-right-close list-tree scan smartphone map package history
ellipsis copy circle-dashed arrow-left code wrench move-3d square-pen columns-2 file-text circle-check zoom-in zoom-out
trees fence armchair speaker door-open flame beer cigarette square circle shapes type image-play scroll-text person-standing
land-plot sparkle git-compare-arrows split-square-horizontal corner-down-right locate-fixed monitor-play text-cursor play-circle circle-play`.split(/\s+/);
const out = {};
for (const name of names) {
  let source;
  try { source = readFileSync(join(dir, `${name}.svelte`), "utf8"); } catch { console.log("missing", name); continue; }
  const data = JSON.parse(/__iconData = (\{.*\});/.exec(source)[1]);
  out[name] = data.node.map(([tag, attrs]) => `<${tag} ${Object.entries(attrs).map(([k, v]) => `${k}="${v}"`).join(" ")}/>`).join("");
}
writeFileSync(join(here, "../icons.js"), `/* Lucide icons (ISC), extracted from @lucide/svelte 1.84.0 in app/node_modules by spike/icons.mjs. */\nwindow.LUCIDE = ${JSON.stringify(out, null, 0).replace(/","/g, '",\n"')};\n`);
console.log(Object.keys(out).length, "icons");
