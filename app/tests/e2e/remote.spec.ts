// Joinery Remote at the desk (lib/remote.svelte.ts; ADR 0093). With this app open on a
// project, its chat host hands the app what a paired phone asks of "the sidebar" as
// `remote_action`; the app does it through its own paths and answers `remote_ack`.
// Also: turns the host starts by itself (a phone's chat task) get their own chat's
// session, the hand-over offer, and chats another process writes.
//
// REMOTE_SHOTS=<dir> also writes dark screenshots into that folder.
import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, SMALL_CHAT, expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";

const SHOTS = process.env.REMOTE_SHOTS ?? "";
async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  await page.waitForTimeout(250);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const DEVICE = { id: "d_4f2a", name: "Ana's iPhone" };
let refs = 0;
/** One action from the phone, as the host relays it; returns its ref. */
async function fromPhone(app: AppDriver, action: Record<string, unknown>): Promise<string> {
  refs += 1;
  const ref = `9f1c2ab34d5e${String(refs).padStart(4, "0")}`;
  await app.emit("host://event", { kind: "remote_action", ref, action, device: DEVICE });
  return ref;
}
/** What the app answered for `ref`. */
async function ack(app: AppDriver, ref: string) {
  await expect.poll(async () => (await app.calls("remote_ack")).some((c) => c.args.reference === ref)).toBe(true);
  const { reference: _, ...answer } = (await app.calls("remote_ack")).find((c) => c.args.reference === ref)!.args;
  return answer;
}
const message = (page: Page) => page.getByLabel("Message");
const row = (page: Page, name: string) => page.locator(".thread", { hasText: name });
const read = (page: Page) => page.locator("main .read");
const delta = (text: string, extra: Record<string, unknown> = {}) => ({ kind: "message_delta", text, new_message: true, ...extra });
const onScreen = (page: Page) => page.locator('.thread[aria-current="page"]');

/** The chat on screen sends; its host runs, and the request is the main turn. */
async function startMainTurn(app: AppDriver, page: Page, text = "Make the rifle darker") {
  await message(page).fill(text);
  await message(page).press("Enter");
  await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
}

