// The Export tab (src/export, design/export version A): the project's export presets,
// the templates its editor needs, and the export run with its live log. The backend is
// mocked (tests/e2e/export-mock.ts): no editor runs and nothing is exported or downloaded.
import type { Page } from "@playwright/test";
import { PROJECT, expect, test, type AppDriver } from "./mock";
import { ETC2_REASON, YARD_BUILDS, YARD_PRESETS, currentRun, finish, jobResult, mockExport, progress } from "./export-mock";

const tab = (page: Page) => page.locator(".segnav button", { hasText: "Export" });
const rows = (page: Page) => page.getByRole("listbox", { name: "Presets" }).getByRole("option");
const row = (page: Page, name: string) => page.getByRole("listbox", { name: "Presets" }).getByRole("option", { name: new RegExp(`^${name}`) });
const main = (page: Page) => page.locator(".export .main");
const exportBtn = (page: Page) => main(page).getByRole("button", { name: "Export", exact: true });
const dock = (page: Page) => page.locator(".export .dock");
const ops = async (app: AppDriver) => (await app.calls("export_presets_apply")).flatMap((c) => c.args.ops as Record<string, unknown>[]);
const starts = async (app: AppDriver) => (await app.calls("export_start")).map((c) => c.args.jobs);
const emitter = (app: AppDriver) => (event: string, payload: unknown) => app.emit(event, payload);

async function open(app: AppDriver, page: Page, mock: Parameters<typeof mockExport>[1] = {}, theme: "dark" | "light" = "dark") {
  await mockExport(page, mock);
  await app.open({ view: "export", theme });
  await expect(tab(page)).toHaveAttribute("aria-current", "page");
}
const yard = { presets: YARD_PRESETS, builds: YARD_BUILDS };

test.describe("export: the tab", () => {
  test("Export is the eighth tab, with no right pane", async ({ app, page }) => {
    await mockExport(page, yard);
    await app.open();
    await page.keyboard.press("ControlOrMeta+8");
    await expect(tab(page)).toHaveAttribute("aria-current", "page");
    await expect(tab(page)).toHaveAttribute("title", /^Export \((⌘8|Ctrl\+8)\)$/);
    await expect(page.getByRole("heading", { name: "Export", level: 2 })).toHaveCount(1);
    await expect(page.locator("#right-pane")).toHaveCount(0);
    await expect(rows(page)).toHaveCount(5);
  });

  test("⌘K has Export… and Export all", async ({ app, page }) => {
    await mockExport(page, yard);
    await app.open();
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Command", { exact: true }).fill("Export…");
    await page.keyboard.press("Enter");
    await expect(tab(page)).toHaveAttribute("aria-current", "page");
    await expect(rows(page)).toHaveCount(5);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByLabel("Command", { exact: true }).fill("Export all");
    await page.keyboard.press("Enter");
    await expect.poll(() => starts(app)).toEqual([YARD_PRESETS.map((p) => ({ preset: p.name, mode: "release" }))]);
    await expect(dock(page)).toContainText("Exporting macOS");
    await expect(dock(page)).toContainText("1 of 5");
  });
});

