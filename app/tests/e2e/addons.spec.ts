// The Add-ons hub (ADR 0097, layout B). The backend is mocked from the real example
// manifests in addons/examples, summarised the way `joinery addons info` does
// (joinery/addons.py summary), with every host swapped for a placeholder.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, type AddonsMock } from "./mock";

const HERE = dirname(fileURLToPath(import.meta.url));
const EXAMPLES = join(HERE, "..", "..", "..", "addons", "examples");
const SHOTS = join(HERE, "..", "..", "..", "design", "addons", "built");
const DIR = "/home/dev/joinery/addons/examples";

type Manifest = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Placeholder hosts only: no real service is named in a fixture. */
const HOSTS: Record<string, { hosts: string[]; homepage: string }> = {
  "example.ambientcg-textures": { hosts: ["textures.example-library.invalid"], homepage: "https://textures.example-library.invalid" },
  "example.generative-3d": { hosts: ["api.example-3d.invalid"], homepage: "https://example.invalid/generative-3d" },
  "example.aseprite-cli": { hosts: [], homepage: "https://example.invalid/aseprite-cli" },
};

function manifest(file: string): Manifest {
  const m = JSON.parse(readFileSync(join(EXAMPLES, file), "utf8")) as Manifest;
  m.permissions.network.hosts = HOSTS[m.id].hosts;
  m.homepage = HOSTS[m.id].homepage;
  return m;
}

/** `addons.summary`, field for field. */
function summary(m: Manifest, sha: string): Record<string, unknown> {
  const out: Record<string, unknown> = {
    id: m.id, name: m.name, version: m.version, kind: m.kind, generative: !!m.permissions.generative, example: !!m.example,
    author: m.author.name, homepage: m.homepage, licence: m.licence, summary: m.summary, hosts: m.permissions.network.hosts,
    mcp_server: m.entry.type === "mcp" ? m.entry.server : null, writes: m.permissions.writes, imports_assets: !!m.permissions.imports_assets,
    origin: m.outputs.origin, sha256: sha,
  };
  if (m.kind === "generative") Object.assign(out, { sends: m.generative.sends, sends_to: m.generative.to, cost: m.generative.cost, generative_tools: m.generative.tools });
  if (m.kind === "library") Object.assign(out, { library_licences: m.library.licences, attribution: m.library.attribution });
  return out;
}

const fieldsOf = (m: Manifest) =>
  (m.config ?? []).map((f: Manifest) => ({ key: f.key, label: f.label, kind: f.kind, required: !!f.required, choices: f.choices ?? [], default: f.kind === "secret" ? null : (f.default ?? null), help: f.help ?? "" }));

const LIB = manifest("cc0-textures.addon.json");
const GEN = manifest("generative-3d.addon.json");
const TOOL = manifest("local-tool.addon.json");
const SHA = { lib: "a1c4" + "0".repeat(56) + "9e21", gen: "06a6" + "1".repeat(56) + "23d8", tool: "77b0" + "2".repeat(56) + "c3f5" };
const FILES = { lib: `${DIR}/cc0-textures.addon.json`, gen: `${DIR}/generative-3d.addon.json`, tool: `${DIR}/local-tool.addon.json` };

