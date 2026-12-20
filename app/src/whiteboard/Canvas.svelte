<script lang="ts">
  import { onDestroy, onMount, untrack } from "svelte";
  import Icon from "../components/Icon.svelte";
  import ProviderMark from "../components/ProviderMark.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import Tile from "./Tile.svelte";
  import { board, groups, reportVisible, type Group } from "./state.svelte";
  import type { Work } from "./types";
  import { toolInfo } from "../lib/format";
  import { reduced } from "../lib/motion";

  /** The Whiteboard's canvas, FigJam-like. Each chat (or tool) is a section of
   *  tiles, laid out by itself. Drag the background or scroll to pan; pinch,
   *  ⌘/Ctrl + scroll, ⌘+ and ⌘− zoom; ⌘0 fits everything. The minimap shows
   *  where you are and moves you there. Tiles out of sight are reported, so the
   *  live channel sends them no frames. */
  const TILE_W = 248;
  const TILE_H = 318;
  const GAP = 16;
  const HEAD = 44;
  /** The "Helpers" line above a chat's helper tiles (subagents, tasks). */
  const SUBHEAD = 28;
  const PAD = 16;
  const ROW_W = 1440;
  const MIN_Z = 0.25;
  const MAX_Z = 2;
  /** A fitted view never goes smaller than this, so tiles stay readable. */
  const READABLE = 0.72;

  /** A compact row: settled work with nothing to see (state.svelte.ts hasView). */
  const ROW_H = 76;

  /** One block of tiles in a section: its top (from the section's top), its tiles and their height. */
  interface Block { top: number; list: Work[]; h: number }
  interface Placed { g: Group; x: number; y: number; w: number; h: number; cols: number; blocks: Block[]; subLine: number }
  const placed = $derived.by((): Placed[] => {
    const out: Placed[] = [];
    let x = 0;
    let y = 0;
    let rowH = 0;
    for (const g of groups()) {
      const cols = Math.max(1, Math.min(3, Math.max(g.works.length, g.plain.length, g.subs.length, g.subPlain.length)));
      const blocks: Block[] = [];
      let top = HEAD;
      const add = (list: Work[], h: number) => {
        if (!list.length) return;
        blocks.push({ top, list, h });
        top += Math.ceil(list.length / cols) * (h + GAP);
      };
      add(g.works, TILE_H);
      add(g.plain, ROW_H);
      // The helpers come under the chat's own, below their line.
      const subLine = g.subs.length || g.subPlain.length ? top : -1;
      if (subLine >= 0) top += SUBHEAD;
      add(g.subs, TILE_H);
      add(g.subPlain, ROW_H);
      const w = PAD * 2 + cols * TILE_W + (cols - 1) * GAP;
      if (x > 0 && x + w > ROW_W) {
        x = 0;
        y += rowH + 48;
        rowH = 0;
      }
      out.push({ g, x, y, w, h: top, cols, blocks, subLine });
      x += w + 48;
      rowH = Math.max(rowH, top);
    }
    return out;
  });
  /** Every tile's place and height on the board, for sight, focus and the minimap. */
  const rects = $derived(
    placed.flatMap((p) =>
      p.blocks.flatMap((b) =>
        b.list.map((w, i) => ({
          id: w.id,
          state: w.state,
          x: p.x + PAD + (i % p.cols) * (TILE_W + GAP),
          y: p.y + b.top + Math.floor(i / p.cols) * (b.h + GAP),
          h: b.h,
        })),
      ),
    ),
  );
  const world = $derived({
    w: Math.max(1, ...placed.map((p) => p.x + p.w)),
    h: Math.max(1, ...placed.map((p) => p.y + p.h)),
  });

  let el: HTMLDivElement | undefined = $state();
  let vw = $state(1);
  let vh = $state(1);
  // The view the user left the board at comes back with them (a tab switch keeps it).
  let pan = $state(board.view.moved ? { ...board.view.pan } : { x: 40, y: 32 });
  let zoom = $state(board.view.moved ? board.view.zoom : 1);
  /** A move the app makes (fit, zoom keys, focus) eases; the hand's own moves don't. */
  let easing = $state(false);
  let easeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Once the user moves the board, it stops fitting itself as work arrives. */
  let moved = board.view.moved;
  const clampZoom = (z: number) => Math.min(MAX_Z, Math.max(MIN_Z, z));
  /** The zoom bar and minimap float over the canvas's bottom edge; a fitted board keeps clear of them. */
  const HUD = 120 + 16 + 16 + 8;
  /** The board's own toolbar (filters) floats over the top left; a fitted board starts below it. */
  const TOP = 12 + 32 + 12;
  /** How much of the board always stays in view, in screen px: about one tile. */
  const KEEP = 160;
  $effect(() => {
    board.view = { zoom, pan: { ...pan }, moved: moved || drag !== null };
  });

  function ease() {
    if (reduced()) return;
    easing = true;
    if (easeTimer) clearTimeout(easeTimer);
    easeTimer = setTimeout(() => (easing = false), 240);
  }
  /** The board can be moved until about a tile of it is left in view, no further. */
  function bound(p: { x: number; y: number }, z = zoom) {
    const kx = Math.min(KEEP, vw / 2, world.w * z);
    const ky = Math.min(KEEP, vh / 2, world.h * z);
    return {
      x: Math.min(vw - kx, Math.max(kx - world.w * z, p.x)),
      y: Math.min(vh - ky, Math.max(ky - world.h * z, p.y)),
    };
  }
  /** After a move: if no tile is left in sight (a gap between sections), the nearest one eases back in. */
  function settleView() {
    if (!rects.length || vw <= 1) return;
    const vx = -pan.x / zoom, vy = -pan.y / zoom, w = vw / zoom, h = vh / zoom;
    const seen = rects.some((r) => r.x + TILE_W > vx && r.x < vx + w && r.y + r.h > vy && r.y < vy + h);
    if (seen) return;
    const cx = vx + w / 2, cy = vy + h / 2;
    const near = rects.reduce((a, r) => (Math.hypot(r.x + TILE_W / 2 - cx, r.y + r.h / 2 - cy) < Math.hypot(a.x + TILE_W / 2 - cx, a.y + a.h / 2 - cy) ? r : a));
    ease();
    pan = bound(showRect(near.x * zoom + pan.x, near.y * zoom + pan.y, TILE_W * zoom, near.h * zoom));
  }
  /** The pan that brings a box (screen px, canvas-relative) into view with the least movement. */
  function showRect(l: number, t: number, w: number, h: number, m = 16) {
    let dx = 0, dy = 0;
    if (w + m * 2 > vw) dx = m - l;
    else if (l < m) dx = m - l;
    else if (l + w > vw - m) dx = vw - m - (l + w);
    if (h + m * 2 > vh) dy = m - t;
    else if (t < m) dy = m - t;
    else if (t + h > vh - m) dy = vh - m - (t + h);
    return { x: pan.x + dx, y: pan.y + dy };
  }
  function zoomAt(z: number, cx = vw / 2, cy = vh / 2) {
    const nz = clampZoom(z);
    pan = bound({ x: cx - ((cx - pan.x) / zoom) * nz, y: cy - ((cy - pan.y) / zoom) * nz }, nz);
    zoom = nz;
  }
  export function zoomBy(f: number) {
    moved = true;
    ease();
    zoomAt(zoom * f);
  }
  /** Everything in view, at a readable size, clear of the zoom bar and minimap; from the top left when it can't all fit. */
  export function fit(animate = true) {
    if (animate) ease();
    const m = 40;
    const room = Math.max(vh / 2, vh - TOP - HUD);
    const z = clampZoom(Math.max(READABLE, Math.min((vw - m * 2) / world.w, room / world.h, 1)));
    zoom = z;
    pan = { x: Math.max(m, (vw - world.w * z) / 2), y: Math.max(TOP, TOP + (room - world.h * z) / 2) };
  }
  export function resetMoved() {
    moved = false;
  }

  onMount(() => {
    // Measured now, not on the first resize report a frame later: the board never shows unfitted.
    vw = el!.clientWidth || vw;
    vh = el!.clientHeight || vh;
    if (!moved) fit(false);
  });
  // Fit again as sections come and go or the window resizes, until the user moves the board.
  let fittedFor = "";
  $effect(() => {
    const key = `${board.groupBy}:${placed.map((p) => `${p.g.key}${p.g.works.length}+${p.g.subs.length}`).join()}:${vw}x${vh}`;
    if (key !== fittedFor && placed.length && vw > 1) {
      fittedFor = key;
      // The focus panel narrowing the canvas is no reason to re-fit: focus centres the tile instead.
      if (!moved && !untrack(() => board.focus)) fit(false);
    }
  });

  /** The focused tile in the middle of what's left of the canvas (above the zoom bar and minimap). */
  function centreOn(id: string) {
    const r = rects.find((t) => t.id === id);
    if (!r) return;
    moved = true;
    const room = Math.max(vh / 2, vh - HUD + 32);
    pan = { x: vw / 2 - (r.x + TILE_W / 2) * zoom, y: Math.max(TOP - r.y * zoom, room / 2 - (r.y + r.h / 2) * zoom) };
  }
  // Focus: the tile slides to the middle of what's left of the canvas.
  let lastFocus = "";
  $effect(() => {
    const id = board.focus;
    if (!id || id === lastFocus) {
      lastFocus = id;
      return;
    }
    lastFocus = id;
    // After the focus panel has taken its width (two frames: layout, then the size reading).
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        ease();
        centreOn(id);
      }),
    );
  });
  // While a tile is focused, a resize (the window, a pane) keeps it centred.
  let sizedFor = "";
  $effect(() => {
    const key = `${vw}x${vh}`;
    if (key === sizedFor) return;
    const first = !sizedFor;
    sizedFor = key;
    const id = untrack(() => board.focus);
    if (!first && id && id === lastFocus) centreOn(id);
  });

  // ---- the hand: drag, scroll, pinch ----
  let drag = $state<{ x: number; y: number; px: number; py: number } | null>(null);
  function down(e: PointerEvent) {
    if (e.button !== 0 || (e.target as HTMLElement).closest(".tile, .mini, .zoom")) return;
    drag = { x: e.clientX, y: e.clientY, px: pan.x, py: pan.y };
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  }
  function move(e: PointerEvent) {
    if (!drag) return;
    moved = true;
    pan = bound({ x: drag.px + e.clientX - drag.x, y: drag.py + e.clientY - drag.y });
  }
  function up() {
    if (!drag) return;
    drag = null;
    settleView();
  }
  function local(e: { clientX: number; clientY: number }) {
    const r = el!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top] as const;
  }
  // Wheel events come in bursts; apply at most one change per frame.
  let wheelAcc = { dx: 0, dy: 0, zoom: 1, cx: 0, cy: 0 };
  let wheelFrame = 0;
  let wheelSettle: ReturnType<typeof setTimeout> | null = null;
  function wheel(e: WheelEvent) {
    e.preventDefault();
    moved = true;
    easing = false;
    const unit = e.deltaMode === 1 ? 16 : 1;
    if (e.ctrlKey || e.metaKey) {
      // A trackpad pinch arrives as Ctrl + wheel (Chromium); a mouse wheel with ⌘.
      [wheelAcc.cx, wheelAcc.cy] = local(e);
      wheelAcc.zoom *= Math.exp(-e.deltaY * unit * 0.01);
    } else {
      wheelAcc.dx += e.deltaX * unit;
      wheelAcc.dy += e.deltaY * unit;
    }
    if (!wheelFrame) wheelFrame = requestAnimationFrame(flushWheel);
  }
  function flushWheel() {
    wheelFrame = 0;
    if (wheelAcc.zoom !== 1) zoomAt(zoom * wheelAcc.zoom, wheelAcc.cx, wheelAcc.cy);
    if (wheelAcc.dx || wheelAcc.dy) pan = bound({ x: pan.x - wheelAcc.dx, y: pan.y - wheelAcc.dy });
    wheelAcc = { dx: 0, dy: 0, zoom: 1, cx: 0, cy: 0 };
    if (wheelSettle) clearTimeout(wheelSettle);
    wheelSettle = setTimeout(settleView, 160);
  }
  // A trackpad pinch in WebKit (the macOS app's webview) comes as gesture events.
  let pinch: { z: number; cx: number; cy: number } | null = null;
  type Gesture = UIEvent & { scale: number; clientX: number; clientY: number };
  function gestureStart(e: Event) {
    e.preventDefault();
    const [cx, cy] = local(e as Gesture);
    pinch = { z: zoom, cx, cy };
  }
  function gestureChange(e: Event) {
    e.preventDefault();
    if (!pinch) return;
    moved = true;
    easing = false;
    zoomAt(pinch.z * (e as Gesture).scale, pinch.cx, pinch.cy);
  }
  function gestureEnd(e: Event) {
    e.preventDefault();
    pinch = null;
  }
  onMount(() => {
    const node = el!;
    node.addEventListener("gesturestart", gestureStart);
    node.addEventListener("gesturechange", gestureChange);
    node.addEventListener("gestureend", gestureEnd);
    return () => {
      node.removeEventListener("gesturestart", gestureStart);
      node.removeEventListener("gesturechange", gestureChange);
      node.removeEventListener("gestureend", gestureEnd);
    };
  });

  // ---- tiles in sight ----
  const view = $derived({ x: -pan.x / zoom, y: -pan.y / zoom, w: vw / zoom, h: vh / zoom });
  const inSight = $derived(
    rects.filter((r) => r.x + TILE_W > view.x && r.x < view.x + view.w && r.y + r.h > view.y && r.y < view.y + view.h).map((r) => r.id),
  );
  $effect(() => {
    const ids = new Set(inSight);
    if (board.focus) ids.add(board.focus);
    reportVisible([...ids]);
  });
  onDestroy(() => {
    reportVisible([]);
    if (wheelFrame) cancelAnimationFrame(wheelFrame);
    if (wheelSettle) clearTimeout(wheelSettle);
    if (easeTimer) clearTimeout(easeTimer);
  });

  // ---- the minimap: the board in 184 px, the view as a frame on it ----
  const MINI_W = 184;
  const mini = $derived(Math.min(MINI_W / world.w, 120 / world.h));
  let miniDrag = false;
  function miniTo(e: PointerEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const wx = (e.clientX - r.left - 8) / mini;
    const wy = (e.clientY - r.top - 8) / mini;
    moved = true;
    pan = bound({ x: vw / 2 - wx * zoom, y: vh / 2 - wy * zoom });
  }
  function miniDown(e: PointerEvent) {
    miniDrag = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    ease();
    miniTo(e);
  }
  function miniUp() {
    if (!miniDrag) return;
    miniDrag = false;
    settleView();
  }
  function miniMove(e: PointerEvent) {
    if (!miniDrag) return;
    easing = false;
    miniTo(e);
  }
  function miniKey(e: KeyboardEvent) {
    const step = 120 / zoom;
    const d: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const m = d[e.key];
    if (!m) return;
    e.preventDefault();
    moved = true;
    ease();
    pan = bound({ x: pan.x + m[0] * zoom, y: pan.y + m[1] * zoom });
  }

  /** Tab onto a tile that is off the canvas: the board pans to it (the canvas itself never scrolls). */
  function focusin(e: FocusEvent) {
    const t = e.target as HTMLElement | null;
    if (!el || !t?.closest(".world")) return;
    el.scrollLeft = 0;
    el.scrollTop = 0;
    const c = el.getBoundingClientRect();
    const box = (t.closest(".tile") ?? t).getBoundingClientRect();
    const r = box.width + 32 <= vw && box.height + 32 <= vh ? box : t.getBoundingClientRect();
    const next = showRect(r.left - c.left, r.top - c.top, r.width, r.height);
    if (next.x === pan.x && next.y === pan.y) return;
    moved = true;
    easing = false;
    pan = next;
  }
