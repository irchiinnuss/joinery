// Visual checks of the main screens, dark and light, against saved screenshots
// (tests/e2e/visual.spec.ts-snapshots). Update them with `npm run test:e2e:update`
// after an intended change, and look at the new pictures before keeping them.
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test } from "./mock";

const NOW = new Date("2026-11-29T20:00:00Z");

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(NOW);
    });

    test("chat", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`chat-${theme}.png`);
    });

    test("review with pending changes", async ({ app, page }) => {
      await app.open({ theme, view: "review", pending: ["bfd855c8252849949d21f3e5bf8bb084", CIGARETTE_TX] });
      await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`review-${theme}.png`);
    });

    test("inspector files tab", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await page.getByRole("tab", { name: /Files/ }).click();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page.getByRole("complementary", { name: "Inspector" })).toHaveScreenshot(`inspector-files-${theme}.png`);
    });

    test("asset preview", async ({ app, page }) => {
      await app.open({ theme, previewFiles: true, previewPath: "art/textures/texture.png" });
      await expect(page.getByTestId("image-size")).toHaveText(/64 × 64 px/);
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page.getByRole("complementary", { name: "Preview" })).toHaveScreenshot(`preview-${theme}.png`);
    });

    test("godot pane with accept bar", async ({ app, page }) => {
      await app.open({ theme, view: "godot", chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
      await expect(page.locator(".vp-pill")).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      // The pane only: the chat beside it settles its scroll at its own pace.
      await expect(page.getByRole("complementary", { name: "Godot" })).toHaveScreenshot(`godot-${theme}.png`);
    });

    test("assets", async ({ app, page }) => {
      await app.open({ theme, view: "assets" });
      await expect(page.locator(".acard").first()).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`assets-${theme}.png`);
    });

    test("timeline and settings", async ({ app, page }) => {
      await app.open({ theme, view: "timeline" });
      await expect(page.locator(".tl-row").first()).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`timeline-${theme}.png`);
      await page.locator(".side-foot").getByRole("button", { name: "Settings" }).click();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`settings-${theme}.png`);
    });

    test("palette", async ({ app, page }) => {
      await app.open({ theme, chat: CIGARETTE_CHAT });
      await page.keyboard.press("ControlOrMeta+k");
      await expect(page.getByRole("dialog", { name: "Command menu" })).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`palette-${theme}.png`);
    });

    test("connect and projects", async ({ app, page }) => {
      await app.open({ theme, project: null });
      await expect(page.getByRole("option", { name: /Claude Code/ })).toContainText("Signed in");
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`connect-${theme}.png`);
      await page.getByRole("option", { name: /Claude Code/ }).click();
      await expect(page.getByRole("heading", { name: "Make your first game" })).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`projects-empty-${theme}.png`);
    });

    test("projects list", async ({ app, page }) => {
      await app.open({ theme, project: null, storage: { "joinery.agent": "claude" }, recent: ["/home/dev/yard-day", "/home/dev/lantern", "/home/dev/missing-game"] });
      await expect(page.getByRole("option", { name: /Yard Day/ })).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`projects-${theme}.png`);
    });

    test("new project wizard, every step", async ({ app, page }) => {
      await app.open({ theme, project: null, storage: { "joinery.agent": "claude" } });
      await page.getByRole("button", { name: "New project" }).click();
      const d = page.getByRole("dialog", { name: "New project" });
      await expect(d.getByRole("radio").first()).toBeVisible();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`wizard-1-${theme}.png`);
      await d.getByRole("button", { name: "Next" }).click();
      await d.getByRole("button", { name: "Change the apps" }).click();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`wizard-2-${theme}.png`);
      await d.getByRole("button", { name: "Next" }).click();
      await page.waitForTimeout(250); // masks and pictures decode after layout
      await expect(page).toHaveScreenshot(`wizard-3-${theme}.png`);
    });
  });
}

