<script lang="ts">
  // `sidebar-addons-row`: under New chat. The count shows only while an installed
  // add-on needs the user (not set up on this computer, or its manifest changed).
  // In the sidebar's rail it is the icon alone, with a dot for the count, and names
  // itself in a tooltip and its accessible name (Sidebar.svelte fades the .lbl parts).
  import Icon from "../components/Icon.svelte";
  import { hub, loadHub, needsYou } from "./state.svelte";
  import { app, go } from "../lib/store.svelte";

  let { rail = false }: { rail?: boolean } = $props();

  // Read the installed list (read-only `joinery addons list`) a moment after a project opens.
  $effect(() => {
    const path = app.project?.path;
    if (!path) return;
    const t = setTimeout(() => void loadHub(path), 600);
    return () => clearTimeout(t);
  });
  const n = $derived(hub.project === app.project?.path ? needsYou() : 0);
  const active = $derived(app.view === "addons");
  const name = $derived(n ? `Add-ons, ${n} need you` : "Add-ons");
</script>

<button class="sidebar-addons-row" class:sidebar-addons-row-active={active} aria-current={active ? "page" : "false"} title={rail ? name : undefined} aria-label={rail ? name : undefined} onclick={() => go("addons")}>
  <span class="ic"><Icon name="puzzle" />{#if n}<span class="pip waiting" aria-hidden="true"></span>{/if}</span><span class="lbl">Add-ons</span>
  {#if n}<span class="count num lbl" title="{n} need you" aria-label="{n} need you">{n}</span>{/if}
</button>

<style>
  /* The icon sits on the sidebar's icon column (26px in), full or rail. */
  .sidebar-addons-row { flex: none; margin: -4px 8px 12px; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px 0 10px; overflow: hidden; white-space: nowrap; border-radius: var(--r-md); color: var(--text-2); font-weight: 500; transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .sidebar-addons-row:hover { background: var(--bg-hover); color: var(--text); }
  .sidebar-addons-row:active { transform: scale(var(--press)); }
  .sidebar-addons-row-active, .sidebar-addons-row-active:hover { background: var(--bg-active); color: var(--text); }
  .sidebar-addons-row :global(.ico) { color: var(--text-3); }
  .count { margin-left: auto; color: var(--pending-text); font-size: 12px; font-weight: 500; }
</style>
