import { CIGARETTE_CHAT, PROJECT, expect, test } from "./mock";

test.describe("assets", () => {
  test("groups by kind, filters by tool, previews an asset", async ({ app, page }) => {
    await app.open({ view: "assets" });
    await expect(page.getByRole("button", { name: "Refresh" })).toBeVisible();
    const groups = page.locator("h3.agroup");
    expect(await groups.count()).toBeGreaterThan(1);
    await page.locator(".chip", { hasText: "Krita" }).click();
    await expect(page.locator(".chip", { hasText: "Krita" })).toHaveAttribute("aria-pressed", "true");
    // The badge's tooltip names the app (and says so when it isn't installed here).
    const glyphs = await page.locator(".acard .an .tool-glyph").evaluateAll((els) => [...new Set(els.map((e) => (e.getAttribute("title") ?? "").replace(/ \(not installed on this computer\)$/, "")))]);
    expect(glyphs).toEqual(["Krita"]);
    // Choosing an asset previews it in the right column.
    await page.locator(".acard").first().click();
    const prev = page.getByRole("complementary", { name: "Preview" });
    await prev.locator(".card-head").click();
    await expect(prev.locator(".kv")).toContainText("Owning tool");
    await expect(prev.locator(".kv")).toContainText("Krita");
  });

  test("Refresh lists the assets afresh", async ({ app, page }) => {
    await app.open({ view: "assets" });
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect.poll(async () => (await app.calls("list_assets")).map((c) => c.args.refresh)).toEqual([false, true]);
  });

  test("no assets yet", async ({ app, page }) => {
    await app.open({ view: "assets", empty: true });
    await expect(page.getByRole("heading", { name: "No assets yet" })).toBeVisible();
  });
});

test.describe("timeline", () => {
  test("lists decided changes and timeline entries", async ({ app, page }) => {
    await app.open({ view: "timeline" });
    const rows = page.locator(".tl-row");
    // The latest day with changes (29 November): 14 accepted, 13 discarded.
    await expect(rows).toHaveCount(27);
    await expect(rows.first()).toContainText("One-handed phone, corner prompts and cigarette throws");
    await expect(rows.nth(1)).toContainText("Throw a lit cigarette");
    await expect(rows.nth(1)).toContainText("not played");
    await expect(page.getByText("Older entries are on the project's timeline")).toBeVisible();
  });

  test("empty timeline", async ({ app, page }) => {
    await app.open({ view: "timeline", empty: true });
    await expect(page.getByRole("heading", { name: "Nothing accepted yet" })).toBeVisible();
  });
});

test.describe("settings", () => {
  test("agents, the install in use, theme", async ({ app, page }) => {
    await app.open({ view: "settings" });
    // The Joinery copy in use is under Advanced; the agents under Agent (Settings' categories).
    await page.getByRole("tab", { name: "Advanced", exact: true }).click();
    await expect(page.getByText("/home/dev/joinery")).toBeVisible();
    await expect(page.getByText("The copy this project already uses")).toBeVisible();
    await page.getByRole("tab", { name: "Agent", exact: true }).click();
    await page.locator(".card-row", { hasText: "Codex CLI" }).getByRole("button", { name: "Use" }).click();
    expect(await page.evaluate((k) => localStorage.getItem(k), `joinery.agent:${PROJECT}`)).toBe("codex");
    await page.locator(".card-row", { hasText: "Codex CLI" }).getByRole("button", { name: "Connect" }).click();
    await expect.poll(async () => (await app.calls("start_chat")).at(-1)?.args).toEqual({ project: PROJECT, agent: "codex" });
    await expect(page.locator(".card-row", { hasText: "Codex CLI" })).toContainText("Connected");
    await page.locator(".card-row", { hasText: "Codex CLI" }).getByRole("button", { name: "Disconnect" }).click();
    await expect.poll(async () => (await app.calls("stop_chat")).length).toBe(1);
  });

  test("the Appearance theme switches and is remembered", async ({ app, page }) => {
    await app.open({ view: "settings", theme: "dark" });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await page.getByRole("tab", { name: "Appearance", exact: true }).click();
    await page.getByRole("radiogroup", { name: "Theme" }).getByRole("radio", { name: "Light" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
    await page.reload();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });
});

test.describe("tab bar and palette", () => {
  test("the tab bar switches views", async ({ app, page }) => {
    await app.open();
    for (const [tab, check] of [["Review", "Nothing waiting"], ["Assets", "Assets"], ["Timeline", "Timeline"], ["Chat", "smoking"]] as const) {
      await page.locator(".segnav button", { hasText: tab }).click();
      await expect(page.locator(".segnav button", { hasText: tab })).toHaveAttribute("aria-current", "page");
      await expect(page.getByText(check).first()).toBeVisible();
    }
  });

  test("⌘ and a number switch views", async ({ app, page }) => {
    await app.open();
    await page.keyboard.press("ControlOrMeta+5");
    await expect(page.locator(".segnav button", { hasText: "Timeline" })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+4");
    await expect(page.locator(".segnav button", { hasText: "Files" })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+3");
    await expect(page.locator(".segnav button", { hasText: "Assets" })).toHaveAttribute("aria-current", "page");
    // ⌘6 is the Whiteboard; ⌘8 is Export, the eighth tab.
    await page.keyboard.press("ControlOrMeta+6");
    await expect(page.locator(".segnav button", { hasText: "Whiteboard" })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+3");
    await page.keyboard.press("ControlOrMeta+8");
    await expect(page.locator(".segnav button", { hasText: "Export" })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+2");
    await expect(page.locator(".segnav button", { hasText: "Review" })).toHaveAttribute("aria-current", "page");
  });

  test("⌘K opens the palette; typing filters; Enter runs; Esc closes", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "Command menu" });
    await expect(dialog).toBeVisible();
    await expect(dialog.locator(".cmdk-ctx")).toContainText("Cigarette needs lighting");
    await dialog.getByLabel("Command", { exact: true }).fill("timel");
    await expect(dialog.locator(".cmdk-item").first()).toContainText("Timeline");
    await page.keyboard.press("Enter");
    await expect(dialog).toHaveCount(0);
    await expect(page.locator(".segnav button", { hasText: "Timeline" })).toHaveAttribute("aria-current", "page");
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Command menu" })).toHaveCount(0);
  });

  test("the palette opens chats and toggles the theme", async ({ app, page }) => {
    await app.open({ theme: "dark" });
    await page.locator(".segnav .srch").click();
    await page.getByLabel("Command", { exact: true }).fill("open chat: terrain bumpy");
    await page.keyboard.press("Enter");
    await expect(page.locator("h1.chat-title")).toContainText("also terrain");
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Command", { exact: true }).fill("toggle dark");
    await page.locator(".cmdk-item").first().click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  });

  test("the palette shows no match", async ({ app, page }) => {
    await app.open();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Command", { exact: true }).fill("zzzzqqq");
    await expect(page.getByText("No commands match")).toBeVisible();
  });
});
