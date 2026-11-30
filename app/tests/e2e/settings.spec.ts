// The Settings page: every section shows the values the CLI reads (captured
// read-only from a real project, tests/fixtures/settings), each control writes
// one typed operation at once, and a failed write puts the old value back.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, PROJECT, test, type AppDriver } from "./mock";

/** `joinery remote status --json`, as captured. */
const REMOTE = () => JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures", "settings", "remote.json"), "utf8"));

const writes = async (app: AppDriver, key?: string) =>
  (await app.calls("settings_write")).map((c) => c.args).filter((a) => !key || a.key === key);
const lastWrite = (app: AppDriver, key: string) => expect.poll(async () => (await writes(app, key)).at(-1));

test.describe("settings page", () => {
  test("every section shows the project's real values", async ({ app, page }) => {
    await app.open({ view: "settings" });
    const sections = page.locator(".settings > section h3, .settings > section > .fold");
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    // The addon's order, Advanced last and folded.
    await expect(sections.filter({ hasText: /^›?(Agent|Appearance|Notifications|Remote|Project|Advanced)$/ })).toHaveText(["Agent", "Appearance", "Notifications", "Remote", "Project", /Advanced$/]);
    await expect(page.getByRole("button", { name: "Advanced" })).toHaveAttribute("aria-expanded", "false");

    // Agent
    await expect(page.getByRole("switch", { name: "Accept changes automatically" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Hold reviewer warnings" })).not.toBeChecked();
    await expect(page.getByRole("combobox", { name: "Wait for Go" })).toHaveValue("never");
    await expect(page.getByText("To-dos start at once")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Model" })).toBeDisabled();
    await expect(page.getByRole("combobox", { name: "Reply mode" })).toHaveValue("auto");

    // Appearance and Notifications
    await expect(page.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "false");
    await expect(page.getByRole("radio", { name: "Match system" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "Brass" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("radio", { name: "Normal" })).toHaveAttribute("aria-checked", "true");
    await expect(page.getByRole("heading", { name: "Notifications" })).toBeVisible();
    await expect(page.getByText("Desktop notifications", { exact: true })).toBeVisible();

    // Remote: on, served on the tailnet, one paired phone
    await expect(page.getByRole("switch", { name: "Remote", exact: true })).toBeChecked();
    await expect(page.getByText("On your phone:")).toContainText("https://dev-mac.tail0000.ts.net");
    await expect(page.getByRole("button", { name: "Copy address" })).toBeVisible();
    await expect(page.getByRole("switch", { name: "When Joinery is closed" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Keep this Mac awake" })).not.toBeChecked();
    await expect(page.getByRole("combobox", { name: "Unpair after" })).toHaveValue("1");
    await expect(page.getByText("And 90 days after pairing, used or not.")).toBeVisible();
    await expect(page.locator(".device")).toHaveCount(1);
    await expect(page.locator(".device")).toContainText("Pocket");
    await expect(page.getByRole("combobox", { name: "What Pocket may do" })).toHaveValue("watch,chat,decide");
    await expect(page.locator(".device")).toContainText("Every project");
    await expect(page.getByRole("button", { name: "Pair a device" })).toBeEnabled();

    // Project
    await expect(page.getByRole("switch", { name: "Timeline" })).toBeChecked();
    await expect(page.getByRole("combobox", { name: "Keep versions" })).toHaveValue("keep-50");
    await expect(page.locator(".srow", { hasText: "Space used by restore data" })).toContainText("29 MB");
    await expect(page.getByPlaceholder("git@host:team/game.git")).toBeVisible();
    await expect(page.getByText("Approved by you")).toBeVisible();
    await expect(page.getByText("Pull and Push are in the")).toBeVisible();

    // Joinery: the install in use and its version
    await expect(page.getByText("Joinery 0.8.4")).toBeVisible();
    await expect(page.getByRole("switch", { name: "Include pre-releases" })).not.toBeChecked();

    // Advanced
    await page.getByRole("button", { name: "Advanced" }).click();
    await expect(page.getByRole("switch", { name: "Show reply times" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Open review details" })).not.toBeChecked();
    await expect(page.getByRole("switch", { name: "Reviewer agent" })).toBeChecked();
    await expect(page.getByRole("textbox", { name: "Reviewer model" })).toHaveValue("");
    await expect(page.getByRole("textbox", { name: "Reviewer model" })).toHaveAttribute("placeholder", "Same as Journeyman");
    await expect(page.getByRole("switch", { name: "Complex models in Blender" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Fix console errors automatically" })).toBeChecked();
    await expect(page.getByRole("switch", { name: "Playtester" })).toBeChecked();
    await expect(page.getByRole("combobox", { name: "Check the design" })).toHaveValue("0");
    await expect(page.getByRole("heading", { name: "Agent output" })).toBeVisible();

    // Each row was read once, through the typed command, for this project.
    const reads = (await app.calls("settings_read")).map((c) => c.args);
    for (const key of ["auto_accept", "todo_go", "timeline", "history", "team", "reviewer", "complex_models", "fix_errors", "playtester", "design", "remote", "update_status"]) {
      expect(reads, key).toContainEqual({ project: PROJECT, key, value: null });
    }
  });

  test("an unknown value shows a skeleton until it's read", async ({ app, page }) => {
    await app.open({ view: "settings", settingsFail: { "read:history": "History tools aren't here." } });
    await expect(page.locator(".srow", { hasText: "Space used by restore data" })).toContainText("Unavailable");
    await expect(page.locator(".srow", { hasText: "Space used by restore data" })).toHaveAttribute("title", "History tools aren't available in this version of Joinery");
  });

  test("each kind of control writes its typed operation", async ({ app, page }) => {
    await app.open({ view: "settings" });
    // Switch and its sub-switch
    await page.getByRole("switch", { name: "Hold reviewer warnings" }).check();
    await lastWrite(app, "auto_accept_hold_warnings").toEqual({ project: PROJECT, key: "auto_accept_hold_warnings", value: true });
    await page.getByRole("switch", { name: "Accept changes automatically" }).uncheck();
    await lastWrite(app, "auto_accept").toEqual({ project: PROJECT, key: "auto_accept", value: false });
    await expect(page.getByRole("switch", { name: "Hold reviewer warnings" })).toHaveCount(0);
    // Select
    await page.getByRole("combobox", { name: "Wait for Go" }).selectOption("multi");
    await lastWrite(app, "todo_go").toEqual({ project: PROJECT, key: "todo_go", value: "multi" });
    await expect(page.getByText("A to-do of two steps or more always waits for your Go")).toBeVisible();
    await page.getByRole("switch", { name: "Timeline" }).uncheck();
    await lastWrite(app, "timeline_auto_commit").toEqual({ project: PROJECT, key: "timeline_auto_commit", value: false });
    // Remote rows: a device's scopes and the unpair-after choice
    await page.getByRole("combobox", { name: "What Pocket may do" }).selectOption("watch,chat");
    await lastWrite(app, "remote_scopes").toEqual({ project: PROJECT, key: "remote_scopes", value: { device: "d_570de8de567b", scopes: "watch,chat" } });
    await page.getByRole("combobox", { name: "Unpair after" }).selectOption("2");
    await lastWrite(app, "remote_expiry").toEqual({ project: PROJECT, key: "remote_expiry", value: { unused_days: 90, absolute_days: 365 } });
    await page.getByRole("switch", { name: "Keep this Mac awake" }).click();
    await lastWrite(app, "remote_keep_awake").toEqual({ project: PROJECT, key: "remote_keep_awake", value: true });
    await page.getByRole("button", { name: "Projects Pocket can open" }).click();
    await page.getByRole("menuitemcheckbox", { name: "yard-day" }).click();
    await expect.poll(async () => ((await writes(app, "remote_projects")).at(-1)?.value as { projects: string[] })?.projects).toHaveLength(1);
    // Text field: saved on Enter
    await page.getByRole("button", { name: "Advanced" }).click();
    const model = page.getByRole("textbox", { name: "Reviewer model" });
    await model.fill("opus");
    await model.press("Enter");
    await lastWrite(app, "reviewer_model").toEqual({ project: PROJECT, key: "reviewer_model", value: "opus" });
    await page.getByRole("combobox", { name: "Check the design" }).selectOption("5");
    await lastWrite(app, "design_every").toEqual({ project: PROJECT, key: "design_every", value: 5 });
    await page.getByRole("switch", { name: "Complex models in Blender" }).uncheck();
    await lastWrite(app, "complex_models").toEqual({ project: PROJECT, key: "complex_models", value: false });
    await page.getByRole("switch", { name: "Fix console errors automatically" }).uncheck();
    await lastWrite(app, "fix_errors").toEqual({ project: PROJECT, key: "fix_errors", value: false });
    // Sharing: the remote typed in, then Connect
    await page.getByPlaceholder("git@host:team/game.git").fill("git@host:team/game.git");
    await page.getByRole("button", { name: "Connect", exact: true }).last().click();
    await lastWrite(app, "team_connect").toEqual({ project: PROJECT, key: "team_connect", value: "git@host:team/game.git" });
  });

  test("local preferences apply at once and are remembered", async ({ app, page }) => {
    await app.open({ view: "settings" });
    const html = page.locator("html");
    await page.getByRole("radio", { name: "Large" }).click();
    await expect(html).toHaveAttribute("data-text-size", "large");
    // The whole window scales, and still fits: the sidebar's footer stays on screen.
    await expect(page.locator(".side-foot").getByRole("button", { name: "Settings" })).toBeInViewport();
    await page.getByRole("switch", { name: "Reduce motion" }).check();
    await expect(html).toHaveAttribute("data-reduce-motion", "");
    await page.getByRole("radio", { name: "Blue" }).click();
    await expect(html).toHaveAttribute("data-accent", "blue");
    await page.getByRole("combobox", { name: "Reply mode" }).selectOption("thorough");
    await page.getByRole("radio", { name: "Light" }).click();
    await expect(html).toHaveAttribute("data-theme", "light");
    // The accent stays out of the chrome: the primary button keeps its monochrome fill.
    // (Settings has no primary button of its own now, QA-039: a scratch one is measured.)
    const fill = await page.evaluate(() => { const b = document.createElement("button"); b.className = "btn primary"; document.body.append(b); const c = getComputedStyle(b).backgroundColor; b.remove(); return c; });
    expect(fill).toBe("rgb(31, 29, 26)");
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem("joinery.prefs"))) ?? "{}")).toMatchObject({ textSize: "large", reduceMotion: true, accent: "blue", mode: "thorough" });
    // Nothing went to the CLI for these.
    expect(await writes(app)).toEqual([]);
    await page.reload();
    await expect(html).toHaveAttribute("data-text-size", "large");
    await expect(html).toHaveAttribute("data-accent", "blue");
    await expect(html).toHaveAttribute("data-reduce-motion", "");
  });

  test("a failed write puts the old value back and says why", async ({ app, page }) => {
    await app.open({
      view: "settings",
      settingsFail: {
        "write:todo_go": "Couldn't write joinery.toml: read-only file system",
        "write:remote_keep_awake": "`joinery remote keep-awake on --json` failed (exit status: 1).\nTraceback (most recent call last):",
      },
    });
    await page.getByRole("combobox", { name: "Wait for Go" }).selectOption("always");
    await expect(page.getByText("Couldn't write joinery.toml: read-only file system")).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Wait for Go" })).toHaveValue("never");
    // A crash with no message of its own points at Output, where its lines went.
    await page.getByRole("switch", { name: "Keep this Mac awake" }).click();
    await expect(page.getByText("Couldn't change the Remote setting. Details are in Output.")).toBeVisible();
    await expect(page.getByRole("switch", { name: "Keep this Mac awake" })).not.toBeChecked();
    await page.getByRole("button", { name: "Advanced" }).click();
    await page.locator(".card-row", { hasText: "What the agent printed" }).getByRole("button", { name: "Show" }).click();
    await expect(page.locator("pre.log")).toContainText("Traceback");
  });

  test("the reviewer model is checked before it's sent", async ({ app, page }) => {
    await app.open({ view: "settings", settingsFail: { "write:reviewer_model": "A model name can't have quotes, backslashes or line breaks." } });
    await page.getByRole("button", { name: "Advanced" }).click();
    const model = page.getByRole("textbox", { name: "Reviewer model" });
    await model.fill('op"us');
    await model.press("Enter");
    await expect(page.getByText("A model name can't have quotes, backslashes or line breaks.")).toBeVisible();
    await expect(model).toHaveValue("");
  });

  test("kept versions: a dry run first, then Keep fewer", async ({ app, page }) => {
    await app.open({
      view: "settings",
      settings: { "write:history_policy_check": { policy: { keep: 10, max_mb: 1024, preset: "keep-10", label: "Last 10 changes, up to 1 GB" }, pruned: 40, freed_bytes: 1_500_000_000 } },
    });
    await page.getByRole("combobox", { name: "Keep versions" }).selectOption("keep-10");
    await lastWrite(app, "history_policy_check").toEqual({ project: PROJECT, key: "history_policy_check", value: { keep: 10, max_mb: 1024 } });
    await expect(page.getByText("40 older changes can no longer be reverted. Frees 1.5 GB.")).toBeVisible();
    expect(await writes(app, "history_policy")).toEqual([]);
    await page.getByRole("button", { name: "Keep fewer" }).click();
    await lastWrite(app, "history_policy").toEqual({ project: PROJECT, key: "history_policy", value: { keep: 10, max_mb: 1024 } });
    // Custom: checked before the dry run
    await page.getByRole("combobox", { name: "Keep versions" }).selectOption("custom");
    await page.getByLabel("Changes to keep").fill("0");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("Enter a whole number, 1 or more")).toBeVisible();
    await page.getByLabel("Changes to keep").fill("20");
    await page.getByLabel("Space, in GB").fill("big");
    await page.getByRole("button", { name: "Apply" }).click();
    await expect(page.getByText("Enter the space in GB, for example 1.5")).toBeVisible();
    await page.getByLabel("Space, in GB").fill("1.5");
    await page.getByRole("button", { name: "Apply" }).click();
    await lastWrite(app, "history_policy_check").toEqual({ project: PROJECT, key: "history_policy_check", value: { keep: 20, max_mb: 1536 } });
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("combobox", { name: "Keep versions" })).toHaveValue("keep-50");
  });

  test("kept versions: nothing to remove applies at once; compact asks first", async ({ app, page }) => {
    await app.open({ view: "settings" });
    await page.getByRole("combobox", { name: "Keep versions" }).selectOption("latest");
    await lastWrite(app, "history_policy").toEqual({ project: PROJECT, key: "history_policy", value: { keep: 1, max_mb: 1024 } });
    await expect(page.getByRole("button", { name: "Keep fewer" })).toHaveCount(0);
    await page.getByRole("button", { name: "History actions" }).click();
    await page.getByRole("menuitem", { name: "Compact history" }).click();
    await expect(page.getByText("Compact history? Older changes can no longer be reverted.")).toBeVisible();
    expect(await writes(app, "history_compact")).toEqual([]);
    await page.getByRole("button", { name: "Compact", exact: true }).click();
    await lastWrite(app, "history_compact").toEqual({ project: PROJECT, key: "history_compact", value: null });
  });

  test("remote: off, no Tailscale, not on the tailnet", async ({ app, page }) => {
    const remote = REMOTE();
    await app.open({ view: "settings", settings: { "read:remote": { ...remote, enabled: false } } });
    await expect(page.getByText("Off. Paired devices stay paired.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Pair a device" })).toBeDisabled();
    await expect(page.locator("span[title='Turn Remote on first']")).toHaveCount(1);
    await expect(page.getByRole("switch", { name: "When Joinery is closed" })).toHaveCount(0);
    await page.getByRole("switch", { name: "Remote", exact: true }).click();
    await lastWrite(app, "remote").toEqual({ project: PROJECT, key: "remote", value: true });
  });

  test("remote: Tailscale missing, then not served", async ({ app, page }) => {
    const remote = REMOTE();
    await app.open({ view: "settings", settings: { "read:remote": { ...remote, served: false, tailscale: { ...remote.tailscale, installed: false } } } });
    await expect(page.getByText("Your phone reaches this Mac through Tailscale. Install it here and on your phone.")).toBeVisible();
    await page.getByRole("button", { name: "Get Tailscale" }).click();
    await expect.poll(async () => (await app.calls("open_external")).at(-1)?.args).toEqual({ target: "https://tailscale.com/download" });
  });

  test("remote: put it on the tailnet asks first", async ({ app, page }) => {
    const remote = REMOTE();
    await app.open({ view: "settings", settings: { "read:remote": { ...remote, served: false } } });
    await expect(page.getByText("One step left: put Remote on your tailnet, so your phone can open it")).toBeVisible();
    await expect(page.locator("span[title='Put Remote on your tailnet first']")).toHaveCount(1);
    await page.getByRole("button", { name: "Put it on my tailnet" }).click();
    await expect(page.getByRole("alertdialog", { name: "Put Remote on your tailnet" })).toContainText("tailscale serve reset");
    expect(await writes(app, "remote_tailscale")).toEqual([]);
    await page.getByRole("alertdialog").getByRole("button", { name: "Put it on my tailnet" }).click();
    await lastWrite(app, "remote_tailscale").toEqual({ project: PROJECT, key: "remote_tailscale", value: null });
  });

  test("remote: pair a device, answer its request", async ({ app, page }) => {
    await app.open({
      view: "settings",
      settings: {
        "read:remote_requests": {
          requests: [{ id: "r_5b1d", name: "Pocket", platform: "iOS", scopes: ["watch", "chat", "decide"], question: 'Pair "Pocket" (iOS)? It can follow your chats and changes, send requests and stop them, and accept or discard changes in your projects.' }],
          pairing: "asked",
        },
      },
    });
    await page.getByRole("button", { name: "Pair a device" }).click();
    await lastWrite(app, "remote_pair").toEqual({ project: PROJECT, key: "remote_pair", value: null });
    await expect(page.getByRole("img", { name: "Pairing QR code" })).toBeVisible();
    await expect(page.locator(".pairing .code")).toHaveText("482913");
    await expect(page.getByText("Scan it with your phone's camera, or open the address and type the code. It works for 5 minutes.")).toBeVisible();
    // Polled every 2 s for the pairing's requests.
    await expect(page.getByRole("alertdialog", { name: "Pairing request" })).toContainText('Pair "Pocket" (iOS)?', { timeout: 5000 });
    const polled = (await app.calls("settings_read")).map((c) => c.args).filter((a) => a.key === "remote_requests");
    expect(polled[0]).toEqual({ project: PROJECT, key: "remote_requests", value: "p_0ab98a065a7a" });
    await page.getByRole("alertdialog").getByRole("button", { name: "Pair" }).click();
    await lastWrite(app, "remote_confirm").toEqual({ project: PROJECT, key: "remote_confirm", value: { request: "r_5b1d", allow: true } });
    await expect(page.getByText("Pocket is paired.")).toBeVisible();
    await expect(page.getByRole("img", { name: "Pairing QR code" })).toHaveCount(0);
  });

  test("remote: the code expires after 5 minutes", async ({ app, page }) => {
    await page.clock.install();
    await app.open({ view: "settings" });
    await page.getByRole("button", { name: "Pair a device" }).click();
    await expect(page.locator(".pairing .code")).toHaveText("482913");
    await page.clock.fastForward(301_000);
    await expect(page.getByText("The code expired. Pair a device makes a new one.")).toBeVisible();
    await expect(page.locator(".pairing")).toHaveCount(0);
  });

  test("remote: activity, unpair all", async ({ app, page }) => {
    const remote = REMOTE();
    const second = { ...remote.devices[0], id: "d_0c1d2e3f4a5b", name: "Tablet", push: 1 };
    await app.open({ view: "settings", settings: { "read:remote": { ...remote, devices: [...remote.devices, second] } } });
    await expect(page.locator(".device", { hasText: "Tablet" })).toContainText("Notifications on");
    await page.getByRole("button", { name: "Unpair every device" }).click();
    await expect(page.getByText("Unpair every device? Each one needs a new code to come back.")).toBeVisible();
    await page.getByRole("alertdialog").getByRole("button", { name: "Unpair all" }).click();
    await lastWrite(app, "remote_forget_all").toEqual({ project: PROJECT, key: "remote_forget_all", value: null });
    await page.getByRole("button", { name: "Activity" }).click();
    await expect(page.locator(".act").first()).toContainText("Sent a message · Pocket");
    await expect(page.locator(".act").last()).toContainText("Remote turned on");
  });

  test("Checks and tools puts the command in the composer, unsent", async ({ app, page }) => {
    await app.open({ view: "settings" });
    await page.getByRole("button", { name: "Advanced" }).click();
    await page.getByRole("button", { name: "/perf" }).click();
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", "page");
    const box = page.locator(".composer textarea");
    await expect(box).toHaveValue("/perf");
    await expect(box).toBeFocused();
    expect(await app.calls("send_message")).toEqual([]);
  });

  test("no Back button: ⌘[ and Esc leave Settings for the previous view", async ({ app, page }) => {
    await app.open();
    await page.locator(".segnav button", { hasText: "Review" }).click();
    await page.locator(".side-foot").getByRole("button", { name: "Settings" }).click();
    await expect(page.locator("main").getByRole("button", { name: "Back", exact: true })).toHaveCount(0);
    await page.keyboard.press("ControlOrMeta+BracketLeft");
    await expect(page.locator(".segnav button", { hasText: "Review" })).toHaveAttribute("aria-current", "page");
    await page.locator(".segnav button", { hasText: "Chat" }).click();
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", "page");
    await page.locator(".side-foot").getByRole("button", { name: "Settings" }).click();
    await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".segnav button", { hasText: "Chat" })).toHaveAttribute("aria-current", "page");
  });
});
