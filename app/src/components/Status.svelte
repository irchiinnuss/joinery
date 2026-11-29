<script lang="ts">
  import { STATUS_WORD, type Status } from "../lib/format";
  let { status }: { status: Status } = $props();
</script>

<svg class="st {status}" viewBox="0 0 14 14" role="img" aria-label={STATUS_WORD[status]}>
  {#if status === "pending"}
    <circle cx="7" cy="7" r="5.5" stroke="currentColor" stroke-dasharray="2.2 1.6" />
    <path d="M7 3.6v3.4l2.2 1.4" stroke="currentColor" stroke-linecap="round" />
  {:else if status === "making"}
    <circle cx="7" cy="7" r="5.5" stroke="currentColor" opacity=".35" />
    <path class="spin" d="M7 1.5a5.5 5.5 0 0 1 5.5 5.5" stroke="currentColor" stroke-linecap="round" />
  {:else if status === "accepted"}
    <circle cx="7" cy="7" r="6" style="fill:currentColor" />
    <path d="m4.4 7.2 1.8 1.8 3.5-3.8" stroke="var(--bg-raised)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" />
  {:else if status === "failed"}
    <circle cx="7" cy="7" r="6" style="fill:currentColor" />
    <path d="m5 5 4 4M9 5 5 9" stroke="var(--bg-raised)" stroke-width="1.6" stroke-linecap="round" />
  {:else}
    <circle cx="7" cy="7" r="5.5" stroke="currentColor" />
    <path d="m4.5 9.5 5-5" stroke="currentColor" stroke-linecap="round" />
  {/if}
</svg>