</script>

<div
  class="canvas"
  class:dragging={!!drag}
  class:easing
  bind:this={el}
  bind:clientWidth={vw}
  bind:clientHeight={vh}
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onwheel={wheel}
  onfocusin={focusin}
  style:background-position="{pan.x}px {pan.y}px"
  style:background-size="{20 * zoom}px {20 * zoom}px"
  role="region"
  aria-label="Whiteboard canvas"
  data-zoom={zoom.toFixed(3)}
  data-pan="{Math.round(pan.x)},{Math.round(pan.y)}"
>
  <div class="world" style:transform="translate3d({pan.x}px, {pan.y}px, 0) scale({zoom})">
    {#each placed as p (p.g.key)}
      <section class="sec" style:left="{p.x}px" style:top="{p.y}px" style:width="{p.w}px" style:height="{p.h}px" aria-label={p.g.tool ? toolInfo(p.g.tool).name : p.g.label} data-group={p.g.key}>
        <header class="sec-h">
          {#if p.g.agent}<ProviderMark agent={p.g.agent} size={14} />{:else if p.g.tool}<ToolGlyph tool={p.g.tool} size="sm" />{/if}
          <span class="sec-t" title={p.g.label}>{p.g.tool ? toolInfo(p.g.tool).name : p.g.label}</span>
          <span class="num cnt">{p.g.works.length + p.g.plain.length + p.g.subs.length + p.g.subPlain.length}</span>
        </header>
        {#snippet grid(list: Work[], h: number, chat: boolean)}
          {#if list.length}
            <div class="sec-grid" class:rows={h === ROW_H} style:grid-template-columns="repeat({p.cols}, {TILE_W}px)" style:grid-auto-rows="{h}px">
              {#each list as w (w.id)}<Tile work={w} {chat} compact={h === ROW_H} times={p.g.times[w.id] ?? 1} />{/each}
            </div>
          {/if}
        {/snippet}
        {@render grid(p.g.works, TILE_H, board.groupBy === "tool")}
        {@render grid(p.g.plain, ROW_H, board.groupBy === "tool")}
        {#if p.subLine >= 0}
          <!-- The chat's helpers (subagents, tasks it started), grouped under its own tiles. -->
          <div class="sec-sub" role="group" aria-label="Helpers of {p.g.label}" data-helpers>
            <div class="sub-h" style:height="{SUBHEAD}px">Helpers <span class="num">{p.g.subs.length + p.g.subPlain.length}</span></div>
            {@render grid(p.g.subs, TILE_H, false)}
            {@render grid(p.g.subPlain, ROW_H, false)}
          </div>
        {/if}
      </section>
    {/each}
  </div>

  <!-- While a tile is focused the sheet is the view: the zoom bar and minimap fold away so they never sit on the tiles around it (⌘+, ⌘− and ⌘0 still work). -->
  {#if !board.focus}
  <div class="zoom" role="group" aria-label="Zoom">
    <button class="icon-btn" aria-label="Zoom out" title="Zoom out (⌘−)" aria-disabled={zoom <= MIN_Z + 1e-3} onclick={() => zoomBy(1 / 1.25)}><Icon name="minus" /></button>
    <span class="pct num" aria-live="polite">{Math.round(zoom * 100)}%</span>
    <button class="icon-btn" aria-label="Zoom in" title="Zoom in (⌘+)" aria-disabled={zoom >= MAX_Z - 1e-3} onclick={() => zoomBy(1.25)}><Icon name="plus" /></button>
    <button class="icon-btn" aria-label="Fit everything" title="Fit everything (⌘0)" onclick={() => { moved = false; fit(); }}><Icon name="fit" /></button>
  </div>

  <div
    class="mini"
    role="slider"
    tabindex="0"
    aria-label="Minimap: drag or use the arrow keys to move the board"
    aria-valuetext="{inSight.length} of {rects.length} tiles in view"
    aria-valuenow={inSight.length}
    onpointerdown={miniDown}
    onpointermove={miniMove}
    onpointerup={miniUp}
    onpointercancel={miniUp}
    onkeydown={miniKey}
    style:width="{world.w * mini + 16}px"
    style:height="{world.h * mini + 16}px"
  >
    {#each placed as p (p.g.key)}
      <span class="m-sec" style:left="{8 + p.x * mini}px" style:top="{8 + p.y * mini}px" style:width="{p.w * mini}px" style:height="{p.h * mini}px"></span>
    {/each}
    {#each rects as r (r.id)}
      <i class="m-tile {r.state}" class:focus={board.focus === r.id} style:left="{8 + r.x * mini}px" style:top="{8 + r.y * mini}px" style:width="{TILE_W * mini}px" style:height="{r.h * mini}px"></i>
    {/each}
    <span class="m-view" style:left="{8 + view.x * mini}px" style:top="{8 + view.y * mini}px" style:width="{view.w * mini}px" style:height="{view.h * mini}px"></span>
  </div>
  {/if}
</div>

<style>
  /* A dotted board on the sunk surface; the dots move and scale with the canvas. */
  /* clip, not hidden: focus moving onto a tile never scrolls the canvas (the board pans instead). */
  .canvas { position: relative; flex: 1; min-width: 0; min-height: 0; overflow: clip; cursor: grab; touch-action: none; overscroll-behavior: none;
    background-color: var(--bg-sunk); background-image: radial-gradient(circle, var(--line-strong) 1px, transparent 1.2px); }
  .canvas.dragging { cursor: grabbing; }
  /* No transition unless the app eases a move: the hand and keyboard moves land at once, even under Reduce motion's 1ms rule. */
  .world { position: absolute; left: 0; top: 0; transform-origin: 0 0; will-change: transform; transition-property: none; }
  .easing .world { transition: transform var(--t-slow) var(--ease-io); }
  .easing { transition: background-position var(--t-slow) var(--ease-io), background-size var(--t-slow) var(--ease-io); }
  .sec { position: absolute; border-radius: var(--r-xl); background: color-mix(in srgb, var(--bg) 72%, transparent); border: 1px solid var(--line); }
  .sec-h { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 16px; font-size: 13px; font-weight: 500; min-width: 0; }
  .sec-t { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cnt { margin-left: auto; color: var(--text-3); font-size: 12px; font-weight: 400; }
  .sec-grid { display: grid; gap: 16px; padding: 0 16px 16px; align-items: stretch; }
  .sec-grid :global(.tile) { cursor: default; }
  .sub-h { display: flex; align-items: center; gap: 6px; padding: 0 16px; font-size: 12px; font-weight: 500; color: var(--text-3); border-top: 1px dashed var(--line); }
  .sub-h .num { font-weight: 400; }
  .zoom { position: absolute; left: 16px; bottom: 16px; display: flex; align-items: center; gap: 2px; padding: 2px; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-md); box-shadow: var(--shadow-md); }
  .zoom .icon-btn[aria-disabled="true"] { opacity: .4; cursor: default; }
  .pct { min-width: 44px; text-align: center; font-size: 12px; color: var(--text-2); }
  .mini { position: absolute; right: 16px; bottom: 16px; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-md); box-shadow: var(--shadow-md); overflow: hidden; cursor: default; touch-action: none; }
  .m-sec { position: absolute; border-radius: 2px; background: var(--bg-active); }
  .m-tile { position: absolute; border-radius: 1px; background: var(--line-strong); }
  .m-tile.live { background: var(--text-3); }
  /* Waiting tiles are outlined, not filled: brass marks what is yours to decide, it isn't a fill. */
  .m-tile.review { background: none; box-shadow: inset 0 0 0 1px var(--pending); }
  .m-tile.accepted { background: var(--ok); opacity: .6; }
  .m-tile.focus { outline: 1.5px solid var(--brass); outline-offset: 1px; }
  .m-view { position: absolute; border: 1.5px solid var(--text-2); border-radius: 2px; background: color-mix(in srgb, var(--text) 6%, transparent); pointer-events: none; }
</style>
