// Performance checks: interaction latency and main-thread long tasks on real data,
// scaled up to yard-day's size (1351 assets, a long chat). Budgets are generous so
// they catch regressions, not noise; the numbers are printed for the record.
// Traces off: their DOM snapshots would be measured as the app's long tasks.
import { CIGARETTE_CHAT, CIGARETTE_TX, SMALL_CHAT, expect, test } from "./mock";

test.use({ trace: "off" });

const long = (page: import("@playwright/test").Page) => page.evaluate(() => (window as unknown as { __long: number[] }).__long.slice());
const report = (name: string, value: number, unit = "ms") => console.log(`PERF ${name} ${value.toFixed(1)} ${unit}`);

/** Time from a key press to the next frame after `selector` matches. */
async function latency(page: import("@playwright/test").Page, key: string, check: string): Promise<number> {
  return page.evaluate(
    ([k, sel]) =>
      new Promise<number>((resolve) => {
        const start = performance.now();
        const [mod, name] = k.includes("+") ? k.split("+") : ["", k];
        window.dispatchEvent(new KeyboardEvent("keydown", { key: name, metaKey: mod === "Meta", ctrlKey: mod === "Control", bubbles: true }));
        const tick = () => (document.querySelector(sel) ? requestAnimationFrame(() => resolve(performance.now() - start)) : requestAnimationFrame(tick));
        tick();
      }),
    [key, check] as const,
  );
}

test.describe("perf", () => {
  test("palette opens fast", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const ms = await latency(page, "Meta+k", ".cmdk-scrim");
    report("palette-open", ms);
    expect(ms).toBeLessThan(100);
  });

  test("j/k and a/d respond within a frame or two", async ({ app, page }) => {
    const ids = (await import("../fixtures/transactions.json", { with: { type: "json" } })).default.transactions.map((t: { id: string }) => t.id);
    await app.open({ view: "review", pending: ids });
    await expect(page.locator("main [data-card]").first()).toHaveAttribute("aria-pressed", "true");
    const samples: number[] = [];
    for (let i = 0; i < 10; i++) {
      const before = await page.locator('main [data-card][aria-pressed="true"]').getAttribute("data-card");
      samples.push(await latency(page, i % 3 === 2 ? "k" : "j", `main [data-card][aria-pressed="true"]:not([data-card="${before}"])`));
    }
    const jk = samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
    report("j-k-median", jk);
    expect(jk).toBeLessThan(50);
    const decide = await latency(page, "a", ".toast");
    report("accept-to-toast", decide);
    expect(decide).toBeLessThan(150);
  });

  test("a long chat opens without long main-thread stalls", async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT, bigChat: 20 });
    await page.waitForTimeout(300);
    await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));
    // Clicked and awaited in the page: Playwright's own selector engine would show up
    // as long tasks on a page this size.
    const ms = await page.evaluate(
      (tx) =>
        new Promise<number>((resolve) => {
          const start = performance.now();
          [...document.querySelectorAll<HTMLElement>(".thread")].find((t) => t.textContent?.includes("smoking cigarettes"))?.click();
          const tick = () => (document.querySelector(`main [data-card="${tx}"]`) ? requestAnimationFrame(() => resolve(performance.now() - start)) : requestAnimationFrame(tick));
          tick();
        }),
      CIGARETTE_TX,
    );
    report("long-chat-open", ms);
    const tasks = await long(page);
    report("long-chat-longest-task", Math.max(0, ...tasks));
    report("long-chat-long-tasks", tasks.length, "count");
    expect(Math.max(0, ...tasks)).toBeLessThan(300);
  });

  test("1351 assets render and scroll without long stalls", async ({ app, page }) => {
    await app.open({ view: "assets", bigAssets: 1351 });
    await expect(page.locator(".acard").first()).toBeVisible();
    // Every group shown in full, as after "Show all".
    const more = page.getByRole("button", { name: /Show all/ });
    while (await more.count()) await more.first().click();
    await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));
    const scroller = page.locator("main .scroll");
    // Scroll through, then measure frames: the frame times while scrolling.
    const frames = await scroller.evaluate(async (el) => {
      const times: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 120; i++) {
        el.scrollTop += 120;
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      return times;
    });
    const sorted = frames.slice().sort((a, b) => a - b);
    const p95 = sorted[Math.floor(sorted.length * 0.95)];
    report("assets-scroll-frame-p95", p95);
    report("assets-scroll-long-tasks", (await long(page)).length, "count");
    expect(p95).toBeLessThan(50);
    report("assets-dom-cards", await page.locator(".acard").count(), "count");
  });
});
