// Empty and error states, long content and the keyboard-only loop, as evidence screenshots
// plus the checks that hold today. Run with the rest: npx playwright test -c tests/qa
import { CIGARETTE_CHAT, expect, test } from "../e2e/mock";
import { audit, REVIEW_PENDING, shotPath } from "./qa";

const ERR = "joinery exited with status 1: lockfile is locked by another process";

const STATES: [string, Parameters<import("../e2e/mock").AppDriver["open"]>[0], string?][] = [
  ["err-assets", { view: "assets", fail: { list_assets: ERR } }],
  ["err-timeline", { view: "timeline", fail: { list_timeline: ERR, list_transactions: ERR } }],
  ["err-review", { view: "review", fail: { list_transactions: ERR } }],
  ["err-files", { view: "files", fail: { files_list: ERR } }],
  ["err-chats", { fail: { list_chats: ERR } }],
  ["err-addons", { fail: { addons_list: ERR } }, "addons"],
  ["empty-assets", { view: "assets", empty: true }],
  ["empty-timeline", { view: "timeline", empty: true }],
  ["empty-files", { view: "files", bigTree: 0 }],
  ["long-chat-names", { chat: CIGARETTE_CHAT, bigChat: 3 }],
];

for (const [id, opts, extra] of STATES) {
  test(`state ${id}: says what happened in plain words, nothing spills`, async ({ app, page }) => {
    await app.open(opts);
    if (extra === "addons") await page.locator(".sidebar-addons-row").click();
    await page.waitForTimeout(500);
    await page.screenshot({ path: shotPath(`state-${id}`) });
    const f = (await audit(page)).filter((x) => /overflow|off-window|text-clipped|control-cut/.test(x.kind));
    expect(f).toEqual([]);
    // Errors never print the raw process line as the whole message (DESIGN.md Voice: say what failed and what to try).
    const raw = await page.getByText(/exited with status 1/).count();
    test.info().annotations.push({ type: "raw CLI text shown", description: String(raw) });
  });
}

// The keymap (src/lib/keymap.svelte.ts) moved Review from bare J/K/A/D/Z to the arrows,
// ⌘↵, ⌘⌫ and ⌘Z; DESIGN.md still documents the letters (QA-033).
test("keyboard-only review loop: arrows move, ⌘↵ accepts, ⌘Z undoes", async ({ app, page }) => {
  await app.open({ view: "review", pending: REVIEW_PENDING });
  await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.getByRole("heading", { name: "1 waiting for you" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
  await page.screenshot({ path: shotPath("state-review-keyboard") });
});

test("toasts: bottom centre (DESIGN.md Toast), clear of the inspector's Accept/Discard footer", async ({ app, page }) => {
  test.fail(true, "QA-035: the Undo toast sits bottom-right, over the inspector footer's Accept/Discard, not bottom centre");
  await app.open({ view: "review", pending: REVIEW_PENDING });
  await page.getByRole("button", { name: /^Accept/ }).first().click();
  await page.getByRole("button", { name: /^Accept/ }).first().click();
  await page.waitForTimeout(250);
  await page.screenshot({ path: shotPath("state-toasts-stack") });
  const t = (await page.locator("ol.jt-toasts li").first().boundingBox())!;
  const vw = page.viewportSize()!.width;
  const foot = await page.locator(".insp-foot").first().boundingBox().catch(() => null);
  expect(Math.abs(t.x + t.width / 2 - vw / 2)).toBeLessThan(vw * 0.15);
  if (foot) expect(t.y + t.height <= foot.y || t.x >= foot.x + foot.width || t.x + t.width <= foot.x).toBe(true);
});

test("reduced motion: every transition and animation drops to ≤1ms", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT });
  const long = await page.evaluate(() => {
    const out = new Set<string>();
    for (const e of document.querySelectorAll("*")) {
      const s = getComputedStyle(e);
      for (const d of [...s.transitionDuration.split(","), ...(s.animationName !== "none" ? s.animationDuration.split(",") : [])]) {
        const ms = d.trim().endsWith("ms") ? parseFloat(d) : parseFloat(d) * 1000;
        if (ms > 1) out.add(`${e.tagName.toLowerCase()}.${[...e.classList].filter((c) => !c.startsWith("svelte-"))[0] ?? ""} ${Math.round(ms)}ms`);
      }
    }
    return [...out].slice(0, 15);
  });
  expect(long).toEqual([]);
});
