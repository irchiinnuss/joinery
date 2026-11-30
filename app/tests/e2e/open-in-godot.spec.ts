// "Open in Godot": the project in the Joinery Godot editor (open_project_in_godot), from
// the top bar, the project menu, the File menu (⇧⌘G), ⌘K and a chat message that says
// the agent needed the editor. The button's dot shows whether an editor is open.
import { CIGARETTE_CHAT, PROJECT, expect, test } from "./mock";

// app_icon answers a cache path; the harness serves it from tests/fixtures/files by name.
const ICON = "/home/dev/.cache/dev.joinery.app/app-icons/texture.png";
const button = (page: import("@playwright/test").Page) => page.locator(".segnav").getByRole("button", { name: "Open in Godot" });

test.describe("open in godot", () => {
  test("the top bar has the button with Godot's icon, beside search, and no Godot tab", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, previewFiles: true, answers: { app_icon: ICON } });
    await expect(button(page)).toBeVisible();
    await expect(button(page).locator("img.tool-glyph")).toBeVisible();
    await expect(page.locator(".segnav .srch + .godot-open, .segnav .godot-open + .srch")).toHaveCount(1);
    await expect(page.locator(".segnav button", { hasText: "Godot" })).toHaveCount(0);
    expect((await app.calls("app_icon")).some((c) => c.args.tool === "godot")).toBe(true);
  });

  test("clicking it opens the project in Godot", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await button(page).click();
    await expect.poll(async () => (await app.calls("open_project_in_godot")).map((c) => c.args)).toEqual([{ project: PROJECT }]);
    await expect(page.getByText("Opening the project in Godot")).toBeVisible();
  });

  test("an editor already open is brought forward", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, answers: { open_project_in_godot: { action: "focused", pid: 77 } } });
    await button(page).click();
    await expect(page.getByText("Brought the Godot editor forward")).toBeVisible();
  });

  test("a failure says why", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, fail: { open_project_in_godot: "The Joinery editor isn't built yet." } });
    await button(page).click();
    await expect(page.getByText("The Joinery editor isn't built yet.")).toBeVisible();
  });

  test("the dot shows whether an editor is open", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    const dot = button(page).locator(".link-dot");
    await expect(dot).toHaveAttribute("data-state", "stopped");
    await expect(button(page)).toHaveAttribute("title", /Godot editor not open/);
    expect((await app.calls("godot_editor_state"))[0].args).toEqual({ project: PROJECT });
    // Opening it marks it open.
    await button(page).click();
    await expect(dot).toHaveAttribute("data-state", "running");
  });

  test("the dot is filled when an editor is already open", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT, answers: { godot_editor_state: { running: true, pid: 77 } } });
    const dot = button(page).locator(".link-dot");
    await expect(dot).toHaveAttribute("data-state", "running");
    await expect(dot).toHaveClass(/\bon\b/);
    await expect(button(page)).toHaveAttribute("title", /Godot editor open/);
  });

  test("the File menu item and ⇧⌘G open it", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("menu://action", "open-godot");
    await expect.poll(async () => (await app.calls("open_project_in_godot")).length).toBe(1);
    await page.waitForTimeout(350); // past the key/menu de-duplication window
    await page.keyboard.press("ControlOrMeta+Shift+G");
    await expect.poll(async () => (await app.calls("open_project_in_godot")).length).toBe(2);
    expect((await app.calls("open_project_in_godot"))[1].args).toEqual({ project: PROJECT });
  });

  test("⌘K has Open in Godot", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "Command menu" });
    await dialog.getByLabel("Command", { exact: true }).fill("open in godot");
    await expect(dialog.locator(".cmdk-item").first()).toContainText(/Open in Godot\s*(⇧⌘G|Ctrl\+Shift\+G)/);
    await page.keyboard.press("Enter");
    await expect.poll(async () => (await app.calls("open_project_in_godot")).length).toBe(1);
    // The old Godot view is gone from ⌘K.
    await page.keyboard.press("ControlOrMeta+k");
    await dialog.getByLabel("Command", { exact: true }).fill("godot");
    await expect(dialog.locator(".cmdk-item", { hasText: "Open in Godot" })).toHaveCount(1);
    await expect(dialog.locator(".cmdk-item").getByText("Godot", { exact: true })).toHaveCount(0);
  });

  test("the project menu has Open in Godot", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await page.locator(".side .ws").click();
    const item = page.getByRole("menu").getByRole("menuitem", { name: /Open in Godot/ });
    await expect(item).toBeVisible();
    await expect(item.locator(".tool-glyph")).toBeVisible();
    await item.click();
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect.poll(async () => (await app.calls("open_project_in_godot")).length).toBe(1);
  });

  test("a declined editor edit offers Open in Godot in the chat", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await expect(page.locator(".read").getByRole("button", { name: "Open in Godot" })).toHaveCount(0);
    await app.emit("editor://action", { kind: "editor_action", request_id: "r1", payload: { op: "move" } });
    await expect(page.getByText("no Godot editor is connected yet")).toBeVisible();
    const inline = page.locator(".read").getByRole("button", { name: "Open in Godot" });
    await expect(inline).toHaveCount(1);
    await inline.click();
    await expect.poll(async () => (await app.calls("open_project_in_godot")).length).toBe(1);
  });

  test("a reply saying no editor is connected offers it too", async ({ app, page }) => {
    await app.open({ chat: CIGARETTE_CHAT });
    await app.emit("host://event", { kind: "message", text: "I couldn't move the lamp: No live editor is connected to this gateway." });
    const reply = page.locator(".reply", { hasText: "No live editor is connected" });
    await expect(reply.getByRole("button", { name: "Open in Godot" })).toBeVisible();
    // An ordinary reply has none.
    await app.emit("host://event", { kind: "message", text: "Moved the lamp in Blender." });
    await expect(page.locator(".reply", { hasText: "Moved the lamp" }).getByRole("button")).toHaveCount(0);
  });
});
