// Play: the game run from the app (src-tauri/src/play.rs, lib/play.svelte.ts). The top
// bar's Play runs the main scene; its ▾ opens the scene picker, a centred overlay like
// ⌘K, with the current scene, recent ones and any scene by search; running, it is Stop with the elapsed time. ⌘R, ⇧⌘R, ⌘., the Run
// menu and ⌘K reach the same actions. The backend is mocked: no game ever starts.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, PROJECT, expect, test } from "./mock";

const SHOTS = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "design", "play");
const bar = (page: Page) => page.locator(".segnav .play-split");
const playBtn = (page: Page) => bar(page).getByRole("button", { name: "Play", exact: true });
const more = (page: Page) => bar(page).getByRole("button", { name: "Play scene…" });
const menu = (page: Page) => page.getByRole("dialog", { name: "Play a scene" });
const starts = async (app: import("./mock").AppDriver) => (await app.calls("play_start")).map((c) => c.args);

test.describe("play", () => {
  test("Play sits beside Open in Godot and runs the main scene; it becomes Stop with the time", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator(".segnav .play-split + .godot-open")).toHaveCount(1);
    await expect(playBtn(page).locator("svg.ico")).toBeVisible();
    await playBtn(page).click();
    await expect.poll(() => starts(app)).toEqual([{ project: PROJECT, scene: null }]);
    const stop = bar(page).getByRole("button", { name: /^Stop/ });
    await expect(stop).toBeVisible();
    await expect(stop.locator("[data-elapsed]")).toHaveText(/^\d+:\d\d$/);
    await expect(playBtn(page)).toHaveCount(0);
  });

  test("Stop ends the game and the button is Play again", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await playBtn(page).click();
    await bar(page).getByRole("button", { name: /^Stop/ }).click();
    await expect.poll(async () => (await app.calls("play_stop")).length).toBe(1);
    await expect(playBtn(page)).toBeVisible();
    // A stop is no crash: no toast.
    await expect(page.locator("[data-sonner-toast][data-type=error]")).toHaveCount(0);
  });

  test("the menu lists the scenes, searches them and plays the chosen one; it becomes recent", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await more(page).click();
    await expect(menu(page)).toBeVisible();
    await expect.poll(async () => (await app.calls("play_scenes")).map((c) => c.args)).toEqual([{ project: PROJECT }]);
    await expect(menu(page).getByRole("option", { name: /Main scene/ })).toContainText("game/main.tscn");
    await expect(menu(page).getByRole("option")).toHaveCount(6);
    // The search is focused; typing filters every scene.
    await expect(menu(page).getByLabel("Find a scene")).toBeFocused();
    await page.keyboard.type("titl");
    await expect(menu(page).getByRole("option")).toHaveCount(1);
    await page.keyboard.type("zzz");
    await expect(menu(page)).toContainText("No scene matches");
    await menu(page).getByLabel("Find a scene").fill("title");
    await page.keyboard.press("Enter");
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(() => starts(app)).toEqual([{ project: PROJECT, scene: "game/menus/title.tscn" }]);
    await bar(page).getByRole("button", { name: /^Stop title/ }).click();
    await expect(playBtn(page)).toBeVisible();
    // Played once, it is under Recent.
    await more(page).click();
    await expect(menu(page).locator(".cmdk-group", { hasText: "Recent scenes" })).toBeVisible();
    await expect(menu(page).locator('.cmdk-item[data-scene="game/menus/title.tscn"]')).toHaveCount(1);
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
  });

  test("the current scene is the one in the preview", async ({ app, page }) => {
    await app.open({ previewFiles: true, previewPath: "game/level.tscn" });
    await more(page).click();
    const current = menu(page).getByRole("option", { name: /Current scene: level/ });
    await expect(current).toBeVisible();
    await current.click();
    await expect.poll(() => starts(app)).toEqual([{ project: PROJECT, scene: "game/level.tscn" }]);
  });

  test("the ▾ and ⇧⌘R open one centred picker over the window; it filters, ↵ plays, Esc closes", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    // The caret is a real half of the split control: as tall as Play, on its centre line.
    const p = (await playBtn(page).boundingBox())!;
    const c = (await more(page).boundingBox())!;
    expect(c.width).toBeGreaterThanOrEqual(24);
    expect(Math.abs(c.height - p.height)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(c.y + c.height / 2 - (p.y + p.height / 2))).toBeLessThanOrEqual(0.5);
    await more(page).click();
    await expect(more(page)).toHaveAttribute("aria-expanded", "true");
    const box = (await menu(page).boundingBox())!;
    const vw = page.viewportSize()!.width;
    // Centred across the window, well below the top bar: not a dropdown off the button.
    expect(Math.abs(box.x + box.width / 2 - vw / 2)).toBeLessThanOrEqual(1);
    expect(box.width).toBeGreaterThan(480);
    expect(box.y).toBeGreaterThan(80);
    for (const g of ["Main scene", "All scenes"]) await expect(menu(page).locator(".cmdk-group", { hasText: g })).toBeVisible();
    await expect(menu(page).getByLabel("Find a scene")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(menu(page)).toHaveCount(0);
    // ⇧⌘R: the same picker; typing filters, ↓ and ↵ play the chosen one.
    await page.keyboard.press("ControlOrMeta+Shift+R");
    await expect(menu(page)).toBeVisible();
    await page.keyboard.type("tscn");
    const n = await menu(page).getByRole("option").count();
    expect(n).toBeGreaterThan(1);
    await page.keyboard.press("ArrowDown");
    await expect(menu(page).getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
    const scene = await menu(page).getByRole("option").nth(1).getAttribute("data-scene");
    await page.keyboard.press("Enter");
    await expect(menu(page)).toHaveCount(0);
    await expect.poll(() => starts(app)).toEqual([{ project: PROJECT, scene }]);
    // A click on the scrim closes it too.
    await page.keyboard.press("ControlOrMeta+Shift+R");
    await expect(menu(page)).toBeVisible();
    await page.mouse.click(20, page.viewportSize()!.height - 20);
    await expect(menu(page)).toHaveCount(0);
  });

  test("a crash shows a short toast whose View log has the end of the log", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await playBtn(page).click();
    await expect(bar(page).getByRole("button", { name: /^Stop/ })).toBeVisible();
    const log = "Godot Engine v4.7.stable\nSCRIPT ERROR: Invalid call. Nonexistent function 'jump' in base 'Nil'.\n   at: _physics_process (res://game/player/player.gd:42)";
    await app.emit("play://exit", { project: PROJECT, scene: null, code: 1, stopped: false, crashed: true, command: `godot --path ${PROJECT}`, log });
    const t = page.locator("[data-sonner-toast]", { hasText: "The game stopped with exit code 1" });
    await expect(t).toHaveAttribute("data-type", "error");
    await expect(t).not.toContainText("SCRIPT ERROR");
    await expect(playBtn(page)).toBeVisible();
    await t.getByRole("button", { name: "View log" }).click();
    const sheet = page.getByRole("dialog", { name: "Details" });
    await expect(sheet.locator(".lbl")).toHaveText("Log");
    await expect(sheet.locator('[data-field="output"]')).toContainText("Nonexistent function 'jump'");
    await expect(sheet.locator('[data-field="code"]')).toHaveText("1");
  });

  test("a game that couldn't start says so in one line, with Details", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      fail: { play_start: { message: "Couldn't start the game.", command: `/home/dev/joinery/bin/godot.macos.editor.arm64 --path ${PROJECT}`, code: null, stderr: "Permission denied (os error 13)" } },
    });
    await playBtn(page).click();
    const t = page.locator("[data-sonner-toast]", { hasText: "Couldn't start the game" });
    await expect(t).toBeVisible();
    await expect(t).not.toContainText("os error");
    await t.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("dialog", { name: "Details" }).locator('[data-field="output"]')).toHaveText("Permission denied (os error 13)");
  });

  test("⌘R plays, ⇧⌘R opens the scene search, ⌘. stops", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+r");
    await expect.poll(() => starts(app)).toEqual([{ project: PROJECT, scene: null }]);
    await page.waitForTimeout(350); // past the key/menu de-duplication window
    await page.keyboard.press("ControlOrMeta+.");
    await expect.poll(async () => (await app.calls("play_stop")).length).toBe(1);
    await expect(playBtn(page)).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Shift+R");
    await expect(menu(page)).toBeVisible();
    await expect(menu(page).getByLabel("Find a scene")).toBeFocused();
  });

  test("the Run menu's items play, play a scene and stop", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("menu://action", "play");
    await expect.poll(async () => (await app.calls("play_start")).length).toBe(1);
    await app.emit("menu://action", "play-stop");
    await expect.poll(async () => (await app.calls("play_stop")).length).toBe(1);
    await expect(playBtn(page)).toBeVisible();
    await app.emit("menu://action", "play-scene");
    await expect(menu(page)).toBeVisible();
  });

  test("⌘K has Play and Play scene…", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "Command menu" });
    await dialog.getByLabel("Command", { exact: true }).fill("play");
    await expect(dialog.locator(".cmdk-item").first()).toContainText(/Play\s*(⌘R|Ctrl\+R)/);
    await expect(dialog.locator(".cmdk-item", { hasText: "Play scene…" })).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await app.calls("play_start")).length).toBe(1);
  });

  test("the shortcuts sheet lists Run", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+/");
    const s = page.getByRole("dialog", { name: "Keyboard shortcuts" });
    await expect(s.locator('[data-shortcut="play"] .kbd')).toHaveText(/^(⌘R|Ctrl\+R)$/);
    await expect(s.locator('[data-shortcut="play-scene"] .kbd')).toHaveText(/^(⇧⌘R|Ctrl\+Shift\+R)$/);
  });

  for (const theme of ["dark", "light"] as const) {
    test(`screens for the board (${theme})`, async ({ app, page }) => {
      mkdirSync(SHOTS, { recursive: true });
      await page.clock.setFixedTime(new Date("2026-11-30T10:00:00Z"));
      await app.open({ chat: CIGARETTE_CHAT, theme });
      await page.mouse.move(700, 600);
      const clip = { x: 440, y: 0, width: 1000, height: 420 };
      await page.screenshot({ path: join(SHOTS, `play-idle-${theme}.png`), clip: { ...clip, height: 48 } });
      await more(page).click();
      await expect(menu(page).getByRole("option")).toHaveCount(6);
      await page.mouse.move(700, 600);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `play-menu-${theme}.png`) });
      await page.keyboard.press("Escape");
      await playBtn(page).click();
      await expect(bar(page).getByRole("button", { name: /^Stop/ })).toBeVisible();
      await page.screenshot({ path: join(SHOTS, `play-running-${theme}.png`), clip: { ...clip, height: 48 } });
    });
  }
});
