<script lang="ts">
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import { decide, select } from "../lib/store.svelte";
  import { beginDrag, cameraMoved, dragTo, endDrag, frame, lockReason, pickAt, scene, sceneName, scriptOnly, setMode, view, waiting, active } from "./state.svelte";

  /** The picture of the scene, drawn by the hidden Godot: drag to orbit, ⇧-drag (or the
   *  right button) to pan, scroll to zoom, click to pick, and drag the picked node's
   *  handles to move, turn or size it. A change waiting on the scene shows its before
   *  in the corner and Accept / Discard in a bar over the scene. */
  const AXIS = ["x", "y", "z"];
  let host: HTMLDivElement | undefined = $state();
  let box = $state({ w: 0, h: 0 });
  const flat = $derived(scene.opened?.kind === "ui");
  /** Where the picture sits in the viewport (a UI scene keeps its own shape). */
  const shown = $derived.by(() => {
    const head = scene.head;
    if (!flat || !head || !box.w) return { x: 0, y: 0, w: box.w, h: box.h };
    const pad = 32;
    const s = Math.min((box.w - pad * 2) / head.w, (box.h - pad * 2 - 24) / head.h, 1);
    return { x: (box.w - head.w * s) / 2, y: (box.h - 24 - head.h * s) / 2, w: head.w * s, h: head.h * s };
  });
  /** Picture pixels to viewport pixels. */
  const k = $derived(scene.head && shown.w ? shown.w / scene.head.w : 1);
  const rect = $derived(scene.head?.select?.length === 4 ? scene.head.select : null);
  const gizmo = $derived(scene.head?.gizmo?.visible && !lockReason() && (scene.placed?.dim === "3d" || scene.placed?.dim === "2d") ? scene.head.gizmo : null);
  /** The handles' arms: X, Y, Z in 3D; X and Y in 2D, where a turn is in the plane. */
  const arms = $derived(AXIS.slice(0, gizmo?.tips?.length ?? 3));
  const flat2d = $derived(scene.opened?.kind === "2d");
  const tx = $derived(waiting());

  onMount(() => {
    if (!host) return;
    const observer = new ResizeObserver(() => {
      if (!host) return;
      const r = host.getBoundingClientRect();
      box = { w: r.width, h: r.height };
      const scale = Math.min(window.devicePixelRatio || 1, 2, 1920 / Math.max(r.width, 1));
      view.w = Math.round(r.width * scale);
      view.h = Math.round(r.height * scale);
      view.scale = scale;
      void frame();
    });
    observer.observe(host);
    return () => observer.disconnect();
  });

  // ---------- the camera ----------
  let press = $state<{ x: number; y: number; pan: boolean; moved: boolean } | null>(null);
  function down(e: PointerEvent) {
    // The bar, the notes and their buttons are not the scene.
    if (e.button === 1 || !scene.opened || (e.target as HTMLElement).closest("button, .accept, .note")) return;
    press = { x: e.clientX, y: e.clientY, pan: e.shiftKey || e.button === 2, moved: false };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    host?.focus({ preventScroll: true });
  }
  function move(e: PointerEvent) {
    if (!press || flat) return;
    const dx = e.clientX - press.x;
    const dy = e.clientY - press.y;
    if (!press.moved && Math.hypot(dx, dy) < 4) return;
    press.moved = true;
    press.x = e.clientX;
    press.y = e.clientY;
    const c = scene.camera;
    const head = scene.head;
    if (scene.opened?.kind === "2d") {
      const per = (head?.units_per_px ?? 1) / k;
      c.pan = [c.pan[0] - dx * per, c.pan[1] - dy * per, 0];
    } else if (press.pan && head?.right && head.up && head.metres_per_px) {
      const per = head.metres_per_px / k;
      c.pan = c.pan.map((v, i) => v + (-dx * head.right![i] + dy * head.up![i]) * per);
      c.own = "";
    } else {
      c.yaw -= dx * 0.4;
      c.pitch = Math.max(-89, Math.min(89, c.pitch - dy * 0.3));
      c.own = "";
    }
    cameraMoved();
  }
  function up(e: PointerEvent) {
    const was = press;
    press = null;
    if (!was || was.moved || !scene.head) return;
    const r = host!.getBoundingClientRect();
    void pickAt((e.clientX - r.left - shown.x) / k, (e.clientY - r.top - shown.y) / k);
  }
  function wheel(e: WheelEvent) {
    if (!scene.opened || flat) return;
    e.preventDefault();
    const c = scene.camera;
    c.dist = Math.max(0.03, Math.min(40, c.dist * Math.exp(e.deltaY * 0.0015)));
    c.own = "";
    cameraMoved();
  }
  export function fit() {
    Object.assign(scene.camera, { yaw: 35, pitch: -28, dist: 1, pan: [0, 0, 0], own: "", focus: "" });
    void frame();
  }
  /** Frame the picked node. */
  export function focusPicked() {
    if (!scene.picked) return;
    Object.assign(scene.camera, { dist: 1, pan: [0, 0, 0], own: "", focus: scene.picked });
    void frame();
  }

  // ---------- the handles ----------
  let grab: { axis: number; x: number; y: number; origin: [number, number]; dir: [number, number]; px: number; length: number; facing: number; angle: number } | null = null;
  function grabHandle(e: PointerEvent, axis: number) {
    const g = gizmo;
    if (!g?.origin || !g.tips || !beginDrag()) return;
    e.stopPropagation();
    e.preventDefault();
    const r = host!.getBoundingClientRect();
    const o: [number, number] = [g.origin[0] * k + shown.x, g.origin[1] * k + shown.y];
    const tip = axis < g.tips.length ? g.tips[axis] : g.origin;
    const vx = tip[0] * k + shown.x - o[0];
    const vy = tip[1] * k + shown.y - o[1];
    const px = Math.hypot(vx, vy) || 1;
    // A 2D turn is in the plane, whichever arm it was taken by.
    if (flat2d && scene.tool === "turn") axis = 3;
    grab = { axis, x: e.clientX, y: e.clientY, origin: o, dir: [vx / px, vy / px], px, length: g.length ?? 1, facing: flat2d ? -1 : (g.facing?.[axis] ?? 1), angle: Math.atan2(e.clientY - r.top - o[1], e.clientX - r.left - o[0]) };
    (e.currentTarget as Element).setPointerCapture(e.pointerId);
    host?.focus({ preventScroll: true });
  }
  function dragHandle(e: PointerEvent) {
    if (!grab) return;
    const dx = e.clientX - grab.x;
    const dy = e.clientY - grab.y;
    const along = (dx * grab.dir[0] + dy * grab.dir[1]) / grab.px;
    const snap = e.ctrlKey || e.metaKey;
    if (scene.tool === "move") dragTo(grab.axis, along * grab.length, snap);
    else if (scene.tool === "turn") {
      const r = host!.getBoundingClientRect();
      let turned = Math.atan2(e.clientY - r.top - grab.origin[1], e.clientX - r.left - grab.origin[0]) - grab.angle;
      if (turned > Math.PI) turned -= Math.PI * 2;
      if (turned < -Math.PI) turned += Math.PI * 2;
      // Seen from its tip an axis turns anticlockwise; the screen's y runs down.
      dragTo(grab.axis, grab.facing >= 0 ? -turned : turned, snap);
    } else dragTo(grab.axis, grab.axis === 3 ? 1 + (dx - dy) / 120 : 1 + along, snap);
  }
  function dropHandle() {
    if (!grab) return;
    const axis = grab.axis;
    grab = null;
    void endDrag(axis);
  }
  const px = (p: number[] | undefined, i: number) => (p ? p[i] * k + (i ? shown.y : shown.x) : 0);
  const TOOL_WORD = { move: "Move", turn: "Turn", size: "Size" } as const;
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex -->
<div
  class="stage"
  class:flat
  class:orbiting={!!press?.moved}
  bind:this={host}
  role="application"
  tabindex="0"
  aria-label="{sceneName(active())}: the scene. Drag to look around, click to pick a node."
  data-testid="scene-stage"
  data-frames={scene.frames}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={() => (press = null)}
  onwheel={wheel}
  ondblclick={focusPicked}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#if scriptOnly()}
    <div class="note" role="status">
      <Icon name="script" />
      <h3>Nothing to draw from the file</h3>
      <p>{sceneName(scene.info?.built_by ?? "")} builds this scene when the game starts.</p>
      <button class="btn onstage" onclick={() => void setMode("run")} data-testid="scene-run-scripts"><Icon name="play" cls="sm" />Run its scripts</button>
    </div>
  {:else if scene.error}
    <div class="note" role="alert">
      <Icon name="warn" />
      <h3>Godot couldn't draw this scene</h3>
      <p>{scene.error}</p>
    </div>
  {:else if scene.picture}
    <img class="shot" src={scene.picture} alt="{sceneName(active())} drawn by Godot" draggable="false" style:left="{shown.x}px" style:top="{shown.y}px" style:width="{shown.w}px" style:height="{shown.h}px" class:dim={scene.loading} data-testid="scene-picture" />
    {#if flat && scene.head}<span class="size num">{scene.head.w} × {scene.head.h}{#if k < 0.995} · shown at {Math.round(k * 100)}%{/if}</span>{/if}
    {#if rect}
      <div class="sel" data-testid="scene-selection" style:left="{rect[0] * k + shown.x - 3}px" style:top="{rect[1] * k + shown.y - 3}px" style:width="{rect[2] * k + 6}px" style:height="{rect[3] * k + 6}px"></div>
    {/if}
    {#if gizmo}
      <svg class="gizmo" data-testid="scene-gizmo" data-tool={scene.tool} aria-hidden="false" role="group" aria-label="{TOOL_WORD[scene.tool]} handles">
        {#each arms as name, i (name)}
          <line class="arm {name}" x1={px(gizmo.origin, 0)} y1={px(gizmo.origin, 1)} x2={px(gizmo.tips?.[i], 0)} y2={px(gizmo.tips?.[i], 1)} />
        {/each}
        {#each arms as name, i (name)}
          <g class="handle {name}" role="slider" tabindex="-1" aria-label="{TOOL_WORD[scene.tool]} along {name.toUpperCase()}" aria-valuenow={scene.placed?.position?.[i] ?? 0} data-testid="scene-handle-{name}" onpointerdown={(e) => grabHandle(e, i)} onpointermove={dragHandle} onpointerup={dropHandle} onpointercancel={dropHandle}>
            <circle class="hit" cx={px(gizmo.tips?.[i], 0)} cy={px(gizmo.tips?.[i], 1)} r="12" />
            {#if scene.tool === "move"}
              <circle class="head" cx={px(gizmo.tips?.[i], 0)} cy={px(gizmo.tips?.[i], 1)} r="5.5" />
            {:else if scene.tool === "turn"}
              <circle class="head ring" cx={px(gizmo.tips?.[i], 0)} cy={px(gizmo.tips?.[i], 1)} r="6" />
            {:else}
              <rect class="head" x={px(gizmo.tips?.[i], 0) - 5} y={px(gizmo.tips?.[i], 1) - 5} width="10" height="10" rx="1.5" />
            {/if}
          </g>
        {/each}
        {#if scene.tool === "size"}
          <g class="handle all" role="slider" tabindex="-1" aria-label="Size on every axis" aria-valuenow={scene.placed?.scale?.[0] ?? 1} data-testid="scene-handle-all" onpointerdown={(e) => grabHandle(e, 3)} onpointermove={dragHandle} onpointerup={dropHandle} onpointercancel={dropHandle}>
            <circle class="hit" cx={px(gizmo.origin, 0)} cy={px(gizmo.origin, 1)} r="12" />
            <rect class="head" x={px(gizmo.origin, 0) - 5} y={px(gizmo.origin, 1) - 5} width="10" height="10" rx="1.5" />
          </g>
        {:else}
          <circle class="pivot" cx={px(gizmo.origin, 0)} cy={px(gizmo.origin, 1)} r="3" />
        {/if}
      </svg>
    {/if}
    {#if tx && scene.before && scene.showBefore}
      <figure class="was" data-testid="scene-before"><img src={scene.before} alt="{sceneName(active())} before the change" draggable="false" /><figcaption>Before</figcaption></figure>
    {/if}
  {:else if scene.loading || !scene.info}
    <div class="note" role="status" data-testid="scene-loading">
      <span class="spinner" aria-hidden="true"></span>
      <h3>Opening {sceneName(active())}</h3>
      <p>{#if scene.info}{scene.info.nodes.length} nodes. {/if}Godot is drawing it.</p>
    </div>
  {/if}

  {#if tx}
    <div class="accept" role="group" aria-label="The change waiting on this scene" data-testid="scene-accept">
      <div class="what"><b>{tx.summary}</b><span>{sceneName(active())} · waiting for you</span></div>
      {#if scene.beforeReady}<button class="btn sm ghost" aria-pressed={scene.showBefore} onclick={() => { scene.showBefore = !scene.showBefore; void frame(); }}>Before</button>{/if}
      <button class="btn sm" onclick={() => { select(tx.id, false); void decide(false, tx.id); }}>Discard</button>
      <button class="btn sm primary" onclick={() => { select(tx.id, false); void decide(true, tx.id); }}>Accept</button>
    </div>
  {/if}
</div>

<style>
  .stage { position: relative; flex: 1; min-width: 0; min-height: 0; background: var(--viewport); color: var(--on-viewport); overflow: hidden; cursor: grab; touch-action: none; user-select: none; outline: none; }
  .stage.orbiting { cursor: grabbing; }
  .stage.flat { cursor: default; }
  .stage:focus-visible { box-shadow: inset 0 0 0 2px var(--brass); }
  .shot { position: absolute; display: block; pointer-events: none; transition: opacity var(--t-med) var(--ease-out); }
  .flat .shot { box-shadow: 0 0 0 1px color-mix(in srgb, var(--on-viewport) 24%, transparent); }
  .shot.dim { opacity: .45; }
  .size { position: absolute; left: 0; right: 0; bottom: 10px; text-align: center; font-size: 11px; color: var(--on-viewport-2); }
  .sel { position: absolute; border: 1.5px solid var(--color-accent-dark); border-radius: 3px; box-shadow: 0 0 0 1px rgba(0, 0, 0, .45); pointer-events: none; }
  .gizmo { position: absolute; inset: 0; width: 100%; height: 100%; overflow: visible; pointer-events: none; }
  .arm { stroke-width: 2; stroke-linecap: round; }
  .x { --axis: var(--scene-axis-x); } .y { --axis: var(--scene-axis-y); } .z { --axis: var(--scene-axis-z); } .all { --axis: var(--on-overlay); }
  .arm { stroke: var(--axis); }
  .handle { pointer-events: auto; cursor: pointer; outline: none; }
  .hit { fill: transparent; }
  .head { fill: var(--axis); stroke: rgba(0, 0, 0, .55); stroke-width: 1; }
  .head.ring { fill: var(--viewport); stroke: var(--axis); stroke-width: 2.5; }
  .handle:hover .head { stroke: var(--on-overlay); }
  .pivot { fill: var(--on-overlay); stroke: rgba(0, 0, 0, .55); }
  .note { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); width: min(380px, calc(100% - 48px)); display: grid; justify-items: center; gap: 4px; text-align: center; cursor: default; }
  .note h3 { margin: 8px 0 0; font-size: 15px; font-weight: 500; }
  .note p { margin: 0 0 10px; font-size: 13px; color: var(--on-viewport-2); }
  .btn.onstage { background: color-mix(in srgb, var(--on-overlay) 10%, transparent); border-color: color-mix(in srgb, var(--on-overlay) 24%, transparent); color: var(--on-overlay); box-shadow: none; }
  .was { position: absolute; right: 10px; top: 48px; width: 216px; margin: 0; border-radius: var(--r-md); overflow: hidden; border: 1px solid color-mix(in srgb, var(--on-overlay) 30%, transparent); box-shadow: var(--shadow-md); background: var(--viewport); pointer-events: none; }
  .was img { display: block; width: 100%; }
  .was figcaption { position: absolute; left: 6px; top: 6px; font-size: 11px; font-weight: 500; line-height: 18px; padding: 0 6px; border-radius: var(--r-xs); background: var(--overlay); color: var(--on-overlay); }
  .accept { position: absolute; left: 50%; bottom: 14px; transform: translateX(-50%); display: flex; align-items: center; gap: 8px; padding: 8px 10px 8px 16px; max-width: calc(100% - 24px); border-radius: var(--r-xl); background: var(--bg-raised); color: var(--text); border: 1px solid var(--line-strong); box-shadow: var(--shadow-lg); white-space: nowrap; cursor: default; }
  .accept::before { content: ""; position: absolute; left: 0; top: 12px; bottom: 12px; width: 2px; border-radius: 1px; background: var(--brass); }
  .what { display: grid; min-width: 0; margin-right: 4px; }
  .what b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; }
  .what span { font-size: 12px; color: var(--text-3); }
</style>
