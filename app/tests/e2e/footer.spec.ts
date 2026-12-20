import { CIGARETTE_CHAT, expect, test } from "./mock";

test.describe("sidebar", () => {
  test("footer: the cog opens Settings and, pressed again, goes back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const cog = page.locator(".side-foot").getByRole("button", { name: "Settings" });
    await cog.click();
    // The agent output sits in Settings › Advanced, under Troubleshooting.
    await page.getByRole("tab", { name: "Advanced" }).click();
    await expect(page.getByRole("heading", { name: "Agent output" })).toBeVisible();
    await expect(cog).toHaveAttribute("aria-pressed", "true");
    // Settings has one way in: the cog (the tab bar holds only the project's views).
    await expect(page.locator(".segnav button", { hasText: "Settings" })).toHaveCount(0);
    await cog.click();
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", "page");
    // The footer holds the agent's name and the cog; the theme lives in Settings → Appearance.
    await expect(page.locator(".side-foot").getByRole("button", { name: "Toggle theme" })).toHaveCount(0);
    await expect(page.locator(".side-foot .agent")).toBeVisible();
  });

  test("chats show their agent's mark; one search button, in the top bar", async ({ app, page }) => {
    await app.open();
    await expect(page.locator(".thread", { hasText: "smoking cigarettes" }).getByRole("img", { name: "Claude Code" })).toBeVisible();
    await expect(page.locator(".thread", { hasText: "Terrain bumpy" }).getByRole("img", { name: "opencode" })).toBeVisible();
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
  test("the agent's name is a status, not a button: clicking it doesn't open Settings", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const agent = page.locator(".side-foot .agent");
    await expect(agent).toHaveAttribute("role", "status");
    await agent.click();
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", "page");
    await expect(page.locator(".side-foot").getByRole("button", { name: "Settings" })).toHaveAttribute("aria-pressed", "false");
  });
  test("no status dot: the agent's name, with its state in the tooltip", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const foot = page.locator(".side-foot");
    const agent = foot.locator(".agent");
    await expect(agent).toHaveText("Claude Code");
    await expect(foot.locator(".dot")).toHaveCount(0);
    await expect(agent).toHaveAttribute("title", "Claude Code · not connected");
    await expect(agent).toHaveAttribute("aria-label", "Claude Code, not connected");
    await expect(foot.getByRole("button", { name: "Settings" })).toHaveAttribute("title", "Settings");
    // The name sits on the chats' text edge.
    const name = (await agent.locator(".an").boundingBox())!;
    const title = (await page.locator(".thread .tt").first().boundingBox())!;
    expect(Math.abs(name.x - title.x)).toBeLessThanOrEqual(1);
  });
  test("in the rail only the cog stays, on the icon column; its tooltip says the agent's state", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const side = page.getByRole("complementary", { name: "Sidebar" });
    const foot = page.locator(".side-foot");
    const tall = (await foot.boundingBox())!.height;
    await page.keyboard.press("ControlOrMeta+b");
    await expect(side).toHaveClass(/\brail\b/);
    await expect(foot.getByRole("button", { name: "Toggle theme" })).toHaveCount(0);
    const cog = foot.getByRole("button", { name: "Settings" });
    await expect.poll(async () => Math.round((await side.boundingBox())!.width)).toBe(52);
    await expect(foot.locator(".agent")).toBeHidden();
    await expect(foot.locator(".dot")).toHaveCount(0);
    const c = (await cog.boundingBox())!;
    expect(Math.abs(c.x + c.width / 2 - 26)).toBeLessThanOrEqual(2);
    // The footer keeps its height: nothing stacks up in the rail.
    expect((await foot.boundingBox())!.height).toBe(tall);
    await expect(cog).toBeInViewport();
    await expect(cog).toHaveAttribute("title", "Settings\nClaude Code · not connected");
    await cog.click();
    await expect(cog).toHaveAttribute("aria-pressed", "true");
    await cog.click();
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", "page");
    await expect(side).toHaveClass(/\brail\b/);
  });
});