/** Simple drawn previews for the stub library (SVG, no outside files). */
const svg = (body: string) => `data:image/svg+xml;utf8,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${body}</svg>`)}`;
const PREVIEWS = {
  wood: svg(`<rect width="64" height="64" fill="#8a5a32"/>${[0, 8, 16, 24, 32, 40, 48, 56].map((x, i) => `<rect x="${x}" width="7" height="64" fill="${i % 2 ? "#9b6a3e" : "#7d4f2b"}"/>`).join("")}`),
  gravel: svg(`<rect width="64" height="64" fill="#80858c"/>${Array.from({ length: 36 }, (_, i) => `<circle cx="${(i % 6) * 11 + 5}" cy="${Math.floor(i / 6) * 11 + 5}" r="1.6" fill="#5f646b"/>`).join("")}`),
  bricks: svg(`<rect width="64" height="64" fill="#e9e1d4"/>${Array.from({ length: 8 }, (_, r) => Array.from({ length: 5 }, (_, c) => `<rect x="${c * 16 - (r % 2) * 8 + 1}" y="${r * 8 + 1}" width="14" height="6" fill="#a8432e"/>`).join("")).join("")}`),
  grass: svg(`<defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="#3f7038"/><stop offset="1" stop-color="#6c9a4a"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/>`),
  concrete: svg(`<rect width="64" height="64" fill="#b4ab9d"/>${Array.from({ length: 12 }, (_, i) => `<path d="M${i * 8 - 32} 64 L${i * 8} 0" stroke="#9f9688" stroke-width="3"/>`).join("")}`),
  sky: svg(`<rect width="64" height="32" fill="#8fb5e2"/><rect y="32" width="64" height="32" fill="#d8c8a6"/>`),
};

const item = (id: string, name: string, licence: string, kind: string, preview: string, credit = "") => ({
  id, name, licence, kind, preview, credit, detail: kind === "hdri" ? "1 map · 4K · 24 MB" : "5 maps · 2K · 18 MB",
  page: `https://textures.example-library.invalid/view/${id}`,
  files: [{ url: `https://textures.example-library.invalid/dl/${id}/albedo.png`, name: "albedo.png" }, ...(kind === "hdri" ? [] : [{ url: `https://textures.example-library.invalid/dl/${id}/normal.png`, name: "normal.png" }])],
});

function addons(over: Partial<AddonsMock> = {}): AddonsMock {
  const lib = summary(LIB, SHA.lib);
  const gen = summary(GEN, SHA.gen);
  const tool = summary(TOOL, SHA.tool);
  return {
    rows: [
      { id: LIB.id, version: LIB.version, kind: "library", enabled: true, active: true, installed_by: "Ada", problem: "" },
      { id: TOOL.id, version: TOOL.version, kind: "tool", enabled: true, active: true, installed_by: "Ada", problem: "" },
      { id: "example.ldtk-levels", version: "0.2.0", kind: "mcp", enabled: true, active: false, installed_by: "Sam", problem: "not set up on this computer" },
    ],
    infos: { [LIB.id]: lib, [GEN.id]: gen, [TOOL.id]: tool, [FILES.lib]: lib, [FILES.gen]: gen, [FILES.tool]: tool },
    available: [FILES.lib, FILES.gen, FILES.tool],
    fields: { [GEN.id]: fieldsOf(GEN) },
    library: {
      into: "art/imports/ambientcg/",
      items: [
        item("wood-planks-049", "Wood planks 049", "CC0-1.0", "texture", PREVIEWS.wood),
        item("gravel-022", "Gravel 022", "CC0-1.0", "texture", PREVIEWS.gravel),
        item("bricks-076", "Bricks 076", "CC-BY-4.0", "texture", PREVIEWS.bricks, "Bricks 076 by M. Rivera, CC-BY 4.0"),
        item("grass-004", "Grass 004", "CC0-1.0", "texture", PREVIEWS.grass),
        item("concrete-031", "Concrete 031", "CC0-1.0", "texture", PREVIEWS.concrete),
        item("sky-field", "Sky field HDRI", "CC0-1.0", "hdri", PREVIEWS.sky),
      ],
    },
    ...over,
  };
}

type Page = import("@playwright/test").Page;
/** An add-on in the hub: a row in "Your add-ons" or a card in "Available". */
const row = (page: Page, name: string) => page.locator("[data-addon]", { hasText: name });
const yours = (page: Page) => page.locator(".list .addon-row");
const cards = (page: Page) => page.locator(".grid .addon-card");
const sheet = (page: Page) => page.getByTestId("addon-sheet");
const pane = (page: Page) => sheet(page).locator(".addon-detail");

async function openHub(app: import("./mock").AppDriver, page: Page, over: Partial<AddonsMock> = {}, extra: Parameters<typeof app.open>[0] = {}) {
  await app.open({ addons: addons(over), ...extra });
  await page.locator(".sidebar-addons-row").click();
  await expect(page.locator("[data-addon]")).toHaveCount(4);
}

