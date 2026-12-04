// A branch per chat (ADR 0100 §3, opt-in `[team] branch_per_chat`): a new chat's first
// request starts its branch and the chat remembers it; opening a chat on another branch
// offers to switch (joinery refuses while anything is pending, so nothing is lost).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CIGARETTE_CHAT, expect, PROJECT, test } from "./mock";

const HERE = dirname(fileURLToPath(import.meta.url));
const fixture = (name: string) => JSON.parse(readFileSync(join(HERE, "..", "fixtures", "team", `${name}.json`), "utf8"));

test.describe("branch per chat", () => {
  test("a new chat starts its branch and remembers it", async ({ app, page }) => {
    const team = fixture("review");
    team.settings.branch_per_chat = true;
    await page.addInitScript(([data]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__team = data;
      w.__teamRun = { start_branch: { branch: "chat/day-night-sky-gradient", started: true, message: "Started chat/day-night-sky-gradient." }, chat_branch: { message: "" } };
    }, [team] as const);
    await app.open({ script: [{ event: "host://event", payload: { kind: "done", ok: true }, delay: 200 }] });
    await page.getByRole("button", { name: "New chat" }).click();
    await page.getByLabel("Message").fill("Day-night sky gradient");
    await page.getByLabel("Message").press("Enter");
    await expect.poll(async () => (await app.calls("team_run")).map((c) => (c.args.action as { kind: string }).kind)).toContain("chat_branch");
    const runs = (await app.calls("team_run")).map((c) => c.args.action);
    expect(runs[0]).toEqual({ kind: "start_branch", value: "chat/day-night-sky-gradient" });
    const remembered = runs.find((a) => (a as { kind: string }).kind === "chat_branch") as { value: { chat: string; branch: string } };
    expect(remembered.value.branch).toBe("chat/day-night-sky-gradient");
    // The branch started before the request went to the agent.
    expect((await app.calls("send_message")).length).toBe(1);
  });

  test("off by default: a new chat stays on the current branch", async ({ app, page }) => {
    await page.addInitScript(([data]) => ((window as unknown as Record<string, unknown>).__team = data), [fixture("review")] as const);
    await app.open({});
    await page.getByRole("button", { name: "New chat" }).click();
    await page.getByLabel("Message").fill("Day-night sky gradient");
    await page.getByLabel("Message").press("Enter");
    await expect.poll(async () => (await app.calls("send_message")).length).toBe(1);
    expect(await app.calls("team_run")).toHaveLength(0);
  });

  test("opening a chat on another branch offers to switch", async ({ app, page }) => {
    const team = fixture("review");
    team.settings.branch_per_chat = true;
    team.local_branches = ["main", "chat/rifle"];
    team.chat_branches = { [CIGARETTE_CHAT]: "chat/rifle" };
    await page.addInitScript(([data]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__team = data;
      w.__teamRun = { switch_branch: { branch: "chat/rifle", message: "On chat/rifle." } };
    }, [team] as const);
    await app.open({ chat: CIGARETTE_CHAT });
    const offer = page.locator("[data-sonner-toast]", { hasText: "This chat works on chat/rifle" });
    await expect(offer).toBeVisible();
    await offer.getByRole("button", { name: "Switch" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "switch_branch", value: "chat/rifle" } });
  });

  test("Journeyman about to edit a binary: the lock question, then a lock", async ({ app, page }) => {
    await page.addInitScript(([data]) => {
      const w = window as unknown as Record<string, unknown>;
      w.__team = data;
      w.__teamRun = { lock: { locked: "art/hive.kra", message: "Locked art/hive.kra." } };
    }, [fixture("review")] as const);
    await app.open({ script: [{ event: "host://event", payload: { kind: "lock_ask", path: "art/hive.kra" }, delay: 100 }] });
    await page.getByLabel("Message").fill("Warmer hive colours");
    await page.getByLabel("Message").press("Enter");
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("Lock hive.kra?");
    await dialog.getByRole("button", { name: "Lock it" }).click();
    expect((await app.calls("team_run")).at(-1)!.args).toEqual({ project: PROJECT, action: { kind: "lock", value: "art/hive.kra" } });
  });
});
