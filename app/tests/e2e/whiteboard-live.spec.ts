// The Whiteboard fed by real chats: `live://work` as the Rust live channel
// (src-tauri/src/live.rs) sent it for chats recorded from a real `joinery chat`
// run (Claude Code on a new project). The recordings are tests/fixtures/
// whiteboard-real-*.jsonl; the hub's output beside them (*.live.json) is written by
// `JOINERY_WRITE_FIXTURES=1 cargo test -p joinery-app live::tests::a_recorded_real_chat`.
// Also: helpers (subagents) and the plan in the focus panel, the right-pane toggle,
// and the chat view's API (focusChat, chatHasLiveWork).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";
import { FRAME, HANDS_CHAT, HEDGE_TX, POOL_TX, scene } from "./whiteboard-scene";

const T0 = Date.parse("2026-11-30T12:00:00Z");
type Ev = Record<string, unknown> & { kind: string; at?: number; work?: string };

/** A recorded chat's board events, their times moved so the chat ends at T0. */
function recorded(name: string): Ev[] {
  const url = new URL(`../fixtures/${name}.live.json`, import.meta.url);
  const events = JSON.parse(readFileSync(fileURLToPath(url), "utf8")) as Ev[];
  const last = Math.max(...events.map((e) => e.at ?? 0));
  return events.map((e) => ({ ...e, at: T0 - (last - (e.at ?? 0)) }));
}

async function openBoard(app: AppDriver, page: Page, opts: Parameters<AppDriver["open"]>[0] = {}) {
  await page.clock.setFixedTime(T0);
  await app.open({ pending: [HEDGE_TX, POOL_TX], ...opts });
  await page.keyboard.press("ControlOrMeta+6");
  await expect(page.locator("main").getByRole("heading", { name: "Whiteboard" })).toBeVisible();
}
const tile = (page: Page, work: string) => page.locator(`main [data-work="${work}"]`);
const tiles = (page: Page) => page.locator("main [data-work]");
const toggle = (page: Page) => page.locator('[data-pane-toggle="right"]');

/** A chat with a plan, a subagent and a lane of its own, as the hub sends them. */
function helpers(t0: number): Ev[] {
  const at = (s: number) => t0 - s * 1000;
  const chat = { id: HANDS_CHAT };
  return [
    { kind: "start", work: "h/hands/turn-1", tool: "claude", chat, target: "Give the yardie proper hands", mode: "steps", turn: true, at: at(95) },
    { kind: "step", work: "h/hands/turn-1", step: "Thinking through your request…", at: at(94) },
    { kind: "todos", chat, items: [{ text: "Find the hand bones", state: "done" }, { text: "Model fingers in Blender", state: "started" }, { text: "Check the rig in Godot", state: "" }], at: at(90) },
    { kind: "step", work: "h/hands/turn-1", step: "Asking a helper: Find the hand bones", at: at(88) },
    { kind: "start", work: "h/hands/sub1", tool: "claude", chat, target: "", mode: "steps", sub: "Find the hand bones", at: at(88) },
    { kind: "step", work: "h/hands/sub1", step: "Reading yard_worker.glb", at: at(80) },
    { kind: "step", work: "h/hands/sub1", step: "Searching the rig for hand_L", at: at(70) },
    { kind: "step", work: "h/hands/sub1", step: "Done", progress: 1, at: at(62) },
    { kind: "ended", work: "h/hands/sub1", at: at(62) },
    { kind: "step", work: "h/hands/turn-1", step: "Modelling the yard worker in Blender: bevel, 2 segments", at: at(60) },
    { kind: "start", work: "h/hands/call-9", tool: "blender", chat, target: "res://art/characters/yard_worker.blend", mode: "steps", at: at(60) },
    { kind: "step", work: "h/hands/call-9", step: "Modelling the yard worker in Blender: bevel, 2 segments", at: at(60) },
    { kind: "frame", work: "h/hands/call-9", image: FRAME("blender-yard-worker-1"), step: "Open yard_worker.blend", at: at(50) },
    { kind: "frame", work: "h/hands/call-9", image: FRAME("blender-yard-worker-2"), step: "Thicken the yardie's fingers", at: at(30) },
    { kind: "start", work: "h/hands/turn-2", tool: "claude", chat, target: "Step 3: Check the rig in Godot", mode: "steps", turn: true, sub: "Step 3: Check the rig in Godot", at: at(40) },
    { kind: "step", work: "h/hands/turn-2", step: "Checking yard_worker.tscn in Godot…", at: at(12) },
  ];
}

