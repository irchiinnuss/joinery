// The collapsible, resizable side panes (lib/panes.svelte.ts) and the unified title bar
// (SegNav: traffic-light inset, sidebar toggle, back / forward, drag regions). The
// sidebar never hides: collapsed, it is a 52px icon rail.
import type { Locator, Page } from "@playwright/test";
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
/** Drag a handle by dx px (with the mouse; the pointer leaves the 6px edge on the way). */
const dragBy = async (page: Page, h: Locator, dx: number) => {
  const b = (await h.boundingBox())!;
  const x = b.x + b.width / 2;
  await page.mouse.move(x, b.y + 300);
  await page.mouse.down();
  await page.mouse.move(x + dx, b.y + 300, { steps: 6 });
  await page.mouse.up();
};
/** Drag a handle's centre to x. */
const dragTo = async (page: Page, h: Locator, x: number) => {
  const b = (await h.boundingBox())!;
  await dragBy(page, h, x - (b.x + b.width / 2));
};
/** The sidebar collapsed to its rail (its width eases there) or full at `w`. */
const isRail = async (page: Page) => {
  await expect(sidebar(page)).toBeVisible();
  await expect(sidebar(page)).toHaveClass(/\brail\b/);
  await expect.poll(() => width(page, "Sidebar")).toBe(52);
};
const isFull = async (page: Page, w = 224) => {
  await expect(sidebar(page)).toBeVisible();
  await expect(sidebar(page)).not.toHaveClass(/\brail\b/);
  await expect.poll(() => width(page, "Sidebar")).toBe(w);
};

