// Chat context: assets, parts, files and lines, changes and hunks as chips on the
// composer, and the prompt's structured targets they become (src/context; the shape
// the Godot addon sends, docs-rs/chat-context.md). Every way in: "Add to chat" on asset
// cards, the preview header, part tiles, Files rows and lines, Timeline and Review rows,
// change cards and diff hunks; ⌘L; picking a part in the 3D preview; drag and drop;
// a pasted res:// path; and "@".
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, SMALL_CHAT, expect, test, type MockOptions } from "./mock";

const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)));
const PARTS = JSON.parse(String(fixture("parts-cube.json"))) as { parts: Record<string, string>[] };
const ALLIGATOR = "art/sources/alligator.blend";
const BELLY = "art/textures/alligator/alligator_belly_albedo.png";

const composer = (page: Page) => page.locator("main .composer");
const chip = (page: Page, key: string) => composer(page).locator(`.ctx[data-chip="${key}"]`);
const message = (page: Page) => page.getByRole("textbox", { name: "Message" });
const preview = (page: Page) => page.getByRole("complementary", { name: "Preview" });

/** The alligator's model is served as the fixture cube, its textures as the test texture. */
async function withFiles(page: Page) {
  await page.route("**/tests/fixtures/files/alligator.glb", (r) => r.fulfill({ body: fixture("files/cube.glb"), contentType: "model/gltf-binary" }));
  await page.route("**/tests/fixtures/files/alligator_*.png", (r) => r.fulfill({ body: fixture("files/texture.png"), contentType: "image/png" }));
}
async function sent(app: { calls: (cmd?: string) => Promise<{ args: Record<string, unknown> }[]> }) {
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
  return (await app.calls("send_message"))[0].args;
}

