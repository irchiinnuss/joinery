// The scene view (src/scene): a scene open beside its chat, drawn by the hidden Godot
// (mocked here: tests/e2e/mock.ts answers scene_* with yard-day's real scene names, nodes
// and pictures), a node list in a drawer that folds, picking, moving a node by hand with
// the handles or typed numbers (each move the user's own saved change, with undo), a
// change waiting on the scene shown before and after, a popped-out window, and the draft
// an install with stock Godot only gets. The renderer itself is tested for real in
// app/src-tauri/tests/scene_real.rs.
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, PROJECT, SMALL_CHAT, expect, test } from "./mock";

const HOME = "game/lobby/home_yard.tscn";
const GRILL = "Rooms/Hangout/Grill";
/** A real yard-day change that touches a scene (game/backyard_blockout.tscn), shown as waiting. */
const SCENE_CHANGE = "db7f49d8e95d48778614f97a7497d2b3";

const view = (page: Page) => page.getByTestId("scene-view");
const stage = (page: Page) => page.getByTestId("scene-stage");
const picker = (page: Page) => page.getByRole("dialog", { name: "Scenes" });
const composer = (page: Page) => page.locator("main .composer");
const chip = (page: Page, key: string) => composer(page).locator(`.ctx[data-chip="${key}"]`);
const line = (page: Page) => page.getByTestId("scene-picked");
const toastOf = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]", { hasText: text });
type App = { calls: (cmd?: string) => Promise<{ cmd: string; args: Record<string, unknown> }[]>; open: (o?: Record<string, unknown>) => Promise<void> };

/** Open a scene from the picker and wait for its first picture. */
async function openScene(page: Page, name: string) {
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await picker(page).getByLabel("Scene name").fill(name);
  await page.keyboard.press("Enter");
  await expect(view(page)).toHaveAttribute("data-scene", new RegExp(`${name}$`));
}
async function drawn(page: Page) {
  await expect(page.getByTestId("scene-picture")).toBeVisible();
}
/** Click the grill in the picture (where yard-day's own render has it). */
async function pickGrill(page: Page) {
  const box = (await stage(page).boundingBox())!;
  // Where the grill is in yard-day's render, as a view of this shape shows it (mock.ts sceneCut).
  const wide = Math.min(1, box.width / box.height / 1.6);
  await page.mouse.click(box.x + (box.width * (0.282 - (1 - wide) * 0.2)) / wide, box.y + box.height * 0.39);
  await expect(page.getByTestId("scene-selection")).toBeVisible();
  await expect(line(page)).toContainText("Grill");
}
/** Drag a handle by (dx, dy) pixels. */
async function dragHandle(page: Page, axis: string, dx: number, dy: number, modifier?: "Control") {
  const handle = page.getByTestId(`scene-handle-${axis}`).locator(".hit");
  const box = (await handle.boundingBox())!;
  const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
  await page.mouse.move(x, y);
  await page.mouse.down();
  if (modifier) await page.keyboard.down(modifier);
  await page.mouse.move(x + dx / 2, y + dy / 2, { steps: 3 });
  await page.mouse.move(x + dx, y + dy, { steps: 3 });
  if (modifier) await page.keyboard.up(modifier);
  await page.mouse.up();
}
const numbers = async (page: Page) => Promise.all(["x", "y", "z"].map(async (a) => Number(await page.getByTestId(`scene-num-${a}`).inputValue())));
const saves = async (app: App) => (await app.calls("scene_save")).map((c) => c.args);

