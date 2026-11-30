// Every keyboard shortcut, and the native menu's items (emitted as "menu://action").
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, SMALL_CHAT, expect, test } from "./mock";

const AGENT = { "joinery.agent": "claude", "joinery.authMethod": "subscription" };
const palette = (page: Page) => page.getByRole("dialog", { name: "Command menu" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Keyboard shortcuts" });
const preview = (page: Page) => page.getByRole("complementary", { name: "Preview" });
const tab = (page: Page, name: string) => page.locator(".segnav button", { hasText: name });
const menu = (page: Page, id: string) => page.evaluate((i) => window.__emit("menu://action", i), id);

test.describe("shortcuts", () => {
  test("⌘K opens and closes the palette, also from inside it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page)).toBeVisible();
    await expect(palette(page).getByLabel("Command")).toBeFocused();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page)).toHaveCount(0);
  });

  test("⌘. stops the running turn", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }] });
    await page.getByLabel("Message").fill("Do something long");
    await page.getByRole("button", { name: "Send" }).click();
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+.");
    await expect.poll(async () => (await app.calls("cancel_turn")).length).toBe(1);
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  });

  test("⌘. with nothing running does nothing", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+.");
    await page.waitForTimeout(100);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
  });

  test("⌘, toggles settings like the cog", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await tab(page, "Review").click();
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.locator(".side-foot").getByRole("button", { name: "Settings" })).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ControlOrMeta+,");
    await expect(tab(page, "Review")).toHaveAttribute("aria-current", "page");
  });

  test("⌘N starts a new chat, also while typing", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
    await page.getByLabel("Message").fill("half a thought");
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.locator("h1.chat-title")).toHaveText("New chat");
  });

  test("plain letters are only typing, in the composer and out of it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
    const box = page.getByLabel("Message");
    await box.click();
    await page.keyboard.type("cadz2");
    await expect(box).toHaveValue("cadz2");
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
    await expect(tab(page, "Chat")).toHaveAttribute("aria-current", "page");
    expect(await app.calls("decide")).toHaveLength(0);
    // Out of the box, c is no longer a new chat: ⌘N is.
    await box.blur();
    await page.keyboard.press("c");
    await page.waitForTimeout(100);
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
  });

  test("⇧⌘N opens the new project wizard from a project", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: AGENT });
    await page.keyboard.press("ControlOrMeta+Shift+n");
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
  });

  test("⌘O opens an existing project, from a project and from the projects list", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: AGENT, pick: "/home/dev/my-game/project.godot" });
    await page.keyboard.press("ControlOrMeta+o");
    await expect(page.getByRole("dialog", { name: "Open existing project" })).toBeVisible();
    await page.getByRole("dialog", { name: "Open existing project" }).getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog", { name: "Open existing project" })).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+o");
    await expect(page.getByRole("dialog", { name: "Open existing project" })).toBeVisible();
  });

  test("the projects list's tooltips name working shortcuts", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, recent: [PROJECT] });
    const newBtn = page.locator(".topbar").getByRole("button", { name: "New project" });
    await expect(newBtn).toHaveAttribute("title", /New project \((⌘N|Ctrl\+N)\)/);
    await expect(page.locator(".topbar").getByRole("button", { name: /Open existing project/ })).toHaveAttribute("title", /\((⌘O|Ctrl\+O)\)/);
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
  });

  test("⌘1–6 switch views", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    for (const [key, name] of [["2", "Review"], ["3", "Assets"], ["4", "Files"], ["5", "Timeline"], ["6", "Whiteboard"], ["1", "Chat"]]) {
      await page.keyboard.press(`ControlOrMeta+${key}`);
      await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
    }
    // Also from the composer.
    await page.getByLabel("Message").click();
    await page.keyboard.press("ControlOrMeta+2");
    await expect(tab(page, "Review")).toHaveAttribute("aria-current", "page");
  });

  test("⌘[ and ⌘] go back and forward between opened chats", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
    await page.locator(".thread", { hasText: "Terrain bumpy" }).click();
    await expect(page.locator("h1.chat-title")).toContainText("also terrain can be bumpy");
    await page.keyboard.press("ControlOrMeta+[");
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
    await page.keyboard.press("ControlOrMeta+]");
    await expect(page.locator("h1.chat-title")).toContainText("also terrain can be bumpy");
    // From a new chat, back is the chat you were in.
    await page.keyboard.press("ControlOrMeta+n");
    await expect(page.locator("h1.chat-title")).toHaveText("New chat");
    await page.keyboard.press("ControlOrMeta+[");
    await expect(page.locator("h1.chat-title")).toContainText("also terrain can be bumpy");
    expect((await app.calls("chat_history")).at(-1)?.args).toEqual({ project: PROJECT, chatId: SMALL_CHAT });
  });

  test("⌘F finds in the chat: highlights, steps through matches, Esc closes", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator(".read .ask-b blockquote").first()).toBeVisible();
    await page.keyboard.press("ControlOrMeta+f");
    const find = page.getByRole("search", { name: "Find in chat" });
    const input = find.getByRole("textbox", { name: "Find in chat" });
    await expect(input).toBeFocused();
    await input.fill("cigarette");
    await expect(find.locator(".n")).toHaveText(/^1\/\d+$/);
    const total = Number((await find.locator(".n").textContent())!.split("/")[1]);
    expect(total).toBeGreaterThan(1);
    expect(await page.evaluate(() => CSS.highlights.get("chat-find")?.size)).toBe(total);
    await page.keyboard.press("Enter");
    await expect(find.locator(".n")).toHaveText(`2/${total}`);
    await page.keyboard.press("Shift+Enter");
    await expect(find.locator(".n")).toHaveText(`1/${total}`);
    await find.getByRole("button", { name: "Previous match" }).click();
    await expect(find.locator(".n")).toHaveText(`${total}/${total}`);
    await input.fill("no such words anywhere");
    await expect(find.locator(".n")).toHaveText("0/0");
    await page.keyboard.press("Escape");
    await expect(find).toHaveCount(0);
    expect(await page.evaluate(() => CSS.highlights.has("chat-find"))).toBe(false);
    // From another view, ⌘F goes to the chat; from the composer, it works too.
    await tab(page, "Review").click();
    await page.keyboard.press("ControlOrMeta+f");
    await expect(tab(page, "Chat")).toHaveAttribute("aria-current", "page");
    await expect(find).toBeVisible();
    await find.getByRole("button", { name: "Close find" }).click();
    await page.getByLabel("Message").click();
    await page.keyboard.press("ControlOrMeta+f");
    await expect(input).toBeFocused();
  });

  test("⌘Enter sends from the composer", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByLabel("Message").fill("Make the lamp brighter");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect((await app.calls("send_message"))[0].args).toMatchObject({ text: expect.stringContaining("Make the lamp brighter") });
  });

  test("Esc closes the palette, the preview, a popover and the sheet", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, previewPath: "art/props/cigarette.glb" });
    await expect(preview(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await expect(palette(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(palette(page)).toHaveCount(0);
    await expect(preview(page)).toBeVisible();
    // A popover closes first, the preview stays.
    await page.getByRole("button", { name: /Tools: / }).click();
    await expect(page.locator(".composer [role=menu]")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".composer [role=menu]")).toHaveCount(0);
    await expect(preview(page)).toBeVisible();
    // Then the preview, even from the composer.
    await page.getByLabel("Message").click();
    await page.keyboard.press("Escape");
    await expect(preview(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+/");
    await expect(sheet(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
  });

  test("⌘W closes the preview", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, previewPath: "art/props/cigarette.glb" });
    await expect(preview(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+w");
    await expect(preview(page)).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Inspector" })).toBeVisible();
    await expect(tab(page, "Chat")).toHaveAttribute("aria-current", "page");
  });

  test("⌘/ shows every shortcut, grouped", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+/");
    const s = sheet(page);
    await expect(s).toBeVisible();
    for (const g of ["General", "Window", "Projects", "Chat", "Review", "Changes", "Files", "Whiteboard"]) await expect(s.getByRole("region", { name: g })).toBeVisible();
    await expect(s.locator('[data-shortcut="palette"] .kbd')).toHaveText(/^(⌘K|Ctrl\+K)$/);
    await expect(s.locator('[data-shortcut="new-project"] .kbd')).toHaveText(/^(⇧⌘N|Ctrl\+Shift\+N)$/);
    await page.keyboard.press("ControlOrMeta+/");
    await expect(s).toHaveCount(0);
  });

  test("the palette shows the shortcuts it can run", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+k");
    await palette(page).getByLabel("Command").fill("keyboard shortcuts");
    await expect(palette(page).locator(".cmdk-item").first()).toContainText(/Keyboard shortcuts\s*(⌘\/|Ctrl\+\/)/);
    await page.keyboard.press("Enter");
    await expect(sheet(page)).toBeVisible();
  });

  test("the search button's tooltip names the palette shortcut for this platform; no keycap shows", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator(".segnav .srch")).toHaveAttribute("title", /^Search \((⌘K|Ctrl\+K)\)$/);
    await expect(page.locator(".segnav .srch .kbd")).toHaveCount(0);
  });

  test("menu items run the same actions as the keys", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: AGENT });
    await menu(page, "tab-2");
    await expect(tab(page, "Review")).toHaveAttribute("aria-current", "page");
    await menu(page, "tab-1");
    await expect(tab(page, "Chat")).toHaveAttribute("aria-current", "page");
    await menu(page, "palette");
    await expect(palette(page)).toBeVisible();
    await menu(page, "palette");
    await expect(palette(page)).toHaveCount(0);
    await menu(page, "settings");
    await expect(page.locator(".side-foot").getByRole("button", { name: "Settings" })).toHaveAttribute("aria-pressed", "true");
    await menu(page, "settings");
    await expect(tab(page, "Chat")).toHaveAttribute("aria-current", "page");
    await menu(page, "find");
    await expect(page.getByRole("search", { name: "Find in chat" })).toBeVisible();
    await menu(page, "close");
    await expect(page.getByRole("search", { name: "Find in chat" })).toHaveCount(0);
    await menu(page, "shortcuts");
    await expect(sheet(page)).toBeVisible();
    await menu(page, "close");
    await expect(sheet(page)).toHaveCount(0);
    await menu(page, "new-chat");
    await expect(page.locator("h1.chat-title")).toHaveText("New chat");
    await menu(page, "chat-back");
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
    await menu(page, "new-project");
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
  });

  test("a key and its menu item arriving together run once", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    // The palette toggles: run twice it would end closed. Both arrive in the same moment,
    // as when a platform hands a key to the webview and to the menu.
    await page.evaluate(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", code: "KeyK", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
      await window.__emit("menu://action", "palette");
    });
    await expect(palette(page)).toBeVisible();
  });
});
