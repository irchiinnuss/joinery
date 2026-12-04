// Throwaway: every screen in both themes for the unslop audit.
//   UNSLOP=1 npx playwright test unslop-shots --workers=4
// With UNSLOP_CSS=<file> and UNSLOP_OUT=<dir name> the proposal's tokens are
// injected over the app's --color-* variables and the shots go to
// design/unslop/<UNSLOP_OUT>/ instead of design/unslop/shots/.
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test, type MockOptions } from "./mock";
import type { Page } from "@playwright/test";

const NOW = new Date("2026-11-29T20:00:00Z");
const CSS = process.env.UNSLOP_CSS;
const dir = `../design/unslop/${process.env.UNSLOP_OUT ?? "shots"}`;

test.skip(!process.env.UNSLOP, "set UNSLOP=1");

for (const theme of ["dark", "light"] as const) {
  test.describe(`unslop ${theme}`, () => {
    test.beforeEach(async ({ page }) => {
      await page.clock.setFixedTime(NOW);
    });
    const open = async (app: { open: (o: MockOptions) => Promise<void> }, page: Page, opts: MockOptions) => {
      await app.open({ theme, ...opts });
      if (CSS) await page.addStyleTag({ path: CSS });
    };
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
        await open(app, page, opts);
        await expect(page.locator(wait).first()).toBeVisible();
        await shot(page, name);
      });
    }

    // The chat is document style (layout B) now; the before set has A and C too.
    test("chat b", async ({ app, page }) => {
      await open(app, page, { chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
      await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toBeVisible();
      await shot(page, "chat-b");
    });

    test("toast", async ({ app, page }) => {
      await open(app, page, { view: "review", pending: ["bfd855c8252849949d21f3e5bf8bb084", CIGARETTE_TX] });
      await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
      await page.keyboard.press("ControlOrMeta+Enter");
      await expect(page.locator("[data-sonner-toast]").first()).toBeVisible();
      await shot(page, "toast");
    });

    test("projects first run", async ({ app, page }) => {
      await open(app, page, { project: null });
      await page.getByRole("option", { name: /Claude Code/ }).click();
      await expect(page.getByRole("heading", { name: "Make your first game" })).toBeVisible();
      await shot(page, "projects-empty");
    });

    test("review and overlays", async ({ app, page }) => {
      await open(app, page, { view: "review", pending: ["bfd855c8252849949d21f3e5bf8bb084", CIGARETTE_TX] });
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
      await open(app, page, { view: "assets", previewFiles: true });
      await expect(page.locator(".acard").first()).toBeVisible();
      await shot(page, "assets");
    });

    test("preview pane", async ({ app, page }) => {
      await open(app, page, { view: "assets", previewFiles: true, previewPath: "art/textures/texture.png" });
      await expect(page.getByTestId("image-size")).toHaveText(/64 × 64 px/);
      await shot(page, "preview");
    });

    test("settings", async ({ app, page }) => {
      await open(app, page, { view: "timeline" });
      await page.locator(".side-foot").getByRole("button", { name: "Settings" }).click();
      await expect(page.getByText("Reply mode")).toBeVisible({ timeout: 15_000 });
      await shot(page, "settings");
    });

    test("wizard", async ({ app, page }) => {
      await open(app, page, { project: null, storage: { "joinery.agent": "claude" } });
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
