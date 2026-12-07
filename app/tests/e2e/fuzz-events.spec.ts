// Random and malformed input to what turns the host's JSON into chat state: live host
// events (src/lib/transcript.ts applyEvent, src/lib/notify.ts collect/describe), a chat's
// record (fromEntries), what the chat asks of the user (src/lib/asks.ts), and the old-chat
// glued-sentence repair (unglue). Nothing throws, nothing shows blank or as "undefined",
// unglue only ever adds paragraph breaks and is idempotent. Inputs come from fast-check, so
// a failure prints its seed and the smallest input that shows it.
import fc from "fast-check";
import { SMALL_CHAT, expect, test } from "./mock";

const SEED = Number(process.env.FUZZ_SEED) || undefined;
const RUNS = Number(process.env.FUZZ_RUNS) || 300;

// ---------- JSON as the host might send it, right or wrong ----------

const words = fc.constantFrom(
  "", " ", "Looking at the rifle", "Working in Blender…", "Asking a helper: check the mesh", "Blocked by Joinery policy: no",
  "Please approve the look in /art first.", "These files have no recorded origin.", "Run `joinery approve generation meshy --by you`.",
  "joinery approve generation <target>", "joinery approve generation .", "in_progress", "completed", "done", "failed", "running",
  "warn", "error", "info", "refuse", "c1", "c2", "h1", "todo", "plan", "undefined", "null",
);
const scalar = fc.oneof(words, fc.string({ maxLength: 8 }), fc.integer(), fc.double(), fc.boolean(), fc.constant(null), fc.constant(undefined));
const json: fc.Arbitrary<unknown> = fc.letrec((tie) => ({
  value: fc.oneof({ depthSize: "small", withCrossShrink: true }, scalar, fc.array(tie("value"), { maxLength: 4 }), fc.dictionary(fc.constantFrom("text", "state", "id", "title"), tie("value"), { maxKeys: 3 })),
})).value;

const KINDS = ["todo", "plan", "subagent", "message_delta", "message", "notice", "trail", "step", "preview", "file_preview", "done", "turn_state", "chat", "task", "art_gate", "file_decision", "refusal", "nonsense"];
const FIELDS = ["text", "level", "id", "state", "title", "parent", "new_message", "todo_id", "steps", "step_states", "step", "step_state", "items", "todos", "work", "note", "tool", "status", "transaction_id", "summary", "auto_accept", "reason", "ok", "request"];

const event = fc.record(
  { kind: fc.oneof({ weight: 6, arbitrary: fc.constantFrom(...KINDS) }, { weight: 1, arbitrary: json }) },
  { requiredKeys: ["kind"] },
).chain((head) => fc.dictionary(fc.constantFrom(...FIELDS), json, { maxKeys: 6 }).map((rest) => ({ ...rest, ...head })));

const ENTRY_TYPES = ["user", "agent", "step", "change", "notice", "refusal", "turn", "nonsense"];
const entry = fc.dictionary(fc.constantFrom("at", "text", "level", "transaction_id", "summary", "reason", "server", "tool", "outcome"), json, { maxKeys: 5 })
  .chain((rest) => fc.oneof(fc.constantFrom(...ENTRY_TYPES), json).map((type) => ({ ...rest, type })));

// ---------- text for unglue ----------

const prose = fc.oneof(
  fc.constantFrom(
    "in parallel.I have the tool catalog.", "Done.Next step is", "ok!Then we", "Why?Because it", "Note:Use this", "`x`.Next word", "(a).Then b",
    "e.g. Godot", "v1.2.Next one", "end.”Quote", "”.Next one", "Mr.Smith went", "a.B", "a.Bc d", "a.Bc, d", "x.I’m here", "x.It’s fine",
    "```", "~~~", "````", "```js", "    indented.Code here", "\tTabbed.Code here", "`", "``", "`a.Bc d`", "\n", "\n\n", " ", ".", "A", "a",
  ),
  fc.string({ unit: fc.constantFrom("a", "b", "A", "B", "I", ".", "!", "?", ":", " ", ",", "`", "\n", "’", "'", ")", "]", "*", "\"", "”", "~", "0", "\t"), maxLength: 30 }),
);
const glued = fc.array(prose, { maxLength: 20 }).map((parts) => parts.join(""));

