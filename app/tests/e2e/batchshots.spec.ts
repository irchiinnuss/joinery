// Screenshots for the batch report (design/shots/batch). Not a check: runs only with
// SHOTS=1, e.g. `SHOTS=1 npx playwright test batchshots`.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CIGARETTE_CHAT, PROJECT, expect, test, type AddonsMock } from "./mock";

const files = (name: string) => readFileSync(fileURLToPath(new URL(`../fixtures/files/${name}`, import.meta.url)));

const OUT = "../design/shots/batch";
test.skip(!process.env.SHOTS, "batch screenshots run with SHOTS=1");
const NOW = new Date("2026-11-29T20:00:00Z");
const FAIL = { message: "`joinery launch` failed (exit code 2).", command: `joinery launch --editor --project ${PROJECT}`, code: 2, stderr: "usage: joinery [-h] [--version]\njoinery launch: error: unrecognized arguments: --editor" };

for (const theme of ["dark", "light"] as const) {
  test.describe(theme, () => {
    test.beforeEach(async ({ page }) => page.clock.setFixedTime(NOW));

    test("timeline inline row", async ({ app, page }) => {
      await app.open({ theme, view: "timeline" });
      const row = page.locator("main .tl-row").first();
      await row.click();
      await expect(row).toHaveAttribute("aria-expanded", "true");
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/timeline-inline-${theme}.png` });
    });

    test("sidebar rail", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await page.keyboard.press("ControlOrMeta+b");
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/sidebar-rail-${theme}.png` });
    });

    test("preview parts", async ({ app, page }) => {
      await page.route("**/tests/fixtures/files/alligator.glb", (r) => r.fulfill({ body: files("cube.glb"), contentType: "model/gltf-binary" }));
      await page.route("**/tests/fixtures/files/alligator_*.png", (r) => r.fulfill({ body: files("texture.png"), contentType: "image/png" }));
      await app.open({ theme, view: "assets", previewFiles: true, answers: { asset_info: { exists: true, size: 1528, modified: 1795900000, lock: null } } });
      await page.locator('.acard[data-item="art/sources/alligator.blend"]').click();
      await expect(page.getByRole("complementary", { name: "Preview" }).getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${OUT}/preview-parts-${theme}.png` });
    });

    test("error toast with details", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT, fail: { open_project_in_godot: FAIL } });
      await page.locator(".segnav").getByRole("button", { name: "Open in Godot" }).click();
      const t = page.locator("[data-sonner-toast]", { hasText: "Couldn't open Godot" });
      await expect(t).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/error-toast-${theme}.png` });
      await t.getByRole("button", { name: "Details" }).click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/error-details-${theme}.png` });
    });

    test("old install notice", async ({ app, page }) => {
      const addons: AddonsMock = { rows: [], infos: {}, available: [] };
      await app.open({ theme, addons, oldInstall: true });
      await page.locator(".sidebar-addons-row").click();
      await expect(page.locator(".too-old")).toBeVisible();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/install-notice-${theme}.png` });
    });

    test("keyboard shortcuts settings", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await page.keyboard.press("ControlOrMeta+,");
      const keys = page.getByRole("heading", { name: "Keyboard shortcuts" });
      await keys.scrollIntoViewIfNeeded();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/settings-keys-${theme}.png` });
    });

    test("chat, no keycaps", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/chat-${theme}.png` });
    });
  });
}
