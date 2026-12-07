// The startup marks the native profiler reads (app/perf/measure.py): the UI being up is
// marked on its own, a start while the window can't be seen says so, and the frame marks
// follow once it is shown (WebKit draws no frames for a hidden window).
import { CIGARETTE_CHAT, expect, test } from "./mock";

const names = async (app: import("./mock").AppDriver) => (await app.calls("perf_mark")).map((c) => String((c.args as { name: string }).name));

test("a visible start marks the UI, its first frame and the project", async ({ app }) => {
  await app.open({ chat: CIGARETTE_CHAT });
  await expect.poll(() => names(app)).toEqual(expect.arrayContaining(["ui-start", "ui-mounted", "first-frame", "project-loaded", "project-ready"]));
  expect(await names(app)).not.toContain("hidden-at-start");
});

test("a start behind a sleeping display is marked hidden, and its frames come once shown", async ({ app, page }) => {
  await page.addInitScript(() => {
    // What WebKit does for a window that can't be seen: hidden, and no frames.
    let hidden = true;
    const queued: FrameRequestCallback[] = [];
    const real = window.requestAnimationFrame.bind(window);
    Object.defineProperty(document, "hidden", { get: () => hidden });
    Object.defineProperty(document, "visibilityState", { get: () => (hidden ? "hidden" : "visible") });
    window.requestAnimationFrame = (cb) => (hidden ? (queued.push(cb), queued.length) : real(cb));
    (window as unknown as { __show: () => void }).__show = () => {
      hidden = false;
      document.dispatchEvent(new Event("visibilitychange"));
      for (const cb of queued.splice(0)) real(cb);
    };
  });
  await app.open({ chat: CIGARETTE_CHAT });
  await expect.poll(() => names(app)).toEqual(expect.arrayContaining(["ui-start", "ui-mounted", "hidden-at-start", "project-loaded"]));
  expect(await names(app)).not.toContain("first-frame");
  await page.evaluate(() => (window as unknown as { __show: () => void }).__show());
  await expect.poll(() => names(app)).toEqual(expect.arrayContaining(["first-frame", "project-ready"]));
});
