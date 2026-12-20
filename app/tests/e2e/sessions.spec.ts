// Chats at work, several at once (lib/sessions.svelte.ts): a message from another chat
// while one works runs beside it as a chat task, each chat streams into its own view,
// Stop is per chat, and a request over a limit the project sets waits for a free turn. Also
// a turn's to-do and helpers, the sidebar's statuses, short chat names, jumping to the
// latest message, the new chat's ideas holding still, the model list and a custom endpoint.
//
// CHAT_SHOTS=<dir> also writes dark screenshots of each into that folder.
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, SMALL_CHAT, expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const FIXTURE_CHATS = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "chats.json"), "utf8")).chats as Record<string, unknown>[];

const SHOTS = process.env.CHAT_SHOTS ?? "";
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const message = (page: Page) => page.getByLabel("Message");
async function ask(page: Page, text: string) {
  await message(page).fill(text);
  await message(page).press("Enter");
}
const row = (page: Page, name: string) => page.locator(".thread", { hasText: name });
const delta = (text: string, extra: Record<string, unknown> = {}) => ({ kind: "message_delta", text, new_message: true, ...extra });

/** The chat on screen sends; once its host runs, the request is the main turn. */
async function startMainTurn(app: AppDriver, page: Page, text = "Make the rifle darker") {
  await ask(page, text);
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
}

test.describe("chats at work", () => {
  test("two chats run at once, each streaming into its own view; Stop is per chat", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    expect((await app.calls("send_message"))[0].args).toMatchObject({ chatId: CIGARETTE_CHAT });
    expect((await app.calls("send_message"))[0].args.task).toBeUndefined();
    await app.emit("host://event", delta("Looking at the rifle stock"));

    // Another chat asks while the first works: it isn't refused, it runs beside it.
    await row(page, "Terrain bumpy").click();
    await expect(page.locator("h1.chat-title")).toContainText("also terrain can be bumpy");
    await expect(page.getByRole("button", { name: "Send" })).toBeVisible();
    await ask(page, "Dent the lawn a little more");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    expect((await app.calls("send_message"))[1].args).toMatchObject({ chatId: SMALL_CHAT, task: true, reference: SMALL_CHAT });
    expect(await app.calls("start_chat")).toHaveLength(1);

    // The host starts it as a chat task and both stream at once.
    await app.emit("host://event", { kind: "task", task_id: "t1", origin: "chat", chat_id: SMALL_CHAT, ref: SMALL_CHAT, state: "working", title: "Dent the lawn" });
    await app.emit("host://event", delta("Denting the lawn near the patio", { task_id: "t1", chat_id: SMALL_CHAT }));
    await app.emit("host://event", { kind: "message_delta", text: " and darkening it", new_message: false });
    await app.emit("host://event", { kind: "trail", id: "c1", text: "Working in Blender…", state: "running", task_id: "t1", chat_id: SMALL_CHAT });

    const read = page.locator("main .read");
    await expect(read.getByText("Denting the lawn near the patio")).toBeVisible();
    await expect(read.getByText("Looking at the rifle stock")).toHaveCount(0);
    await expect(page.locator(".thread.working")).toHaveCount(2);
    await shot(page, "two-chats-at-once");

    // Back in the first chat: its own stream, still going.
    await row(page, "Smoking cigarettes").click();
    await expect(read.getByText("Looking at the rifle stock and darkening it")).toBeVisible();
    await expect(read.getByText("Denting the lawn near the patio")).toHaveCount(0);

    // Stop in the other chat stops its task only.
    await row(page, "Terrain bumpy").click();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect.poll(async () => (await app.calls("cancel_turn")).at(-1)?.args).toEqual({ taskId: "t1" });
    await expect(page.locator(".thread.working")).toHaveCount(1);
    await expect(row(page, "Smoking cigarettes")).toHaveClass(/working/);
  });

  test("over a set limit a chat waits for a free turn, then goes", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await row(page, "Terrain bumpy").click();
    await ask(page, "Dent the lawn");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    // Every turn is taken.
    await app.emit("host://event", { kind: "chat_wait", chat_id: SMALL_CHAT, ref: SMALL_CHAT, text: "Every turn is taken.", full: true });
    await expect(page.locator(".composer").getByText("Waiting for a free turn…")).toBeVisible();
    await expect(row(page, "Terrain bumpy")).toHaveClass(/queued/);
    await expect(row(page, "Terrain bumpy")).toContainText("Waiting for a free turn");
    // The first chat's turn ends: the waiting one goes, as the main turn now.
    await app.emit("host://event", { kind: "done", ok: true });
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(3);
    const third = (await app.calls("send_message"))[2].args;
    expect(third).toMatchObject({ chatId: SMALL_CHAT });
    expect(String(third.text)).toMatch(/^Dent the lawn/);
    expect(third.task).toBeUndefined();
    await expect(page.locator(".composer").getByText("Waiting for a free turn…")).toHaveCount(0);
  });

  test("a waiting request can be called off; a refused one says why", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await row(page, "Terrain bumpy").click();
    await ask(page, "Dent the lawn");
    await app.emit("host://event", { kind: "chat_wait", chat_id: SMALL_CHAT, ref: SMALL_CHAT, text: "Every turn is taken.", full: true });
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(page.getByText("Stopped before it started.")).toBeVisible();
    await app.emit("host://event", { kind: "done", ok: true });
    await page.waitForTimeout(200);
    expect(await app.calls("send_message")).toHaveLength(2);
    expect(await app.calls("cancel_turn")).toHaveLength(0);
  });

  test("a new chat started while another works gets its own row, then its short name", async ({ app, page }) => {
    const NEW = "20261130-101500-a1b2c3";
    await app.open({
      chat: CIGARETTE_CHAT,
      answers: { list_chats: [{ id: NEW, title: "ok now be creative and come up with enemy ideas", created: "2026-11-30T10:15:00+00:00", updated: "2026-11-30T10:15:00+00:00", provider: "claude", turns: 1 }, ...FIXTURE_CHATS] },
    });
    await startMainTurn(app, page);
    await page.getByRole("button", { name: /New chat/ }).click();
    await ask(page, "ok now be creative and come up with enemy ideas");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    const sent = (await app.calls("send_message"))[1].args;
    expect(sent).toMatchObject({ task: true });
    expect(String(sent.reference)).toMatch(/^new:/);
    // Before the host names it, it has a row of its own, working.
    await expect(page.locator(".thread.working:not([data-chat])", { hasText: "Enemy ideas" })).toBeVisible();
    await app.emit("host://event", { kind: "task", task_id: "t2", origin: "chat", chat_id: "", ref: sent.reference, state: "working" });
    await app.emit("host://event", { kind: "task", task_id: "t2", origin: "chat", chat_id: NEW, ref: sent.reference, state: "working" });
    // Named: renamed to a few words from the request.
    await expect.poll(async () => (await app.calls("chat_rename")).at(-1)?.args).toEqual({ project: PROJECT, chatId: NEW, title: "Enemy ideas" });
    await expect(page.locator(`.thread[data-chat="${NEW}"]`)).toContainText("Enemy ideas");
    await expect(page.locator(`.thread[data-chat="${NEW}"]`)).toHaveClass(/working/);
  });
});