test.describe("panes", () => {
  test("the toggles switch the sidebar between full and rail, fold the right pane, and say so", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(sideToggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "true");
    await expect(sideToggle(page)).toHaveAttribute("title", /^Collapse sidebar/);

    await sideToggle(page).click();
    await isRail(page);
    // The toggle moves to the top bar, and takes the focus.
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("aria-expanded", "false");
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toHaveAttribute("title", /^Expand sidebar/);
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toBeFocused();
    await expect(sidebar(page).getByRole("button", { name: "Toggle sidebar" })).toHaveCount(0);
    // The centre starts where the rail ends.
    expect(Math.round((await page.locator("main.centre").boundingBox())!.x)).toBe(52);
    await sideToggle(page).click();
    await isFull(page);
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
    await isRail(page);
    await page.keyboard.press("ControlOrMeta+b");
    await isFull(page);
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
    await isRail(page);
    await menu(page, "toggle-sidebar");
    await isFull(page);

    await page.keyboard.press("ControlOrMeta+k");
    const pal = page.getByRole("dialog", { name: "Command menu" });
    await pal.getByLabel("Command").fill("collapse sidebar");
    await expect(pal.locator(".cmdk-item").first()).toContainText(/Collapse sidebar\s*(⌘B|Ctrl\+B)/);
    await page.keyboard.press("Enter");
    await isRail(page);
    await page.keyboard.press("ControlOrMeta+k");
    await pal.getByLabel("Command").fill("expand sidebar");
    await expect(pal.locator(".cmdk-item").first()).toContainText(/Expand sidebar\s*(⌘B|Ctrl\+B)/);
    await page.keyboard.press("Escape");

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
    expect(await saved(page)).toEqual({ side: true, right: false, sideW: 288, rightW: null });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await expect(inspector(page)).toHaveCount(0);
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "false");
    expect(await width(page, "Sidebar")).toBe(288);

    // The rail is remembered too, and expanding it again keeps the dragged width.
    await page.keyboard.press("ControlOrMeta+b");
    await isRail(page);
    expect(await saved(page)).toEqual({ side: false, right: false, sideW: 288, rightW: null });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await isRail(page);
    await page.keyboard.press("ControlOrMeta+b");
    await isFull(page, 288);

    // Dragged widths too, for both panes, saved once the drag ends.
    await rightToggle(page).click();
    await expect(inspector(page)).toBeVisible();
    await dragBy(page, handle(page, "Resize sidebar"), 40);
    await dragBy(page, handle(page, "Resize right pane"), -60);
    expect(await saved(page)).toMatchObject({ side: true, right: true, sideW: 328, rightW: 420 });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await isFull(page, 328);
    expect(await width(page, "Inspector")).toBe(420);
    await expect(handle(page, "Resize right pane")).toHaveAttribute("aria-valuenow", "420");
  });

  test("the edge: a 6px hit area with the resize cursor, a rule on hover and while dragging, above the title bar", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    for (const name of ["Resize sidebar", "Resize right pane"] as const) {
      const h = handle(page, name);
      expect(Math.round((await h.boundingBox())!.width)).toBe(6);
      await expect(h).toHaveCSS("cursor", "col-resize");
      await expect(h).toHaveCSS("user-select", "none");
      // Never a window drag region, and nothing above it takes the press, not even in the title bar's row.
      await expect(h).toHaveAttribute("data-tauri-drag-region", "false");
      expect(await h.evaluate((el) => el.closest("[data-tauri-drag-region]:not([data-tauri-drag-region='false'])"))).toBeNull();
      const b = (await h.boundingBox())!;
      for (const y of [4, 20, 300]) {
        expect(await page.evaluate(([x, y]) => document.elementFromPoint(x, y)?.getAttribute("aria-label"), [b.x + b.width / 2, y])).toBe(name);
      }
      expect(await h.evaluate((el) => getComputedStyle(el, "::after").opacity)).toBe("0");
      await h.hover();
      await expect.poll(() => h.evaluate((el) => getComputedStyle(el, "::after").opacity)).toBe("1");
    }
    // While dragging: the rule stays, the cursor holds everywhere, nothing gets selected.
    const h = handle(page, "Resize sidebar");
    const b = (await h.boundingBox())!;
    await page.mouse.move(b.x + 3, 300);
    await page.mouse.down();
    await page.mouse.move(b.x + 400, 300, { steps: 4 });
    await expect(h).toHaveClass(/\bdragging\b/);
    await expect(page.locator("html")).toHaveAttribute("data-resizing", "true");
    await expect(page.locator("main.centre")).toHaveCSS("cursor", "col-resize");
    await page.mouse.up();
    await expect(page.locator("html")).not.toHaveAttribute("data-resizing");
    expect(await page.evaluate(() => String(getSelection()))).toBe("");
  });

  test("the sidebar drags between 200 and 420px, the right pane between 320px and half the window", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const side = handle(page, "Resize sidebar");
    await expect(side).toHaveAttribute("aria-valuenow", "224");
    await expect(side).toHaveAttribute("aria-valuemin", "200");
    await expect(side).toHaveAttribute("aria-valuemax", "420");
    await dragBy(page, side, 60);
    await expect(side).toHaveAttribute("aria-valuenow", "284");
    expect(await width(page, "Sidebar")).toBe(284);
    // Past the limit it stops at the limit; the drag keeps going well off the edge.
    await dragBy(page, side, 600);
    await expect(side).toHaveAttribute("aria-valuenow", "420");
    expect(await width(page, "Sidebar")).toBe(420);
    // In towards the rail it holds at the minimum until the snap point.
    await dragBy(page, side, -(420 - 150));
    await expect(side).toHaveAttribute("aria-valuenow", "200");
    await isFull(page, 200);

    // The right pane grows to the left, up to min(720, half the window): 720 at 1440.
    const right = handle(page, "Resize right pane");
    await expect(right).toHaveAttribute("aria-valuenow", "360");
    await expect(right).toHaveAttribute("aria-valuemin", "320");
    await expect(right).toHaveAttribute("aria-valuemax", "720");
    await dragBy(page, right, -40);
    await expect(right).toHaveAttribute("aria-valuenow", "400");
    expect(await width(page, "Inspector")).toBe(400);
    await dragBy(page, right, -800);
    await expect(right).toHaveAttribute("aria-valuenow", "720");
    expect(await width(page, "Inspector")).toBe(720);
    await dragBy(page, right, 500);
    await expect(right).toHaveAttribute("aria-valuenow", "320");
    // Half the window, in a 1400px one.
    await page.setViewportSize({ width: 1400, height: 900 });
    await expect(right).toHaveAttribute("aria-valuemax", "700");
    await dragBy(page, right, -600);
    await expect(right).toHaveAttribute("aria-valuenow", "700");
    // The centre is never under 480px.
    expect(Math.round((await page.locator("main.centre").boundingBox())!.width)).toBeGreaterThanOrEqual(480);
  });

  test("dragging the sidebar in past the snap point folds it to the rail; dragging the rail out opens it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const side = handle(page, "Resize sidebar");
    await dragBy(page, side, 40);
    await expect(side).toHaveAttribute("aria-valuenow", "264");
    // In past ~120px from the window's edge: the rail, and the user's choice (saved).
    await dragTo(page, side, 100);
    await isRail(page);
    await expect(side).toHaveAttribute("aria-valuenow", "52");
    await expect(side).toHaveAttribute("aria-valuetext", "Collapsed");
    await expect(sideToggle(page)).toHaveAttribute("aria-expanded", "false");
    expect(await saved(page)).toMatchObject({ side: false, sideW: 264 });
    // The rail's edge is still there; out a little, it stays a rail.
    expect(Math.round((await side.boundingBox())!.x + 3)).toBe(52);
    await dragTo(page, side, 100);
    await isRail(page);
    // Out past it: open, at least at the minimum, following the pointer.
    await dragTo(page, side, 150);
    await isFull(page, 200);
    await dragTo(page, side, 100);
    await isRail(page);
    await dragTo(page, side, 300);
    await isFull(page, 300);
    expect(await saved(page)).toMatchObject({ side: true, sideW: 300 });
    // One drag can fold and reopen: in to the rail and back out without letting go.
    const b = (await side.boundingBox())!;
    await page.mouse.move(b.x + 3, 300);
    await page.mouse.down();
    await page.mouse.move(60, 300, { steps: 4 });
    await isRail(page);
    await page.mouse.move(260, 300, { steps: 4 });
    await page.mouse.up();
    await isFull(page, 260);
  });

  test("double-click resets an edge to its default width, the rail's edge opens it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const side = handle(page, "Resize sidebar");
    const right = handle(page, "Resize right pane");
    await dragBy(page, side, 100);
    await dragBy(page, right, -100);
    await expect(side).toHaveAttribute("aria-valuenow", "324");
    await expect(right).toHaveAttribute("aria-valuenow", "460");
    await side.dblclick();
    await expect(side).toHaveAttribute("aria-valuenow", "224");
    await right.dblclick();
    await expect(right).toHaveAttribute("aria-valuenow", "360");
    expect(await width(page, "Inspector")).toBe(360);
    expect(await saved(page)).toMatchObject({ sideW: null, rightW: null });
    await page.keyboard.press("ControlOrMeta+b");
    await isRail(page);
    await side.dblclick();
    await isFull(page, 224);
  });

  test("←/→ move a focused edge 16px, with the aria values to match", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const side = handle(page, "Resize sidebar");
    await side.focus();
    await page.keyboard.press("ArrowRight");
    await expect(side).toHaveAttribute("aria-valuenow", "240");
    await expect(side).toHaveAttribute("aria-valuetext", "240 pixels");
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(side).toHaveAttribute("aria-valuenow", "208");
    expect(await width(page, "Sidebar")).toBe(208);
    await page.keyboard.press("Shift+ArrowRight");
    await expect(side).toHaveAttribute("aria-valuenow", "272");
    await page.keyboard.press("End");
    await expect(side).toHaveAttribute("aria-valuenow", "420");
    await page.keyboard.press("Home");
    await expect(side).toHaveAttribute("aria-valuenow", "200");
    // At the minimum, ← folds it to the rail and → opens it again.
    await page.keyboard.press("ArrowLeft");
    await isRail(page);
    await expect(side).toHaveAttribute("aria-valuenow", "52");
    await expect(side).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await isFull(page, 200);
    await page.keyboard.press("Enter");
    await expect(side).toHaveAttribute("aria-valuenow", "224");

    // The right pane: ← widens it.
    const right = handle(page, "Resize right pane");
    await right.focus();
    await page.keyboard.press("ArrowLeft");
    await expect(right).toHaveAttribute("aria-valuenow", "376");
    await expect.poll(() => width(page, "Inspector")).toBe(376);
    await page.keyboard.press("ArrowRight");
    await page.keyboard.press("ArrowRight");
    await expect(right).toHaveAttribute("aria-valuenow", "344");
    await page.keyboard.press("End");
    await expect(right).toHaveAttribute("aria-valuenow", "720");
    await page.keyboard.press("Home");
    await expect(right).toHaveAttribute("aria-valuenow", "320");
    await expect(right).toHaveAttribute("aria-valuemin", "320");
    await expect(right).toHaveAttribute("aria-valuemax", "720");
  });

  test("shrinking the window clamps the panes so the centre keeps 480px; widening gives the widths back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.setViewportSize({ width: 1600, height: 900 });
    const side = handle(page, "Resize sidebar");
    const right = handle(page, "Resize right pane");
    await side.focus();
    await page.keyboard.press("End");
    await right.focus();
    await page.keyboard.press("End");
    await expect(side).toHaveAttribute("aria-valuenow", "420");
    await expect(right).toHaveAttribute("aria-valuenow", "700");
    const centre = async () => Math.round((await page.locator("main.centre").boundingBox())!.width);
    expect(await centre()).toBe(480);

    // The right pane gives way first, down to its minimum, then the sidebar.
    for (const w of [1400, 1240, 1180, 1100]) {
      await page.setViewportSize({ width: w, height: 900 });
      await expect.poll(centre).toBeGreaterThanOrEqual(480);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    }
    await page.setViewportSize({ width: 1240, height: 900 });
    await expect(right).toHaveAttribute("aria-valuenow", "340");
    expect(await width(page, "Inspector")).toBe(340);
    await expect(side).toHaveAttribute("aria-valuenow", "420");
    await page.setViewportSize({ width: 1100, height: 900 });
    await expect(right).toHaveAttribute("aria-valuenow", "320");
    await expect(side).toHaveAttribute("aria-valuenow", "300");
    await expect.poll(() => width(page, "Sidebar")).toBe(300);
    expect(await centre()).toBe(480);
    // Nothing saved changed: wide again, the widths come back.
    await page.setViewportSize({ width: 1600, height: 900 });
    await expect(side).toHaveAttribute("aria-valuenow", "420");
    await expect(right).toHaveAttribute("aria-valuenow", "700");
    // A view with no right pane gives its room to the sidebar.
    await page.setViewportSize({ width: 1100, height: 900 });
    await page.locator("body").click({ position: { x: 700, y: 400 } });
    await page.keyboard.press("ControlOrMeta+6");
    await expect(handle(page, "Resize right pane")).toHaveCount(0);
    await expect(side).toHaveAttribute("aria-valuenow", "420");
    await page.keyboard.press("ControlOrMeta+1");
    await expect(right).toHaveAttribute("aria-valuenow", "320");
    await expect(side).toHaveAttribute("aria-valuenow", "300");
    // A drag can't take the centre under 480 either.
    await dragBy(page, side, 200);
    await expect(side).toHaveAttribute("aria-valuenow", "300");
    await expect(side).toHaveAttribute("aria-valuemax", "300");
    expect(await centre()).toBe(480);
  });

  test("picking a change or an asset opens a folded right pane; the app's own selection doesn't", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX], previewFiles: true });
    await rightToggle(page).click();
    await expect(inspector(page)).toHaveCount(0);
    // Going to Review selects the first change by itself: the pane stays folded.
    await page.keyboard.press("ControlOrMeta+2");
    await expect(page.locator("main [data-card]").first()).toBeVisible();
    await expect(inspector(page)).toHaveCount(0);
    await page.locator(`main [data-card="${CIGARETTE_TX}"]`).first().click();
    await expect(inspector(page)).toBeVisible();
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "true");

    await rightToggle(page).click();
    await page.keyboard.press("ControlOrMeta+3");
    await page.locator('.acard[data-item="art/props/cube.glb"]').click();
    await expect(preview(page)).toBeVisible();
  });

  test("a folded right pane leaves no empty pane; an open one says so in one line", async ({ app, page }) => {
    // (A new chat with nothing picked folds the pane by itself: QA-046. Review has the pane.)
    await app.open({ empty: true, view: "review" });
    await expect(inspector(page).getByText("Select a change to see it here")).toBeVisible();
    await expect(inspector(page).getByRole("heading")).toHaveCount(0);
    await rightToggle(page).click();
    await expect(inspector(page)).toHaveCount(0);
    await expect(page.getByText("Select a change to see it here")).toHaveCount(0);
    await expect(page.getByText("Nothing selected")).toHaveCount(0);
  });

  test("narrow windows fold the right pane and give the rail; widening brings them back, unless the user toggled", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.setViewportSize({ width: 1000, height: 800 });
    await expect(inspector(page)).toHaveCount(0);
    await isFull(page, 208);
    await page.setViewportSize({ width: 820, height: 800 });
    await isRail(page);
    await expect(page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" })).toBeVisible();
    // The rail is the window's doing, not the user's: nothing is saved.
    expect(await saved(page)).toBeNull();
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(inspector(page)).toBeVisible();
    await isFull(page);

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
    await isRail(page);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await sideToggle(page).click();
    await isFull(page, 208);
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
    // Sidebar open: the lights sit over the sidebar's title row, the toggle right after them.
    await expect(page.locator(".side-title")).toBeVisible();
    const before = (await sideToggle(page).boundingBox())!;
    await page.evaluate(() => ((window as unknown as { __toggle: Element | null }).__toggle = document.querySelector('[data-pane-toggle="side"]')));
    await expect(page.locator(".segnav")).not.toHaveClass(/\binset\b/);
    // The rail: they sit over its top (kept clear) and overhang into the top bar,
    // which keeps the rest of their 82px (--titlebar-inset) clear before the sidebar toggle.
    await sideToggle(page).click();
    await isRail(page);
    await expect(page.locator(".side-title")).toBeVisible();
    await expect(page.locator(".side-title").getByRole("button")).toHaveCount(0);
    // Folding to the rail neither moves nor remounts the toggle.
    expect(await page.evaluate(() => document.querySelector('[data-pane-toggle="side"]') === (window as unknown as { __toggle: Element }).__toggle)).toBe(true);
    expect(await sideToggle(page).count()).toBe(1);
    expect((await sideToggle(page).boundingBox())!).toEqual(before);
    await expect(page.locator(".segnav")).toHaveClass(/\binset\b/);
    const lights = (await page.locator(".segnav .lights").boundingBox())!;
    const toggle = (await sideToggle(page).boundingBox())!;
    const mark = (await sidebar(page).getByRole("button", { name: /^Switch project/ }).boundingBox())!;
    expect(lights.x).toBe(52);
    // The lights' inset (82px) and the toggle's 32px are kept clear; the toggle sits right
    // after the lights, one fixed element whichever way the sidebar is.
    expect(lights.x + lights.width).toBe(82 + 32);
    expect(toggle.x).toBe(82);
    // The project mark sits below the lights' 52px row.
    expect(mark.y).toBeGreaterThanOrEqual(52);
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

  test("on macOS the rail's right edge starts below the traffic lights' row", async ({ app, page }) => {
    await page.addInitScript(() => Object.defineProperty(navigator, "platform", { get: () => "MacIntel" }));
    await app.open({ chat: CIGARETTE_CHAT });
    await sideToggle(page).click();
    await isRail(page);
    await expect(page.locator(".segnav")).toHaveClass(/\binset\b/);
    const side = sidebar(page);
    await expect(side).toHaveClass(/\binset\b/);
    // No border on the rail itself; the edge is a 1px ::after from the title row down
    // (macOS's 52px row, --titlebar-h).
    await expect(side).toHaveCSS("border-right-width", "0px");
    const edge = await side.evaluate((el) => {
      const s = getComputedStyle(el, "::after");
      return { content: s.content, top: s.top, bottom: s.bottom, right: s.right, width: s.width };
    });
    expect(edge).toEqual({ content: '""', top: "53px", bottom: "0px", right: "0px", width: "1px" });
    // The title row is 52px over its hairline, its controls 32px on its centre line (26px,
    // the lights'), the lights' inset kept.
    await expect(page.locator(".segnav")).toHaveCSS("height", "53px");
    const toggle = (await sideToggle(page).boundingBox())!;
    expect(toggle.height).toBe(32);
    expect(toggle.y + toggle.height / 2).toBe(26);
    expect(toggle.x).toBe(82);
  });
});

