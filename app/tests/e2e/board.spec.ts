// Screenshots for the asset-preview board (design/asset-preview). Layout B was
// chosen; the A and C shots on the board are kept from before that choice.
// Not a check: runs only with BOARD=1, e.g. `BOARD=1 npx playwright test board`.
import { CIGARETTE_CHAT, expect, test } from "./mock";

const OUT = "../design/asset-preview/shots";
const NOW = new Date("2026-11-29T20:00:00Z");
const FILES = [
  { key: "model", path: "art/props/cube.glb", ready: (p: import("@playwright/test").Locator) => expect(p.getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 }) },
  { key: "image", path: "art/textures/texture.png", ready: (p: import("@playwright/test").Locator) => expect(p.getByTestId("image-size")).toHaveText(/64 × 64/) },
  { key: "sound", path: "audio/sfx/beep.wav", ready: (p: import("@playwright/test").Locator) => expect(p.getByTestId("waveform")).toHaveAttribute("data-drawn", "true") },
  { key: "script", path: "game/player/player.gd", ready: (p: import("@playwright/test").Locator) => expect(p.getByTestId("text-viewer")).toBeVisible() },
];

test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

for (const theme of ["dark", "light"] as const) {
  for (const design of ["b"] as const) {
    for (const f of FILES) {
      test(`${design} ${theme} ${f.key}`, async ({ app, page }) => {
        await page.clock.setFixedTime(NOW);
        await app.open({ theme, chat: CIGARETTE_CHAT, previewFiles: true, previewPath: f.path });
        const p = page.getByRole("complementary", { name: "Preview" });
        await f.ready(p);
        await page.waitForTimeout(400);
        await page.screenshot({ path: `${OUT}/${design}-${theme}-${f.key}.png` });
        if (f.key === "model") await p.screenshot({ path: `${OUT}/${design}-${theme}-pane.png` });
      });
    }
  }
}