test.describe("a paired phone's message", () => {
  test("for a new chat: it runs beside the chat on screen, marked in the sidebar, with its transcript live", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", delta("Looking at the rifle stock"));

    const ref = await fromPhone(app, { kind: "prompt", text: "Add a bird bath by the fence", chat_id: "" });
    // Sent as a typed message in a new chat would be: beside the main turn, as that chat's own.
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    const sent = (await app.calls("send_message"))[1].args;
    expect(sent).toMatchObject({ text: "Add a bird bath by the fence", chatId: null, task: true, targets: [] });
    expect(String(sent.reference)).toMatch(/^new:/);
    expect(await ack(app, ref)).toEqual({ ok: true, text: "Sent." });

    // It is in the sidebar at once, working, marked as the phone's; the screen hasn't moved.
    const phoneRow = page.locator('.thread[data-from="Ana\'s iPhone"]');
    await expect(phoneRow).toHaveCount(1);
    await expect(phoneRow).toHaveClass(/working/);
    // Its short name, as any new chat's (lib/chatTitle.ts).
    await expect(phoneRow.locator(".tt")).toHaveText("Bird bath");
    await expect(phoneRow.locator(".from")).toHaveAttribute("title", "From Ana's iPhone");
    await expect(phoneRow).toHaveAttribute("aria-label", /from Ana's iPhone/);
    await expect(onScreen(page)).toContainText("Smoking cigarettes");
    await expect(read(page).getByText("Looking at the rifle stock")).toBeVisible();
    await expect(read(page).getByText("Add a bird bath by the fence")).toHaveCount(0);
    await shot(page, "phone-chat-in-sidebar");

    // The host starts it and its reply streams, while the other chat stays on screen.
    await app.emit("host://event", { kind: "task", task_id: "t9", origin: "chat", chat_id: "", ref: sent.reference, state: "working", request: "Add a bird bath by the fence" });
    await app.emit("host://event", delta("Placing a bird bath", { task_id: "t9" }));
    await expect(read(page).getByText("Placing a bird bath")).toHaveCount(0);
    await expect(page.locator(".thread.working")).toHaveCount(2);

    // Opened, it shows who sent it, the request and the reply so far, and keeps streaming.
    await phoneRow.click();
    await expect(read(page).getByText("Sent from Ana's iPhone")).toBeVisible();
    await expect(read(page).locator(".ask-b blockquote")).toHaveText("Add a bird bath by the fence");
    await expect(read(page).getByText("Placing a bird bath")).toBeVisible();
    await app.emit("host://event", { kind: "message_delta", text: " near the gate", new_message: false, task_id: "t9" });
    await expect(read(page).getByText("Placing a bird bath near the gate")).toBeVisible();
    await expect(read(page).getByText("Looking at the rifle stock")).toHaveCount(0);
    // The notice comes before the request.
    const order = await read(page).evaluate((el) => {
      const text = el.textContent ?? "";
      return text.indexOf("Sent from Ana's iPhone") < text.indexOf("Add a bird bath by the fence");
    });
    expect(order).toBe(true);
    await shot(page, "phone-chat-open");
  });

  test("for a chat it names: that chat works as the main turn, and the chat on screen stays", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const ref = await fromPhone(app, { kind: "prompt", text: "Dent the lawn a little more", chat_id: SMALL_CHAT });
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    const sent = (await app.calls("send_message"))[0].args;
    expect(sent).toMatchObject({ text: "Dent the lawn a little more", chatId: SMALL_CHAT });
    expect(sent.task).toBeUndefined();
    expect(await ack(app, ref)).toEqual({ ok: true, text: "Sent." });

    const small = page.locator(`.thread[data-chat="${SMALL_CHAT}"]`);
    await expect(small).toHaveClass(/working/);
    await expect(small).toHaveAttribute("data-from", "Ana's iPhone");
    await expect(onScreen(page)).toContainText("Smoking cigarettes");

    // The main turn's events are that chat's, not the screen's.
    await app.emit("host://event", delta("Denting the lawn"));
    await expect(read(page).getByText("Denting the lawn")).toHaveCount(0);
    await small.click();
    await expect(read(page).getByText("Sent from Ana's iPhone")).toBeVisible();
    await expect(read(page).locator(".ask-b blockquote").last()).toHaveText("Dent the lawn a little more");
    await expect(read(page).getByText("Denting the lawn")).toBeVisible();

    // A message typed here afterwards is the desk's again: the mark goes.
    await app.emit("host://event", { kind: "done", ok: true });
    await expect(small).not.toHaveClass(/working/);
    await expect(small).toHaveAttribute("data-from", "Ana's iPhone");
    await message(page).fill("And one by the patio");
    await message(page).press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    await expect(small).not.toHaveAttribute("data-from");
  });

  test("naming no chat, it goes to the chat on screen; into a working chat, it waits its turn", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const first = await fromPhone(app, { kind: "prompt", text: "Make the ember glow" });
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect((await app.calls("send_message"))[0].args).toMatchObject({ chatId: CIGARETTE_CHAT, text: "Make the ember glow" });
    expect(await ack(app, first)).toEqual({ ok: true, text: "Sent." });
    await expect(read(page).getByText("Sent from Ana's iPhone")).toBeVisible();

    // The chat is working: the next one waits, and goes when it finishes.
    const second = await fromPhone(app, { kind: "prompt", text: "And a little smoke", chat_id: CIGARETTE_CHAT });
    expect(await ack(app, second)).toEqual({ ok: true, text: "Queued: it goes when Journeyman finishes." });
    expect(await app.calls("send_message")).toHaveLength(1);
    await app.emit("host://event", { kind: "done", ok: true });
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    expect((await app.calls("send_message"))[1].args).toMatchObject({ chatId: CIGARETTE_CHAT, text: "And a little smoke" });
    await expect(read(page).locator(".ask-b blockquote").last()).toHaveText("And a little smoke");
  });

  test("what isn't a message, or can't be done here, is answered and not run", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    expect(await ack(app, await fromPhone(app, { kind: "prompt", text: "   " }))).toEqual({ ok: false, text: "Write a message first." });
    expect(await ack(app, await fromPhone(app, { kind: "prompt", text: "/playtest the jump" }))).toEqual({ ok: false, text: "Commands run at the editor." });
    expect(await ack(app, await fromPhone(app, { kind: "prompt", text: "/settings" }))).toEqual({ ok: false, text: "Commands run at the editor." });
    expect(await ack(app, await fromPhone(app, { kind: "prompt", text: "hello", chat_id: "20200101-000000-abcdef" }))).toEqual({ ok: false, text: "That chat is no longer saved." });
    expect(await ack(app, await fromPhone(app, { kind: "cancel" }))).toEqual({ ok: false, text: "Journeyman isn't working on anything." });
    expect(await ack(app, await fromPhone(app, { kind: "todo_go", todo_id: "td9" }))).toEqual({ ok: false, text: "That isn't waiting at the editor any more." });
    expect(await ack(app, await fromPhone(app, { kind: "decision", transaction_id: CIGARETTE_TX, accept: true }))).toEqual({ ok: false, text: "That isn't waiting at the editor any more." });
    expect(await ack(app, await fromPhone(app, { kind: "provider_switch", agent: "codex" }))).toEqual({ ok: false, text: "Not available remotely. Use the editor." });
    expect(await ack(app, await fromPhone(app, {}))).toEqual({ ok: false, text: "Not available remotely. Use the editor." });
    for (const cmd of ["send_message", "cancel_turn", "todo_decide", "decide", "host_command"]) expect(await app.calls(cmd), cmd).toHaveLength(0);
    await expect(page.locator(".thread.working")).toHaveCount(0);
  });

  test("a failure here is still answered, with what failed", async ({ app }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { send_message: "Connect to the chat host first." } });
    const ref = await fromPhone(app, { kind: "prompt", text: "Make the ember glow" });
    expect(await ack(app, ref)).toEqual({ ok: false, text: "Connect to the chat host first." });
  });
});

