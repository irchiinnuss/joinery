<script lang="ts">
  // `generative-label`: a 20px outlined pill, status-pending border and words, a
  // half-filled circle. Only in the Add-ons hub; never filled, never animated.
  import AddonIcon from "./AddonIcon.svelte";
</script>

<span class="generative-label"><AddonIcon name="half" cls="sm" />Generative</span>

<style>
  .generative-label {
    display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px 0 6px;
    border: 1px solid var(--pending); border-radius: var(--r-full); background: var(--bg-raised);
    color: var(--pending-text); font-size: 12px; font-weight: 500; white-space: nowrap; flex: none;
  }
  .generative-label :global(.ico) { width: 12px; height: 12px; color: var(--pending); }
</style>
