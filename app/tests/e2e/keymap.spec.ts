// The keymap (src/lib/keymap.svelte.ts): every shortcut has ⌘ (Ctrl), the view tabs
// follow their shown order, and Settings › Keyboard shortcuts rebinds a command
// for the key handler, the tooltips, the palette, the ⌘/ sheet and the menu bar.
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, expect, test, type AppDriver } from "./mock";

const A = "bfd855c8252849949d21f3e5bf8bb084";
const B = "98bd3dd2f9e44ab69046ac8392bda8ec";
const PENDING = [A, B, CIGARETTE_TX];

const tab = (page: Page, name: string) => page.locator(".segnav button", { hasText: name });
const keys = (page: Page) => page.getByRole("region", { name: "Keyboard shortcuts" });
const row = (page: Page, id: string) => keys(page).locator(`[data-command="${id}"]`);
const combo = (page: Page, label: string) => keys(page).getByRole("button", { name: `Shortcut for ${label}`, exact: true });
const title = (page: Page) => page.locator("h1.chat-title");
const palette = (page: Page) => page.getByRole("dialog", { name: "Command menu" });
const sheet = (page: Page) => page.getByRole("dialog", { name: "Keyboard shortcuts" });
/** The keymap the menu bar was last rebuilt from (menu.rs set_menu_bindings). */
async function menuBindings(app: AppDriver) {
  return (await app.calls("set_menu_bindings")).at(-1)?.args as { bindings: Record<string, string | null>; tabs: string[] } | undefined;
}
async function openSettings(page: Page) {
  await page.keyboard.press("ControlOrMeta+,");
  await page.getByRole("tab", { name: "Keyboard shortcuts" }).click();
  await expect(keys(page)).toBeVisible();
}
/** Click a command's keys in Settings and press a new combo. */
async function record(page: Page, label: string, press: string) {
  await combo(page, label).click();
  await expect(combo(page, label)).toHaveText("Press keys…");
  await page.keyboard.press(press);
}
const blur = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

