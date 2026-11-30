// The inspector's Files tab and the diff sheet: line counts, text diffs with
// syntax colours and word marks, unified/split, folded runs, pictures, models,
// sounds, navigation keys, Esc, Accept from the sheet, and a 20,000-line file.
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, expect, test, type MockOptions } from "./mock";

const T = `${PROJECT}/.joinery/transactions/${CIGARETTE_TX}`;
const FILES = [
  { path: "game/player/player.gd", change: "modified", kind: "text", added: 2, removed: 1 },
  { path: "art/textures/texture.png", change: "modified", kind: "image", added: null, removed: null },
  { path: "art/props/cube.glb", change: "modified", kind: "model", added: null, removed: null },
  { path: "audio/sfx/beep.wav", change: "modified", kind: "audio", added: null, removed: null },
  { path: "game/notes.md", change: "created", kind: "text", added: 2, removed: 0 },
  { path: "game/big.gd", change: "modified", kind: "text", added: 400, removed: 400 },
];

// player.gd: 12 lines, one changed constant (word-marked) and one added line; lines 1-3 and 9-12 fold.
const ctx = (i: number, s: string) => ({ k: "c", o: i, n: i, s });
const PLAYER_ROWS = [
  ctx(1, "extends CharacterBody3D"),
  ctx(2, "## Moves the yard worker."),
  ctx(3, ""),
  ctx(4, "@export var jump_height: float = 1.2"),
  { k: "d", o: 5, s: "const SPEED := 4.5", w: [[15, 18]] },
  { k: "a", n: 5, s: "const SPEED := 6.0", w: [[15, 18]] },
  { k: "a", n: 6, s: "const RUN := 9.0" },
  ctx(6, ""),
  { k: "c", o: 7, n: 8, s: "func _physics_process(delta: float) -> void:" },
  { k: "c", o: 8, n: 9, s: '\tvar input := Input.get_vector("left", "right", "forward", "back")' },
  { k: "c", o: 9, n: 10, s: "\tif input.length() > 0.0:" },
  { k: "c", o: 10, n: 11, s: "\t\tvelocity.x = input.x * SPEED  # walk" },
  { k: "c", o: 11, n: 12, s: "\tmove_and_slide()" },
];

const OPTS: MockOptions = {
  chat: CIGARETTE_CHAT,
  pending: [CIGARETTE_TX],
  previewFiles: true,
  bigDiff: 20_000,
  diffs: {
    files: { [CIGARETTE_TX]: { state: "review", pending: true, files: FILES } },
    byPath: {
      "game/player/player.gd": { path: "game/player/player.gd", change: "modified", kind: "text", state: "review", pending: true, before: null, after: null, note: "", text: { rows: PLAYER_ROWS, hunks: [[1, 11]], added: 2, removed: 1 } },
      "game/notes.md": { path: "game/notes.md", change: "created", kind: "text", state: "review", pending: true, before: null, after: null, note: "", text: { rows: [{ k: "a", n: 1, s: "# Notes" }, { k: "a", n: 2, s: "Use `jump` to hop." }], hunks: [[0, 2]], added: 2, removed: 0 } },
      "art/textures/texture.png": { path: "art/textures/texture.png", change: "modified", kind: "image", state: "review", pending: true, before: `${T}/original/art/render-before.png`, after: `${T}/stage/art/render-after.png`, text: null, note: "" },
      "art/props/cube.glb": { path: "art/props/cube.glb", change: "modified", kind: "model", state: "review", pending: true, before: `${T}/original/art/props/cube.glb`, after: `${T}/stage/art/props/quad.gltf`, text: null, note: "" },
      "audio/sfx/beep.wav": { path: "audio/sfx/beep.wav", change: "modified", kind: "audio", state: "review", pending: true, before: `${T}/original/audio/sfx/beep.wav`, after: `${T}/stage/audio/sfx/beep.wav`, text: null, note: "" },
    },
  },
};

const sheet = (page: Page) => page.getByTestId("diff-view");
async function openFile(page: Page, path: string) {
  const insp = page.getByRole("complementary", { name: "Inspector" });
  await insp.getByRole("tab", { name: /Files/ }).click();
  await insp.getByRole("button", { name: `Show changes to ${path}` }).click();
  await expect(sheet(page)).toBeVisible();
}

