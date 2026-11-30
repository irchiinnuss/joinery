// The collapsible, resizable side panes (lib/panes.svelte.ts) and the unified title bar
// (SegNav: traffic-light inset, sidebar toggle, back / forward, drag regions).
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test } from "./mock";

const sidebar = (page: Page) => page.getByRole("complementary", { name: "Sidebar" });
const inspector = (page: Page) => page.getByRole("complementary", { name: "Inspector" });
const preview = (page: Page) => page.getByRole("complementary", { name: "Preview" });
const sideToggle = (page: Page) => page.getByRole("button", { name: "Toggle sidebar" });
const rightToggle = (page: Page) => page.getByRole("button", { name: "Toggle right pane" });
const handle = (page: Page, name: "Resize sidebar" | "Resize right pane") => page.getByRole("separator", { name });
const menu = (page: Page, id: string) => page.evaluate((i) => window.__emit("menu://action", i), id);
const saved = (page: Page) => page.evaluate(() => JSON.parse(localStorage.getItem("joinery.panes:main") ?? "null"));
const width = async (page: Page, name: "Sidebar" | "Inspector") => Math.round((await page.getByRole("complementary", { name }).boundingBox())!.width);

test.describe("panes", () => {
  test("the toggles fold and unfold both panes and say so", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(sideToggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "true");

    await sideToggle(page).click();
    await expect(sidebar(page)).toHaveCount(0);
    // Still reachable: the toggle moves to the top bar, and takes the focus.
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toBeFocused();
    await sideToggle(page).click();
    await expect(sidebar(page)).toBeVisible();
    await expect(sideToggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toHaveCount(0);

    await rightToggle(page).click();
    await expect(inspector(page)).toHaveCount(0);
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "false");
    await rightToggle(page).click();
    await expect(inspector(page)).toBeVisible();
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "true");
  });

  test("⌘B, ⌥⌘B and ⌘\\ toggle the panes, as do the menu items and the palette", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sidebar(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+b");
    await expect(sidebar(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Alt+b");
    await expect(inspector(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Backslash");
    await expect(inspector(page)).toBeVisible();
    // Works while typing too.
    await page.getByLabel("Message").click();
    await page.keyboard.press("ControlOrMeta+Backslash");
    await expect(inspector(page)).toHaveCount(0);

    // The native menu (a key and its menu item within a moment count once, so wait it out).
    await page.waitForTimeout(350);
    await menu(page, "toggle-right-pane");
    await expect(inspector(page)).toBeVisible();
    await menu(page, "toggle-sidebar");
    await expect(sidebar(page)).toHaveCount(0);
    await menu(page, "toggle-sidebar");
    await expect(sidebar(page)).toBeVisible();

    await page.keyboard.press("ControlOrMeta+k");
    const pal = page.getByRole("dialog", { name: "Command menu" });
    await pal.getByLabel("Command").fill("hide sidebar");
    await expect(pal.locator(".cmdk-item").first()).toContainText(/Hide sidebar\s*(⌘B|Ctrl\+B)/);
    await page.keyboard.press("Enter");
    await expect(sidebar(page)).toHaveCount(0);

    await page.keyboard.press("ControlOrMeta+/");
    const sheet = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(sheet.locator('[data-shortcut="toggle-sidebar"] .kbd')).toHaveText(/^(⌘B|Ctrl\+B)$/);
    await expect(sheet.locator('[data-shortcut="toggle-right-pane"] .kbd')).toHaveText([/^(⌥⌘B|Ctrl\+Alt\+B)$/, /^(⌘\\|Ctrl\+\\)$/]);
  });

  test("folded panes and widths survive a reload", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await rightToggle(page).click();
    await handle(page, "Resize sidebar").focus();
    await page.keyboard.press("Shift+ArrowRight");
    expect(await saved(page)).toEqual({ side: true, right: false, sideW: 256, rightW: null });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await expect(inspector(page)).toHaveCount(0);
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "false");
    expect(await width(page, "Sidebar")).toBe(256);
  });

  test("drag an edge to resize, keys to nudge, double-click to reset", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const side = handle(page, "Resize sidebar");
    await expect(side).toHaveAttribute("aria-valuenow", "224");
    await expect(side).toHaveAttribute("aria-valuemin", "200");
    await expect(side).toHaveAttribute("aria-valuemax", "360");
    await expect(side).toHaveCSS("cursor", "col-resize");
    // A visible rule on hover.
    await side.hover();
    await expect.poll(() => side.evaluate((el) => getComputedStyle(el, "::after").opacity)).toBe("1");

    const box = (await side.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 60, box.y + 300, { steps: 4 });
    await page.mouse.up();
    await expect(side).toHaveAttribute("aria-valuenow", "284");
    expect(await width(page, "Sidebar")).toBe(284);
    // Past the limit it stops at the limit.
    await page.mouse.move(box.x + 64, box.y + 300);
    await page.mouse.down();
    await page.mouse.move(box.x + 600, box.y + 300, { steps: 4 });
    await page.mouse.up();
    await expect(side).toHaveAttribute("aria-valuenow", "360");

    await side.dblclick();
    await expect(side).toHaveAttribute("aria-valuenow", "224");
    await side.focus();
    await page.keyboard.press("ArrowRight");
    await expect(side).toHaveAttribute("aria-valuenow", "232");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(side).toHaveAttribute("aria-valuenow", "216");
    await page.keyboard.press("Home");
    await expect(side).toHaveAttribute("aria-valuenow", "200");
    await page.keyboard.press("End");
    await expect(side).toHaveAttribute("aria-valuenow", "360");
    await page.keyboard.press("Enter");
    await expect(side).toHaveAttribute("aria-valuenow", "224");

    // The right pane grows to the left.
    const right = handle(page, "Resize right pane");
    await expect(right).toHaveAttribute("aria-valuenow", "360");
    const rb = (await right.boundingBox())!;
    await page.mouse.move(rb.x + rb.width / 2, rb.y + 300);
    await page.mouse.down();
    await page.mouse.move(rb.x + rb.width / 2 - 40, rb.y + 300, { steps: 4 });
    await page.mouse.up();
    await expect(right).toHaveAttribute("aria-valuenow", "400");
    expect(await width(page, "Inspector")).toBe(400);
    await right.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(right).toHaveAttribute("aria-valuenow", "408");
    await right.dblclick();
    await expect(right).toHaveAttribute("aria-valuenow", "360");
  });

  test("picking a change or an asset opens a folded right pane; the app's own selection doesn't", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX], previewFiles: true });
    await rightToggle(page).click();
    await expect(inspector(page)).toHaveCount(0);
    // Going to Review selects the first change by itself: the pane stays folded.
    await page.keyboard.press("2");
    await expect(page.locator("main [data-card]").first()).toBeVisible();
    await expect(inspector(page)).toHaveCount(0);
    await page.locator(`main [data-card="${CIGARETTE_TX}"]`).first().click();
    await expect(inspector(page)).toBeVisible();
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "true");

    await rightToggle(page).click();
    await page.keyboard.press("3");
    await page.locator('.acard[data-item="art/props/cube.glb"]').click();
    await expect(preview(page)).toBeVisible();
  });

  test("a folded right pane leaves no empty pane; an open one says so in one line", async ({ app, page }) => {
    await app.open({ empty: true });
    await expect(inspector(page).getByText("Select a change to see it here")).toBeVisible();
    await expect(inspector(page).getByRole("heading")).toHaveCount(0);
    await rightToggle(page).click();
    await expect(inspector(page)).toHaveCount(0);
    await expect(page.getByText("Select a change to see it here")).toHaveCount(0);
    await expect(page.getByText("Nothing selected")).toHaveCount(0);
  });

  test("narrow windows fold the panes and widening brings them back, unless the user toggled", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(inspector(page)).toHaveCount(0);
    await expect(sidebar(page)).toBeVisible();
    await page.setViewportSize({ width: 820, height: 800 });
    await expect(sidebar(page)).toHaveCount(0);
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(inspector(page)).toBeVisible();
    await expect(sidebar(page)).toBeVisible();

    // Closed by the user, it stays closed when the window narrows and widens again.
    await rightToggle(page).click();
    await page.setViewportSize({ width: 1000, height: 800 });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(inspector(page)).toHaveCount(0);
    // Opened by the user while narrow, it stays open there and after widening.
    await page.setViewportSize({ width: 1000, height: 800 });
    await rightToggle(page).click();
    await expect(inspector(page)).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(inspector(page)).toBeVisible();
    // Nothing scrolls sideways at the narrowest width with both panes forced open.
    await page.setViewportSize({ width: 820, height: 800 });
    await sideToggle(page).click();
    await expect(sidebar(page)).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

test.describe("title bar", () => {
  test("the empty parts of the top row drag the window; buttons never do", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const nav = page.locator(".segnav");
    await expect(nav).toHaveAttribute("data-tauri-drag-region", "");
    await expect(nav.locator(".sp")).toHaveAttribute("data-tauri-drag-region", "");
    await expect(nav.locator("button[data-tauri-drag-region], button [data-tauri-drag-region]")).toHaveCount(0);
    await expect(sidebar(page).locator("[data-tauri-drag-region]").first()).toBeAttached();
    await expect(sidebar(page).locator("button[data-tauri-drag-region], button [data-tauri-drag-region]")).toHaveCount(0);
    await sideToggle(page).click();
    await expect(nav.locator("button[data-tauri-drag-region]")).toHaveCount(0);
  });

  test("back and forward step through the chat history", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const back = page.locator(".segnav").getByRole("button", { name: "Previous chat" });
    const forward = page.locator(".segnav").getByRole("button", { name: "Next chat" });
    await expect(back).toBeDisabled();
    await expect(forward).toBeDisabled();
    await page.locator(".thread", { hasText: "also terrain can be bumpy" }).click();
    await expect(page.locator(".bar h1")).toContainText("also terrain can be bumpy");
    await expect(back).toBeEnabled();
    await back.click();
    await expect(page.locator(".bar h1")).toContainText("smoking cigarettes");
    expect((await app.calls("chat_history")).at(-1)?.args).toMatchObject({ chatId: CIGARETTE_CHAT });
    await expect(back).toBeDisabled();
    await expect(forward).toBeEnabled();
    await forward.click();
    await expect(page.locator(".bar h1")).toContainText("also terrain can be bumpy");
    await expect(forward).toBeDisabled();
  });

  test("on macOS the row leaves room for the traffic lights, except in full screen", async ({ app, page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
    await app.open({ chat: CIGARETTE_CHAT });
    // Sidebar open: the lights sit over the sidebar's title row.
    await expect(page.locator(".side-title")).toBeVisible();
    await expect(page.locator(".segnav")).not.toHaveClass(/\binset\b/);
    // Folded: they move to the top bar, before the sidebar toggle.
    await sideToggle(page).click();
    await expect(page.locator(".segnav")).toHaveClass(/\binset\b/);
    const lights = (await page.locator(".segnav .lights").boundingBox())!;
    const toggle = (await page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" }).boundingBox())!;
    expect(lights.x).toBe(0);
    expect(toggle.x).toBeGreaterThanOrEqual(lights.x + lights.width);
    // Full screen hides the lights, and the inset goes with them.
    await page.evaluate(() => {
      (window as unknown as { __fullscreen: boolean }).__fullscreen = true;
      dispatchEvent(new Event("resize"));
    });
    await expect(page.locator(".segnav")).not.toHaveClass(/\binset\b/);
    await expect(page.locator(".segnav .lights")).toHaveCount(0);
    await sideToggle(page).click();
    await expect(page.locator(".side-title")).toHaveCount(0);
  });
});
