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
  test("Claude's current models, friendly names and a hint each, under the agent's own mark", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await offer(app);
    // The button carries the agent's mark (not a letter badge).
    const button = page.getByRole("button", { name: "Model: Automatic" });
    await expect(button.getByRole("img", { name: "Claude Code" })).toBeVisible();
    await button.click();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu.locator(".menu-label .label")).toHaveText("Claude Code");
    await expect(menu.locator(".menu-label").getByRole("img", { name: "Claude Code" })).toBeVisible();
    await expect(menu.locator(".menu-label .tool-glyph")).toHaveCount(0);
    const items = menu.getByRole("menuitemradio");
    await expect(items).toHaveCount(5);
    await expect(items.nth(0)).toContainText("Automatic");
    await expect(items.nth(0)).toHaveAttribute("aria-checked", "true");
    for (const [i, name] of ["Fable 5.2", "Opus 5.5", "Sonnet 5.5", "Haiku 5.5"].entries()) {
      await expect(items.nth(i + 1).locator(".label")).toContainText(name);
      await expect(items.nth(i + 1).locator(".hint")).not.toBeEmpty();
    }
    // The agent's default (it reported "claude-sonnet") is marked on its family.
    await expect(items.nth(3).locator(".sub")).toHaveText("default");
    await expect(items.nth(2).locator(".sub")).toHaveCount(0);
  });

  test("the choice is remembered per project and agent", async ({ app, page }) => {
    // Another project's and another agent's choices don't apply here.
    await app.open({
      chat: CIGARETTE_CHAT,
      storage: {
        "joinery.assistant.claude:/home/dev/other-game": JSON.stringify({ mode: "auto", model: "claude-sonnet-5-5", effort: "" }),
        [`joinery.assistant.codex:${PROJECT}`]: JSON.stringify({ mode: "auto", model: "gpt-5", effort: "" }),
      },
    });
    await offer(app);
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await page.getByRole("menuitemradio", { name: /Fable 5\.2/ }).click();
    await expect(page.getByRole("button", { name: "Model: Fable 5.2" })).toBeVisible();
    const saved = await page.evaluate((k) => localStorage.getItem(k), `joinery.assistant.claude:${PROJECT}`);
    expect(JSON.parse(saved ?? "{}")).toMatchObject({ model: "claude-fable-5-2" });
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await offer(app);
    await expect(page.getByRole("button", { name: "Model: Fable 5.2" })).toBeVisible();
  });

  test("an alias saved before is named by its family", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { [`joinery.assistant.claude:${PROJECT}`]: JSON.stringify({ mode: "auto", model: "opus", effort: "" }) } });
    await expect(page.getByRole("button", { name: "Model: Opus 5.5" })).toBeVisible();
    await page.getByRole("button", { name: "Model: Opus 5.5" }).click();
    await expect(page.getByRole("menuitemradio", { name: /Opus 5\.5/ })).toHaveAttribute("aria-checked", "true");
  });

  test("a request carries the chosen model and the reply mode", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { "joinery.prefs": JSON.stringify({ mode: "thorough" }) } });
    await offer(app);
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await page.getByRole("menuitemradio", { name: /Opus 5\.5/ }).click();
    await page.getByLabel("Message").fill("Make the rifle darker");
    await page.getByLabel("Message").press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect((await app.calls("send_message"))[0].args).toMatchObject({ model: "claude-opus-5-5", mode: "thorough" });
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

  test("Claude's current models show before it starts", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await expect(page.getByRole("menu", { name: "Model" }).getByRole("menuitemradio", { name: /Fable 5\.2/ })).toBeVisible();
  });

  test("another agent lists its own models once it starts", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { [`joinery.agent:${PROJECT}`]: "codex" } });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await expect(page.getByRole("menu", { name: "Model" })).toContainText("lists its models once it starts");
  });
});
