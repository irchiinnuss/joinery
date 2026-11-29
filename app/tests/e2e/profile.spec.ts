// Ad-hoc profile of opening a long chat (prints the hottest functions). Skipped unless PROFILE=1.
// Traces off: their DOM snapshots would be measured as the app's long tasks.
import { SMALL_CHAT, CIGARETTE_TX, expect, test } from "./mock";

test.use({ trace: "off" });

test("profile long chat open", async ({ app, page }) => {
  test.skip(!process.env.PROFILE, "set PROFILE=1");
  await app.open({ chat: SMALL_CHAT, bigChat: 20 });
  await page.waitForTimeout(300);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
  await cdp.send("Profiler.start");
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".thread")].find((t) => t.textContent?.includes("smoking cigarettes"))?.click());
  await page.waitForFunction((tx) => !!document.querySelector(`main [data-card="${tx}"]`), CIGARETTE_TX);
  await page.waitForTimeout(400);
  console.log("long tasks", await page.evaluate(() => (window as unknown as { __long: number[] }).__long));
  const { profile } = await cdp.send("Profiler.stop");
  const self = new Map<string, number>();
  const dt = profile.timeDeltas ?? [];
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  (profile.samples ?? []).forEach((id, i) => {
    const n = byId.get(id)!;
    const key = `${n.callFrame.functionName || "(anon)"} ${n.callFrame.url.split("/").pop()}:${n.callFrame.lineNumber}`;
    self.set(key, (self.get(key) ?? 0) + (dt[i] ?? 0) / 1000);
  });
  console.log([...self].sort((a, b) => b[1] - a[1]).slice(0, 25).map(([k, v]) => `${v.toFixed(1)}ms ${k}`).join("\n"));
});
