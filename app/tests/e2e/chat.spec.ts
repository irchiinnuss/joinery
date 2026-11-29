import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, SMALL_CHAT, expect, test } from "./mock";

test.describe("chat", () => {
  test("loads a chat's history: messages, tool blocks and its change", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const read = page.locator(".read");
    await expect(read.locator(".msg.me .bubble").first()).toContainText("smoking cigarettes boosts movement");
    await expect(read.getByText("Starting the models.")).toBeVisible();
    // Steps run in one collapsible block per tool.
    const blocks = read.locator(".steps");
    expect(await blocks.count()).toBeGreaterThan(3);
    await expect(read.locator(".steps-head", { hasText: "Godot" }).first()).toBeVisible();
    const block = blocks.first();
    await expect(block).toHaveAttribute("data-open", "false");
    await block.locator(".steps-head").click();
    await expect(block).toHaveAttribute("data-open", "true");
    await expect(block.locator(".step").first()).toBeVisible();
    // The change it made, with its verdict, selected in the inspector.
    const card = read.locator(`[data-card="${CIGARETTE_TX}"]`);
    await expect(card).toContainText("Cigarette needs lighting");
    await expect(card).toContainText("Accepted");
    await expect(card).toHaveAttribute("aria-pressed", "true");
    // A gate refusal shows the gate's reason.
    await expect(read.getByText(/claude · Read refused: .*too long to read whole/).first()).toBeVisible();
    expect((await app.calls("chat_history"))[0].args).toEqual({ project: PROJECT, chatId: CIGARETTE_CHAT });
  });

  test("reopens the chat the project had open last", async ({ app, page }) => {
    await app.open({ storage: { [`joinery.lastChat:${PROJECT}`]: SMALL_CHAT } });
    await expect(page.locator(".thread[aria-current=page]")).toContainText("also terrain can be bumpy");
    await page.locator(".thread", { hasText: "smoking cigarettes" }).click();
    await expect(page.locator(".bar h1")).toContainText("smoking cigarettes");
    expect(await page.evaluate((k) => localStorage.getItem(k), `joinery.lastChat:${PROJECT}`)).toBe(CIGARETTE_CHAT);
    await page.reload();
    await expect(page.locator(".thread[aria-current=page]")).toContainText("smoking cigarettes");
  });

  test("with nothing remembered, opens the newest chat", async ({ app, page }) => {
    await app.open();
    await expect(page.locator(".thread").first()).toHaveAttribute("aria-current", "page");
  });

  test("new chat is empty and says what to do", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: /New chat/ }).click();
    await expect(page.locator(".bar h1")).toHaveText("New chat");
    await expect(page.getByRole("heading", { name: "A new chat" })).toBeVisible();
    await expect(page.getByLabel("Message")).toHaveAttribute("placeholder", "What should Journeyman make or change?");
  });

  test("composer: context chips, add and remove", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pick: [`${PROJECT}/art/bible.md`, "/elsewhere/notes.txt"] });
    const chips = page.locator(".ctx-row");
    await expect(chips.locator(".ctx.sel")).toContainText("Cigarette needs lighting");
    await chips.locator(".ctx.sel button").click();
    await expect(chips.locator(".ctx.sel")).toHaveCount(0);
    await chips.getByRole("button", { name: "Selected change" }).click();
    await expect(chips.locator(".ctx.sel")).toHaveCount(1);
    await chips.getByRole("button", { name: "Context" }).click();
    // Only files inside the project are added, named relative to it.
    await expect(chips.locator(".ctx", { hasText: "art/bible.md" })).toBeVisible();
    await expect(chips.getByText("notes.txt")).toHaveCount(0);
    await chips.locator(".ctx", { hasText: "art/bible.md" }).getByRole("button", { name: "Remove" }).click();
    await expect(chips.getByText("art/bible.md")).toHaveCount(0);
  });

  test("composer: tool picker lists the project's tools and narrows the request", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const picker = page.getByRole("button", { name: /Tools: auto/ });
    await picker.click();
    const menu = page.getByRole("menu");
    for (const name of ["Blender", "Krita", "Material Maker", "SuperCollider", "Surge XT", "Godot", "Audacity"]) {
      await expect(menu.getByRole("menuitemcheckbox", { name })).toBeVisible();
    }
    await menu.getByRole("menuitemcheckbox", { name: "Blender" }).click();
    await menu.getByRole("menuitemcheckbox", { name: "Krita" }).click();
    await expect(page.getByRole("button", { name: /Tools: Blender, Krita/ })).toBeVisible();
    await menu.getByRole("menuitemradio", { name: /Auto/ }).click();
    await expect(page.getByRole("button", { name: /Tools: auto/ })).toBeVisible();
  });

  test("composer: agent picker shows real agents; unavailable ones can't be picked", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.locator(".picker", { hasText: "Claude Code" }).click();
    const menu = page.getByRole("menu");
    await expect(menu.getByRole("menuitemradio", { name: /Gemini CLI/ })).toBeDisabled();
    await expect(menu.getByRole("menuitemradio", { name: /Gemini CLI/ })).toContainText("not installed");
    await menu.getByRole("menuitemradio", { name: /Codex CLI/ }).click();
    await expect(page.locator(".picker", { hasText: "Codex CLI" })).toBeVisible();
    expect(await page.evaluate((k) => localStorage.getItem(k), `joinery.agent:${PROJECT}`)).toBe("codex");
  });

  test("send: starts the agent, sends the request with its context, streams the turn", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: [
        { event: "host://event", payload: { kind: "message_delta", text: "Looking at the rifle", new_message: true }, delay: 150 },
        { event: "host://event", payload: { kind: "trail", id: "c1", text: "Working in Blender…", state: "running" }, delay: 150 },
        { event: "host://event", payload: { kind: "trail", id: "c1", text: "Working in Blender…", state: "done" }, delay: 150 },
        { event: "host://event", payload: { kind: "notice", level: "warn", text: "Only 20 tests ran." }, delay: 100 },
        { event: "host://event", payload: { kind: "done", ok: true }, delay: 900 },
      ],
    });
    await page.getByRole("button", { name: /Tools: auto/ }).click();
    await page.getByRole("menuitemcheckbox", { name: "Blender" }).click();
    await page.getByLabel("Message").fill("Make the rifle darker");
    await page.getByLabel("Message").press("Enter");
    await expect(page.locator(".msg.me .bubble").last()).toContainText("Make the rifle darker");
    await expect(page.getByText("Looking at the rifle")).toBeVisible();
    await expect(page.locator(".steps-head", { hasText: "Blender" }).last()).toBeVisible();
    await expect(page.getByText("Only 20 tests ran.")).toBeVisible();
    const start = await app.calls("start_chat");
    expect(start[0].args).toEqual({ project: PROJECT, agent: "claude" });
    const sent = (await app.calls("send_message"))[0].args;
    expect(sent.chatId).toBe(CIGARETTE_CHAT);
    expect(sent.text).toBe(
      "Make the rifle darker\n\nContext:\n- Change f47324e: Cigarette needs lighting, 10 puffs, burns down, glowing tip, speed kick; realistic rifle with shells, reload and new sounds\n\nUse only these tools: blender.",
    );
    // When the turn ends the chat's record is read again.
    await expect.poll(async () => (await app.calls("chat_history")).length).toBeGreaterThan(1);
    await expect(page.getByText("Looking at the rifle")).toHaveCount(0);
  });

  test("stop cancels the turn", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }] });
    await page.getByLabel("Message").fill("Do something long");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect.poll(async () => (await app.calls("cancel_turn")).length).toBe(1);
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  });

  test("a chat host that can't start says so", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { start_chat: "Couldn't start the chat host: uv not found" } });
    await page.getByLabel("Message").fill("Hello");
    await page.getByLabel("Message").press("Enter");
    await expect(page.locator(".err")).toContainText("uv not found");
  });

  test("a chat that can't be read shows the error, not a blank page", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { chat_history: "The chat record is damaged." } });
    await expect(page.locator(".err")).toContainText("The chat record is damaged.");
  });

  test("an editor action is declined in the chat", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator(".bar h1")).toContainText("smoking cigarettes");
    await app.emit("editor://action", { kind: "editor_action", request_id: "r1", payload: { op: "move" } });
    await expect(page.getByText("no Godot editor is connected yet")).toBeVisible();
  });
});
