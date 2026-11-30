// Real yard-day changes for the inspector Checks tests and board. Each case puts one
// real change's check fields onto the cigarette change, the one the cigarette chat
// selects, so any change's checks show in the inspector without clicking around.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { CIGARETTE_TX } from "./mock";

type Tx = Record<string, unknown> & { id: string };
const FIXTURES = join(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
const TXS: Tx[] = JSON.parse(readFileSync(join(FIXTURES, "transactions.json"), "utf8")).transactions;
const FIELDS = ["reviewer", "review_notes", "not_as_asked", "guessed", "auto_notes", "auto_accepted", "unchecked", "unplayed"] as const;

export const tx = (prefix: string): Tx => {
  const t = TXS.find((x) => x.id.startsWith(prefix));
  if (!t) throw new Error(`no change ${prefix}`);
  return t;
};

/** The cigarette change carrying these check fields instead of its own. */
export function checksOf(fields: Record<string, unknown>): Record<string, Record<string, unknown>> {
  return { [CIGARETTE_TX]: Object.fromEntries(FIELDS.map((k) => [k, fields[k] ?? null])) };
}
export const asChange = (prefix: string) => checksOf(tx(prefix));

const lawn = tx("e056777f");
const cig = tx("f47324e8");
const guesses = (t: Tx) => t.guessed as string[];

/** Kept automatically: the auto-accept notes repeat each guess as "Guessed: …" (joinery/auto_accept.py). */
export const AUTO_KEPT = checksOf({
  guessed: guesses(lawn),
  auto_accepted: true,
  auto_notes: guesses(lawn).map((g) => `Guessed: ${g}`),
});

/** More than three assumptions: the cigarette and lawn changes' guesses together. */
export const MANY_GUESSES = checksOf({ ...cig, guessed: [...guesses(cig), ...guesses(lawn)] });

/** The board's cases: real changes, long ones included. */
export const CASES: { name: string; label: string; patch?: Record<string, Record<string, unknown>> }[] = [
  { name: "cigarette", label: "Cigarette (f47324e8): reviewer out of time, not as asked, three guesses" },
  { name: "raccoon-mask", label: "Raccoon mask (98bd3dd2): reviewed, not as asked, two long notes", patch: asChange("98bd3dd2") },
  { name: "rake-raccoon", label: "Rake raccoon and karaoke crow (11695476): out of time, two long guesses", patch: asChange("11695476") },
  { name: "unfinished", label: "Generated yards (db7f49d8): the chat stopped, checks didn't run", patch: asChange("db7f49d8") },
  { name: "phone", label: "One-handed phone (5d21f71b): one long reviewer note", patch: asChange("5d21f71b") },
  { name: "auto-kept", label: "Lawn dents (e056777f) kept automatically: guesses repeated in the auto-accept notes", patch: AUTO_KEPT },
  { name: "many", label: "Five guesses: a long section collapses to three", patch: MANY_GUESSES },
];
