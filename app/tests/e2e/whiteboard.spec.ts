// The Whiteboard (src/whiteboard): live work across chats and tools on a free
// canvas, fed by `live://work` (src-tauri/src/live.rs). Events are sent the way
// the Rust live channel sends them, with yard-day's real saved frames.
import { expect, test, type AppDriver } from "./mock";
import type { Page } from "@playwright/test";
import { FRAME, HANDS_CHAT, HEDGE_TX, POOL_TX, scene } from "./whiteboard-scene";

const T0 = Date.parse("2026-11-30T12:00:00Z");

async function openBoard(app: AppDriver, page: Page, opts: Parameters<AppDriver["open"]>[0] = {}, events = scene(T0)) {
  await page.clock.setFixedTime(T0);
  await app.open({ pending: [HEDGE_TX, POOL_TX], ...opts });
  await page.keyboard.press("ControlOrMeta+6");
  await expect(page.locator("main").getByRole("heading", { name: "Whiteboard" })).toBeVisible();
  if (events.length) await app.emit("live://work", events);
}
const tile = (page: Page, work: string) => page.locator(`main [data-work="${work}"]`);
const canvas = (page: Page) => page.locator("main .canvas");
const zoomOf = async (page: Page) => Number(await canvas(page).getAttribute("data-zoom"));
const panOf = async (page: Page) => (await canvas(page).getAttribute("data-pan"))!.split(",").map(Number);
async function seen(app: AppDriver): Promise<string[][]> {
  return (await app.calls("live_visibility")).map((c) => (c.args.works as string[]).slice().sort());
}

