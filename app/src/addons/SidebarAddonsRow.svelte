<script lang="ts">
  // `sidebar-addons-row`: under New chat. The count shows only while an installed
  // add-on needs the user (not set up on this computer, or its manifest changed).
  import AddonIcon from "./AddonIcon.svelte";
  import { hub, loadHub, needsYou } from "./state.svelte";
  import { app, go } from "../lib/store.svelte";

  // Read the installed list (read-only `joinery addons list`) a moment after a project opens.
  $effect(() => {
    const path = app.project?.path;
    if (!path) return;
    const t = setTimeout(() => void loadHub(path), 600);
    return () => clearTimeout(t);
  });
  const n = $derived(hub.project === app.project?.path ? needsYou() : 0);
  const active = $derived(app.view === "addons");
</script>

<button class="sidebar-addons-row" class:sidebar-addons-row-active={active} aria-current={active ? "page" : "false"} onclick={() => go("addons")}>
  <AddonIcon name="puzzle" />Add-ons
  {#if n}<span class="count num" title="{n} need you" aria-label="{n} need you">{n}</span>{/if}
</button>

<style>
  .sidebar-addons-row { margin: -4px 12px 12px; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px; border-radius: var(--r-md); color: var(--text-2); font-weight: 500; transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .sidebar-addons-row:hover { background: var(--bg-hover); color: var(--text); }
  .sidebar-addons-row:active { transform: scale(var(--press)); }
  .sidebar-addons-row-active, .sidebar-addons-row-active:hover { background: var(--bg-active); color: var(--text); }
  .sidebar-addons-row :global(.ico) { color: var(--text-3); }
  .count { margin-left: auto; color: var(--pending-text); font-size: 12px; font-weight: 500; }
</style>
