// The key animations are declared where DESIGN.md's Motion table says, and
// reduced motion (the system's, or Settings → Reduce motion) turns them off.
// mock.ts opens every page with reducedMotion "reduce", so these tests switch
// it back on first.
import type { Locator, Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test } from "./mock";

const motion = (l: Locator) =>
  l.evaluate((el) => {
    const s = getComputedStyle(el);
    return { name: s.animationName, duration: parseFloat(s.animationDuration), transition: s.transitionProperty, transitionDuration: s.transitionDuration };
  });

async function motionOn(page: Page) {
  await page.emulateMedia({ reducedMotion: "no-preference" });
}

test.describe("motion", () => {
  test("menus pop from their trigger, toasts rise, and the Review count rolls", async ({ app, page }) => {
    await app.open({ view: "review", pending: [CIGARETTE_TX] });
    await motionOn(page);

    await page.locator(".side .ws").click();
    const menu = page.getByRole("menu");
    await expect(menu).toBeVisible();
    expect(await motion(menu)).toMatchObject({ name: "pop", duration: 0.16 });
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);

    await page.locator(`main [data-card="${CIGARETTE_TX}"]`).getByRole("button", { name: "Accept" }).click();
    const toast = page.locator("[data-sonner-toast]").first();
    await expect(toast).toBeVisible();
    // Sonner's toasts rise by transition, over the theme's slow duration.
    const rise = await motion(toast);
    expect(rise.transition).toContain("transform");
    expect(parseFloat(rise.transitionDuration.split(",")[0])).toBe(0.2);
    // Nothing left waiting: the count goes.
    await expect(page.locator(".segnav .odo")).toHaveCount(0);
  });

  test("change cards rise in and the pending count rolls when it changes", async ({ app, page }) => {
    await app.open({ view: "review", pending: ["bfd855c8252849949d21f3e5bf8bb084", CIGARETTE_TX] });
    await motionOn(page);
    const card = page.locator(`main [data-card="${CIGARETTE_TX}"]`);
    await expect(card).toBeVisible();
    expect(await motion(card)).toMatchObject({ name: "rise", duration: 0.2 });

    await card.click();
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(page.locator(".segnav .odo")).toHaveClass(/down/);
    await expect(page.locator(".segnav .odo .n").last()).toHaveText("1");
  });

  test("the preview pane slides in and views fade in", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "art/textures/texture.png" });
    await motionOn(page);
    const pane = page.getByRole("complementary", { name: "Preview" });
    await expect(pane).toBeVisible();
    expect(await motion(pane)).toMatchObject({ name: "slide-in-right", duration: 0.2 });
    expect(await motion(page.locator("main .view-in"))).toMatchObject({ name: "view-slide", duration: 0.16 });
  });

  test("tool steps open by height and the sidebar highlight slides", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await motionOn(page);
    const body = page.locator("main .steps-body").first();
    expect((await motion(body)).transition).toContain("grid-template-rows");
    const glide = page.locator(".side .glide");
    await expect(glide).toHaveClass(/on/);
    // It appears in place first, then slides to the next chat picked.
    await page.locator(".side .thread").first().click();
    await expect(glide).not.toHaveClass(/snap/);
    expect((await motion(glide)).transition).toContain("transform");
  });

  for (const how of ["system", "setting"] as const) {
    test(`reduced motion (${how}) turns the animations off`, async ({ app, page }) => {
      await app.open({ view: "review", pending: [CIGARETTE_TX], previewFiles: true, previewPath: "art/textures/texture.png" });
      if (how === "setting") {
        await motionOn(page);
        await page.evaluate(() => document.documentElement.setAttribute("data-reduce-motion", ""));
      } else await page.emulateMedia({ reducedMotion: "reduce" });

      const card = page.locator(`main [data-card="${CIGARETTE_TX}"]`);
      await expect(card).toBeVisible();
      expect((await motion(card)).duration).toBeLessThanOrEqual(0.001);
      expect((await motion(page.getByRole("complementary", { name: "Preview" }))).duration).toBeLessThanOrEqual(0.001);

      await page.locator(".side .ws").click();
      expect((await motion(page.getByRole("menu"))).duration).toBeLessThanOrEqual(0.001);
      await page.keyboard.press("Escape");

      await card.getByRole("button", { name: "Accept" }).click();
      const toast = page.locator("[data-sonner-toast]").first();
      await expect(toast).toBeVisible();
      const t = await motion(toast);
      expect(t.duration).toBeLessThanOrEqual(0.001);
      expect(t.transitionDuration.split(",").every((d) => parseFloat(d) <= 0.001)).toBe(true);
    });
  }
});
