<script lang="ts">
  /** Waiting, as a small dot matrix with a light sweeping across it (left to right,
   *  slightly down), like a display scanning. Still and dim under reduced motion.
   *  `label` names it for screen readers ("" when the words beside it say it). */
  let { cols = 5, rows = 3, dot = 4, label = "" }: { cols?: number; rows?: number; dot?: number; label?: string } = $props();
</script>

<span class="matrix" role={label ? "img" : undefined} aria-label={label || undefined} aria-hidden={label ? undefined : "true"} style:--cols={cols} style:--dot="{dot}px">
  {#each { length: cols * rows } as _, n (n)}<i style:--d="{(n % cols) * 90 + Math.floor(n / cols) * 45}ms"></i>{/each}
</span>

<style>
  .matrix { display: inline-grid; grid-template-columns: repeat(var(--cols), var(--dot)); grid-auto-rows: var(--dot); gap: calc(var(--dot) / 2); flex: none; }
  .matrix i { width: var(--dot); height: var(--dot); border-radius: 1px; background: var(--text-2); opacity: .18; animation: matrix 1.4s var(--ease-io) var(--d) infinite; }
  @keyframes matrix { 0%, 55%, 100% { opacity: .18; } 18% { opacity: 1; } 32% { opacity: .55; } }
  :global(:root[data-reduce-motion]) .matrix i { animation: none; opacity: .45; }
  @media (prefers-reduced-motion: reduce) { .matrix i { animation: none; opacity: .45; } }
</style>