test.describe("export: presets", () => {
  test("no presets yet: one line and the six platforms; picking one adds it", async ({ app, page }) => {
    await open(app, page);
    const empty = page.locator(".export .empty");
    await expect(empty.getByRole("heading")).toHaveText("No presets yet");
    await expect(empty.locator("p")).toHaveText("Pick where Yard Day should run. You can add more later");
    await expect(empty.getByRole("button")).toHaveText(["macOS", "Linux", "Web", "Android", "Windows", "iOS"]);
    await expect(page.getByRole("button", { name: "Export all" })).toBeDisabled();
    await empty.getByRole("button", { name: "Windows" }).click();
    expect(await ops(app)).toEqual([{ op: "add", platform: "Windows Desktop" }]);
    // The first save has no file yet behind it.
    expect((await app.calls("export_presets_apply"))[0].args).toMatchObject({ project: PROJECT, base: "" });
    await expect(rows(page)).toHaveText([/^\s*Windows/]);
    await expect(row(page, "Windows")).toHaveAttribute("aria-selected", "true");
    await expect(main(page).getByRole("heading", { level: 3 })).toHaveText("Windows");
    await expect(page.locator("#export-output")).toHaveValue("build/windows/Yard Day.exe");
  });

  test("the list shows each preset; the chosen one shows its options and last build", async ({ app, page }) => {
    await page.clock.setFixedTime(new Date("2026-11-30T12:00:00Z"));
    await open(app, page, { ...yard, unmet: { "Windows Desktop": ["rcedit"] } });
    await expect(rows(page)).toHaveText([/^\s*macOS\s*build\/macos\/Yard Day\.zip/, /^\s*Windows Desktop\s*Icon needs rcedit/, /^\s*Linux\s*build\/linux\/yard-day\.x86_64/, /^\s*Web\s*Runs from a web server/, /^\s*Linux Dedicated Server\s*build\/server\/server\.x86_64/]);
    await expect(row(page, "macOS")).toHaveAttribute("aria-selected", "true");
    const head = main(page).locator(".head");
    await expect(head).toContainText("Exported 2d ago · 212 MB");
    await expect(main(page).getByLabel("Name")).toHaveValue("macOS");
    await expect(main(page).locator(".fixed")).toHaveText("macOS");
    await expect(main(page)).toContainText("Signing and notarisation are optional");
    await expect(page.locator("#export-output")).toHaveValue("build/macos/Yard Day.zip");
    await expect(main(page).getByLabel("Leave out")).toHaveValue("addons/joinery/*, share/*, recipes/*, design/*, tests/*");
    await expect(exportBtn(page)).toBeEnabled();
    // Another preset.
    await row(page, "Web").click();
    await expect(head.getByRole("heading")).toHaveText("Web");
    await expect(head).not.toContainText("Exported");
    await expect(main(page)).toContainText("Runs from a web server, not from a file");
    // The platform is shown, never a control.
    await expect(main(page).locator(".fixed")).toHaveText("Web");
    await expect(main(page).locator("select")).toHaveCount(0);
  });

  test("add from the + menu, duplicate and remove", async ({ app, page }) => {
    await open(app, page, yard);
    await page.getByRole("button", { name: "Add preset" }).click();
    const menu = page.getByRole("menu", { name: "Add preset" });
    await expect(menu.getByRole("menuitem")).toHaveText(["macOS", "Linux", "Web", "Android", "Windows", "iOS"]);
    await menu.getByRole("menuitem", { name: "Android" }).click();
    await expect(menu).toHaveCount(0);
    await expect(rows(page)).toHaveCount(6);
    await expect(row(page, "Android")).toHaveAttribute("aria-selected", "true");
    await expect(main(page)).toContainText("Needs the Android SDK, Java and a keystore");
    // A second one of a platform gets its own name.
    await page.getByRole("button", { name: "Add preset" }).click();
    await page.getByRole("menuitem", { name: "Linux" }).click();
    await expect(row(page, "Linux 2")).toHaveAttribute("aria-selected", "true");
    // Esc closes the menu without adding.
    await page.getByRole("button", { name: "Add preset" }).click();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu", { name: "Add preset" })).toHaveCount(0);
    await expect(rows(page)).toHaveCount(7);
    // Duplicate the chosen one.
    await row(page, "macOS").click();
    await page.getByRole("button", { name: "Duplicate preset" }).click();
    await expect(row(page, "macOS copy")).toHaveAttribute("aria-selected", "true");
    await expect(page.locator("#export-output")).toHaveValue("build/macos/Yard Day.zip");
    // Remove it: the selection stays at that place.
    await page.getByRole("button", { name: "Remove preset" }).click();
    await expect(rows(page)).toHaveCount(7);
    await expect(row(page, "macOS copy")).toHaveCount(0);
    await expect(row(page, "Linux 2")).toHaveAttribute("aria-selected", "true");
    expect((await ops(app)).map((o) => o.op)).toEqual(["add", "add", "duplicate", "remove"]);
    expect((await ops(app))[2]).toEqual({ op: "duplicate", index: 0 });
    expect((await ops(app))[3]).toEqual({ op: "remove", index: 7 });
  });

  test("edits save one key each: name, output, what goes in, filters, an option", async ({ app, page }) => {
    await open(app, page, yard);
    const name = main(page).getByLabel("Name");
    await name.fill("Mac");
    await name.press("Enter");
    await expect(row(page, "Mac")).toHaveAttribute("aria-selected", "true");
    await page.locator("#export-output").fill("out/mac/Yard Day.zip");
    await page.locator("#export-output").blur();
    await main(page).getByLabel("Also include").fill("*.json");
    await main(page).getByLabel("Also include").press("Enter");
    // Leaving a field unchanged saves nothing.
    await main(page).getByLabel("Leave out").focus();
    await main(page).getByLabel("Leave out").blur();
    // What goes in: the chosen scenes.
    const what = main(page).getByRole("radiogroup", { name: "What goes in" });
    await expect(what.getByRole("radio", { name: "Everything" })).toHaveAttribute("aria-checked", "true");
    await what.getByRole("radio", { name: "Chosen scenes" }).click();
    const scenes = main(page).getByRole("group", { name: "Scenes" });
    await expect(scenes.locator("label")).toHaveCount(5);
    await scenes.locator("label", { hasText: "game/main.tscn" }).click();
    await scenes.locator("label", { hasText: "levels/yard.tscn" }).click();
    await what.getByRole("radio", { name: "Chosen resources" }).click();
    await expect(main(page).getByLabel(/^Resources/)).toHaveValue("game/main.tscn, levels/yard.tscn");
    // More options: the platform's own keys, as Godot keeps them.
    await main(page).getByRole("button", { name: /More options/ }).click();
    await main(page).locator("label.opt", { hasText: "display/high_res" }).locator("input").click({ force: true });
    await main(page).getByLabel("application/bundle_identifier").fill("games.yard.day.mac");
    await main(page).getByLabel("application/bundle_identifier").press("Enter");
    await main(page).getByLabel("codesign/codesign").fill("0");
    await main(page).getByLabel("codesign/codesign").press("Enter");
    await expect.poll(async () => (await ops(app)).length).toBe(10);
    expect(await ops(app)).toEqual([
      { op: "set", index: 0, key: "name", value: "Mac", option: false },
      { op: "set", index: 0, key: "export_path", value: "out/mac/Yard Day.zip", option: false },
      { op: "set", index: 0, key: "include_filter", value: "*.json", option: false },
      { op: "set", index: 0, key: "export_filter", value: "scenes", option: false },
      { op: "set", index: 0, key: "export_files", value: ["res://game/main.tscn"], option: false },
      { op: "set", index: 0, key: "export_files", value: ["res://game/main.tscn", "res://levels/yard.tscn"], option: false },
      { op: "set", index: 0, key: "export_filter", value: "resources", option: false },
      { op: "set", index: 0, key: "display/high_res", value: false, option: true },
      { op: "set", index: 0, key: "application/bundle_identifier", value: "games.yard.day.mac", option: true },
      { op: "set", index: 0, key: "codesign/codesign", value: 0, option: true },
    ]);
    // Every save carries the hash of the file it was read at.
    const bases = (await app.calls("export_presets_apply")).map((c) => c.args.base);
    expect(new Set(bases).size).toBe(bases.length);
  });

  test("a name another preset has is refused in one line, and nothing changes", async ({ app, page }) => {
    await open(app, page, yard);
    await main(page).getByLabel("Name").fill("Linux");
    await main(page).getByLabel("Name").press("Enter");
    const toast = page.locator("[data-sonner-toast][data-type=error]");
    await expect(toast).toContainText("Couldn't save the presets");
    await expect(toast).toContainText("Another preset is already named Linux.");
    await expect(rows(page).first()).toContainText("macOS");
  });

  test("Choose… keeps the file name and makes the folder relative to the project", async ({ app, page }) => {
    await mockExport(page, yard);
    await app.open({ view: "export", pick: `${PROJECT}/dist/mac` });
    await main(page).getByRole("button", { name: "Choose…" }).click();
    await expect(page.locator("#export-output")).toHaveValue("dist/mac/Yard Day.zip");
    expect(await ops(app)).toEqual([{ op: "set", index: 0, key: "export_path", value: "dist/mac/Yard Day.zip", option: false }]);
  });

  test("presets changed on disk meanwhile are shown as they are, with one line", async ({ app, page }) => {
    await open(app, page, yard);
    await expect(rows(page)).toHaveCount(5);
    // Godot rewrote the file: the hash the view holds is stale.
    await page.evaluate(() => (window as unknown as { __exportState: { version: number; presets: { name: string; fields: Record<string, unknown> }[] } }).__exportState.version++);
    await main(page).getByLabel("Leave out").fill("tests/*");
    await main(page).getByLabel("Leave out").press("Enter");
    await expect(page.locator("[data-sonner-toast]")).toContainText("The presets changed on disk");
    await expect(main(page).getByLabel("Leave out")).toHaveValue("addons/joinery/*, share/*, recipes/*, design/*, tests/*");
  });

  test("a presets file that can't be read says so, with Retry", async ({ app, page }) => {
    await mockExport(page, yard);
    await app.open({ view: "export", fail: { export_presets_read: "export_presets.cfg isn't text." } });
    await expect(main(page).getByRole("alert")).toHaveText("Couldn't read the export presets");
    await expect(main(page).getByRole("button", { name: "Retry" })).toBeVisible();
  });
});

