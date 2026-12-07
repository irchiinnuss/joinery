// A fast "@hud.gd ↵" adds the file even while the listings are still on their way
// (docs/audit-2026-12-04.md C1): Enter waits for them, then takes the best match.
import { CIGARETTE_CHAT, expect, test } from "./mock";

for (const slow of ["files_list", "list_assets"] as const) {
  test(`@ + Enter before the ${slow} answer adds the file, not a half-loaded guess`, async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, delay: { [slow]: 900 } });
    await page.getByRole("button", { name: /New chat/ }).click();
    const message = page.getByRole("textbox", { name: "Message" });
    await message.click();
    // "hud" also loosely matches some loaded assets (house_back_wall…): a pick made
    // before the file listing arrives would take one of those instead of hud.gd.
    await page.keyboard.type("@hud");
    await page.keyboard.press("Enter");
    const chips = page.locator("main .composer .ctx[data-chip]");
    await expect(chips).toHaveCount(1);
    await expect(chips.first()).toHaveAttribute("data-chip", /hud\.gd/);
    await expect(page.getByRole("listbox", { name: "Add to the chat" })).toHaveCount(0);
    await expect(message).toHaveText("");
  });
}

test("a ready suggestion is added at once", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT });
  await page.getByRole("button", { name: /New chat/ }).click();
  const message = page.getByRole("textbox", { name: "Message" });
  await message.fill("@hud.gd");
  await expect(page.getByRole("listbox", { name: "Add to the chat" }).getByRole("option").first()).toContainText("hud.gd");
  await message.press("Enter");
  await expect(page.locator("main .composer .ctx[data-chip]")).toHaveCount(1);
});
