import { PROJECT, expect, test } from "./mock";

test.describe("connect an agent", () => {
  test("comes first; agents in order, ready first, the uninstalled apart", async ({ app, page }) => {
    await app.open({ project: null });
    await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible();
    const cards = page.getByRole("listbox", { name: "Agents" }).getByRole("option");
    await expect(cards.nth(0)).toContainText("Claude Code");
    await expect(cards.nth(0)).toContainText("Recommended");
    await expect(cards.nth(0)).toContainText("Signed in");
    await expect(page.getByRole("option", { name: /Codex/ })).toContainText("Sign in");
    await expect(page.getByText("Not installed")).toBeVisible();
    await expect(page.locator(".card.blocked", { hasText: "Gemini" })).toBeVisible();
  });

  test("choosing a signed-in agent continues to the projects and is remembered", async ({ app, page }) => {
    await app.open({ project: null });
    await page.getByRole("option", { name: /Claude Code/ }).click();
    await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem("joinery.agent"))).toBe("claude");
  });

  test("a remembered, signed-in agent passes straight through", async ({ app, page }) => {
    await app.open({ project: null, storage: { "joinery.agent": "claude" } });
    await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
  });

  test("an agent that isn't signed in starts its sign-in", async ({ app, page }) => {
    await app.open({ project: null });
    await page.getByRole("option", { name: /Codex/ }).click();
    await expect(page.getByText("Finish signing in with your agent, then return here.")).toBeVisible();
    await expect(page.getByRole("option", { name: /Codex/ })).toContainText("Waiting for sign-in…");
    expect((await app.calls("connect_login"))[0].args).toEqual({ agent: "codex" });
  });

  test("Get opens the agent's install page", async ({ app, page }) => {
    await app.open({ project: null });
    await page.locator(".card", { hasText: "Gemini" }).getByRole("button", { name: "Get" }).click();
    expect((await app.calls("open_external"))[0].args.target).toMatch(/^https:\/\/geminicli\.com/);
  });

  test("API key: validation, a rejected key, then a saved connection", async ({ app, page }) => {
    await app.open({ project: null });
    await page.getByRole("button", { name: "Use an API key" }).click();
    await expect(page.getByRole("heading", { name: "API key" })).toBeVisible();
    const save = page.getByRole("button", { name: "Save and connect" });
    await save.click();
    await expect(page.getByRole("alert")).toHaveText("Enter the model ID");
    await page.getByLabel("Model").fill("gpt-4.1");
    await save.click();
    await expect(page.getByRole("alert")).toHaveText("Paste the API key");
    await page.getByLabel("API key").fill("bad");
    await save.click();
    await expect(page.getByRole("alert")).toContainText("The provider rejected the API key");
    await page.getByLabel("API key").fill("sk-good");
    await save.click();
    await expect(page.getByRole("button", { name: "New project" })).toBeVisible();
    expect((await app.calls("connect_configure"))[1].args.form).toEqual({ id: "", driver: "codex", endpoint: "https://api.openai.com/v1", model: "gpt-4.1", key: "sk-good" });
    expect(await page.evaluate(() => localStorage.getItem("joinery.agent"))).toBe("codex");
  });

  test("a saved API connection shows as Key saved", async ({ app, page }) => {
    await app.open({ project: null, profiles: true, readyAgents: [] });
    await expect(page.getByRole("option", { name: /gpt-4.1/ })).toContainText("Key saved");
    await page.getByRole("button", { name: "Back" }).count();
  });
});

