import { CIGARETTE_CHAT, CIGARETTE_TX, PROJECT, expect, test } from "./mock";

// Three real changes, shown as waiting for review (newest first: A, B, then the cigarette one).
const A = "bfd855c8252849949d21f3e5bf8bb084";
const B = "98bd3dd2f9e44ab69046ac8392bda8ec";
const PENDING = [A, B, CIGARETTE_TX];

test.describe("review", () => {
  test("lists every pending change with what was asked", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await expect(page.getByRole("heading", { name: "3 waiting for you" })).toBeVisible();
    const cards = page.locator("main .fitem [data-card]");
    await expect(cards).toHaveCount(3 + 8); // pending, then recently decided
    await expect(cards.nth(0)).toHaveAttribute("data-card", A);
    // The request a change came from, read from its chat's record.
    await expect(page.locator(".fitem", { has: page.locator(`[data-card="${CIGARETTE_TX}"]`) }).locator(".ask")).toContainText("smoking cigarettes boosts movement");
    // The tab bar counts them.
    await expect(page.locator(".segnav button", { hasText: "Review" })).toContainText("3");
  });

  test("j/k move the selection; a accepts the selected change", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await expect(page.locator(`main [data-card="${A}"]`)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("j");
    await expect(page.locator(`main [data-card="${B}"]`)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("j");
    await page.keyboard.press("k");
    await expect(page.locator(`main [data-card="${B}"]`)).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("a");
    await expect(page.locator(".toast", { hasText: "Accepted" })).toBeVisible();
    await expect.poll(async () => (await app.calls("decide")).length).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: B, accept: true });
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
  });

  test("d discards optimistically; z within the window calls it off", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.keyboard.press("d");
    await expect(page.locator(".toast", { hasText: "Discarded" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "2 waiting for you" })).toBeVisible();
    await page.keyboard.press("z");
    await expect(page.locator(".toast", { hasText: "Discard undone" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "3 waiting for you" })).toBeVisible();
    await page.waitForTimeout(4600);
    expect(await app.calls("decide")).toHaveLength(0);
    expect(await app.calls("revert_change")).toHaveLength(0);
  });

  test("a discard is sent once its Undo window has passed", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.keyboard.press("d");
    expect(await app.calls("decide")).toHaveLength(0);
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: A, accept: false });
  });

  test("z after an accept reverts that change", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.keyboard.press("a");
    await expect(page.locator(".toast", { hasText: "Accepted" })).toBeVisible();
    await expect.poll(async () => (await app.calls("decide")).length).toBe(1);
    await page.keyboard.press("z");
    await expect.poll(async () => (await app.calls("revert_change")).length).toBe(1);
    expect((await app.calls("revert_change"))[0].args).toEqual({ project: PROJECT, transactionId: A });
    await expect(page.locator(".toast", { hasText: "Reverted" })).toBeVisible();
  });

  test("the toast's Undo reverts too", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING });
    await page.locator(`main [data-card="${A}"]`).getByRole("button", { name: "Accept" }).click();
    await expect.poll(async () => (await app.calls("decide")).length).toBe(1);
    await page.locator(".toast").getByRole("button", { name: /Undo/ }).click();
    await expect.poll(async () => (await app.calls("revert_change")).length).toBe(1);
  });

  test("a decision that fails says why", async ({ app, page }) => {
    await app.open({ view: "review", pending: PENDING, fail: { decide: "The change's files moved since it was staged." } });
    await page.keyboard.press("a");
    await expect(page.locator(".toast", { hasText: "files moved since it was staged" })).toBeVisible();
    // The change comes back to the queue.
    await expect(page.getByRole("heading", { name: "3 waiting for you" })).toBeVisible();
  });

  test("nothing pending: nothing waiting", async ({ app, page }) => {
    await app.open({ view: "review" });
    await expect(page.getByRole("heading", { name: "Nothing waiting" })).toBeVisible();
    await expect(page.getByText("Recently decided")).toBeVisible();
  });

  test("keys do nothing while typing", async ({ app, page }) => {
    await app.open({ view: "chat", chat: CIGARETTE_CHAT, pending: PENDING });
    await page.getByLabel("Message").fill("a d z j");
    expect(await app.calls("decide")).toHaveLength(0);
  });
});

test.describe("inspector", () => {
  test("Change, Files and Tools tabs show the selected change", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const insp = page.getByRole("complementary", { name: "Inspector" });
    await expect(insp.getByRole("heading", { level: 2 })).toContainText("Cigarette needs lighting");
    await expect(insp.getByText("You asked")).toBeVisible();
    await expect(insp.locator(".check", { hasText: "Not as asked" })).toContainText("Rifle steel is mid grey");
    await expect(insp.locator(".check", { hasText: "Reviewer" })).toContainText("ran out of time");
    await insp.getByRole("tab", { name: /Files/ }).click();
    await expect(insp.getByRole("tab", { name: /Files/ })).toHaveAttribute("aria-selected", "true");
    await expect(insp.locator(".file", { hasText: "cigarette.glb" }).first()).toContainText("Changed");
    await expect(insp.locator(".file", { hasText: "rifle_casing.glb" }).first()).toContainText("Added");
    await insp.getByRole("tab", { name: /Tools/ }).click();
    for (const tool of ["Blender", "SuperCollider", "Godot"]) await expect(insp.locator(".trow", { hasText: tool })).toBeVisible();
    await expect(insp.locator(".verdict")).toHaveText("Accepted");
    await expect(insp.locator(".verdict")).toHaveAttribute("title", /files are in the project/);
  });

  test("a pending change gets Accept and Discard in the inspector", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
    const insp = page.getByRole("complementary", { name: "Inspector" });
    await insp.getByRole("button", { name: /Discard/ }).click();
    await expect(insp.locator(".verdict")).toHaveText("Discarded");
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 8000 }).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: false });
  });

  test("nothing selected", async ({ app, page }) => {
    await app.open({ empty: true });
    await expect(page.getByRole("heading", { name: "Nothing selected" })).toBeVisible();
  });
});

test.describe("godot pane", () => {
  test("sits right of the chat in place of the inspector", async ({ app, page }) => {
    await app.open({ view: "godot", chat: CIGARETTE_CHAT });
    await expect(page.getByRole("complementary", { name: "Godot" })).toBeVisible();
    await expect(page.getByRole("complementary", { name: "Inspector" })).toHaveCount(0);
    await expect(page.getByText("The Godot editor isn't docked here yet")).toBeVisible();
    await expect(page.locator(".vp-pill")).toHaveCount(0);
    await expect(page.getByLabel("Message")).toHaveAttribute("placeholder", "Say what to change in the scene…");
  });

  test("shows an accept bar for the change in review", async ({ app, page }) => {
    await app.open({ view: "godot", chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX] });
    const bar = page.locator(".vp-pill");
    await expect(bar).toContainText("Cigarette needs lighting");
    await bar.getByRole("button", { name: "Accept" }).click();
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: true });
    await expect(bar).toHaveCount(0);
  });
});
