<script lang="ts">
  import { fly } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import Icon from "../components/Icon.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import Canvas from "./Canvas.svelte";
  import FocusPanel from "./FocusPanel.svelte";
  import { board, closeFocus, counts, toggleTool, toolsOnBoard, visibleWorks, workById } from "./state.svelte";
  import { app, go } from "../lib/store.svelte";
  import { toolInfo } from "../lib/format";
  import { reduced } from "../lib/motion";
  import { commandAt, comboOf } from "../lib/keymap.svelte";
  import type { GroupBy, Show } from "./types";

  /** The Whiteboard: watch, live, what every agent is making across chats and
   *  tools, on a free canvas. Read-only: it shows the tools' own frames and never
   *  drives them. */
  const c = $derived(counts());
  const focused = $derived(board.focus ? workById(board.focus) : undefined);
  const shown = $derived(visibleWorks().length);
  const GROUPS: [GroupBy, string][] = [["chat", "Chat"], ["tool", "Tool"]];
  const SHOWS: [Show, string][] = [["all", "All"], ["live", "Live"], ["review", "Waiting"]];
  let canvas: Canvas | undefined = $state();
  // A filter that hides the focused tile closes its focus: the sheet never describes a tile that isn't there.
  $effect(() => {
    if (board.focus && !visibleWorks().some((w) => w.id === board.focus)) closeFocus();
  });

  /** ⌘0 fits, ⌘= and ⌘− zoom (the keymap's Whiteboard group), Esc leaves focus; only while the Whiteboard shows. */
  function onkey(e: KeyboardEvent) {
    if (app.paletteOpen || app.view !== "whiteboard") return;
    const t = e.target as HTMLElement | null;
    if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
    if (e.key === "Escape" && board.focus && !document.querySelector('[role="menu"], [role="dialog"]')) {
      e.preventDefault();
      closeFocus();
      return;
    }
    if (!(e.metaKey || e.ctrlKey) || !canvas) return;
    const combo = comboOf(e);
    const id = combo ? commandAt(combo) : undefined;
    if (id === "board-fit") {
      e.preventDefault();
      canvas.resetMoved();
      canvas.fit();
    } else if (id === "board-zoom-in") {
      e.preventDefault();
      canvas.zoomBy(1.25);
    } else if (id === "board-zoom-out") {
      e.preventDefault();
      canvas.zoomBy(1 / 1.25);
    }
  }
  const sheet = (node: Element) => fly(node, { x: 24, duration: reduced() ? 0 : 200, easing: cubicOut, opacity: 0 });
</script>

<svelte:window onkeydown={onkey} />

<div class="wb">
  <header class="wb-head">
    <h2>Whiteboard</h2>
    <span class="sub num" title="The Whiteboard shows what the tools render; it never drives them">{c.live} being made · {c.review} waiting for you</span>
    <span class="sp"></span>
    {#if board.works.length}
      <div class="tools" role="group" aria-label="Tools shown">
        {#each toolsOnBoard() as t (t)}
          <button class="chip tool" aria-pressed={!board.hiddenTools.includes(t)} aria-label="{toolInfo(t).name}" title="{board.hiddenTools.includes(t) ? 'Show' : 'Hide'} {toolInfo(t).name}" onclick={() => toggleTool(t)}><ToolGlyph tool={t} /></button>
        {/each}
      </div>
      <div class="seg" role="radiogroup" aria-label="Show">
        {#each SHOWS as [v, label] (v)}<button role="radio" aria-checked={board.show === v} onclick={() => (board.show = v)}>{label}</button>{/each}
      </div>
      <div class="seg" role="radiogroup" aria-label="Group by">
        {#each GROUPS as [v, label] (v)}<button role="radio" aria-checked={board.groupBy === v} onclick={() => (board.groupBy = v)}>{label}</button>{/each}
      </div>
    {/if}
  </header>

  <div class="wb-body">
    {#if !board.works.length}
      <div class="empty">
        <span class="empty-ico" aria-hidden="true"><Icon name="whiteboard" cls="sm" /></span>
        <p class="empty-t">Nothing being made right now</p>
        <p class="empty-s">Models, textures, sounds and code show here, live, while Journeyman works on them</p>
        <button class="btn" onclick={() => go("chat")}><Icon name="chat" cls="sm" />Ask Journeyman for the next thing</button>
      </div>
    {:else}
      <Canvas bind:this={canvas} />
      {#if !shown}
        <p class="filtered">Nothing matches the filter <button class="link" onclick={() => { board.show = "all"; board.hiddenTools = []; }}>Show everything</button></p>
      {/if}
    {/if}
    {#if focused}
      {#key focused.id}<div class="sheet" in:sheet><FocusPanel work={focused} /></div>{/key}
    {/if}
  </div>
</div>

<style>
  .wb { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; container-type: inline-size; }
  /* The header shrinks before it spills: the counts give way first, then the controls wrap to a second row. */
  .wb-head { display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; min-height: var(--header); padding: 8px 16px 8px 24px; border-bottom: 1px solid var(--line); flex: none; min-width: 0; }
  .wb-head h2 { margin: 0; font-size: 14px; font-weight: 500; }
  .sub { flex: 0 1 auto; min-width: 0; color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .sp { flex: 1; }
  @container (max-width: 560px) { .sub { display: none; } }
  .tools { display: flex; gap: 2px; }
  .chip.tool { width: 24px; height: 24px; padding: 0; justify-content: center; display: inline-grid; place-items: center; }
  /* Brass stays for what is yours to decide: a shown tool is plain, a hidden one fades. */
  .chip.tool[aria-pressed="true"] { background: none; border-color: var(--line); }
  .chip.tool[aria-pressed="false"] { opacity: .4; border-style: dashed; }
  .wb-head .seg button { height: 24px; padding: 0 10px; font-size: 12px; }
  .wb-body { position: relative; display: flex; flex: 1; min-height: 0; min-width: 0; }
  .sheet { display: flex; min-height: 0; }
  .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; background: var(--bg-sunk); background-image: radial-gradient(circle, var(--line-strong) 1px, transparent 1.2px); background-size: 20px 20px; animation: rise var(--t-slow) var(--ease-out) both; }
  .empty-ico { display: grid; place-items: center; color: var(--text-3); }
  .empty-t { margin: 0; font-size: 15px; font-weight: 500; }
  .empty-s { margin: 0 0 8px; font-size: 13px; color: var(--text-3); max-width: 360px; text-align: center; }
  .filtered { position: absolute; top: 16px; left: 50%; translate: -50% 0; margin: 0; padding: 6px 12px; border-radius: var(--r-md); background: var(--bg-raised); border: 1px solid var(--line-strong); box-shadow: var(--shadow-md); font-size: 13px; color: var(--text-2); display: flex; gap: 8px; align-items: center; }
</style>
