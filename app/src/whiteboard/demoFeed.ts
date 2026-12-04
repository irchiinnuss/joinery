// The Whiteboard's demo feed (⌘K "Whiteboard: demo feed"; never on by default).
// It emits `live://work` events the way the Rust live channel does, so the board
// takes the same path as real work, in the dev server and the bundled app alike.
//
// Every picture is a real frame saved by yard-day (its .joinery/previews,
// render_cache and live folders, and Krita documents' merged images from its
// recipes), downscaled to 384 px and bundled from ./demo; the Material Maker
// frame is the app's existing test fixture texture. The waveform is the peaks of
// yard-day's audio/sfx/mic_feedback.wav, and the code is yard-day's
// game/paint/paint_meter.gd. Steps are the real recipe notes. The chat titles
// are yard-day's; which chat made what is made up.
import { emit } from "@tauri-apps/api/event";
import { LIVE_EVENT } from "./state.svelte";
import type { ChatRef, LiveEvent } from "./types";
import paintMeter from "./demo/paint_meter.gd?raw";
import micFeedback from "./demo/sc-mic-feedback.json";

const FRAMES = import.meta.glob<string>("./demo/*.png", { eager: true, query: "?url", import: "default" });
const img = (name: string) => FRAMES[`./demo/${name}.png`] ?? "";

const CHATS: Record<string, ChatRef> = {
  hands: { id: "20261128-205847-e30a56", title: "please redesign player models give them propper hands with fingers", agent: "claude" },
  creative: { id: "20261128-230738-cc8096", title: "ok now be creative take a look into enemies in this project and suggest a few…", agent: "codex" },
  sound: { id: "20261128-204126-995bfc", title: "remove that sound when howering over stuff also when starting some game do not…", agent: "gemini" },
  terrain: { id: "20261128-203642-3d006b", title: "also terrain can be bumpy I mean lawn can have dents and bumps", agent: "opencode" },
  hedge: { id: "20261118-133353-6fc2a6", title: "can you improve surface of this hedge it should have some leaves sticking out…", agent: "claude" },
};

/** yard-day's real changes, so the demo's waiting tiles name changes the store knows there. */
export const DEMO_REVIEW_TXS = ["73a8548b51c54df8bd83a18adeaeb534", "f47324e8a2fc4951af65d49cde7c2846", "116954764f604b928b4e66ec69e1dfd2"];

const SEED_KRITA = ["fill Kraft paper", "fill Inside shadow", "fill Folded cuff", "stroke Lip crease", "stroke Cuff shadow", "stroke Cuff wrinkle", "stroke Gusset crease left", "stroke Gusset crease right", "fill Bottom dirt", "fill Label panel", "fill Label sky", "stroke Label sun", "fill Label lawn"];
const POOL_KRITA = ["fill TileBase", "fill ShadeA", "fill Fill 3", "fill ShadeB", "stroke GroutVertical", "stroke GroutHorizontal", "adjust Soften"];

