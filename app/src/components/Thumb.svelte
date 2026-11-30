<script lang="ts">
  import { thumbnailUrl } from "../lib/api";

  /** A lazily made, downscaled picture of a project image (Rust caches it). Until
   *  it arrives, or when it can't be made, the well behind it shows, empty. */
  let { project, path }: { project: string; path: string | null } = $props();
  let url = $state<string | null>(null);
  let broken = $state(false);
  let loaded = $state(false);
  $effect(() => {
    const p = path;
    url = null;
    broken = false;
    loaded = false;
    if (p) void thumbnailUrl(project, p).then((u) => { if (p === path) url = u; });
  });
</script>

{#if url && !broken}
  <img src={url} alt="" decoding="async" class:in={loaded} onload={() => (loaded = true)} onerror={() => (broken = true)} />
{/if}

<style>
  /* The picture fades in once decoded instead of popping. */
  img { width: 100%; height: 100%; object-fit: cover; display: block; opacity: 0; transition: opacity var(--t-med) var(--ease-out); }
  img.in { opacity: 1; }
</style>
