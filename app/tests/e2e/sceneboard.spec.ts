// Screenshots of the built scene view (design/scene/built). Not a check: runs only with
// BOARD=1, e.g. `BOARD=1 npx playwright test sceneboard`. The pictures in the viewport
// are yard-day's scenes as Godot drew them (tests/fixtures/scene); the renderer is mocked.
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, PROJECT, SMALL_CHAT, expect, test } from "./mock";

const OUT = "../design/scene/built";
const HOME = "game/lobby/home_yard.tscn";
const SCENE_CHANGE = "db7f49d8e95d48778614f97a7497d2b3";
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

async function open(page: Page, name: string) {
  await page.keyboard.press("ControlOrMeta+Shift+o");
  await page.getByRole("dialog", { name: "Scenes" }).getByLabel("Scene name").fill(name);
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("scene-view")).toHaveAttribute("data-scene", new RegExp(`${name}$`));
}
async function settled(page: Page) {
  await expect(page.getByTestId("scene-picture")).toBeVisible();
  await page.waitForTimeout(500);
}
async function pickGrill(page: Page) {
  const box = (await page.getByTestId("scene-stage").boundingBox())!;
  // Where the grill is in yard-day's render, as a view of this shape shows it (mock.ts sceneCut).
  const wide = Math.min(1, box.width / box.height / 1.6);
  await page.mouse.click(box.x + (box.width * (0.282 - (1 - wide) * 0.2)) / wide, box.y + box.height * 0.39);
  await expect(page.getByTestId("scene-selection")).toBeVisible();
  await page.mouse.move(box.x + box.width * 0.8, box.y + box.height * 0.8);
}

for (const theme of ["dark", "light"] as const) {
  test(`level, picked, handles ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: SMALL_CHAT });
    await open(page, "home_yard.tscn");
    await settled(page);
    await pickGrill(page);
    await page.getByRole("textbox", { name: "Message" }).fill("Move it next to the back door");
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/level-picked-${theme}.png` });
    await page.getByTestId("scene-tool-turn").click();
    await page.waitForTimeout(200);
    await page.screenshot({ path: `${OUT}/level-turn-${theme}.png` });
    await page.getByTestId("scene-drawer-toggle").click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/level-drawer-closed-${theme}.png` });
  });
  test(`picker ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: SMALL_CHAT });
    await page.getByTestId("scenes-button").hover();
    await page.screenshot({ path: `${OUT}/scenes-button-${theme}.png` });
    await page.getByTestId("scenes-button").click();
    await expect(page.getByRole("dialog", { name: "Scenes" }).locator(".cmdk-item").first()).toBeVisible();
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/picker-${theme}.png` });
  });
  test(`object, nested ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: SMALL_CHAT });
    await open(page, "home_yard.tscn");
    await settled(page);
    await pickGrill(page);
    await page.getByTestId("scene-open-placed").click();
    await expect(page.getByTestId("scene-view")).toHaveAttribute("data-scene", "game/hangout/grill.tscn");
    await settled(page);
    await page.screenshot({ path: `${OUT}/object-nested-${theme}.png` });
  });
  test(`ui ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: SMALL_CHAT });
    await open(page, "phone_feed.tscn");
    await settled(page);
    await page.getByTestId("scene-nodes").getByRole("treeitem", { name: /Title/ }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/ui-${theme}.png` });
  });
  test(`2d, picked ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: SMALL_CHAT });
    await open(page, "pond.tscn");
    await settled(page);
    await page.getByTestId("scene-nodes").getByRole("treeitem", { name: /Lily/ }).click();
    await expect(page.getByTestId("scene-gizmo")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/2d-picked-${theme}.png` });
  });
  test(`built by script ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: SMALL_CHAT });
    await open(page, "generated_yard.tscn");
    await expect(page.getByTestId("scene-run-scripts")).toBeVisible();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/script-${theme}.png` });
  });
  test(`change waiting ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: CIGARETTE_CHAT, pending: [SCENE_CHANGE], txPatch: { [SCENE_CHANGE]: { summary: "Grill by the back door", files: [{ path: HOME, change: "modified" }] } } });
    await open(page, "home_yard.tscn");
    await settled(page);
    await expect(page.getByTestId("scene-before").locator("img")).toHaveJSProperty("complete", true);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/change-waiting-${theme}.png` });
  });
  test(`draft, stock Godot ${theme}`, async ({ app, page }) => {
    // tests/fixtures/files/level.tscn: the fixture cube, read from the file and drawn by the app.
    await app.open({ theme, chat: SMALL_CHAT, scene: { stock: true }, previewFiles: true });
    await open(page, "level.tscn");
    await expect(page.getByTestId("scene-draft")).toHaveAttribute("data-state", "ready");
    await page.waitForTimeout(400);
    await page.screenshot({ path: `${OUT}/draft-${theme}.png` });
  });
  test(`popped out ${theme}`, async ({ app, page }) => {
    await app.open({ theme, chat: SMALL_CHAT });
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`/tests/harness.html?window=scene&project=${encodeURIComponent(PROJECT)}&chat=${SMALL_CHAT}&scene=${encodeURIComponent(HOME)}`);
    await page.locator('body[data-ready="true"]').waitFor();
    await settled(page);
    await pickGrill(page);
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/popped-out-${theme}.png` });
  });
}