test.describe("a paired phone's Stop, Go and decisions", () => {
  test("Stop stops the working turn and the transcript says who", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", delta("Looking at the rifle stock"));
    const ref = await fromPhone(app, { kind: "cancel" });
    expect(await ack(app, ref)).toEqual({ ok: true, text: "Stopping." });
    expect((await app.calls("cancel_turn")).at(-1)?.args).toEqual({});
    // The turn ends (the mock's host answers Stop); the line stays in the transcript.
    await expect(page.locator(".thread.working")).toHaveCount(0);
    await expect(read(page).getByText("Stopped from Ana's iPhone")).toBeVisible();
  });

  test("Stop all stops every chat at work", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await fromPhone(app, { kind: "prompt", text: "Add a bird bath", chat_id: "" });
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(2);
    const reference = (await app.calls("send_message"))[1].args.reference;
    await app.emit("host://event", { kind: "task", task_id: "t3", origin: "chat", chat_id: "", ref: reference, state: "working" });
    await expect(page.locator(".thread.working")).toHaveCount(2);
    const ref = await fromPhone(app, { kind: "cancel", all: true });
    expect(await ack(app, ref)).toEqual({ ok: true, text: "Stopping." });
    const stops = (await app.calls("cancel_turn")).map((c) => c.args);
    expect(stops).toContainEqual({ all: true });
    expect(stops).toContainEqual({ taskId: "t3" });
    await expect(page.locator(".thread.working")).toHaveCount(0);
  });

  test("Go and Cancel reach a to-do that waits, once", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", { kind: "todo", todo_id: "td1", steps: ["Model the bath", "Place it"], state: "waiting" });
    // Waiting for Go, it is docked above the message box with its Go, once (not also in its turn).
    await expect(page.getByTestId("plan-dock").getByRole("button", { name: "Go", exact: true })).toBeVisible();
    await expect(page.locator("main").getByRole("button", { name: "Go", exact: true })).toHaveCount(1);
    const ref = await fromPhone(app, { kind: "todo_go", todo_id: "td1" });
    expect(await ack(app, ref)).toEqual({ ok: true, text: "Going." });
    expect((await app.calls("todo_decide")).at(-1)?.args).toMatchObject({ todoId: "td1", go: true });
    await expect(read(page).getByText("Go from Ana's iPhone")).toBeVisible();
    // Asked again, it isn't waiting any more.
    expect(await ack(app, await fromPhone(app, { kind: "todo_cancel", todo_id: "td1" }))).toEqual({ ok: false, text: "That isn't waiting at the editor any more." });
    expect(await app.calls("todo_decide")).toHaveLength(1);

    await app.emit("host://event", { kind: "todo", todo_id: "td2", steps: ["Paint it"], state: "waiting" });
    expect(await ack(app, await fromPhone(app, { kind: "todo_cancel", todo_id: "td2" }))).toEqual({ ok: true, text: "Cancelled." });
    expect((await app.calls("todo_decide")).at(-1)?.args).toMatchObject({ todoId: "td2", go: false });
  });

  test("Accept is the app's own decision, naming the device", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
    const ref = await fromPhone(app, { kind: "decision", transaction_id: CIGARETTE_TX, accept: true });
    expect(await ack(app, ref)).toEqual({ ok: true, text: "Done." });
    expect((await app.calls("decide")).at(-1)?.args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: true, decidedFrom: "Ana's iPhone", decidedVia: "remote:d_4f2a" });
    await expect(read(page).getByText("Accepted from Ana's iPhone")).toBeVisible();
    // Decided: a second one finds nothing waiting.
    expect(await ack(app, await fromPhone(app, { kind: "decision", transaction_id: CIGARETTE_TX, accept: false }))).toEqual({ ok: false, text: "That isn't waiting at the editor any more." });
    expect(await app.calls("decide")).toHaveLength(1);
  });

  test("the user's own Accept names no device", async ({ app, page }) => {
    await app.open({ view: "review", pending: [CIGARETTE_TX] });
    await page.locator(`main [data-card="${CIGARETTE_TX}"]`).getByRole("button", { name: "Accept" }).click();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Accepted" })).toBeVisible();
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 15_000 }).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: true });
  });
});

