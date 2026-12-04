// Errors: a toast is one short human line; the command, exit code and stderr are
// behind its Details button (components/ErrorDetails.svelte), never in the toast.
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, PROJECT, expect, test } from "./mock";

const USAGE = [
  "usage: joinery [-h] [--version]",
  "               {package,notifier,launch,diagnostics,bootstrap,update-addon,transactions,hook,new,game}",
  "               ...",
  "joinery launch: error: unrecognized arguments: --editor",
].join("\n");
const LAUNCH_FAILED = {
  message: "`joinery launch` failed (exit code 2).",
  command: `joinery launch --editor --project ${PROJECT}`,
  code: 2,
  stderr: USAGE,
};
const godotButton = (page: Page) => page.locator(".segnav").getByRole("button", { name: "Open in Godot" });
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]", { hasText: text });

test.describe("error details", () => {
  test("a failing command shows one short line, and Details shows the whole stderr", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { open_project_in_godot: LAUNCH_FAILED } });
    await godotButton(page).click();
    const t = toast(page, "Couldn't open Godot");
    await expect(t).toHaveAttribute("data-type", "error");
    // No usage text, no stderr, no command in the toast itself.
    await expect(t).not.toContainText("usage:");
    await expect(t).not.toContainText("unrecognized arguments");
    await expect(t).not.toContainText("exit code");
    await expect(t.getByRole("button", { name: "Retry" })).toBeVisible();
    await t.getByRole("button", { name: "Details" }).click();
    const sheet = page.getByRole("dialog", { name: "Details" });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByRole("heading")).toHaveText("Couldn't open Godot");
    await expect(sheet.locator('[data-field="command"]')).toHaveText(LAUNCH_FAILED.command);
    await expect(sheet.locator('[data-field="code"]')).toHaveText("2");
    await expect(sheet.locator('[data-field="output"]')).toHaveText(USAGE);
    // Monospace and scrollable.
    const pre = sheet.locator('[data-field="output"]');
    expect(await pre.evaluate((el) => getComputedStyle(el).fontFamily)).toMatch(/mono/i);
    expect(await pre.evaluate((el) => getComputedStyle(el).overflowY)).toBe("auto");
    // Esc closes it.
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
  });

  test("Copy puts the command, exit code and stderr on the clipboard", async ({ app, page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await app.open({ chat: CIGARETTE_CHAT, fail: { open_project_in_godot: LAUNCH_FAILED } });
    await godotButton(page).click();
    await toast(page, "Couldn't open Godot").getByRole("button", { name: "Details" }).click();
    const sheet = page.getByRole("dialog", { name: "Details" });
    await sheet.getByRole("button", { name: "Copy" }).click();
    await expect(sheet.getByRole("button", { name: "Copied" })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied).toContain(`$ ${LAUNCH_FAILED.command}`);
    expect(copied).toContain("exit code 2");
    expect(copied).toContain("unrecognized arguments: --editor");
  });

  test("the toast stays within its height cap, however long the error", async ({ app, page }) => {
    const long = { ...LAUNCH_FAILED, stderr: Array.from({ length: 200 }, (_, i) => `line ${i}: ${"x".repeat(120)}`).join("\n") };
    await app.open({ chat: CIGARETTE_CHAT, fail: { open_project_in_godot: long } });
    await godotButton(page).click();
    const t = toast(page, "Couldn't open Godot");
    await expect(t).toBeVisible();
    const box = await t.boundingBox();
    expect(box!.height).toBeLessThanOrEqual(96);
    await t.getByRole("button", { name: "Details" }).click();
    const pre = page.getByRole("dialog", { name: "Details" }).locator('[data-field="output"]');
    await expect(pre).toContainText("line 199:");
    // The output scrolls inside the sheet rather than growing past it.
    expect(await pre.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true);
  });

  test("raw words from an older backend are cut to one line, the rest kept for Details", async ({ app, page }) => {
    const raw = "`joinery addons` failed (exit status: 2).\nusage: joinery [-h] [--version]\njoinery: error: argument command: invalid choice: 'addons'";
    await app.open({ view: "review", pending: ["bfd855c8252849949d21f3e5bf8bb084"], fail: { decide: raw } });
    await page.keyboard.press("ControlOrMeta+Enter");
    const t = toast(page, "Couldn't accept the change");
    await expect(t).toBeVisible();
    await expect(t).not.toContainText("usage:");
    await t.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("dialog", { name: "Details" }).locator('[data-field="output"]')).toContainText("invalid choice: 'addons'");
  });

  test("a short error of its own words reads under the line, with no Details", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { open_project_in_godot: "The Joinery editor isn't built yet." } });
    await godotButton(page).click();
    const t = toast(page, "Couldn't open Godot");
    await expect(t).toContainText("The Joinery editor isn't built yet.");
    await expect(t.getByRole("button", { name: "Details" })).toHaveCount(0);
  });
});
