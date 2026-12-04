// The new chat's little workshop: hand-drawn pieces, each a few lines of monospace
// that loop at about 10 frames a second. Every frame of a piece has the same lines
// and width, so nothing jumps. components/DotMatrix.svelte samples them onto a dot
// grid for the empty chat, so the art reads as an LED display rather than text.

export interface AsciiPiece {
  id: string;
  /** What it shows, for the sheet (design/new-chat/pieces-sheet-dark.png). */
  name: string;
  frames: string[];
}

const raw = (s: string) => s.replace(/^\n/, "");
/** Pads every line of every frame to the piece's widest line, so the block never shifts. */
function even(frames: string[][]): string[] {
  const w = Math.max(...frames.flat().map((l) => l.length));
  return frames.map((f) => f.map((l) => l.padEnd(w)).join("\n"));
}
/** Lines placed side by side, `gap` spaces apart. */
const beside = (a: string[], b: string[], gap: number) => a.map((l, i) => l + " ".repeat(gap) + (b[i] ?? ""));
/** A small drawing placed `x` columns in. */
const at = (art: string[], x: number) => art.map((l) => " ".repeat(Math.max(0, x)) + l);

// ---- a hand saw stroking through a plank, sawdust falling ----
const SAW = [
  String.raw`
  __________.---.
  \/\/\/\/\/|___|
=========|  |===========
           .            `,
  String.raw`
   __________.---.
   \/\/\/\/\/|___|
=========|  |===========
          . '           `,
  String.raw`
    __________.---.
    \/\/\/\/\/|___|
=========|  |===========
         '  .  .        `,
  String.raw`
     __________.---.
     \/\/\/\/\/|___|
=========|  |===========
        .  '  .  '      `,
  String.raw`
      __________.---.
      \/\/\/\/\/|___|
=========|  |===========
         . ' .  .  .    `,
  String.raw`
     __________.---.
     \/\/\/\/\/|___|
=========|  |===========
        '  .  '   .     `,
  String.raw`
    __________.---.
    \/\/\/\/\/|___|
=========|  |===========
         .  '  .        `,
  String.raw`
   __________.---.
   \/\/\/\/\/|___|
=========|  |===========
          '  .          `,
].map(raw);

// ---- a dovetail: the tail board slides onto the pins, then a tap seats it ----
const PINS = [" _______", "|       \\", "|       /", "|_______\\"];
const TAILS = ["_______ ", "/      |", "\\      |", "/______|"];
const dovetail = (() => {
  const out: string[][] = [];
  for (const g of [8, 7, 6, 5, 4, 3, 2, 1, 0, 0, 0]) out.push(["", ...beside(PINS, TAILS, g)]);
  out[9] = [" *", ...beside(PINS, TAILS, 0)];
  out[10] = ["*  *", ...beside(PINS, TAILS, 0)];
  out.push(["", ...beside(PINS, TAILS, 0)], ["", ...beside(PINS, TAILS, 0)]);
  return even(out);
})();

// ---- a chisel tapped by a mallet, chips flying ----
const chisel = (() => {
  const up = ["  ____", " [____]", "", "    ||", "    ||", "====\\/=========="];
  const mid = ["", "  ____", " [____]", "    ||", "    ||", "====\\/=========="];
  const hit = ["", "", "  ____", " [____]", "    ||", "====\\/=========="];
  const chips = (s: string) => [...hit.slice(0, 1), s, ...hit.slice(2)];
  return even([up, up, mid, hit, chips("      .  '"), chips("    '   .  ."), chips("  .     '"), mid, up]);
})();

// ---- a plane pushed along a board, a shaving curling up behind it ----
const plane = (() => {
  const body = ["   _o_", " _/___\\_", "|_______|"];
  const out: string[][] = [];
  for (let x = 0; x <= 12; x++) {
    const curl = x < 2 ? "" : x < 5 ? "~" : x < 8 ? "~@" : "~~@";
    const top = at([body[0]], x)[0];
    const mid = at([body[1]], x)[0];
    const low = " ".repeat(Math.max(0, x - curl.length)) + curl + body[2];
    out.push([top, mid, low, "=".repeat(24)]);
  }
  out.push(out[12], out[12]);
  return even(out);
})();

// ---- a lathe: the blank spins between centres, shavings fly off the tool ----
const lathe = (() => {
  const spin = ["|", "/", "-", "\\"];
  const fly = ["      .      ", "       '     ", "        .    ", "      ' .    "];
  return even(
    Array.from({ length: 8 }, (_, i) => {
      const s = spin[i % 4];
      const t = spin[(i + 2) % 4];
      return [
        " ___               ___",
        `|   |=[${s}${t}${s}${t}${s}${t}${s}${t}${s}]=|   |`,
        "|___|     /^\\     |___|",
        `====|${fly[i % 4]}|====`,
      ];
    }),
  );
})();

// ---- a hammer driving a nail home, one blow at a time ----
const hammer = (() => {
  /** `n` rows of nail still standing (0: driven flush); the hammer's head at row `y`. */
  const draw = (y: number, n: number) => {
    const rows = Array.from({ length: 7 }, () => "");
    for (let r = 6 - n; r < 6; r++) rows[r] = "    |";
    if (n > 0) rows[5 - n] = "    T";
    rows[y] = "  [___]=====";
    rows[6] = n > 0 ? "====|=========" : "====T=========";
    return rows;
  };
  const out: string[][] = [];
  for (let n = 3; n >= 0; n--) {
    const strike = Math.max(0, 5 - n - 1);
    out.push(draw(0, n), draw(Math.min(1, strike), n), draw(strike, n));
  }
  out.push(draw(0, 0), draw(0, 0), draw(0, 0));
  return even(out);
})();

// ---- a push mower crossing the lawn (a nod to Yard Day), cut grass behind it ----
const mower = (() => {
  const w = 24;
  const out: string[][] = [];
  for (let x = -6; x <= w; x += 2) {
    const body = ["     __", " ___/ |", "[_____]", " o   o"].map((l) => (x < 0 ? l.slice(-x) : " ".repeat(x) + l));
    const grass = Array.from({ length: w }, (_, i) => (i < x + 3 ? "." : i % 2 ? "'" : "\""));
    out.push([...body.map((l) => l.slice(0, w)), grass.join("")]);
  }
  return even(out);
})();

export const PIECES: AsciiPiece[] = [
  { id: "saw", name: "Hand saw", frames: SAW },
  { id: "dovetail", name: "Dovetail", frames: dovetail },
  { id: "chisel", name: "Chisel and mallet", frames: chisel },
  { id: "plane", name: "Hand plane", frames: plane },
  { id: "lathe", name: "Lathe", frames: lathe },
  { id: "hammer", name: "Hammer and nail", frames: hammer },
  { id: "mower", name: "Push mower", frames: mower },
];

const LAST = "joinery.asciiPiece";
/** A piece at random, never the one shown last time (remembered across new chats). */
export function pickPiece(random = Math.random): number {
  let last = -1;
  try {
    last = PIECES.findIndex((p) => p.id === localStorage.getItem(LAST));
  } catch {
    /* a convenience only */
  }
  if (last < 0) return Math.min(Math.floor(random() * PIECES.length), PIECES.length - 1);
  let i = Math.floor(random() * (PIECES.length - 1));
  if (i >= last) i++;
  return Math.min(i, PIECES.length - 1);
}
export function rememberPiece(i: number) {
  try {
    localStorage.setItem(LAST, PIECES[i].id);
  } catch {
    /* a convenience only */
  }
}
