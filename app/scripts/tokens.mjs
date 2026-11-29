// Generate the app's design tokens from DESIGN.md (the source of truth).
//
//   npm run tokens          write src/lib/tokens.css, design/tokens.css, design/tokens.dtcg.json
//   npm run tokens:check    fail if any of them differ from what DESIGN.md gives (drift)
//
// The colour, spacing and radius variables come from `design.md export
// --format css-vars`. Two blocks are added that the alpha schema can't carry:
// the motion variables, read from the DESIGN.md motion table, and the dark
// theme, which points every `--color-x` that has a `-dark` twin at it.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const root = join(app, "..");
const spec = join(root, "DESIGN.md");
const bin = join(app, "node_modules", "@google", "design.md", "dist", "index.js");

function exportAs(format) {
  return execFileSync(process.execPath, [bin, "export", spec, "--format", format], { encoding: "utf8" }).trim() + "\n";
}

function motion(md) {
  const vars = [];
  for (const line of md.split("\n")) {
    const m = line.match(/^\|\s*`motion\.([a-z-]+)`\s*\|\s*`?([^|`]+?)`?\s*(?:\([^)]*\))?\s*\|/);
    if (m) vars.push(`  --motion-${m[1]}: ${m[2].trim()};`);
  }
  if (!vars.length) throw new Error("DESIGN.md has no motion table");
  return `:root {\n${vars.join("\n")}\n}\n`;
}

function dark(css) {
  const names = [...css.matchAll(/^\s*--(color-[a-z0-9-]+):/gm)].map((m) => m[1]);
  const set = new Set(names);
  const pairs = names.filter((n) => !n.endsWith("-dark") && set.has(`${n}-dark`));
  return `:root[data-theme="dark"] {\n${pairs.map((n) => `  --${n}: var(--${n}-dark);`).join("\n")}\n  color-scheme: dark;\n}\n`;
}

const md = readFileSync(spec, "utf8");
const vars = exportAs("css-vars");
const css =
  "/* Generated from DESIGN.md by app/scripts/tokens.mjs (npm run tokens). Do not edit. */\n" +
  vars +
  "\n/* motion: the DESIGN.md \"Motion & Micro-interaction\" table */\n" +
  motion(md) +
  "\n/* dark theme: every colour with a -dark twin */\n" +
  dark(vars);
const outputs = [
  [join(app, "src", "lib", "tokens.css"), css],
  [join(root, "design", "tokens.css"), css],
  [join(root, "design", "tokens.dtcg.json"), exportAs("dtcg")],
];

if (process.argv.includes("--check")) {
  const stale = outputs.filter(([p, text]) => !existsSync(p) || readFileSync(p, "utf8") !== text).map(([p]) => p);
  if (stale.length) {
    console.error(`Design tokens differ from DESIGN.md; run \`npm run tokens\`:\n  ${stale.join("\n  ")}`);
    process.exit(1);
  }
  console.log("Design tokens match DESIGN.md.");
} else {
  for (const [p, text] of outputs) writeFileSync(p, text);
  console.log(`Wrote ${outputs.map(([p]) => p.slice(root.length + 1)).join(", ")}`);
}