/** The board as it stands when the feed starts: work begun up to minutes ago. */
function seed(t0: number, wave: { peaks: number[]; seconds: number }): LiveEvent[] {
  const at = (s: number) => t0 - s * 1000;
  const ev: LiveEvent[] = [];
  const start = (work: string, tool: string, chat: ChatRef, target: string, mode: "frame" | "diff" | "wave", ago: number) =>
    ev.push({ kind: "start", work, tool, chat, target, mode, at: at(ago) });
  const step = (work: string, s: string, ago: number, progress?: number) => ev.push({ kind: "step", work, step: s, at: at(ago), progress });
  const frame = (work: string, image: string, s: string, ago: number) => ev.push({ kind: "frame", work, image: img(image), step: s, at: at(ago) });

  // Done earlier and accepted: settles into the record.
  start("mower", "blender", CHATS.sound, "art/props/push_mower.glb", "frame", 900);
  step("mower", "Blade under the deck centre, its own part", 860, 0.5);
  frame("mower", "blender-push-mower", "'Full' shape key swells the grass bag", 780);
  ev.push({ kind: "done", work: "mower", transaction_id: "", files: ["art/props/push_mower.glb"], at: at(760) });
  ev.push({ kind: "decided", work: "mower", accepted: true, at: at(700) });

  // Done, waiting for review.
  start("hedge", "blender", CHATS.hedge, "art/props/hedge.glb", "frame", 420);
  step("hedge", "Leaf sprigs sticking out of the hedge surface", 400, 0.4);
  frame("hedge", "blender-hedge", "Folded leaves at 512 px/m", 330);
  ev.push({ kind: "done", work: "hedge", transaction_id: DEMO_REVIEW_TXS[0], files: ["art/props/hedge.glb", "art/sources/hedge_section.blend", "art/textures/hedge_section/hedge_leaves_albedo.png"], at: at(300) });

  start("pool", "krita", CHATS.hedge, "art/sources/maps/pool_shell/pool_shell_tile_albedo.kra", "frame", 380);
  frame("pool", "krita-pool-tile-1", "fill TileBase", 370);
  POOL_KRITA.slice(1, -1).forEach((s, i) => step("pool", s, 350 - i * 12, (i + 2) / POOL_KRITA.length));
  frame("pool", "krita-pool-tile-2", "adjust Soften", 270);
  ev.push({ kind: "done", work: "pool", transaction_id: DEMO_REVIEW_TXS[1], files: ["art/sources/maps/pool_shell/pool_shell_tile_albedo.kra", "art/sources/maps/pool_shell/pool_shell_tile_albedo.png"], at: at(262) });

  // Live.
  start("worker", "blender", CHATS.hands, "art/characters/yard_worker.glb", "frame", 166);
  frame("worker", "blender-yard-worker-1", "Open yard_worker.blend", 160);
  step("worker", "Thicken the yardie's fingers", 120, 0.35);
  frame("worker", "blender-yard-worker-2", "Thicken the yardie's fingers", 64);
  step("worker", "Dome the tips so they read as skin", 20, 0.6);

  start("picker", "godot", CHATS.hands, "game/lobby/yardie_picker.tscn", "frame", 96);
  frame("picker", "godot-game-1", "Run the scene", 90);
  frame("picker", "godot-game-2", "Outfit cards in a row", 40);

  start("seedbag", "krita", CHATS.creative, "art/sources/maps/seed_bag/seed_bag_albedo.kra", "frame", 140);
  frame("seedbag", "krita-seed-bag-1", "Open seed_bag_albedo.kra", 136);
  SEED_KRITA.slice(0, 8).forEach((s, i) => step("seedbag", s, 120 - i * 12, (i + 1) / SEED_KRITA.length));

  start("house", "blender", CHATS.creative, "art/environment/neighbour_house_a.glb", "frame", 75);
  frame("house", "blender-house-1", "Hip roof and chimney", 50);
  step("house", "Back porch and windows", 18, 0.55);

  start("meter", "code", CHATS.creative, "game/paint/paint_meter.gd", "diff", 34);
  step("meter", "Writing paint_meter.gd", 33);

  start("karaoke", "supercollider", CHATS.sound, "audio/sources/sfx/karaoke.scd", "wave", 58);
  step("karaoke", "mic_tap: two finger taps on the grille", 52, 0.2);
  step("karaoke", "mic_feedback: 2.3 kHz speaker howl, a fifth creeping in", 24, 0.45);
  ev.push({ kind: "wave", work: "karaoke", peaks: wave.peaks.slice(0, Math.round(wave.peaks.length * 0.45)), seconds: wave.seconds, at: at(20) });

  start("lawn", "material-maker", CHATS.terrain, "art/materials/lawn_dents.ptex", "frame", 48);
  step("lawn", "Noise for shallow dents", 44, 0.3);
  frame("lawn", "mm-texture", "Blend with the lawn colours", 26);
  return ev;
}

