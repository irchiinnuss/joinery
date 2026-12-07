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
    const ms = await latency(page, "Meta+k", "dialog.palette[open]");
    report("palette-open", ms);
    expect(ms).toBeLessThan(100);
  });

  test("↑/↓ and ⌘↩ respond within a frame or two", async ({ app, page }) => {
    const ids = (await import("../fixtures/transactions.json", { with: { type: "json" } })).default.transactions.map((t: { id: string }) => t.id);
    await app.open({ view: "review", pending: ids });
    await expect(page.locator("main [data-card]").first()).toHaveAttribute("aria-pressed", "true");
    const samples: number[] = [];
    for (let i = 0; i < 10; i++) {
      const before = await page.locator('main [data-card][aria-pressed="true"]').getAttribute("data-card");
      samples.push(await latency(page, i % 3 === 2 ? "ArrowUp" : "ArrowDown", `main [data-card][aria-pressed="true"]:not([data-card="${before}"])`));
    }
    const jk = samples.sort((a, b) => a - b)[Math.floor(samples.length / 2)];
    report("j-k-median", jk);
    expect(jk).toBeLessThan(50);
    const decide = await latency(page, "Meta+Enter", "[data-sonner-toast]");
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
          [...document.querySelectorAll<HTMLElement>(".thread")].find((t) => t.textContent?.includes("Smoking cigarettes"))?.click();
          const tick = () => (document.querySelector(`main [data-card="${tx}"]`) ? requestAnimationFrame(() => resolve(performance.now() - start)) : requestAnimationFrame(tick));
          tick();
        }),
      CIGARETTE_TX,
    );
    report("long-chat-open", ms);
    const tasks = await long(page);
    report("long-chat-longest-task", Math.max(0, ...tasks));
    report("long-chat-long-tasks", tasks.length, "count");
    expect(Math.max(0, ...tasks)).toBeLessThan(process.env.CI ? 900 : 300);
  });

  test("folding a pane reflows the centre once and slides smoothly", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    // Motion on (the harness asks for reduced motion), so the slide really runs.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));
    for (const key of ["Meta+b", "Meta+b", "Meta+\\", "Meta+\\"]) {
      // The centre's width and the frame times over the whole fold or unfold (200ms, plus margin).
      const run = await page.evaluate(
        (k) =>
          new Promise<{ widths: number[]; frames: number[] }>((resolve) => {
            const centre = document.querySelector<HTMLElement>("main.centre")!;
            const widths: number[] = [];
            const frames: number[] = [];
            const start = performance.now();
            let last = start;
            window.dispatchEvent(new KeyboardEvent("keydown", { key: k.split("+")[1], code: k.endsWith("b") ? "KeyB" : "Backslash", metaKey: true, bubbles: true, cancelable: true }));
            const tick = () => {
              const now = performance.now();
              frames.push(now - last);
              last = now;
              widths.push(centre.getBoundingClientRect().width);
              if (now - start < 400) requestAnimationFrame(tick);
              else resolve({ widths, frames });
            };
            requestAnimationFrame(tick);
          }),
        key,
      );
      const distinct = new Set(run.widths.map((w) => Math.round(w))).size;
      const p95 = run.frames.slice().sort((a, b) => a - b)[Math.floor(run.frames.length * 0.95)];
      report(`pane-${key}-centre-widths`, distinct, "count");
      report(`pane-${key}-frame-p95`, p95);
      // One width before, one after: the column changes once, never frame by frame.
      expect(distinct).toBeLessThanOrEqual(2);
      expect(p95).toBeLessThan(50);
    }
    expect(Math.max(0, ...(await long(page)))).toBeLessThan(100);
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

  // Building the tree is part of what the user waits for: a kind filter and back rebuild
  // it from the whole listing (src/files/tree.ts sorts a folder only when it is shown).
  test("a 50,000-file tree rebuilds for a kind filter without a long stall", async ({ app, page }) => {
    await app.open({ view: "files", bigTree: 50_000 });
    const tree = page.getByTestId("file-tree");
    await expect(tree.getByRole("treeitem").first()).toBeVisible();
    const chips = page.locator(".chip");
    await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));
    for (const label of ["Code", "All", "Code", "All"]) {
      await chips.filter({ hasText: new RegExp(`^${label}$`) }).click();
      await expect(chips.filter({ hasText: new RegExp(`^${label}$`) })).toHaveAttribute("aria-pressed", "true");
      await expect(tree.getByRole("treeitem").first()).toBeVisible();
    }
    const stalls = await long(page);
    report("files-tree-rebuild-long-task-max", Math.max(0, ...stalls));
    expect(Math.max(0, ...stalls)).toBeLessThan(150);
  });

  // A big script's outline is made off the main thread once typing rests
  // (src/files/FilesView.svelte, outline.worker.ts): keystrokes stay quick.
  test("typing in a 20,000-line script keeps the outline off the main thread", async ({ app, page }) => {
    await app.open({ view: "files", bigFile: 20_000 });
    await page.keyboard.press("Meta+p");
    await page.getByRole("dialog", { name: "Quick open" }).getByLabel("File name").fill("big.gd");
    await page.keyboard.press("Enter");
    const code = page.getByTestId("code-view");
    await expect(code).toContainText("func step_0");
    const outline = page.getByTestId("outline");
    await expect(outline.locator("button", { hasText: "step_0" }).first()).toBeAttached({ timeout: 10_000 });
    await code.locator(".cm-content").click();
    await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));
    await page.keyboard.type("var typed_here = 1\n", { delay: 20 });
    const stalls = await long(page);
    report("files-typing-long-task-max", Math.max(0, ...stalls));
    expect(Math.max(0, ...stalls)).toBeLessThan(100);
  });

  // The Files view: a 50,000-file tree and a 20,000-line script, both drawn only where
  // you look (src/files/FileTree.svelte, CodeView.svelte).
  test("a big tree and a 20,000-line file open and scroll without long stalls", async ({ app, page }) => {
    await app.open({ view: "files", bigTree: 50_000, bigFile: 20_000 });
    const tree = page.getByTestId("file-tree");
    await expect(tree.getByRole("treeitem").first()).toBeVisible();
    await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));
    const opened = await latency(page, "Meta+p", ".cmdk-scrim");
    report("files-quick-open", opened);
    expect(opened).toBeLessThan(100);
    await page.getByRole("dialog", { name: "Quick open" }).getByLabel("File name").fill("big.gd");
    await page.keyboard.press("Enter");
    const code = page.getByTestId("code-view");
    await expect(code).toContainText("func step_0");
    report("files-dom-lines", await code.locator("[data-line]").count(), "count");
    expect(await code.locator("[data-line]").count()).toBeLessThan(150);
    // The editor's own scroller (CodeMirror draws only the lines in sight).
    const frames = await code.locator(".cm-scroller").evaluate(async (el) => {
      const times: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 120; i++) {
        el.scrollTop += 1200;
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      return times;
    });
    const p95 = frames.slice().sort((a, b) => a - b)[Math.floor(frames.length * 0.95)];
    report("files-code-scroll-frame-p95", p95);
    expect(p95).toBeLessThan(50);
    // Every folder of the big tree open: still only the rows in sight.
    await page.getByRole("dialog", { name: "Quick open" }).waitFor({ state: "detached" });
    const treeFrames = await tree.evaluate(async (el) => {
      const times: number[] = [];
      let last = performance.now();
      for (let i = 0; i < 60; i++) {
        el.scrollTop += 600;
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now();
        times.push(now - last);
        last = now;
      }
      return times;
    });
    const treeP95 = treeFrames.slice().sort((a, b) => a - b)[Math.floor(treeFrames.length * 0.95)];
    report("files-tree-scroll-frame-p95", treeP95);
    expect(treeP95).toBeLessThan(50);
    expect(await tree.getByRole("treeitem").count()).toBeLessThan(80);
    const stalls = await long(page);
    report("files-long-task-max", Math.max(0, ...stalls));
    expect(Math.max(0, ...stalls)).toBeLessThan(150);
  });
});