test.describe("opening a scene", () => {
  test("the chat's Scenes button: every scene by kind, opened beside the conversation", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await expect(view(page)).toHaveCount(0);
    // In the chat's header row, not the sidebar.
    await expect(page.locator("#sidebar").getByTestId("scenes-button")).toHaveCount(0);
    await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Scenes" }).click();
    const list = picker(page);
    await expect(list.locator(".cmdk-group")).toHaveText([/Levels\s*3/, /Objects\s*3/, /UI\s*1/, /2D\s*1/, /Built by script\s*2/]);
    await expect(list.locator('[data-kind="level"]')).toHaveCount(3);
    await expect(list.locator('[data-kind="object"]').first()).toContainText(/placed 2×/);
    await expect(list.locator('[data-kind="script"]').first()).toContainText("main scene");
    await list.locator(".cmdk-item", { hasText: "home_yard.tscn" }).click();
    await expect(list).toHaveCount(0);
    // The scene on the left, the conversation and its composer on the right; the inspector folds.
    await expect(view(page)).toHaveAttribute("data-scene", HOME);
    await drawn(page);
    await expect(page.getByTestId("scene-kind")).toHaveText(/Level\s*· 3D/);
    await expect(composer(page)).toBeVisible();
    await expect(page.locator("#right-pane")).toHaveCount(0);
    const [scene, chat] = [(await view(page).boundingBox())!, (await composer(page).boundingBox())!];
    expect(scene.x + scene.width).toBeLessThanOrEqual(chat.x + 1);
    // The node list came from the file; the open scene rides on the draft as a chip.
    await expect(page.getByTestId("scene-nodes").getByRole("treeitem")).toHaveCount(11);
    await expect(chip(page, `scene:${HOME}`)).toContainText(/home_yard\.tscn\s*scene/);
    // Never inside Files: the view is still Chat.
    await expect(page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
    const [opened] = await app.calls("scene_open");
    // A level is framed as one: the middle of what it places.
    expect(opened.args).toMatchObject({ project: PROJECT, path: HOME, mode: "saved", slot: "main", frame: "level" });
  });

  test("⌘K “Open scene…” and ⇧⌘O open the same picker; Esc closes it", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog", { name: "Command menu" }).getByLabel("Command").fill("open scene");
    await page.keyboard.press("Enter");
    await expect(picker(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Shift+o");
    await picker(page).getByLabel("Scene name").fill("grill");
    await expect(picker(page).locator(".cmdk-item")).toHaveCount(1);
    await page.keyboard.press("Enter");
    await expect(view(page)).toHaveAttribute("data-scene", "game/hangout/grill.tscn");
    await expect(page.getByTestId("scene-kind")).toHaveText(/Object\s*· 3D/);
    // An object is framed whole.
    expect((await app.calls("scene_open")).at(-1)?.args).toMatchObject({ path: "game/hangout/grill.tscn", frame: "object" });
    // The Scenes button stays reachable from other views too, and double-Shift opens it.
    await page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Files", exact: true }).click();
    await expect(page.getByTestId("scenes-button")).toBeVisible();
    await page.keyboard.press("Shift");
    await page.keyboard.press("Shift");
    await expect(picker(page)).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(picker(page)).toHaveCount(0);
  });

  test("the composer's @ picker has a way in too", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await page.getByRole("textbox", { name: "Message" }).click();
    await page.keyboard.type("@");
    await page.getByTestId("at-open-scene").click();
    await expect(page.getByRole("listbox", { name: "Add to the chat" })).toHaveCount(0);
    await picker(page).locator(".cmdk-item", { hasText: "grill.tscn" }).click();
    await expect(view(page)).toHaveAttribute("data-scene", "game/hangout/grill.tscn");
  });

  test("Files: a scene's Open scene goes to the chat, not a picture inside Files", async ({ app, page }) => {
    await app.open({ view: "files" });
    await page.keyboard.press("ControlOrMeta+p");
    await page.getByRole("dialog", { name: "Quick open" }).getByLabel("File name").fill("raccoon.tscn");
    await page.keyboard.press("Enter");
    await page.getByTestId("open-scene").click();
    await expect(view(page)).toHaveAttribute("data-scene", "game/critters/raccoon.tscn");
    await expect(page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(composer(page)).toBeVisible();
  });

  test("Assets: a scene's preview offers Open scene", async ({ app, page }) => {
    await app.open({ view: "assets", previewFiles: true, previewPath: "game/level.tscn" });
    await page.getByTestId("preview-open-scene").click();
    await expect(view(page)).toHaveAttribute("data-scene", "game/level.tscn");
    await expect(page.getByRole("complementary", { name: "Preview" })).toHaveCount(0);
  });

  test("a scene belongs to its chat: another chat has none, and coming back shows it again", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await page.keyboard.press("ControlOrMeta+n");
    await expect(view(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+[");
    await expect(view(page)).toHaveAttribute("data-scene", HOME);
    // Remembered across a restart, per chat.
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await expect(view(page)).toHaveAttribute("data-scene", HOME);
    // ⌘W closes the scene, not the window.
    await page.keyboard.press("ControlOrMeta+w");
    await expect(view(page)).toHaveCount(0);
  });

  test("scene/chat toggles: Scene viewer button is always present in Chat, collapses chat, and switches back", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    const reopen = page.getByTestId("scene-reopen");
    await expect(reopen).toBeVisible();
    await expect(reopen).toHaveText("Scene viewer");
    // Before any scene was opened, clicking Scene viewer opens the picker.
    await reopen.click();
    await expect(picker(page)).toBeVisible();
    await picker(page).locator(".cmdk-item", { hasText: "home_yard.tscn" }).click();
    await drawn(page);
    await expect(reopen).toHaveCount(0);
    await expect(composer(page)).toBeVisible();
    // Collapse chat beside scene.
    const chatToggle = page.getByTestId("scene-chat-toggle");
    await expect(chatToggle).toHaveAttribute("aria-pressed", "true");
    await chatToggle.click();
    await expect(composer(page)).toHaveCount(0);
    await expect(chatToggle).toHaveAttribute("aria-pressed", "false");
    // Close scene -> goes to Chat and offers the Scene viewer button to switch back.
    await page.getByTestId("scene-close").click();
    await expect(view(page)).toHaveCount(0);
    await expect(composer(page)).toBeVisible();
    await expect(reopen).toBeVisible();
    // Clicking it switches back from Chat to Scene with Chat (chat uncollapsed).
    await reopen.click();
    await expect(view(page)).toHaveAttribute("data-scene", HOME);
    await expect(composer(page)).toBeVisible();
    await expect(reopen).toHaveCount(0);
  });
});

test.describe("looking", () => {
  test("the node list is a drawer: its button and ⇧⌘L fold it, the scene takes the room, and it is remembered", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    const toggle = page.getByTestId("scene-drawer-toggle");
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    const wide = (await stage(page).boundingBox())!.width;
    await toggle.click();
    await expect(page.getByTestId("scene-nodes")).toHaveCount(0);
    await expect(toggle).toHaveAttribute("aria-pressed", "false");
    await expect.poll(async () => (await stage(page).boundingBox())!.width).toBeGreaterThan(wide + 200);
    await page.keyboard.press("ControlOrMeta+Shift+l");
    await expect(page.getByTestId("scene-nodes")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Shift+l");
    await expect(page.getByTestId("scene-nodes")).toHaveCount(0);
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await expect(view(page)).toBeVisible();
    await expect(page.getByTestId("scene-nodes")).toHaveCount(0);
  });

  test("the drawer's shortcut can be rebound in Settings, and the button's tooltip follows", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await page.keyboard.press("ControlOrMeta+,");
    await page.getByRole("tab", { name: "Keyboard shortcuts" }).click();
    const keys = page.getByRole("region", { name: "Keyboard shortcuts" });
    const combo = keys.getByRole("button", { name: "Shortcut for Show or hide the scene's nodes", exact: true });
    await combo.click();
    await expect(combo).toHaveText("Press keys…");
    await page.keyboard.press("ControlOrMeta+Alt+j");
    await expect(combo).toHaveText(/^(⌥⌘J|Ctrl\+Alt\+J)$/);
    await page.keyboard.press("ControlOrMeta+,");
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    const toggle = page.getByTestId("scene-drawer-toggle");
    await expect(toggle).toHaveAttribute("title", /\((⌥⌘J|Ctrl\+Alt\+J)\)$/);
    // The old keys do nothing; the new ones fold it.
    await page.keyboard.press("ControlOrMeta+Shift+l");
    await page.waitForTimeout(100);
    await expect(page.getByTestId("scene-nodes")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Alt+j");
    await expect(page.getByTestId("scene-nodes")).toHaveCount(0);
  });

  test("dragging orbits, ⇧-drag pans, the wheel zooms: each asks Godot for the new view", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    const request = async () => ((await app.calls("scene_frame")).at(-1)!.args.request as Record<string, number & number[]>);
    const first = await request();
    expect(first).toMatchObject({ op: "frame", yaw: 35, pitch: -28, dist: 1 });
    const box = (await stage(page).boundingBox())!;
    const [x, y] = [box.x + box.width * 0.7, box.y + box.height * 0.7];
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 100, y + 40, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await request()).yaw).toBe(-5);
    expect((await request()).pitch).toBe(-40);
    const panBefore = (await request()).pan[0];
    await page.keyboard.down("Shift");
    await page.mouse.move(x, y);
    await page.mouse.down();
    await page.mouse.move(x + 50, y, { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up("Shift");
    await expect.poll(async () => (await request()).pan[0]).toBeLessThan(panBefore);
    await page.mouse.wheel(0, 300);
    await expect.poll(async () => (await request()).dist).toBeGreaterThan(1.4);
    // Fit puts the whole scene back in view.
    await page.getByTestId("scene-fit").click();
    await expect.poll(async () => (await request()).dist).toBe(1);
    expect((await request()).pan).toEqual([0, 0, 0]);
  });

  test("As saved is the default; Scripts running reopens the scene with the project's scripts", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await expect(page.getByTestId("scene-mode-saved")).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("scene-mode-run").click();
    await expect(page.getByTestId("scene-mode-run")).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await app.calls("scene_open")).at(-1)!.args.mode).toBe("run");
    // With the game moving things, nothing is moved by hand.
    await pickGrill(page);
    await expect(page.getByTestId("scene-gizmo")).toHaveCount(0);
    await expect(page.getByTestId("scene-num-x")).toBeDisabled();
    await expect(line(page)).toContainText("Switch to As saved to move things");
  });

  test("a scene its script builds says so, and offers to run its scripts", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "generated_yard.tscn");
    await expect(page.getByTestId("scene-kind")).toHaveText("Built by script");
    await expect(stage(page)).toContainText("Nothing to draw from the file");
    await expect(stage(page)).toContainText("generated_yard.gd builds this scene when the game starts.");
    expect(await app.calls("scene_open")).toHaveLength(0);
    await page.getByTestId("scene-run-scripts").click();
    await drawn(page);
    expect((await app.calls("scene_open")).at(-1)!.args).toMatchObject({ path: "game/yardgen/generated_yard.tscn", mode: "run" });
  });

  test("a UI scene is drawn flat at its own size", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "phone_feed.tscn");
    await drawn(page);
    await expect(page.getByTestId("scene-kind")).toHaveText(/UI\s*· 540 × 1080/);
    await expect(stage(page)).toContainText(/540 × 1080\s*· shown at \d+%/);
    const [picture, area] = [(await page.getByTestId("scene-picture").boundingBox())!, (await stage(page).boundingBox())!];
    expect(picture.width / picture.height).toBeCloseTo(0.5, 2);
    expect(picture.height).toBeLessThan(area.height);
    // No orbit, no handles: there is no camera to move.
    await expect(page.getByTestId("scene-tool-move")).toHaveCount(0);
  });
});

