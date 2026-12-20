import fs from "node:fs";
import type { Page } from "@playwright/test";
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, SMALL_CHAT, expect, test, type AppDriver } from "./mock";

const THINKING = [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }];
/** Every message the app has sent, by its words (the context lines after them left out). */
const sentTexts = async (app: AppDriver) => (await app.calls("send_message")).map((c) => String(c.args.text).split("\n\n")[0]);
async function say(page: Page, text: string) {
  await page.getByLabel("Message").fill(text);
  await page.getByLabel("Message").press("Enter");
}
/** Type "@hud" and take the picker's first match (game/ui/hud.gd) as a chip. */
async function hudChip(page: Page) {
  await page.getByLabel("Message").pressSequentially(" @hud");
  await expect(page.getByRole("listbox", { name: "Add to the chat" }).locator(".at-item").first()).toContainText("hud.gd");
  await page.getByLabel("Message").press("Enter");
  await expect(page.locator(".ctx-row .ctx", { hasText: "hud.gd" })).toBeVisible();
}

test.describe("chat", () => {
  test("loads a chat's history: messages, tool blocks and its change", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const read = page.locator(".read");
    await expect(read.locator(".ask-b blockquote").first()).toContainText("smoking cigarettes boosts movement");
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
    await expect(page.locator(".thread[aria-current=page]")).toContainText("Terrain bumpy");
    await page.locator(".thread", { hasText: "smoking cigarettes" }).click();
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
    expect(await page.evaluate((k) => localStorage.getItem(k), `joinery.lastChat:${PROJECT}`)).toBe(CIGARETTE_CHAT);
    await page.reload();
    await expect(page.locator(".thread[aria-current=page]")).toContainText("Smoking cigarettes");
  });

  test("with nothing remembered, opens the newest chat", async ({ app, page }) => {
    await app.open();
    await expect(page.locator(".thread").first()).toHaveAttribute("aria-current", "page");
  });

  test("new chat is empty and says what to do", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: /New chat/ }).click();
    await expect(page.locator("h1.chat-title")).toHaveText("New chat");
    // Ideas to start from (tests/e2e/new-chat-ideas.spec.ts), not a title and a paragraph.
    await expect(page.locator("main .ideas .idea").first()).toBeVisible();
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
    // "Context" opens the @ picker; "Browse files…" there is the system file picker.
    await chips.getByRole("button", { name: "Context", exact: true }).click();
    await page.getByRole("listbox", { name: "Add to the chat" }).getByRole("button", { name: "Browse files…" }).click();
    // Only files inside the project are added, named relative to it.
    const bible = chips.locator('.ctx[data-chip="file:art/bible.md"]');
    await expect(bible).toContainText("bible.md");
    await expect(chips.getByText("notes.txt")).toHaveCount(0);
    await bible.getByRole("button", { name: "Remove" }).click();
    await expect(bible).toHaveCount(0);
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
    await expect(page.locator(".ask-b blockquote").last()).toContainText("Make the rifle darker");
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

  test("a turn ending keeps the chat at its bottom, not scrolled up to its change", async ({ app, page }) => {
    // A long chat whose change sits far above its latest words (a plan's later steps).
    const history = JSON.parse(fs.readFileSync(new URL("../fixtures/chat-cigarette.json", import.meta.url), "utf8"));
    const after = Array.from({ length: 30 }, (_, i) => ({ at: "2026-11-24T00:30:00+00:00", type: "agent", text: `Step ${i + 1} of the plan is done; on to the next one with its own model and its checks.` }));
    history.entries.splice(history.entries.length - 1, 0, ...after);
    await page.setViewportSize({ width: 1200, height: 600 });
    await app.open({
      chat: CIGARETTE_CHAT,
      answers: { chat_history: history },
      script: [
        { event: "host://event", payload: { kind: "message_delta", text: "Next step.", new_message: true }, delay: 100 },
        { event: "host://event", payload: { kind: "done", ok: true }, delay: 300 },
      ],
    });
    const scroll = page.locator(".scroll").first();
    const fromBottom = () => scroll.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    await expect(page.getByText("Step 30 of the plan is done")).toBeAttached();
    await scroll.evaluate((el) => (el.scrollTop = el.scrollHeight));
    await page.getByLabel("Message").fill("Carry on");
    await page.getByLabel("Message").press("Enter");
    await expect.poll(async () => (await app.calls("chat_history")).length).toBeGreaterThan(1);
    await page.waitForTimeout(600);
    expect(await fromBottom()).toBeLessThan(48);
  });

  test("a turn ending keeps its words on screen while its record is read again: no blink, no skeleton", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      delay: { chat_history: 500 },
      script: [
        { event: "host://event", payload: { kind: "message_delta", text: "The answer, still on screen.", new_message: true }, delay: 100 },
        { event: "host://event", payload: { kind: "done", ok: true }, delay: 300 },
      ],
    });
    await expect(page.locator("main .ask-b").first()).toBeVisible();
    await page.getByLabel("Message").fill("Carry on");
    await page.getByLabel("Message").press("Enter");
    await expect(page.getByText("The answer, still on screen.")).toBeVisible();
    // The record is being read again (slowly): the turn stays as it was meanwhile.
    await expect.poll(async () => (await app.calls("chat_history")).length).toBeGreaterThan(1);
    await expect(page.locator("main .chat-skel")).toHaveCount(0);
    await expect(page.getByText("The answer, still on screen.")).toBeVisible();
    await expect(page.locator("main .ask-b").last()).toContainText("Carry on");
  });

  test("a reply that goes quiet mid-turn shows the agent still working", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: [
        { event: "host://event", payload: { kind: "message_delta", text: "Now the seed bag and smokes pack.", new_message: true }, delay: 100 },
        { event: "host://event", payload: { kind: "message_delta", text: " Starting with the bag." }, delay: 3000 },
      ],
    });
    await page.getByLabel("Message").fill("Rebuild the props");
    await page.getByRole("button", { name: "Send" }).click();
    const dots = page.getByLabel("Journeyman is working");
    await expect(page.getByText("Now the seed bag and smokes pack.")).toBeVisible();
    // Words arriving: the line itself shows the work, no dots.
    await expect(dots).toHaveCount(0);
    await expect(page.locator(".reply.streaming")).toHaveCount(1);
    // Quiet (thinking, a tool running): the dots come back and the line stops fading.
    await expect(dots).toBeVisible({ timeout: 2500 });
    await expect(page.locator(".reply.streaming")).toHaveCount(0);
    // More words: writing again.
    await expect(page.getByText("Starting with the bag.")).toBeVisible({ timeout: 4000 });
    await expect(dots).toHaveCount(0);
  });

  test("stop cancels the turn", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }] });
    await page.getByLabel("Message").fill("Do something long");
    await page.getByRole("button", { name: "Send" }).click();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect.poll(async () => (await app.calls("cancel_turn")).length).toBe(1);
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  });

  test("messages sent while it works queue; interrupt sends one now; Stop holds the queue", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }] });
    const box = page.getByLabel("Message");
    const sent = async () => (await app.calls("send_message")).map((c) => String(c.args.text));
    await box.fill("Rebuild the props");
    await box.press("Enter");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    // While it works, Enter queues: nothing more is sent yet.
    await box.fill("Then the fence");
    await box.press("Enter");
    await box.fill("And the gate");
    await page.getByRole("button", { name: "Queue", exact: true }).click();
    const queued = page.getByTestId("queued");
    await expect(queued).toHaveCount(2);
    await expect(queued.first()).toContainText("Then the fence");
    await expect(queued.first()).toContainText("Next");
    await expect(box).toHaveValue("");
    expect(await sent()).toHaveLength(1);
    // Edit takes one back into the box.
    await queued.nth(1).getByRole("button", { name: "Edit queued" }).click();
    await expect(queued).toHaveCount(1);
    await expect(box).toHaveValue("And the gate");
    // ⌘Enter interrupts: the turn stops and this one goes first, then the queue.
    await box.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await app.calls("cancel_turn")).length).toBe(1);
    await expect.poll(async () => (await sent()).length).toBe(2);
    expect((await sent())[1]).toContain("And the gate");
    await expect(queued).toHaveCount(1);
    // Stop holds what is queued: it waits for the user.
    await page.getByRole("button", { name: "Stop" }).click();
    await expect.poll(async () => (await app.calls("cancel_turn")).length).toBe(2);
    await expect(queued.first()).toContainText("Held");
    await page.waitForTimeout(300);
    expect(await sent()).toHaveLength(2);
    // Its own Send now sends it.
    await queued.first().getByRole("button", { name: "Send now" }).click();
    await expect.poll(async () => (await sent()).length).toBe(3);
    expect((await sent())[2]).toContain("Then the fence");
    await expect(queued).toHaveCount(0);
  });

  test("the round button stops while it works, queues once there are words, and shows the stop at once", async ({ app, page }) => {
    // The host takes a while to stop the agent: the app shows it stopping meanwhile.
    await app.open({ chat: CIGARETTE_CHAT, delay: { cancel_turn: 800 }, script: [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }] });
    const box = page.getByLabel("Message");
    const round = page.locator(".composer .send");
    await box.fill("Rebuild the props");
    await expect(round).toHaveAttribute("data-action", "send");
    await box.press("Enter");
    // Working with an empty box: the one button is Stop, a square.
    await expect(round).toHaveAttribute("data-action", "stop");
    await expect(round).toHaveAccessibleName("Stop");
    await expect(box).toHaveAttribute("placeholder", /Queue a reply/);
    // Words in the box: the same button queues them (its tip says ⌘↩ sends now), and
    // nothing in the bar moves for it.
    const place = () => page.locator(".cbar").evaluate((bar) => [...bar.children].map((c) => (c as HTMLElement).offsetLeft));
    const working = await place();
    await box.fill("Then the fence");
    await expect(round).toHaveAttribute("data-action", "queue");
    await expect(round).toHaveAccessibleName("Queue");
    await expect(round).toHaveAttribute("title", /sends it now/);
    expect(await place()).toEqual(working);
    await round.click();
    await expect(page.getByTestId("queued")).toHaveCount(1);
    await expect(round).toHaveAttribute("data-action", "stop");
    // Stop: it shows stopping the moment it is pressed, long before the host answers,
    // in place: nothing moves.
    await round.click();
    await expect(round).toHaveAttribute("data-action", "stopping", { timeout: 150 });
    await expect(round).toHaveAccessibleName("Stopping…");
    await expect(page.getByRole("status").filter({ hasText: "Stopping…" })).toHaveCount(1);
    expect(await place()).toEqual(working);
    await expect(round).toHaveAttribute("data-action", "send", { timeout: 3000 });
    await expect(page.getByTestId("queued").first()).toContainText("Held");
    expect(await app.calls("cancel_turn")).toHaveLength(1);
  });

  test("Esc stops the turn, unless it closes something first", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }] });
    const box = page.getByLabel("Message");
    await box.fill("Rebuild the props");
    await box.press("Enter");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    // Esc first closes the command menu it opened.
    await box.fill("/");
    await expect(page.locator("#slash-menu")).toBeVisible();
    await box.press("Escape");
    await expect(page.locator("#slash-menu")).toHaveCount(0);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
    // With nothing open, Esc in the box stops the turn; the words stay.
    await box.press("Escape");
    await expect.poll(async () => (await app.calls("cancel_turn")).length).toBe(1);
    await expect(box).toHaveValue("/");
    await expect(page.getByRole("button", { name: "Stop" })).toHaveCount(0);
  });

  test("Send now on a queued message stops the turn and sends that one first", async ({ app, page }) => {
    // The changes list is slow to read: the queued message doesn't wait for it.
    await app.open({ chat: CIGARETTE_CHAT, delay: { list_transactions: 5000 }, script: [{ event: "host://event", payload: { kind: "message_delta", text: "Thinking", new_message: true }, delay: 100 }] });
    const box = page.getByLabel("Message");
    const sent = async () => (await app.calls("send_message")).map((c) => String(c.args.text));
    // Sent before the first has started working: they queue all the same.
    await box.fill("Rebuild the props");
    await box.press("Enter");
    for (const words of ["Then the fence", "And the gate"]) {
      await box.fill(words);
      await box.press("Enter");
    }
    const queued = page.getByTestId("queued");
    await expect(queued).toHaveCount(2);
    expect(await sent()).toHaveLength(1);
    await queued.nth(1).getByRole("button", { name: "Send now" }).click();
    await expect.poll(async () => (await app.calls("cancel_turn")).length).toBe(1);
    await expect.poll(async () => (await sent()).length, { timeout: 2000 }).toBe(2);
    expect((await sent())[1]).toContain("And the gate");
    await expect(queued).toHaveCount(1);
    await expect(queued.first()).toContainText("Then the fence");
  });

  test("a chat host that can't start says so", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { start_chat: "Couldn't start the chat host: uv not found" } });
    await page.getByLabel("Message").fill("Hello");
    await page.getByLabel("Message").press("Enter");
    await expect(page.locator(".err")).toContainText("uv not found");
  });

  test("a chat that can't be read shows the error, not a blank page", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { chat_history: "The chat record is damaged." } });
    // One plain line and Retry (QA-007); the backend's own words are behind Details.
    const err = page.locator("main .load-err");
    await expect(err).toContainText("Couldn't open this chat");
    await expect(err.getByRole("button", { name: "Retry" })).toBeVisible();
    await err.getByRole("button", { name: "Details" }).click();
    await expect(page.getByRole("dialog").getByText("The chat record is damaged.")).toBeVisible();
  });

  test("an editor action is declined in the chat", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator("h1.chat-title")).toContainText("smoking cigarettes");
    await app.emit("editor://action", { kind: "editor_action", request_id: "r1", payload: { op: "move" } });
    await expect(page.getByText("no Godot editor is connected yet")).toBeVisible();
  });
});

