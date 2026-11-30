// The Review list: a change's status shows once, the keys hint only shows with something
// waiting, nothing waiting is one quiet line, and the edges line up at the app's widths.
import { CIGARETTE_TX, PROJECT, expect, test } from "./mock";

const A = "bfd855c8252849949d21f3e5bf8bb084";
const B = "98bd3dd2f9e44ab69046ac8392bda8ec";
const PENDING = [A, B, CIGARETTE_TX];

test.describe("review list", () => {
  test("renders, and ↑/↓, ⌘↩, ⌘⌫ and ⌘Z work", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await expect(page.getByRole("heading", { name: "3 waiting for you" })).toBeVisible();
    await expect(page.locator("main [data-card]").first()).toHaveAttribute("data-card", A);
    await expect(page.locator(`main [data-card="${A}"]`)).toHaveAttribute("aria-pressed", "true");
    // The request a change came from is on its row.
    await expect(page.locator(`main [data-card="${CIGARETTE_TX}"]`)).toContainText("smoking cigarettes boosts movement");
    await page.keyboard.press("ArrowDown");
    await expect(page.locator(`main [data-card="${B}"]`)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: B, accept: true });
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
    // ⌘⌫ is optimistic; ⌘Z within its window calls it off.
    await page.keyboard.press("ControlOrMeta+Backspace");
    await expect(page.getByRole("heading", { name: "1 waiting for you" })).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
  });

  test("the selected row offers Discard and Accept in place of its time", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    const row = page.locator(`main [data-card="${A}"]`);
    await expect(row.getByRole("button", { name: "Accept" })).toBeVisible();
    await row.getByRole("button", { name: "Discard" }).click();
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
  });

  test("a change's status shows once", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    const decided = page.locator('main [data-card]:not([data-status="pending"])');
    await expect(decided.first()).toBeVisible();
    const n = await decided.count();
    expect(n).toBeGreaterThan(0);
    for (let i = 0; i < n; i++) {
      const row = decided.nth(i);
      await expect(row.locator(".st")).toHaveCount(1);
      await expect(row.locator(".verdict")).toHaveCount(0);
      await expect(row).not.toContainText(/Accepted|Discarded|Reverted/);
    }
    const all = page.locator("main [data-card]");
    for (let i = 0; i < (await all.count()); i++) await expect(all.nth(i).locator(".st")).toHaveCount(1);
    // No loose hash on a row.
    await expect(page.locator("main [data-card] .mono")).toHaveCount(0);
  });

  test("nothing waiting is one quiet line, with no keys hint", async ({ app, page }) => {
    await app.open({ view: "review" });
    await expect(page.locator("main [data-empty]")).toHaveCount(1);
    await expect(page.locator("main [data-empty]")).toHaveText("Nothing waiting. Ask Journeyman for the next thing.");
    await expect(page.getByText("Nothing waiting")).toHaveCount(1);
    await expect(page.getByRole("heading", { name: /waiting for you/ })).toHaveCount(0);
    await expect(page.locator("main .keys")).toHaveCount(0);
    await expect(page.locator("main .rhead")).toHaveCount(0);
    // The history is still there, on the same edge as the line above it.
    await expect(page.getByText("Recently decided")).toBeVisible();
    const line = await page.locator("main [data-empty]").boundingBox();
    const sec = await page.locator("main .sec").boundingBox();
    expect(Math.abs((line?.x ?? 0) - (sec?.x ?? 1))).toBeLessThan(1);
  });

  test("no keycaps show when something waits; the keys are in the tooltips and the ⌘/ sheet", async ({ app, page }) => {
    await app.open({ view: "review", pending: [CIGARETTE_TX] });
    await expect(page.getByRole("heading", { name: "1 waiting for you" })).toBeVisible();
    await expect(page.locator("main .keys, main .kbd")).toHaveCount(0);
  });

  // The browser gate at the app's widths: nothing scrolls sideways, and the header,
  // the section title and the rows share one left and one right edge.
  for (const width of [1280, 1440, 1920]) {
    test(`at ${width}: equal edges, no sideways scroll`, async ({ app, page }) => {
      await page.setViewportSize({ width, height: 900 });
      await app.open({ view: "review", pending: PENDING });
      await expect(page.locator("main [data-card]").first()).toBeVisible();
      await expect(page.locator('main [data-card]:not([data-status="pending"])').first()).toBeVisible();
      await page.waitForTimeout(400); // rows settle (rise-in) before they are measured
      const over = await page.locator("main .scroll").evaluateAll((els) => els.filter((el) => el.scrollWidth > el.clientWidth + 1).length);
      expect(over).toBe(0);
      const box = async (sel: string) => {
        const el = page.locator(sel).first();
        await el.scrollIntoViewIfNeeded();
        return (await el.boundingBox())!;
      };
      const head = await box("main .rhead");
      const sec = await box("main .sec");
      const card = await box("main [data-card]");
      const last = await box('main [data-card]:not([data-status="pending"])');
      for (const b of [sec, card, last]) expect(Math.abs(b.x - head.x)).toBeLessThan(1);
      for (const b of [card, last]) expect(Math.abs(b.x + b.width - (head.x + head.width))).toBeLessThan(1);
    });
  }
});