test.describe("files tab", () => {
  test("rows show a glyph and line counts, no change words and no rebuild footer", async ({ app, page }) => {
    await app.open(OPTS);
    const insp = page.getByRole("complementary", { name: "Inspector" });
    await insp.getByRole("tab", { name: /Files/ }).click();
    const row = insp.locator(".file", { hasText: "player.gd" });
    await expect(row).toHaveAttribute("data-change", "modified");
    await expect(row.locator(".fg")).toHaveText("~");
    await expect(row).toContainText("+2 −1");
    await expect(row).not.toContainText("Changed");
    await expect(insp.locator(".file", { hasText: "notes.md" }).locator(".fg")).toHaveText("+");
    await expect(insp.locator(".file", { hasText: "texture.png" })).not.toContainText("+");
    await expect(insp.getByText("Every asset can be rebuilt from its source.")).toHaveCount(0);
    expect((await app.calls("change_files"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX });
  });
});

test.describe("diff sheet", () => {
  test("a text diff: syntax colours, word marks, folded runs that expand, unified and split", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "game/player/player.gd");
    const s = sheet(page);
    const diff = s.getByTestId("text-diff");
    expect((await app.calls("file_diff"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, path: "game/player/player.gd" });
    await expect(s.getByRole("heading", { level: 2 })).toHaveText("game/player/player.gd");
    await expect(s.locator(".counts")).toHaveText("+2 −1");
    // Syntax colours: keywords and numbers; the changed number is marked as a word.
    await expect(diff.locator(".cell.d .kw", { hasText: "const" })).toBeVisible();
    await expect(diff.locator(".cell.d mark.wd")).toHaveText("4.5");
    await expect(diff.locator(".cell.a mark.wd")).toHaveText("6.0");
    await expect(diff.locator(".cell.a")).toHaveCount(2);
    // Line 1 and lines after the hunk fold; expanding shows them.
    await expect(diff.getByText("extends CharacterBody3D")).toHaveCount(0);
    await diff.getByRole("button", { name: "Expand 1 unchanged line" }).first().click();
    await expect(diff.getByText("extends CharacterBody3D")).toBeVisible();
    await expect(diff.getByText("move_and_slide()")).toHaveCount(0);
    await s.getByRole("button", { name: /Expand all/ }).click();
    await expect(diff.getByText("move_and_slide()")).toBeVisible();
    await expect(diff.getByRole("button", { name: /Expand/ })).toHaveCount(0);
    // Split: the removed line beside its replacement, the extra added line beside an empty cell.
    await s.getByRole("button", { name: "Split", exact: true }).click();
    await expect(diff).toHaveClass(/split/);
    const pair = diff.locator(".pair", { hasText: "const SPEED := 4.5" });
    await expect(pair.locator(".cell.d")).toBeVisible();
    await expect(pair.locator(".cell.a")).toContainText("const SPEED := 6.0");
    await expect(diff.locator(".pair", { hasText: "const RUN" }).locator(".cell.empty")).toHaveCount(1);
    // The choice is kept; ⌥⌘U flips it back.
    await page.keyboard.press("Alt+ControlOrMeta+u");
    await expect(diff).toHaveClass(/unified/);
  });

  test("markdown is coloured too", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "game/notes.md");
    const diff = sheet(page).getByTestId("text-diff");
    await expect(diff.locator(".sec")).toHaveText("# Notes");
    await expect(diff.locator(".str")).toHaveText("`jump`");
  });

  test("a picture: slider, onion skin and side by side", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "art/textures/texture.png");
    const img = sheet(page).getByTestId("image-diff");
    await expect(img.getByLabel("Before and after: drag to compare")).toBeVisible();
    await expect(img.locator('img[alt="Before"]')).toHaveAttribute("src", /render-before\.png$/);
    await img.getByRole("button", { name: "Onion skin" }).click();
    const fade = img.getByLabel("Onion skin: After opacity");
    await fade.fill("20");
    await expect(img.locator('.onion img[alt="After"]')).toHaveCSS("opacity", "0.2");
    await img.getByRole("button", { name: "Side by side" }).click();
    await expect(img.locator("figure")).toHaveCount(2);
  });

  test("a model: two views that load, one orbit for both", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "art/props/cube.glb");
    const m = sheet(page).getByTestId("model-diff");
    await expect(m.locator('[data-side="before"]')).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    await expect(m.locator('[data-side="after"]')).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
    await expect(m.locator('[data-side="before"] .stats')).toContainText("12 triangles");
    // Dragging the Before view turns the After view the same way.
    const shot = () => m.locator('[data-side="after"] canvas').screenshot();
    const still = await shot();
    const box = (await m.locator('[data-side="before"] canvas').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width / 2 + 120, box.y + box.height / 2 + 20, { steps: 8 });
    await page.mouse.up();
    await expect.poll(async () => Buffer.compare(await shot(), still) !== 0).toBe(true);
  });

  test("a sound: two waveforms with A/B play, nothing plays by itself", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "audio/sfx/beep.wav");
    const a = sheet(page).getByTestId("audio-diff");
    await expect(a.getByTestId("waveform")).toHaveCount(2);
    await expect(a.getByTestId("waveform").first()).toHaveAttribute("data-drawn", "true");
    await expect(a.getByRole("button", { name: "Play Before" })).toBeVisible();
    await expect(a.getByRole("button", { name: "Play After" })).toBeVisible();
    const state = () => a.locator("audio").evaluateAll((els) => els.map((e) => ({ paused: (e as HTMLAudioElement).paused, autoplay: (e as HTMLAudioElement).autoplay })));
    await page.waitForTimeout(400);
    expect(await state()).toEqual([{ paused: true, autoplay: false }, { paused: true, autoplay: false }]);
  });

  test("⌥⌘↓ and ⌥⌘↑ move between files; the list follows; Esc closes", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "game/player/player.gd");
    const s = sheet(page);
    const current = s.locator('.frow[aria-current="true"]');
    await expect(current).toHaveAttribute("data-path", "game/player/player.gd");
    await page.keyboard.press("Alt+ControlOrMeta+ArrowDown");
    await expect(current).toHaveAttribute("data-path", "art/textures/texture.png");
    await page.keyboard.press("Alt+ControlOrMeta+ArrowDown");
    await expect(current).toHaveAttribute("data-path", "art/props/cube.glb");
    await page.keyboard.press("Alt+ControlOrMeta+ArrowUp");
    await page.keyboard.press("Alt+ControlOrMeta+ArrowUp");
    await page.keyboard.press("Alt+ControlOrMeta+ArrowUp");
    await expect(current).toHaveAttribute("data-path", "game/player/player.gd");
    await s.locator(".frow", { hasText: "notes.md" }).click();
    await expect(s.getByRole("heading", { level: 2 })).toHaveText("game/notes.md");
    // Plain keys are no shortcut: "2" and "j" do nothing in the sheet or under it.
    await page.keyboard.press("2");
    await page.keyboard.press("j");
    await expect(s.getByRole("heading", { level: 2 })).toHaveText("game/notes.md");
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", /page|true/);
    await page.keyboard.press("Escape");
    await expect(s).toHaveCount(0);
  });

  test("Preview opens the asset preview from the sheet", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "art/props/cube.glb");
    await sheet(page).getByRole("button", { name: /^Preview/ }).click();
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.getByRole("complementary", { name: "Preview" }).locator(".card-head")).toContainText("cube.glb");
  });

  test("Accept from the sheet decides a pending change; then it is read-only", async ({ app, page }) => {
    await app.open(OPTS);
    await openFile(page, "game/player/player.gd");
    const s = sheet(page);
    await s.getByRole("button", { name: /Accept/ }).click();
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: true });
    await expect(s.getByRole("button", { name: /Accept/ })).toHaveCount(0);
    await expect(s.locator(".decided")).toContainText("read-only");
  });

  test("a decided change has no Accept or Discard", async ({ app, page }) => {
    await app.open({ ...OPTS, pending: [] });
    await openFile(page, "game/player/player.gd");
    await expect(sheet(page).getByRole("button", { name: /Accept|Discard/ })).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+Enter");
    expect(await app.calls("decide")).toHaveLength(0);
  });

  test("a 20,000-line diff opens within budget and scrolls without long tasks", async ({ app, page }) => {
    await app.open(OPTS);
    const insp = page.getByRole("complementary", { name: "Inspector" });
    // The sheet's code loads once (its own chunk); then the big file is timed.
    await openFile(page, "game/notes.md");
    await page.keyboard.press("Escape");
    const t0 = Date.now();
    await insp.getByRole("button", { name: "Show changes to game/big.gd" }).click();
    const diff = sheet(page).getByTestId("text-diff");
    await expect(diff.locator(".cell.a").first()).toBeVisible();
    expect(Date.now() - t0).toBeLessThan(1000);
    // Only the rows in view are drawn.
    expect(await diff.locator(".line").count()).toBeLessThan(150);
    await sheet(page).getByRole("button", { name: /Expand all/ }).click();
    await expect(diff).toHaveAttribute("data-rows", "20400");
    expect(await diff.locator(".line").count()).toBeLessThan(150);
    await page.evaluate(() => ((window as unknown as { __long: number[] }).__long = []));
    for (let i = 0; i < 20; i++) {
      await diff.evaluate((el, y) => el.scrollTo(0, y), i * 20_000);
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
    }
    await diff.evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(diff.getByText("line 19999", { exact: false })).toBeVisible();
    const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long);
    expect(long.filter((d) => d > 50)).toEqual([]);
  });
});