test.describe("a turn's to-do and helpers", () => {
  test("the plan lives in the turn, the current step marked; helpers group their own steps", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", delta("I'll plan this first."));
    await app.emit("host://event", {
      kind: "trail", id: "p1", text: "Updating the plan", state: "running",
      todos: [{ text: "Read the rifle scene", state: "done" }, { text: "Darken the stock material", state: "started" }, { text: "Check the shells still read", state: "" }],
    });
    await app.emit("host://event", { kind: "trail", id: "p1", text: "Updating the plan", state: "done" });
    await app.emit("host://event", { kind: "trail", id: "h1", text: "Asking a helper: Find every rifle material", state: "running", work: "helper" });
    await app.emit("host://event", { kind: "trail", id: "h1c1", text: "Searching art/props for rifle", state: "done", parent: "h1" });
    await app.emit("host://event", { kind: "trail", id: "h2", text: "Asking a helper: Check the shell sounds", state: "running", work: "helper" });
    await app.emit("host://event", { kind: "trail", id: "h2", text: "Asking a helper: Check the shell sounds", state: "done", work: "helper" });

    // Docked above the message box, one line: the step at work and how far along.
    const todo = page.locator("main .todo");
    await expect(todo).toHaveCount(1);
    await expect(page.getByTestId("plan-dock").locator(".todo")).toHaveCount(1);
    await expect(todo.locator(".todo-head")).toContainText("Darken the stock material");
    await expect(todo.locator(".item")).toHaveCount(0);
    await todo.locator(".todo-head").click();
    await expect(todo.locator(".item")).toHaveCount(3);
    await expect(todo.locator('.item[aria-current="step"]')).toHaveText(/Darken the stock material/);
    await expect(todo.locator(".item.done")).toHaveCount(1);
    await expect(todo.locator(".cnt")).toHaveText("1 of 3");
    // The plan call isn't also a step line.
    await expect(page.locator("main .steps-head", { hasText: "Updating the plan" })).toHaveCount(0);

    const helpers = page.locator("main .helper");
    await expect(helpers).toHaveCount(2);
    await expect(helpers.nth(0)).toHaveAttribute("data-state", "running");
    await expect(helpers.nth(0)).toContainText("Find every rifle material");
    await expect(helpers.nth(1)).toHaveAttribute("data-state", "done");
    await expect(helpers.nth(0).locator(".helper-body")).toHaveCount(0);
    await helpers.nth(0).locator(".helper-head").click();
    await helpers.nth(0).locator(".steps-head").click();
    await expect(helpers.nth(0).locator(".op", { hasText: "Searching art/props for rifle" })).toBeVisible();

    // The plan moves on: the next step is the current one.
    await app.emit("host://event", {
      kind: "trail", id: "p2", text: "Updating the plan", state: "running",
      todos: [{ text: "Read the rifle scene", state: "done" }, { text: "Darken the stock material", state: "done" }, { text: "Check the shells still read", state: "started" }],
    });
    await expect(todo.locator('.item[aria-current="step"]')).toHaveText(/Check the shells still read/);
    // Docked, a mark a step says how far along it is: two done, the third at work.
    const dock = page.getByTestId("plan-dock");
    await expect(dock.locator(".meter i")).toHaveCount(3);
    await expect(dock.locator(".meter i.done")).toHaveCount(2);
    await expect(dock.locator(".meter i.now")).toHaveCount(1);
    await shot(page, "todo-and-helpers");
    // Folded again by the user, it stays one line as the plan moves on.
    await dock.locator(".todo-head").click();
    await expect(todo.locator(".item")).toHaveCount(0);

    // Every step done: the plan leaves the dock and stays in its turn.
    await app.emit("host://event", {
      kind: "trail", id: "p3", text: "Updating the plan", state: "running",
      todos: [{ text: "Read the rifle scene", state: "done" }, { text: "Darken the stock material", state: "done" }, { text: "Check the shells still read", state: "done" }],
    });
    await expect(dock).toHaveCount(0);
    await expect(page.locator("main .read .todo")).toHaveCount(1);
    await expect(page.locator("main .read .todo .cnt")).toHaveText("3 of 3");

    // The turn ends: a helper still shown working stops there.
    await app.emit("host://event", { kind: "done", ok: true });
  });

  test("the plan is docked only while the chat works on it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", {
      kind: "trail", id: "p1", text: "Updating the plan", state: "running",
      todos: [{ text: "Model the bag", state: "done" }, { text: "Paint the pack", state: "started" }, { text: "Export both", state: "" }],
    });
    const dock = page.getByTestId("plan-dock");
    await expect(dock).toBeVisible();
    await expect(dock.locator(".todo-head")).toContainText("Paint the pack");
    await expect(dock.locator(".cnt")).toHaveText("1 of 3");
    // Not also drawn in its turn while docked.
    await expect(page.locator("main .read .todo")).toHaveCount(0);
    // Stopped mid-plan: the dock goes.
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(dock).toHaveCount(0);
  });

  test("Joinery's to-do waiting for Go has Go and Cancel", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", { kind: "todo", todo_id: "td1", steps: ["Make the stock darker", "Rebake the rifle textures"], details: ["", ""], step_states: ["", ""], state: "waiting" });
    const todo = page.locator("main .todo");
    await expect(todo).toContainText("waiting for your Go");
    await todo.getByRole("button", { name: "Go", exact: true }).click();
    await expect.poll(async () => (await app.calls("todo_decide")).at(-1)?.args).toMatchObject({ todoId: "td1", go: true, mode: "auto" });
    await app.emit("host://event", { kind: "todo", todo_id: "td1", steps: ["Make the stock darker", "Rebake the rifle textures"], step_states: ["", ""], state: "going" });
    await app.emit("host://event", { kind: "todo", todo_id: "td1", step: 0, step_state: "done", step_states: ["done", "started"] });
    // Going, the docked to-do folds to its line; it opens on a click.
    await expect(todo.locator(".todo-head")).toContainText("Rebake the rifle textures");
    await todo.locator(".todo-head").click();
    await expect(todo.locator(".item.done")).toHaveCount(1);
    await expect(todo.locator('.item[aria-current="step"]')).toHaveText(/Rebake the rifle textures/);
  });

  test("a to-do waiting for Go keeps its Go once the turn that proposed it ends; Go puts the chat to work", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    const steps = ["Make the stock darker", "Rebake the rifle textures"];
    await app.emit("host://event", { kind: "todo", todo_id: "td1", steps, step_states: ["", ""], state: "waiting" });
    await app.emit("host://event", delta("Here is the plan. Press Go when it looks right."));
    const reads = async () => (await app.calls("chat_history")).filter((c) => c.args.chatId === CIGARETTE_CHAT).length;
    const before = await reads();
    // Proposing it ends the turn (joinery/turn.py propose_todo); the record, read again, keeps no to-dos.
    await app.emit("host://event", { kind: "done", ok: true });
    await expect.poll(reads).toBe(before + 1);
    await expect(row(page, "Smoking cigarettes")).not.toHaveClass(/working/);
    const go = page.getByTestId("plan-dock").getByRole("button", { name: "Go", exact: true });
    await expect(go).toBeVisible();
    await expect(page.locator("main .todo")).toContainText("waiting for your Go");
    await go.click();
    await expect.poll(async () => (await app.calls("todo_decide")).at(-1)?.args).toMatchObject({ todoId: "td1", go: true });
    // The host starts the work as a turn of its own: the chat is at work, the to-do ticking on.
    await app.emit("host://event", { kind: "todo", todo_id: "td1", steps, step_states: ["", ""], state: "going" });
    await app.emit("host://event", { kind: "todo", todo_id: "td1", step: 0, step_state: "done", step_states: ["done", "started"] });
    await expect(row(page, "Smoking cigarettes")).toHaveClass(/working/);
    await expect(page.getByTestId("plan-dock").locator(".todo-head")).toContainText("Rebake the rifle textures");
    await app.emit("host://event", { kind: "done", ok: true });
    await expect(row(page, "Smoking cigarettes")).not.toHaveClass(/working/);
    // Its record is read again once the work ends.
    await expect.poll(reads).toBeGreaterThan(before + 1);
  });

  test("a new request drops the to-do waiting for Go, and its Go goes with it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", { kind: "todo", todo_id: "td1", steps: ["Model the bath", "Place it"], state: "waiting" });
    const reads = async () => (await app.calls("chat_history")).filter((c) => c.args.chatId === CIGARETTE_CHAT).length;
    const before = await reads();
    await app.emit("host://event", { kind: "done", ok: true });
    await expect.poll(reads).toBe(before + 1);
    await expect(page.getByRole("button", { name: "Go", exact: true })).toBeVisible();
    // Another chat's request: the host drops the to-do (TurnController.begin).
    await row(page, "Terrain bumpy").click();
    await ask(page, "Dent the lawn");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    await app.emit("host://event", { kind: "todo", todo_id: "td1", state: "dropped" });
    await row(page, "Smoking cigarettes").click();
    await expect(page.locator("main .read .ask-b").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Go", exact: true })).toHaveCount(0);
  });
});