test.describe("whiteboard, real chats", () => {
  test("a real chat's work reaches the board as it happens, and lands for review", async ({ app, page }) => {
    await openBoard(app, page);
    const events = recorded("whiteboard-real-todo");
    const starts = events.filter((e) => e.kind === "start");
    const turn = starts.find((e) => e.turn)!.work!;
    const code = starts.find((e) => e.tool === "code")!.work!;
    /** How each tile lands: waiting for you on the change its request named, or just done (the planning turn). */
    const final = (w: string) => (events.filter((e) => e.kind === "done" && e.work === w).at(-1)?.transaction_id ? "review" : "done");
    // Up to the request's start: one tile at once, before any tool call.
    const first = events.findIndex((e) => e.kind === "start");
    await app.emit("live://work", events.slice(0, first + 2));
    await expect(tiles(page)).toHaveCount(1);
    await expect(tile(page, turn)).toHaveAttribute("data-state", "live");
    await expect(tile(page, turn).getByRole("img", { name: "Being made" })).toBeVisible();
    // Up to the first file written: its tile streams the lines.
    const codeAt = events.findIndex((e) => e.kind === "diff" && e.work === code);
    await app.emit("live://work", events.slice(first + 2, codeAt + 1));
    await expect(tile(page, code)).toBeVisible();
    await expect(tile(page, code).locator(".ln").first()).toBeVisible();
    // Its own part done while the request goes on: no spinner, no progress bar.
    const endedAt = events.findIndex((e) => e.kind === "ended" && e.work === code);
    await app.emit("live://work", events.slice(codeAt + 1, endedAt + 1));
    await expect(tile(page, code)).toHaveAttribute("data-state", "done");
    await expect(tile(page, code).getByRole("img", { name: "Being made" })).toHaveCount(0);
    await expect(tile(page, code).getByRole("progressbar")).toHaveCount(0);
    await expect(tile(page, code).getByRole("img", { name: "Done" })).toBeVisible();
    // The rest: every tile lands, waiting for review on the change the chat named.
    await app.emit("live://work", events.slice(endedAt + 1));
    for (const s of starts) await expect(tile(page, s.work!)).toHaveAttribute("data-state", final(s.work!));
    const waiting = starts.filter((s) => final(s.work!) === "review").length;
    expect(waiting).toBe(3);
    await expect(page.locator("main .sub")).toHaveText(`0 being made · ${waiting} waiting for you`);
    // The plan the chat made, each step done, is the focus panel's.
    await tile(page, turn).getByRole("button", { name: /^Focus / }).click();
    const plan = page.locator(`main [data-focus="${turn}"]`).getByRole("group", { name: "Plan" });
    await expect(plan.getByRole("listitem")).toHaveText([/rake\.gd.*done/, /bag\.gd.*done/]);
  });

  test("an older host (no request words, no work field) still gets its tiles", async ({ app, page }) => {
    await openBoard(app, page);
    const events = recorded("whiteboard-real-chat");
    await app.emit("live://work", events);
    const starts = events.filter((e) => e.kind === "start");
    await expect(tiles(page)).toHaveCount(starts.length);
    await expect(tile(page, starts[0].work!)).toContainText("This request");
    await expect(tile(page, starts[1].work!)).toContainText("hello.gd");
    await expect(tile(page, starts[1].work!).locator(".ln")).toHaveCount(4);
  });

  test("helpers sit under their chat; the focus panel lists them and the plan", async ({ app, page }) => {
    await openBoard(app, page);
    await app.emit("live://work", helpers(T0));
    const group = page.locator(`main [data-group="${HANDS_CHAT}"]`);
    await expect(group.locator("[data-work]")).toHaveCount(4);
    const subs = group.locator("[data-helpers]");
    await expect(subs.locator("[data-work]")).toHaveCount(2);
    await expect(subs).toContainText("Helpers");
    await expect(subs.locator('[data-work="h/hands/sub1"]')).toHaveAttribute("data-state", "done");
    // A call shown by its steps becomes a picture when its tool sends one.
    await expect(tile(page, "h/hands/call-9").locator("img:not(.tool-glyph)")).toHaveAttribute("src", FRAME("blender-yard-worker-2"));
    await tile(page, "h/hands/turn-1").getByRole("button", { name: "Focus Give the yardie proper hands" }).click();
    const focus = page.locator('main [data-focus="h/hands/turn-1"]');
    const plan = focus.getByRole("group", { name: "Plan" });
    await expect(plan).toContainText("1 of 3");
    await expect(plan.getByRole("listitem")).toHaveText([/Find the hand bones.*done/, /Model fingers in Blender.*in progress/, /Check the rig in Godot.*to do/]);
    const list = focus.getByRole("group", { name: "Helpers" });
    await expect(list.getByRole("button")).toHaveCount(2);
    await list.getByRole("button", { name: /Find the hand bones/ }).click();
    await expect(page.locator('main [data-focus="h/hands/sub1"]')).toBeVisible();
  });

  test("the right-pane toggle is the Whiteboard's focus panel, and hides where there is no right pane", async ({ app, page }) => {
    await openBoard(app, page);
    // An empty board has no panel: no toggle.
    await expect(toggle(page)).toHaveCount(0);
    await app.emit("live://work", scene(T0));
    await expect(toggle(page)).toBeVisible();
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "false");
    // It opens the focus panel on the newest work being made, and closes it.
    await toggle(page).click();
    await expect(page.locator("main [data-focus]")).toHaveAttribute("data-focus", "h/sound/karaoke");
    await expect(toggle(page)).toHaveAttribute("aria-expanded", "true");
    await toggle(page).click();
    await expect(page.locator("main [data-focus]")).toHaveCount(0);
    // ⌘\ does the same.
    await page.keyboard.press("ControlOrMeta+\\");
    await expect(page.locator("main [data-focus]")).toHaveCount(1);
    await page.keyboard.press("ControlOrMeta+\\");
    await expect(page.locator("main [data-focus]")).toHaveCount(0);
    // Settings has no right pane: no toggle there, and back on the chat it is the right pane's again.
    await page.keyboard.press("ControlOrMeta+,");
    await expect(page.locator("main").getByRole("heading", { name: "Settings" }).first()).toBeVisible();
    await expect(toggle(page)).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+1");
    await expect(toggle(page)).toBeVisible();
    const expanded = await toggle(page).getAttribute("aria-expanded");
    await toggle(page).click();
    await expect(toggle(page)).toHaveAttribute("aria-expanded", expanded === "true" ? "false" : "true");
  });

  test("the chat view's API: chatHasLiveWork and focusChat", async ({ app, page }) => {
    await openBoard(app, page);
    await app.emit("live://work", [...scene(T0), ...helpers(T0)]);
    const api = await page.evaluate(async (chat) => {
      const m = await import("/src/whiteboard/state.svelte.ts");
      return { live: m.chatHasLiveWork(chat), none: m.chatHasLiveWork("no-such-chat") };
    }, HANDS_CHAT);
    expect(api).toEqual({ live: true, none: false });
    await page.keyboard.press("ControlOrMeta+1");
    const focused = await page.evaluate(async (chat) => (await import("/src/whiteboard/state.svelte.ts")).focusChat(chat), HANDS_CHAT);
    expect(focused).toBe(true);
    await expect(page.locator("main").getByRole("button", { name: "Whiteboard", exact: true })).toHaveAttribute("aria-current", "page");
    // The chat's newest live tile of its own (not a helper's).
    await expect(page.locator("main [data-focus]")).toHaveAttribute("data-focus", "h/hands/call-9");
  });
});

