// The Files view (src/files): yard-day's real tree (tests/fixtures/yard-tree.json) and
// real files (tests/fixtures/yard-files). Editing and saving: files-edit.spec.ts. The Rust side (listing with
// .gitignore, search, reveal, open) has its own unit tests in src-tauri/src/files.rs.
import { expect, test } from "./mock";
import type { Page } from "@playwright/test";

/** A real change touching game/ui/hud.gd, shown as waiting for review. */
const HUD_CHANGE = "c32dd82b3d5749df88c3198453b81e7f";

const tree = (page: Page) => page.getByTestId("file-tree");
const code = (page: Page) => page.getByTestId("code-view");
const status = (page: Page) => page.locator("footer.status");

async function quick(page: Page, text: string) {
  await page.keyboard.press("ControlOrMeta+p");
  const box = page.getByRole("dialog", { name: "Quick open" });
  await expect(box).toBeVisible();
  await box.getByLabel("File name").fill(text);
  await expect(box.locator(".cmdk-item").first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(box).toHaveCount(0);
}
async function open(page: Page, name: string, first: string) {
  await quick(page, name);
  await expect(code(page)).toContainText(first);
}

test.describe("the tab", () => {
  test("Files is ⌘4 between Assets and the Timeline (⌘5)", async ({ app, page }) => {
    await app.open();
    const nav = page.getByRole("navigation", { name: "Views" });
    await expect(nav.locator("button[aria-current]")).toHaveText(["Chat", /Review/, "Assets", "Files", "Timeline", "Whiteboard", "Team", "Export"]);
    await page.keyboard.press("ControlOrMeta+4");
    await expect(nav.getByRole("button", { name: "Files", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(tree(page).getByRole("treeitem", { name: /^game/ })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+5");
    await expect(nav.getByRole("button", { name: "Timeline" })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+4");
    await expect(page.getByTestId("files-view")).toBeVisible();
  });
});

test.describe("tree", () => {
  test("hides .godot and .joinery until each is shown", async ({ app, page }) => {
    await app.open({ view: "files" });
    await expect(tree(page).getByRole("treeitem", { name: /^game/ })).toBeVisible();
    expect((await app.calls("files_list"))[0].args).toMatchObject({ project: "/home/dev/yard-day", show: [] });
    await expect(tree(page).getByRole("treeitem", { name: /^\.godot/ })).toHaveCount(0);
    await expect(tree(page).getByRole("treeitem", { name: /^\.joinery/ })).toHaveCount(0);

    await page.getByRole("button", { name: "Show hidden folders" }).click();
    await page.getByRole("menuitemcheckbox", { name: ".joinery/" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /^\.joinery/ })).toBeVisible();
    await expect(tree(page).getByRole("treeitem", { name: /^\.godot/ })).toHaveCount(0);
    expect((await app.calls("files_list")).at(-1)!.args.show).toEqual([".joinery"]);

    await page.getByRole("menuitemcheckbox", { name: ".godot/" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /^\.godot/ })).toBeVisible();
    await page.getByRole("menuitemcheckbox", { name: ".joinery/" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /^\.joinery/ })).toHaveCount(0);
  });

  test("filters by kind: Code, Art, Audio, Recipes", async ({ app, page }) => {
    await app.open({ view: "files" });
    const kinds = page.getByRole("group", { name: "Kind of file" });
    await kinds.getByRole("button", { name: "Recipes" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /^recipes/ })).toBeVisible();
    await expect(tree(page).getByRole("treeitem", { name: /^game/ })).toHaveCount(0);
    await expect(tree(page).getByRole("treeitem", { name: /\.toml$/ }).first()).toBeVisible();

    await kinds.getByRole("button", { name: "Audio" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /^audio/ })).toBeVisible();
    await expect(tree(page).getByRole("treeitem", { name: /\.(wav|ogg|scd)$/ }).first()).toBeVisible();
    await expect(tree(page).getByRole("treeitem", { name: /\.(gd|png)$/ })).toHaveCount(0);

    await kinds.getByRole("button", { name: "Code" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /\.png$/ })).toHaveCount(0);
    // Back to All: the folders open as they were before filtering.
    await kinds.getByRole("button", { name: "All" }).click();
    await expect(tree(page).getByRole("treeitem", { name: /^art/ })).toBeVisible();
    await expect(tree(page).getByRole("treeitem", { name: /^addons/ })).toHaveAttribute("aria-expanded", "false");
    await expect(tree(page).getByRole("treeitem", { name: /^game/ })).toHaveAttribute("aria-expanded", "true");
  });

  test("folders open and a file opens from the tree; only rows in sight are drawn", async ({ app, page }) => {
    await app.open({ view: "files" });
    const core = tree(page).getByRole("treeitem", { name: /^core/ });
    await core.click();
    await expect(core).toHaveAttribute("aria-expanded", "true");
    await tree(page).getByRole("treeitem", { name: "game.gd", exact: true }).click();
    await expect(page.getByRole("tab", { name: /game\.gd/ })).toHaveAttribute("aria-selected", "true");
    await expect(page.getByTestId("file-meta")).toBeVisible();
    const drawn = await tree(page).getByRole("treeitem").count();
    expect(drawn).toBeLessThan(80);
  });
});