test.describe("projects", () => {
  const AGENT = { "joinery.agent": "claude" };

  test("lists projects; Open needs a selection; missing ones are marked", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, recent: [PROJECT, "/home/dev/missing-game", "/home/dev/lantern"] });
    const open = page.getByRole("button", { name: "Open", exact: true });
    await expect(open).toBeDisabled();
    await expect(open).toHaveAttribute("title", "Select a project first");
    await expect(page.getByRole("option", { name: /missing-game/ })).toContainText("Missing");
    await page.getByRole("option", { name: /Yard Day/ }).click();
    await open.click();
    await expect(page.locator(".ws-name")).toHaveText("Yard Day");
  });

  test("double-click opens; filter narrows by name", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, recent: [PROJECT, "/home/dev/lantern"], previewFiles: true });
    await page.getByLabel("Filter projects").fill("lant");
    await expect(page.getByRole("option")).toHaveCount(1);
    await page.getByLabel("Filter projects").fill("");
    await page.getByRole("option", { name: /Yard Day/ }).dblclick();
    await expect(page.locator(".ws-name")).toHaveText("Yard Day");
  });

  test("right-click removes a project from the list (asks first)", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, recent: [PROJECT, "/home/dev/lantern"], previewFiles: true });
    await page.getByRole("option", { name: /lantern/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Remove from projects" }).click();
    await expect(page.getByText("Remove this project from the list?")).toBeVisible();
    await page.getByRole("button", { name: "Remove", exact: true }).click();
    await expect(page.getByRole("option")).toHaveCount(1);
  });

  test("the agent chip changes the agent and checks for updates", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, recent: [PROJECT] });
    await page.getByRole("button", { name: "Agent: Claude Code" }).click();
    await page.getByRole("menuitem", { name: "Check for updates" }).click();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Joinery is up to date." })).toBeVisible();
    await page.getByRole("button", { name: "Agent: Claude Code" }).click();
    await page.getByRole("menuitem", { name: "Change agent…" }).click();
    await expect(page.getByRole("heading", { name: "Connect an agent" })).toBeVisible();
    // Can return to the projects list without switching agent.
    await page.getByRole("button", { name: "Back to projects" }).click();
    await expect(page.getByRole("option", { name: /Yard Day/ })).toBeVisible();
  });

  test("shows project icon, git branch, and project info drawer without opening", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, recent: [PROJECT, "/home/dev/lantern"], previewFiles: true });
    const yard = page.getByRole("option", { name: /Yard Day/ });
    await expect(yard.locator("img.picon")).toBeVisible();
    await expect(yard.locator(".branch")).toHaveText("main");
    const lantern = page.getByRole("option", { name: /lantern/ });
    await expect(lantern.locator(".picon.placeholder .jmark")).toBeVisible();
    await expect(lantern.locator(".branch")).toHaveText("feat/lantern");

    const infoBtn = page.getByRole("button", { name: "Project info for Yard Day" });
    await infoBtn.click();
    const drawer = page.getByRole("region", { name: "Project info: Yard Day" });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText("A sunny yard-care sandbox.");
    await expect(drawer).toContainText("Godot 4.7 · Forward+");
    await expect(drawer).toContainText("2 uncommitted changes");
    await expect(drawer).toContainText("a1b2c3d Add hedge trimmer");
    await expect(drawer.locator(".tools-row .tool-glyph")).toHaveCount(3);
    await expect(drawer.locator(".plugin-chip")).toHaveCount(2);
    await expect(drawer).toContainText("GUT");
    await expect(drawer).not.toContainText("chats");
    // Clicking again collapses the inline drawer.
    await infoBtn.click();
    await expect(drawer).toBeHidden();
  });

  test("open existing: the import dialog checks the folder", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, pick: "/home/dev/notes" });
    await page.getByRole("button", { name: "Open existing project…" }).click();
    const dialog = page.getByRole("dialog", { name: "Open existing project" });
    await expect(dialog.getByText('Please choose a ".joinery" file')).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Import" })).toBeDisabled();
    await dialog.getByLabel("Project folder").fill("/home/dev/old.zip");
    await expect(dialog.getByText("isn't in Joinery yet")).toBeVisible();
    await dialog.getByLabel("Project folder").fill("/home/dev/my-game/project.joinery");
    await expect(dialog.getByText("Valid project found at path.")).toBeVisible();
    await dialog.getByRole("button", { name: "Import" }).click();
    await expect(page.locator(".ws-name")).toHaveText("my-game");
    expect((await app.calls("open_project")).at(-1)?.args).toEqual({ path: "/home/dev/my-game" });
  });

  test("⌘N opens the wizard", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, recent: [PROJECT] });
    await expect(page.getByRole("option", { name: /Yard Day/ })).toBeVisible();
    // ⌘N in the app's webview; Chromium keeps Cmd+N for itself, so Ctrl+N here.
    await page.keyboard.press("Control+n");
    await expect(page.getByRole("dialog", { name: "New project" })).toBeVisible();
  });
});