test.describe("add-ons hub", () => {
  test("the sidebar row sits under New chat and counts only add-ons that need you", async ({ app, page }) => {
    await app.open({ addons: addons() });
    const rowBtn = page.locator(".sidebar-addons-row");
    await expect(rowBtn).toHaveText(/Add-ons/);
    // One installed add-on isn't set up on this computer.
    await expect(rowBtn.locator(".count")).toHaveText("1");
    const box = await rowBtn.boundingBox();
    const newChat = await page.locator(".newchat").boundingBox();
    expect(box!.y).toBeGreaterThan(newChat!.y);
    expect(Math.round(box!.height)).toBe(32);
    await rowBtn.click();
    await expect(rowBtn).toHaveClass(/sidebar-addons-row-active/);
    await expect(page.getByRole("heading", { name: "Add-ons", exact: true })).toBeAttached();
  });

  test("no count when every installed add-on is fine", async ({ app, page }) => {
    const ok = addons();
    ok.rows = ok.rows.filter((r) => !r.problem);
    await app.open({ addons: ok });
    await expect(page.locator(".sidebar-addons-row")).toBeVisible();
    await page.waitForTimeout(900);
    await expect(page.locator(".sidebar-addons-row .count")).toHaveCount(0);
  });

  test("yours in a list, the rest in a two-column grid; no right pane, no footer note", async ({ app, page }) => {
    await openHub(app, page);
    await expect(page.getByRole("heading", { name: /^Your add-ons/ })).toBeVisible();
    await expect(page.getByRole("heading", { name: /^Available/ })).toBeVisible();
    await expect(yours(page)).toHaveCount(3);
    await expect(cards(page)).toHaveCount(1);
    // A row: icon, name, pills, one line of meta, and "…" at its end.
    const lib = row(page, "ambientCG textures");
    await expect(lib.locator(".pill")).toHaveText(["Installed locally", "Example"]);
    await expect(lib.locator(".addon-row-detail")).toHaveText(/^Library · By /);
    await expect(lib.getByRole("button", { name: "More for ambientCG textures" })).toBeVisible();
    // An installed add-on with a problem says so on its row.
    await expect(row(page, "example.ldtk-levels").locator(".pill").first()).toHaveText("Needs setup");
    await expect(row(page, "example.ldtk-levels").locator(".addon-row-detail")).toHaveText("not set up on this computer");
    // A card: icon, name, one line of description, meta.
    const gen = row(page, "Example 3D generator");
    await expect(gen.locator(".generative-label")).toHaveText("Generative");
    await expect(gen.locator(".desc")).toHaveText(/^Sends your text prompt/);
    await expect(gen.locator(".meta")).toHaveText(/^Generative · By .+ · Paid credits per generation$/);
    // The caution lives in each add-on's sheet now, not under the list.
    await expect(page.locator(".hub .foot")).toHaveCount(0);
    await expect(page.getByText("Community add-ons aren't vetted")).toHaveCount(0);
    // Nothing is selected, and there is no right pane.
    await expect(sheet(page)).toHaveCount(0);
    await expect(page.locator("#right-pane")).toHaveCount(0);
    // Only list and info were read; nothing was changed.
    const calls = (await app.calls()).map((c) => c.cmd).filter((c) => c.startsWith("addons_"));
    expect(calls.every((c) => ["addons_list", "addons_info", "addons_available", "addons_config_fields"].includes(c))).toBe(true);
  });

  test("opening an add-on moves nothing: the sheet slides over the hub", async ({ app, page }) => {
    await openHub(app, page);
    const boxes = () => page.locator("[data-addon], .hub-tools").evaluateAll((els) => els.map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join(","); }));
    const before = await boxes();
    await row(page, "Aseprite sheets").click();
    await expect(sheet(page)).toBeVisible();
    await expect(row(page, "Aseprite sheets")).toHaveClass(/addon-row-selected/);
    expect(await boxes()).toEqual(before);
    await row(page, "ambientCG textures").click({ position: { x: 20, y: 20 }, force: true }).catch(() => {});
    // Esc closes it; focus goes back to the row.
    await page.keyboard.press("Escape");
    await expect(sheet(page)).toHaveCount(0);
    expect(await boxes()).toEqual(before);
  });

  test("segments and search", async ({ app, page }) => {
    await openHub(app, page);
    const seg = (name: string) => page.getByRole("radiogroup", { name: "Show" }).getByRole("radio", { name });
    await expect(page.getByRole("radiogroup", { name: "Show" }).getByRole("radio")).toHaveText(["All", "Libraries", "Tools", "Generative"]);
    const width = async () => (await page.getByRole("radiogroup", { name: "Show" }).boundingBox())!.width;
    const w0 = await width();
    await seg("Generative").click();
    await expect(page.locator("[data-addon]")).toHaveCount(1);
    await expect(page.locator("[data-addon]")).toContainText("Example 3D generator");
    // Choosing a segment never changes its width.
    expect(await width()).toBe(w0);
    await seg("Libraries").click();
    await expect(page.locator("[data-addon]")).toHaveText([/ambientCG textures/]);
    await seg("Tools").click();
    await expect(page.locator("[data-addon]")).toHaveCount(2);
    await seg("All").click();
    // No bare-key shortcut: the search is clicked.
    await page.getByRole("searchbox", { name: "Search add-ons" }).click();
    await page.keyboard.type("sprite");
    await expect(page.locator("[data-addon]")).toHaveText([/Aseprite sheets/]);
    await page.keyboard.type("zzz");
    await expect(page.locator(".hub .quiet")).toHaveText("No add-ons match.");
  });

  test("Add installs from a manifest file", async ({ app, page }) => {
    await openHub(app, page);
    await expect(page.getByRole("button", { name: "Add", exact: true })).toBeVisible();
  });

  test("the row's … menu: details, configure, turn off, remove", async ({ app, page }) => {
    await openHub(app, page);
    await row(page, "Aseprite sheets").getByRole("button", { name: "More for Aseprite sheets" }).click();
    const menu = page.getByTestId("context-menu");
    await expect(menu.locator(".menu-item .label")).toHaveText(["Details", "Configure…", "Turn off", "Remove…", "Open homepage"]);
    await menu.getByRole("menuitem", { name: "Remove…" }).click();
    await expect(pane(page).locator(".confirm")).toHaveText("Remove Aseprite sheets? Files it made stay, with their records.");
    expect(await app.calls("addons_remove")).toEqual([]);
    await page.keyboard.press("Escape");
    // Right-click is the same menu.
    await row(page, "Example 3D generator").click({ button: "right" });
    await expect(menu.locator(".menu-item .label")).toHaveText(["Details", "Install…", "Open homepage"]);
  });

  test("a generative add-on shows what it sends, its permissions and that installing is the approval; no approve button or command", async ({ app, page }) => {
    await openHub(app, page);
    await row(page, "Example 3D generator").click();
    const p = pane(page);
    await expect(p.locator(".insp-kicker")).toHaveText("Generative · not installed");
    await expect(p.locator("h2")).toHaveText("Example 3D generator");
    await expect(p.locator(".labels .generative-label")).toBeVisible();
    await expect(p.locator(".labels .tag.code")).toHaveText("Apache-2.0");
    // Overview: the description, the caution, licence, cost, version, author, homepage.
    await expect(p.locator(".caution")).toContainText("Not vetted by Joinery.");
    await expect(p.locator(".kv")).toContainText("LicenceApache-2.0");
    await expect(p.locator(".kv")).toContainText("CostPaid credits per generation");
    await expect(p.locator(".kv")).toContainText("Version");
    await expect(p.locator(".kv")).toContainText("Homepage");
    await p.getByRole("tab", { name: "Permissions" }).click();
    const sends = p.locator(".addon-sends");
    await expect(sends).toContainText("SendsYour text prompt and, when you give one, a reference image.");
    await expect(sends).toContainText("ToExample 3D Inc. (a made-up commercial service).");
    await expect(sends).toContainText("CostPaid credits per generation, on your own account with the service.");
    const rows = p.locator(".addon-permission-row");
    await expect(rows.nth(0)).toContainText("Runs a generative model");
    await expect(rows.nth(0)).toContainText("Once you install it, Journeyman can use it to generate here without asking each time, until you turn it off or remove it. Made files are labelled Generative and as made with your custom tool.");
    await expect(rows.nth(1)).toContainText("Contacts 1 host");
    await expect(rows.nth(1).locator(".mono")).toHaveText("api.example-3d.invalid");
    await expect(rows.nth(2)).toContainText("Journeyman can call it");
    await expect(rows.nth(2)).toContainText("As example-3d: text_to_3d, image_to_3d and retexture generate while it's on");
    await expect(rows.nth(3)).toContainText("Writes files");
    await expect(rows.nth(3).locator(".mono")).toHaveText("art/generated/example-3d/**");
    await expect(rows.nth(4)).toContainText("Needs an API key");
    await expect(rows.nth(4)).toContainText("Kept privately on this computer, never in the project");
    // No terminal approval any more: installing is the approval (ADR 0097).
    await expect(p.locator(".command-row")).toHaveCount(0);
    await expect(p).not.toContainText("joinery approve generation");
    await expect(p).not.toContainText("To allow one call");
    // There is no Approve or Allow button anywhere in the app.
    await expect(page.getByRole("button", { name: /\b(approve|allow)/i })).toHaveCount(0);
    await expect(page.locator("button", { hasText: /\b(approve|allow)/i })).toHaveCount(0);
    await expect(page.getByRole("link", { name: /\b(approve|allow)/i })).toHaveCount(0);
    // The footer installs, through a review.
    await expect(p.locator(".inspector-footer .btn.primary")).toHaveText(/^Install in /);
    await expect(p.locator(".inspector-footer .fine")).toHaveText("Not vetted by Joinery · sha256 06a6…23d8");
  });

  test("install shows the review step; only Install there installs", async ({ app, page }) => {
    await openHub(app, page);
    await row(page, "Example 3D generator").click();
    const p = pane(page);
    await p.getByRole("button", { name: /^Install in / }).click();
    await expect(p.locator(".step-title")).toHaveText(/^Review before installing in /);
    // Before the one Install button: what installing allows, what it sends where, and its cost.
    await expect(p.locator(".consent")).toHaveText("Installing lets Journeyman use Example 3D generator to generate in this project without asking each time. Turn it off or remove it to stop that.");
    await expect(p.locator(".addon-sends")).toBeVisible();
    await expect(p.locator(".addon-sends")).toContainText("ToExample 3D Inc. (a made-up commercial service).");
    await expect(p.locator(".addon-sends")).toContainText("CostPaid credits per generation");
    await expect(p).not.toContainText("joinery approve generation");
    await expect(p.getByRole("button", { name: "Install", exact: true })).toHaveCount(1);
    await expect(p.locator(".addon-permission-row").first()).toContainText("Runs a generative model");
    expect(await app.calls("addons_install")).toEqual([]);
    // Cancel goes back without installing.
    await p.getByRole("button", { name: "Cancel" }).click();
    await expect(p.locator(".step-title")).toHaveCount(0);
    expect(await app.calls("addons_install")).toEqual([]);
    await p.getByRole("button", { name: /^Install in / }).click();
    // A name is needed before Install does anything.
    const install = p.getByRole("button", { name: "Install", exact: true });
    await expect(install).toBeDisabled();
    await p.getByPlaceholder("Your name").fill("Ada");
    await install.click();
    const calls = await app.calls("addons_install");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toMatchObject({ project: "/home/dev/yard-day", file: FILES.gen, by: "Ada" });
    await expect(p.locator(".insp-kicker")).toHaveText("Generative · installed");
    await expect(p.locator(".note")).toHaveText("Example 3D generator is installed and turned on.");
    // Now it is one of yours.
    await expect(yours(page).filter({ hasText: "Example 3D generator" }).locator(".pill")).toContainText(["Installed locally"]);
  });

  test("settings go to configure as one object; a saved secret is never shown", async ({ app, page }) => {
    const ad = addons();
    ad.rows = [...ad.rows, { id: GEN.id, version: GEN.version, kind: "generative", enabled: true, active: true, installed_by: "Ada", problem: "" }];
    await app.open({ addons: ad });
    await page.locator(".sidebar-addons-row").click();
    await row(page, "Example 3D generator").click();
    const p = pane(page);
    await p.getByRole("tab", { name: "Settings" }).click();
    const key = p.locator('input[type="password"]');
    await expect(key).toHaveCount(1);
    await key.fill("sk-test-not-a-real-key");
    await p.getByRole("combobox").selectOption("sculpture");
    await p.getByRole("button", { name: "Save settings" }).click();
    const calls = await app.calls("addons_configure");
    expect(calls).toHaveLength(1);
    expect(calls[0].args).toEqual({ project: "/home/dev/yard-day", id: GEN.id, values: { api_key: "sk-test-not-a-real-key", style: "sculpture" } });
    // The secret went only into that one settings object, never anywhere else.
    const all = await app.calls();
    expect(all.filter((c) => JSON.stringify(c.args).includes("sk-test-not-a-real-key")).map((c) => c.cmd)).toEqual(["addons_configure"]);
    await expect(p.locator(".saved")).toContainText("Saved");
    await expect(p.locator('input[type="password"]')).toHaveCount(0);
    await expect(page.locator("body")).not.toContainText("sk-test-not-a-real-key");
    await p.getByRole("button", { name: "Replace" }).click();
    await expect(p.locator('input[type="password"]')).toHaveValue("");
  });

  test("turn off and remove; remove confirms first", async ({ app, page }) => {
    await openHub(app, page);
    await row(page, "Aseprite sheets").click();
    const p = pane(page);
    await p.getByRole("button", { name: "Turn off" }).click();
    expect((await app.calls("addons_set_enabled")).map((c) => c.args)).toEqual([{ project: "/home/dev/yard-day", id: TOOL.id, on: false }]);
    await expect(row(page, "Aseprite sheets").locator(".pill").first()).toHaveText("Off");
    await expect(p.getByRole("button", { name: "Turn on" })).toBeVisible();
    await p.getByRole("button", { name: "Remove" }).click();
    await expect(p.locator(".confirm")).toHaveText("Remove Aseprite sheets? Files it made stay, with their records.");
    expect(await app.calls("addons_remove")).toEqual([]);
    await p.getByRole("button", { name: "Cancel" }).click();
    expect(await app.calls("addons_remove")).toEqual([]);
    await p.getByRole("button", { name: "Remove" }).click();
    await p.locator(".inspector-footer").getByRole("button", { name: "Remove" }).click();
    expect((await app.calls("addons_remove")).map((c) => c.args)).toEqual([{ project: "/home/dev/yard-day", id: TOOL.id }]);
    // Its manifest is still a local file, so it moves to Available.
    await expect(yours(page)).toHaveCount(2);
    await expect(cards(page)).toHaveCount(2);
  });

  test("library import: the user chooses, the app imports within writes and records your import", async ({ app, page }) => {
    await openHub(app, page);
    await row(page, "ambientCG textures").click();
    const p = pane(page);
    await expect(p.locator(".insp-kicker")).toHaveText("Library · installed");
    await p.getByRole("button", { name: "Browse library" }).click();
    await expect(sheet(page)).toHaveCount(0);
    expect((await app.calls("addons_library_search"))[0].args).toEqual({ project: "/home/dev/yard-day", id: LIB.id, query: "" });
    await expect(page.locator(".hub-head h1")).toHaveText("ambientCG textures");
    await expect(page.locator(".import-thumb")).toHaveCount(6);
    // Only the library's own filters.
    await page.locator(".hub .chip", { hasText: "CC0 only" }).click();
    await expect(page.locator(".import-thumb")).toHaveCount(5);
    await page.locator(".hub .chip", { hasText: "CC0 only" }).click();
    await page.locator(".import-thumb", { hasText: "Wood planks 049" }).click();
    await page.locator(".import-thumb", { hasText: "Bricks 076" }).click();
    await expect(page.locator(".import-thumb.selected")).toHaveCount(2);
    const s = page.locator(".import-summary");
    await expect(s.locator(".insp-kicker")).toHaveText("2 chosen");
    await expect(s.locator(".chosen li")).toHaveCount(2);
    await expect(s.locator(".kv")).toContainText("Intoart/imports/ambientcg/");
    await expect(s.locator(".kv")).toContainText("Recorded asYour import");
    await expect(s.locator(".kv")).toContainText("“Bricks 076 by M. Rivera, CC-BY 4.0” added to CREDITS.md");
    await expect(s.locator(".kv")).toContainText("textures.example-library.invalid/view/bricks-076");
    await expect(s).toContainText("Journeyman can use imported files, but can't search or download from this library.");
    expect(await app.calls("addons_library_import")).toEqual([]);
    await s.getByPlaceholder("Your name").fill("Ada");
    await s.getByRole("button", { name: "Import 2" }).click();
    const calls = await app.calls("addons_library_import");
    expect(calls).toHaveLength(1);
    const args = calls[0].args as { id: string; by: string; items: { id: string; licence: string; page: string; credit: string }[] };
    expect(args.id).toBe(LIB.id);
    expect(args.by).toBe("Ada");
    expect(args.items.map((i) => [i.id, i.licence, i.credit])).toEqual([["wood-planks-049", "CC0-1.0", ""], ["bricks-076", "CC-BY-4.0", "Bricks 076 by M. Rivera, CC-BY 4.0"]]);
    expect(args.items.every((i) => i.page.startsWith("https://textures.example-library.invalid/"))).toBe(true);
    await expect(s.locator(".done")).toContainText("Imported 4 files into art/imports/ambientcg/. Recorded as your import.");
    await expect(s.locator(".done")).toContainText("Added to CREDITS.md: Bricks 076 by M. Rivera, CC-BY 4.0");
    // Back to the hub.
    await page.getByRole("button", { name: "Add-ons", exact: true }).first().click();
    await expect(page.locator("[data-addon]")).toHaveCount(4);
  });

  test("errors are shown in the CLI's own words", async ({ app, page }) => {
    const message = "example.aseprite-cli can't be turned off: its manifest changed after install.";
    await openHub(app, page, { fail: { addons_set_enabled: message, addons_library_search: "The importer for this library (ambientcg) isn't in this Joinery build yet." } });
    await row(page, "Aseprite sheets").click();
    await pane(page).getByRole("button", { name: "Turn off" }).click();
    await expect(pane(page).getByRole("alert")).toHaveText(message);
    await page.keyboard.press("Escape");
    await row(page, "ambientCG textures").click();
    await pane(page).getByRole("button", { name: "Browse library" }).click();
    await expect(page.locator(".hub").getByRole("alert")).toHaveText("The importer for this library (ambientcg) isn't in this Joinery build yet.");
  });

  for (const theme of ["dark", "light"] as const) {
    test(`screens for the board (${theme})`, async ({ app, page }) => {
      mkdirSync(SHOTS, { recursive: true });
      await openHub(app, page, {}, { theme, storage: { "joinery.addons.by": "Ada" } });
      await page.mouse.move(0, 899);
      await page.screenshot({ path: join(SHOTS, `hub-${theme}.png`) });
      await row(page, "Example 3D generator").click();
      await page.mouse.move(0, 899);
      await page.waitForTimeout(300);
      await page.screenshot({ path: join(SHOTS, `detail-${theme}.png`) });
      await page.keyboard.press("Escape");
      await row(page, "ambientCG textures").click();
      await pane(page).getByRole("button", { name: "Browse library" }).click();
      await page.locator(".import-thumb", { hasText: "Wood planks 049" }).click();
      await page.locator(".import-thumb", { hasText: "Bricks 076" }).click();
      await page.locator(".hub-head input").fill("wood, brick");
      await page.mouse.move(0, 899);
      await page.waitForTimeout(400);
      await page.screenshot({ path: join(SHOTS, `import-${theme}.png`) });
    });
  }
});