test.describe("sidebar rail", () => {
  test("shows every item on one icon column, each named in a tooltip and to assistive tech", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+b");
    await isRail(page);
    const side = sidebar(page);
    const project = side.getByRole("button", { name: /^Switch project \(.+\)$/ });
    const items = [
      project,
      side.getByRole("button", { name: "New chat", exact: true }),
      side.getByRole("button", { name: "Add-ons", exact: true }),
      side.getByRole("button", { name: /^smoking cigarettes.*, Claude Code · .+ · \d+ turns?$/ }),
      side.getByRole("button", { name: /^also terrain can be bumpy.*, opencode · .+ · \d+ turns?$/ }),
      // The agent's state is a status, not a button (the footer's agent name).
      side.getByRole("status", { name: /^Claude Code, not connected$/ }),
      side.getByRole("button", { name: "Settings" }),
    ];
    // The theme lives in Settings → Appearance, not in the footer.
    await expect(side.getByRole("button", { name: "Toggle theme" })).toHaveCount(0);
    for (const item of items) {
      await expect(item).toBeInViewport();
      const b = (await item.boundingBox())!;
      // Inside the rail, centred on its 26px icon column.
      expect(b.x).toBeGreaterThanOrEqual(0);
      expect(b.x + b.width).toBeLessThanOrEqual(52);
      expect(Math.abs(b.x + b.width / 2 - 26)).toBeLessThanOrEqual(2);
    }
    // Tooltips: the project, New chat with its key, Add-ons, a chat's title then its meta.
    await expect(project).toHaveAttribute("title", /^Switch project/);
    await expect(items[1]).toHaveAttribute("title", /^New chat \((⌘N|Ctrl\+N)\)$/);
    await expect(items[2]).toHaveAttribute("title", "Add-ons");
    await expect(items[3]).toHaveAttribute("title", /^smoking cigarettes.*\nClaude Code · .+ · \d+ turns?$/);
    await expect(items[5]).toHaveAttribute("title", /Claude Code · not connected/);
    // The labels are faded out, the provider marks show, the open chat is highlighted.
    await expect(side.locator(".newchat .lbl").first()).toHaveCSS("opacity", "0");
    await expect(side.locator(".thread").first().getByRole("img", { name: "Claude Code" })).toBeVisible();
    await expect(side.locator('.thread[aria-current="page"]')).toHaveAttribute("aria-label", /^smoking cigarettes/);
    await expect(side.locator(".glide")).toHaveClass(/\bon\b/);
    // Full again: no tooltips or overriding names on the rows.
    await page.keyboard.press("ControlOrMeta+b");
    await isFull(page);
    await expect(side.locator(".thread").first()).not.toHaveAttribute("title");
    await expect(side.locator(".newchat")).not.toHaveAttribute("aria-label");
  });

  test("a chat icon opens its chat and the rail stays a rail; the project mark opens the switcher", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await sideToggle(page).click();
    await isRail(page);
    await sidebar(page).getByRole("button", { name: /^also terrain can be bumpy.*, opencode/ }).click();
    await expect(page.locator(".bar h1")).toContainText("also terrain can be bumpy");
    await expect(sidebar(page).locator('.thread[aria-current="page"]')).toHaveAttribute("aria-label", /^also terrain can be bumpy/);
    await isRail(page);
    // Back via the top bar's history, still a rail.
    await page.locator(".segnav").getByRole("button", { name: "Previous chat" }).click();
    await expect(page.locator(".bar h1")).toContainText("smoking cigarettes");
    await isRail(page);

    await sidebar(page).getByRole("button", { name: /^Switch project/ }).click();
    await expect(page.getByRole("menu")).toBeVisible();
    await expect(page.getByRole("menuitem", { name: "All projects" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await isRail(page);

    // Add-ons and Settings open from the rail too, and leave it a rail.
    await sidebar(page).getByRole("button", { name: "Add-ons", exact: true }).click();
    // The hub has no title bar; its heading is for assistive tech.
    await expect(page.locator("main").getByRole("heading", { name: "Add-ons", exact: true })).toBeAttached();
    await sidebar(page).getByRole("button", { name: "Settings" }).click();
    await expect(sidebar(page).getByRole("button", { name: "Settings" })).toHaveAttribute("aria-pressed", "true");
    await isRail(page);
  });

  test("a chat that finished out of sight shows a dot on its icon until opened", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+b");
    await isRail(page);
    await page.getByLabel("Message").fill("Make the fence taller");
    await page.getByLabel("Message").press("Enter");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await sidebar(page).getByRole("button", { name: /^also terrain can be bumpy.*, opencode/ }).click();
    await app.emit("host://event", { kind: "message_delta", text: "Done.", new_message: true });
    await app.emit("host://event", { kind: "done", ok: true });
    const cig = sidebar(page).getByRole("button", { name: /^smoking cigarettes.*, Claude Code/ });
    await expect(cig).toHaveAttribute("aria-label", /finished while you were in another chat/);
    await expect(cig.locator(".pip")).toBeVisible();
    await expect(cig.locator(".pip")).toHaveCSS("opacity", "1");
    await cig.click();
    await expect(cig.locator(".pip")).toHaveCount(0);
    await isRail(page);
  });

  test("the switch eases the width and fades the labels, and doesn't with reduced motion", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    // mock.ts opens pages with reduced motion: switch it back on first.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const side = sidebar(page);
    await expect(side).toHaveCSS("transition-property", /width/);
    await expect(side).toHaveCSS("transition-duration", /0\.2s/);
    await expect(side.locator(".newchat .lbl").first()).toHaveCSS("transition-property", /opacity/);
    // Frame by frame: the centre moves once, at the start, while the sidebar eases
    // its width down over it.
    const frames = await page.evaluate(
      () =>
        new Promise<{ side: number; centre: number }[]>((done) => {
          const out: { side: number; centre: number }[] = [];
          const side = document.getElementById("sidebar")!;
          const centre = document.querySelector("main.centre")!;
          window.__emit("menu://action", "toggle-sidebar");
          const t0 = performance.now();
          const tick = () => {
            out.push({ side: Math.round(side.getBoundingClientRect().width), centre: Math.round(centre.getBoundingClientRect().x) });
            if (performance.now() - t0 < 400) requestAnimationFrame(tick);
            else done(out);
          };
          requestAnimationFrame(tick);
        }),
    );
    expect(frames.some((f) => f.side > 52 && f.side < 224)).toBe(true);
    expect(frames.every((f) => f.centre === 52)).toBe(true);
    // Narrowing only: no frame widens again.
    for (let i = 1; i < frames.length; i++) expect(frames[i].side).toBeLessThanOrEqual(frames[i - 1].side);
    await isRail(page);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("ControlOrMeta+b");
    await page.waitForTimeout(30);
    expect(await width(page, "Sidebar")).toBe(224);
    await expect(side.locator(".newchat .lbl").first()).toHaveCSS("opacity", "1");
  });
});
