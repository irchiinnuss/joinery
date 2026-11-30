import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, expect, test } from "./mock";

// A change's picture is what Joinery's review shows: its model rendered, or the live
// review media while it waits; never a raw material map such as an albedo texture.

const card = (page: import("@playwright/test").Page) => page.locator(`main [data-card="${CIGARETTE_TX}"]`);
const insp = (page: import("@playwright/test").Page) => page.getByRole("complementary", { name: "Inspector" });

test.describe("review pictures", () => {
  test("a model change shows its rendered model, not its albedo texture", async ({ app, page }) => {
    // The model's cached thumbnail (Rust model_thumb), served from the fixtures by name.
    await app.open({ chat: CIGARETTE_CHAT, previewFiles: true, answers: { model_thumb: "/home/dev/.cache/joinery/thumbs/render-after.png" } });
    const hero = card(page).locator("img.hero");
    await expect(hero).toHaveAttribute("src", /render-after\.png$/);
    await expect(card(page).locator(".thumb-label")).toHaveText("After");
    await expect(card(page).getByRole("button", { name: "Preview art/props/cigarette.glb" })).toBeVisible();
    const asked = (await app.calls("model_thumb")).map((c) => c.args.path);
    expect(asked[0]).toBe("art/props/cigarette.glb");
    // No texture is the picture, on the card or in the inspector.
    await expect(card(page).locator('img[src*="albedo"]')).toHaveCount(0);
    await expect(insp(page).locator(".stage")).toHaveAttribute("data-hero", "art/props/cigarette.glb");
    await expect(insp(page).locator('.stage img[src*="albedo"]')).toHaveCount(0);
  });

  test("a model is rendered with three.js when nothing is cached", async ({ app, page }) => {
    const tx = {
      id: "0123456789abcdef0123456789abcdef",
      state: "review",
      summary: "A cube with its textures",
      created: 1795477948,
      decided: 1795479528,
      tools: ["blender"],
      file_count: 3,
      files: [
        { path: "art/props/cube_albedo.png", change: "modified" },
        { path: "art/props/cube.glb", change: "modified" },
        { path: "art/props/cube_orm.png", change: "modified" },
      ],
    };
    await app.open({ view: "review", previewFiles: true, answers: { list_transactions: { transactions: [tx] } } });
    await page.locator(`main [data-card="${tx.id}"]`).click();
    // The render is kept by save_model_thumb (null here), so the inspector shows it as a blob.
    await expect(insp(page).locator('img[src^="blob:"]').first()).toBeVisible({ timeout: 15_000 });
    const saved = await app.calls("save_model_thumb");
    expect(saved[0].args.path).toBe("art/props/cube.glb");
  });

  test("material maps are labelled swatches, never the picture", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const list = insp(page).getByRole("list", { name: "Textures" });
    await expect(list).toBeVisible();
    await expect(list.getByRole("button", { name: "Preview art/textures/cigarette/cigarette_paper_plain_albedo.png" })).toContainText("cigarette_paper_plain_albedo.png");
    await expect(list.getByRole("button", { name: /cigarette_filter_paper_orm\.png/ })).toBeVisible();
    // A deleted texture has no After and no kept Before: no swatch.
    await expect(list.getByRole("button", { name: /cigarette_tip_ember_albedo/ })).toHaveCount(0);
    await list.getByRole("button", { name: /cigarette_paper_plain_albedo/ }).click();
    await expect(page.getByRole("complementary", { name: "Preview" })).toBeVisible();
  });

  test("live review media wins while the change waits, with a before/after slider", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX], previewFiles: true });
    await expect(card(page)).toBeVisible();
    const tmp = `${PROJECT}/.joinery/transactions/${CIGARETTE_TX}`;
    // The host's file_preview: a texture first, then the model's Blender renders.
    await app.emit("host://event", {
      kind: "file_preview",
      transaction_id: CIGARETTE_TX,
      summary: "Cigarette",
      media: [
        { path: `${PROJECT}/art/textures/cigarette/cigarette_paper_plain_albedo.png`, media: "image", before: `${tmp}/original/art/textures/cigarette/texture.png`, after: `${tmp}/stage/art/textures/cigarette/texture.png` },
        { path: `${PROJECT}/art/sources/cigarette.blend`, media: "image", before: `${tmp}/original/.joinery/previews/render-before.png`, after: `${tmp}/stage/.joinery/previews/render-after.png`, before_back: "b.png", after_back: "a.png" },
      ],
      media_pending: false,
    });
    await expect(card(page).locator("img.hero")).toHaveAttribute("src", /render-after\.png$/);
    // Both sides exist: the card shows its Before too.
    await expect(card(page).locator(".before img")).toHaveAttribute("src", /render-before\.png$/);
    await expect(card(page).locator(".before .thumb-label")).toHaveText("Before");
    await expect(card(page).getByRole("button", { name: "Preview art/sources/cigarette.blend" })).toBeVisible();

    // The inspector compares them with a line to drag.
    const stage = insp(page).locator(".stage");
    await expect(stage).toHaveAttribute("data-hero", "art/sources/cigarette.blend");
    await expect(stage.getByRole("img", { name: "Before" })).toHaveAttribute("src", /render-before\.png$/);
    await expect(stage.getByRole("img", { name: "After" })).toHaveAttribute("src", /render-after\.png$/);
    const slider = stage.getByRole("slider", { name: "Before and after: drag to compare" });
    await expect(slider).toHaveValue("50");
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveValue("51");
    await slider.fill("80");
    await expect(stage.locator(".swipe")).toHaveAttribute("style", /--split:\s*80%/);
    const clip = await stage.locator("img.before").evaluate((el) => getComputedStyle(el).clipPath);
    expect(clip).toContain("20%");
    // The texture became a swatch.
    await expect(insp(page).getByRole("list", { name: "Textures" })).toContainText("cigarette_paper_plain_albedo.png");

    // review_media brings the finished renders; an item it doesn't name is kept.
    await app.emit("host://event", {
      kind: "review_media",
      transaction_id: CIGARETTE_TX,
      media: [{ path: `${PROJECT}/art/sources/cigarette.blend`, media: "image", after: `${tmp}/stage/.joinery/previews/texture.png`, after_back: "a.png" }],
    });
    await expect(card(page).locator("img.hero")).toHaveAttribute("src", /texture\.png$/);
    await expect(card(page).locator(".before")).toHaveCount(0);
    await expect(insp(page).getByRole("list", { name: "Textures" })).toContainText("cigarette_paper_plain_albedo.png");
  });

  test("a picture that doesn't load gives way to the next side", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX], previewFiles: true });
    await expect(card(page)).toBeVisible();
    await app.emit("host://event", {
      kind: "file_preview",
      transaction_id: CIGARETTE_TX,
      media: [{ path: `${PROJECT}/art/sources/cigarette.blend`, media: "image", before: `${PROJECT}/.joinery/previews/render-before.png`, after: `${PROJECT}/.joinery/previews/not-rendered-yet.png`, after_back: "a.png" }],
    });
    await expect(card(page).locator("img.hero")).toHaveAttribute("src", /render-before\.png$/);
    await expect(card(page).locator(".thumb-label")).toHaveText("Before");
  });

  test("check rows wrap their whole text", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const detail = insp(page).locator('[data-group="eye"] [data-item]', { hasText: "Not as asked" }).locator(".tx");
    await expect(detail).toHaveText("Not as asked: Rifle steel is mid grey, not near-black: the approved palette has no dark grey");
    const m = await detail.evaluate((el) => ({ ws: getComputedStyle(el).whiteSpace, sw: el.scrollWidth, cw: el.clientWidth, h: el.getBoundingClientRect().height, lh: parseFloat(getComputedStyle(el).lineHeight) }));
    expect(m.ws).not.toBe("nowrap");
    expect(m.sw).toBeLessThanOrEqual(m.cw);
    // Long enough to take more than one line in the inspector.
    expect(m.h).toBeGreaterThan(m.lh * 1.5);
  });
});
