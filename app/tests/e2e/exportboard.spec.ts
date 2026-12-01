// Screenshots of the built Export tab (design/export/built). Not a check: runs only
// with BOARD=1, e.g. `BOARD=1 npx playwright test exportboard`. The six states of
// the design board, light and dark, with the mocked backend (export-mock.ts).
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, test, type AppDriver } from "./mock";
import { ETC2_REASON, YARD_BUILDS, YARD_PRESETS, currentRun, finish, jobResult, mockExport, progress } from "./export-mock";

const OUT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "design", "export", "built");
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

const yard = { presets: YARD_PRESETS, builds: YARD_BUILDS, unmet: { "Windows Desktop": ["rcedit"] } };
const emitter = (app: AppDriver) => (event: string, payload: unknown) => app.emit(event, payload);
const exportBtn = (page: Page) => page.locator(".export .main").getByRole("button", { name: "Export", exact: true });

async function shot(page: Page, name: string, theme: string) {
  mkdirSync(OUT, { recursive: true });
  await page.mouse.move(700, 620);
  await page.waitForTimeout(250);
  await page.screenshot({ path: join(OUT, `${name}-${theme}.png`) });
}

for (const theme of ["dark", "light"] as const) {
  test.describe(theme, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.install({ time: new Date("2026-11-30T12:00:00Z") });
    });

    test("empty", async ({ app, page }) => {
      await mockExport(page, {});
      await app.open({ view: "export", theme });
      await expect(page.locator(".export .empty")).toBeVisible();
      await shot(page, "empty", theme);
    });

    test("presets", async ({ app, page }) => {
      await mockExport(page, yard);
      await app.open({ view: "export", theme });
      await expect(exportBtn(page)).toBeEnabled();
      await shot(page, "presets", theme);
      await page.getByRole("button", { name: /More options/ }).click();
      await shot(page, "presets-options", theme);
    });

    test("templates", async ({ app, page }) => {
      await mockExport(page, { ...yard, templates: false, etc2: false });
      await app.open({ view: "export", theme });
      await expect(page.locator(".export .notice").first()).toBeVisible();
      await shot(page, "templates", theme);
    });

    test("running", async ({ app, page }) => {
      await mockExport(page, yard);
      await app.open({ view: "export", theme });
      await exportBtn(page).click();
      await progress(emitter(app), (await currentRun(page))!);
      await page.clock.fastForward(42_000);
      await expect(page.locator(".export .dock .meta")).toContainText("38%");
      await shot(page, "running", theme);
    });

    test("done", async ({ app, page }) => {
      await mockExport(page, yard);
      await app.open({ view: "export", theme });
      await exportBtn(page).click();
      const run = (await currentRun(page))!;
      await progress(emitter(app), run);
      await finish(page, emitter(app), run, [jobResult(run, 0)]);
      await expect(page.locator(".export .dock")).toContainText("exported");
      await shot(page, "done", theme);
    });

    test("failed", async ({ app, page }) => {
      await mockExport(page, yard);
      await app.open({ view: "export", theme });
      await exportBtn(page).click();
      const run = (await currentRun(page))!;
      await finish(page, emitter(app), run, [jobResult(run, 0, { ok: false, code: 1, size_bytes: 0, files: [], reason: ETC2_REASON, log: `ERROR: ${ETC2_REASON}` })]);
      await expect(page.locator(".export .dock").getByRole("alert")).toBeVisible();
      await shot(page, "failed", theme);
      await page.locator(".export .dock").getByRole("button", { name: "Details" }).click();
      await shot(page, "failed-details", theme);
    });
  });
}