test.describe("turns the host starts by itself", () => {
  test("a phone's chat task gets its own chat's session, not the chat on screen", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", delta("Looking at the rifle stock"));
    // Nobody here sent this one: the host runs a phone's chat task directly.
    await app.emit("host://event", { kind: "task", task_id: "t5", origin: "chat", chat_id: SMALL_CHAT, state: "working", title: "Dent the lawn", request: "Dent the lawn by the patio" });
    await app.emit("host://event", delta("Pressing dents into the lawn", { task_id: "t5", chat_id: SMALL_CHAT }));
    await app.emit("host://event", { kind: "trail", id: "c7", text: "Working in Blender…", state: "running", task_id: "t5", chat_id: SMALL_CHAT });

    const small = page.locator(`.thread[data-chat="${SMALL_CHAT}"]`);
    await expect(small).toHaveClass(/working/);
    await expect(small.locator(".from")).toHaveAttribute("title", "From your phone");
    await expect(page.locator(".thread.working")).toHaveCount(2);
    await expect(onScreen(page)).toContainText("Smoking cigarettes");
    await expect(read(page).getByText("Pressing dents into the lawn")).toHaveCount(0);
    await expect(read(page).getByText("Looking at the rifle stock")).toBeVisible();
    expect(await app.calls("send_message")).toHaveLength(1);

    await small.click();
    await expect(read(page).locator(".ask-b blockquote").last()).toHaveText("Dent the lawn by the patio");
    await expect(read(page).getByText("Pressing dents into the lawn")).toBeVisible();
    await expect(read(page).getByText("Looking at the rifle stock")).toHaveCount(0);

    // Its end is its own: the main turn works on.
    await app.emit("host://event", { kind: "task", task_id: "t5", origin: "chat", chat_id: SMALL_CHAT, state: "done" });
    await expect(small).not.toHaveClass(/working/);
    await expect(page.locator(`.thread[data-chat="${CIGARETTE_CHAT}"]`)).toHaveClass(/working/);
  });

  test("a new chat's task appears as a chat of its own", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("host://event", { kind: "task", task_id: "t6", origin: "chat", chat_id: "", state: "working", request: "Plan three enemy types" });
    await app.emit("host://event", delta("Three enemies that fit the yard", { task_id: "t6" }));
    const fresh = page.locator('.thread[data-from="your phone"]');
    await expect(fresh).toHaveClass(/working/);
    await expect(onScreen(page)).toContainText("Smoking cigarettes");
    await expect(read(page).getByText("Three enemies that fit the yard")).toHaveCount(0);
    await fresh.click();
    await expect(read(page).getByText("Three enemies that fit the yard")).toBeVisible();
  });

  test("a main turn the host starts names its chat: its events go there", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("host://event", { kind: "chat", chat_id: SMALL_CHAT, mode: "resume", message: "" });
    await app.emit("host://event", delta("Evening out the lawn"));
    const small = page.locator(`.thread[data-chat="${SMALL_CHAT}"]`);
    await expect(small).toHaveClass(/working/);
    await expect(onScreen(page)).toContainText("Smoking cigarettes");
    await expect(read(page).getByText("Evening out the lawn")).toHaveCount(0);
    await small.click();
    await expect(read(page).getByText("Evening out the lawn")).toBeVisible();
    await app.emit("host://event", { kind: "done", ok: true });
    await expect(small).not.toHaveClass(/working/);
  });

  test("session routing, on the store itself", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const state = await page.evaluate(async ([small, open]) => {
      const path = "/src/lib/sessions.svelte.ts";
      const m = (await import(/* @vite-ignore */ path)) as typeof import("../../src/lib/sessions.svelte");
      const pick = (id: string) => {
        const s = m.sessionOfChat(id);
        return s ? { busy: s.busy, mode: s.mode, taskId: s.taskId, from: s.from, live: s.live.map((i) => i.kind), main: m.host.main === s.key } : null;
      };
      const out: Record<string, unknown> = {};
      // A task that already ended is nobody's turn.
      m.ingest({ kind: "task", task_id: "t0", origin: "chat", chat_id: small, state: "accepted" });
      out.ended = pick(small);
      // A lane of the lead (not a chat's task) isn't a chat's turn either.
      m.ingest({ kind: "task", task_id: "lane1", origin: "lead", chat_id: small, state: "working" });
      out.lane = pick(small);
      m.ingest({ kind: "task", task_id: "t1", origin: "chat", chat_id: small, state: "working", request: "Dent it" });
      m.ingest({ kind: "message_delta", text: "ok", new_message: true, task_id: "t1" });
      out.task = pick(small);
      out.open = pick(open)?.busy ?? false;
      // The main turn, started by the host, names another chat.
      m.ingest({ kind: "chat", chat_id: open, mode: "resume" });
      m.ingest({ kind: "message_delta", text: "main", new_message: true });
      out.main = pick(open);
      out.taskAfter = pick(small);
      // Remote's own lines are no chat's.
      m.ingest({ kind: "remote_action", ref: "", action: {}, device: {} });
      m.ingest({ kind: "handover", state: "waiting", text: "x" });
      out.mainAfter = pick(open);
      m.ingest({ kind: "done", ok: true, task_id: "t1" });
      m.ingest({ kind: "done", ok: true });
      out.end = [pick(small)?.busy, pick(open)?.busy, m.host.main];
      return out;
    }, [SMALL_CHAT, CIGARETTE_CHAT] as const);
    expect(state.ended).toBeNull();
    expect(state.lane).toBeNull();
    expect(state.task).toEqual({ busy: true, mode: "task", taskId: "t1", from: "your phone", live: ["user", "agent"], main: false });
    // The chat on screen isn't at work for it.
    expect(state.open).toBe(false);
    expect(state.main).toEqual({ busy: true, mode: "main", taskId: "", from: "your phone", live: ["agent"], main: true });
    expect(state.taskAfter).toEqual(state.task);
    expect(state.mainAfter).toEqual(state.main);
    expect(state.end).toEqual([false, false, ""]);
  });
});

