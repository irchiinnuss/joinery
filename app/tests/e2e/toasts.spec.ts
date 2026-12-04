// In-app toasts (svelte-sonner, components/Toasts.svelte): the kinds, their actions
// (Undo, Retry, Open, View change), a promise toast, the policy stop that stays, and
// where they show: the lower-right corner.
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, PROJECT, expect, test, type AppDriver } from "./mock";

const A = "bfd855c8252849949d21f3e5bf8bb084";
const B = "98bd3dd2f9e44ab69046ac8392bda8ec";
const PENDING = [A, B];
/** The model's preview, then its Open in Blender button. */
async function openInBlender(page: Page) {
  await page.locator('.acard[data-item="art/props/cube.glb"]').click();
  await page.getByRole("complementary", { name: "Preview" }).getByRole("button", { name: "Open in Blender" }).click();
}
const toast = (page: Page, text: string | RegExp) => page.locator("[data-sonner-toast]", { hasText: text });

/** Send a request and play `events` as its turn, ending with done(ok). */
async function turn(app: AppDriver, page: Page, events: Record<string, unknown>[], ok = true) {
  await page.getByLabel("Message").fill("Make the fence taller");
  await page.getByLabel("Message").press("Enter");
  await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  for (const e of events) await app.emit("host://event", e);
  await app.emit("host://event", { kind: "done", ok });
  await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
}

test.describe("toasts", () => {
  test("the kinds: done, discarded, info, failed, each with its icon", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.keyboard.press("ControlOrMeta+Enter");
    await expect(toast(page, "Accepted")).toHaveAttribute("data-type", "success");
    await expect(toast(page, "Accepted").locator("[data-icon] .toast-ico.ok")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+Backspace");
    await expect(toast(page, "Discarded").locator("[data-icon] .toast-ico.discarded")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+z");
    await expect(toast(page, "Discard undone")).toHaveAttribute("data-type", "info");
    // The decision's toast gives way to what the undo said.
    await expect(toast(page, /^Discarded/)).toHaveCount(0);
  });

  test("a failed decision is an error with Retry, which tries again", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING, fail: { decide: "The change's files moved since it was staged." } });
    await page.keyboard.press("ControlOrMeta+Enter");
    const t = toast(page, "files moved since it was staged");
    // Sent once the Undo window has passed.
    await expect(t).toHaveAttribute("data-type", "error", { timeout: 8000 });
    await expect(t.locator("[data-icon] .toast-ico.failed")).toBeVisible();
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(1);
    await t.getByRole("button", { name: "Retry" }).click();
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(2);
    expect((await app.calls("decide"))[1].args).toEqual({ project: PROJECT, transactionId: A, accept: true });
  });

  test("Undo on the toast calls an accept off: the change waits for you again", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.keyboard.press("ControlOrMeta+Enter");
    const undo = toast(page, "Accepted").getByRole("button", { name: /Undo/ });
    // No keycap on the button (DESIGN.md Keys): its tooltip names the key, from the keymap.
    await expect(undo).toHaveAttribute("title", /^Undo \((⌘Z|Ctrl\+Z)\)$/);
    expect(await undo.evaluate((el) => getComputedStyle(el, "::after").content)).toBe("none");
    await undo.click();
    await expect(toast(page, "Accept undone")).toHaveAttribute("data-type", "info");
    await page.waitForTimeout(4600);
    // Nothing reached the project: no accept sent, nothing to revert.
    expect(await app.calls("decide")).toHaveLength(0);
    expect(await app.calls("revert_change")).toHaveLength(0);
  });

  test("a promise toast: loading, then success (Open in app)", async ({ app, page }) => {
    await app.open({ previewFiles: true, view: "assets", delay: { open_in_app: 800 } });
    await openInBlender(page);
    const t = page.locator("[data-sonner-toast]").first();
    await expect(t).toHaveAttribute("data-type", "loading");
    await expect(t).toContainText("Opening cube.blend in Blender…");
    await expect(t.locator(".toast-ico.loading")).toBeVisible();
    await expect(t).toHaveAttribute("data-type", "success");
    await expect(t).toContainText("Opened cube.blend in Blender");
  });

  test("a promise toast that fails offers Retry", async ({ app, page }) => {
    await app.open({ previewFiles: true, view: "assets", fail: { open_in_app: "Blender didn't start." } });
    await openInBlender(page);
    const t = toast(page, "Couldn't open cube.blend in Blender");
    await expect(t).toHaveAttribute("data-type", "error");
    await t.getByRole("button", { name: "Retry" }).click();
    await expect.poll(async () => (await app.calls("open_in_app")).length).toBe(2);
  });

  test("a policy stop is a warning that stays until dismissed", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const stop = "Stopped by project policy: generative services are a last resort.";
    await turn(app, page, [{ kind: "message", text: stop }], false);
    const t = toast(page, stop);
    await expect(t).toHaveAttribute("data-type", "warning");
    await expect(t.locator("[data-icon] .toast-ico.warning")).toBeVisible();
    // Well past the usual 4.2 s, it's still there; the close button dismisses it.
    await page.waitForTimeout(5000);
    await expect(t).toBeVisible();
    await t.getByRole("button", { name: "Dismiss" }).click();
    await expect(t).toHaveCount(0);
    // Focused: no desktop notification as well.
    expect(await app.calls("plugin:notification|notify")).toEqual([]);
  });

  test("a turn that fails while the app is focused says so, with Open", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await turn(app, page, [{ kind: "notice", level: "error", text: "The agent lost its connection." }], false);
    const t = toast(page, "Stopped: The agent lost its connection.");
    await expect(t).toHaveAttribute("data-type", "error");
    await expect(t.getByRole("button", { name: "Open" })).toBeVisible();
  });

  test("a change ready for review offers View change", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await turn(app, page, [{ kind: "file_preview", summary: "Taller fence", transaction_id: B }]);
    const t = toast(page, "Change ready for review: Taller fence");
    await expect(t).toHaveAttribute("data-type", "info");
    await t.getByRole("button", { name: "View change" }).click();
    await expect(t).toHaveCount(0);
  });

  test("toasts sit in the lower-right corner, just above the inspector's Accept/Discard footer", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.keyboard.press("ControlOrMeta+Enter");
    const t = toast(page, "Accepted");
    await expect(t).toBeVisible();
    const list = page.locator("[data-sonner-toaster]");
    await expect(list).toHaveAttribute("data-y-position", "bottom");
    await expect(list).toHaveAttribute("data-x-position", "right");
    const box = (await t.boundingBox())!;
    const view = page.viewportSize()!;
    expect(view.width - (box.x + box.width)).toBeLessThanOrEqual(32);
    // The right pane's decision footer stays clear: the stack rises above it (QA-035).
    const foot = (await page.locator(".insp-foot").first().boundingBox())!;
    expect(box.y + box.height).toBeLessThanOrEqual(foot.y);
    expect(foot.y - (box.y + box.height)).toBeLessThanOrEqual(32);
  });
});
