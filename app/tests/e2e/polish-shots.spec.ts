// Throwaway: before/after pictures of every screen for the polish pass.
// Run with POLISH_SHOTS=before|after npx playwright test polish-shots --workers=4
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test, type MockOptions } from "./mock";
import type { Page } from "@playwright/test";

const OUT = process.env.POLISH_SHOTS;
const NOW = new Date("2026-11-29T20:00:00Z");
const dir = `../design/polish/${OUT}`;

test.skip(!OUT, "set POLISH_SHOTS=before|after");

for (const theme of ["dark", "light"] as const) {
  test.describe(`shots ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(NOW);
    });
    const shot = async (page: Page, name: string) => {
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${dir}/${name}-${theme}.png` });
    };
    const simple: [string, MockOptions, string][] = [
      ["chat-empty", { empty: true }, "main"],
      ["review-empty", { empty: true, view: "review" }, "main"],
      ["assets-empty", { empty: true, view: "assets" }, "main"],
      ["timeline-empty", { empty: true, view: "timeline" }, "main"],
      ["timeline", { view: "timeline" }, ".tl-row"],
      ["connect", { project: null }, "text=Signed in"],
      ["projects", { project: null, storage: { "joinery.agent": "claude" }, recent: ["/home/dev/yard-day", "/home/dev/lantern", "/home/dev/missing-game"] }, "text=Yard Day"],
    ];
    for (const [name, opts, wait] of simple) {
      test(name, async ({ app, page }) => {
        await app.open({ theme, ...opts });
        await expect(page.locator(wait).first()).toBeVisible();
        await shot(page, name);
      });
    }

    for (const design of ["a", "b", "c"] as const) {
      test(`chat ${design}`, async ({ app, page }) => {
        await app.open({ theme, chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
        await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toBeVisible();
        await shot(page, `chat-${design}`);
      });
    }

    test("review and overlays", async ({ app, page }) => {
      await app.open({ theme, view: "review", pending: ["bfd855c8252849949d21f3e5bf8bb084", CIGARETTE_TX] });
      await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
      await shot(page, "review");
      await page.keyboard.press("ControlOrMeta+/");
      await shot(page, "shortcuts");
      await page.keyboard.press("Escape");
      await page.locator(".side .ws").click();
      await shot(page, "project-menu");
      await page.keyboard.press("Escape");
      await page.mouse.click(700, 600);
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByRole("dialog", { name: "Command menu" })).toBeVisible();
      await shot(page, "palette");
    });

    test("assets and preview", async ({ app, page }) => {
      await app.open({ theme, view: "assets", previewFiles: true });
      await expect(page.locator(".acard").first()).toBeVisible();
      await shot(page, "assets");
      await page.locator(".acard").first().click();
      await shot(page, "preview");
    });

    test("settings", async ({ app, page }) => {
      await app.open({ theme, view: "timeline" });
      await page.locator(".side-foot").getByRole("button", { name: "Settings" }).click();
      await shot(page, "settings");
    });

    test("wizard", async ({ app, page }) => {
      await app.open({ theme, project: null, storage: { "joinery.agent": "claude" } });
      await page.getByRole("button", { name: "New project" }).click();
      const d = page.getByRole("dialog", { name: "New project" });
      await expect(d.getByRole("radio").first()).toBeVisible();
      await shot(page, "wizard-1");
      await d.getByRole("button", { name: "Next" }).click();
      await shot(page, "wizard-2");
      await d.getByRole("button", { name: "Next" }).click();
      await shot(page, "wizard-3");
    });
  });
}
