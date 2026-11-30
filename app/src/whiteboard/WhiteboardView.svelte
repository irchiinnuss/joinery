<script lang="ts">
  import { onMount } from "svelte";
  import { fly } from "svelte/transition";
  import { cubicOut } from "svelte/easing";
  import Icon from "../components/Icon.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import Canvas from "./Canvas.svelte";
  import FocusPanel from "./FocusPanel.svelte";
  import { board, closeFocus, counts, focusWork, toggleTool, toolsOnBoard, visibleWorks, workById } from "./state.svelte";
  import { claimRight } from "../lib/panes.svelte";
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

  /** The Whiteboard's right pane is its focus panel: the top bar's right-pane toggle
   *  (and ⌘\\) opens it on the newest work being made (else the newest waiting, else
   *  the newest shown) and closes it. With nothing on the board there is no panel,
   *  and the toggle hides. */
  function openFocus() {
    const list = visibleWorks().length ? visibleWorks() : board.works;
    const newest = (ok: (s: string) => boolean) => [...list].reverse().find((w) => ok(w.state));
    const pick = newest((s) => s === "live") ?? newest((s) => s === "review") ?? list[list.length - 1];
    if (pick) focusWork(pick.id);
  }
  onMount(() => claimRight({ has: () => board.works.length > 0, open: () => !!board.focus, toggle: () => (board.focus ? closeFocus() : openFocus()) }));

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
  <h2 class="sr-only">Whiteboard</h2>
  <div class="wb-body">
    <div class="stage">
      {#if !board.works.length}
        <!-- The empty board is the same dotted canvas, edge to edge: one quiet line and the way to start. -->
        <div class="wb-empty" data-testid="whiteboard-empty">
          <p class="empty-t">Nothing being made right now</p>
          <button class="btn" onclick={() => go("chat")}><Icon name="chat" cls="sm" />Ask Journeyman for the next thing</button>
        </div>
      {:else}
        <Canvas bind:this={canvas} />
        <!-- The board's toolbar floats over the canvas's top left, like the zoom bar below it: one 24px row. -->
        <div class="wb-bar" role="toolbar" aria-label="Whiteboard filters">
          <span class="sub num" title="The Whiteboard shows what the tools render; it never drives them">{c.live} being made · {c.review} waiting for you</span>
          <div class="tools" role="group" aria-label="Tools shown">
            {#each toolsOnBoard() as t (t)}
              <button class="chip tool" aria-pressed={!board.hiddenTools.includes(t)} aria-label="{toolInfo(t).name}" title="{board.hiddenTools.includes(t) ? 'Show' : 'Hide'} {toolInfo(t).name}" onclick={() => toggleTool(t)}><ToolGlyph tool={t} /></button>
            {/each}
          </div>
          <div class="seg sm" role="radiogroup" aria-label="Show">
            {#each SHOWS as [v, label] (v)}<button role="radio" aria-checked={board.show === v} onclick={() => (board.show = v)}>{label}</button>{/each}
          </div>
          <div class="seg sm" role="radiogroup" aria-label="Group by">
            {#each GROUPS as [v, label] (v)}<button role="radio" aria-checked={board.groupBy === v} onclick={() => (board.groupBy = v)}>{label}</button>{/each}
          </div>
        </div>
        {#if !shown}
          <p class="filtered">Nothing matches the filter <button class="link" onclick={() => { board.show = "all"; board.hiddenTools = []; }}>Show everything</button></p>
        {/if}
      {/if}
    </div>
    {#if focused}
      {#key focused.id}<div class="sheet" id="view-right" in:sheet><FocusPanel work={focused} /></div>{/key}
    {/if}
  </div>
</div>

<style>
  /* The view's title is for screen readers only; on the type scale all the same. */
  .sr-only { font-size: 14px; font-weight: 500; }
  .wb { position: relative; display: flex; flex-direction: column; flex: 1; min-height: 0; min-width: 0; container-type: inline-size; }
  .wb-body { position: relative; display: flex; flex: 1; min-height: 0; min-width: 0; }
  /* The canvas fills the whole view, edge to edge; the toolbar and notes float on it. */
  .stage { position: relative; display: flex; flex: 1; min-width: 0; min-height: 0; }
  .wb-bar { position: absolute; top: 12px; left: 16px; right: 16px; width: max-content; max-width: calc(100% - 32px); z-index: 2; display: flex; align-items: center; flex-wrap: wrap; gap: 4px 8px; padding: 4px 4px 4px 10px; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-md); box-shadow: var(--shadow-md); }
  .sub { flex: 0 1 auto; min-width: 0; color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  @container (max-width: 640px) { .sub { display: none; } }
  .tools { display: flex; gap: 2px; }
  .chip.tool { width: 24px; height: 24px; padding: 0; justify-content: center; display: inline-grid; place-items: center; }
  /* Brass stays for what is yours to decide: a shown tool is plain, a hidden one fades. */
  .chip.tool[aria-pressed="true"] { background: none; border-color: var(--line); }
  .chip.tool[aria-pressed="false"] { opacity: .4; border-style: dashed; }
  .sheet { display: flex; min-height: 0; }
  /* Empty: the dotted board itself, with one line and one button centred on it. No panel. */
  .wb-empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; background-color: var(--bg-sunk); background-image: radial-gradient(circle, var(--line-strong) 1px, transparent 1.2px); background-size: 20px 20px; }
  .wb-empty > * { animation: rise var(--t-slow) var(--ease-out) both; }
  .empty-t { margin: 0; font-size: 14px; color: var(--text-2); }
  .filtered { position: absolute; top: 60px; left: 50%; translate: -50% 0; margin: 0; padding: 6px 12px; border-radius: var(--r-md); background: var(--bg-raised); border: 1px solid var(--line-strong); box-shadow: var(--shadow-md); font-size: 13px; color: var(--text-2); display: flex; gap: 8px; align-items: center; }
</style>
