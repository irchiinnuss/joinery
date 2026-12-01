// Screenshots for the Export board: node design/export/shoot.mjs  (from the repo root or anywhere)
// Uses the Playwright already in app/node_modules and a browser already on this computer; downloads nothing.
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import fs from "node:fs";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.join(here, "../../app/package.json"));
const { chromium } = require("@playwright/test");

const out = path.join(here, "shots");
fs.mkdirSync(out, { recursive: true });

let browser;
try {
  browser = await chromium.launch({ headless: true });
} catch {
  // No Playwright Chromium for this version: fall back to the installed Google Chrome.
  browser = await chromium.launch({ headless: true, channel: "chrome" });
}
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const only = process.argv[2];
let n = 0;
for (const v of ["a", "b", "c"]) {
  for (const screen of ["empty", "presets", "templates", "running", "done", "failed"]) {
    for (const theme of ["dark", "light"]) {
      const name = `${v}-${screen}-${theme}.png`;
      if (only && !name.startsWith(only)) continue;
      await page.goto(`${pathToFileURL(path.join(here, `v-${v}.html`))}?screen=${screen}&theme=${theme}`);
      await page.screenshot({ path: path.join(out, name) });
      n += 1;
    }
  }
}
await browser.close();
console.log(`${n} screenshots in ${out} (${browser.browserType().name()} ${browser.version()})`);