test.describe("new project wizard", () => {
  const AGENT = { "joinery.agent": "claude" };
  async function openWizard(app: import("./mock").AppDriver, opts: import("./mock").MockOptions = {}) {
    await app.open({ project: null, storage: AGENT, ...opts });
    await app.page.getByRole("button", { name: "New project" }).click();
    const dialog = app.page.getByRole("dialog", { name: "New project" });
    await expect(dialog.getByRole("radio").first()).toBeVisible();
    return dialog;
  }

  test("step 1: name, folder, starting point, validation", async ({ app }) => {
    const d = await openWizard(app);
    await expect(d.getByRole("heading", { name: "What are you making?" })).toBeVisible();
    await expect(d.locator(".count")).toHaveText("Step 1 of 3");
    await expect(d.getByLabel("Project name")).toHaveValue("New game");
    await expect(d.locator(".folder .path")).toHaveText("~/Documents/new-game");
    const cards = d.getByRole("radio");
    await expect(cards).toHaveCount(7);
    await expect(cards.first()).toHaveAttribute("aria-checked", "true");
    await d.getByLabel("Project name").fill("Lantern Keep");
    await expect(d.locator(".folder .path")).toHaveText("~/Documents/lantern-keep");
    await d.getByLabel("Project name").fill("");
    await expect(d.getByRole("alert")).toHaveText("Write a name for your game.");
    await expect(d.getByRole("button", { name: "Next" })).toBeDisabled();
    await d.getByLabel("Project name").fill("busy");
    await expect(d.getByRole("alert")).toContainText("This folder isn't empty.");
    await d.getByLabel("Project name").fill("Lantern Keep");
    await expect(d.getByRole("alert")).toHaveCount(0);
    await d.getByRole("radio", { name: "2D platformer" }).click();
    await d.getByRole("button", { name: "Advanced" }).click();
    await expect(d.getByRole("radio", { name: /Compatibility/ })).toBeChecked();
    await expect(d.getByRole("button", { name: "Back" })).toHaveCount(0);
  });

  test("step 2: features, Steam ID, connect choice, apps and connectors", async ({ app }) => {
    const d = await openWizard(app);
    await d.getByRole("radio", { name: "First-person 3D" }).click();
    await d.getByRole("button", { name: "Next" }).click();
    await expect(d.getByRole("heading", { name: "Features and apps" })).toBeVisible();
    await expect(d.getByText("Picked for First-person 3D")).toBeVisible();
    await expect(d.locator(".count")).toHaveText("Step 2 of 3");
    await expect(d.getByRole("switch", { name: "Controller" })).toBeChecked();
    await expect(d.locator(".feat", { hasText: "Accessibility" }).locator(".cap")).toContainText("Adds:");
    await d.getByRole("switch", { name: "Steam" }).check();
    const id = d.getByLabel("Steam app ID");
    await id.fill("12a");
    await expect(d.getByText("Use digits only, like 480.")).toBeVisible();
    await expect(d.getByRole("button", { name: "Next" })).toBeDisabled();
    await id.fill("99999999999");
    await expect(d.getByText("A Steam app ID has at most 10 digits.")).toBeVisible();
    await id.fill("4294967296");
    await expect(d.getByText("Too big for a Steam app ID.")).toBeVisible();
    await id.fill("480");
    await expect(d.getByRole("radiogroup", { name: "Players connect through" })).toHaveCount(0);
    await d.getByRole("switch", { name: "Online play" }).check();
    await d.getByRole("radio", { name: "Direct (IP)" }).click();
    // Apps: summary, then the detail behind Change…
    await d.getByRole("button", { name: "Change the apps" }).click();
    await expect(d.locator(".tool", { hasText: "Godot" }).getByRole("checkbox")).toBeDisabled();
    await expect(d.locator(".tool", { hasText: "Godot" })).toContainText("Always included");
    await d.locator(".tool", { hasText: "Krita" }).getByRole("checkbox").check();
    await expect(d.locator(".apps-sum")).toContainText("Krita");
    await d.getByRole("button", { name: "Advanced" }).click();
    await d.getByLabel("Blender connection").selectOption("__own__");
    await d.getByRole("button", { name: "Next" }).click();
    await expect(d.getByText("Enter the command that starts this connector.")).toBeVisible();
    await d.locator(".custom").getByLabel("Command").fill("npx blender-bridge");
    await d.locator(".custom").getByLabel("Arguments").fill('--stdio "--name x');
    await d.getByRole("button", { name: "Next" }).click();
    await expect(d.getByText("Close the quote in Arguments.")).toBeVisible();
    await d.locator(".custom").getByLabel("Arguments").fill('--stdio --name "my bridge"');
    await d.getByLabel("Keep older versions").selectOption("keep-10");
    await d.getByRole("button", { name: "Next" }).click();
    await expect(d.getByRole("heading", { name: "The look" })).toBeVisible();
    await d.getByRole("button", { name: "Back" }).click();
    await expect(d.getByLabel("Steam app ID")).toHaveValue("480");
  });

  test("step 3 and create: the exact spec goes to the CLI, then the project opens", async ({ app, page }) => {
    const d = await openWizard(app);
    await d.getByLabel("Project name").fill("Lantern Keep");
    await d.getByRole("radio", { name: "2D platformer" }).click();
    await d.getByLabel("One-sentence pitch").fill("Jump the harbour lights before the storm.");
    await d.getByRole("button", { name: "Next" }).click();
    await d.getByRole("button", { name: "Next" }).click();
    await expect(d.locator(".opt")).toHaveText("Optional");
    await expect(d.locator(".count")).toHaveText("Step 3 of 3");
    await d.getByLabel("Feel").fill("cosy and windy");
    await d.getByLabel("Look", { exact: true }).fill("flat colours");
    await expect(d.getByLabel("Pitch")).toHaveValue("Jump the harbour lights before the storm.");
    await d.getByRole("button", { name: /Answer \d+ short questions/ }).click();
    await d.getByLabel("What fills most of the time?").selectOption("skip");
    await expect(d.locator(".sumbtn")).toContainText("files");
    await d.getByRole("button", { name: "Create project" }).click();
    await expect(d.getByRole("heading", { name: "Setting up your project…" })).toBeVisible();
    await expect(d.getByText("Copying the 2D platformer starting point")).toBeVisible();
    await expect(page.locator(".ws-name")).toHaveText("lantern-keep");
    const spec = (await app.calls("create_project"))[0].args.spec as Record<string, unknown>;
    expect(spec).toMatchObject({
      name: "Lantern Keep",
      path: "/home/dev/Documents/lantern-keep",
      renderer: "gl_compatibility",
      blueprint: "platformer-2d",
      history: "keep-50",
      steam_app_id: null,
      connect: null,
    });
    expect(spec.tools).toContain("godot");
    expect((spec.bible as Record<string, string>).vision).toBe("cosy and windy");
    expect((spec.bible as Record<string, string>).title).toBe("Lantern Keep");
    expect((spec.bible as Record<string, string>)._preset).toBeTruthy();
    expect((spec.brief as Record<string, unknown>).pitch).toBe("Jump the harbour lights before the storm.");
    expect(((spec.brief as Record<string, Record<string, string>>).questions).focus).toBe("skip");
    expect((await app.calls("create_project"))[0].args.from).toBe(0);
  });

  test("a failed step stops; Try again resumes from it", async ({ app, page }) => {
    const d = await openWizard(app, { createFailAt: 2 });
    await d.getByRole("button", { name: "Next" }).click();
    await d.getByRole("button", { name: "Next" }).click();
    await d.getByRole("button", { name: "Create project" }).click();
    await expect(d.getByRole("heading", { name: "Project setup stopped" })).toBeVisible();
    await expect(d.getByText("Couldn't copy the starting point. Open Details to see why, then try again.")).toBeVisible();
    await d.getByRole("button", { name: "Details" }).click();
    await expect(d.locator("textarea.details")).toHaveValue(/GodotSteam mirror/);
    await d.getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".ws-name")).toBeVisible();
    expect((await app.calls("create_project")).map((c) => c.args.from)).toEqual([0, 2]);
  });

  test("a warning keeps the page with Open project", async ({ app, page }) => {
    const d = await openWizard(app, { createWarnAt: 2 });
    await d.getByRole("button", { name: "Next" }).click();
    await d.getByRole("button", { name: "Next" }).click();
    await d.getByRole("button", { name: "Create project" }).click();
    await expect(d.getByRole("heading", { name: "Your project is ready" })).toBeVisible();
    await expect(d.getByText("Couldn't download GodotSteam")).toBeVisible();
    await d.getByRole("button", { name: "Open project" }).click();
    await expect(page.locator(".ws-name")).toBeVisible();
  });

  test("starting points that can't load: a banner and a plain project", async ({ app, page }) => {
    await app.open({ project: null, storage: AGENT, catalogueFail: { blueprints: { helper_missing: true, details: "uv: command not found" } } });
    await page.getByRole("button", { name: "New project" }).click();
    const d = page.getByRole("dialog", { name: "New project" });
    await expect(d.getByText("Joinery is missing a helper it needs to list the starting points.")).toBeVisible();
    await d.getByRole("button", { name: "Details" }).click();
    await expect(d.getByText("The helper is uv.")).toBeVisible();
    await d.getByRole("button", { name: "Create plain project" }).click();
    expect((await app.calls("create_plain_project"))[0].args).toEqual({ name: "New game", path: "/home/dev/Documents/new-game", renderer: "forward_plus" });
    await expect(page.locator(".ws-name")).toBeVisible();
  });

  test("without look or brief questions the wizard has two steps", async ({ app }) => {
    const d = await openWizard(app, { catalogueFail: { bible: {}, brief: {} } });
    await expect(d.locator(".count")).toHaveText("Step 1 of 2");
    await d.getByRole("button", { name: "Next" }).click();
    await expect(d.getByRole("button", { name: "Create project" })).toBeVisible();
  });

  test("Cancel closes the wizard", async ({ app, page }) => {
    const d = await openWizard(app);
    await d.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog", { name: "New project" })).toHaveCount(0);
  });
});