test.describe("a phone's request that still holds the project", () => {
  test("the chat offers Stop it now or Wait; Stop sends handover_stop", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const BUSY = "A request from your phone is still running in this project. The editor takes over as soon as it finishes, or stop it now.";
    await app.emit("host://event", { kind: "handover", state: "waiting", text: BUSY });
    const offer = page.getByRole("group", { name: "A request from your phone is still running" });
    await expect(offer).toContainText(BUSY);
    await expect(offer.getByRole("button", { name: "Wait" })).toBeVisible();
    await shot(page, "handover-offer");
    await offer.getByRole("button", { name: "Stop it now" }).click();
    await expect.poll(async () => (await app.calls("handover_stop")).length).toBe(1);
    await expect(offer).toHaveCount(0);

    await app.emit("host://event", { kind: "handover", state: "stopping", text: "Stopping the phone's request…" });
    await expect(page.getByRole("status").filter({ hasText: "Stopping the phone's request…" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Stop it now" })).toHaveCount(0);
    await app.emit("host://event", { kind: "handover", state: "done", text: "The editor has this project again." });
    await expect(page.getByText("Stopping the phone's request…")).toHaveCount(0);
    await expect(read(page).getByText("The editor has this project again.")).toBeVisible();
    // The chat list was read from disk all along.
    await expect(page.locator(`.thread[data-chat="${SMALL_CHAT}"]`)).toBeVisible();
  });

  test("Wait puts the offer away and sends nothing", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("host://event", { kind: "handover", state: "waiting", text: "A request from your phone is still running in this project." });
    await page.getByRole("button", { name: "Wait" }).click();
    await expect(page.getByRole("button", { name: "Stop it now" })).toHaveCount(0);
    expect(await app.calls("handover_stop")).toHaveLength(0);
  });
});

test.describe("chats another process writes", () => {
  test("the list refreshes, a chat at work elsewhere says so, and the open chat's record reloads", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    // The project's chat files are followed while the window shows.
    await expect.poll(async () => (await app.calls("chats_watch")).at(-1)?.args).toEqual({ project: PROJECT, visible: true });
    const lists = (await app.calls("list_chats")).length;
    const reads = (await app.calls("chat_history")).filter((c) => c.args.chatId === CIGARETTE_CHAT).length;

    await app.emit("chats://changed", { project: PROJECT, chats: [{ id: SMALL_CHAT, open: true }], removed: [] });
    const small = page.locator(`.thread[data-chat="${SMALL_CHAT}"]`);
    await expect(small).toHaveAttribute("data-elsewhere", "true");
    await expect(small).toHaveClass(/working/);
    await expect(small.locator(".tl")).toHaveText("Your phone has it");
    await expect(small.locator(".tl")).toHaveAttribute("title", "Your phone has it");
    await expect.poll(async () => (await app.calls("list_chats")).length).toBeGreaterThan(lists);
    // Another chat changed: the open one isn't read again.
    expect((await app.calls("chat_history")).filter((c) => c.args.chatId === CIGARETTE_CHAT)).toHaveLength(reads);
    await shot(page, "phone-has-it");

    // Its request ended there: it is a chat like any other again.
    await app.emit("chats://changed", { project: PROJECT, chats: [{ id: SMALL_CHAT, open: false }], removed: [] });
    await expect(small).not.toHaveAttribute("data-elsewhere");
    await expect(small).not.toHaveClass(/working/);

    // The open chat's file changed and it has no turn here: its record is read again, in place.
    await app.emit("chats://changed", { project: PROJECT, chats: [{ id: CIGARETTE_CHAT, open: false }], removed: [] });
    await expect.poll(async () => (await app.calls("chat_history")).filter((c) => c.args.chatId === CIGARETTE_CHAT).length).toBeGreaterThan(reads);
    await expect(page.locator(".chat-skel")).toHaveCount(0);

    // Another project's files are not this window's.
    const before = (await app.calls("list_chats")).length;
    await app.emit("chats://changed", { project: "/home/dev/other", chats: [{ id: SMALL_CHAT, open: true }], removed: [] });
    await page.waitForTimeout(600);
    expect(await app.calls("list_chats")).toHaveLength(before);
    await expect(small).not.toHaveAttribute("data-elsewhere");
  });

  test("a chat at work here is never read out from under its turn", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await startMainTurn(app, page);
    await app.emit("host://event", delta("Looking at the rifle stock"));
    const reads = (await app.calls("chat_history")).length;
    await app.emit("chats://changed", { project: PROJECT, chats: [{ id: CIGARETTE_CHAT, open: true }], removed: [] });
    await page.waitForTimeout(700);
    expect(await app.calls("chat_history")).toHaveLength(reads);
    await expect(page.locator(`.thread[data-chat="${CIGARETTE_CHAT}"]`)).not.toHaveAttribute("data-elsewhere");
    await expect(read(page).getByText("Looking at the rifle stock")).toBeVisible();
  });
});
