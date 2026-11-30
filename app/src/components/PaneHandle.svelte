<script lang="ts">
  import { LIMITS, STEP, panes, resetWidth, setWidth, type Pane } from "../lib/panes.svelte";

  /** The draggable edge of a side pane: drag, arrow keys (Shift for bigger steps),
   *  Home / End for the limits, and a double-click (or Enter) back to the default width. */
  let { pane, label }: { pane: Pane; label: string } = $props();

  const width = $derived(pane === "side" ? panes.sideWidth : panes.rightWidth);
  /** The sidebar grows to the right, the right pane to the left. */
  const sign = $derived(pane === "side" ? 1 : -1);
  let drag: { x: number; w: number; id: number } | null = null;
  let dragging = $state(false);

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { x: e.clientX, w: width, id: e.pointerId };
    dragging = true;
    document.documentElement.dataset.resizing = "true";
  }
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    setWidth(pane, drag.w + sign * (e.clientX - drag.x));
  }
  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    drag = null;
    dragging = false;
    delete document.documentElement.dataset.resizing;
  }
  function key(e: KeyboardEvent) {
    const step = e.shiftKey ? STEP * 4 : STEP;
    const to: Record<string, number> = {
      ArrowLeft: width - sign * step,
      ArrowRight: width + sign * step,
      Home: LIMITS[pane].min,
      End: LIMITS[pane].max,
    };
    if (e.key in to) setWidth(pane, to[e.key]);
    else if (e.key === "Enter") resetWidth(pane);
    else return;
    e.preventDefault();
  }
</script>

<!-- A focusable separator is interactive (WAI-ARIA window splitter). -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="pane-handle {pane}"
  class:dragging
  role="separator"
  tabindex="0"
  aria-orientation="vertical"
  aria-label={label}
  aria-valuenow={width}
  aria-valuemin={LIMITS[pane].min}
  aria-valuemax={LIMITS[pane].max}
  title="Drag to resize. Double-click to reset"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  ondblclick={() => resetWidth(pane)}
  onkeydown={key}
></div>

<style>
  /* An 8px hit area over the pane's 1px edge; the edge shows as a 2px rule on hover,
     while dragging, and on keyboard focus (colour and transform only, no reflow). */
  .pane-handle { position: absolute; top: 0; bottom: 0; width: 8px; z-index: 5; cursor: col-resize; touch-action: none; outline: none; }
  .pane-handle.side { right: -4px; }
  .pane-handle.right { left: -4px; }
  .pane-handle::after {
    content: ""; position: absolute; top: 0; bottom: 0; left: 3px; width: 2px; border-radius: var(--r-full);
    background: var(--line-strong); opacity: 0; transform: scaleX(.5);
    transition: opacity var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out), background var(--t-fast);
  }
  .pane-handle:hover::after, .pane-handle.dragging::after { opacity: 1; transform: none; }
  .pane-handle.dragging::after { background: var(--text-3); }
  .pane-handle:focus-visible::after { opacity: 1; transform: none; background: var(--tint); }
</style>
