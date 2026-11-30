// Screenshots of the Files view (design/files). Not a check: runs only with BOARD=1,
// e.g. `BOARD=1 npx playwright test filesboard`. yard-day's real tree and files
// (tests/fixtures/yard-tree.json, tests/fixtures/yard-files), its real change
// history, with one real change (touching game/ui/hud.gd) shown as waiting.
import { expect, test } from "./mock";
import type { Page } from "@playwright/test";

const OUT = "../design/files";
const PENDING = "c32dd82b3d5749df88c3198453b81e7f";
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

async function quick(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+p");
  const box = page.getByRole("dialog", { name: "Quick open" });
  await box.getByLabel("File name").fill(text);
  await expect(box.locator(".cmdk-item").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
}

for (const theme of ["dark", "light"] as const) {
  test.describe(theme, () => {
    test.beforeEach(async ({ app, page }) => {
      await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
      await app.open({ theme, view: "files", pending: [PENDING] });
      await expect(page.getByTestId("file-tree")).toBeVisible();
    });

    test("chosen", async ({ page }) => {
      for (const f of ["hud.gd", "raccoon.gd", "fire_field.gd"]) {
        await quick(page, f);
        await expect(page.getByTestId("code-view")).toBeVisible();
      }
      await quick(page, ":150");
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/chosen-${theme}.png` });
    });

    test("chosen search", async ({ page }) => {
      await quick(page, "fire_field.gd");
      await page.keyboard.press("ControlOrMeta+Shift+f");
      await page.locator("[data-files-search]").fill("Flammable");
      await page.getByTestId("files-search").locator(".hit").nth(3).click();
      await page.waitForTimeout(500);
      await page.screenshot({ path: `${OUT}/chosen-search-${theme}.png` });
    });

    test("chosen filters", async ({ page }) => {
      await quick(page, "raccoon.tscn");
      await page.getByRole("group", { name: "Kind of file" }).getByRole("button", { name: "Recipes" }).click();
      await page.getByRole("button", { name: "Show hidden folders" }).click();
      await page.getByRole("menuitemcheckbox", { name: ".joinery/" }).click();
      await page.getByRole("button", { name: "Show hidden folders" }).click();
      await page.getByRole("group", { name: "Kind of file" }).getByRole("button", { name: "Code" }).click();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/chosen-filters-${theme}.png` });
    });
  });
}