// Dark screenshots for the report, not a check: WB_SHOTS=<dir> npx playwright test whiteboard-live.
test.describe("whiteboard shots", () => {
  test.skip(!process.env.WB_SHOTS, "shots run with WB_SHOTS=<dir>");
  const out = (n: string) => `${process.env.WB_SHOTS}/${n}.png`;
  test("shots", async ({ app, page }) => {
    await openBoard(app, page, { theme: "dark" });
    await page.screenshot({ path: out("1-empty-board-no-toggle") });
    const events = recorded("whiteboard-real-todo");
    const code = events.find((e) => e.kind === "start" && e.tool === "code")!.work!;
    const endedAt = events.findIndex((e) => e.kind === "ended" && e.work === code);
    await app.emit("live://work", events.slice(0, endedAt + 1));
    await page.waitForTimeout(600);
    await page.screenshot({ path: out("2-real-chat-live") });
    await app.emit("live://work", events.slice(endedAt + 1));
    await page.waitForTimeout(900);
    await page.screenshot({ path: out("3-real-chat-done-waiting") });
    await tile(page, code).getByRole("button", { name: /^Focus / }).click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: out("4-done-code-tile-focused") });
    await page.keyboard.press("Escape");
    await app.emit("live://work", helpers(T0));
    await expect(tile(page, "h/hands/call-9").locator("img:not(.tool-glyph)")).toHaveJSProperty("complete", true);
    await page.locator('[data-pane-toggle="right"]').click();
    await page.waitForTimeout(400);
    await tile(page, "h/hands/turn-1").getByRole("button", { name: /^Focus / }).click();
    await page.waitForTimeout(700);
    await page.screenshot({ path: out("5-focus-plan-and-helpers") });
    await page.locator('[data-pane-toggle="right"]').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: out("6-toggle-closed-focus") });
    await page.keyboard.press("ControlOrMeta+,");
    await page.waitForTimeout(400);
    await page.screenshot({ path: out("7-settings-no-toggle") });
  });
});
