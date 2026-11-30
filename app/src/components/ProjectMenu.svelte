<script lang="ts">
  import Icon from "./Icon.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import { openInGodot } from "../lib/godot.svelte";
  import { shared, team } from "../lib/team.svelte";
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
    <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; void openInGodot(); }}><span class="mi" aria-hidden="true"><ToolGlyph tool="godot" size="sm" /></span><span class="label">Open in Godot</span>{#if shortcutLabel("open-godot")}<span class="kbd">{shortcutLabel("open-godot")}</span>{/if}</button>
    <!-- Until the project has a remote: the Team tab appears once it does (ADR 0100). -->
    {#if team.data && !shared()}<button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; team.shareOpen = true; }}><span class="mi" aria-hidden="true"><Icon name="user" /></span><span class="label">Share with a team…</span></button>{/if}
    <div class="menu-sep"></div>
  {/if}
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject("new"); }}><span class="mi" aria-hidden="true"><Icon name="plus" /></span><span class="label">New project…</span></button>
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject("import"); }}><span class="mi" aria-hidden="true"><Icon name="folder" /></span><span class="label">Open project…</span></button>
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject(); }}><span class="mi" aria-hidden="true"><Icon name="grid" /></span><span class="label">All projects</span></button>
  <div class="menu-sep"></div>
  <button class="menu-item" role="menuitem" onclick={() => { app.menuOpen = false; closeProject(); changeAgent(); }}><span class="mi" aria-hidden="true"><Icon name="user" /></span><span class="label">Change agent…</span></button>
</div>

<style>
  .menu { position: fixed; z-index: 80; min-width: 260px; max-width: 360px; }
  .nm { flex: 1 1 auto; }
  .menu-item :global(.cur) { color: var(--accent-text); }
  /* One 20px box for every item's mark (the project letter, a glyph, an icon), so every label starts at the same edge. */
  .mi { width: 20px; height: 20px; display: grid; place-items: center; flex: none; }
  .ws-mark { width: 20px; height: 20px; border-radius: var(--r-xs); background: var(--bg-sunk); border: 1px solid var(--line-strong); display: grid; place-items: center; color: var(--text-2); font-weight: 500; font-size: 12px; flex: none; }
</style>
