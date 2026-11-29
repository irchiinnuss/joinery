<script lang="ts">
  import Icon from "./Icon.svelte";
  import { thumbnailUrl } from "../lib/api";

  /** A lazily made, downscaled picture of a project image (Rust caches it). */
  let { project, path, icon }: { project: string; path: string | null; icon: string } = $props();
  let url = $state<string | null>(null);
  let broken = $state(false);
  $effect(() => {
    const p = path;
    url = null;
    broken = false;
    if (p) void thumbnailUrl(project, p).then((u) => { if (p === path) url = u; });
  });
</script>

{#if url && !broken}
  <img src={url} alt="" decoding="async" onerror={() => (broken = true)} />
{:else}
  <span class="ph"><Icon name={icon} /></span>
{/if}

<style>
  img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .ph { color: var(--text-3); transform: scale(1.6); }
</style>
