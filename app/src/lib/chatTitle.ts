// A chat's name in a few words ("Enemy ideas", "Raccoon remake"), made from its first
// request: filler stripped, the key words kept, an action ("remake", "fix") put after
// what it acts on. The host names a chat after its whole first request (joinery/chats.py
// title_from); the sidebar and the palette show this instead, and a new chat is renamed
// to it once the host names it. A name the user gave is kept as it is.

/** Openings that say nothing about the work. */
const FILLER = [
  "ok", "okay", "ok so", "so", "now", "right", "alright", "hey", "hi", "hello", "please", "pls",
  "can you", "could you", "would you", "will you", "can we", "could we", "let's", "lets", "let us",
  "i want you to", "i want to", "i'd like you to", "i'd like to", "i would like to", "i need you to", "i need to", "we need to",
  "go ahead and", "try to", "help me", "be creative and", "get creative and", "be creative", "time to", "just", "also", "then", "and",
];

/** Words never in a name. */
const STOP = new Set(
  ("a an the and or but of to for in on at by with from into onto about as it its it's this that these those there here my our your his her their " +
    "me us you we i he she they them some any more most very really quite just also too then than so such is are was were be been being am " +
    "do does did can could would should will shall may might must have has had not no yes all each every both few many much lot lots " +
    "like up out over again new please thing things stuff something anything bit little kind sort way ways what which who how why when where " +
    "creative come came give get got put take want need think know see look let lets let's go going try use using sure ok okay now mean").split(" "),
);

/** Leading actions, and the word that names them after their object ("remake the raccoon" → "Raccoon remake"). */
const ACTIONS: Record<string, string> = {
  remake: "remake", redo: "redo", redesign: "redesign", rework: "rework", rewrite: "rewrite", fix: "fix", repair: "fix", debug: "debug",
  polish: "polish", improve: "polish", tweak: "tweak", tune: "tuning", balance: "balance", rename: "rename", refactor: "refactor",
  animate: "animation", rig: "rig", texture: "texture", paint: "paint", model: "model", sculpt: "sculpt", test: "test", review: "review",
  speed: "speed-up", optimize: "optimization", optimise: "optimisation", clean: "cleanup", tidy: "tidy-up", remove: "removal", delete: "removal",
  brainstorm: "ideas", plan: "plan", design: "design", explain: "explained", compose: "music", score: "score", record: "recording",
  // Actions that add nothing to the name.
  make: "", create: "", add: "", build: "", write: "", draw: "", generate: "", do: "", set: "", change: "", update: "", put: "", give: "", show: "",
};

/** Words that end the phrase a name is made from. */
const CUT = new Set("so and but because that which while then until with using to for in on at by of when where if or i".split(" "));

const MAX_WORDS = 4;
const MAX_CHARS = 32;

/** "enemies" → "enemy", "levels" → "level": a noun before "ideas". */
function singular(w: string): string {
  if (/ies$/.test(w) && w.length > 4) return w.slice(0, -3) + "y";
  if (/[^s]s$/.test(w) && w.length > 3) return w.slice(0, -1);
  return w;
}

function cap(s: string): string {
  return s ? s[0].toUpperCase() + s.slice(1) : s;
}

/** The first clause worth naming: the first line or sentence with words in it. */
function firstClause(text: string): string {
  for (const part of text.split(/[\n.!?;]+/)) {
    if (/[a-z0-9]/i.test(part)) return part;
  }
  return text;
}

/** A short name for a chat whose first request was `text`. */
export function shortTitle(text: string): string {
  let rest = firstClause(text.replace(/[`*_#>"“”‘’()[\]{}]/g, " ")).toLowerCase().replace(/\s+/g, " ").trim();
  // Openings go, as many as there are ("ok now be creative and …").
  for (let changed = true; changed; ) {
    changed = false;
    for (const f of FILLER) {
      if (rest === f || rest.startsWith(f + " ") || rest.startsWith(f + ",")) {
        rest = rest.slice(f.length).replace(/^[\s,:-]+/, "");
        changed = true;
      }
    }
  }
  const words = rest.match(/[a-z0-9][a-z0-9'’-]*/g) ?? [];
  // "completely remake …": a leading adverb says nothing.
  while (words.length > 1 && /^[a-z]{4,}ly$/.test(words[0] ?? "")) words.shift();
  let action = "";
  const first = words[0];
  if (first !== undefined && first in ACTIONS) {
    action = ACTIONS[first] ?? "";
    words.shift();
  }
  // The key words of the first phrase: a joining word ends it once one is kept
  // ("the raccoon so it looks cuter" → "raccoon").
  const keep: string[] = [];
  for (const w of words) {
    if (keep.length && CUT.has(w)) break;
    if (!STOP.has(w) && !(w in ACTIONS && ACTIONS[w] === "") && w.length > 1 && !/^\d+$/.test(w)) keep.push(w);
  }
  let picked = keep.slice(0, action ? MAX_WORDS - 2 : MAX_WORDS - 1);
  if (action && picked.length) picked.push(action);
  // Asking for ideas ("suggest a few enemies") is named so: "Enemy ideas".
  if (!action && /\b(suggest|suggestions?|ideas?|brainstorm|propose|pitch)\b/.test(rest) && !picked.includes("ideas")) {
    picked = picked.filter((w) => !/^(ideas?|suggest|suggestions?|brainstorm|propose|pitch)$/.test(w)).slice(0, 2).map(singular);
    picked.push("ideas");
  }
  let title = picked.join(" ");
  if (!title) title = text.trim().split(/\s+/).slice(0, MAX_WORDS).join(" ");
  if (title.length > MAX_CHARS) title = title.slice(0, MAX_CHARS).replace(/\s+\S*$/, "") || title.slice(0, MAX_CHARS);
  return cap(title);
}

/** Whether a stored title is the host's whole-request one (long, or cut with "…"), not a name. */
export function isRequestTitle(title: string): boolean {
  const t = title.trim();
  return t.endsWith("…") || t.split(/\s+/).length > 5;
}

/** What the sidebar and the palette call a chat: its name, or a short one made from its request. */
export function chatName(title: string): string {
  if (!title.trim()) return "New chat";
  return isRequestTitle(title) ? shortTitle(title) : title.trim();
}
