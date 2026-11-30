// Editing in the Files view (src/files/Editor.svelte, files/state.svelte.ts `saveFile`):
// typing marks the tab unsaved, ⌘S saves the user's own edit through the change
// system (files_save → `joinery edit save`), closing an unsaved tab asks first, a file
// changed on disk since it was opened is a choice, and a change waiting for you on the
// same file is named before saving. The mock's window.__disk stands for the disk.
import { expect, test } from "./mock";
import type { Page } from "@playwright/test";

/** A real change touching game/ui/hud.gd, shown as waiting for review. */
const HUD_CHANGE = "c32dd82b3d5749df88c3198453b81e7f";
const code = (page: Page) => page.getByTestId("code-view");
const content = (page: Page) => code(page).locator(".cm-content");
const status = (page: Page) => page.locator("footer.status");
const tab = (page: Page, name: RegExp) => page.getByRole("tab", { name });
const prompt = (page: Page) => page.getByRole("alertdialog");

async function open(page: Page, name: string, first: string) {
  await page.keyboard.press("ControlOrMeta+p");
  const box = page.getByRole("dialog", { name: "Quick open" });
  await box.getByLabel("File name").fill(name);
  await expect(box.locator(".cmdk-item").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(code(page)).toContainText(first);
}
/** Put the cursor at the end of a line and type. */
async function typeAt(page: Page, line: number, text: string) {
  await code(page).locator(`[data-line="${line}"]`).click();
  await page.keyboard.press("End");
  await page.keyboard.type(text);
}
/** The editor's ⌘ (CodeMirror's Mod): the tests' browser reports Windows, so Ctrl. */
const MOD = "Control";
const disk = (page: Page, path: string) => page.evaluate((p) => (window as unknown as { __disk?: Record<string, string> }).__disk?.[p], path);

test("typing marks the tab unsaved; ⌘S saves it as your own change on the Timeline", async ({ app, page }) => {
  await app.open({ view: "files" });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await expect(page.getByTestId("dirty-dot")).toHaveCount(0);
  await typeAt(page, 1, " # tame");
  await expect(tab(page, /raccoon\.gd, unsaved edits/)).toBeVisible();
  await expect(page.getByTestId("dirty-dot")).toBeVisible();
  await expect(status(page)).toContainText("Not saved");
  const before = await app.calls("list_transactions");
  await page.keyboard.press(`${MOD}+s`);
  await expect(page.locator("[data-sonner-toast]", { hasText: "Saved raccoon.gd" })).toBeVisible();
  await expect(page.getByTestId("dirty-dot")).toHaveCount(0);
  await expect(status(page)).not.toContainText("Not saved");
  const [save] = await app.calls("files_save");
  expect(save.args.path).toBe("game/critters/raccoon.gd");
  expect(String(save.args.text).split("\n")[0]).toBe("class_name Raccoon # tame");
  expect(String(save.args.base)).toMatch(/^[0-9a-f]{64}$/);
  expect((await disk(page, "game/critters/raccoon.gd"))?.startsWith("class_name Raccoon # tame")).toBe(true);
  // The Timeline is read again, so the change shows there.
  await expect.poll(async () => (await app.calls("list_transactions")).length).toBeGreaterThan(before.length);
  // Saving again with nothing new changes nothing.
  await page.keyboard.press(`${MOD}+s`);
  expect(await app.calls("files_save")).toHaveLength(1);
});

test("undo back to the saved text clears the unsaved mark; redo brings it back", async ({ app, page }) => {
  await app.open({ view: "files" });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await typeAt(page, 1, "X");
  await expect(page.getByTestId("dirty-dot")).toBeVisible();
  await page.keyboard.press(`${MOD}+z`);
  await expect(page.getByTestId("dirty-dot")).toHaveCount(0);
  await expect(code(page).locator('[data-line="1"]')).toHaveText("class_name Raccoon");
  await page.keyboard.press(`${MOD}+y`);
  await expect(code(page).locator('[data-line="1"]')).toHaveText("class_name RaccoonX");
  await expect(page.getByTestId("dirty-dot")).toBeVisible();
});

test("closing an unsaved tab asks: Cancel keeps it, Don't save drops the edit, Save saves and closes", async ({ app, page }) => {
  await app.open({ view: "files" });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await typeAt(page, 1, " # one");
  const close = page.getByRole("button", { name: "Close raccoon.gd" });
  await close.click();
  await expect(prompt(page)).toContainText("Save your changes to raccoon.gd?");
  await prompt(page).getByRole("button", { name: "Cancel" }).click();
  await expect(prompt(page)).toHaveCount(0);
  await expect(tab(page, /raccoon\.gd/)).toBeVisible();

  await close.click();
  await page.keyboard.press("Escape");
  await expect(prompt(page)).toHaveCount(0);
  await expect(tab(page, /raccoon\.gd/)).toBeVisible();

  await close.click();
  await prompt(page).getByRole("button", { name: "Don't save" }).click();
  await expect(tab(page, /raccoon\.gd/)).toHaveCount(0);
  expect(await app.calls("files_save")).toEqual([]);
  // Opened again, it's the file as on disk.
  await open(page, "raccoon.gd", "class_name Raccoon");
  await expect(code(page).locator('[data-line="1"]')).toHaveText("class_name Raccoon");

  await typeAt(page, 1, " # two");
  await page.getByRole("button", { name: "Close raccoon.gd" }).click();
  await expect(prompt(page).getByRole("button", { name: "Save", exact: true })).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(tab(page, /raccoon\.gd/)).toHaveCount(0);
  expect((await disk(page, "game/critters/raccoon.gd"))?.split("\n")[0]).toBe("class_name Raccoon # two");
});

test("a file changed on disk since it was opened: keep mine, or use the disk version", async ({ app, page }) => {
  await app.open({ view: "files" });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await page.evaluate(() => { const w = window as unknown as { __disk?: Record<string, string> }; w.__disk = { "game/critters/raccoon.gd": "class_name Raccoon\n# changed elsewhere\n" }; });
  await typeAt(page, 1, " # mine");
  await page.keyboard.press(`${MOD}+s`);
  await expect(prompt(page)).toContainText("raccoon.gd changed on disk");
  await prompt(page).getByRole("button", { name: "Use the disk version" }).click();
  await expect(code(page).locator('[data-line="2"]')).toHaveText("# changed elsewhere");
  await expect(page.getByTestId("dirty-dot")).toHaveCount(0);

  await page.evaluate(() => { (window as unknown as { __disk: Record<string, string> }).__disk["game/critters/raccoon.gd"] = "class_name Raccoon\n# changed again\n"; });
  await typeAt(page, 1, " # mine");
  await page.keyboard.press(`${MOD}+s`);
  await prompt(page).getByRole("button", { name: "Keep mine" }).click();
  await expect(page.locator("[data-sonner-toast]", { hasText: "Saved raccoon.gd" })).toBeVisible();
  const saves = await app.calls("files_save");
  expect(saves.at(-1)!.args.base).toBe("");
  expect(await disk(page, "game/critters/raccoon.gd")).toBe("class_name Raccoon # mine\n# changed elsewhere\n");
});

test("a change waiting for you on the same file: open its changes, or save anyway", async ({ app, page }) => {
  await app.open({ view: "files", pending: [HUD_CHANGE] });
  await open(page, "hud.gd", "extends");
  await typeAt(page, 1, " # mine");
  await page.keyboard.press(`${MOD}+s`);
  await expect(prompt(page)).toContainText("hud.gd is in a change waiting for you");
  await prompt(page).getByRole("button", { name: "Open its changes" }).click();
  await expect(page.getByRole("dialog", { name: "Changes" })).toBeVisible();
  expect((await app.calls("change_files")).at(-1)!.args.transactionId).toBe(HUD_CHANGE);
  expect(await app.calls("files_save")).toEqual([]);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Changes" })).toHaveCount(0);

  await page.locator(".cm-content").click();
  await page.keyboard.press(`${MOD}+s`);
  await prompt(page).getByRole("button", { name: "Save anyway" }).click();
  await expect(page.locator("[data-sonner-toast]", { hasText: "Saved hud.gd" })).toBeVisible();
  expect(await app.calls("files_save")).toHaveLength(1);
});

test("⌘F finds, ⌥⌘F replaces, all in the editor", async ({ app, page }) => {
  await app.open({ view: "files" });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await content(page).click();
  await page.keyboard.press(`${MOD}+f`);
  const find = code(page).locator(".cm-search input[name=search]");
  await expect(find).toBeFocused();
  // The chat's find bar stays shut: the editor took ⌘F.
  await expect(page.locator(".findbar")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await content(page).click();
  await page.keyboard.press(`${MOD}+Alt+f`);
  await expect(code(page).locator(".cm-search input[name=replace]")).toBeFocused();
  await code(page).locator(".cm-search input[name=search]").fill("class_name Raccoon");
  await code(page).locator(".cm-search input[name=replace]").fill("class_name Coon");
  await code(page).locator(".cm-search button[name=replaceAll]").click();
  await expect(code(page).locator('[data-line="1"]')).toHaveText("class_name Coon");
  await expect(page.getByTestId("dirty-dot")).toBeVisible();
});

test("Enter keeps the indent, one more after a colon; Tab indents with the file's tabs", async ({ app, page }) => {
  await app.open({ view: "files" });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await expect(status(page)).toContainText("Tabs");
  await typeAt(page, 1, "\nfunc tame() -> void:\nprint(1)");
  const text = await page.evaluate(() => (document.querySelector(".cm-content") as HTMLElement).innerText);
  expect(text).toContain("func tame() -> void:\n\tprint(1)");
});

test("after a save, Godot's problems show on their lines and in the status line, and never block it", async ({ app, page }) => {
  await app.open({ view: "files", answers: { files_check: { checked: true, problems: [{ line: 1, severity: "error", message: "Unexpected identifier in class body." }] } } });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await typeAt(page, 1, " oops");
  await page.keyboard.press(`${MOD}+s`);
  await expect(page.locator("[data-sonner-toast]", { hasText: "Saved raccoon.gd" })).toBeVisible();
  await expect(page.getByTestId("problems")).toHaveText("1 problem");
  await expect(code(page).locator('[data-line="1"]')).toHaveClass(/cm-problem/);
  await expect(code(page).locator(".cm-problem-note")).toHaveText("Unexpected identifier in class body.");
  expect((await app.calls("files_check")).map((c) => c.args.path)).toEqual(["game/critters/raccoon.gd"]);
});

test("unsaved edits survive switching tabs and views", async ({ app, page }) => {
  await app.open({ view: "files" });
  await open(page, "raccoon.gd", "class_name Raccoon");
  await typeAt(page, 1, " # kept");
  await open(page, "fire_field.gd", "class_name FireField");
  await page.keyboard.press("ControlOrMeta+1");
  await page.keyboard.press("ControlOrMeta+4");
  await tab(page, /raccoon\.gd/).click();
  await expect(code(page).locator('[data-line="1"]')).toHaveText("class_name Raccoon # kept");
  await expect(tab(page, /raccoon\.gd, unsaved edits/)).toBeVisible();
});