test.describe("chat: queued messages", () => {
  test("Send now behind a request waiting for a free turn drops that request and sends the chosen one", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await say(page, "Make the rifle darker");
    await expect.poll(async () => (await sentTexts(app)).length).toBe(1);
    await page.locator(".thread", { hasText: "Terrain bumpy" }).click();
    await say(page, "Dent the lawn");
    await expect.poll(async () => (await sentTexts(app)).length).toBe(2);
    // Every turn is taken: the lawn waits; words typed now queue behind it.
    await app.emit("host://event", { kind: "chat_wait", chat_id: SMALL_CHAT, ref: SMALL_CHAT, text: "Every turn is taken.", full: true });
    await expect(page.locator(".composer").getByText("Waiting for a free turn…")).toBeVisible();
    await say(page, "Actually make it green");
    const queued = page.getByTestId("queued");
    await expect(queued).toHaveCount(1);
    // Nothing is sending yet: it is next.
    await expect(queued).toContainText("Next");
    await queued.getByRole("button", { name: "Send now" }).click();
    await expect(page.getByText("Stopped before it started.")).toBeVisible();
    await expect.poll(async () => (await sentTexts(app)).length).toBe(3);
    expect((await sentTexts(app))[2]).toBe("Actually make it green");
    await expect(queued).toHaveCount(0);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
  });

  test("a held message survives the host stopping, and goes with the agent chosen meanwhile", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, readyAgents: ["claude", "codex"], script: THINKING });
    await say(page, "First");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await say(page, "Second");
    const queued = page.getByTestId("queued");
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(queued.first()).toContainText("Held");
    await expect(page.locator(".composer .send")).toHaveAttribute("data-action", "send");
    // Another agent's model: the host stops; the held message stays.
    await page.getByRole("button", { name: /^Model: / }).click();
    await page.getByRole("menu", { name: "Model" }).getByRole("group", { name: "Codex CLI" }).getByRole("menuitemradio", { name: /GPT-6\.2-Sol/ }).click();
    await expect.poll(async () => (await app.calls("stop_chat")).length).toBe(1);
    await page.waitForTimeout(200);
    await expect(queued).toHaveCount(1);
    await expect(queued.first()).toContainText("Second");
    await expect(queued.first()).toContainText("Held");
    await queued.first().getByRole("button", { name: "Send now" }).click();
    await expect.poll(async () => (await sentTexts(app)).length).toBe(2);
    expect((await sentTexts(app))[1]).toBe("Second");
    expect((await app.calls("start_chat")).at(-1)?.args.agent).toBe("codex");
  });

  test("Edit puts a queued message back with its context chips", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: THINKING });
    await say(page, "Rebuild the props");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    const box = page.getByLabel("Message");
    const hud = page.locator(".ctx-row .ctx", { hasText: "hud.gd" });
    await box.fill("Lighter");
    await hudChip(page);
    await box.press("Enter");
    const queued = page.getByTestId("queued");
    await expect(queued).toHaveCount(1);
    await expect(hud).toHaveCount(0);
    await queued.getByRole("button", { name: "Edit queued" }).click();
    await expect(queued).toHaveCount(0);
    await expect(box).toHaveValue("Lighter");
    await expect(hud).toBeVisible();
    // Sent now, it carries that context again.
    await box.press("ControlOrMeta+Enter");
    await expect.poll(async () => (await sentTexts(app)).length).toBe(2);
    expect(String((await app.calls("send_message"))[1].args.text)).toMatch(/^Lighter\n\nContext:\n.*hud\.gd/s);
  });

  test("a turn ending sends what was queued first, even when more is typed while its record is read", async ({ app, page }) => {
    // The record is slow to read once the turn ends.
    await app.open({ chat: CIGARETTE_CHAT, delay: { chat_history: 1000 }, script: THINKING });
    await expect(page.locator("main .ask-b").first()).toBeVisible();
    await say(page, "First");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await say(page, "Second");
    const queued = page.getByTestId("queued");
    await expect(queued).toHaveCount(1);
    await app.emit("host://event", { kind: "done", ok: true });
    await expect(queued.first()).toContainText("Next");
    // Words typed meanwhile queue behind it: the round button says so.
    await page.getByLabel("Message").fill("Third");
    await expect(page.locator(".composer .send")).toHaveAttribute("data-action", "queue");
    await page.getByLabel("Message").press("Enter");
    await expect(queued).toHaveCount(2);
    await expect.poll(async () => (await sentTexts(app)).length, { timeout: 3000 }).toBe(2);
    expect((await sentTexts(app))[1]).toBe("Second");
    await expect(queued).toHaveCount(1);
    await expect(queued.first()).toContainText("Third");
    await app.emit("host://event", { kind: "done", ok: true });
    await expect.poll(async () => (await sentTexts(app)).length, { timeout: 3000 }).toBe(3);
    expect(await sentTexts(app)).toEqual(["First", "Second", "Third"]);
  });

  test("a request still connecting takes its chips at once; a message queued behind it has its own", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, delay: { start_chat: 600 }, script: THINKING });
    const box = page.getByLabel("Message");
    const hud = page.locator(".ctx-row .ctx", { hasText: "hud.gd" });
    await box.fill("First");
    await hudChip(page);
    await box.press("Enter");
    // Connecting: the chip went with it.
    await expect(hud).toHaveCount(0);
    await say(page, "Second, no context");
    await expect(page.getByTestId("queued")).toHaveCount(1);
    // A chip added now is the next draft's, and stays once the first has gone.
    await hudChip(page);
    await expect.poll(async () => (await sentTexts(app)).length).toBe(1);
    expect(String((await app.calls("send_message"))[0].args.text)).toMatch(/^First\n\nContext:\n.*hud\.gd/s);
    await page.waitForTimeout(200);
    await expect(hud).toBeVisible();
    await app.emit("host://event", { kind: "done", ok: true });
    await expect.poll(async () => (await sentTexts(app)).length, { timeout: 3000 }).toBe(2);
    const second = (await app.calls("send_message"))[1].args;
    expect(String(second.text)).toMatch(/^Second, no context/);
    expect(String(second.text)).not.toContain("hud.gd");
    expect(JSON.stringify(second.targets ?? [])).not.toContain("hud.gd");
  });

  test("words typed while Stop is ending the turn go next; the held ones stay held", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, delay: { cancel_turn: 800 }, script: THINKING });
    await say(page, "First");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await say(page, "A");
    const queued = page.getByTestId("queued");
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(queued.first()).toContainText("Held");
    // Still stopping: a correction goes ahead of what was held.
    await expect(page.locator(".composer .send")).toHaveAttribute("data-action", "stopping");
    await say(page, "C");
    await expect(queued).toHaveCount(2);
    await expect(queued.first()).toContainText("C");
    await expect(queued.nth(1)).toContainText("Held");
    await expect.poll(async () => (await sentTexts(app)).length, { timeout: 3000 }).toBe(2);
    expect((await sentTexts(app))[1]).toBe("C");
    await expect(queued).toHaveCount(1);
    await expect(queued.first()).toContainText("A");
    await expect(queued.first()).toContainText("Held");
  });

  test("while it stops for a message sent now, the spinner and Esc don't hold that message back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, delay: { cancel_turn: 800 }, script: THINKING });
    await say(page, "First");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    const box = page.getByLabel("Message");
    await box.fill("Use the blue one");
    await box.press("ControlOrMeta+Enter");
    const round = page.locator(".composer .send");
    await expect(round).toHaveAttribute("data-action", "stopping");
    await expect(page.getByTestId("queued").first()).toContainText("Sending…");
    await round.click();
    await box.press("Escape");
    await expect.poll(async () => (await sentTexts(app)).length, { timeout: 3000 }).toBe(2);
    expect((await sentTexts(app))[1]).toBe("Use the blue one");
    expect(await app.calls("cancel_turn")).toHaveLength(1);
  });

  test("Stop on a chat task the host hasn't named yet stops that task, never the main turn", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await say(page, "Make the rifle darker");
    await expect.poll(async () => (await sentTexts(app)).length).toBe(1);
    await page.locator(".thread", { hasText: "Terrain bumpy" }).click();
    await say(page, "Dent the lawn");
    await expect.poll(async () => (await sentTexts(app)).length).toBe(2);
    await page.getByLabel("Message").press("Escape");
    await page.waitForTimeout(200);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
    // The host names the task: it is the one stopped.
    await app.emit("host://event", { kind: "task", task_id: "t1", origin: "chat", chat_id: SMALL_CHAT, ref: SMALL_CHAT, state: "working", title: "Dent the lawn" });
    await expect.poll(async () => (await app.calls("cancel_turn")).map((c) => c.args)).toEqual([{ taskId: "t1" }]);
    await expect(page.locator(".thread", { hasText: "Smoking cigarettes" })).toHaveClass(/working/);
  });
});

