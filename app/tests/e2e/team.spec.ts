// The Team tab (ADR 0100, design/collab version A) against real `joinery team activity`
// output (tests/fixtures/team, made by tests/make-team-fixtures.py from throwaway repos):
// every screen in dark and light, Pull / Push / Fetch with streamed progress, Accept
// into main, a branch per chat, choosing between versions, the lock prompt, and
// "Share with a team…" before the project has a remote. No control can force a push.
import { mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { CIGARETTE_TX, expect, PROJECT, test, type AppDriver, type MockOptions } from "./mock";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => JSON.parse(readFileSync(join(HERE, "..", "fixtures", "team", `${name}.json`), "utf8"));
const CHOSEN = join(HERE, "..", "..", "..", "design", "collab");
/** The fixtures' clock: 2026-11-30 13:04 UTC. */
const NOW = 1796043840;

async function openTeam(app: AppDriver, page: Page, state: string, opts: MockOptions & { run?: Record<string, unknown>; after?: Record<string, unknown>; team?: unknown } = {}) {
  await page.clock.setFixedTime(new Date(NOW * 1000));
  await page.addInitScript(
    ([team, run, after]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__team = team;
      w.__teamRun = run;
      w.__teamAfter = after;
    },
    [opts.team ?? (state === "none" ? undefined : fixture(state)), opts.run ?? {}, opts.after ?? {}] as const,
  );
  await app.open(opts);
}

const tab = (page: Page) => page.getByRole("navigation", { name: "Views" }).getByRole("button", { name: /^Team/ });
const bar = (page: Page) => page.getByRole("group", { name: "Sync" });
const pane = (page: Page) => page.getByRole("complementary", { name: "Team" });

async function shoot(page: Page, name: string, theme: "dark" | "light", chosen = false) {
  await page.mouse.move(0, 899);
  await expect(page).toHaveScreenshot(`team-${name}-${theme}.png`, { animations: "disabled" });
  if (chosen) {
    mkdirSync(CHOSEN, { recursive: true });
    await page.screenshot({ path: join(CHOSEN, `chosen-${name}-${theme}.png`), animations: "disabled" });
  }
}

test.describe("team tab", () => {
  test("before a remote the Team tab offers Share with a team…; after it shows the team, at ⌘7 and in the menu", async ({ app, page }) => {
    await openTeam(app, page, "none", { settings: { "write:team_connect": { connected: true, remote: "git@example.org:studio/yard-day.git", message: "Connected. Pull to bring in your teammates' work." } } });
    // Always there, and it says what to do first; no right pane yet.
    await tab(page).click();
    await expect(page.getByRole("heading", { name: "This project isn't shared yet" })).toBeVisible();
    await expect(pane(page)).toHaveCount(0);
    await page.getByRole("main").getByRole("button", { name: "Share with a team…" }).click();
    await expect(page.getByRole("dialog", { name: "Share with a team" })).toBeVisible();
    await page.keyboard.press("Escape");
    // The project menu offers it too.
    await page.locator(".side").getByRole("button", { name: /Yard Day/ }).first().click();
    await page.getByRole("menuitem", { name: "Share with a team…" }).click();
    const dialog = page.getByRole("dialog", { name: "Share with a team" });
    await expect(dialog).toBeVisible();
    await dialog.getByLabel("Remote address").fill("git@example.org:studio/yard-day.git");
    await expect(dialog.locator(".cmd")).toHaveText("git remote add origin git@example.org:studio/yard-day.git");
    await page.evaluate((t) => ((window as unknown as { __team: unknown }).__team = t), fixture("ahead"));
    await dialog.getByRole("button", { name: "Add a remote" }).click();
    expect((await app.calls("settings_write")).at(-1)!.args).toEqual({ project: PROJECT, key: "team_connect", value: "git@example.org:studio/yard-day.git" });
    await expect(dialog).toHaveCount(0);
    await expect(tab(page)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Team", exact: true })).toBeVisible();
    // The seventh tab, so ⌘7 goes there and the menu bar lists it.
    await page.keyboard.press("ControlOrMeta+1");
    await page.keyboard.press("ControlOrMeta+7");
    await expect(tab(page)).toHaveAttribute("aria-current", "page");
    const menus = await app.calls("set_menu_bindings");
    expect((menus.at(-1)!.args as { tabs: string[] }).tabs).toContain("Team");
  });

  test("Settings → Team: Share with a team… opens the same dialog", async ({ app, page }) => {
    await openTeam(app, page, "none", { view: "settings" });
    await page.getByRole("tab", { name: "Team", exact: true }).click();
    await page.getByRole("button", { name: "Share with a team…" }).click();
    await expect(page.getByRole("dialog", { name: "Share with a team" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("ahead: Push is the one primary action, streamed step by step", async ({ app, page }) => {
    await openTeam(app, page, "ahead", { view: "team", delay: { team_run: 600 }, run: { push: { state: "pushed", count: 2, message: "Pushed 2 changes." } }, after: { push: fixture("review") } });
    await expect(bar(page)).toContainText("Ahead of origin/main");
    await expect(page.getByText("Only on this computer · 2")).toBeVisible();
    await expect(pane(page).locator(".mate b").first()).toHaveText("Mira");
    const push = bar(page).getByRole("button", { name: /^Push/ });
    await expect(push).toHaveText("Push2");
    await push.click();
    await app.emit("team://progress", { project: PROJECT, action: "push", step: "push", text: "Pushing 2 changes to origin" });
    await expect(bar(page).getByRole("status")).toHaveText("Pushing 2 changes to origin");
    await expect(push).toBeDisabled();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Pushed 2 changes." })).toBeVisible();
    await expect(bar(page)).toContainText("Up to date with origin/main");
    expect((await app.calls("team_run")).map((c) => c.args)).toEqual([{ project: PROJECT, action: { kind: "push" } }]);
  });

  test("behind: Pull, with the incoming rows dashed", async ({ app, page }) => {
    await openTeam(app, page, "behind", { view: "team", run: { pull: { state: "pulled", message: "Pulled 3 changes from Theo and Mira." } }, after: { pull: fixture("review") } });
    await expect(bar(page)).toContainText("Behind origin/main");
    await expect(page.getByText("On origin, not here yet · 3")).toBeVisible();
    await expect(tab(page)).toHaveText("Team3");
    await bar(page).getByRole("button", { name: /^Pull/ }).click();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Pulled 3 changes from Theo and Mira." })).toBeVisible();
  });

  test("diverged: Pull first, then push; never a force push anywhere", async ({ app, page }) => {
    await openTeam(app, page, "diverged", { view: "team" });
    await expect(bar(page)).toContainText("Ahead and behind origin/main");
    await expect(bar(page)).toContainText("Pull first, then push");
    await expect(bar(page).getByRole("button", { name: /^Push/ })).toBeDisabled();
    await expect(bar(page).getByRole("button", { name: /^Pull/ })).toBeEnabled();
    // What Pull will ask of you, before you pull.
    await expect(page.getByRole("note")).toContainText("Mira changed beehive.blend and yard.tscn, which you also changed");
    await expect(page.getByText(/force/i)).toHaveCount(0);
    await page.getByRole("button", { name: "Branch main" }).click();
    await expect(page.getByRole("menu")).not.toContainText(/force/i);
  });

  test("a teammate's branch shared for review: Accept into main", async ({ app, page }) => {
    await openTeam(app, page, "review", { view: "team", run: { accept_branch: { state: "accepted", message: "Accepted mira/beehive-remake into main: 3 changes from Mira." } }, after: { accept_branch: fixture("ahead") } });
    await expect(page.getByText("Shared for review · 1")).toBeVisible();
    await page.getByRole("button", { name: /Beehive remake/ }).click();
    await expect(pane(page)).toContainText("Shared for review by Mira");
    await expect(pane(page)).toContainText("3 files merge cleanly");
    await expect(pane(page)).toContainText("Kept the hive's size");
    await pane(page).getByRole("button", { name: "Accept into main" }).click();
    // Held for the Undo window like any decision: nothing merged yet.
    await expect(page.locator("[data-sonner-toast]", { hasText: "Accepting mira/beehive-remake into main" }).getByRole("button", { name: "Undo" })).toBeVisible();
    expect(await app.calls("team_run")).toHaveLength(0);
    await expect.poll(async () => (await app.calls("team_run")).length, { timeout: 10_000 }).toBe(1);
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "accept_branch", value: "mira/beehive-remake" } });
    await expect(page.locator("[data-sonner-toast]", { hasText: "Accepted mira/beehive-remake into main" })).toBeVisible();
    await expect(pane(page).getByRole("heading", { name: "Teammates" })).toBeVisible();
  });

  test("Accept into main: Undo in the window calls it off", async ({ app, page }) => {
    await openTeam(app, page, "review", { view: "team" });
    await page.getByRole("button", { name: /Beehive remake/ }).click();
    await pane(page).getByRole("button", { name: "Accept into main" }).click();
    await pane(page).getByRole("button", { name: "Undo accept" }).click();
    await expect(page.locator("[data-sonner-toast]", { hasText: "Accept undone" })).toBeVisible();
    await page.waitForTimeout(5000);
    expect(await app.calls("team_run")).toHaveLength(0);
    await expect(pane(page).getByRole("button", { name: "Accept into main" })).toBeEnabled();
  });

  test("Work on a branch: opt-in, named for the chat", async ({ app, page }) => {
    await openTeam(app, page, "review", { view: "team", run: { start_branch: { branch: "chat/x", started: true, message: "Started chat/x." } } });
    await page.getByRole("button", { name: "Branch main" }).click();
    await page.getByRole("menuitem", { name: "Work on a branch…" }).click();
    const name = page.getByLabel("Branch name");
    await expect(name).toHaveValue(/^chat\/[a-z0-9-]+$/);
    await name.fill("chat/day-night-sky");
    await page.getByRole("button", { name: "Start branch" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "start_branch", value: "chat/day-night-sky" } });
  });

  test("offline: Try again fetches", async ({ app, page }) => {
    await openTeam(app, page, "offline", { view: "team" });
    await expect(bar(page)).toContainText("Can't reach origin");
    await expect(bar(page)).toContainText("2 changes push when it's back");
    await expect(page.getByText("Working offline. Accepted changes still commit here.")).toBeVisible();
    await bar(page).getByRole("button", { name: "Try again" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "fetch" } });
  });

  test("choosing a version Review lists goes through Review's Accept: held for Undo, then sent", async ({ app, page }) => {
    const waiting = fixture("waiting");
    waiting.conflicts[0].id = CIGARETTE_TX;
    await openTeam(app, page, "waiting", { view: "team", team: waiting, pending: [CIGARETTE_TX] });
    await page.getByRole("button", { name: /Mira's beehive.png or yours/ }).click();
    await pane(page).getByRole("button", { name: "Use Mira's" }).click();
    // Settled in the Team tab at once, with Review's Undo toast; nothing sent yet.
    await expect(page.getByRole("button", { name: /Mira's beehive.png or yours/ })).toHaveCount(0);
    await expect(page.locator("[data-sonner-toast]", { hasText: "Accepted" }).getByRole("button", { name: "Undo" })).toBeVisible();
    expect(await app.calls("decide")).toHaveLength(0);
    // After the Undo window it is sent like any accepted change.
    await expect.poll(async () => (await app.calls("decide")).length, { timeout: 10_000 }).toBe(1);
    expect((await app.calls("decide"))[0].args).toEqual({ project: PROJECT, transactionId: CIGARETTE_TX, accept: true });
  });

  test("a teammate's version waits: Use Mira's, Keep mine, or Resolve myself", async ({ app, page }) => {
    const waiting = fixture("waiting");
    const id = waiting.conflicts[0].id as string;
    await openTeam(app, page, "waiting", { view: "team", answers: { decide: { transaction_id: id, state: "accepted", changes: [], steps: [] } } });
    await expect(bar(page)).toContainText("Mira's version waits for you");
    await expect(bar(page)).toContainText("Push waits until you decide");
    await page.getByRole("button", { name: /Mira's beehive.png or yours/ }).click();
    await expect(pane(page)).toContainText("art/beehive.png");
    await pane(page).getByRole("button", { name: "Resolve myself" }).click();
    await expect(page.getByRole("radiogroup", { name: "Versions of art/beehive.png" })).toBeVisible();
    await page.locator("main").getByRole("button", { name: "Use Mira's" }).click();
    expect((await app.calls("decide")).at(-1)!.args).toEqual({ project: PROJECT, transactionId: id, accept: true });
  });

  test("locks ask each time before a binary opens in its tool", async ({ app, page }) => {
    await openTeam(app, page, "review", { view: "assets", previewFiles: true, run: { lock: { locked: "art/sources/cube.blend", message: "Locked art/sources/cube.blend." } } });
    await page.locator('.acard[data-item="art/props/cube.glb"]').click();
    await page.locator(".float-open").getByRole("button", { name: "Open in Blender" }).click();
    const ask = page.getByRole("alertdialog", { name: /Lock cube.blend/ });
    await expect(ask).toBeVisible();
    expect(await app.calls("open_in_app")).toHaveLength(0);
    await ask.getByRole("button", { name: "Lock it" }).click();
    await expect.poll(async () => (await app.calls("open_in_app")).length).toBe(1);
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "lock", value: "art/sources/cube.blend" } });
  });

  test("Settings → Team: a branch per chat (off) and locks (ask each time)", async ({ app, page }) => {
    await openTeam(app, page, "review", { view: "settings", settings: { "read:team": { state: "ready", connected: true, remote: "git@example.org:studio/yard-day.git", teammates: [] } }, run: { branch_per_chat: { branch_per_chat: true, lock_binaries: "ask" } } });
    await page.getByRole("tab", { name: "Team", exact: true }).click();
    const perChat = page.getByRole("switch", { name: "A branch for each new chat" });
    await expect(perChat).not.toBeChecked();
    await expect(page.getByRole("combobox", { name: "Lock models and paintings" })).toHaveValue("ask");
    // The switch shows what the team settings say once the run is read back (the mock's stay off).
    await perChat.click();
    await expect.poll(async () => (await app.calls("team_run")).length).toBeGreaterThan(0);
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "branch_per_chat", value: true } });
  });

  for (const theme of ["dark", "light"] as const) {
    test.describe(`screens, ${theme}`, () => {
      for (const state of ["ahead", "behind", "diverged", "offline"]) {
        test(state, async ({ app, page }) => {
          await openTeam(app, page, state, { view: "team", theme });
          await expect(page.getByRole("heading", { name: "Teammates" })).toBeVisible();
          await shoot(page, state, theme, true);
        });
      }
      test("review", async ({ app, page }) => {
        await openTeam(app, page, "review", { view: "team", theme });
        await page.getByRole("button", { name: /Beehive remake/ }).click();
        await expect(pane(page)).toContainText("Shared for review by Mira");
        await shoot(page, "review", theme, true);
      });
      test("waiting", async ({ app, page }) => {
        await openTeam(app, page, "waiting", { view: "team", theme, previewFiles: true });
        await page.getByRole("button", { name: /Mira's beehive.png or yours/ }).click();
        await expect(pane(page)).toContainText("Waiting for you");
        await shoot(page, "waiting", theme, true);
      });
      test("asset", async ({ app, page }) => {
        await openTeam(app, page, "waiting", { view: "team", theme, previewFiles: true });
        await page.getByRole("button", { name: /Mira's beehive.png or yours/ }).click();
        await pane(page).getByRole("button", { name: "Resolve myself" }).click();
        await expect(page.getByRole("radiogroup")).toBeVisible();
        await shoot(page, "asset", theme, true);
      });
      test("progress", async ({ app, page }) => {
        await openTeam(app, page, "behind", { view: "team", theme, delay: { team_run: 60_000 }, run: { pull: {} } });
        await bar(page).getByRole("button", { name: /^Pull/ }).click();
        await app.emit("team://progress", { project: PROJECT, action: "pull", step: "merge", text: "Bringing in 3 changes from Theo and Mira" });
        await expect(bar(page).getByRole("status")).toHaveText("Bringing in 3 changes from Theo and Mira");
        await shoot(page, "progress", theme);
      });
      test("noremote", async ({ app, page }) => {
        await openTeam(app, page, "none", { view: "timeline", theme });
        await page.locator(".side").getByRole("button", { name: /Yard Day/ }).first().click();
        await page.getByRole("menuitem", { name: "Share with a team…" }).click();
        await expect(page.getByRole("dialog", { name: "Share with a team" })).toBeVisible();
        await shoot(page, "noremote", theme, true);
      });
      test("lock", async ({ app, page }) => {
        await openTeam(app, page, "review", { view: "assets", theme, previewFiles: true });
        await page.locator('.acard[data-item="art/props/cube.glb"]').click();
        await page.locator(".float-open").getByRole("button", { name: "Open in Blender" }).click();
        await expect(page.getByRole("alertdialog")).toBeVisible();
        // The dialog alone: the model viewer behind it keeps rendering.
        await expect(page.getByRole("alertdialog")).toHaveScreenshot(`team-lock-${theme}.png`, { animations: "disabled" });
      });
    });
  }
});