test.describe("keymap", () => {
  test("no plain letter or digit does anything outside a field", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: PENDING, view: "review" });
    await page.locator(`main [data-card="${A}"]`).first().click();
    const selected = page.locator('main [data-card][aria-pressed="true"]');
    await expect(selected).toHaveAttribute("data-card", A);
    for (const view of ["Review", "Chat"]) {
      await tab(page, view).click();
      await blur(page);
      for (const k of [..."abcdefghijklmnopqrstuvwxyz0123456789"]) await page.keyboard.press(k);
      await page.waitForTimeout(150);
      await expect(tab(page, view)).toHaveAttribute("aria-current", "page");
      await expect(palette(page)).toHaveCount(0);
      await expect(sheet(page)).toHaveCount(0);
      await expect(page.getByRole("search", { name: "Find in chat" })).toHaveCount(0);
      if (view === "Review") await expect(selected).toHaveAttribute("data-card", A);
      else await expect(title(page)).toContainText("smoking cigarettes");
    }
    for (const cmd of ["decide", "revert_change", "cancel_turn", "send_message", "play_start", "open_project_in_godot"]) expect(await app.calls(cmd), cmd).toHaveLength(0);
    await expect(page.getByRole("heading", { name: "3 waiting for you" })).toHaveCount(0); // still in Chat
    await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
  });

  test("no keycap shows on buttons and rows; the shortcuts are in the tooltips", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: PENDING, view: "review" });
    await expect(page.locator("main .kbd, .segnav .kbd, aside .kbd")).toHaveCount(0);
    await expect(page.locator(".newchat")).toHaveAttribute("title", /^New chat \((⌘N|Ctrl\+N)\)$/);
    await page.locator(`main [data-card="${A}"]`).first().click();
    const insp = page.getByRole("complementary", { name: "Inspector" });
    await expect(insp.getByRole("button", { name: "Accept" })).toHaveAttribute("title", /^Accept \((⌘↩|Ctrl\+Enter)\)$/);
    await expect(insp.getByRole("button", { name: "Discard" })).toHaveAttribute("title", /^Discard \((⌘⌫|Ctrl\+Backspace)\)$/);
    await expect(tab(page, "Assets")).toHaveAttribute("title", /^Assets \((⌘3|Ctrl\+3)\)$/);
  });

  test("⌘↩, ⌘⌫ and ⌘Z accept, discard and undo; in a field they stay the field's own", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: PENDING, view: "review" });
    await page.locator(`main [data-card="${A}"]`).first().click();
    await expect(page.locator(`main [data-card="${A}"]`)).toHaveAttribute("aria-pressed", "true");
    await blur(page);
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await app.calls("decide")).map((c) => c.args), { timeout: 8000 }).toEqual([{ project: PROJECT, transactionId: A, accept: true }]);
    await page.keyboard.press("ControlOrMeta+Backspace");
    await expect(page.locator("[data-sonner-toast]", { hasText: "Discarded" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "1 waiting for you" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.locator("[data-sonner-toast]", { hasText: "Discard undone" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
    // In the composer, ⌘Z is the text's own undo.
    await page.keyboard.press("ControlOrMeta+1");
    const box = page.getByLabel("Message");
    await box.fill("half a thought");
    await box.press("ControlOrMeta+z");
    await page.waitForTimeout(150);
    expect(await app.calls("revert_change")).toHaveLength(0);
    // ⌘↩ there sends; it doesn't accept the selected change.
    await box.fill("Make the lamp brighter");
    await box.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect(await app.calls("decide")).toHaveLength(1);
    // The accept was sent when its Undo window passed: ⌘Z doesn't revert it (Revert does).
    await blur(page);
    await page.keyboard.press("ControlOrMeta+z");
    await page.waitForTimeout(150);
    expect(await app.calls("revert_change")).toHaveLength(0);
  });

  test("⌘1–⌘8 go to the tab at that place and ⌘9 to the last, from anywhere", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const order = ["Chat", "Review", "Assets", "Files", "Timeline", "Whiteboard", "Team", "Export"];
    for (const [i, name] of [...order.entries()].reverse()) {
      await page.keyboard.press(`ControlOrMeta+${i + 1}`);
      await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
    }
    await page.keyboard.press("ControlOrMeta+9");
    await expect(tab(page, "Export")).toHaveAttribute("aria-current", "page");
    // Export is the eighth and the last tab: ⌘8 and ⌘9 both open it.
    await page.keyboard.press("ControlOrMeta+6");
    await expect(tab(page, "Whiteboard")).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+8");
    await expect(tab(page, "Export")).toHaveAttribute("aria-current", "page");
    // From the composer…
    await page.keyboard.press("ControlOrMeta+1");
    await page.getByLabel("Message").fill("half a thought");
    await page.getByLabel("Message").press("ControlOrMeta+3");
    await expect(tab(page, "Assets")).toHaveAttribute("aria-current", "page");
    // …and from a code view.
    await page.keyboard.press("ControlOrMeta+4");
    await expect(page.getByTestId("file-tree").getByRole("treeitem", { name: /^game/ })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+p");
    const quick = page.getByRole("dialog", { name: "Quick open" });
    await quick.getByLabel("File name").fill("hud.gd");
    await expect(quick.locator(".cmdk-item").first()).toBeVisible({ timeout: 10_000 });
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("code-view")).toBeVisible();
    // Typing in the editor: the tab keys still switch tabs.
    await page.getByTestId("code-view").locator(".cm-content").click();
    await page.keyboard.press("ControlOrMeta+2");
    await expect(tab(page, "Review")).toHaveAttribute("aria-current", "page");
    // The menu bar has one item per tab, in that order.
    expect((await menuBindings(app))?.tabs).toEqual(order);
  });

  test("a tab added later shifts the indexes; ⌘9 picks the new last tab; menu and sheet follow", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.evaluate(() => (window as unknown as { __joineryAddTab: (v: string, l: string) => void }).__joineryAddTab("addons", "Later"));
    await expect(page.locator(".segnav button[aria-current]")).toHaveText(["Chat", /Review/, "Assets", "Files", "Timeline", "Whiteboard", "Team", "Export", "Later"]);
    // A ninth tab: ⌘8 stays the eighth (Export), ⌘9 is the new last one.
    await page.keyboard.press("ControlOrMeta+8");
    await expect(tab(page, "Export")).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+6");
    await expect(tab(page, "Whiteboard")).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+9");
    await expect(tab(page, "Later")).toHaveAttribute("aria-current", "page");
    await expect(tab(page, "Later")).toHaveAttribute("title", /^Later \((⌘9|Ctrl\+9)\)$/);
    await expect.poll(async () => (await menuBindings(app))?.tabs.at(-1)).toBe("Later");
    expect((await menuBindings(app))?.bindings).toMatchObject({ "tab-8": "CmdOrCtrl+8", "tab-last": "CmdOrCtrl+9" });
    await page.keyboard.press("ControlOrMeta+/");
    await expect(sheet(page).locator('[data-shortcut="tab-8"]')).toContainText(/Tab 8: Export\s*(⌘8|Ctrl\+8)/);
    await expect(sheet(page).locator('[data-shortcut="tab-last"]')).toContainText(/Last tab: Later\s*(⌘9|Ctrl\+9)/);
  });

  test("Settings lists every command, grouped, with a search", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await openSettings(page);
    for (const g of ["General", "Window", "Chat", "Review", "Changes", "Files", "Whiteboard", "Projects", "Run"]) await expect(keys(page).getByRole("group", { name: g })).toBeVisible();
    await expect(combo(page, "New chat")).toHaveText(/^(⌘N|Ctrl\+N)$/);
    await expect(row(page, "settings")).toContainText(/(⌘,|Ctrl\+,)/);
    await expect(row(page, "settings").getByRole("button")).toHaveCount(0); // fixed
    await keys(page).getByLabel("Search shortcuts").fill("discard");
    await expect(keys(page).locator("[data-command]")).toHaveCount(1);
    await expect(row(page, "review-discard")).toBeVisible();
  });

  test("a rebinding runs on the new combo, shows in tooltips, the palette and the sheet, and rebuilds the menu", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect.poll(async () => (await menuBindings(app))?.bindings["new-chat"]).toBe("CmdOrCtrl+N");
    await openSettings(page);
    await record(page, "New chat", "ControlOrMeta+Shift+k");
    await expect(combo(page, "New chat")).toHaveText(/^(⇧⌘K|Ctrl\+Shift\+K)$/);
    await expect.poll(async () => (await menuBindings(app))?.bindings["new-chat"]).toBe("CmdOrCtrl+Shift+K");
    await page.keyboard.press("ControlOrMeta+,");
    await expect(tab(page, "Chat")).toHaveAttribute("aria-current", "page");
    // The old combo does nothing; the new one runs it.
    await page.keyboard.press("ControlOrMeta+n");
    await page.waitForTimeout(100);
    await expect(title(page)).toContainText("smoking cigarettes");
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await expect(title(page)).toHaveText("New chat");
    await expect(page.locator(".newchat")).toHaveAttribute("title", /^New chat \((⇧⌘K|Ctrl\+Shift\+K)\)$/);
    await page.keyboard.press("ControlOrMeta+k");
    await palette(page).getByLabel("Command").fill("new chat");
    await expect(palette(page).locator(".cmdk-item").first()).toContainText(/New chat\s*(⇧⌘K|Ctrl\+Shift\+K)/);
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+/");
    await expect(sheet(page).locator('[data-shortcut="new-chat"] .kbd')).toHaveText(/^(⇧⌘K|Ctrl\+Shift\+K)$/);
  });

  test("a combo another command has asks to swap; Cancel keeps both", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await openSettings(page);
    const clash = keys(page).getByRole("alertdialog", { name: "Shortcut conflict" });
    await record(page, "New chat", "ControlOrMeta+k");
    await expect(clash).toContainText(/^(⌘K|Ctrl\+K) is already Command palette — swap\?/);
    await clash.getByRole("button", { name: "Cancel" }).click();
    await expect(clash).toHaveCount(0);
    await expect(combo(page, "New chat")).toHaveText(/^(⌘N|Ctrl\+N)$/);
    await expect(combo(page, "Command palette")).toHaveText(/^(⌘K|Ctrl\+K)$/);
    await record(page, "New chat", "ControlOrMeta+k");
    await clash.getByRole("button", { name: "Swap" }).click();
    await expect(combo(page, "New chat")).toHaveText(/^(⌘K|Ctrl\+K)$/);
    await expect(combo(page, "Command palette")).toHaveText(/^(⌘N|Ctrl\+N)$/);
    await expect.poll(async () => (await menuBindings(app))?.bindings).toMatchObject({ "new-chat": "CmdOrCtrl+K", palette: "CmdOrCtrl+N" });
    await page.keyboard.press("ControlOrMeta+,");
    await page.keyboard.press("ControlOrMeta+n");
    await expect(palette(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+k");
    await expect(title(page)).toHaveText("New chat");
  });

  test("reset one puts back its keys and the command it swapped with; reset all puts back every one", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await openSettings(page);
    await record(page, "New chat", "ControlOrMeta+k");
    await keys(page).getByRole("button", { name: "Swap" }).click();
    await expect(combo(page, "Command palette")).toHaveText(/^(⌘N|Ctrl\+N)$/);
    await keys(page).getByRole("button", { name: "Reset New chat" }).click();
    await expect(combo(page, "New chat")).toHaveText(/^(⌘N|Ctrl\+N)$/);
    await expect(combo(page, "Command palette")).toHaveText(/^(⌘K|Ctrl\+K)$/);
    await expect(keys(page).getByRole("button", { name: /^Reset (?!all)/ })).toHaveCount(0);
    await expect(keys(page).getByRole("button", { name: "Reset all" })).toBeDisabled();
    await record(page, "Find in chat", "ControlOrMeta+Shift+y");
    await record(page, "Play the main scene", "ControlOrMeta+Alt+r");
    await expect(combo(page, "Find in chat")).toHaveText(/^(⇧⌘Y|Ctrl\+Shift\+Y)$/);
    await keys(page).getByRole("button", { name: "Reset all" }).click();
    await expect(combo(page, "Find in chat")).toHaveText(/^(⌘F|Ctrl\+F)$/);
    await expect(combo(page, "Play the main scene")).toHaveText(/^(⌘R|Ctrl\+R)$/);
    await expect(keys(page).getByRole("button", { name: "Reset all" })).toBeDisabled();
    await expect.poll(async () => (await menuBindings(app))?.bindings).toMatchObject({ find: "CmdOrCtrl+F", play: "CmdOrCtrl+R" });
    expect(await page.evaluate(() => localStorage.getItem("joinery.keys"))).toBeNull();
  });

  test("reserved combos and plain keys are refused; Esc stops recording and stays in Settings", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await openSettings(page);
    const note = row(page, "new-chat").getByRole("alert");
    for (const [press, said] of [["ControlOrMeta+q", /(⌘Q|Ctrl\+Q) is reserved/], ["ControlOrMeta+m", /(⌘M|Ctrl\+M) is reserved/], ["ControlOrMeta+,", /(⌘,|Ctrl\+,) is reserved/], ["x", /Shortcuts use (⌘|Ctrl) with another key/]] as const) {
      await record(page, "New chat", press);
      await expect(note).toHaveText(said);
      await expect(combo(page, "New chat")).toHaveText("Press keys…");
      await page.keyboard.press("Escape");
      await expect(combo(page, "New chat")).toHaveText(/^(⌘N|Ctrl\+N)$/);
    }
    await expect(keys(page)).toBeVisible();
    await expect(page.locator(".side-foot").getByRole("button", { name: "Settings" })).toHaveAttribute("aria-pressed", "true");
    expect(await page.evaluate(() => localStorage.getItem("joinery.keys"))).toBeNull();
  });

  test("bindings are kept on this computer across a reload", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await openSettings(page);
    await record(page, "New chat", "ControlOrMeta+Shift+k");
    await expect(combo(page, "New chat")).toHaveText(/^(⇧⌘K|Ctrl\+Shift\+K)$/);
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await expect.poll(async () => (await menuBindings(app))?.bindings["new-chat"]).toBe("CmdOrCtrl+Shift+K");
    await page.keyboard.press("ControlOrMeta+Shift+k");
    await expect(title(page)).toHaveText("New chat");
    await openSettings(page);
    await expect(combo(page, "New chat")).toHaveText(/^(⇧⌘K|Ctrl\+Shift\+K)$/);
  });
});
