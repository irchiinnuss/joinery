// The Whiteboard under load: twelve live tiles taking 12 frames a second in all
// (the live channel's ceiling, src-tauri/src/live.rs) while the canvas pans.
// No main-thread task over 50 ms, and frames keep a steady pace.
import { expect, test } from "./mock";
import { FRAME, twelve } from "./whiteboard-scene";

test("twelve live tiles at 12 frames a second: no long tasks, steady frames", async ({ app, page }) => {
  await app.open();
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.keyboard.press("ControlOrMeta+6");
  await app.emit("live://work", twelve(Date.now()));
  await expect(page.locator("main [data-work]")).toHaveCount(12);
  // Every frame picture decoded once, as the app's cache would hold them.
  const images = ["blender-yard-worker-1", "blender-yard-worker-2", "blender-yard-worker-3", "blender-house-1", "blender-house-2", "krita-seed-bag-1", "krita-seed-bag-2", "godot-game-1", "godot-game-2"].map(FRAME);
  await page.evaluate((urls) => Promise.all(urls.map((u) => new Promise((r) => { const i = new Image(); i.onload = i.onerror = r; i.src = u; }))), images);
  await page.waitForTimeout(400);
  await page.evaluate(() => ((window as unknown as { __long: number[] }).__long.length = 0));

  const result = await page.evaluate(async (urls) => {
    const w = window as unknown as { __emit: (e: string, p: unknown) => Promise<void> };
    const canvas = document.querySelector<HTMLElement>("main .canvas")!;
    const gaps: number[] = [];
    let sent = 0;
    const end = performance.now() + 3000;
    // The live channel's pace: one frame every 1/12 s, round robin over the tiles.
    const feed = setInterval(() => {
      const i = sent % 12;
      void w.__emit("live://work", [{ kind: "frame", work: `p/${i}`, image: urls[sent % urls.length], step: `Step ${sent}`, at: Date.now() }]);
      sent++;
    }, 1000 / 12);
    let last = performance.now();
    let k = 0;
    while (performance.now() < end) {
      // The hand pans the board at the same time.
      canvas.dispatchEvent(new WheelEvent("wheel", { deltaX: k % 120 < 60 ? 4 : -4, deltaY: 0, bubbles: true, cancelable: true }));
      k++;
      await new Promise((r) => requestAnimationFrame(r));
      const now = performance.now();
      gaps.push(now - last);
      last = now;
    }
    clearInterval(feed);
    return { gaps, sent };
  }, images);

  const sorted = result.gaps.slice().sort((a, b) => a - b);
  const p95 = sorted[Math.floor(sorted.length * 0.95)];
  const fps = result.gaps.length / 3;
  const long = await page.evaluate(() => (window as unknown as { __long: number[] }).__long.slice());
  console.log(`whiteboard perf: ${result.sent} frames sent, ${fps.toFixed(1)} fps, p95 frame ${p95.toFixed(1)} ms, long tasks ${JSON.stringify(long)}`);
  expect(result.sent).toBeGreaterThanOrEqual(30);
  expect(long.filter((d) => d > 50)).toEqual([]);
  expect(p95).toBeLessThan(34);
  expect(fps).toBeGreaterThan(45);
  // Every tile took its frames.
  await expect(page.locator('main [data-work="p/0"] img:not(.tool-glyph)')).toHaveAttribute("src", /\.png$/);
});