test.describe("picking and moving by hand", () => {
  test("a click on the picture picks the placed scene as one node; so does the node list", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await pickGrill(page);
    const picked = (await app.calls("scene_call")).find((c) => (c.args.request as { op: string }).op === "pick")!;
    expect(picked.args.request).toMatchObject({ op: "pick", yaw: 35 });
    await expect(page.getByTestId("scene-nodes").getByRole("treeitem", { name: /Grill/ })).toHaveAttribute("aria-selected", "true");
    await expect(line(page)).toContainText("Placed scene");
    await expect(line(page)).toContainText("game/hangout/grill.tscn");
    expect(await numbers(page)).toEqual([-7.4, 0.2, -10.6]);
    // The picked node rides on the draft beside its scene, and goes with the request.
    await expect(chip(page, `node:${HOME}#${GRILL}`)).toContainText(/Grill\s*node/);
    // Another pick replaces it; a click on nothing picks nothing.
    await page.getByTestId("scene-nodes").getByRole("treeitem", { name: /ChairA/ }).click();
    await expect(chip(page, `node:${HOME}#Rooms/Hangout/ChairA`)).toBeVisible();
    await expect(chip(page, `node:${HOME}#${GRILL}`)).toHaveCount(0);
    const box = (await stage(page).boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.9, box.y + box.height * 0.9);
    await expect(page.getByTestId("scene-selection")).toHaveCount(0);
    await expect(line(page)).toContainText("11 nodes");
    // Sent: the scene and the node are structured targets.
    await pickGrill(page);
    await page.getByRole("textbox", { name: "Message" }).fill("Move it next to the back door");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    const sent = (await app.calls("send_message"))[0].args;
    expect(sent.targets).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: `res://${HOME}`, kind: "Scene" }),
      expect.objectContaining({ id: `res://${HOME}#node=${GRILL}`, kind: "Scene", node: GRILL, label: "Grill" }),
    ]));
    expect(String(sent.text)).toContain(`- ${HOME} › node ${GRILL}`);
  });

  test("dragging a handle moves the node, changes the numbers and saves the move as your own change", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await pickGrill(page);
    await expect(page.getByTestId("scene-gizmo")).toHaveAttribute("data-tool", "move");
    const before = (await page.getByTestId("scene-selection").boundingBox())!;
    const listed = (await app.calls("list_transactions")).length;
    await dragHandle(page, "x", 120, 20);
    await expect(toastOf(page, "Moved Grill along X. Saved as your change.")).toBeVisible();
    const [x, y, z] = await numbers(page);
    expect(x).toBeGreaterThan(-7.4 + 1);
    expect([y, z]).toEqual([0.2, -10.6]);
    // The picture follows: the selection sits further right.
    await expect.poll(async () => (await page.getByTestId("scene-selection").boundingBox())!.x).toBeGreaterThan(before.x + 20);
    // One save, of that node's transform only, in Godot's own text, against the file as read.
    const [save] = await saves(app);
    // The Timeline's words for it are the toast's.
    expect(save).toMatchObject({ project: PROJECT, path: HOME, summary: "Moved Grill along X" });
    expect(String(save.base)).toMatch(/^[0-9a-f]{64}$/);
    expect(save.edits).toEqual([{ node: GRILL, props: { transform: expect.stringMatching(/^Transform3D\(.*, -10\.6\)$/) } }]);
    // The Timeline is read again, so the change shows there.
    await expect.poll(async () => (await app.calls("list_transactions")).length).toBeGreaterThan(listed);
    // The drag told Godot where it began and how far along which axis.
    const drags = (await app.calls("scene_call")).map((c) => c.args.request as Record<string, unknown>).filter((r) => r.op === "drag");
    expect(drags.at(-1)).toMatchObject({ node: GRILL, kind: "move", axis: 0, space: "world", snap: 0 });
    expect((drags.at(-1)!.start as number[]).slice(9)).toEqual([-7.4, 0.2, -10.6]);
  });

  test("⌘Z takes the move back and saves that too; ⇧⌘Z redoes it", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await pickGrill(page);
    await expect(page.getByTestId("scene-undo")).toBeDisabled();
    await dragHandle(page, "x", 120, 20);
    await expect.poll(async () => (await saves(app)).length).toBe(1);
    const moved = await numbers(page);
    await stage(page).focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toastOf(page, /Put Grill back\. Saved as your change/)).toBeVisible();
    expect(await numbers(page)).toEqual([-7.4, 0.2, -10.6]);
    await expect.poll(async () => (await saves(app)).length).toBe(2);
    const all = await saves(app);
    // The second save is the file's first text again; each is against the hash the last one left.
    expect((all[1].edits as { props: { transform: string } }[])[0].props.transform).toMatch(/-7\.4, 0\.2, -10\.6\)$/);
    expect(all[1].base).not.toBe(all[0].base);
    expect(all[1].summary).toBe("Put Grill back");
    // Review's own ⌘Z (undo a decision) was not what ran.
    expect(await app.calls("decide")).toHaveLength(0);
    await expect(page.getByTestId("scene-redo")).toBeEnabled();
    await page.keyboard.press("ControlOrMeta+Shift+z");
    await expect.poll(async () => (await saves(app)).length).toBe(3);
    expect(await numbers(page)).toEqual(moved);
    await page.getByTestId("scene-undo").click();
    await expect.poll(async () => (await saves(app)).length).toBe(4);
    expect(await numbers(page)).toEqual([-7.4, 0.2, -10.6]);
  });

  test("holding ⌘ snaps; turn and size have handles and numbers of their own; Local follows the node", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await pickGrill(page);
    await dragHandle(page, "x", 110, 20, "Control");
    await expect.poll(async () => (await saves(app)).length).toBe(1);
    const drag = (await app.calls("scene_call")).map((c) => c.args.request as Record<string, unknown>).filter((r) => r.op === "drag").at(-1)!;
    expect(drag.snap).toBe(0.25);
    const steps = ((await numbers(page))[0] + 7.4) / 0.25;
    expect(steps).toBeGreaterThan(2);
    expect(steps).toBeCloseTo(Math.round(steps), 6);

    await page.getByTestId("scene-tool-turn").click();
    await expect(page.getByTestId("scene-gizmo")).toHaveAttribute("data-tool", "turn");
    await expect(line(page)).toContainText("Turned");
    expect(await numbers(page)).toEqual([0, 20, 0]);
    await dragHandle(page, "y", 60, 40);
    await expect(toastOf(page, "Turned Grill along Y. Saved as your change.")).toBeVisible();
    expect((await numbers(page))[1]).not.toBe(20);

    await page.getByTestId("scene-tool-size").click();
    await page.getByTestId("scene-space").click();
    await expect(page.getByTestId("scene-space")).toHaveText("Local");
    expect(await numbers(page)).toEqual([1, 1, 1]);
    await dragHandle(page, "all", 60, -60);
    await expect(toastOf(page, "Sized Grill. Saved as your change.")).toBeVisible();
    const sized = await numbers(page);
    expect(sized[0]).toBeGreaterThan(1.5);
    expect(sized).toEqual([sized[0], sized[0], sized[0]]);
    const last = (await app.calls("scene_call")).map((c) => c.args.request as Record<string, unknown>).filter((r) => r.op === "drag").at(-1)!;
    expect(last).toMatchObject({ kind: "size", axis: 3, space: "local" });
  });

  test("a typed number places the node exactly and is saved the same way", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await pickGrill(page);
    const x = page.getByTestId("scene-num-x");
    await x.fill("-4.4");
    await x.press("Enter");
    await expect(toastOf(page, "Moved Grill. Saved as your change.")).toBeVisible();
    expect(await numbers(page)).toEqual([-4.4, 0.2, -10.6]);
    expect((await saves(app))[0].edits).toEqual([{ node: GRILL, props: { transform: expect.stringMatching(/, -4\.4, 0\.2, -10\.6\)$/) } }]);
    // Something that isn't a number is put back, and nothing is saved.
    await x.fill("left a bit");
    await x.press("Enter");
    await expect(x).toHaveValue("-4.4");
    expect(await saves(app)).toHaveLength(1);
  });

  test("a file that changed on disk is read again; nothing is written over it", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT, scene: { conflict: true } });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await pickGrill(page);
    const opens = (await app.calls("scene_open")).length;
    await dragHandle(page, "x", 120, 20);
    await expect(toastOf(page, "home_yard.tscn changed on disk. It was read again; nothing of yours was written.")).toBeVisible();
    await expect.poll(async () => (await app.calls("scene_open")).length).toBeGreaterThan(opens);
    await expect(page.getByTestId("scene-undo")).toBeDisabled();
  });

  test("a 2D scene: picked by what covers the point, moved and turned in the plane, numbers in pixels and degrees", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "pond.tscn");
    await drawn(page);
    await expect(page.getByTestId("scene-kind")).toHaveText(/2D/);
    // 2D is framed by the renderer, not as a level or an object.
    expect((await app.calls("scene_open")).at(-1)?.args.frame).toBe("2d");
    // The lily pad sits right of the middle of the pond: click it.
    const box = (await stage(page).boundingBox())!;
    const zoom = Math.min(box.width / 400, box.height / 240) * 0.9;
    await page.mouse.click(box.x + box.width / 2 + 50 * zoom, box.y + box.height / 2);
    await expect(line(page)).toContainText("Lily");
    await expect(page.getByTestId("scene-handle-z")).toHaveCount(0);
    expect(await Promise.all(["x", "y"].map(async (a) => Number(await page.getByTestId(`scene-num-${a}`).inputValue())))).toEqual([250, 120]);
    await expect(line(page)).toContainText("px");
    // Drag X 40 px on screen with ⌘ held: snapped to 8 px steps, saved as Godot's Vector2.
    await dragHandle(page, "x", 40, 0, "Control");
    await expect.poll(async () => (await saves(app)).length).toBe(1);
    const x = Number(await page.getByTestId("scene-num-x").inputValue());
    expect(x % 8).toBe(250 % 8);
    expect(x).toBeGreaterThan(250);
    const [save] = await saves(app);
    expect(save.edits).toEqual([{ node: "Lily", props: { position: `Vector2(${x}, 120)`, rotation: null, scale: null } }]);
    expect(save.summary).toBe("Moved Lily along X");
    // Turn: one angle, in the plane.
    await page.getByTestId("scene-tool-turn").click();
    await expect(page.getByTestId("scene-num-r")).toHaveValue("0");
    const ring = (await page.getByTestId("scene-handle-x").locator(".hit").boundingBox())!;
    await page.mouse.move(ring.x + ring.width / 2, ring.y + ring.height / 2);
    await page.mouse.down();
    await page.mouse.move(ring.x + ring.width / 2 - 20, ring.y + ring.height / 2 + 50, { steps: 4 });
    await page.mouse.up();
    await expect.poll(async () => (await saves(app)).length).toBe(2);
    expect(Number(await page.getByTestId("scene-num-r").inputValue())).toBeGreaterThan(20);
    expect((await saves(app))[1].summary).toBe("Turned Lily");
    // A typed angle, then ⌘Z puts it back.
    await page.getByTestId("scene-num-r").fill("90");
    await page.getByTestId("scene-num-r").press("Enter");
    await expect.poll(async () => (await saves(app)).length).toBe(3);
    expect(((await saves(app))[2].edits as { props: Record<string, string> }[])[0].props.rotation).toBe("1.5708");
    await stage(page).focus();
    await page.keyboard.press("ControlOrMeta+z");
    await expect.poll(async () => (await saves(app)).length).toBe(4);
    await expect(page.getByTestId("scene-num-r")).not.toHaveValue("90");
  });

  test("a node inside a placed scene opens that scene in a pill of its own, with the way back", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await pickGrill(page);
    await page.getByTestId("scene-open-placed").click();
    await expect(view(page)).toHaveAttribute("data-scene", "game/hangout/grill.tscn");
    await expect(page.getByTestId("scene-kind")).toHaveText(/Object\s*· 3D/);
    await expect(view(page).getByRole("tab")).toHaveText([/home_yard\.tscn/, /grill\.tscn/]);
    await expect(page.getByTestId("scene-nodes").getByRole("treeitem")).toHaveText([/Grill/, /Model/, /KettleCollision/, /EatPoint/, /EatCollision/]);
    const back = page.getByTestId("scene-back");
    await expect(back).toHaveText(/home_yard\.tscn › Grill/);
    await back.click();
    await expect(view(page)).toHaveAttribute("data-scene", HOME);
    await expect(line(page)).toContainText("Grill");
    // The pills switch between this chat's scenes; closing one leaves the other.
    await view(page).getByRole("tab", { name: /grill\.tscn/ }).click();
    await expect(view(page)).toHaveAttribute("data-scene", "game/hangout/grill.tscn");
    await view(page).getByRole("button", { name: "Close grill.tscn" }).click();
    await expect(view(page)).toHaveAttribute("data-scene", HOME);
  });
});

