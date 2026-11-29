<script lang="ts">
  import { toolInfo } from "../lib/format";
  /** A tool's glyph on the glyph scale: sm 14 (no letters), md 16, lg 22, xl 28. */
  let { tool, named = false, size = "md" }: { tool: string; named?: boolean; size?: "sm" | "md" | "lg" | "xl" } = $props();
  const info = $derived(toolInfo(tool));
</script>

{#if named}
  <span class="tool-badge"><span class="tool-glyph {info.cls}" aria-hidden="true">{info.glyph}</span>{info.name}</span>
{:else}
  <span class="tool-glyph {size} {info.cls}" title={info.name}>{info.glyph}</span>
{/if}
