// Review lists every change waiting for you, from every chat: it shows whole (not row by
// row), each change is decided on its own or all at once, and a decision taken here or in
// a chat shows in both, as they read the same listing.
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, expect, test } from "./mock";

const A = "bfd855c8252849949d21f3e5bf8bb084";
const B = "98bd3dd2f9e44ab69046ac8392bda8ec";
const PENDING = [A, B, CIGARETTE_TX];
// Every model has a cached picture (the fixtures serve it by name).
const PICTURES = { previewFiles: true, answers: { model_thumb: "/home/dev/.cache/joinery/thumbs/render-after.png" } };

test.describe("review shows whole", () => {
  test("the list fades in once, with every picture and request already in place", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: PENDING, ...PICTURES, delay: { change_sides: 60, model_thumb: 60 } });
    // What the list holds at the moment it is shown.
    await page.evaluate(() => {
      const w = window as unknown as { __shown: unknown };
      w.__shown = null;
      new MutationObserver(() => {
        const list = document.querySelector("main .review .list");
        if (!list || list.classList.contains("hold") || w.__shown) return;
        w.__shown = {
          rows: document.querySelectorAll("main [data-card]").length,
          wells: document.querySelectorAll("main .pic.wait").length,
          pictures: document.querySelectorAll("main .pic.on").length,
          asks: document.querySelectorAll("main .ask").length,
        };
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
    });
    // The chat is left once it has finished loading its own pictures and 3D preview: a slow
    // machine still busy with those would outlast the list's short wait for its rows.
    await page.waitForLoadState("networkidle");
    await page.locator(".segnav button", { hasText: "Review" }).click();
    await expect(page.locator("main .review .list")).not.toHaveClass(/\bhold\b/);
    const shown = await page.evaluate(() => (window as unknown as { __shown: Record<string, number> }).__shown);
    expect(shown.rows).toBe(3 + 8);
    expect(shown.wells).toBe(0);
    expect(shown.pictures).toBe(await page.locator("main .pic").count());
    expect(shown.pictures).toBeGreaterThan(0);
    expect(shown.asks).toBeGreaterThan(0);
    // The rows rise in together: none waits for the one above it.
    const delays = await page.locator("main .rrow").evaluateAll((els) => els.map((el) => getComputedStyle(el).animationDelay));
    expect(new Set(delays)).toEqual(new Set(["0s"]));
  });

  test("a slow picture fades into a place kept for it: no row moves", async ({ app, page }) => {
    // Slow enough that the wells are seen first however busy the machine running the tests is.
    await app.open({ view: "review", pending: PENDING, ...PICTURES, delay: { change_sides: 2000 } });
    // Shown after a short wait, with a plain well where each picture will be.
    await expect(page.locator("main .review .list")).not.toHaveClass(/\bhold\b/);
    await expect(page.locator("main .pic.wait")).toHaveCount(3);
    await page.waitForTimeout(250); // the rows' rise has settled
    const boxes = () => page.locator("main [data-card]").evaluateAll((els) => els.map((el) => { const r = el.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round); }));
    const titles = () => page.locator("main [data-card] .ttl").evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().width)));
    const [before, wide] = [await boxes(), await titles()];
    await expect(page.locator("main .pic.wait")).toHaveCount(0, { timeout: 5000 });
    await expect(page.locator("main .pic.on").first()).toBeVisible();
    expect(await boxes()).toEqual(before);
    expect(await titles()).toEqual(wide);
    // The waiting rows' pictures line up, one under the other.
    const xs = await page.locator('main [data-status="pending"] .picslot').evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().x)));
    expect(new Set(xs).size).toBe(1);
  });
});

test.describe("accept all", () => {
  test("shows only when more than one change waits", async ({ app, page }) => {
    await app.open({ view: "review", pending: [CIGARETTE_TX] });
    await expect(page.getByRole("heading", { name: "1 waiting for you" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Accept all" })).toHaveCount(0);
  });

  test("accepts every waiting change with one toast; they are sent one after another once Undo has passed", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.getByRole("button", { name: "Accept all" }).click();
    await expect(page.locator("main [data-empty]")).toHaveText("Nothing waiting. Ask Journeyman for the next thing.");
    await expect(page.locator("[data-sonner-toast]", { hasText: "Accepted 3 changes" })).toHaveCount(1);
    await expect(page.locator("[data-sonner-toast]", { hasText: /^Accepted$/ })).toHaveCount(0);
    await expect(page.locator(".segnav button", { hasText: "Review" })).not.toContainText(/\d/);
    expect(await app.calls("decide")).toHaveLength(0);
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(3);
    expect((await app.calls("decide")).map((c) => c.args)).toEqual(PENDING.map((id) => ({ project: PROJECT, transactionId: id, accept: true })));
  });

  test("Undo calls every one of them off together", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.getByRole("button", { name: "Accept all" }).click();
    await page.locator("[data-sonner-toast]", { hasText: "Accepted 3 changes" }).getByRole("button", { name: /Undo/ }).click();
    await expect(page.getByRole("heading", { name: "3 waiting for you" })).toBeVisible();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Accept all undone" })).toBeVisible();
    // ⌘Z does the same.
    await page.getByRole("button", { name: "Accept all" }).click();
    await expect(page.locator("main [data-empty]")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByRole("heading", { name: "3 waiting for you" })).toBeVisible();
    await page.waitForTimeout(4600);
    expect(await app.calls("decide")).toHaveLength(0);
  });
});

test.describe("one listing for the chat and Review", () => {
  test("a change discarded in its chat leaves Review; one accepted in Review shows on its chat card", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: PENDING });
    const card = page.locator(`main [data-card="${CIGARETTE_TX}"]`);
    await card.getByRole("button", { name: "Discard" }).click();
    await page.locator(".segnav button", { hasText: "Review" }).click();
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
    await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toHaveAttribute("data-status", "discarded");
    // Called off: it waits again, in Review, and is accepted there.
    await page.keyboard.press("ControlOrMeta+z");
    const row = page.locator(`main [data-card="${CIGARETTE_TX}"]`);
    await expect(row).toHaveAttribute("data-status", "pending");
    await row.click();
    await row.getByRole("button", { name: "Accept" }).click();
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
    await page.locator(".segnav button", { hasText: "Chat" }).click();
    await expect(card.locator(".verdict")).toHaveText("Accepted");
    await expect(card.getByRole("button", { name: "Accept" })).toHaveCount(0);
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: true });
  });
});
