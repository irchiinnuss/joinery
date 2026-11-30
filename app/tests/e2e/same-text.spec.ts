// One sentence, shown once (lib/sameText.ts): a change whose title, reviewer message,
// note and request are the same words shows them once in the Timeline's open row, the
// inspector and the Review row; different words each show once.
import { CIGARETTE_CHAT, CIGARETTE_TX, expect, test } from "./mock";
import type { Locator, Page } from "@playwright/test";

/** The request in yard-day's cigarette chat that made CIGARETTE_TX. */
const ASK = "smoking cigarettes boosts movement for short period of time, make that you need to light cigarette first, reduce oversmoking treshold, reduce cigarette length when smoking, give it 10 puffs max, also a bit more realistic on it pls, fix colors make it more realistic and fix sound and add shells and reload, pls no green or red make it realistic, for ciggy add glow on tip when taking a puff";
const key = (s: string) => s.toLowerCase().replace(/[“”".]/g, "").replace(/\s+/g, " ").trim();
async function count(where: Locator, text: string) {
  const all = key(await where.innerText());
  return all.split(key(text)).length - 1;
}
/** Decided last, so the Timeline opens on its day. */
const LAST = { decided: 1796000000 };
const SAME = { [CIGARETTE_TX]: { ...LAST, summary: `“${ASK}.”`, reviewer: { status: "reviewed", message: `${ASK.toUpperCase()}.` }, review_notes: [{ severity: "info", text: ` ${ASK} ` }] } };
const DIFF = { [CIGARETTE_TX]: { ...LAST, summary: "Cigarette needs lighting and glows", reviewer: { status: "reviewed", message: "Reviewed the cigarette and rifle." }, review_notes: [{ severity: "info", text: "The rifle's shells eject to the right." }] } };

async function openTimelineRow(page: Page) {
  await page.locator(`.tl-row[data-card="${CIGARETTE_TX}"]`).click();
  const item = page.locator(".tl-item[data-open=true]");
  await expect(item.locator(`[data-detail="${CIGARETTE_TX}"]`)).toBeVisible();
  return item;
}
async function openInspector(page: Page) {
  await page.locator(`.rrow[data-card="${CIGARETTE_TX}"]`).click();
  const insp = page.getByRole("complementary", { name: "Inspector" });
  await expect(insp.locator("h2")).toBeVisible();
  return insp;
}

test("the helper: same words despite case, spacing, quotes and the closing stop", async ({ app, page }) => {
  await app.open({});
  const r = await page.evaluate(async () => {
    const m = await import("/src/lib/sameText.ts");
    return [m.sameText("Dress up.", " “dress  UP” "), m.sameText("Dress up", "Dress down"), m.sameText("", ""), m.newText("A", "a."), m.newText("B", "a"), m.newText("  ", "x")];
  });
  expect(r).toEqual([true, false, false, "", "B", ""]);
});

test("title, summary, reviewer message, note and request all alike: said once", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT, txPatch: SAME, view: "timeline" });
  const item = await openTimelineRow(page);
  expect(await count(item, ASK)).toBe(1);

  // Review: the change waiting for you, its row and the inspector.
  await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX], txPatch: SAME, view: "review" });
  const row = page.locator(`.rrow[data-card="${CIGARETTE_TX}"]`);
  await expect(row).toBeVisible();
  await expect(row.locator(".ask")).toHaveCount(0);
  const insp = await openInspector(page);
  await expect(insp.getByRole("heading", { name: "You asked" })).toHaveCount(0);
  expect(await count(insp, ASK)).toBe(1);
});

test("different words: each said once", async ({ app, page }) => {
  await app.open({ chat: CIGARETTE_CHAT, txPatch: DIFF, view: "timeline" });
  const item = await openTimelineRow(page);
  for (const t of ["Cigarette needs lighting and glows", "Reviewed the cigarette and rifle", "The rifle's shells eject to the right"]) expect(await count(item, t), t).toBe(1);

  await app.open({ chat: CIGARETTE_CHAT, pending: [CIGARETTE_TX], txPatch: DIFF, view: "review" });
  await expect(page.locator(`.rrow[data-card="${CIGARETTE_TX}"] .ask`)).toHaveCount(1);
  const insp = await openInspector(page);
  await expect(insp.getByRole("heading", { name: "You asked" })).toHaveCount(1);
  for (const t of ["Cigarette needs lighting and glows", ASK, "Reviewed the cigarette and rifle", "The rifle's shells eject to the right"]) expect(await count(insp, t), t).toBe(1);
});
