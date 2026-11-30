<script lang="ts">
  /** A toast's status icon: the only colour on a toast (DESIGN.md Toast). */
  import Icon from "./Icon.svelte";
  let { kind }: { kind: "success" | "error" | "warning" | "info" | "loading" | "discarded" } = $props();
</script>

{#if kind === "success"}<Icon name="check" cls="sm toast-ico ok" />
{:else if kind === "discarded"}<Icon name="x" cls="sm toast-ico discarded" />
{:else if kind === "warning"}<Icon name="warn" cls="sm toast-ico warning" />
{:else if kind === "error"}
  <svg class="ico sm toast-ico failed" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="5.8" /><path d="m6 6 4 4M10 6l-4 4" /></svg>
{:else if kind === "info"}<Icon name="info" cls="sm toast-ico info" />
{:else}
  <svg class="ico sm toast-ico loading" viewBox="0 0 16 16" aria-hidden="true"><path class="arc" d="M8 2.2a5.8 5.8 0 0 1 5.8 5.8" /></svg>
{/if}
