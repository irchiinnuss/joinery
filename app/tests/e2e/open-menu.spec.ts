// The "Open in" split menu and tool app icons. Visual baselines live in
// tests/e2e/open-menu.spec.ts-snapshots.
import { expect, test } from "./mock";

const NOW = new Date("2026-11-29T20:00:00Z");
// app_icon answers a cache path; the preview harness serves it from tests/fixtures/files by name.
const ICON = "/home/dev/.cache/dev.joinery.app/app-icons/texture.png";

test.beforeEach(async ({ page }) => {
  await page.clock.setFixedTime(NOW);
});

for (const theme of ["dark", "light"] as const) {
  test(`open menu, one line per item (${theme})`, async ({ app, page }) => {
    await app.open({ theme, previewFiles: true, previewPath: "art/props/cube.glb", answers: { app_icon: ICON } });
    await page.getByRole("button", { name: "More ways to open" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitem")).toHaveCount(2);
    for (const item of await menu.getByRole("menuitem").all()) {
      // A single line: the row is one --row tall, its label unwrapped.
      expect((await item.boundingBox())!.height).toBeLessThanOrEqual(36);
      await expect(item.locator("img.tool-glyph")).toBeVisible();
    }
    const box = (await menu.boundingBox())!;
    expect(box.width).toBeGreaterThanOrEqual(280);
    expect(box.width).toBeLessThanOrEqual(360);
    await page.waitForTimeout(250); // icons decode after layout
    await expect(menu).toHaveScreenshot(`open-menu-${theme}.png`);
  });
}

test("a tool glyph shows the app icon when there is one", async ({ app, page }) => {
  await app.open({ previewFiles: true, previewPath: "art/props/cube.glb", answers: { app_icon: ICON } });
  const main = page.locator(".openbtn .main");
  await expect(main.locator("img.tool-glyph")).toHaveAttribute("src", "/tests/fixtures/files/texture.png");
  await expect(main.locator("img.tool-glyph")).toHaveAttribute("alt", "Blender");
  await expect(main.locator("span.tool-glyph")).toHaveCount(0);
  const calls = await app.calls("app_icon");
  expect(calls.some((c) => c.args.tool === "blender")).toBe(true);
});

test("a tool glyph shows the bundled icon, not a letter, when the app isn't installed", async ({ app, page }) => {
  await app.open({ previewFiles: true, previewPath: "art/props/cube.glb" });
  const main = page.locator(".openbtn .main");
  await expect(main.locator("img.tool-glyph")).toHaveAttribute("data-icon", "bundled");
  await expect(main.locator("span.tool-glyph")).toHaveCount(0);
});
