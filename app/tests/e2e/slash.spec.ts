import { CIGARETTE_CHAT, expect, test } from "./mock";

// The composer's slash menu (src/components/SlashMenu.svelte, src/lib/slash.svelte.ts).
test.describe("composer: slash commands", () => {
  test("“/” at the start opens the commands above the composer; mid-sentence it doesn't", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const box = page.getByLabel("Message");
    const menu = page.getByRole("listbox", { name: "Commands" });
    await box.pressSequentially("Make it red /pla");
    await expect(menu).toHaveCount(0);
    await box.fill("");
    await box.press("/");
    await expect(menu).toBeVisible();
    // Right above the composer, as wide as it.
    const [m, c] = await Promise.all([menu.boundingBox(), page.locator("form.composer").boundingBox()]);
    expect(m && c && m.y + m.height <= c.y && Math.abs(m.width - c.width) <= 2).toBeTruthy();
    // Joinery's own, then the app's, each with a one-line description; shortcuts show their keys.
    await expect(menu.getByRole("option", { name: /^\/review/ })).toContainText("Changes waiting for you");
    await expect(menu.getByRole("option").filter({ has: page.locator(".name", { hasText: /^\/new$/ }) }).locator("kbd")).not.toBeEmpty();
    await expect(menu.getByRole("option", { name: /^\/remember/ }).locator(".hint")).toHaveText("<rule>");
    await box.press("Escape");
    await expect(menu).toHaveCount(0);
    await expect(box).toHaveValue("/");
  });

  test("typing narrows the list; arrows and Enter run an app action", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const box = page.getByLabel("Message");
    const menu = page.getByRole("listbox", { name: "Commands" });
    await box.pressSequentially("/pla");
    const options = menu.getByRole("option");
    await expect(options.first()).toContainText("/playtest");
    await expect(options.nth(1)).toContainText("/play");
    await expect(menu).not.toContainText("/review");
    await box.pressSequentially("y");
    await box.press("ArrowDown");
    await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
    await box.press("ArrowUp");
    await expect(options.nth(0)).toHaveAttribute("aria-selected", "true");
    // /timeline: Enter runs it, the draft empties and nothing is sent.
    await box.fill("/timel");
    await box.press("Enter");
    await expect(menu).toHaveCount(0);
    await expect(page.locator(".tl-row").first()).toBeVisible();
    expect(await app.calls("send_message")).toEqual([]);
  });

  test("Tab completes a command that takes words; the host runs /playtest itself", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const box = page.getByLabel("Message");
    await box.pressSequentially("/playt");
    await box.press("Tab");
    await expect(box).toHaveValue("/playtest ");
    await expect(page.getByRole("listbox", { name: "Commands" })).toHaveCount(0);
    await box.pressSequentially("the double jump");
    await box.press("Enter");
    await expect.poll(async () => (await app.calls("host_command")).map((c) => c.args)).toEqual([
      { command: "playtest", words: "the double jump", mode: expect.any(String), model: expect.any(String) },
    ]);
    expect(await app.calls("send_message")).toEqual([]);
    await expect(box).toHaveValue("");
  });

  test("a request the host expands goes as the message; Enter on one that needs words completes it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const box = page.getByLabel("Message");
    await box.pressSequentially("/blockout a small cave");
    await box.press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).map((c) => String(c.args.text).split("\n")[0])).toEqual(["/blockout a small cave"]);
    await box.pressSequentially("/remem");
    await box.press("Enter");
    await expect(box).toHaveValue("/remember ");
    expect(await app.calls("host_command")).toEqual([]);
  });

  test("the agent's own commands and the project's are listed and run", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: [{ event: "host://event", payload: { kind: "done", ok: true } }],
      settings: { "read:commands": { commands: [{ name: "new-enemy", description: "Add an enemy with a behaviour", parameters: [{ name: "name", required: true }, { name: "speed", type: "number", required: false }] }], problems: [] } },
    });
    await app.emit("host://event", { kind: "connection", state: "connected", agent: "claude", name: "Claude Code", models: [] });
    await app.emit("host://event", { kind: "agent_commands", commands: [{ name: "ship-it", description: "Command" }] });
    const box = page.getByLabel("Message");
    const menu = page.getByRole("listbox", { name: "Commands" });
    await box.press("/");
    await expect(menu.locator(".group").last()).toHaveText("The agent's own");
    await expect(menu.getByRole("option", { name: /^\/new-enemy/ }).locator(".hint")).toHaveText("name=<…> [speed=number]");
    // The agent's command goes as text it understands.
    await box.pressSequentially("ship");
    await box.press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).map((c) => String(c.args.text).split("\n")[0])).toEqual(["/ship-it"]);
    // A project command is rendered by `joinery command render`, and its request sent.
    await box.pressSequentially("/new-enemy Bat");
    await box.press("Enter");
    await expect.poll(async () => (await app.calls("settings_read")).filter((c) => c.args.key === "command_render").map((c) => c.args.value)).toEqual([{ name: "new-enemy", params: ["name=Bat"] }]);
    await expect.poll(async () => (await app.calls("send_message")).map((c) => String(c.args.text).split("\n")[0])).toEqual(["/ship-it", "Run new-enemy with name=Bat"]);
  });
});
