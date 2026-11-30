// Journeyman settles a merge first; the user reviews it (ADR 0100 §11) against real
// `joinery team activity` output (tests/fixtures/team settling/settled/waiting, made by
// tests/make-team-fixtures.py with a fake agent's picks). Accept goes through Review's
// held decision; Discard and "Resolve myself" leave the per-file choice; Push waits.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Page } from "@playwright/test";
import { expect, PROJECT, test, type AppDriver, type MockOptions } from "./mock";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => JSON.parse(readFileSync(join(HERE, "..", "fixtures", "team", `${name}.json`), "utf8"));
const NOW = 1796043840;

async function openTeam(app: AppDriver, page: Page, team: unknown, opts: MockOptions & { run?: Record<string, unknown>; after?: Record<string, unknown> } = {}) {
  await page.clock.setFixedTime(new Date(NOW * 1000));
  await page.addInitScript(
    ([data, run, after]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__team = data;
      w.__teamRun = run;
      w.__teamAfter = after;
    },
    [team, opts.run ?? {}, opts.after ?? {}] as const,
  );
  await app.open({ view: "team", ...opts });
}

const bar = (page: Page) => page.getByRole("group", { name: "Sync" });
const pane = (page: Page) => page.getByRole("complementary", { name: "Team" });

test.describe("Journeyman settles a merge", () => {
  test("a pull that leaves files open asks the agent, and the Team view shows it being made", async ({ app, page }) => {
    const settling = fixture("settling");
    const pulled = { state: "pulled", count: 1, message: "Pulled 1 change from Mira.", settle: settling.settle, conflicts: [{ path: "art/beehive.png", kind: "binary" }] };
    await openTeam(app, page, fixture("behind"), { run: { pull: pulled }, after: { pull: settling } });
    await bar(page).getByRole("button", { name: /^Pull/ }).click();
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    const text = String((await app.calls("send_message"))[0].args.text);
    expect(text).toContain("team_conflicts");
    expect(text).toContain("team_settle");
    expect(text).toContain("never commit, merge or push");
    await expect(bar(page)).toContainText("Journeyman is settling Mira's changes");
    await expect(bar(page)).toContainText("Push waits until you accept");
    await expect(pane(page)).toContainText("Being made · Journeyman");
    await expect(pane(page).getByRole("list", { name: "Files to settle" })).toContainText("art/beehive.png");
    // One row stands for the merge: the per-file choice behind it is not shown twice.
    await expect(page.getByRole("button", { name: /Mira's beehive.png or yours/ })).toHaveCount(0);
  });

  test("Stop and resolve myself ends the turn and opens the chooser", async ({ app, page }) => {
    const settling = fixture("settling");
    const manual = fixture("waiting");
    manual.settle = { ...settling.settle, state: "manual" };
    manual.conflicts[0].id = settling.settle.id;
    await openTeam(app, page, settling, { run: { settle_stop: { settle: manual.settle } }, after: { settle_stop: manual } });
    await page.getByRole("button", { name: /Settle Mira's changes with yours/ }).click();
    await pane(page).getByRole("button", { name: "Stop and resolve myself" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "settle_stop", value: "" } });
    await expect(page.getByRole("radiogroup", { name: "Versions of art/beehive.png" })).toBeVisible();
  });

  test("the result: Yours, Mira's and Result, the reason, and Accept through Review", async ({ app, page }) => {
    const settled = fixture("settled");
    const id = settled.settle.settle_tx as string;
    await openTeam(app, page, settled, { answers: { decide: { transaction_id: id, state: "accepted", changes: [], steps: [] } } });
    await expect(bar(page)).toContainText("Journeyman settled the merge");
    await page.getByRole("button", { name: /Settle Mira's changes with yours/ }).click();
    await expect(pane(page)).toContainText("Waiting for you · Journeyman");
    await expect(pane(page)).toContainText("Mira's hex cells are the newer idea");
    for (const side of ["Yours", "Mira's", "Result"]) await expect(pane(page).getByText(side, { exact: true })).toBeVisible();
    await expect(pane(page)).toContainText("Nothing is committed or pushed until you accept");
    await pane(page).getByRole("button", { name: "Accept" }).click();
    expect((await app.calls("decide")).at(-1)!.args).toEqual({ project: PROJECT, transactionId: id, accept: true });
  });

  test("Resolve myself discards the result and opens the chooser on Journeyman's picks", async ({ app, page }) => {
    const settled = fixture("settled");
    const id = settled.settle.settle_tx as string;
    await openTeam(app, page, settled, { answers: { decide: { transaction_id: id, state: "rejected", changes: [], steps: [] } } });
    await page.getByRole("button", { name: /Settle Mira's changes with yours/ }).click();
    await pane(page).getByRole("button", { name: "Resolve myself" }).click();
    expect((await app.calls("decide")).at(-1)!.args).toEqual({ project: PROJECT, transactionId: id, accept: false });
    await expect(page.getByRole("radiogroup", { name: "Versions of art/beehive.png" })).toBeVisible();
    await expect(page.locator("main")).toContainText("Journeyman's pick: Use theirs");
  });

  test("no agent: the per-file choice says why", async ({ app, page }) => {
    await openTeam(app, page, fixture("waiting"));
    await page.getByRole("button", { name: /Mira's beehive.png or yours/ }).click();
    await pane(page).getByRole("button", { name: "Resolve myself" }).click();
    await expect(page.locator("main")).toContainText("Journeyman couldn't settle this: no agent is connected");
  });

  test("Resolve myself on a scene: the resolver, one pick per property, then accepted through Review", async ({ app, page }) => {
    const scene = fixture("scene");
    const id = scene.conflicts[0].id as string;
    await openTeam(app, page, scene, {
      run: { scene_pick: { state: "review", id, open: 0 } },
      answers: { decide: { transaction_id: id, state: "accepted", changes: [], steps: [] } },
    });
    await page.getByRole("button", { name: /Mira's yard_scene.tscn or yours/ }).click();
    await pane(page).getByRole("button", { name: "Resolve myself" }).click();
    const nodes = page.getByRole("navigation", { name: "Nodes you both changed" });
    await expect(nodes.getByRole("button")).toHaveCount(2);
    const props = page.getByRole("region", { name: "Properties of Hive" });
    await expect(props).toContainText("scale_hint");
    await props.getByRole("button", { name: "Use Mira's for scale_hint" }).click();
    await page.getByRole("button", { name: "Next: Fence/FencePost2" }).click();
    await expect(page.getByRole("region", { name: "Properties of Fence/FencePost2" })).toContainText('"pine"');
    await page.getByRole("button", { name: "Use these picks" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({
      project: PROJECT,
      action: { kind: "scene_pick", value: { id, path: "game/yard_scene.tscn", choices: { "node:Hive\u001fscale_hint": "theirs", "node:Fence/FencePost2\u001feditor_description": "mine" } } },
    });
    expect((await app.calls("decide")).at(-1)!.args).toEqual({ project: PROJECT, transactionId: id, accept: true });
  });

  test("a shared branch: Checks on Mira's computer, and a comment through joinery-reviews", async ({ app, page }) => {
    const review = fixture("review");
    await openTeam(app, page, review, { run: { comment: { state: "commented", branch: "mira/beehive-remake", message: "Comment shared." } } });
    await page.getByRole("button", { name: /Beehive remake/ }).click();
    await expect(pane(page)).toContainText("Checks on Mira's computer");
    await expect(pane(page)).toContainText("1 scene read back");
    await pane(page).getByLabel("Comment on mira/beehive-remake").fill("The drip could be slower.");
    await pane(page).getByRole("button", { name: "Comment" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({
      project: PROJECT,
      action: { kind: "comment", value: { branch: "mira/beehive-remake", text: "The drip could be slower.", path: null } },
    });
    await expect(pane(page).getByLabel("Comment on mira/beehive-remake")).toHaveValue("");
  });

  test("Open both: read-only copies of each version, each opened in the owning tool", async ({ app, page }) => {
    const waiting = fixture("waiting");
    const id = waiting.conflicts[0].id as string;
    const copies = { id, files: [{ path: "art/beehive.png", tool: "krita", mine: `.joinery/team/merge/${id}/mine/beehive.png`, theirs: `.joinery/team/merge/${id}/theirs/beehive.png` }] };
    await openTeam(app, page, waiting, { run: { open_both: copies } });
    await page.getByRole("button", { name: /Mira's beehive.png or yours/ }).click();
    await pane(page).getByRole("button", { name: "Resolve myself" }).click();
    await page.getByRole("button", { name: "Open both in Krita" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "open_both", value: { id, path: "art/beehive.png" } } });
    await expect.poll(async () => (await app.calls("open_in_app")).map((c) => c.args.asset)).toEqual(copies.files.flatMap((f) => [f.mine, f.theirs]));
    expect((await app.calls("open_in_app"))[0].args.tool).toBe("krita");
  });

  for (const theme of ["dark", "light"] as const) {
    for (const state of ["settling", "settled", "scene"]) {
      test(`screen: ${state} (${theme})`, async ({ app, page }) => {
        await openTeam(app, page, fixture(state), { theme, previewFiles: true });
        if (state === "scene") {
          await page.getByRole("button", { name: /Mira's yard_scene.tscn or yours/ }).click();
          await pane(page).getByRole("button", { name: "Resolve myself" }).click();
        } else await page.getByRole("button", { name: /Settle Mira's changes with yours/ }).click();
        await page.mouse.move(0, 899);
        await expect(page).toHaveScreenshot(`team-${state}-${theme}.png`, { animations: "disabled" });
      });
    }
  }
});
