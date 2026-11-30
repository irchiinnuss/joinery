// The collapsible, resizable side panes (lib/panes.svelte.ts) and the unified title bar
// (SegNav: traffic-light inset, sidebar toggle, back / forward, drag regions). The
// sidebar never hides: collapsed, it is a 52px icon rail.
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
    expect(await saved(page)).toEqual({ side: true, right: false, sideW: 256, rightW: null });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await expect(inspector(page)).toHaveCount(0);
    await expect(rightToggle(page)).toHaveAttribute("aria-expanded", "false");
    expect(await width(page, "Sidebar")).toBe(256);

    // The rail is remembered too, and expanding it again keeps the dragged width.
    await page.keyboard.press("ControlOrMeta+b");
    await isRail(page);
    expect(await saved(page)).toEqual({ side: false, right: false, sideW: 256, rightW: null });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await isRail(page);
    await page.keyboard.press("ControlOrMeta+b");
    await isFull(page, 256);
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
    // Sidebar open: the lights sit over the sidebar's title row.
    await expect(page.locator(".side-title")).toBeVisible();
    await expect(page.locator(".segnav")).not.toHaveClass(/\binset\b/);
    // The rail: they sit over its top (kept clear) and overhang into the top bar,
    // which keeps the rest of their 78px clear before the sidebar toggle.
    await sideToggle(page).click();
    await isRail(page);
    await expect(page.locator(".side-title")).toBeVisible();
    await expect(page.locator(".side-title").getByRole("button")).toHaveCount(0);
    await expect(page.locator(".segnav")).toHaveClass(/\binset\b/);
    const lights = (await page.locator(".segnav .lights").boundingBox())!;
    const toggle = (await page.locator(".segnav").getByRole("button", { name: "Toggle sidebar" }).boundingBox())!;
    const mark = (await sidebar(page).getByRole("button", { name: /^Switch project/ }).boundingBox())!;
    expect(lights.x).toBe(52);
    expect(lights.x + lights.width).toBe(78);
    expect(toggle.x).toBeGreaterThanOrEqual(lights.x + lights.width);
    // The project mark sits below the lights' row.
    expect(mark.y).toBeGreaterThanOrEqual(40);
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
      side.getByRole("button", { name: /^Claude Code, not connected$/ }),
      side.getByRole("button", { name: "Toggle theme" }),
      side.getByRole("button", { name: "Settings" }),
    ];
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
    await expect(items[1]).toHaveAttribute("title", "New chat (C)");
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
    await expect(page.locator(".hub-head h1")).toHaveText("Add-ons");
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
