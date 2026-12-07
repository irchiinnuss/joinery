// Keyboard, Unicode and minimum-window regressions (docs/audit-2026-12-04-design.md
// D1–D5), and a render sweep of every view at the supported 720x480 window.
import { readFileSync, writeFileSync } from "node:fs";
import { CIGARETTE_CHAT, SMALL_CHAT, expect, test } from "./mock";

const chat = JSON.parse(readFileSync(new URL("../fixtures/chat-small.json", import.meta.url), "utf8")).chat;

test("audit D1: command menu retains keyboard focus on Shift Tab", async ({ app, page }, info) => {
  await app.open({ chat: CIGARETTE_CHAT });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command menu" });
  await expect(dialog.getByLabel("Command", { exact: true })).toBeFocused();
  await page.keyboard.press("Shift+Tab");
  writeFileSync(info.outputPath("focused-element.json"), JSON.stringify(await page.evaluate(() => ({ tag: document.activeElement?.tagName, label: document.activeElement?.getAttribute("aria-label"), text: document.activeElement?.textContent?.slice(0, 100) }))));
  expect(await dialog.evaluate(el => el.contains(document.activeElement))).toBe(true);
});

test("audit D2: arrow selection in command menu remains in the visible list", async ({ app, page }, info) => {
  await app.open({ chat: CIGARETTE_CHAT });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command menu" });
  await expect(dialog).toBeVisible();
  for (let n = 0; n < 24; n++) await page.keyboard.press("ArrowDown");
  const geometry = await dialog.locator('[aria-selected="true"]').evaluate(el => {
    const item = el.getBoundingClientRect();
    const list = el.closest(".cmdk-list")!.getBoundingClientRect();
    return { top: item.top, bottom: item.bottom, listTop: list.top, listBottom: list.bottom, text: el.textContent };
  });
  await info.attach("geometry", { body: JSON.stringify(geometry), contentType: "application/json" });
  writeFileSync(info.outputPath("geometry.json"), JSON.stringify(geometry));
  await page.screenshot({ path: info.outputPath("palette-keyboard-scroll.png") });
  expect(geometry.top).toBeGreaterThanOrEqual(geometry.listTop);
  expect(geometry.bottom).toBeLessThanOrEqual(geometry.listBottom);
});

test("audit D3: Unicode chat find does not use expanded case-fold offsets", async ({ app, page }, info) => {
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  await app.open({ chat: SMALL_CHAT, answers: { chat_history: { chat, entries: [{ type: "agent", text: "İa" }] } } });
  await expect(page.locator("main .reply .prose")).toHaveText("İa");
  await page.keyboard.press("ControlOrMeta+f");
  await page.getByRole("textbox", { name: "Find in chat" }).fill("a");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await info.attach("page-errors", { body: JSON.stringify(errors), contentType: "application/json" });
  writeFileSync(info.outputPath("page-errors.json"), JSON.stringify(errors));
  expect(errors).toEqual([]);
  await expect(page.getByRole("search", { name: "Find in chat" }).locator(".n")).toHaveText("1/1");
});

for (const theme of ["dark", "light"] as const) {
  test(`audit D4: all navigation actions fit the supported 720x480 window (${theme})`, async ({ app, page }, info) => {
    await page.setViewportSize({ width: 720, height: 480 });
    await app.open({ chat: CIGARETTE_CHAT, theme });
    const nav = page.getByRole("navigation", { name: "Views" });
    const bounds = await nav.boundingBox();
    const buttons = await nav.locator("button").evaluateAll(els => els.map(el => {
      const r = el.getBoundingClientRect();
      return { label: el.getAttribute("aria-label") || el.textContent, left: r.left, right: r.right, width: r.width };
    }));
    await info.attach("navigation-bounds", { body: JSON.stringify({ bounds, buttons }), contentType: "application/json" });
    writeFileSync(info.outputPath("navigation-bounds.json"), JSON.stringify({ bounds, buttons }));
    await page.screenshot({ path: info.outputPath(`minimum-window-${theme}.png`) });
    for (const button of buttons.filter(b => b.width > 0)) {
      expect(button.left, `${button.label} left`).toBeGreaterThanOrEqual(bounds!.x - 1);
      expect(button.right, `${button.label} right`).toBeLessThanOrEqual(bounds!.x + bounds!.width + 1);
    }
  });
}

test("audit D5: command menu fits the supported 480px window height", async ({ app, page }, info) => {
  await page.setViewportSize({ width: 720, height: 480 });
  await app.open({ chat: CIGARETTE_CHAT });
  await page.keyboard.press("ControlOrMeta+k");
  const dialog = page.getByRole("dialog", { name: "Command menu" });
  await expect(dialog).toBeVisible();
  // Wait for the entrance transition before measuring final geometry.
  await expect(dialog).toHaveCSS("opacity", "1");
  const bounds = (await dialog.boundingBox())!;
  writeFileSync(info.outputPath("palette-bounds.json"), JSON.stringify(bounds));
  await page.screenshot({ path: info.outputPath("minimum-height-palette.png") });
  expect(bounds.y + bounds.height).toBeLessThanOrEqual(480);
});

for (const theme of ["dark", "light"] as const) {
  for (const view of ["chat", "review", "assets", "files", "timeline", "whiteboard", "team", "export", "settings"]) {
    test(`audit minimum-window visual sweep: ${view} ${theme}`, async ({ app, page }, info) => {
      await page.setViewportSize({ width: 720, height: 480 });
      await app.open({ chat: CIGARETTE_CHAT, view, theme });
      await expect(page.locator("body")).toHaveAttribute("data-ready", "true");
      await expect(page.locator("main.centre .view-in > *").first()).toBeVisible();
      await page.screenshot({ path: info.outputPath(`${view}-${theme}.png`), animations: "disabled" });
      const overflow = await page.locator("main.centre .view-in").evaluate(el => {
        const r = el.getBoundingClientRect();
        return { width: r.width, height: r.height, scrollWidth: el.scrollWidth, scrollHeight: el.scrollHeight };
      });
      writeFileSync(info.outputPath("view-bounds.json"), JSON.stringify(overflow));
    });
  }
}