test.describe("stopping", () => {
  test("Stop ends the working dots at once, before the host has stopped the agent", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, delay: { cancel_turn: 1500 } });
    await startMainTurn(app, page);
    const dots = page.locator("main .read .typing");
    await expect(dots).toBeVisible();
    await page.getByRole("button", { name: "Stop" }).click();
    await expect(dots).toHaveCount(0, { timeout: 500 });
    // The host hasn't ended the turn yet: the chat is still marked as working in the list.
    await expect(row(page, "Smoking cigarettes")).toHaveClass(/working/);
    await expect(row(page, "Smoking cigarettes")).not.toHaveClass(/working/, { timeout: 5_000 });
    await expect(dots).toHaveCount(0);
  });
});

test.describe("sidebar statuses", () => {
  test("working glows; needs you shows a dot or a count; opening clears it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
    await startMainTurn(app, page);
    await expect(row(page, "Smoking cigarettes")).toHaveClass(/working/);
    await expect(row(page, "Smoking cigarettes")).toContainText("Working…");
    // The user is elsewhere when it ends with a question.
    await row(page, "Terrain bumpy").click();
    await app.emit("host://event", delta("Should the stock be black or walnut brown?"));
    await app.emit("host://event", { kind: "done", ok: true });
    const cig = row(page, "Smoking cigarettes");
    await expect(cig).not.toHaveClass(/working/);
    await expect(cig).toHaveAttribute("data-attention", "input");
    await expect(cig.locator(".need.input")).toBeVisible();
    // A change waiting for you is a count.
    await expect(cig.locator(".badge")).toHaveText("1");
    // Another chat at work meanwhile.
    await ask(page, "Dent the lawn");
    await expect(row(page, "Terrain bumpy")).toHaveClass(/working/);
    await shot(page, "sidebar-statuses");
    // Opening it: seen.
    await cig.click();
    await expect(row(page, "Smoking cigarettes")).not.toHaveAttribute("data-attention", "input");
    await expect(row(page, "Smoking cigarettes").locator(".need")).toHaveCount(0);
  });

  test("the rail lights a working chat's icon", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await page.keyboard.press("Meta+b");
    await expect(page.locator("aside.side.rail")).toBeVisible();
    await expect(page.locator(".rail .thread.working")).toHaveCount(1);
    await expect(page.locator(".rail .thread.working")).toHaveAttribute("aria-label", /working/);
  });

  test("short names from the request; double-click renames", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const names = await page.locator(".thread .tt").allTextContents();
    expect(names).toContain("Raccon remake");
    expect(names).toContain("Enemy ideas");
    expect(names).toContain("Sound removal");
    expect(names).toContain("Terrain bumpy");
    // The chat's record keeps the whole request (the view's heading says it).
    await row(page, "Terrain bumpy").click();
    await expect(page.locator("h1.chat-title")).toHaveText("also terrain can be bumpy I mean lawn can have dents and bumps");
    // No header row above the transcript.
    await expect(page.locator("main .bar")).toHaveCount(0);
    await row(page, "Terrain bumpy").dblclick();
    const input = page.getByRole("textbox", { name: "Chat name" });
    await expect(input).toBeFocused();
    await input.fill("Lawn dents");
    await input.press("Enter");
    await expect.poll(async () => (await app.calls("chat_rename")).at(-1)?.args).toEqual({ project: PROJECT, chatId: SMALL_CHAT, title: "Lawn dents" });
    await expect(page.locator(`.thread[data-chat="${SMALL_CHAT}"]`)).toContainText("Lawn dents");
    // The palette names chats the same way.
    await page.keyboard.press("Meta+k");
    await page.getByLabel("Command", { exact: true }).fill("open chat: enemy");
    await expect(page.getByRole("option", { name: /Open chat: Enemy ideas/ })).toBeVisible();
  });

  test("live on the Whiteboard: a badge on the row and in the chat opens the board on it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("live://work", [{ kind: "start", work: "w1", tool: "blender", chat: { id: CIGARETTE_CHAT }, target: "art/props/rifle.blend", mode: "frame", at: Date.now() }]);
    const badge = row(page, "Smoking cigarettes").locator("xpath=..").locator(".board-badge");
    await expect(badge).toBeVisible();
    await expect(page.getByRole("button", { name: "On the Whiteboard", exact: true })).toBeVisible();
    await shot(page, "whiteboard-badge");
    await page.getByRole("button", { name: "On the Whiteboard", exact: true }).click();
    await expect(page.locator('[data-focus="w1"]')).toBeVisible();
  });
});

