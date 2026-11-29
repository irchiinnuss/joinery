// The app's tokens come from DESIGN.md: the generated files must match a fresh
// export, and the running app must resolve its short names to those values.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "./mock";

const app = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const spec = readFileSync(join(app, "..", "DESIGN.md"), "utf8");
const token = (name: string) => spec.match(new RegExp(`^  ${name}: "?(#[0-9a-f]{6}|[0-9]+px)"?$`, "mi"))?.[1].toLowerCase();

test("generated tokens match DESIGN.md (npm run tokens:check)", () => {
  expect(() => execFileSync(process.execPath, [join(app, "scripts", "tokens.mjs"), "--check"], { encoding: "utf8", stdio: "pipe" })).not.toThrow();
});

for (const theme of ["light", "dark"] as const) {
  test(`${theme}: theme.css resolves to the DESIGN.md values`, async ({ app: a, page }) => {
    await a.open({ theme });
    const sfx = theme === "dark" ? "-dark" : "";
    const pairs: [string, string][] = [
      ["--text", `on-surface${sfx}`], ["--text-2", `on-surface-variant${sfx}`], ["--text-3", `on-surface-muted${sfx}`],
      ["--bg", `surface${sfx}`], ["--bg-side", `surface-sidebar${sfx}`], ["--bg-raised", `surface-raised${sfx}`],
      ["--accent", `primary${sfx}`], ["--pending-text", `status-pending-text${sfx}`], ["--ok-text", `status-accepted-text${sfx}`],
      ["--bad-text", `status-failed-text${sfx}`], ["--line", `line${sfx}`], ["--divider", `divider${sfx}`],
      ["--avatar-me", "avatar-user"], ["--on-viewport", "on-viewport"],
    ];
    const got = await page.evaluate((names) => {
      return names.map((n) => {
        const probe = document.createElement("i");
        probe.style.setProperty("color", `var(${n})`);
        document.body.append(probe);
        const [r, g, b] = getComputedStyle(probe).color.match(/[\d.]+/g)!.map(Number);
        probe.remove();
        return `#${[r, g, b].map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
      });
    }, pairs.map(([n]) => n));
    expect(got).toEqual(pairs.map(([, t]) => token(t)));
    const radius = await page.evaluate(() => ["--r-xs", "--r-sm", "--r-md", "--r-lg", "--r-xl", "--r-2xl"].map((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim()));
    expect(radius).toEqual(["4px", "6px", "8px", "10px", "12px", "14px"]);
  });
}
