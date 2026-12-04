<script lang="ts">
  import type { Failure } from "../lib/errors";
  import { showDetails } from "../lib/details.svelte";

  /** An inline error (DESIGN.md Error details): one short line, then Details (the
   *  command, exit code and stderr) and Retry when they apply. Never a raw dump. */
  let {
    text,
    failure = null,
    retry,
  }: { text: string; failure?: Failure | null; retry?: () => void } = $props();
</script>

<div class="error-notice">
  <p class="line" role="alert">{text}</p>
  {#if failure || retry}
    <span class="acts">
      {#if failure}<button class="btn sm" onclick={() => showDetails(text, failure)}>Details</button>{/if}
      {#if retry}<button class="btn sm" onclick={retry}>Retry</button>{/if}
    </span>
  {/if}
</div>

<style>
  .error-notice {
    display: flex; align-items: center; gap: 12px; margin: 0; padding: 8px 8px 8px 12px; min-height: 40px;
    border: 1px solid color-mix(in srgb, var(--bad) 40%, var(--line)); border-radius: var(--r-md);
  }
  .line {
    flex: 1; min-width: 0; margin: 0; color: var(--bad-text); font-size: 12px; overflow-wrap: anywhere;
    display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow: hidden;
  }
  .acts { display: flex; gap: 6px; flex: none; }
</style>