test.describe("jump to latest", () => {
  test("a scroll up in the frame a word arrives in holds: the next frame doesn't pull it back", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, bigChat: 4 });
    const scroller = page.locator("main .scroll").first();
    await startMainTurn(app, page);
    await app.emit("host://event", delta(`Block. ${"Words for the reader to follow. ".repeat(20)}`));
    await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(2);
    // A word comes in, and before the next frame the user scrolls up.
    const [up, then] = await page.evaluate(async () => {
      const w = window as unknown as { __emit: (e: string, p: unknown) => Promise<void> };
      const el = document.querySelector<HTMLElement>("main .chat-wrap > .scroll")!;
      await w.__emit("host://event", { kind: "message_delta", text: " And one more word." });
      await Promise.resolve();
      el.scrollTop -= 300;
      const up = el.scrollTop;
      for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
      return [up, el.scrollTop];
    });
    expect(Math.abs(then - up)).toBeLessThan(2);
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toBeVisible();
  });

  test("scrolled up, new messages count on a button; click or ⌘↓ goes to the newest", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, bigChat: 4 });
    await startMainTurn(app, page);
    const scroller = page.locator("main .scroll").first();
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toBeVisible();
    await app.emit("host://event", delta("First new line."));
    await app.emit("host://event", { kind: "notice", level: "info", text: "Rebuilt the stock." });
    await app.emit("host://event", delta("Second new line."));
    const jump = page.getByRole("button", { name: /Jump to latest, 3 new/ });
    await expect(jump).toBeVisible();
    await expect(jump.getByTestId("jump-new")).toHaveText("3 new");
    // It stayed where the user was.
    expect(await scroller.evaluate((el) => el.scrollTop)).toBeLessThan(50);
    // It says where the work is, so the user keeps track while reading above.
    await app.emit("host://event", { kind: "trail", id: "c8", text: "Modelling the bag in Blender…", state: "running" });
    await expect(page.locator("main .jump").getByTestId("jump-step")).toHaveText("Modelling the bag in Blender…");
    // With a plan, the docked plan says its step; the button says what runs right now.
    await app.emit("host://event", { kind: "trail", id: "p1", text: "Plan", state: "running", todos: [{ text: "Model the bag", state: "done" }, { text: "Paint the pack", state: "started" }, { text: "Export both", state: "" }] });
    await app.emit("host://event", { kind: "trail", id: "c9", text: "Painting in Krita…", state: "running" });
    await expect(page.getByTestId("plan-dock").locator(".todo-head")).toContainText("Paint the pack");
    await expect(page.locator("main .jump").getByTestId("jump-step")).toHaveText("Painting in Krita…");
    await expect(page.locator("main .jump .jump-of")).toHaveCount(0);
    await shot(page, "jump-to-latest");
    await page.locator("main .jump").click();
    await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(48);
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toHaveCount(0);
    // ⌘↓ does the same (outside the message box).
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await page.locator("main .read").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Meta+ArrowDown");
    await expect.poll(() => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight)).toBeLessThan(48);
  });

  test("at the bottom the chat follows the answer; a nudge up holds it still and counts, through the turn's end", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, bigChat: 4 });
    const scroller = page.locator("main .scroll").first();
    const gap = () => scroller.evaluate((el) => el.scrollHeight - el.scrollTop - el.clientHeight);
    // Opened on its change, away from the bottom: sending goes to the newest message.
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toBeVisible();
    await startMainTurn(app, page);
    await expect.poll(gap).toBeLessThan(2);
    // Followed as it streams: every new block and every longer line stays in view.
    for (let i = 0; i < 4; i++) {
      await app.emit("host://event", delta(`Block ${i}. ${"More words for the reader to follow. ".repeat(12)}`));
      await app.emit("host://event", { kind: "message_delta", text: ` And a little more on block ${i}.` });
      await expect.poll(gap).toBeLessThan(2);
    }
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toHaveCount(0);
    // A small nudge up is enough: new words no longer pull the view back down.
    await scroller.evaluate((el) => el.scrollBy({ top: -40 }));
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toBeVisible();
    const top = await scroller.evaluate((el) => el.scrollTop);
    await app.emit("host://event", delta("One more block."));
    await app.emit("host://event", delta("And another."));
    await expect(page.getByTestId("jump-new")).toHaveText("2 new");
    expect(Math.abs((await scroller.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(2);
    // The turn ends and its record is read again: the same messages, still not seen.
    await scroller.evaluate((el) => el.scrollTo({ top: 0 }));
    await app.emit("host://event", { kind: "done", ok: true });
    await expect.poll(async () => (await app.calls("chat_history")).length).toBeGreaterThan(1);
    await expect(page.getByTestId("jump-new")).toHaveText("2 new");
    // Reaching the bottom by hand: all seen.
    await scroller.evaluate((el) => el.scrollTo({ top: el.scrollHeight }));
    await expect(page.getByRole("button", { name: /Jump to latest/ })).toHaveCount(0);
  });
});

