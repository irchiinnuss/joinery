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
    await expect(menu.locator(".menu-label .label").first()).toHaveText("Claude Code");
    await expect(menu.locator(".menu-label").first().getByRole("img", { name: "Claude Code" })).toBeVisible();
    await expect(menu.locator(".menu-label .tool-glyph")).toHaveCount(0);
    const items = menu.getByRole("group", { name: "Claude Code" }).getByRole("menuitemradio");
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

  test("every signed-in agent's models are listed under it, and choosing one switches the agent", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await offer(app);
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    const menu = page.getByRole("menu", { name: "Model" });
    // Codex is installed and signed in: its own group, with its mark. Gemini CLI isn't installed.
    const codex = menu.getByRole("group", { name: "Codex CLI" });
    await expect(codex.getByRole("img", { name: "Codex CLI" })).toBeVisible();
    await expect(codex.getByRole("menuitemradio").first()).toBeVisible();
    await expect(menu.getByRole("group", { name: "Gemini CLI" })).toHaveCount(0);
    expect(await app.calls("start_chat")).toEqual([]);
    // Choosing Codex's model: this project's chats go on with Codex, at that model.
    await codex.getByRole("menuitemradio", { name: /GPT-6\.2-Sol/ }).click();
    await expect(page.getByText("Replies now come from Codex CLI")).toBeVisible();
    await expect(page.getByRole("button", { name: "Model: GPT-6.2-Sol" }).getByRole("img", { name: "Codex CLI" })).toBeVisible();
    const stored = await page.evaluate((p) => [localStorage.getItem(`joinery.agent:${p}`), localStorage.getItem(`joinery.assistant.codex:${p}`)], PROJECT);
    expect(stored[0]).toBe("codex");
    expect(JSON.parse(stored[1] ?? "{}")).toMatchObject({ model: "gpt-6.2-sol" });
  });

  test("the other agents' models come from their own listings once the host runs", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    // A message starts the host; opening the menu asks it for every agent's listing.
    await page.getByLabel("Message").fill("Hello");
    await page.getByLabel("Message").press("Enter");
    await expect(page.locator(".picker .dot.on")).toBeVisible();
    await page.getByRole("button", { name: /^Model: / }).click();
    await expect.poll(async () => (await app.calls("request_models")).length).toBe(1);
    const codex = page.getByRole("menu", { name: "Model" }).getByRole("group", { name: "Codex CLI" });
    await expect(codex.getByRole("menuitemradio", { name: /GPT-6\.3-Astra/ })).toContainText("Our most capable");
  });

  test("effort: Claude's levels under the models, in the button and on the request", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await page.getByRole("menuitemradio", { name: /Opus 5\.5/ }).click();
    await page.getByRole("button", { name: "Model: Opus 5.5" }).click();
    const effort = page.getByRole("menu", { name: "Model" }).getByRole("group", { name: "Effort" });
    await expect(effort.getByRole("menuitemradio")).toHaveText(["Auto", "Low", "Medium", "High", "Extra high", "Max"]);
    await expect(effort.getByRole("menuitemradio", { name: "Auto" })).toHaveAttribute("aria-checked", "true");
    await effort.getByRole("menuitemradio", { name: "Max" }).click();
    // The menu stays open to show the choice; the button says it too.
    await expect(effort.getByRole("menuitemradio", { name: "Max" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("button", { name: "Model: Opus 5.5 · Max" })).toBeVisible();
    const saved = await page.evaluate((k) => localStorage.getItem(k), `joinery.assistant.claude:${PROJECT}`);
    expect(JSON.parse(saved ?? "{}")).toMatchObject({ model: "claude-opus-5-5", effort: "max" });
    await page.keyboard.press("Escape");
    await page.getByLabel("Message").fill("Make the rifle darker");
    await page.getByLabel("Message").press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect((await app.calls("send_message"))[0].args).toMatchObject({ model: "claude-opus-5-5", effort: "max" });
  });

  test("effort: the levels are the ones the agent reports, and one it lacks says so", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { [`joinery.assistant.claude:${PROJECT}`]: JSON.stringify({ mode: "auto", model: "claude-sonnet-5-5", effort: "xhigh" }) } });
    await app.emit("host://event", { kind: "connection", state: "connected", agent: "claude", name: "Claude Code", models: [] });
    await app.emit("host://event", { kind: "models", models: [{ id: "claude-sonnet-5-5", name: "Sonnet 5.5", is_default: true, efforts: ["low", "medium", "high"], default_effort: "medium" }] });
    // Extra high isn't offered: the button reads the model alone and the menu says why.
    await page.getByRole("button", { name: "Model: Sonnet 5.5" }).click();
    const effort = page.getByRole("menu", { name: "Model" }).getByRole("group", { name: "Effort" });
    await expect(effort.getByRole("menuitemradio")).toHaveText(["Auto", "Low", "Medium", "High"]);
    await expect(effort).toContainText("Extra high isn't offered by Sonnet 5.5, so replies use Auto.");
    await effort.getByRole("menuitemradio", { name: "High" }).click();
    await expect(page.getByRole("button", { name: "Model: Sonnet 5.5 · High" })).toBeVisible();
  });

  test("Settings → Agent sets the same effort as the composer's menu", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      view: "settings",
      storage: { "joinery.settings.category": "agent", [`joinery.assistant.claude:${PROJECT}`]: JSON.stringify({ mode: "auto", model: "claude-opus-5-5", effort: "high" }) },
    });
    const effort = page.getByRole("combobox", { name: "Effort" });
    await expect(effort).toHaveValue("high");
    await expect(effort.locator("option")).toHaveText(["Auto", "Low", "Medium", "High", "Extra high", "Max"]);
    await effort.selectOption("max");
    const saved = await page.evaluate((k) => localStorage.getItem(k), `joinery.assistant.claude:${PROJECT}`);
    expect(JSON.parse(saved ?? "{}")).toMatchObject({ model: "claude-opus-5-5", effort: "max" });
    // The composer's menu says the same.
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.getByRole("button", { name: "Model: Opus 5.5 · Max" })).toBeVisible();
  });

  test("a model with no levels shows no effort row", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { [`joinery.agent:${PROJECT}`]: "opencode" } });
    await app.emit("host://event", { kind: "connection", state: "connected", agent: "opencode", name: "opencode", models: [] });
    await app.emit("host://event", { kind: "models", models: [{ id: "opencode-go/glm-5.3", name: "glm-5.3", is_default: true }] });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await expect(page.getByRole("menu", { name: "Model" }).getByRole("menuitemradio", { name: /glm-5\.3/ })).toBeVisible();
    await expect(page.getByRole("group", { name: "Effort" })).toHaveCount(0);
  });

  test("Claude's current models show before it starts", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await expect(page.getByRole("menu", { name: "Model" }).getByRole("menuitemradio", { name: /Fable 5\.2/ })).toBeVisible();
  });

  test("another agent shows its usual models before it starts, opencode its own once it starts", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, storage: { [`joinery.agent:${PROJECT}`]: "codex" } });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await expect(page.getByRole("menu", { name: "Model" }).getByRole("group", { name: "Codex CLI" }).getByRole("menuitemradio", { name: /GPT-6\.2-Sol/ })).toBeVisible();
    await page.keyboard.press("Escape");
    await page.evaluate((p) => localStorage.setItem(`joinery.agent:${p}`, "opencode"), PROJECT);
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    await expect(page.getByRole("menu", { name: "Model" })).toContainText("lists its models once it starts");
  });
});
