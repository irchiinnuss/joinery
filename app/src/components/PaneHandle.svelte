<script lang="ts">
  import { onDestroy, onMount } from "svelte";
  import {
    LIMITS, RAIL, SNAP, STEP, maxWidth, panes, resetWidth, savePanes, setPane, setRightShown, setWidth, type Pane,
  } from "../lib/panes.svelte";

  /** The draggable inner edge of a side pane (a WAI-ARIA window splitter): drag,
   *  ←/→ (Shift for bigger steps), Home / End for the limits, and a double-click
   *  (or Enter) back to the default width. The sidebar's edge stays on its rail:
   *  dragged in past SNAP the sidebar folds to the rail, dragged out it opens.
   *
   *  The drag holds pointer capture, so it keeps going when the pointer leaves the
   *  6px edge, crosses the centre, or the macOS overlay title bar's row. Moves are
   *  applied once per frame and only write state (no layout reads), and the width
   *  is saved when the drag ends. */
  let { pane, label }: { pane: Pane; label: string } = $props();

  const side = $derived(pane === "side");
  const rail = $derived(side && !panes.side);
  const width = $derived(side ? panes.sideColumn : panes.rightWidth);
  const min = $derived(rail ? RAIL : LIMITS[pane].min);
  const max = $derived(maxWidth(pane));
  /** The sidebar grows to the right, the right pane to the left. */
  const sign = $derived(side ? 1 : -1);

  let drag: { x: number; w: number; id: number; open: number | null } | null = null;
  let dragging = $state(false);
  let frame = 0;
  let lastX = 0;

  // The right pane is on screen exactly while its handle is.
  onMount(() => {
    if (pane === "right") setRightShown(true);
  });
  onDestroy(() => {
    if (pane === "right") setRightShown(false);
    if (frame) cancelAnimationFrame(frame);
    if (drag) delete document.documentElement.dataset.resizing;
  });

  /** A width the pointer asks for, measured from the drag's start. */
  function apply(raw: number) {
    if (!side) return setWidth(pane, raw, false);
    if (raw < SNAP) {
      if (panes.side) {
        // Fold to the rail; the sidebar reopens at the width it had before the drag.
        if (drag?.open != null) setWidth("side", drag.open, false);
        setPane("side", false);
      }
      return;
    }
    if (!panes.side) setPane("side", true);
    setWidth("side", raw, false);
  }

  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag = { x: e.clientX, w: width, id: e.pointerId, open: side && panes.side ? panes.sideWidth : null };
    lastX = e.clientX;
    dragging = true;
    document.documentElement.dataset.resizing = "true";
  }
  function move(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    lastX = e.clientX;
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      if (drag) apply(drag.w + sign * (lastX - drag.x));
    });
  }
  function up(e: PointerEvent) {
    if (!drag || e.pointerId !== drag.id) return;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    // The last position counts even if its frame hadn't come yet.
    if (e.type === "pointerup") apply(drag.w + sign * (e.clientX - drag.x));
    drag = null;
    dragging = false;
    delete document.documentElement.dataset.resizing;
    savePanes();
  }
  function key(e: KeyboardEvent) {
    const step = e.shiftKey ? STEP * 4 : STEP;
    if (rail) {
      // The rail opens to the sidebar's remembered width.
      if (e.key === "ArrowRight" || e.key === "End" || e.key === "Enter") setPane("side", true);
      else return;
      e.preventDefault();
      return;
    }
    const to: Record<string, number> = {
      ArrowLeft: width - sign * step,
      ArrowRight: width + sign * step,
      Home: LIMITS[pane].min,
      End: maxWidth(pane),
    };
    if (e.key in to) {
      // Past the sidebar's minimum with the arrow key: fold it to the rail.
      if (side && e.key === "ArrowLeft" && width <= LIMITS.side.min) setPane("side", false);
      else setWidth(pane, to[e.key]);
    } else if (e.key === "Enter") resetWidth(pane);
    else return;
    e.preventDefault();
  }
  function reset() {
    if (rail) setPane("side", true);
    resetWidth(pane);
  }
</script>

<!-- A focusable separator is interactive (WAI-ARIA window splitter). Never a window
     drag region (data-tauri-drag-region="false"), whatever sits around it. -->
<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
<div
  class="pane-handle {pane}"
  class:dragging
  class:rail
  role="separator"
  tabindex="0"
  aria-orientation="vertical"
  aria-label={label}
  aria-valuenow={width}
  aria-valuemin={min}
  aria-valuemax={max}
  aria-valuetext={rail ? "Collapsed" : `${width} pixels`}
  aria-controls={side ? "sidebar" : "right-pane"}
  title="Drag to resize. Double-click to reset"
  data-tauri-drag-region="false"
  onpointerdown={down}
  onpointermove={move}
  onpointerup={up}
  onpointercancel={up}
  onlostpointercapture={up}
  ondblclick={reset}
  onkeydown={key}
></div>

<style>
  /* A 6px hit area centred on the pane's 1px edge; the edge shows as a 2px rule on
     hover, while dragging, and on keyboard focus (colour and transform only, no reflow).
     Above the title bar's drag regions, never a window drag (-webkit-app-region) and
     never a text selection (WebKit still needs the prefix). */
  .pane-handle {
    position: absolute; top: 0; bottom: 0; width: 6px; z-index: 6; cursor: col-resize; touch-action: none; outline: none;
    -webkit-user-select: none; user-select: none; -webkit-app-region: no-drag;
  }
  .pane-handle.side { right: -3px; }
  /* The rail's edge runs under the macOS traffic lights' row, where it can't be
     grabbed (the lights take the clicks): it starts below that row. */
  :global(:root[data-platform="mac"]) .pane-handle.side.rail { top: calc(var(--titlebar-h) + var(--titlebar-rule)); }
  .pane-handle.right { left: -3px; }
  .pane-handle::after {
    content: ""; position: absolute; top: 0; bottom: 0; left: 2px; width: 2px; border-radius: var(--r-full);
    background: var(--line-strong); opacity: 0; transform: scaleX(.5);
    transition: opacity var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out), background var(--t-fast);
  }
  .pane-handle:hover::after, .pane-handle.dragging::after { opacity: 1; transform: none; }
  .pane-handle.dragging::after { background: var(--text-3); }
  .pane-handle:focus-visible::after { opacity: 1; transform: none; background: var(--tint); }
  /* While an edge is dragged: the resize cursor everywhere, and no text selection
     (the prefixed property for WebKit, the bundled app's webview on macOS). */
  :global(html[data-resizing]), :global(html[data-resizing] *) { cursor: col-resize !important; -webkit-user-select: none !important; user-select: none !important; }
</style>