test.describe("new chat ideas", () => {
  test("hold still once drawn: no layout movement over a second; chips readable on two lines", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, delay: { new_chat_ideas: 300 } });
    await page.getByRole("button", { name: /New chat/ }).click();
    await page.locator("main .ideas").waitFor();
    // Layout boxes (not transforms: the chips' own fade-in rises on transform only).
    const boxes = () =>
      page.evaluate(() =>
        [...document.querySelectorAll<HTMLElement>("main .hello, main .ideas, main .ideas .idea, main .ideas .more, main .composer")].map((el) => {
          let x = 0, y = 0;
          for (let e: HTMLElement | null = el; e; e = e.offsetParent as HTMLElement | null) { x += e.offsetLeft; y += e.offsetTop; }
          return `${x},${y},${el.offsetWidth},${el.offsetHeight}`;
        }).join(" "),
      );
    const first = await boxes();
    const seen = new Set([first]);
    for (let i = 0; i < 20; i++) {
      await page.waitForTimeout(50);
      // Host ideas arriving meanwhile don't reorder what is shown.
      if (i === 8) await app.emit("host://event", { kind: "suggestions", items: [{ text: "The brief lists gamepad input, but controller support is not added.", command: "/feature add controller" }] });
      seen.add(await boxes());
    }
    expect([...seen]).toEqual([first]);
    const chips = page.locator("main .ideas .idea[data-source]");
    await expect(chips).toHaveCount(4);
    for (const t of await chips.locator(".tx").allTextContents()) expect(t.startsWith("…")).toBe(false);
    // At most two lines each, and wide enough that the brief's ideas aren't cut.
    const lines = await chips.locator(".tx").evaluateAll((els) => els.map((e) => Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight))));
    for (const n of lines) expect(n).toBeLessThanOrEqual(2);
    const cut = await chips.locator(".tx").evaluateAll((els) => els.filter((e) => e.scrollHeight > e.clientHeight + 1).length);
    expect(cut).toBe(0);
    await shot(page, "new-chat-chips");
  });
});

