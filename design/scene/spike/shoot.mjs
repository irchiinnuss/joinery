// Spike: screenshots of the three mocks, every screen, dark and light, into design/scene/shots.
//   node spike/shoot.mjs [version ...]
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../../../app/package.json"));
const { chromium } = require("@playwright/test");
const versions = process.argv.slice(2).length ? process.argv.slice(2) : ["a", "b", "c"];
const screens = ["level", "object", "ui", "nested", "edit", "loading", "script", "draft"];
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
for (const v of versions) for (const screen of screens) for (const theme of ["dark", "light"]) {
  await page.goto(`${pathToFileURL(join(here, `../v-${v}.html`))}?screen=${screen}&theme=${theme}`);
  await page.waitForLoadState("load");
  await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {}))));
  await page.evaluate(() => window.placeRects && window.placeRects());
  await page.screenshot({ path: join(here, `../shots/${v}-${screen}-${theme}.png`) });
}
await browser.close();
console.log("done");
