// The chat transcript in document style (DESIGN.md Message): each turn opens with
// what you asked, Journeyman's work follows, hairlines between turns, and no
// avatars or names on messages.
import { CIGARETTE_CHAT, expect, test } from "./mock";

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
