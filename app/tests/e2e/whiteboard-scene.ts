// A fixed Whiteboard scene for the e2e specs: `live://work` events as the Rust
// live channel sends them, with yard-day's real saved frames (src/whiteboard/demo,
// served by the dev server) and real chats and changes from the fixtures.
export const FRAME = (name: string) => `/src/whiteboard/demo/${name}.png`;
export const HEDGE_TX = "73a8548b51c54df8bd83a18adeaeb534";
export const POOL_TX = "f47324e8a2fc4951af65d49cde7c2846";
export const HANDS_CHAT = "20261128-205847-e30a56";
export const HEDGE_CHAT = "20261118-133353-6fc2a6";
export const SOUND_CHAT = "20261128-204126-995bfc";

type Ev = Record<string, unknown>;

/** The board's scene at `t0` (ms): two chats live, one with two changes waiting. */
export function scene(t0: number): Ev[] {
  const at = (s: number) => t0 - s * 1000;
  return [
    { kind: "start", work: "h/chat/worker", tool: "blender", chat: { id: HANDS_CHAT }, target: "res://art/characters/yard_worker.glb", mode: "frame", at: at(160) },
    { kind: "frame", work: "h/chat/worker", image: FRAME("blender-yard-worker-1"), step: "Open yard_worker.blend", at: at(150) },
    { kind: "frame", work: "h/chat/worker", image: FRAME("blender-yard-worker-2"), step: "Thicken the yardie's fingers", at: at(60) },
    { kind: "step", work: "h/chat/worker", step: "Dome the tips so they read as skin", progress: 0.6, at: at(20) },
    { kind: "start", work: "h/chat/meter", tool: "code", chat: { id: HANDS_CHAT }, target: "res://game/paint/paint_meter.gd", mode: "diff", at: at(30) },
    { kind: "step", work: "h/chat/meter", step: "Edit paint_meter.gd", at: at(30) },
    { kind: "diff", work: "h/chat/meter", lines: ["extends Node", "", "signal changed", "", "var level: Node = null"], at: at(29) },
    { kind: "start", work: "h/hedge/hedge", tool: "blender", chat: { id: HEDGE_CHAT }, target: "res://art/props/hedge.glb", mode: "frame", at: at(420) },
    { kind: "frame", work: "h/hedge/hedge", image: FRAME("blender-hedge"), step: "Leaf sprigs sticking out of the hedge surface", at: at(330) },
    { kind: "done", work: "h/hedge/hedge", transaction_id: HEDGE_TX, at: at(300) },
    { kind: "start", work: "h/hedge/pool", tool: "krita", chat: { id: HEDGE_CHAT }, target: "res://art/sources/maps/pool_shell/pool_shell_tile_albedo.kra", mode: "frame", at: at(380) },
    { kind: "frame", work: "h/hedge/pool", image: FRAME("krita-pool-tile-1"), step: "fill TileBase", at: at(370) },
    { kind: "frame", work: "h/hedge/pool", image: FRAME("krita-pool-tile-2"), step: "adjust Soften", at: at(270) },
    { kind: "done", work: "h/hedge/pool", transaction_id: POOL_TX, at: at(262) },
    { kind: "start", work: "h/sound/karaoke", tool: "supercollider", chat: { id: SOUND_CHAT }, target: "res://audio/sources/sfx/karaoke.scd", mode: "wave", at: at(58) },
    { kind: "step", work: "h/sound/karaoke", step: "mic_feedback: 2.3 kHz speaker howl", progress: 0.45, at: at(24) },
    { kind: "wave", work: "h/sound/karaoke", peaks: Array.from({ length: 40 }, (_, i) => Math.round(Math.abs(Math.sin(i / 3)) * 100) / 100), seconds: 1.3, at: at(20) },
  ];
}

/** Twelve live tiles for the perf check, each with a first frame. */
export function twelve(t0: number): Ev[] {
  const names = ["blender-yard-worker-1", "blender-house-1", "krita-seed-bag-1", "godot-game-1", "blender-hedge", "krita-pool-tile-1"];
  return Array.from({ length: 12 }, (_, i) => [
    { kind: "start", work: `p/${i}`, tool: ["blender", "krita", "godot", "material-maker"][i % 4], chat: { id: i < 6 ? HANDS_CHAT : SOUND_CHAT }, target: `res://art/perf/item_${i}.glb`, mode: "frame", at: t0 - 60_000 },
    { kind: "frame", work: `p/${i}`, image: FRAME(names[i % names.length]), step: "Start", at: t0 - 59_000 },
  ]).flat();
}