/** `out` is `input` with only "\n\n" put in, each straight after a stop (. ! ? :) and
 *  never inside fenced code. */
function onlyBreaksAdded(input: string, out: string): string | null {
  // Where fenced code is in the input (CommonMark: the same mark, as long, nothing after, closes).
  const inCode: boolean[] = [];
  let fence = "";
  for (const line of input.split("\n")) {
    const m = /^ {0,3}(`{3,}|~{3,})/.exec(line);
    const opens = !!m && !fence;
    const closes = !!m && !!fence && m[1][0] === fence[0] && m[1].length >= fence.length && !line.slice(m[0].length).trim();
    const code = !!fence && !closes;
    if (opens) fence = m![1];
    else if (closes) fence = "";
    for (let k = 0; k <= line.length; k++) inCode.push(code);
  }
  let i = 0, j = 0;
  while (i < input.length || j < out.length) {
    if (i < input.length && input[i] === out[j]) {
      i++;
      j++;
    } else if (out.startsWith("\n\n", j) && i > 0 && ".!?:".includes(input[i - 1])) {
      if (inCode[i - 1]) return `a break inside fenced code at ${i}: ${JSON.stringify(input.slice(Math.max(0, i - 20), i + 20))}`;
      j += 2;
    } else return `differs at input ${i}, output ${j}: ${JSON.stringify(input.slice(i, i + 20))} vs ${JSON.stringify(out.slice(j, j + 20))}`;
  }
  return null;
}

test.describe("fuzzing what the chat makes of the host's JSON", () => {
  test.describe.configure({ timeout: 240_000 });

  test.beforeEach(async ({ app, page }) => {
    await app.open({ chat: SMALL_CHAT });
    await page.evaluate(async () => {
      const w = window as unknown as Record<string, unknown>;
      w.__transcript = await import("/src/lib/transcript.ts");
      w.__asks = await import("/src/lib/asks.ts");
      w.__notify = await import("/src/lib/notify.ts");
    });
  });

  test("unglue only adds paragraph breaks after a stop, keeps code, and is idempotent", async ({ page }) => {
    await fc.assert(
      fc.asyncProperty(glued, async (text) => {
        const [once, twice] = await page.evaluate((t) => {
          const { unglue } = (window as unknown as { __transcript: typeof import("../../src/lib/transcript") }).__transcript;
          const a = unglue(t);
          return [a, unglue(a)];
        }, text);
        expect(onlyBreaksAdded(text, once), JSON.stringify(text)).toBeNull();
        expect(twice, `idempotent: ${JSON.stringify(text)}`).toBe(once);
      }),
      { numRuns: RUNS * 3, seed: SEED, verbose: true },
    );
  });

  test("unglue leaves code fenced inside a longer fence alone", async ({ page }) => {
    const text = "````md\n```js\nend.Next word here\n```\n~~~\nok.Then more\n````\nDone.Now we go";
    const out = await page.evaluate((t) => (window as unknown as { __transcript: typeof import("../../src/lib/transcript") }).__transcript.unglue(t), text);
    expect(out).toBe("````md\n```js\nend.Next word here\n```\n~~~\nok.Then more\n````\nDone.\n\nNow we go");
  });

  test("random host events and chat records: no throw, nothing blank or undefined", async ({ page }) => {
    await fc.assert(
      fc.asyncProperty(fc.array(event, { maxLength: 25 }), fc.array(entry, { maxLength: 15 }), async (events, entries) => {
        const bad = await page.evaluate(
          ([evs, ents]) => {
            const w = window as unknown as {
              __transcript: typeof import("../../src/lib/transcript");
              __asks: typeof import("../../src/lib/asks");
              __notify: typeof import("../../src/lib/notify");
            };
            const { applyEvent, fromEntries, settleHelpers } = w.__transcript;
            const out: string[] = [];
            const looksBroken = (s: unknown, inputs: string) =>
              typeof s !== "string" ? `not text: ${JSON.stringify(s)}` : /\[object Object\]|NaN/.test(s) && !inputs.includes(s) ? `shows ${JSON.stringify(s)}` : "";
            const all = JSON.stringify([evs, ents]);
            type Item = import("../../src/lib/transcript").Item;
            const check = (items: Item[], where: string) => {
              for (const i of items) {
                const say = (what: string) => out.push(`${where} ${i.kind}: ${what} ${JSON.stringify(i)}`);
                switch (i.kind) {
                  case "user":
                  case "agent":
                  case "notice": {
                    const b = looksBroken(i.text, all);
                    if (b) say(b);
                    // (A reply may start empty: a new message's first delta, its words to follow.)
                    if (i.kind === "notice" && (typeof i.level !== "string" || !i.text.trim())) say("a notice with no words or level");
                    break;
                  }
                  case "steps":
                    if (typeof i.tool !== "string") say("tool");
                    for (const s of i.steps) if (looksBroken(s.text, all) || typeof s.state !== "string" || !s.text.trim()) say("a step with no words");
                    break;
                  case "todo":
                    if (typeof i.id !== "string" || typeof i.state !== "string") say("id/state");
                    // Joinery's own to-do keeps its lines by number (step_state names one), so a
                    // malformed line stays, empty; the agent's plan drops it.
                    for (const s of i.steps) if (looksBroken(s.text, all) || typeof s.state !== "string" || (i.source === "agent" && !s.text.trim())) say("a to-do line with no words");
                    break;
                  case "change":
                    if (typeof i.id !== "string" || !i.id || typeof i.summary !== "string") say("a change with no id");
                    break;
                  case "helper":
                    if (typeof i.title !== "string" || !i.title.trim() || typeof i.state !== "string") say("a helper with no title");
                    check(i.items, `${where} > helper`);
                    break;
                }
              }
            };
            // Live: each event in turn, then the turn ends either way.
            const live: Item[] = [];
            const facts = {};
            for (const e of evs) {
              try {
                applyEvent(live, e as import("../../src/lib/types").HostEvent);
                w.__notify.collect(facts, e as import("../../src/lib/types").HostEvent);
              } catch (err) {
                out.push(`event ${JSON.stringify(e)} threw ${err instanceof Error ? err.stack : err}`);
              }
            }
            try {
              settleHelpers(live, false);
              for (const ok of [true, false]) {
                const [, line] = w.__notify.describe(facts, ok);
                const b = looksBroken(line, all);
                if (b || !line.trim()) out.push(`the turn's line ${JSON.stringify(line)}`);
              }
            } catch (err) {
              out.push(`ending the turn threw ${err instanceof Error ? err.stack : err}`);
            }
            // A record read back.
            let record: Item[] = [];
            try {
              record = fromEntries(ents as import("../../src/lib/types").ChatEntry[]);
            } catch (err) {
              out.push(`the record threw ${err instanceof Error ? err.stack : err}`);
            }
            for (const items of [live, record]) {
              try {
                w.__asks.asksForLook(items);
                w.__asks.asksForOrigin(items);
                const target = w.__asks.generationTarget(items);
                if (typeof target !== "string" || /[`'"\s]/.test(target)) out.push(`generation target ${JSON.stringify(target)}`);
              } catch (err) {
                out.push(`asks threw ${err instanceof Error ? err.stack : err}`);
              }
            }
            check(live, "live");
            check(record, "record");
            return out;
          },
          [events, entries] as const,
        );
        expect(bad, JSON.stringify({ events, entries })).toEqual([]);
      }),
      { numRuns: RUNS, seed: SEED, verbose: true },
    );
  });
});
