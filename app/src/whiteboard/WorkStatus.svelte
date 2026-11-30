<script lang="ts">
  import Status from "../components/Status.svelte";
  import { STATE_STATUS, STATE_WORD } from "./words";
  import type { WorkState } from "./types";

  /** A piece of work's status circle. Done work with nothing to decide gets a quiet
   *  outlined check in text-3: no spinner, and not the filled check of an accepted change. */
  let { state }: { state: WorkState } = $props();
  const status = $derived(STATE_STATUS[state]);
</script>

{#if status}
  <Status {status} />
{:else}
  <svg class="st done" viewBox="0 0 14 14" role="img" aria-label={STATE_WORD[state]}>
    <circle cx="7" cy="7" r="5.5" stroke="currentColor" />
    <path d="m4.6 7.1 1.7 1.7 3.2-3.5" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" />
  </svg>
{/if}

<style>
  .done { color: var(--text-3); }
</style>
