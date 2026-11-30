<script lang="ts">
  import Icon from "./Icon.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import { openInGodot } from "../lib/godot.svelte";
  import { shortcutLabel } from "../lib/shortcuts.svelte";
  import { popOut } from "../lib/motion";
  import { app, changeAgent, closeProject, openProject, recentProjects, toast } from "../lib/store.svelte";

  let { x, y }: { x: number; y: number } = $props();
  const recent = recentProjects().slice(0, 8);
  /** The open project by its name; others by their folder. */
  const nameOf = (p: string) => (p === app.project?.path && app.project?.name) || (p.split(/[\\/]/).filter(Boolean).pop() ?? p);

  async function open(path: string) {
    app.menuOpen = false;
    try {
      await openProject(path);
    } catch (e) {
      toast.failure("Couldn't open the project", e, { retry: () => void open(path) });
    }
  }
</script>

<svelte:window onmousedown={(e) => { if (!(e.target as HTMLElement).closest(".menu")) app.menuOpen = false; }} onkeydown={(e) => { if (e.key === "Escape") app.menuOpen = false; }} />

<div class="menu" role="menu" style:left="{x}px" style:top="{y}px" out:popOut|global>
  {#each recent as path (path)}
    <button class="menu-item" role="menuitem" onclick={() => open(path)}>
      <span class="ws-mark" aria-hidden="true">{nameOf(path)[0]?.toUpperCase()}</span>
      <span class="nm">{nameOf(path)}</span>
      {#if app.project?.path === path}<Icon name="check" cls="sm cur" />{/if}
    </button>
  {/each}
  <div class="menu-sep"></div>
  {#if app.project}
    <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; void openInGodot(); }}><ToolGlyph tool="godot" size="sm" /><span class="label">Open in Godot</span>{#if shortcutLabel("open-godot")}<span class="kbd">{shortcutLabel("open-godot")}</span>{/if}</button>
    <div class="menu-sep"></div>
  {/if}
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject("new"); }}><Icon name="plus" /><span class="label">New project…</span></button>
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject("import"); }}><Icon name="folder" /><span class="label">Open project…</span></button>
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject(); }}><Icon name="grid" /><span class="label">All projects</span></button>
  <div class="menu-sep"></div>
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject(); changeAgent(); }}><Icon name="user" /><span class="label">Change agent…</span></button>
</div>

<style>
  .menu { position: fixed; z-index: 80; min-width: 260px; max-width: 360px; }
  .nm { flex: 1 1 auto; }
  .menu-item :global(.cur) { color: var(--accent-text); }
  .ws-mark { width: 20px; height: 20px; border-radius: var(--r-xs); background: var(--bg-sunk); border: 1px solid var(--line-strong); display: grid; place-items: center; color: var(--text-2); font-weight: 500; font-size: 12px; flex: none; }
</style>