test.describe("ways in", () => {
  test("an asset card: Add to chat on hover", async ({ app, page }) => {
    await app.open({ view: "assets" });
    const cell = page.locator(`.acell:has(.acard[data-item="${ALLIGATOR}"])`);
    await cell.hover();
    await cell.getByRole("button", { name: "Add to chat" }).click();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Alligator added to the chat" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+1");
    await expect(chip(page, `asset:${ALLIGATOR}`)).toContainText(/Alligator\s*asset/);
  });

  test("the preview header and each part tile", async ({ app, page }) => {
    await withFiles(page);
    await app.open({ chat: CIGARETTE_CHAT, previewFiles: true, previewPath: "art/props/alligator.glb" });
    await preview(page).locator(".float-open").getByRole("button", { name: "Add to chat" }).click();
    await expect(chip(page, `asset:${ALLIGATOR}`)).toBeVisible();
    const tile = preview(page).locator(".part-cell", { has: page.locator(`button.part[title="${BELLY}"]`) });
    await tile.getByRole("button", { name: "Add to chat" }).click();
    await expect(chip(page, `texture:${BELLY}`)).toContainText(/Alligator · Belly albedo\s*texture/);
  });

  test("⌘L adds the previewed asset, else the selected change", async ({ app, page }) => {
    await withFiles(page);
    await app.open({ chat: CIGARETTE_CHAT, previewFiles: true, previewPath: "art/props/alligator.glb" });
    // The item is known once its parts show: ⌘L then adds the asset, not just the file.
    await expect(preview(page).getByRole("group", { name: "Parts of Alligator" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+l");
    await expect(chip(page, `asset:${ALLIGATOR}`)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(preview(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+l");
    await expect(chip(page, `change:${CIGARETTE_TX}`)).toBeVisible();
    // The shortcuts sheet lists it.
    await page.keyboard.press("ControlOrMeta+/");
    await expect(page.getByRole("dialog").getByText("Add the selection to the chat", { exact: false })).toBeVisible();
  });

  test("Files: a tree row, and the lines picked with ⌘L", async ({ app, page }) => {
    await app.open({ view: "files" });
    // Quick open shows the file and its row in the tree.
    await page.keyboard.press("ControlOrMeta+p");
    const quick = page.getByRole("dialog", { name: "Quick open" });
    await quick.getByLabel("File name").fill("raccoon.gd");
    await expect(quick.locator(".cmdk-item").first()).toBeVisible();
    await page.keyboard.press("Enter");
    const row = page.getByTestId("file-tree").getByRole("treeitem", { name: "raccoon.gd", exact: true });
    await row.hover();
    await row.getByRole("button", { name: "Add to chat" }).click();
    const code = page.getByTestId("code-view");
    await expect(code).toContainText("class_name Raccoon");
    // Lines are picked from the editor's line numbers.
    await code.locator(".cm-lineNumbers .cm-gutterElement", { hasText: /^14$/ }).click();
    await code.locator(".cm-lineNumbers .cm-gutterElement", { hasText: /^16$/ }).click({ modifiers: ["Shift"] });
    await page.keyboard.press("ControlOrMeta+l");
    await page.keyboard.press("ControlOrMeta+1");
    await expect(chip(page, "file:game/critters/raccoon.gd")).toContainText(/raccoon\.gd\s*file/);
    await expect(chip(page, "file:game/critters/raccoon.gd:14-16")).toContainText("file:14–16");
  });

  test("Timeline and Review rows, and a change card", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX], view: "timeline" });
    const item = page.locator("main .tl-item").first();
    const id = await item.locator("button.tl-row").getAttribute("data-card");
    await item.hover();
    await item.getByRole("button", { name: "Add to chat" }).click();
    await page.keyboard.press("ControlOrMeta+2");
    const row = page.locator(`main .rrow[data-card="${CIGARETTE_TX}"]`);
    await row.hover();
    await row.getByRole("button", { name: "Add to chat" }).click();
    await page.keyboard.press("ControlOrMeta+1");
    await expect(chip(page, `change:${id}`)).toBeVisible();
    await expect(chip(page, `change:${CIGARETTE_TX}`)).toBeVisible();
    // A change card in the chat adds its change too (already there: it moves to the end).
    const card = page.locator(`main .ccard[data-card="${CIGARETTE_TX}"]`);
    await card.hover();
    await card.getByRole("button", { name: "Add to chat" }).click();
    await expect(composer(page).locator(".ctx[data-chip]").last()).toHaveAttribute("data-chip", `change:${CIGARETTE_TX}`);
  });

  test("a diff hunk: its after-side lines, with the change", async ({ app, page }) => {
    const ctxRow = (i: number, s: string) => ({ k: "c", o: i, n: i, s });
    const rows = [ctxRow(1, "extends CharacterBody3D"), ctxRow(2, ""), { k: "d", o: 3, s: "const SPEED := 4.5" }, { k: "a", n: 3, s: "const SPEED := 6.0" }, ctxRow(4, "")];
    const opts: MockOptions = {
      chat: CIGARETTE_CHAT,
      pending: [CIGARETTE_TX],
      diffs: {
        files: { [CIGARETTE_TX]: { state: "review", pending: true, files: [{ path: "game/player/player.gd", change: "modified", kind: "text", added: 1, removed: 1 }] } },
        byPath: { "game/player/player.gd": { path: "game/player/player.gd", change: "modified", kind: "text", state: "review", pending: true, before: null, after: null, note: "", text: { rows, hunks: [[1, 5]], added: 1, removed: 1 } } },
      },
    };
    await app.open(opts);
    const insp = page.getByRole("complementary", { name: "Inspector" });
    await insp.getByRole("tab", { name: /Files/ }).click();
    await insp.getByRole("button", { name: "Show changes to game/player/player.gd" }).click();
    await page.getByTestId("diff-view").getByRole("button", { name: "Add lines 2–4 to chat" }).click();
    await page.keyboard.press("Escape");
    const hunk = chip(page, `hunk:${CIGARETTE_TX}:game/player/player.gd:2-4`);
    await expect(hunk).toContainText(/player\.gd\s*file:2–4/);
    await message(page).fill("Why this speed?");
    await message(page).press("Enter");
    const args = await sent(app);
    expect((args.targets as Record<string, string>[]).find((t) => t.lines)).toEqual({
      id: "res://game/player/player.gd:2-4",
      label: "player.gd",
      kind: "Resource",
      resource: "res://game/player/player.gd",
      source: "res://game/player/player.gd",
      lines: "2-4",
      transaction_id: CIGARETTE_TX,
    });
  });

  test("drag onto the composer: a card, or a res:// path", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const drop = (data: Record<string, string>) =>
      page.locator("main .composer-wrap").evaluate((el, d) => {
        const dt = new DataTransfer();
        for (const [k, v] of Object.entries(d)) dt.setData(k, v);
        el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
        el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
      }, data);
    await drop({ "application/x-joinery-chip": JSON.stringify({ key: `asset:${ALLIGATOR}`, kind: "asset", label: "Alligator", path: ALLIGATOR, icon: "cube" }) });
    await expect(chip(page, `asset:${ALLIGATOR}`)).toBeVisible();
    await drop({ "text/plain": "res://game/ui/hud.gd:328-343" });
    await expect(chip(page, "file:game/ui/hud.gd:328-343")).toContainText("file:328–343");
    // While something is over it, the composer says it takes it.
    await page.locator("main .composer-wrap").evaluate((el) => {
      const dt = new DataTransfer();
      dt.setData("text/plain", "res://game/ui/hud.gd");
      el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await expect(page.locator("main .composer-wrap.dropping")).toHaveCount(1);
  });

  test("a pasted res:// path becomes a chip; other text pastes as text", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const paste = (text: string) =>
      message(page).evaluate((el, t) => {
        const dt = new DataTransfer();
        dt.setData("text/plain", t);
        el.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
      }, text);
    await paste(`res://${BELLY}`);
    await expect(chip(page, `texture:${BELLY}`)).toBeVisible();
    await expect(message(page)).toHaveValue("");
    await paste("res://art/sources/alligator.blend res://game/ui/hud.gd");
    await expect(chip(page, `asset:${ALLIGATOR}`)).toBeVisible();
    await expect(chip(page, "file:game/ui/hud.gd")).toBeVisible();
  });

  test("@ opens a fuzzy picker of assets, parts, files, scenes and changes", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await message(page).click();
    await message(page).pressSequentially("Lighter @");
    const list = page.getByRole("listbox", { name: "Add to the chat" });
    await expect(list).toBeVisible();
    for (const group of ["Assets", "Parts", "Scenes", "Files", "Changes"]) await expect(list.locator(".at-group", { hasText: group })).toBeVisible();
    await message(page).pressSequentially("belly_alb");
    await expect(list.locator(".at-item").first()).toContainText("Alligator · Belly albedo");
    await message(page).press("Enter");
    await expect(list).toHaveCount(0);
    await expect(chip(page, `texture:${BELLY}`)).toBeVisible();
    // The typed "@query" gives way to the chip; Esc closes the picker without adding.
    await expect(message(page)).toHaveValue("Lighter ");
    await message(page).pressSequentially("@hud");
    await expect(list.locator(".at-item").first()).toContainText("hud.gd");
    await message(page).press("Escape");
    await expect(list).toHaveCount(0);
    // "Context" opens it too.
    await composer(page).getByRole("button", { name: "Context", exact: true }).click();
    await expect(list).toBeVisible();
  });
});

