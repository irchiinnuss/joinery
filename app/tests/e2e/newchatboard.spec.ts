// Screenshots of the chosen new chat (design/new-chat). Not a check:
// runs only with BOARD=1, e.g. `BOARD=1 npx playwright test newchatboard`.
import { CIGARETTE_CHAT, expect, test } from "./mock";

const OUT = "../design/new-chat";
test.skip(!process.env.BOARD, "board screenshots run with BOARD=1");

for (const theme of ["dark", "light"] as const) {
  test(`chosen ${theme}`, async ({ app, page }) => {
    await page.clock.setFixedTime(new Date("2026-11-29T20:00:00"));
    // Open a chat, then a new one: no chat open.
    await app.open({ theme, chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: /New chat/ }).click();
    await expect(page.locator("main .ideas .idea[data-source]").first()).toBeVisible();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${OUT}/chosen-${theme}.png` });
  });
}
