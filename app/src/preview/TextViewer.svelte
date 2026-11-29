<script lang="ts">
  import { highlight } from "./kinds";

  /** A scene, script or resource as text: coloured, read-only. */
  let { text, path }: { text: string; path: string } = $props();
  const lines = $derived(highlight(text, path));
</script>

<pre class="code mono" aria-label="Source" data-testid="text-viewer">{#each lines as line, i (i)}<span class="ln">{i + 1}</span>{#each line as tok, j (j)}{#if tok.c}<span class={tok.c}>{tok.t}</span>{:else}{tok.t}{/if}{/each}
{/each}</pre>

<style>
  .code { margin: 0; padding: 12px 12px 12px 0; overflow: auto; height: 100%; min-height: 200px; background: var(--bg-sunk); font-size: 12px; line-height: 1.6; tab-size: 4; color: var(--text); white-space: pre; }
  .ln { display: inline-block; width: 40px; padding-right: 12px; text-align: right; color: var(--text-3); user-select: none; }
  .kw { color: #c678dd; } .str { color: #98c379; } .com { color: var(--text-3); font-style: italic; } .num { color: #d19a66; } .type { color: #61afef; } .sec { color: #e5c07b; }
  :global(:root:not([data-theme="dark"])) .kw { color: #a626a4; }
  :global(:root:not([data-theme="dark"])) .str { color: #50a14f; }
  :global(:root:not([data-theme="dark"])) .num { color: #986801; }
  :global(:root:not([data-theme="dark"])) .type { color: #4078f2; }
  :global(:root:not([data-theme="dark"])) .sec { color: #c18401; }
</style>
