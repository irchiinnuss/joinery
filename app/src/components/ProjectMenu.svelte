<script lang="ts">
  import Icon from "./Icon.svelte";
  import { pickFolder } from "../lib/api";
  import { app, closeProject, openProject, recentProjects, toast } from "../lib/store.svelte";

  let { x, y }: { x: number; y: number } = $props();
  const recent = recentProjects();
  const nameOf = (p: string) => p.split(/[\\/]/).filter(Boolean).pop() ?? p;

  async function open(path: string) {
    app.menuOpen = false;
    try {
      await openProject(path);
    } catch (e) {
      toast(String(e), "failed");
    }
  }
  async function browse() {
    app.menuOpen = false;
    const path = await pickFolder();
    if (path) await open(path);
  }
</script>

<svelte:window onmousedown={(e) => { if (!(e.target as HTMLElement).closest(".menu")) app.menuOpen = false; }} onkeydown={(e) => { if (e.key === "Escape") app.menuOpen = false; }} />

<div class="menu" role="menu" style:left="{x}px" style:top="{y}px">
  {#each recent as path (path)}
    <button class="menu-item" role="menuitem" onclick={() => open(path)}>
      <span class="ws-mark" aria-hidden="true">{nameOf(path)[0]?.toUpperCase()}</span>
      <span class="nm">{nameOf(path)}</span>
      {#if app.project?.path === path}<Icon name="check" cls="sm cur" />{/if}
    </button>
  {/each}
  <div class="menu-sep"></div>
  <button class="menu-item" role="menuitem" onclick={browse}><Icon name="folder" />Open folder…</button>
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject(); }}><Icon name="x" />Close project</button>
</div>

<style>
  .menu { position: fixed; z-index: 80; min-width: 260px; max-width: 360px; }
  .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .menu-item :global(.cur) { color: var(--accent-text); }
  .ws-mark { width: 20px; height: 20px; border-radius: var(--r-xs); background: var(--bg-sunk); border: 1px solid var(--line-strong); display: grid; place-items: center; color: var(--text); font-weight: 600; font-size: 11.5px; flex: none; }
</style>