test.describe("quick open and go to line", () => {
  test("⌘P opens a file by name; : goes to a line; @ to a symbol; ⌃G too", async ({ app, page }) => {
    await app.open({ view: "files" });
    await open(page, "raccoon.gd", "class_name Raccoon");
    await quick(page, ":120");
    await expect(status(page)).toContainText("Ln 120 of 494");
    await expect(code(page).locator('[data-line="120"]')).toBeInViewport();
    await quick(page, "@stunned");
    await expect(status(page)).toContainText("Ln 15 of 494");
    await page.keyboard.press("Control+g");
    await expect(page.getByRole("dialog", { name: "Quick open" }).getByLabel("File name")).toHaveValue(":");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Quick open" })).toHaveCount(0);
  });

  test("an empty quick open lists recent files first", async ({ app, page }) => {
    await app.open({ view: "files", storage: { "joinery.recentFiles:/home/dev/yard-day": JSON.stringify(["joinery.toml", "NOTES.md"]) } });
    await page.keyboard.press("ControlOrMeta+p");
    const box = page.getByRole("dialog", { name: "Quick open" });
    await expect(box.locator(".cmdk-group").first()).toHaveText("Recent");
    await expect(box.locator(".cmdk-item .label")).toHaveText(["joinery.toml", "NOTES.md"]);
  });
});

test.describe("search in files", () => {
  test("⇧⌘F finds real lines, filters by kind, and opens a hit at its line", async ({ app, page }) => {
    await app.open({ view: "files" });
    await page.keyboard.press("ControlOrMeta+Shift+f");
    const q = page.locator("[data-files-search]");
    await expect(q).toBeFocused({ timeout: 10_000 });
    await q.fill("Flammable");
    const panel = page.getByTestId("files-search");
    await expect(panel.locator(".sum")).toHaveText(/lines in 2 files/);
    await expect(panel.locator(".file .name")).toHaveText(["fire_field.gd", "flammable.gd"]);
    await panel.getByRole("button", { name: "Recipes", exact: true }).click();
    await expect(panel.locator(".sum")).toHaveText(/No lines match/);
    await panel.getByRole("button", { name: "Code", exact: true }).click();
    expect((await app.calls("files_search")).at(-1)!.args.exts).toContain("gd");
    const hit = panel.locator(".hit").nth(2);
    const line = Number(await hit.locator(".ln").textContent());
    await hit.click();
    await expect(code(page)).toContainText("Flammable");
    await expect(status(page)).toContainText(`Ln ${line} of`);
    await expect(code(page).locator(`[data-line="${line}"]`)).toHaveClass(/picked/);
  });

  test("the .* chip searches by regular expression and says why a pattern is wrong", async ({ app, page }) => {
    await app.open({ view: "files" });
    await page.keyboard.press("ControlOrMeta+Shift+f");
    const panel = page.getByTestId("files-search");
    const q = page.locator("[data-files-search]");
    const re = panel.getByRole("button", { name: "Match a regular expression" });
    await re.click();
    await expect(re).toHaveAttribute("aria-pressed", "true");
    await q.fill("Flam\\w+ble");
    await expect(panel.locator(".sum")).toHaveText(/lines in 2 files/);
    expect((await app.calls("files_search")).at(-1)!.args.regex).toBe(true);
    await expect(panel.locator(".hit mark").first()).toHaveText(/flammable/i);
    await q.fill("*");
    await expect(panel.locator(".sum")).toContainText("Not a valid regular expression");
    await re.click();
    await expect(re).toHaveAttribute("aria-pressed", "false");
    await q.fill("Flammable");
    await expect(panel.locator(".sum")).toHaveText(/lines in 2 files/);
  });
});

