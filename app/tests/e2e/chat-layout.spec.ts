// The chat transcript in document style (DESIGN.md Message): each turn opens with
// what you asked, Journeyman's work follows, hairlines between turns, and no
// avatars or names on messages. The chat's own views (Scene, Whiteboard) and Find sit
// in a slim bar above the messages, never over them, and its coming or going never moves
// what is being read.
import { CIGARETTE_CHAT, SMALL_CHAT, expect, test } from "./mock";
import type { Locator } from "@playwright/test";

test("turns open with what you asked; no avatars or names", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT });
  const main = page.locator("main");
  const turn = main.locator("section.turn").first();
  await expect(turn).toBeVisible();
  await expect(turn.locator(".ask-b .lbl")).toContainText("You asked");
  await expect(main.locator(".ask-b blockquote").first()).toContainText("smoking cigarettes boosts movement");
  await expect(main.locator(".av, .who, .bubble, .jm-mark")).toHaveCount(0);
  // Hairlines between turns, not above the first.
  const tops = await main.locator("section.turn").evaluateAll((els) => els.slice(0, 2).map((e) => getComputedStyle(e).borderTopWidth));
  expect(tops[0]).toBe("0px");
  if (tops.length > 1) expect(tops[1]).toBe("1px");
});

test("the chat's own views and Find sit in a bar above the messages, never over them", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT });
  const scroll = page.locator("main .scroll").first();
  const scene = page.getByTestId("scene-reopen");
  await expect(scene).toBeVisible();
  await scroll.evaluate((el) => el.scrollTo({ top: 0 }));
  const below = async (el: Locator) => {
    const a = (await el.boundingBox())!;
    const b = (await scroll.boundingBox())!;
    return b.y - (a.y + a.height);
  };
  expect(await below(scene)).toBeGreaterThanOrEqual(0);
  // The first message is drawn below the bar, whole.
  const first = page.locator("main .ask-b").first();
  expect((await first.boundingBox())!.y).toBeGreaterThan((await scene.boundingBox())!.y + (await scene.boundingBox())!.height);
  // The Whiteboard joins it, and Find opens at its right, in the same row.
  await app.emit("live://work", [{ kind: "start", work: "w1", tool: "blender", chat: { id: CIGARETTE_CHAT }, target: "art/props/rifle.blend", mode: "frame", at: Date.now() }]);
  const board = page.getByRole("button", { name: "On the Whiteboard", exact: true });
  await expect(board).toBeVisible();
  await page.locator("main .read").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("ControlOrMeta+f");
  const find = page.getByRole("search", { name: "Find in chat" });
  await expect(find).toBeVisible();
  expect(await below(find)).toBeGreaterThanOrEqual(0);
  const [f, w] = [(await find.boundingBox())!, (await board.boundingBox())!];
  expect(f.x).toBeGreaterThan(w.x + w.width);
  expect(Math.abs(f.y + f.height / 2 - (w.y + w.height / 2))).toBeLessThan(2);
  // Scrolled, a hairline parts the bar from the messages under it.
  await scroll.evaluate((el) => el.scrollTo({ top: 200 }));
  await expect(page.locator("main .chat-head")).toHaveClass(/lined/);
  // Find closed and nothing of the chat's own to show: no bar at all.
  await page.keyboard.press("Escape");
  await page.locator(".thread", { hasText: "Terrain bumpy" }).click();
  await expect(page.locator("main .chat-head")).toHaveCount(0);
});

test("the bar coming or going leaves the lines being read where they are", async ({ app, page }) => {
  await app.open({ chat: SMALL_CHAT, bigChat: 4 });
  const head = page.locator("main .chat-head");
  await expect(head).toHaveCount(0);
  // Scrolled up to read an earlier turn.
  await page.locator("main .chat-wrap > .scroll").evaluate((el) => el.scrollTo({ top: el.scrollHeight / 2 }));
  await expect(page.getByRole("button", { name: /Jump to latest/ })).toBeVisible();
  /** Where the line in the middle of the view is drawn (the same element each time). */
  const reading = () =>
    page.evaluate(() => {
      const w = window as unknown as { __read?: Element };
      if (!w.__read) {
        const box = document.querySelector<HTMLElement>("main .chat-wrap > .scroll")!.getBoundingClientRect();
        w.__read = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)!;
      }
      return Math.round(w.__read.getBoundingClientRect().top);
    });
  const before = await reading();
  // The chat's work goes live on the Whiteboard: the bar comes in above the messages.
  await app.emit("live://work", [{ kind: "start", work: "w1", tool: "blender", chat: { id: SMALL_CHAT }, target: "art/props/lawn.blend", mode: "frame", at: Date.now() }]);
  await expect(head).toBeVisible();
  await page.waitForTimeout(400);
  expect(await reading()).toEqual(before);
  // It ends: the bar goes, and still nothing moves.
  await app.emit("live://work", [{ kind: "ended", work: "w1", at: Date.now() }]);
  await expect(head).toHaveCount(0);
  await page.waitForTimeout(400);
  expect(await reading()).toEqual(before);
});

test("a message sent while the finished turn's record is read shows at once, and that turn stays", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT, delay: { chat_history: 1500 } });
  const asks = page.locator("main .ask-b blockquote");
  await expect(asks).toHaveCount(1);
  await page.getByLabel("Message").fill("Make the rifle darker");
  await page.getByLabel("Message").press("Enter");
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
  await app.emit("host://event", { kind: "message_delta", text: "Darkened the stock.", new_message: true });
  const reads = async () => (await app.calls("chat_history")).filter((c) => c.args.chatId === CIGARETTE_CHAT).length;
  const before = await reads();
  await app.emit("host://event", { kind: "done", ok: true });
  // The record is read again (slowly); a message sent meanwhile is drawn straight away.
  await expect.poll(reads).toBe(before + 1);
  await page.getByLabel("Message").fill("Follow-up ask");
  await page.getByLabel("Message").press("Enter");
  await expect(asks.last()).toContainText("Follow-up ask", { timeout: 400 });
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
  // Once the record is in, the turn it ends with is still there, then the new ask.
  await page.waitForTimeout(1600);
  await expect(asks.first()).toContainText("smoking cigarettes boosts movement");
  await expect(asks.last()).toContainText("Follow-up ask");
});
