// The app's own context menu (components/ContextMenu.svelte, lib/contextMenu.svelte.ts):
// the webview's default menu never shows; each target offers its own actions.
import { CIGARETTE_CHAT, PROJECT, expect, test } from "./mock";

const menu = (page: import("@playwright/test").Page) => page.getByTestId("context-menu");

test.describe("context menu", () => {
  test("the default menu never shows: a right-click on plain chrome opens nothing", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const prevented = await page.evaluate(() => {
      const e = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 600, clientY: 20 });
      document.querySelector(".segnav")!.dispatchEvent(e);
      return e.defaultPrevented;
    });
    expect(prevented).toBe(true);
    await expect(menu(page)).toHaveCount(0);
  });

  test("a chat row: Open, Rename…, Copy title, Delete…; arrows move, Esc closes and gives focus back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const row = page.locator(".thread").first();
    const title = (await row.locator(".tt").innerText()).trim();
    await row.click({ button: "right" });
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).locator(".menu-item .label")).toHaveText(["Open", "Rename…", "Copy title", "Delete…"]);
    // The first item has focus; arrows wrap.
    await expect(menu(page).getByRole("menuitem", { name: "Open" })).toBeFocused();
    await page.keyboard.press("ArrowUp");
    await expect(menu(page).getByRole("menuitem", { name: "Delete…" })).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await expect(menu(page).getByRole("menuitem", { name: "Open" })).toBeFocused();
    await page.keyboard.press("End");
    await expect(menu(page).getByRole("menuitem", { name: "Delete…" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);

    // Rename through the dialog.
    await row.click({ button: "right" });
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const dialog = page.getByRole("dialog", { name: "Rename chat" });
    await expect(dialog.getByLabel("Name")).toHaveValue(title);
    await dialog.getByLabel("Name").fill("Lawn smoke");
    await dialog.getByRole("button", { name: "Rename" }).click();
    expect((await app.calls("chat_rename"))[0].args).toMatchObject({ project: PROJECT, title: "Lawn smoke" });
    await expect(page.locator(".thread .tt", { hasText: "Lawn smoke" })).toBeVisible();
  });

  test("Delete… asks first, then deletes and refreshes the list", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const rows = page.locator(".thread");
    const n = await rows.count();
    await rows.first().click({ button: "right" });
    await menu(page).getByRole("menuitem", { name: "Delete…" }).click();
    const dialog = page.getByRole("dialog", { name: "Delete chat?" });
    await dialog.getByRole("button", { name: "Delete" }).click();
    expect(await app.calls("chat_delete")).toHaveLength(1);
    await expect(rows).toHaveCount(n - 1);
  });

  test("an asset card: Open, Add to chat, Open in its app, Show in Finder/file manager, Copy path", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, view: "assets" });
    const card = page.locator(".acard").first();
    await card.click({ button: "right" });
    const items = menu(page).locator(".menu-item .label");
    await expect(items.first()).toHaveText("Open");
    await expect(items.nth(1)).toHaveText("Add to chat");
    await expect(menu(page).getByRole("menuitem", { name: /^Show in / })).toBeVisible();
    await expect(menu(page).getByRole("menuitem", { name: "Copy path" })).toBeVisible();
    await menu(page).getByRole("menuitem", { name: /^Show in / }).click();
    expect((await app.calls("files_reveal")).length).toBe(1);
  });

  test("a text field gets Cut, Copy, Paste, Select all; Paste reads the clipboard", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.evaluate(() => ((window as unknown as { __clipboard: string }).__clipboard = "pasted words"));
    const box = page.locator("main textarea").first();
    await box.fill("");
    await box.click({ button: "right" });
    await expect(menu(page).locator(".menu-item .label")).toHaveText(["Cut", "Copy", "Paste", "Select all"]);
    // Nothing selected: Cut and Copy are off.
    await expect(menu(page).getByRole("menuitem", { name: "Cut" })).toBeDisabled();
    await menu(page).getByRole("menuitem", { name: "Paste" }).click();
    await expect(box).toHaveValue("pasted words");
    await box.click({ button: "right" });
    await menu(page).getByRole("menuitem", { name: "Select all" }).click();
    expect(await box.evaluate((el: HTMLTextAreaElement) => el.selectionEnd - el.selectionStart)).toBe("pasted words".length);
  });

  test("selected text gets Copy", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const p = page.locator("main .prose p").first();
    await p.selectText();
    await p.click({ button: "right" });
    await expect(menu(page).locator(".menu-item .label")).toHaveText(["Copy"]);
  });
});
