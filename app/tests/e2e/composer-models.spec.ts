import { CIGARETTE_CHAT, PROJECT, expect, test, type AppDriver } from "./mock";

const MODELS = [
  { id: "claude-sonnet", name: "Sonnet", is_default: true },
  { id: "claude-opus", name: "Opus" },
];
/** The agent says what it offers: its connection, then the addon's `models` event. */
async function offer(app: AppDriver) {
  await app.emit("host://event", { kind: "connection", state: "connected", agent: "claude", name: "Claude Code", models: [] });
  await app.emit("host://event", { kind: "models", models: MODELS });
}

test.describe("composer: model picker", () => {
  test("lists the agent's models under its name, Automatic first, the default marked", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await offer(app);
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu.locator(".menu-label .label")).toHaveText("Claude Code");
    const items = menu.getByRole("menuitemradio");
    await expect(items).toHaveCount(3);
    await expect(items.nth(0)).toContainText("Automatic");
    await expect(items.nth(0)).toHaveAttribute("aria-checked", "true");
    await expect(items.nth(1)).toContainText("Sonnet");
    await expect(items.nth(1).locator(".sub")).toHaveText("default");
    await expect(items.nth(2)).toContainText("Opus");
    await expect(items.nth(2).locator(".sub")).toHaveCount(0);
  });

  test("the choice is remembered per project and agent", async ({ app, page }) => {
    // Another project's and another agent's choices don't apply here.
    await app.open({
      chat: CIGARETTE_CHAT,
      storage: {
        "joinery.assistant.claude:/home/dev/other-game": JSON.stringify({ mode: "auto", model: "claude-sonnet", effort: "" }),
        [`joinery.assistant.codex:${PROJECT}`]: JSON.stringify({ mode: "auto", model: "gpt-5", effort: "" }),
      },
    });
    await offer(app);
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await page.getByRole("menuitemradio", { name: /Opus/ }).click();
    await expect(page.getByRole("button", { name: "Model: Opus" })).toBeVisible();
    const saved = await page.evaluate((k) => localStorage.getItem(k), `joinery.assistant.claude:${PROJECT}`);
    expect(JSON.parse(saved ?? "{}")).toMatchObject({ model: "claude-opus" });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await offer(app);
    await expect(page.getByRole("button", { name: "Model: Opus" })).toBeVisible();
  });

  test("a request carries the chosen model and the reply mode", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { "joinery.prefs": JSON.stringify({ mode: "thorough" }) } });
    await offer(app);
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await page.getByRole("menuitemradio", { name: /Opus/ }).click();
    await page.getByLabel("Message").fill("Make the rifle darker");
    await page.getByLabel("Message").press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect((await app.calls("send_message"))[0].args).toMatchObject({ model: "claude-opus", mode: "thorough" });
  });

  test("Automatic sends no model", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByLabel("Message").fill("Hello");
    await page.getByLabel("Message").press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect((await app.calls("send_message"))[0].args).toMatchObject({ model: "", mode: "auto" });
  });

  test("the composer doesn't switch agents", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await offer(app);
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu).toBeVisible();
    for (const name of [/Codex/, /Gemini/, /opencode/i]) await expect(menu.getByRole("menuitemradio", { name })).toHaveCount(0);
    await expect(page.locator(".composer").getByText("starts the agent")).toHaveCount(0);
    expect(await app.calls("start_chat")).toEqual([]);
  });

  test("with no list yet, says the agent lists its models once it starts", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await expect(page.getByRole("menu", { name: "Model" })).toContainText("lists its models once it starts");
  });
});