test.describe("viewer", () => {
  test("the outline lists a script's symbols and jumps to them", async ({ app, page }) => {
    await app.open({ view: "files" });
    await open(page, "raccoon.gd", "class_name Raccoon");
    const outline = page.getByTestId("outline");
    await expect(outline.getByRole("button", { name: /Raccoon/ }).first()).toBeVisible();
    for (const name of ["finished", "stunned", "follow_speed", "_physics_process"]) await expect(outline.locator("button", { hasText: name }).first()).toBeAttached();
    await outline.locator("button", { hasText: "regrew" }).click();
    await expect(status(page)).toContainText("Ln 17 of");
    await expect(code(page).locator('[data-line="17"]')).toContainText("signal regrew");
    await page.getByLabel("Filter symbols").fill("stun");
    await expect(outline.getByRole("button")).not.toHaveCount(0);
    for (const b of await outline.getByRole("button").all()) await expect(b).toContainText(/stun/i);
  });

  test("res:// paths and preload() open their file", async ({ app, page }) => {
    await app.open({ view: "files" });
    await open(page, "fire_field.gd", "class_name FireField");
    await quick(page, ":166");
    // In the editor a click puts the cursor; ⌘-click opens the path.
    await code(page).locator('[data-res="res://game/fire/fire_steam.gd"]').click({ modifiers: ["ControlOrMeta"] });
    await expect(page.getByRole("tab", { name: /fire_steam\.gd/ })).toHaveAttribute("aria-selected", "true");
    await expect(code(page)).toContainText("class_name FireSteam");
    await expect(page.getByRole("tab")).toHaveCount(2);
  });

  test("a scene opens in the visual viewer and switches to editable source", async ({ app, page }) => {
    await app.open({ view: "files" });
    await quick(page, "raccoon.tscn");
    await expect(page.getByTestId("scene-view")).toBeVisible();
    await page.getByTestId("file-source-mode").click();
    await expect(code(page)).toContainText("[gd_scene");
    await expect(page.getByTestId("outline").locator("button .n")).toHaveText(["Raccoon", "Model", "HitShape"]);
    await expect(status(page)).toContainText("Scene");
    await expect(status(page)).not.toContainText("Read-only");
    await expect(code(page).locator(".cm-content")).toHaveAttribute("contenteditable", "true");
  });

  test("a file Joinery or Godot writes stays read-only and says why", async ({ app, page }) => {
    const reason = "raccoon.tscn is written by Joinery or Godot; it isn't edited by hand.";
    await app.open({ view: "files", answers: { files_read: { text: "[gd_scene format=3]\n", sha256: "0".repeat(64), editable: false, reason } } });
    await quick(page, "raccoon.tscn");
    await page.getByTestId("file-source-mode").click();
    await expect(code(page)).toContainText("[gd_scene");
    await expect(status(page).getByText("Read-only")).toHaveAttribute("title", reason);
    await expect(code(page).locator(".cm-content")).toHaveAttribute("aria-readonly", "true");
    await code(page).locator(".cm-content").click();
    await page.keyboard.type("x");
    await expect(code(page)).not.toContainText("x[gd_scene");
    await expect(page.getByTestId("dirty-dot")).toHaveCount(0);
  });
});