test.describe("export: templates", () => {
  test("missing templates: the notice, Export off, a pack still offered", async ({ app, page }) => {
    await open(app, page, { ...yard, templates: false, otherVersions: ["4.6.stable"] });
    const notice = main(page).locator(".notice");
    await expect(notice).toContainText("Export templates for Godot 4.7.2 aren't installed");
    await expect(notice.locator(".mono")).toHaveText("~/.local/share/godot/export_templates/4.7.2.stable");
    await expect(exportBtn(page)).toBeDisabled();
    await expect(exportBtn(page)).toHaveAttribute("title", "Its export templates aren't installed");
    await expect(main(page)).toContainText("Templates for 4.6.stable are installed. They don't fit this editor");
    // Joinery's editor is a custom build: the stock templates fit, without its three engine fixes.
    await expect(main(page)).toContainText("Stock Godot 4.7.2 templates fit. Three fixes in Joinery's editor aren't in them");
    await notice.getByRole("button", { name: "Show folder" }).click();
    expect(await app.calls("export_show_templates_folder")).toHaveLength(1);
    // The game's data alone needs no templates.
    await main(page).getByRole("button", { name: "Export pack" }).click();
    await expect.poll(() => starts(app)).toEqual([[{ preset: "macOS", mode: "pack" }]]);
    await expect(dock(page)).toContainText("Exporting macOS");
    await expect(dock(page)).toContainText("Pack");
  });

  test("Install from file… installs the picked archive, and Export is on", async ({ app, page }) => {
    await mockExport(page, { ...yard, templates: false });
    await app.open({ view: "export", pick: "/home/dev/Downloads/Godot_v4.7.2-stable_export_templates.tpz" });
    await main(page).getByRole("button", { name: "Install from file…" }).click();
    await expect.poll(async () => (await app.calls("export_templates_install")).map((c) => c.args)).toEqual([{ project: PROJECT, file: "/home/dev/Downloads/Godot_v4.7.2-stable_export_templates.tpz" }]);
    await expect(main(page).locator(".notice")).toHaveCount(0);
    await expect(exportBtn(page)).toBeEnabled();
    await expect(page.locator("[data-sonner-toast]")).toContainText("Export templates for Godot 4.7.2 installed");
    // Nothing was fetched: the only way in is the file the user picked.
    expect((await app.calls()).filter((c) => /download|fetch|http/i.test(c.cmd))).toEqual([]);
  });

  test("an archive for another version is refused in Godot's terms", async ({ app, page }) => {
    await mockExport(page, { ...yard, templates: false });
    await app.open({ view: "export", pick: "/home/dev/Downloads/old_templates.tpz" });
    await main(page).getByRole("button", { name: "Install from file…" }).click();
    const toast = page.locator("[data-sonner-toast][data-type=error]");
    await expect(toast).toContainText("Couldn't install the templates");
    await expect(toast).toContainText("These templates are for Godot 4.6.stable. This editor needs 4.7.2.stable.");
    await expect(main(page).locator(".notice")).toBeVisible();
    await expect(exportBtn(page)).toBeDisabled();
  });

  test("picking no file installs nothing", async ({ app, page }) => {
    await open(app, page, { ...yard, templates: false });
    await main(page).getByRole("button", { name: "Install from file…" }).click();
    await page.waitForTimeout(100);
    expect(await app.calls("export_templates_install")).toHaveLength(0);
  });

  test("macOS without ETC2 ASTC: a warning that turns it on", async ({ app, page }) => {
    await open(app, page, { ...yard, etc2: false });
    const notice = main(page).locator(".notice");
    await expect(notice).toContainText("macOS for Apple silicon needs Import ETC2 ASTC");
    // Only macOS presets carry it.
    await row(page, "Linux").first().click();
    await expect(main(page).locator(".notice")).toHaveCount(0);
    await row(page, "macOS").click();
    await notice.getByRole("button", { name: "Turn on" }).click();
    await expect.poll(async () => (await app.calls("export_turn_on_etc2_astc")).map((c) => c.args)).toEqual([{ project: PROJECT }]);
    await expect(main(page).locator(".notice")).toHaveCount(0);
    await expect(page.locator("[data-sonner-toast]")).toContainText("Import ETC2 ASTC is on");
  });
});