test.describe("part picking in the 3D preview", () => {
  async function pick(page: Page, by: "Object" | "Material") {
    const viewer = preview(page).getByTestId("model-viewer");
    await expect(viewer).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    await viewer.getByRole("button", { name: "Pick a part" }).click();
    await viewer.getByRole("button", { name: by }).click();
    const box = (await viewer.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 4 });
    await expect(viewer).toHaveAttribute("data-hover", by === "Material" ? "Cube/Clay" : "Cube");
    await expect(viewer.locator(".hover-tag")).toContainText("click to add");
    await page.mouse.down();
    await page.mouse.up();
  }

  test("a material resolves through the registry and is sent as its part", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, previewFiles: true, previewPath: "art/props/cube.glb", answers: { asset_parts: PARTS } });
    await pick(page, "Material");
    const c = chip(page, "part:art/props/cube.glb#Cube/Clay");
    await expect(c).toContainText(/Clay · Cube\s*part/);
    expect((await app.calls("asset_parts"))[0].args).toEqual({ project: PROJECT, asset: "art/props/cube.glb" });
    await message(page).fill("Make it terracotta");
    await message(page).press("Enter");
    const targets = (await sent(app)).targets as Record<string, string>[];
    const material = PARTS.parts.find((p) => p.part_kind === "material")!;
    expect(targets.find((t) => t.part_kind)).toEqual({ ...material, tool: "Blender" });
  });

  test("without the registry, a pick is named from the glTF, and says so", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, previewFiles: true, previewPath: "art/props/cube.glb" });
    await pick(page, "Object");
    const c = chip(page, "part:art/props/cube.glb#Cube");
    await expect(c).toContainText(/Cube\s*part/);
    await c.hover();
    await expect(page.getByRole("tooltip")).toContainText("Named from the model file");
    await message(page).fill("Rotate it");
    await message(page).press("Enter");
    const targets = (await sent(app)).targets as Record<string, string>[];
    expect(targets.find((t) => t.part_kind)).toMatchObject({
      id: "res://art/props/cube.glb#object=Cube",
      kind: "Object",
      part_kind: "object",
      object: "Cube",
      resource: "res://art/props/cube.glb",
      source: "res://art/sources/cube.blend",
      owner: "blender",
      tool: "Blender",
    });
  });
});