type Tick = (t: number) => LiveEvent[];

let running: { stop: () => void } | null = null;

/** Start the feed (once). The seed lands at once; live work then moves on a few times a second. */
export async function startDemoFeed(): Promise<void> {
  if (running) return;
  const code = paintMeter.replace(/\t/g, "    ").split("\n");
  const wave = micFeedback as { peaks: number[]; seconds: number };
  const t0 = Date.now();
  const seedEvents = seed(t0, wave);
  // Where the code tile is: its first lines are already written.
  let line = Math.min(code.length, 14);
  seedEvents.push({ kind: "diff", work: "meter", lines: code.slice(0, line), at: t0 });
  await emit(LIVE_EVENT, seedEvents);

  const workerFrames = ["blender-yard-worker-1", "blender-yard-worker-2", "blender-yard-worker-3"];
  const workerSteps = ["Dome the tips so they read as skin", "Fingers stay joined to the palm", "Export yard_worker.glb"];
  const pickerFrames = ["godot-game-1", "godot-game-2", "godot-game-3"];
  let n = 0;
  let wavePart = 0.45;
  let seedStep = 8;
  let seedDone = false;
  const ticks: Tick[] = [
    // The code streams a few lines at a time.
    (t) => {
      if (line >= code.length) return n % 12 === 0 ? [{ kind: "step", work: "meter", step: "Lint and tests pass", at: t, progress: 1 }] : [];
      const next = code.slice(line, line + 3);
      line += next.length;
      return [{ kind: "diff", work: "meter", lines: next, at: t }];
    },
    (t) => (n % 4 === 0 ? [{ kind: "frame", work: "worker", image: img(workerFrames[(n / 4) % 3 | 0]), step: workerSteps[(n / 4) % 3 | 0], at: t }] : []),
    (t) => (n % 5 === 2 ? [{ kind: "frame", work: "picker", image: img(pickerFrames[(n / 5) % 3 | 0]), step: "Outfit cards in a row", at: t }] : []),
    (t) => {
      // The seed bag's label gets painted, then the change lands for review.
      if (n % 3 !== 1 || seedDone) return [];
      seedStep++;
      const out: LiveEvent[] = [{ kind: "step", work: "seedbag", step: SEED_KRITA[seedStep - 1], at: t, progress: seedStep / SEED_KRITA.length }];
      if (seedStep >= SEED_KRITA.length - 1) out.push({ kind: "frame", work: "seedbag", image: img("krita-seed-bag-2"), step: SEED_KRITA[seedStep - 1], at: t });
      if (seedStep >= SEED_KRITA.length) {
        seedDone = true;
        out.push({ kind: "done", work: "seedbag", transaction_id: DEMO_REVIEW_TXS[2], files: ["art/sources/maps/seed_bag/seed_bag_albedo.kra", "art/sources/maps/seed_bag/seed_bag_albedo.png"], at: t });
      }
      return out;
    },
    (t) => {
      if (n % 2 !== 0 || !wave.peaks.length) return [];
      wavePart = wavePart >= 1 ? 0.1 : Math.min(1, wavePart + 0.05);
      return [{ kind: "wave", work: "karaoke", peaks: wave.peaks.slice(0, Math.round(wave.peaks.length * wavePart)), seconds: wave.seconds, at: t }];
    },
    (t) => (n % 6 === 3 ? [{ kind: "frame", work: "house", image: img(n % 12 === 3 ? "blender-house-2" : "blender-house-1"), step: "Back porch and windows", at: t }] : []),
  ];
  const timer = setInterval(() => {
    n++;
    const t = Date.now();
    const events = ticks.flatMap((f) => f(t));
    if (events.length) void emit(LIVE_EVENT, events);
  }, 700);
  running = { stop: () => clearInterval(timer) };
}

export function stopDemoFeed() {
  running?.stop();
  running = null;
}