test.describe("whiteboard", () => {
  test("a permanent tab on ⌘6, empty until work starts", async ({ app, page }) => {
    await app.open();
    const main = page.locator("main");
    await main.getByRole("button", { name: "Whiteboard", exact: true }).click();
    await expect(main.getByRole("button", { name: "Whiteboard", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(main.getByText("Nothing being made right now")).toBeVisible();
    // The empty state's one action: back to the chat.
    await main.getByRole("button", { name: "Ask Journeyman for the next thing" }).click();
    await expect(main.getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+6");
    await expect(main.getByRole("button", { name: "Whiteboard", exact: true })).toHaveAttribute("aria-current", "page");
    // The demo feed is never on by default.
    await expect(main.locator("[data-work]")).toHaveCount(0);
  });

  test("tiles appear, update and settle", async ({ app, page }) => {
    await openBoard(app, page);
    const worker = tile(page, "h/chat/worker");
    await expect(worker).toBeVisible();
    await expect(worker.locator("img:not(.tool-glyph)")).toHaveAttribute("src", FRAME("blender-yard-worker-2"));
    await expect(worker).toContainText("yard_worker.glb");
    await expect(worker).toContainText("Dome the tips so they read as skin");
    await expect(worker.getByRole("img", { name: "Being made" })).toBeVisible();
    await expect(page.locator("main .sub")).toHaveText("3 being made · 2 waiting for you");
    // The code tile shows the lines written so far; the sound tile its waveform.
    await expect(tile(page, "h/chat/meter").locator(".ln")).toHaveCount(5);
    await expect(tile(page, "h/sound/karaoke").getByRole("img", { name: /Waveform/ })).toBeVisible();

    // A new frame: the newest wins.
    await app.emit("live://work", [{ kind: "frame", work: "h/chat/worker", image: FRAME("blender-yard-worker-3"), step: "Fingers stay joined to the palm", at: T0 }]);
    await expect(worker.locator("img:not(.tool-glyph)")).toHaveAttribute("src", FRAME("blender-yard-worker-3"));
    await expect(worker).toContainText("Fingers stay joined to the palm");
    // More lines stream into the code tile.
    await app.emit("live://work", [{ kind: "diff", work: "h/chat/meter", lines: ["var _watched: Array[Node] = []"], at: T0 }]);
    await expect(tile(page, "h/chat/meter").locator(".ln")).toHaveCount(6);

    // Done: it settles, waiting for review, with Accept, Discard and Diff.
    await app.emit("live://work", [{ kind: "done", work: "h/chat/worker", transaction_id: HEDGE_TX, at: T0 }]);
    await expect(worker).toHaveAttribute("data-state", "review");
    await expect(worker.getByText("Done · waiting for you")).toBeVisible();
    await expect(worker.getByRole("img", { name: "Being made" })).toHaveCount(0);
    await expect(worker.getByRole("group", { name: /^Review / }).getByRole("button", { name: "Accept" })).toBeVisible();
    // A failed piece of work says so.
    await app.emit("live://work", [{ kind: "failed", work: "h/chat/meter", message: "Blender closed before the export finished", at: T0 }]);
    await expect(tile(page, "h/chat/meter")).toHaveAttribute("data-state", "failed");
    await expect(tile(page, "h/chat/meter")).toContainText("Blender closed before the export finished");
  });

  test("tries that keep failing fold into one tile; one that goes through clears them", async ({ app, page }) => {
    await openBoard(app, page, {}, []);
    const start = (n: number) => ({ kind: "start", work: `h/c/try${n}`, tool: "blender", chat: { id: "c", title: "Worker", agent: "claude" }, target: "art/sources/yard_worker.blend", mode: "steps", at: T0 + n });
    const fail = (n: number, message: string) => ({ kind: "failed", work: `h/c/try${n}`, message, at: T0 + n });
    await app.emit("live://work", [start(1), fail(1, "AttributeError: 'Action' object has no attribute 'fcurves'")]);
    await app.emit("live://work", [start(2), fail(2, "RuntimeError: ANALYSIS_ONLY_NO_SAVE")]);
    await app.emit("live://work", [start(3), fail(3, "RuntimeError: ANALYSIS_ONLY_NO_SAVE")]);
    // One red tile, the newest error, with the count.
    await expect(page.locator('main [data-state="failed"]')).toHaveCount(1);
    await expect(tile(page, "h/c/try3")).toContainText("ANALYSIS_ONLY_NO_SAVE");
    await expect(tile(page, "h/c/try3").getByTestId("work-tries")).toHaveText("3×");
    // Another file's failure stays its own tile.
    await app.emit("live://work", [{ ...start(4), target: "art/sources/hedge.blend" }, fail(4, "boom")]);
    await expect(page.locator('main [data-state="failed"]')).toHaveCount(2);
    // A try of the same thing that goes through: the failed tries before it leave.
    await app.emit("live://work", [start(5), { kind: "ended", work: "h/c/try5", at: T0 + 5 }]);
    await expect(tile(page, "h/c/try3")).toHaveCount(0);
    await expect(page.locator('main [data-state="failed"]')).toHaveCount(1);
  });

  test("finished work with nothing to see is a compact row; repeats of it fold into one", async ({ app, page }) => {
    await openBoard(app, page, {}, []);
    const chat = { id: "c", title: "Hands", agent: "claude" };
    const run = (id: string, n: number, tool: string, target: string, mode: string, step: string, extra: object[] = []) => [
      { kind: "start", work: id, tool, chat, target, mode, at: T0 + n },
      { kind: "step", work: id, step, at: T0 + n },
      ...extra,
      { kind: "ended", work: id, at: T0 + n + 1 },
    ];
    await app.emit("live://work", [
      ...run("h/c/eval1", 1, "godot", "", "steps", "Game eval in Godot"),
      ...run("h/c/grip1", 3, "code", "game/test_hand_grips.gd", "diff", "Editing test_hand_grips.gd"),
      ...run("h/c/eval2", 5, "godot", "", "steps", "Game eval in Godot"),
      ...run("h/c/run", 7, "godot", "", "steps", "Run project in Godot"),
      ...run("h/c/grip2", 9, "code", "game/test_hand_grips.gd", "diff", "Editing test_hand_grips.gd", [{ kind: "diff", work: "h/c/grip2", lines: ["var grip = 1"], at: T0 + 9 }]),
    ]);
    // Two evals: one row, counted. The run is its own row, saying what it did.
    await expect(tile(page, "h/c/eval1")).toHaveCount(0);
    await expect(tile(page, "h/c/eval2")).toHaveClass(/compact/);
    await expect(tile(page, "h/c/eval2").getByTestId("work-times")).toHaveText("×2");
    await expect(tile(page, "h/c/eval2")).toContainText("Game eval in Godot");
    await expect(tile(page, "h/c/run")).toHaveClass(/compact/);
    await expect(tile(page, "h/c/run").getByTestId("work-times")).toHaveCount(0);
    // The file edited twice: one tile, the newest, with its lines in full size.
    await expect(tile(page, "h/c/grip1")).toHaveCount(0);
    await expect(tile(page, "h/c/grip2")).not.toHaveClass(/compact/);
    await expect(tile(page, "h/c/grip2").getByTestId("work-times")).toHaveText("×2");
    await expect(tile(page, "h/c/grip2")).toContainText("var grip = 1");
    if (process.env.BOARD_SHOT) await page.locator('main [data-group="c"]').screenshot({ path: process.env.BOARD_SHOT });

    // Focused, the file is the view: its text, the line it wrote marked.
    await page.evaluate(() => ((window as unknown as { __disk: Record<string, string> }).__disk = { "game/test_hand_grips.gd": "extends Node\nvar grip = 1\nfunc _ready() -> void:\n\tpass" }));
    await tile(page, "h/c/grip2").getByRole("button", { name: "Focus test_hand_grips.gd" }).click();
    const focus = page.locator('main [data-focus="h/c/grip2"]');
    await expect(focus.getByTestId("work-code")).toContainText("func _ready()");
    await expect(focus.locator(".ln.add")).toHaveText(/var grip = 1/);
    await expect(focus.getByRole("button", { name: "Open in Files" })).toBeVisible();
    if (process.env.FOCUS_SHOT) await focus.screenshot({ path: process.env.FOCUS_SHOT });
    // Work with only steps has no empty picture above them.
    await tile(page, "h/c/run").getByRole("button", { name: "Focus Godot" }).dispatchEvent("click");
    await expect(page.locator('main [data-focus="h/c/run"]')).toBeVisible();
    await expect(page.locator('main [data-focus="h/c/run"] .big')).toHaveCount(0);
  });

  test("a code file's focus shows its change as a diff", async ({ app, page }) => {
    const text = { rows: [{ k: "c", o: 1, n: 1, s: "extends Node" }, { k: "d", o: 2, s: "var grip = 1" }, { k: "a", n: 2, s: "var grip = 2" }], hunks: [[0, 3]], added: 1, removed: 1 };
    await openBoard(app, page, { diffs: { byPath: { "game/hold_pose.gd": { path: "game/hold_pose.gd", change: "modified", kind: "text", state: "accepted", pending: false, before: null, after: null, text, note: "" } } } } as Parameters<AppDriver["open"]>[0], []);
    const chat = { id: "c", title: "Hands", agent: "claude" };
    await app.emit("live://work", [
      { kind: "start", work: "h/c/pose", tool: "code", chat, target: "game/hold_pose.gd", mode: "diff", at: T0 },
      { kind: "step", work: "h/c/pose", step: "Editing hold_pose.gd", at: T0 },
      { kind: "done", work: "h/c/pose", transaction_id: "0000feed", at: T0 + 1 },
      { kind: "decided", work: "h/c/pose", accepted: true, at: T0 + 2 },
    ]);
    // No lines came on the channel: a compact row, even once accepted.
    await expect(tile(page, "h/c/pose")).toHaveClass(/compact/);
    await tile(page, "h/c/pose").getByRole("button", { name: "Focus hold_pose.gd" }).click();
    const d = page.locator('main [data-focus="h/c/pose"]').getByTestId("work-diff");
    await expect(d).toContainText("var grip = 2");
    await expect(d).toContainText("var grip = 1");
    await expect(d.getByLabel("1 added, 1 removed")).toBeVisible();
    if (process.env.FOCUS_SHOT) await page.locator('main [data-focus="h/c/pose"]').screenshot({ path: process.env.FOCUS_SHOT });
  });

  test("focus: a bigger view, the step log, Esc leaves", async ({ app, page }) => {
    await openBoard(app, page);
    await tile(page, "h/chat/worker").getByRole("button", { name: "Focus yard_worker.glb" }).click();
    const focus = page.locator('main [data-focus="h/chat/worker"]');
    await expect(focus).toBeVisible();
    await expect(tile(page, "h/chat/worker").getByRole("button", { name: "Focus yard_worker.glb" })).toHaveAttribute("aria-pressed", "true");
    await expect(focus.getByRole("listitem")).toHaveText([/Started/, /Open yard_worker\.blend/, /Thicken the yardie's fingers/, /Dome the tips/]);
    await expect(focus).toContainText("res://art/characters/yard_worker.glb");
    // Another tile takes the focus.
    // (The focus panel may cover it: a tile takes a click wherever it is.)
    await tile(page, "h/hedge/hedge").getByRole("button", { name: "Focus hedge.glb" }).dispatchEvent("click");
    await expect(page.locator('main [data-focus="h/hedge/hedge"]')).toBeVisible();
    await expect(focus).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.locator("main [data-focus]")).toHaveCount(0);
    await tile(page, "h/chat/worker").getByRole("button", { name: "Focus yard_worker.glb" }).click();
    await focus.getByRole("button", { name: "Close" }).click();
    await expect(page.locator("main [data-focus]")).toHaveCount(0);
  });

  test("grouping by chat or tool, and filters", async ({ app, page }) => {
    await openBoard(app, page);
    const main = page.locator("main");
    await expect(main.locator("section[data-group]")).toHaveCount(3);
    await expect(main.locator(`section[data-group="${HANDS_CHAT}"] [data-work]`)).toHaveCount(2);
    await main.getByRole("radiogroup", { name: "Group by" }).getByRole("radio", { name: "Tool" }).click();
    await expect(main.locator("section[data-group]")).toHaveCount(4);
    await expect(main.locator('section[data-group="blender"] [data-work]')).toHaveCount(2);
    await expect(main.locator('section[data-group="blender"]')).toHaveAttribute("aria-label", "Blender");

    // Hide a tool: its tiles leave the board.
    await main.getByRole("group", { name: "Tools shown" }).getByRole("button", { name: "Blender" }).click();
    await expect(tile(page, "h/chat/worker")).toHaveCount(0);
    await expect(tile(page, "h/hedge/hedge")).toHaveCount(0);
    await expect(main.getByRole("group", { name: "Tools shown" }).getByRole("button", { name: "Blender" })).toHaveAttribute("aria-pressed", "false");
    // Only waiting work.
    await main.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Waiting" }).click();
    await expect(main.locator("[data-work]")).toHaveCount(1);
    await expect(tile(page, "h/hedge/pool")).toBeVisible();
    // Only live work, with Blender hidden: the code and the sound.
    await main.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name: "Live" }).click();
    await expect(main.locator("[data-work]")).toHaveCount(2);
    await main.getByRole("group", { name: "Tools shown" }).getByRole("button", { name: "Code" }).click();
    await main.getByRole("group", { name: "Tools shown" }).getByRole("button", { name: "SuperCollider" }).click();
    await expect(main.getByText("Nothing matches the filter")).toBeVisible();
    await main.getByRole("button", { name: "Show everything" }).click();
    await expect(main.locator("[data-work]")).toHaveCount(5);
  });

  test("pan, zoom and the minimap", async ({ app, page }) => {
    await openBoard(app, page);
    const main = page.locator("main");
    const z0 = await zoomOf(page);
    await main.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(() => zoomOf(page)).toBeCloseTo(z0 * 1.25, 2);
    await page.keyboard.press("ControlOrMeta+Equal");
    await expect.poll(() => zoomOf(page)).toBeCloseTo(z0 * 1.25 * 1.25, 2);
    await page.keyboard.press("ControlOrMeta+Minus");
    await expect.poll(() => zoomOf(page)).toBeCloseTo(z0 * 1.25, 2);
    await main.getByRole("button", { name: "Zoom out" }).click();
    await expect.poll(() => zoomOf(page)).toBeCloseTo(z0, 2);
    await expect(main.locator(".pct")).toHaveText(`${Math.round(z0 * 100)}%`);

    // Drag the background.
    const box = (await canvas(page).boundingBox())!;
    const [x0, y0] = await panOf(page);
    await page.mouse.move(box.x + box.width - 300, box.y + 20);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width - 380, box.y + 60, { steps: 4 });
    await page.mouse.up();
    await expect.poll(() => panOf(page)).toEqual([x0 - 80, y0 + 40]);
    // Scroll pans; a pinch (Ctrl + wheel) zooms around the pointer.
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 100);
    await expect.poll(() => panOf(page)).toEqual([x0 - 80, y0 - 60]);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -50);
    await page.keyboard.up("Control");
    await expect.poll(() => zoomOf(page)).toBeGreaterThan(z0 * 1.4);
    // ⌘0 fits everything again.
    await page.keyboard.press("ControlOrMeta+0");
    await expect.poll(() => zoomOf(page)).toBeCloseTo(z0, 2);

    // The minimap: click or drag moves the board there; the arrow keys too.
    const mini = main.getByRole("slider", { name: /Minimap/ });
    await expect(mini).toBeVisible();
    await main.getByRole("button", { name: "Zoom in" }).click();
    await main.getByRole("button", { name: "Zoom in" }).click();
    const before = await panOf(page);
    const m = (await mini.boundingBox())!;
    await page.mouse.click(m.x + m.width - 12, m.y + m.height - 12);
    await expect.poll(() => panOf(page)).not.toEqual(before);
    const [cx] = await panOf(page);
    await mini.focus();
    await page.keyboard.press("ArrowRight");
    await expect.poll(async () => (await panOf(page))[0]).toBeLessThan(cx);
    await expect(mini).toHaveAttribute("aria-valuetext", /of 5 tiles in view/);
  });

  test("the replay scrubber steps through the saved frames", async ({ app, page }) => {
    await openBoard(app, page);
    await tile(page, "h/hedge/pool").getByRole("button", { name: /^Focus pool_shell_tile_albedo/ }).click();
    const focus = page.locator('main [data-focus="h/hedge/pool"]');
    const scrub = focus.getByRole("slider", { name: "How it was made" });
    await expect(scrub).toHaveValue("1");
    await expect(focus.locator(".big img")).toHaveAttribute("src", FRAME("krita-pool-tile-2"));
    await scrub.fill("0");
    await expect(focus.getByText("Replay · frame 1 of 2")).toBeVisible();
    await expect(focus.locator(".big img")).toHaveAttribute("src", FRAME("krita-pool-tile-1"));
    await expect(focus.locator(".now-step")).toHaveText("fill TileBase");
    await expect(scrub).toHaveAttribute("aria-valuetext", "Frame 1 of 2: fill TileBase");
    await focus.getByRole("button", { name: "Last" }).click();
    await expect(focus.getByText(/Replay ·/)).toHaveCount(0);
    await expect(focus.locator(".big img")).toHaveAttribute("src", FRAME("krita-pool-tile-2"));
    // With Reduce motion the replay doesn't play by itself (ADR 0096).
    await expect(focus.getByRole("button", { name: "Replay how it was made" })).toHaveCount(0);
  });

  test("the replay plays at two frames a second", async ({ app, page }) => {
    await openBoard(app, page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await tile(page, "h/chat/worker").getByRole("button", { name: "Focus yard_worker.glb" }).click();
    const focus = page.locator('main [data-focus="h/chat/worker"]');
    await focus.getByRole("button", { name: "Replay how it was made" }).click();
    await expect(focus.getByText("Replay · frame 1 of 2")).toBeVisible();
    await expect(focus.getByText("Replay · frame 2 of 2")).toBeVisible({ timeout: 2000 });
    await expect(focus.getByRole("button", { name: "Replay how it was made" })).toBeVisible();
  });

  test("Accept and Discard on a done tile decide the change", async ({ app, page }) => {
    await openBoard(app, page);
    const hedge = tile(page, "h/hedge/hedge");
    await hedge.getByRole("group", { name: /^Review / }).getByRole("button", { name: "Accept" }).click();
    await expect.poll(async () => (await app.calls("decide")).map((c) => c.args), { timeout: 9000 }).toContainEqual(expect.objectContaining({ transactionId: HEDGE_TX, accept: true }));
    await expect(hedge).toHaveAttribute("data-state", "accepted");
    await expect(hedge.getByRole("group", { name: /^Review / })).toHaveCount(0);

    const pool = tile(page, "h/hedge/pool");
    await pool.getByRole("group", { name: /^Review / }).getByRole("button", { name: "Discard" }).click();
    // Discarded at once on the board; sent once the Undo window has passed.
    await expect(pool).toHaveAttribute("data-state", "discarded");
    await expect.poll(async () => (await app.calls("decide")).map((c) => c.args), { timeout: 9000 }).toContainEqual(expect.objectContaining({ transactionId: POOL_TX, accept: false }));
  });

  test("Diff opens the change's files", async ({ app, page }) => {
    await openBoard(app, page, { answers: { change_files: { files: [], summary: {} } } });
    await tile(page, "h/hedge/hedge").getByRole("button", { name: "Show changes" }).click();
    await expect.poll(async () => (await app.calls("change_files")).length).toBeGreaterThan(0);
  });

  test("Go to chat opens the work's chat", async ({ app, page }) => {
    await openBoard(app, page);
    await tile(page, "h/chat/worker").getByRole("button", { name: "Focus yard_worker.glb" }).click();
    await page.locator('main [data-focus="h/chat/worker"]').getByRole("button", { name: "Go to chat" }).click();
    await expect(page.locator("main").getByRole("button", { name: "Chat", exact: true })).toHaveAttribute("aria-current", "page");
    await expect.poll(async () => (await app.calls("chat_history")).map((c) => c.args.chatId)).toContain(HANDS_CHAT);
  });

  test("only tiles in sight are reported, so hidden tiles get no frames", async ({ app, page }) => {
    await openBoard(app, page);
    const all = ["h/chat/meter", "h/chat/worker", "h/hedge/hedge", "h/hedge/pool", "h/sound/karaoke"];
    await expect.poll(async () => (await seen(app)).at(-1)).toEqual(all);
    // Zoomed in on one corner: fewer tiles in sight.
    // (Fitting keeps clear of the zoom bar and minimap, so it starts smaller: zoom in to the limit.)
    const zin = page.locator("main").getByRole("button", { name: "Zoom in" });
    for (let i = 0; i < 8 && !(await zin.isDisabled()); i++) await zin.click();
    await expect.poll(async () => (await seen(app)).at(-1)?.length ?? 0).toBeLessThan(all.length);
    await page.keyboard.press("ControlOrMeta+0");
    await expect.poll(async () => (await seen(app)).at(-1)).toEqual(all);
    // A filtered-out tool's tiles are out of sight.
    await page.locator("main").getByRole("group", { name: "Tools shown" }).getByRole("button", { name: "Blender" }).click();
    await expect.poll(async () => (await seen(app)).at(-1)).toEqual(["h/chat/meter", "h/hedge/pool", "h/sound/karaoke"]);
    await page.locator("main").getByRole("group", { name: "Tools shown" }).getByRole("button", { name: "Blender" }).click();
    // Leaving the view: nothing is in sight.
    await page.keyboard.press("ControlOrMeta+1");
    await expect.poll(async () => (await seen(app)).at(-1)).toEqual([]);
  });

  test("motion: tiles pulse and settle, and none of it with Reduce motion", async ({ app, page }) => {
    await openBoard(app, page);
    await page.emulateMedia({ reducedMotion: "no-preference" });
    const worker = tile(page, "h/chat/worker");
    await app.emit("live://work", [{ kind: "frame", work: "h/chat/worker", image: FRAME("blender-yard-worker-3"), step: "s", at: T0 }]);
    await expect(worker.locator(".pulse")).toBeAttached();
    expect(await worker.locator(".pulse").evaluate((el) => getComputedStyle(el).animationName)).toMatch(/pulse/);
    expect(await worker.locator(".pulse").evaluate((el) => getComputedStyle(el).display)).not.toBe("none");
    await app.emit("live://work", [{ kind: "done", work: "h/chat/worker", transaction_id: HEDGE_TX, at: T0 }]);
    expect(await worker.evaluate((el) => getComputedStyle(el).animationName)).toMatch(/settle/);

    await page.emulateMedia({ reducedMotion: "reduce" });
    await app.emit("live://work", [{ kind: "frame", work: "h/sound/karaoke", image: FRAME("blender-house-1"), step: "s", at: T0 }]);
    expect(await tile(page, "h/hedge/pool").evaluate((el) => getComputedStyle(el).animationName)).toBe("none");
    const pulse = tile(page, "h/chat/meter");
    await app.emit("live://work", [{ kind: "diff", work: "h/chat/meter", lines: ["x"], at: T0 }]);
    expect(await pulse.locator(".pulse").evaluate((el) => getComputedStyle(el).display)).toBe("none");
    // Settings → Reduce motion does the same.
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await page.evaluate(() => document.documentElement.setAttribute("data-reduce-motion", ""));
    await app.emit("live://work", [{ kind: "diff", work: "h/chat/meter", lines: ["y"], at: T0 }]);
    expect(await pulse.locator(".pulse").evaluate((el) => getComputedStyle(el).display)).toBe("none");
  });

  test("⌘K starts the demo feed, made of yard-day's real frames", async ({ app, page }) => {
    await app.open({ pending: [HEDGE_TX, POOL_TX] });
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").locator("input").fill("Whiteboard: demo feed");
    await page.keyboard.press("Enter");
    const main = page.locator("main");
    await expect(main.getByRole("button", { name: "Whiteboard", exact: true })).toHaveAttribute("aria-current", "page");
    await expect(main.locator('[data-work="worker"] img:not(.tool-glyph)')).toHaveAttribute("src", /blender-yard-worker-\d\.png/);
    await expect(main.locator("[data-work]")).toHaveCount(10);
    // Once on, the command leaves the palette.
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("dialog").locator("input").fill("Whiteboard: demo feed");
    await expect(page.getByRole("dialog").locator(".cmdk-item", { hasText: "Whiteboard: demo feed" })).toHaveCount(0);
  });
});

for (const theme of ["dark", "light"] as const) {
  test(`whiteboard looks right, ${theme}`, async ({ app, page }) => {
    await openBoard(app, page, { theme });
    await expect(tile(page, "h/hedge/pool").locator("img:not(.tool-glyph)")).toHaveJSProperty("complete", true);
    await expect(tile(page, "h/chat/worker").locator("img:not(.tool-glyph)")).toHaveJSProperty("complete", true);
    await page.waitForTimeout(300);
    await expect(page.locator("main")).toHaveScreenshot(`whiteboard-${theme}.png`);
    await tile(page, "h/hedge/pool").getByRole("button", { name: /^Focus pool_shell/ }).click();
    await expect(page.locator('main [data-focus="h/hedge/pool"] .big img')).toHaveJSProperty("complete", true);
    await page.waitForTimeout(400);
    await expect(page.locator("main")).toHaveScreenshot(`whiteboard-focused-${theme}.png`);
  });
}

test("a long replayed step wraps under the scrub bar, above the chat row", async ({ app, page }) => {
  await page.setViewportSize({ width: 1200, height: 640 });
  const step = "Full beard to R31 on the R38 worker face: faceted (collapse-decimated to 35 %, flat shaded), flat brown fill (strand streaks cut to 30 %), every vertex >= 2 mm off the face; pivot bottom-centre; worker_origin re-measured (Godot axes).";
  await openBoard(app, page, {}, [
    { kind: "start", work: "x", tool: "blender", chat: { id: HANDS_CHAT }, target: "res://art/characters/yard_worker.glb", mode: "frame", at: T0 - 40000 },
    ...Array.from({ length: 8 }, (_, i) => ({ kind: "frame", work: "x", image: FRAME(`blender-yard-worker-${1 + (i % 3)}`), step: i === 6 ? step : `Step ${i}`, at: T0 - 30000 + i * 1000 })),
    { kind: "ended", work: "x", at: T0 - 1000 },
  ]);
  await page.locator('main [data-work="x"] .hit').click();
  await page.locator(".focus .scrub input").focus();
  await page.keyboard.press("ArrowLeft");
  const focus = page.locator(".focus");
  await expect(focus.locator(".now-step")).toHaveText(step);
  const [scrub, text, who] = await Promise.all([".scrub", ".now-step", ".who"].map(async (s) => (await focus.locator(s).boundingBox())!));
  expect(text.y).toBeGreaterThanOrEqual(scrub.y + scrub.height - 1);
  expect(text.height).toBeGreaterThan(60);
  expect(who.y).toBeGreaterThanOrEqual(text.y + text.height - 1);
});

test("a finished model turns and zooms in 3D in the focus panel, which can widen", async ({ app, page }) => {
  const CUBE_TX = { id: "0123456789abcdef0123456789abcdef", state: "review", summary: "A cube", created: 1795477948, tools: ["blender"], file_count: 1, files: [{ path: "art/props/cube.glb", change: "modified" }] };
  await openBoard(app, page, { pending: [], previewFiles: true, answers: { list_transactions: { transactions: [CUBE_TX] }, change_sides: { original: [], stage: ["art/props/cube.glb"] }, model_thumb: "/home/dev/.cache/joinery/thumbs/render-after.png" } }, [
    { kind: "start", work: "m", tool: "blender", chat: { id: HANDS_CHAT }, target: "res://art/props/cube.glb", mode: "frame", at: T0 - 20000 },
    { kind: "frame", work: "m", image: FRAME("blender-house-1"), step: "Bevel the edges", at: T0 - 10000 },
    { kind: "done", work: "m", transaction_id: CUBE_TX.id, at: T0 - 1000 },
  ]);
  await tile(page, "m").locator(".hit").click();
  const focus = page.locator(".focus");
  // Done: the model shows in 3D first, to turn.
  const view = focus.locator('[data-testid="model-orbit"] .view');
  await expect(view).toHaveAttribute("data-loaded", "true", { timeout: 15_000 });
  const fitted = await view.getAttribute("data-camera");
  const box = (await view.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 80, box.y + box.height / 2 + 20, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => view.getAttribute("data-camera")).not.toBe(fitted);
  // Picture goes back to the frames and their replay.
  await focus.getByRole("radio", { name: "Picture" }).click();
  await expect(focus.locator(".big .lf img")).toBeVisible();
  await expect(focus.locator(".scrub")).toHaveCount(0); // one frame: nothing to replay
  await focus.getByRole("radio", { name: "3D" }).click();
  await expect(focus.locator('[data-testid="model-orbit"]')).toBeVisible();
  // Wider, to look closer.
  const narrow = (await focus.boundingBox())!.width;
  await focus.getByRole("button", { name: "Wider" }).click();
  await expect.poll(async () => (await focus.boundingBox())!.width).toBeGreaterThan(narrow + 200);
  await page.waitForTimeout(400);
  await focus.screenshot({ path: process.env.SHOT ?? "test-results/focus-3d.png" });
});

test("a tool call with no file of its own is named by its tool, once", async ({ app, page }) => {
  await openBoard(app, page, {}, [{ kind: "start", work: "g", tool: "blender", chat: { id: HANDS_CHAT }, target: "", mode: "steps", at: T0 - 5000 }]);
  await expect(tile(page, "g").locator(".name")).toHaveText("Blender");
  await expect(tile(page, "g").locator(".tbadge")).toHaveCount(0);
  await tile(page, "g").locator(".hit").click();
  await expect(page.locator(".focus .ttl")).toHaveText("Blender");
  await expect(page.locator(".focus .fh .sub")).toHaveCount(0);
});
