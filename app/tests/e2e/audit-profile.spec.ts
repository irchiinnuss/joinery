// Opt-in CPU profile of the same long-chat fixture used by perf.spec.ts.
import { writeFileSync } from "node:fs";
import { CIGARETTE_TX, SMALL_CHAT, test } from "./mock";

test.use({ trace: "off" });
test("audit: profile long chat opening", async ({ app, page }, info) => {
  test.skip(!process.env.JOINERY_AUDIT_PROFILE, "set JOINERY_AUDIT_PROFILE=1");
  await app.open({ chat: SMALL_CHAT, bigChat: 20 });
  await page.waitForTimeout(300);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Profiler.enable");
  await cdp.send("Profiler.setSamplingInterval", { interval: 100 });
  await cdp.send("Profiler.start");
  await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".thread")]
    .find((t) => t.textContent?.includes("Smoking cigarettes"))?.click());
  await page.waitForFunction((tx) => !!document.querySelector(`main [data-card="${tx}"]`), CIGARETTE_TX);
  await page.waitForTimeout(400);
  const { profile } = await cdp.send("Profiler.stop");
  const nodes = new Map(profile.nodes.map((n) => [n.id, n]));
  const totals = new Map<string, number>();
  (profile.samples ?? []).forEach((id, i) => {
    const node = nodes.get(id)!;
    const frame = node.callFrame;
    const key = `${frame.functionName || "(anonymous)"} ${frame.url}:${frame.lineNumber + 1}`;
    totals.set(key, (totals.get(key) ?? 0) + (profile.timeDeltas?.[i] ?? 0) / 1000);
  });
  const ranked = [...totals].sort((a, b) => b[1] - a[1]).slice(0, 30);
  console.log("AUDIT CPU self-time samples (ms)", JSON.stringify(ranked));
  writeFileSync(info.outputPath("long-chat.cpuprofile"), JSON.stringify(profile));
  writeFileSync(info.outputPath("cpu-summary.json"), JSON.stringify(ranked, null, 2));
  await cdp.detach();
});
