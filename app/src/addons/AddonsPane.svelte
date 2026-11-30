<script lang="ts">
  // The hub's right column: the selected add-on, or the import summary while browsing a library.
  import AddonDetail from "./AddonDetail.svelte";
  import ImportSummary from "./ImportSummary.svelte";
  import { hub } from "./state.svelte";
</script>

{#if hub.mode === "library"}<ImportSummary />{:else}<AddonDetail />{/if}