test.describe("model picker and custom endpoint", () => {
  test("the picker shows the agent's mark and Claude's current models, Fable first", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu.getByRole("menuitemradio").nth(1)).toContainText("Fable 5.2");
    await expect(menu.getByRole("menuitemradio").nth(1).locator(".hint")).toHaveText("Most capable, for the hardest work");
    await shot(page, "model-picker");
  });

  test("Settings → Agent: no limit on chats at once unless set, and a custom endpoint whose key goes to the keychain", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, view: "settings", storage: { "joinery.settings.category": "agent" } });
    // No limit by default: the switch is off and there is no number to pick.
    const limit = page.getByRole("switch", { name: "Limit chats at once" });
    await expect(limit).not.toBeChecked();
    await expect(page.locator("#agent-sessions + .card")).toContainText("No limit");
    await expect(page.getByRole("spinbutton", { name: "Chats at once" })).toHaveCount(0);
    // Turning it on sets a limit; a number typed in is saved and read back.
    await limit.check();
    await expect.poll(async () => (await app.calls("parallel_write")).at(-1)?.args).toEqual({ project: PROJECT, parallel: 3 });
    const chats = page.getByRole("spinbutton", { name: "Chats at once" });
    await chats.fill("8");
    await chats.press("Enter");
    await expect.poll(async () => (await app.calls("parallel_write")).at(-1)?.args).toEqual({ project: PROJECT, parallel: 8 });
    await expect(page.locator("#agent-sessions + .card")).toContainText("Up to 8 chats work at the same time");
    expect(await page.evaluate(() => (window as unknown as { __parallel?: number }).__parallel)).toBe(8);
    // Off again: back to no limit.
    await limit.uncheck();
    await expect.poll(async () => (await app.calls("parallel_write")).at(-1)?.args).toEqual({ project: PROJECT, parallel: 0 });
    await expect(page.getByRole("spinbutton", { name: "Chats at once" })).toHaveCount(0);

    await page.getByRole("button", { name: "Set up…" }).click();
    const form = page.getByRole("form", { name: "Custom endpoint" });
    await form.getByRole("radio", { name: /Other \(Anthropic-compatible\)/ }).click();
    await form.getByRole("textbox", { name: "Base URL" }).fill("http://localhost:4000");
    await form.getByRole("combobox", { name: "Model" }).fill("qwen3-coder");
    await form.getByLabel(/Key/).fill("sk-local-123");
    await shot(page, "custom-endpoint-settings");
    await form.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => (await app.calls("endpoint_write")).at(-1)?.args).toEqual({
      project: PROJECT,
      scopeName: "project",
      form: { kind: "anthropic", base_url: "http://localhost:4000", model: "qwen3-coder", preset: "other-anthropic", key: "sk-local-123" },
    });
    await expect(page.locator("#agent-endpoint + .card")).toContainText("qwen3-coder");
    await expect(page.locator("#agent-endpoint + .card")).toContainText("localhost:4000");
    // Saved again without typing a key: the saved one stays (no key sent).
    await form.getByRole("combobox", { name: "Model" }).fill("qwen3-coder-30b");
    await form.getByRole("button", { name: "Save" }).click();
    await expect.poll(async () => ((await app.calls("endpoint_write")).at(-1)?.args.form as Record<string, unknown>)?.model).toBe("qwen3-coder-30b");
    expect((await app.calls("endpoint_write")).at(-1)?.args.form).not.toHaveProperty("key");
    // Remove it.
    await form.getByRole("button", { name: "Remove" }).click();
    await expect.poll(async () => (await app.calls("endpoint_write")).at(-1)?.args.form).toBeNull();
  });

  test("presets, a running Ollama found with its models, what each agent can do, and Test connection", async ({ app, page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as Record<string, unknown>;
      w.__detect = [{ preset: "ollama", base_url: "http://localhost:11434", version: "0.9.0", models: ["qwen2.5-coder:7b", "llama3.2:3b", "gpt-oss:20b"], anthropic: false }];
      w.__endpointTest = { ok: true, latency_ms: 142, model: "qwen2.5-coder:7b" };
    });
    await app.open({ chat: CIGARETTE_CHAT, view: "settings", storage: { "joinery.settings.category": "agent" } });
    await page.getByRole("button", { name: "Set up…" }).click();
    const form = page.getByRole("form", { name: "Custom endpoint" });
    for (const name of ["Ollama", "LM Studio", "llama.cpp server", "vLLM", "OpenRouter", "LiteLLM proxy", "Other (OpenAI-compatible)", "Other (Anthropic-compatible)"]) {
      await expect(form.getByRole("radio", { name: new RegExp(`^${name.replace(/[().]/g, "\\$&")}`) })).toBeVisible();
    }
    // Ollama is running here: its models are offered.
    await expect(form.getByRole("radio", { name: /^Ollama/ })).toContainText("3 models");
    await expect(form.getByText(/Running here: Ollama 0\.9\.0 \(3 models\)/)).toBeVisible();
    await form.getByRole("radio", { name: /^Ollama/ }).click();
    await expect(form.getByRole("option", { name: "qwen2.5-coder:7b" })).toBeVisible();
    await expect(form.getByRole("combobox", { name: "Model" })).toHaveValue("qwen2.5-coder:7b");
    // Claude Code needs the Anthropic format, which this Ollama lacks: say so, offer LiteLLM.
    await expect(form.locator(".fit")).toContainText("no Anthropic-format API");
    await form.locator(".presets").evaluate((el) => el.scrollIntoView({ block: "start" }));
    await shot(page, "endpoint-presets-ollama");
    await form.getByRole("button", { name: "Use LiteLLM proxy" }).click();
    await expect(form.getByRole("textbox", { name: "Base URL" })).toHaveValue("http://localhost:4000");
    await form.getByRole("radio", { name: /^Ollama/ }).click();
    await form.getByRole("option", { name: "llama3.2:3b" }).click();
    await form.getByRole("button", { name: "Test connection" }).click();
    await expect(form.locator(".tested")).toHaveText("Connected · 142 ms · qwen2.5-coder:7b");
    const tested = (await app.calls("endpoint_test")).at(-1)!.args;
    expect(tested).toEqual({ project: PROJECT, scopeName: "project", form: { kind: "anthropic", base_url: "http://localhost:11434", model: "llama3.2:3b" } });
    // Plain http to a host elsewhere is warned about; local and https aren't.
    await form.getByRole("textbox", { name: "Base URL" }).fill("http://models.example.com/v1");
    await expect(form.getByRole("alert")).toContainText("Plain http");
    await form.getByRole("textbox", { name: "Base URL" }).fill("https://models.example.com/v1");
    await expect(form.getByRole("alert")).toHaveCount(0);
  });

  test("the composer's picker groups the endpoint's models under its name", async ({ app, page }) => {
    await page.addInitScript(() => {
      (window as unknown as Record<string, unknown>).__endpoint = { project: { kind: "openai", base_url: "http://localhost:11434/v1", model: "qwen2.5-coder:7b", has_key: false, preset: "ollama" }, global: null, effective: "project", keychain: true };
    });
    await app.open({ chat: CIGARETTE_CHAT, storage: { [`joinery.agent:${PROJECT}`]: "opencode" } });
    await app.emit("host://event", { kind: "connection", state: "connected", agent: "opencode", name: "opencode", models: [
      { id: "qwen2.5-coder:7b", name: "qwen2.5-coder:7b", is_default: true, hint: "Ollama · localhost:11434" },
      { id: "llama3.2:3b", name: "llama3.2:3b", hint: "Ollama · localhost:11434" },
    ] });
    await page.getByRole("button", { name: "Model: Automatic" }).click();
    const menu = page.getByRole("menu", { name: "Model" });
    await expect(menu.locator(".grp")).toHaveText("Ollama · localhost:11434");
    await expect(menu.getByRole("menuitemradio", { name: /llama3\.2:3b/ })).toBeVisible();
    await expect(menu.getByRole("menuitemradio", { name: /Fable/ })).toHaveCount(0);
  });
});