test.describe("chat: Esc and what is open", () => {
  test("Esc on the usage popover closes it; the turn goes on", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: THINKING });
    await say(page, "Rebuild the props");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    // Opened by a click (focus on the ring).
    await page.getByRole("button", { name: "Usage" }).click();
    await expect(page.getByRole("dialog", { name: "Usage" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Usage" })).toHaveCount(0);
    // Opened by hover, the caret in the message box (the pointer moves off the ring first).
    await page.mouse.move(0, 0);
    await page.getByLabel("Message").focus();
    await page.getByRole("button", { name: "Usage" }).hover();
    await expect(page.getByRole("dialog", { name: "Usage" })).toBeVisible();
    await page.getByLabel("Message").press("Escape");
    await expect(page.getByRole("dialog", { name: "Usage" })).toHaveCount(0);
    await page.waitForTimeout(200);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  });

  test("Esc on the lock question answers it; the turn goes on", async ({ app, page }) => {
    const team = JSON.parse(fs.readFileSync(new URL("../fixtures/team/review.json", import.meta.url), "utf8"));
    await page.addInitScript(([data]) => {
      (window as unknown as Record<string, unknown>).__team = data;
    }, [team] as const);
    await app.open({ script: [{ event: "host://event", payload: { kind: "lock_ask", path: "art/hive.kra" }, delay: 100 }] });
    await say(page, "Warmer hive colours");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Lock hive.kra?");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await page.waitForTimeout(200);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  });

  test("Esc closes the files-with-no-origin sheet; the turn goes on", async ({ app, page }) => {
    await app.open({
      chat: CIGARETTE_CHAT,
      script: [{ event: "host://event", payload: { kind: "message", text: "Saving the Blender file fails because 3 image files in your `art/` folder have no recorded origin. Only you can say where they came from." } }],
    });
    await expect(page.locator("main .ask-b").first()).toBeVisible();
    await say(page, "Rebuild the models");
    await page.getByRole("group", { name: "Files with no recorded origin" }).getByRole("button", { name: "Record where they came from" }).click();
    const sheet = page.getByRole("dialog", { name: "Files with no recorded origin" });
    await expect(sheet).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(sheet).toHaveCount(0);
    await page.waitForTimeout(200);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
  });

  test("Esc that cancels an IME composition doesn't stop the turn", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, script: THINKING });
    await say(page, "Rebuild the props");
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
    await page.getByLabel("Message").dispatchEvent("keydown", { key: "Escape", code: "Escape", isComposing: true, bubbles: true });
    await page.waitForTimeout(200);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
    await expect(page.getByRole("button", { name: "Stop" })).toBeVisible();
  });
});