test.describe("history per file", () => {
  test("the last change that touched the file links to the change and its chat", async ({ app, page }) => {
    await app.open({ view: "files" });
    await open(page, "fire_field.gd", "class_name FireField");
    const last = page.getByTestId("last-change");
    await expect(last).toHaveText(/^Throw a lit cigarette/);
    await last.click();
    await expect(page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(page.locator("#right-pane")).toContainText("Throw a lit cigarette");
  });

  test("a change waiting for you shows its badge, which opens the file's diff", async ({ app, page }) => {
    await app.open({ view: "files", pending: [HUD_CHANGE] });
    await open(page, "hud.gd", "extends");
    await expect(page.getByRole("tab", { name: /hud\.gd/ }).locator(".pend")).toBeVisible();
    await page.getByTestId("pending-badge").click();
    await expect(page.getByRole("dialog", { name: "Changes" })).toBeVisible();
    expect((await app.calls("change_files")).at(-1)!.args.transactionId).toBe(HUD_CHANGE);
  });

  test("a file no change touched says so", async ({ app, page }) => {
    await app.open({ view: "files" });
    await quick(page, "raccoon.tscn");
    await page.getByTestId("file-source-mode").click();
    await expect(page.getByTestId("file-meta")).toHaveText("Not changed through Joinery yet");
  });
});

test.describe("actions", () => {
  test("Add to chat adds the file, or the picked lines, as a context chip and sends nothing", async ({ app, page }) => {
    await app.open({ view: "files" });
    await open(page, "raccoon.gd", "class_name Raccoon");
    await expect(page.getByTestId("ask-journeyman")).toHaveText("Add to chat");
    await page.getByTestId("ask-journeyman").click();
    await expect(page.locator('.ctx[data-chip="file:game/critters/raccoon.gd"]')).toBeVisible();
    await page.keyboard.press("ControlOrMeta+4");
    const num = (n: number) => code(page).locator(".cm-lineNumbers .cm-gutterElement", { hasText: new RegExp(`^${n}$`) });
    await num(14).click();
    await num(16).click({ modifiers: ["Shift"] });
    await expect(page.getByTestId("ask-journeyman")).toHaveText("Add lines 14–16 to chat");
    await page.getByTestId("ask-journeyman").click();
    await expect(page.locator('.ctx[data-chip="file:game/critters/raccoon.gd:14-16"]')).toContainText("file:14–16");
    expect(await app.calls("send_message")).toEqual([]);
  });

  test("Open in Godot, external editor, Copy path and Reveal in Finder", async ({ app, page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await app.open({ view: "files" });
    await open(page, "raccoon.gd", "class_name Raccoon");
    const bar = page.locator(".bar");
    await bar.getByRole("button", { name: "Open in Godot" }).click();
    await expect.poll(async () => (await app.calls("open_project_in_godot")).length).toBe(1);
    await expect(page.locator("[data-sonner-toast]", { hasText: "go to line" })).toBeVisible();

    await bar.getByRole("button", { name: "Open in external editor" }).click();
    await expect.poll(async () => (await app.calls("files_open_external")).map((c) => c.args.path)).toEqual(["game/critters/raccoon.gd"]);

    await bar.getByRole("button", { name: "Reveal in Finder" }).click();
    await expect.poll(async () => (await app.calls("files_reveal")).map((c) => c.args.path)).toEqual(["game/critters/raccoon.gd"]);

    await bar.getByRole("button", { name: "Copy path" }).click();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Copied res://game/critters/raccoon.gd" })).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("res://game/critters/raccoon.gd");
  });

  test("a failed reveal says so", async ({ app, page }) => {
    await app.open({ view: "files", fail: { files_reveal: "game/x.gd isn't in the project." } });
    await open(page, "raccoon.gd", "class_name Raccoon");
    await page.locator(".bar").getByRole("button", { name: "Reveal in Finder" }).click();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Couldn't show raccoon.gd in Finder" })).toBeVisible();
  });
});
