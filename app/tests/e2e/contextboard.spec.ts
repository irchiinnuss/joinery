// Screenshots of chat context as built (design/context/chosen-*.png). Not a check: runs
// only with BOARD=1, e.g. `BOARD=1 npx playwright test contextboard`. yard-day's real chat
// (the cigarette change), its alligator item in the preview, lines of its real hud.gd,
// and a part picked in the 3D preview, named by the registry (tests/fixtures/parts-cube.json:
// joinery/parts.py's own output for the fixture cube).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { CIGARETTE_CHAT, PROJECT, expect, test, type MockOptions } from "./mock";
import type { Page } from "@playwright/test";

const OUT = "../design/context";
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");
const fixture = (name: string) => readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)));

const ALLIGATOR = "art/sources/alligator.blend";
const BELLY = "art/textures/alligator/alligator_belly_albedo.png";
const CHIPS = [
  { key: `asset:${ALLIGATOR}`, kind: "asset", label: "Alligator", path: ALLIGATOR, image: BELLY, icon: "cube" },
  { key: `texture:${BELLY}`, kind: "texture", label: "Alligator · Belly albedo", path: BELLY, image: BELLY, icon: "image" },
  { key: "file:game/ui/hud.gd:328-343", kind: "file", label: "hud.gd", path: "game/ui/hud.gd", lines: { from: 328, to: 343 }, icon: "fileCode" },
];

async function open(page: Page, app: { open: (o: MockOptions) => Promise<void> }, theme: "dark" | "light", extra: MockOptions = {}, chips = CHIPS) {
  await page.route("**/tests/fixtures/files/alligator.glb", (r) => r.fulfill({ body: fixture("files/cube.glb"), contentType: "model/gltf-binary" }));
  await page.route("**/tests/fixtures/files/alligator_*.png", (r) => r.fulfill({ body: fixture("files/texture.png"), contentType: "image/png" }));
  await app.open({
    theme,
    chat: CIGARETTE_CHAT,
    previewFiles: true,
    previewPath: "art/props/alligator.glb",
    answers: { thumbnail: `${PROJECT}/art/textures/alligator/texture.png`, asset_info: { exists: true, size: 1528, modified: 1795900000, lock: null } },
    storage: { "joinery.previewCard": "closed", [`joinery.contextDraft:${PROJECT}`]: JSON.stringify({ [CIGARETTE_CHAT]: chips }) },
    ...extra,
  });
  await expect(page.getByRole("complementary", { name: "Preview" }).getByTestId("model-viewer")).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
}
const message = (page: Page) => page.getByRole("textbox", { name: "Message" });

for (const theme of ["dark", "light"] as const) {
  test.describe(theme, () => {
    test.beforeEach(async ({ page }) => page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z")));

    test("compose with the hover card", async ({ app, page }) => {
      await open(page, app, theme);
      await message(page).fill("Make the belly a lighter cream, and show the alligator on the win screen with the same glow as the cigarette tip");
      await page.locator(`main .ctx[data-chip="asset:${ALLIGATOR}"]`).hover();
      await expect(page.getByRole("tooltip")).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/chosen-compose-${theme}.png` });
    });

    test("the @ picker", async ({ app, page }) => {
      await open(page, app, theme, {}, CHIPS.slice(0, 1));
      await message(page).click();
      await message(page).pressSequentially("Make the belly lighter, like @hud");
      await expect(page.getByRole("listbox", { name: "Add to the chat" }).locator(".at-item").first()).toBeVisible();
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/chosen-picker-${theme}.png` });
    });

    test("part picking", async ({ app, page }) => {
      await open(page, app, theme, { previewPath: "art/props/cube.glb", answers: { asset_parts: JSON.parse(String(fixture("parts-cube.json"))), thumbnail: `${PROJECT}/art/textures/alligator/texture.png` } }, CHIPS.slice(0, 1));
      const viewer = page.getByRole("complementary", { name: "Preview" }).getByTestId("model-viewer");
      await viewer.getByRole("button", { name: "Pick a part" }).click();
      await viewer.getByRole("button", { name: "Material" }).click();
      const box = (await viewer.boundingBox())!;
      await page.mouse.move(box.x + box.width / 2 - 20, box.y + box.height / 2 + 10, { steps: 4 });
      await page.mouse.down();
      await page.mouse.up();
      await expect(page.locator('main .ctx[data-chip="part:art/props/cube.glb#Cube/Clay"]')).toBeVisible();
      await page.mouse.move(box.x + box.width / 2 - 10, box.y + box.height / 2 + 20, { steps: 2 });
      await expect(viewer).toHaveAttribute("data-hover", "Cube/Clay");
      await page.waitForTimeout(400);
      await page.screenshot({ path: `${OUT}/chosen-pick-${theme}.png` });
    });

    test("Add to chat on an asset card", async ({ app, page }) => {
      await open(page, app, theme, {}, []);
      await page.keyboard.press("ControlOrMeta+3");
      const cell = page.locator(`.acell:has(.acard[data-item="${ALLIGATOR}"])`);
      await cell.scrollIntoViewIfNeeded();
      await cell.hover();
      await cell.getByRole("button", { name: "Add to chat" }).hover();
      await page.waitForTimeout(900);
      await page.screenshot({ path: `${OUT}/chosen-assets-${theme}.png` });
    });
  });
}