test.describe("export: the run", () => {
  test("Export starts the chosen preset in the chosen mode; the dock shows progress and the live log", async ({ app, page }) => {
    await open(app, page, yard);
    const build = main(page).getByRole("radiogroup", { name: "Build" });
    await expect(build.getByRole("radio", { name: "Release" })).toHaveAttribute("aria-checked", "true");
    await build.getByRole("radio", { name: "Debug" }).click();
    await exportBtn(page).click();
    await expect.poll(() => starts(app)).toEqual([[{ preset: "macOS", mode: "debug" }]]);
    const run = (await currentRun(page))!;
    await expect(dock(page)).toContainText("Exporting macOS");
    await expect(dock(page).locator(".meta")).toHaveText(/^Debug · 0% · \d+:\d\d$/);
    await progress(emitter(app), run);
    await expect(dock(page).locator(".meta")).toHaveText(/^Debug · 38% · \d+:\d\d$/);
    await expect(dock(page).getByRole("progressbar")).toHaveAttribute("aria-valuenow", "38");
    const log = dock(page).getByLabel("Export log");
    await expect(log).toContainText("[ DONE ] first_scan_filesystem");
    await expect(log).toContainText("Storing File: res://.godot/imported/bee_buzz.wav-0c7d41.sample");
    // The preset says it is exporting; nothing else can start meanwhile.
    await expect(row(page, "macOS").getByRole("img", { name: "Exporting" })).toBeVisible();
    await expect(exportBtn(page)).toBeDisabled();
    await expect(page.getByRole("button", { name: "Export all" })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Remove preset" })).toBeDisabled();
    // The mode is remembered.
    await expect.poll(() => page.evaluate(() => localStorage.getItem("joinery.exportMode"))).toBe("debug");
  });

  test("Stop cancels the run; a stop is no failure and leaves no result", async ({ app, page }) => {
    await open(app, page, yard);
    await exportBtn(page).click();
    await progress(emitter(app), (await currentRun(page))!);
    await dock(page).getByRole("button", { name: "Stop" }).click();
    await expect.poll(async () => (await app.calls("export_cancel")).length).toBe(1);
    await expect(dock(page)).toHaveCount(0);
    await expect(page.locator("[data-sonner-toast][data-type=error]")).toHaveCount(0);
    await expect(row(page, "macOS").getByRole("img")).toHaveCount(0);
    await expect(exportBtn(page)).toBeEnabled();
  });

  test("finished: the file, its size and time, Reveal in Finder and the log", async ({ app, page }) => {
    await open(app, page, yard);
    await exportBtn(page).click();
    const run = (await currentRun(page))!;
    await progress(emitter(app), run);
    await finish(page, emitter(app), run, [jobResult(run, 0)]);
    await expect(dock(page)).toContainText("Yard Day.zip exported");
    await expect(dock(page).locator(".meta").first()).toHaveText("212 MB · 1m 48s");
    await expect(dock(page).locator(".where")).toHaveText("build/macos");
    await expect(row(page, "macOS").getByRole("img", { name: "Exported" })).toBeVisible();
    await expect(main(page).locator(".head")).toContainText("Exported just now");
    await dock(page).getByRole("button", { name: "Reveal in Finder" }).click();
    expect((await app.calls("export_reveal")).map((c) => c.args)).toEqual([{ path: `${PROJECT}/build/macos/Yard Day.zip` }]);
    await dock(page).getByRole("button", { name: "Show log" }).click();
    await expect(dock(page).getByLabel("Export log")).toContainText("Started Packing (102 steps)");
    await dock(page).getByRole("button", { name: "Hide log" }).click();
    await expect(dock(page).getByLabel("Export log")).toHaveCount(0);
    await expect(exportBtn(page)).toBeEnabled();
  });

  test("failed: one line and a hint, Details with the command and log, Retry", async ({ app, page }) => {
    await open(app, page, yard);
    await exportBtn(page).click();
    const run = (await currentRun(page))!;
    const log = `ERROR: Cannot export project with preset "macOS" due to configuration errors:\n${ETC2_REASON}\n\n   at: _fs_changed (editor/editor_node.cpp:1431)\nERROR: Project export for preset "macOS" failed.`;
    await finish(page, emitter(app), run, [jobResult(run, 0, { ok: false, code: 1, size_bytes: 0, files: [], reason: ETC2_REASON, log })]);
    await expect(dock(page).getByRole("alert")).toHaveText("macOS needs ETC2 ASTC textures turned on");
    await expect(dock(page)).toContainText("Turn on Import ETC2 ASTC in the preset's warning, then try again");
    // Never Godot's output in the view.
    await expect(dock(page)).not.toContainText("editor_node.cpp");
    await expect(row(page, "macOS").getByRole("img", { name: "Failed" })).toBeVisible();
    await dock(page).getByRole("button", { name: "Details" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet).toContainText("--export-release");
    await expect(sheet).toContainText("1");
    await expect(sheet).toContainText("editor_node.cpp:1431");
    await page.keyboard.press("Escape");
    await dock(page).getByRole("button", { name: "Retry" }).click();
    await expect.poll(async () => (await starts(app)).length).toBe(2);
    expect((await starts(app))[1]).toEqual([{ preset: "macOS", mode: "release" }]);
    await expect(dock(page)).toContainText("Exporting macOS");
  });

  test("missing templates as a failure names them, not a path dump", async ({ app, page }) => {
    await open(app, page, yard);
    await exportBtn(page).click();
    const run = (await currentRun(page))!;
    const reason = "No export template found at the expected path:\n/home/dev/.local/share/godot/export_templates/4.7.2.stable/macos.zip";
    await finish(page, emitter(app), run, [jobResult(run, 0, { ok: false, code: 1, size_bytes: 0, files: [], reason, missing_templates: true, log: reason })]);
    await expect(dock(page).getByRole("alert")).toHaveText("macOS needs export templates for Godot 4.7.2");
    await expect(dock(page)).toContainText("Install them from a file, then try again");
  });

  test("Export all runs every preset in turn and lists how each ended", async ({ app, page }) => {
    await open(app, page, yard);
    await page.getByRole("button", { name: "Export all" }).click();
    await expect.poll(() => starts(app)).toEqual([YARD_PRESETS.map((p) => ({ preset: p.name, mode: "release" }))]);
    const run = (await currentRun(page))!;
    await expect(dock(page).locator(".meta")).toContainText("1 of 5");
    await app.emit("export://job", jobResult(run, 0));
    await app.emit("export://log", { id: run.id, job: 1, stream: "out", line: "[   0% ] savepack | Started Packing (90 steps)" });
    await expect(dock(page)).toContainText("Exporting Windows Desktop");
    await expect(dock(page).locator(".meta")).toContainText("2 of 5");
    await expect(row(page, "Windows Desktop").getByRole("img", { name: "Exporting" })).toBeVisible();
    const results = run.jobs.map((_, i) => (i === 3 ? jobResult(run, i, { ok: false, code: 1, size_bytes: 0, files: [], reason: "Failed to sign.", log: "ERROR: Failed to sign." }) : jobResult(run, i, { size_bytes: (i + 1) * 1024 * 1024, duration_ms: 20_000 })));
    await page.evaluate(() => ((window as unknown as { __exportState: { run: unknown } }).__exportState.run = null));
    for (const r of results.slice(1)) await app.emit("export://job", r);
    await app.emit("export://exit", { id: run.id, project: PROJECT, ok: false, cancelled: false, duration_ms: 100_000, results });
    await expect(dock(page).locator(".line")).toHaveCount(5);
    await expect(dock(page).locator(".line").nth(1)).toContainText("Yard Day.exe exported");
    await expect(dock(page).locator(".line").nth(1)).toContainText("2.0 MB · 20s");
    await expect(dock(page).getByRole("alert")).toHaveText("Web didn't export");
    await expect(dock(page)).toContainText("Failed to sign.");
    await expect(dock(page).getByRole("button", { name: "Reveal in Finder" })).toHaveCount(4);
    await expect(dock(page).getByRole("button", { name: "Retry" })).toHaveCount(1);
    await expect(row(page, "Web").getByRole("img", { name: "Failed" })).toBeVisible();
  });

  test("an export that can't start is one toast with Retry", async ({ app, page }) => {
    await open(app, page, { ...yard, startFails: "No Godot editor found." });
    await exportBtn(page).click();
    const toast = page.locator("[data-sonner-toast][data-type=error]");
    await expect(toast).toContainText("Couldn't start the export");
    await expect(dock(page)).toHaveCount(0);
  });

  test("away from the tab, the ending is a toast", async ({ app, page }) => {
    await open(app, page, yard);
    await exportBtn(page).click();
    const run = (await currentRun(page))!;
    await page.keyboard.press("ControlOrMeta+1");
    await finish(page, emitter(app), run, [jobResult(run, 0)]);
    await expect(page.locator("[data-sonner-toast]")).toContainText("macOS exported");
    // Back on the tab, the result is still docked.
    await page.keyboard.press("ControlOrMeta+8");
    await expect(dock(page)).toContainText("Yard Day.zip exported");
  });

  test("a run still going after a reload is picked up", async ({ app, page }) => {
    await open(app, page, yard);
    await exportBtn(page).click();
    await expect(dock(page)).toContainText("Exporting macOS");
    const run = (await currentRun(page))!;
    // The page starts again; the backend still exports.
    await page.addInitScript((r) => {
      const w = window as unknown as { __export: (cmd: string, args: Record<string, unknown>) => unknown; __exportState: { run: unknown } };
      const inner = w.__export;
      w.__exportState.run = r;
      w.__export = inner;
    }, run);
    await page.reload();
    await page.locator('body[data-ready="true"]').waitFor();
    await page.keyboard.press("ControlOrMeta+8");
    await expect(dock(page)).toContainText("Exporting macOS");
  });
});