test.describe("beyond the main window", () => {
  test("Pop out asks for a window of this scene and chat", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    await page.getByTestId("scene-pop-out").click();
    await expect.poll(async () => (await app.calls("scene_pop_out")).map((c) => c.args)).toEqual([{ project: PROJECT, chat: SMALL_CHAT, scene: HOME }]);
  });

  test("the popped-out window shows the scene and its chat, and nothing else", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await page.goto(`/tests/harness.html?window=scene&project=${encodeURIComponent(PROJECT)}&chat=${SMALL_CHAT}&scene=${encodeURIComponent(HOME)}`);
    await page.locator('body[data-ready="true"]').waitFor();
    await expect(view(page)).toHaveAttribute("data-scene", HOME);
    await drawn(page);
    await expect(composer(page)).toBeVisible();
    await expect(page.locator("#sidebar")).toHaveCount(0);
    await expect(page.getByRole("navigation", { name: "Views" })).toHaveCount(0);
    await expect(page.getByTestId("scene-pop-out")).toHaveCount(0);
    await expect(page).toHaveTitle("home_yard.tscn");
    // A move saved in the other window draws this one again from the file.
    const opens = (await app.calls("scene_open")).length;
    await app.emit("scene://saved", { project: PROJECT, scene: HOME, from: "another-window" });
    await expect.poll(async () => (await app.calls("scene_open")).length).toBeGreaterThan(opens);
    // And a pick there is picked here.
    await app.emit("scene://picked", { scene: HOME, node: GRILL, from: "another-window" });
    await expect(line(page)).toContainText("Grill");
    await expect(page.getByTestId("scene-selection")).toBeVisible();
  });

  test("the popped-out window joins the chat host the main window runs; it never starts another", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT, answers: { host_status: { state: "running", detail: "Claude Code" } } });
    await page.goto(`/tests/harness.html?window=scene&project=${encodeURIComponent(PROJECT)}&chat=${SMALL_CHAT}&scene=${encodeURIComponent(HOME)}`);
    await page.locator('body[data-ready="true"]').waitFor();
    await drawn(page);
    await page.getByRole("textbox", { name: "Message" }).fill("Move the grill nearer the chairs");
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect(await app.calls("start_chat")).toHaveLength(0);
    // What was sent carries the scene, as the main window's would.
    expect(JSON.stringify((await app.calls("send_message"))[0].args)).toContain(HOME);
  });

  test("a change waiting on the scene: before in the corner, Accept and Discard over the scene, nothing moved by hand", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [SCENE_CHANGE], txPatch: { [SCENE_CHANGE]: { summary: "Grill by the back door", files: [{ path: HOME, change: "modified" }] } } });
    await openScene(page, "home_yard.tscn");
    await drawn(page);
    const bar = page.getByTestId("scene-accept");
    await expect(bar).toContainText("Grill by the back door");
    await expect(bar).toContainText("home_yard.tscn · waiting for you");
    // The scene as it was is opened beside the scene as it is, from the copy the change kept.
    const opened = (await app.calls("scene_open")).map((c) => c.args);
    expect(opened).toEqual([expect.objectContaining({ slot: "main", beforeOf: null }), expect.objectContaining({ slot: "before", beforeOf: SCENE_CHANGE })]);
    await expect(page.getByTestId("scene-before")).toBeVisible();
    await expect(page.getByTestId("scene-before").locator("img")).toHaveJSProperty("complete", true);
    await bar.getByRole("button", { name: "Before" }).click();
    await expect(page.getByTestId("scene-before")).toHaveCount(0);
    // While it waits, the handles are away and the numbers are read-only.
    await pickGrill(page);
    await expect(page.getByTestId("scene-gizmo")).toHaveCount(0);
    await expect(page.getByTestId("scene-num-x")).toBeDisabled();
    await expect(line(page)).toContainText("Decide the change waiting on this scene first.");
    // Accept is Review's own decision; once decided the scene is drawn again and can be moved.
    await bar.getByRole("button", { name: "Accept" }).click();
    await expect(page.getByTestId("scene-accept")).toHaveCount(0);
    await expect(page.getByTestId("scene-gizmo")).toBeVisible();
    await expect.poll(async () => (await app.calls("decide")).map((c) => c.args), { timeout: 8000 }).toEqual([expect.objectContaining({ transactionId: SCENE_CHANGE, accept: true })]);
  });

  test("with stock Godot only: a draft the app draws itself, said plainly, with nothing to move", async ({ app, page }) => {
    // tests/fixtures/files/level.tscn places the fixture cube: the draft reads the file and draws it.
    await app.open({ chat: SMALL_CHAT, scene: { stock: true }, previewFiles: true });
    await openScene(page, "level.tscn");
    await expect(page.getByTestId("scene-draft-banner")).toHaveText("Draft view. Joinery's Godot editor isn't installed, so this is a draft: grass, shaders and anything scripts build are missing.");
    await expect(page.getByTestId("scene-draft")).toHaveAttribute("data-state", "ready");
    await expect(page.getByTestId("scene-draft").locator("canvas")).toBeVisible();
    // The node list still comes from the file; Godot is never asked to draw.
    await expect(page.getByTestId("scene-nodes").getByRole("treeitem")).toHaveText([/Level/, /Cube/]);
    expect(await app.calls("scene_open")).toHaveLength(0);
    expect(await app.calls("scene_frame")).toHaveLength(0);
    await expect(page.getByTestId("scene-tool-move")).toHaveCount(0);
    await expect(page.getByTestId("scene-mode-run")).toHaveCount(0);
    // A click on the cube in the draft picks the node that places it.
    const box = (await page.getByTestId("scene-draft").boundingBox())!;
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await expect(line(page)).toContainText("Cube");
    await expect(line(page)).toContainText("art/props/cube.glb");
    await expect(page.getByTestId("scene-num-x")).toHaveCount(0);
    // A scene whose model can't be read draws nothing, and says so.
    await openScene(page, "raccoon.tscn");
    await expect(page.getByTestId("scene-draft")).toHaveAttribute("data-state", "empty");
    await expect(page.getByTestId("scene-draft")).toContainText("Nothing in raccoon.tscn can be drawn without Godot");
  });
});
