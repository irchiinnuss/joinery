<script lang="ts">
  // Before and after of one picture in one frame, split by a line you can drag:
  // the original left of it, the change right of it (the editor's review_swipe.gd).
  // Both are fitted into the same frame, so the line wipes between them. The line is
  // a range input, so keys and screen readers can move it too.
  let { before, after, onfail }: { before: string; after: string; onfail?: (url: string) => void } = $props();
  /** Share of the width showing the original, from the left (0..100). */
  let split = $state(50);
</script>

<div class="swipe" style:--split="{split}%">
  <img class="after" src={after} alt="After" draggable="false" onerror={() => onfail?.(after)} />
  <img class="before" src={before} alt="Before" draggable="false" onerror={() => onfail?.(before)} />
  <i class="line" aria-hidden="true"><b></b></i>
  <span class="thumb-label left">Before</span>
  <span class="thumb-label right">After</span>
  <input
    type="range"
    min="0"
    max="100"
    step="1"
    bind:value={split}
    aria-label="Before and after: drag to compare"
    aria-valuetext="{Math.round(split)}% before"
  />
</div>

<style>
  .swipe { position: absolute; inset: 0; overflow: hidden; }
  img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: contain; display: block; user-select: none; pointer-events: none; }
  .before { clip-path: inset(0 calc(100% - var(--split)) 0 0); }
  .line { position: absolute; top: 0; bottom: 0; left: var(--split); width: 2px; margin-left: -1px; background: var(--text); box-shadow: 0 0 0 1px var(--bg-sunk); pointer-events: none; }
  .line b { position: absolute; top: 50%; left: 50%; width: 12px; height: 12px; margin: -6px 0 0 -6px; border-radius: var(--r-full); background: var(--text); box-shadow: 0 0 0 2px var(--bg-sunk); }
  .left { left: 8px; }
  .right { left: auto; right: 8px; }
  input { position: absolute; inset: 0; width: 100%; height: 100%; margin: 0; opacity: 0; cursor: ew-resize; }
  .swipe:has(input:focus-visible) .line b { box-shadow: 0 0 0 2px var(--bg-sunk), 0 0 0 4px var(--tint); }
</style>
