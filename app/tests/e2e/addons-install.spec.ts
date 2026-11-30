// The Add-ons hub on a project wired to a Joinery older than add-ons (0.8.4, like
// yard-day's): a calm notice instead of the CLI's usage text, and "Use Joinery 1.0
// for this project" only after a confirm sheet. The rewire is mocked: nothing is
// repointed, and never on a real project.
import type { Page } from "@playwright/test";
import { expect, test, type AddonsMock } from "./mock";

const addons = (): AddonsMock => ({ rows: [], infos: {}, available: [] });
const openHub = (page: Page) => page.locator(".sidebar-addons-row").click();

test.describe("add-ons on an older Joinery", () => {
  test("an install without add-ons shows the notice and never calls the add-ons command", async ({ app, page }) => {
    await app.open({ addons: addons(), oldInstall: true });
    await openHub(page);
    const notice = page.locator(".too-old");
    await expect(notice).toHaveText(/This project uses Joinery 0\.8\.4 \(at ~\/joinery\)\. Add-ons need Joinery 1\.0\./);
    await expect(notice.getByRole("button", { name: "Use Joinery 1.0 for this project" })).toBeVisible();
    await expect(page.locator(".hub").getByRole("alert")).toHaveCount(0);
    await expect(page.locator(".hub")).not.toContainText("usage:");
    expect(await app.calls("addons_list")).toEqual([]);
    expect(await app.calls("use_app_install")).toEqual([]);
  });

  test("the action asks first; Cancel repoints nothing", async ({ app, page }) => {
    await app.open({ addons: addons(), oldInstall: true });
    await openHub(page);
    await page.getByRole("button", { name: "Use Joinery 1.0 for this project" }).click();
    const sheet = page.getByRole("dialog", { name: "Use Joinery 1.0 for this project" });
    await expect(sheet).toContainText("Claude Code, Codex, Gemini CLI and opencode");
    await expect(sheet).toContainText("~/joinery-rs");
    await sheet.getByRole("button", { name: "Cancel" }).click();
    await expect(sheet).toHaveCount(0);
    expect(await app.calls("use_app_install")).toEqual([]);
  });

  test("after confirming, the rewire runs and the hub reloads on the new install", async ({ app, page }) => {
    await app.open({ addons: addons(), oldInstall: true });
    await openHub(page);
    await page.getByRole("button", { name: "Use Joinery 1.0 for this project" }).click();
    await page.getByRole("dialog", { name: "Use Joinery 1.0 for this project" }).getByRole("button", { name: "Repoint hooks" }).click();
    await expect.poll(async () => (await app.calls("use_app_install")).map((c) => c.args)).toEqual([{ project: "/home/dev/yard-day" }]);
    await expect(page.locator(".too-old")).toHaveCount(0);
    await expect.poll(async () => (await app.calls("addons_list")).length).toBeGreaterThan(0);
    await expect(page.getByText("No add-ons yet. Add one from its manifest file.")).toBeVisible();
  });

  test("a failing add-ons command is one line with Details and Retry, not a red dump", async ({ app, page }) => {
    const stderr = "usage: joinery [-h] [--version]\n               {package,launch,...}\njoinery: error: argument command: invalid choice: 'addons'";
    await app.open({
      addons: { ...addons(), fail: { addons_list: { message: "`joinery addons` failed (exit code 2).", command: "joinery addons list --project /home/dev/yard-day", code: 2, stderr } as unknown as string } },
    });
    await openHub(page);
    const alert = page.locator(".hub").getByRole("alert");
    await expect(alert).toHaveText("Couldn't read the add-ons.");
    await expect(page.locator(".hub")).not.toContainText("usage:");
    await page.locator(".hub .error-notice").getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("dialog", { name: "Details" }).locator('[data-field="output"]')).toContainText("invalid choice: 'addons'");
    await page.keyboard.press("Escape");
    await page.locator(".hub .error-notice").getByRole("button", { name: "Retry" }).click();
    await expect.poll(async () => (await app.calls("addons_list")).length).toBeGreaterThan(1);
  });
});
