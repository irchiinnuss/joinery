<script lang="ts">
  /** A toast's status icon: the only colour on a toast (DESIGN.md Toast). */
  import Icon from "./Icon.svelte";
  let { kind }: { kind: "success" | "error" | "warning" | "info" | "loading" | "discarded" } = $props();
</script>

{#if kind === "success"}<Icon name="check" cls="sm toast-ico ok" />
{:else if kind === "discarded"}<Icon name="x" cls="sm toast-ico discarded" />
{:else if kind === "warning"}<Icon name="warn" cls="sm toast-ico warning" />
{:else if kind === "error"}<Icon name="circleX" cls="sm toast-ico failed" />
{:else if kind === "info"}<Icon name="info" cls="sm toast-ico info" />
{:else}<Icon name="loader" cls="sm toast-ico loading" />
{/if}
