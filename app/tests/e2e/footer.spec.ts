import { CIGARETTE_CHAT, expect, test } from "./mock";

test.describe("sidebar", () => {
  test("footer: the cog opens Settings and, pressed again, goes back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const cog = page.locator(".side-foot").getByRole("button", { name: "Settings" });
    await cog.click();
    // The agent output sits under Advanced (folded), in Troubleshooting.
    await page.getByRole("button", { name: "Advanced" }).click();
    await expect(page.getByRole("heading", { name: "Agent output" })).toBeVisible();
    await expect(cog).toHaveAttribute("aria-pressed", "true");
    // Settings has one way in: the cog (the tab bar holds only the project's views).
    await expect(page.locator(".segnav button", { hasText: "Settings" })).toHaveCount(0);
    await cog.click();
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", "page");
    // The theme button is the other one, and it isn't the same picture.
    await page.locator(".side-foot").getByRole("button", { name: "Toggle theme" }).click();
    await expect(page.locator("html")).not.toHaveAttribute("data-theme", "dark");
  });

  test("chats show their agent's mark; one search button, in the top bar", async ({ app, page }) => {
    await app.open();
    await expect(page.locator(".thread", { hasText: "smoking cigarettes" }).getByRole("img", { name: "Claude Code" })).toBeVisible();
    await expect(page.locator(".thread", { hasText: "also terrain" }).getByRole("img", { name: "opencode" })).toBeVisible();
    await expect(page.locator(".side").getByRole("button", { name: /Search/ })).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Search/ })).toHaveCount(1);
  });

  test("views have no subtitle line", async ({ app, page }) => {
    await app.open();
    for (const tab of ["Chat", "Review", "Assets", "Timeline"]) {
      await page.locator(".segnav button", { hasText: tab }).click();
      await expect(page.locator("main .sub")).toHaveCount(0);
    }
  });
  test("the agent's state is the dot alone; the words are in the tooltip", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const agent = page.locator(".side-foot .agent");
    await expect(agent).not.toContainText(/idle|starting/);
    await expect(agent.locator(".dot")).toHaveClass(/\boff\b/);
    await expect(agent).toHaveAttribute("title", /not connected/);
    await expect(agent).toHaveAttribute("aria-label", /Claude Code, not connected/);
  });
});