test.describe("chips", () => {
  const SEED = [
    { key: `asset:${ALLIGATOR}`, kind: "asset", label: "Alligator", path: ALLIGATOR, icon: "cube" },
    { key: "file:game/ui/hud.gd:328-343", kind: "file", label: "hud.gd", path: "game/ui/hud.gd", lines: { from: 328, to: 343 }, icon: "fileCode" },
  ];
  const seeded = { chat: CIGARETTE_CHAT, storage: { [`joinery.contextDraft:${PROJECT}`]: JSON.stringify({ [CIGARETTE_CHAT]: SEED }) } };

  test("removable, reorderable, and kept per chat draft", async ({ app, page }) => {
    await app.open(seeded);
    const keys = () => composer(page).locator(".ctx[data-chip]:not(.sel)").evaluateAll((els) => els.map((e) => e.getAttribute("data-chip")));
    expect(await keys()).toEqual([`asset:${ALLIGATOR}`, "file:game/ui/hud.gd:328-343"]);
    await chip(page, `asset:${ALLIGATOR}`).focus();
    await page.keyboard.press("Alt+ArrowRight");
    expect(await keys()).toEqual(["file:game/ui/hud.gd:328-343", `asset:${ALLIGATOR}`]);
    // A new chat has its own draft; coming back finds this one.
    await page.getByRole("button", { name: /New chat/ }).click();
    await expect(chip(page, `asset:${ALLIGATOR}`)).toHaveCount(0);
    await page.locator("button.thread", { hasText: "smoking cigarettes" }).click();
    await expect(chip(page, `asset:${ALLIGATOR}`)).toBeVisible();
    expect(await keys()).toEqual(["file:game/ui/hud.gd:328-343", `asset:${ALLIGATOR}`]);
    await chip(page, `asset:${ALLIGATOR}`).getByRole("button", { name: "Remove Alligator" }).click();
    expect(await keys()).toEqual(["file:game/ui/hud.gd:328-343"]);
    // The draft is kept across a restart.
    const saved = await page.evaluate((k) => localStorage.getItem(k), `joinery.contextDraft:${PROJECT}`);
    expect(JSON.parse(saved!)[CIGARETTE_CHAT].map((c: { key: string }) => c.key)).toEqual(["file:game/ui/hud.gd:328-343"]);
  });

  test("opening a new chat starts with no selected files even if an earlier new chat had chips", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { [`joinery.contextDraft:${PROJECT}`]: JSON.stringify({ "": SEED }) } });
    await page.getByRole("button", { name: /New chat/ }).click();
    await expect(composer(page).locator(".ctx[data-chip]")).toHaveCount(0);
    // Add a chip in the new chat, then click New chat again -> must be empty.
    await page.getByRole("textbox", { name: "Message" }).click();
    await page.keyboard.type("@hud.gd");
    await page.keyboard.press("Enter");
    await expect(composer(page).locator(".ctx[data-chip]")).toHaveCount(1);
    await page.getByRole("button", { name: /New chat/ }).click();
    await expect(composer(page).locator(".ctx[data-chip]")).toHaveCount(0);
  });

  test("hovering a chip shows exactly what is sent", async ({ app, page }) => {
    await app.open(seeded);
    await chip(page, `asset:${ALLIGATOR}`).hover();
    const tip = page.getByRole("tooltip");
    await expect(tip).toContainText("Sent with your message");
    await expect(tip).toContainText("alligator.blend");
    await expect(tip).toContainText("Blender");
    await expect(tip.locator(".k", { hasText: "recipe" })).toBeVisible();
  });

  test("sending carries the chips as structured targets, the selected change first, then clears the draft", async ({ app, page }) => {
    await app.open(seeded);
    await message(page).fill("Show the alligator on the win screen");
    await message(page).press("Enter");
    const args = await sent(app);
    expect(args.text).toBe(
      "Show the alligator on the win screen\n\nContext:\n- Change f47324e: Cigarette needs lighting, 10 puffs, burns down, glowing tip, speed kick; realistic rifle with shells, reload and new sounds\n- art/sources/alligator.blend\n- game/ui/hud.gd:328-343",
    );
    expect(args.targets).toEqual([
      { id: `change:${CIGARETTE_TX}`, label: "Cigarette needs lighting, 10 puffs, burns down, glowing tip, speed kick; realistic rifle with shells, reload and new sounds", kind: "Change", transaction_id: CIGARETTE_TX },
      {
        id: `res://${ALLIGATOR}`,
        label: "Alligator",
        kind: "Object",
        resource: `res://${ALLIGATOR}`,
        source: `res://${ALLIGATOR}`,
        owner: "blender",
        tool: "Blender",
        recipe: "res://recipes/bc4044d00cff407a8003822df52f7b95.toml",
      },
      { id: "res://game/ui/hud.gd:328-343", label: "hud.gd", kind: "Resource", resource: "res://game/ui/hud.gd", source: "res://game/ui/hud.gd", lines: "328-343" },
    ]);
    await expect(composer(page).locator(".ctx[data-chip]:not(.sel)")).toHaveCount(0);
  });

  test("no chips: an empty targets list", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await composer(page).locator(".ctx.sel").getByRole("button").click();
    await message(page).fill("Hello");
    await message(page).press("Enter");
    const args = await sent(app);
    expect(args.targets).toEqual([]);
    expect(args.text).toBe("Hello");
  });
});

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} look`, () => {
    const SEED = [
      { key: `asset:${ALLIGATOR}`, kind: "asset", label: "Alligator", path: ALLIGATOR, icon: "cube" },
      { key: "part:art/props/alligator.glb#Body/Belly", kind: "part", label: "Body · Belly", path: "art/props/alligator.glb", part: { object: "Body", material: "Belly", slot: 2 }, icon: "layers", named: "gltf" },
      { key: `texture:${BELLY}`, kind: "texture", label: "Alligator · Belly albedo", path: BELLY, icon: "image" },
      { key: "file:game/ui/hud.gd:328-343", kind: "file", label: "hud.gd", path: "game/ui/hud.gd", lines: { from: 328, to: 343 }, icon: "fileCode" },
    ];
    const open = (app: { open: (o: MockOptions) => Promise<void> }) =>
      app.open({ theme, chat: CIGARETTE_CHAT, storage: { [`joinery.contextDraft:${PROJECT}`]: JSON.stringify({ [CIGARETTE_CHAT]: SEED }) } });

    test("chips with the hover card", async ({ app, page }) => {
      await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
      await open(app);
      await message(page).fill("Make the belly a lighter cream, and show the alligator on the win screen");
      await chip(page, `asset:${ALLIGATOR}`).hover();
      await expect(page.getByRole("tooltip")).toBeVisible();
      const box = (await page.locator("main .composer-wrap").boundingBox())!;
      await expect(page).toHaveScreenshot(`context-chips-${theme}.png`, { clip: { x: box.x, y: box.y - 300, width: box.width, height: box.height + 300 } });
    });

    test("the @ picker", async ({ app, page }) => {
      await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
      await open(app);
      await message(page).click();
      await message(page).pressSequentially("Match @alli");
      const list = page.getByRole("listbox", { name: "Add to the chat" });
      await expect(list.locator(".at-item").first()).toContainText("Alligator");
      const box = (await page.locator("main .composer-wrap").boundingBox())!;
      await expect(page).toHaveScreenshot(`context-picker-${theme}.png`, { clip: { x: box.x, y: box.y - 380, width: box.width, height: box.height + 380 } });
    });
  });
}

test.describe("files from outside the project", () => {
  test("a pasted screenshot and a pasted file become chips the request names", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await message(page).click();
    await message(page).evaluate((box) => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array([137, 80, 78, 71, 1, 2, 3])], "image.png", { type: "image/png" }));
      dt.items.add(new File(["level notes"], "notes.txt", { type: "text/plain" }));
      box.dispatchEvent(new ClipboardEvent("paste", { clipboardData: dt, bubbles: true, cancelable: true }));
    });
    await expect(chip(page, "file:.joinery/attachments/1/Pasted image.png")).toBeVisible();
    await expect(chip(page, "file:.joinery/attachments/1/notes.txt")).toBeVisible();
    if (process.env.ATTACH_SHOT) await composer(page).screenshot({ path: process.env.ATTACH_SHOT });
    // The bytes went through whole.
    expect(await page.evaluate(() => (window as unknown as { __attached: { name: string; size: number }[] }).__attached)).toEqual([
      { name: "Pasted image.png", size: 7 },
      { name: "notes.txt", size: 11 },
    ]);
    // Text still pastes as text.
    await message(page).fill("Use these");
    await message(page).press("Enter");
    const body = JSON.stringify(await sent(app));
    expect(body).toContain(".joinery/attachments/1/Pasted image.png");
    expect(body).toContain(".joinery/attachments/1/notes.txt");
    // The sent message shows them, not their paths: the picture as a thumbnail, the
    // file as a chip, each opening in the preview.
    const ask = page.locator(".ask-b").last();
    await expect(ask.locator("blockquote")).toHaveText("Use these");
    await expect(ask).not.toContainText("Context:");
    await expect(ask.getByTestId("ask-pictures").getByRole("button", { name: "Preview Pasted image.png" })).toBeVisible();
    await expect(ask.getByTestId("ask-context")).toContainText("notes.txt");
    if (process.env.ASK_SHOT) await ask.screenshot({ path: process.env.ASK_SHOT });
    await ask.getByRole("button", { name: "Preview Pasted image.png" }).click();
    await expect(page.getByRole("complementary", { name: "Preview" })).toBeVisible();
  });

  test("a file dropped on the message box is attached", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await composer(page).evaluate((el) => {
      const dt = new DataTransfer();
      dt.items.add(new File(["x"], "sketch.png", { type: "image/png" }));
      el.dispatchEvent(new DragEvent("dragover", { dataTransfer: dt, bubbles: true, cancelable: true }));
      el.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
    });
    await expect(chip(page, "file:.joinery/attachments/1/sketch.png")).toBeVisible();
  });
});
