<script lang="ts">
  // `sidebar-scenes-row`: under Add-ons. Opens the Scenes picker (⇧⌘O); a scene chosen
  // there opens beside the open chat. In the sidebar's rail it is the icon alone and
  // names itself in a tooltip and its accessible name (Sidebar.svelte fades the .lbl parts).
  import Icon from "../components/Icon.svelte";
  import { tip } from "../lib/shortcuts.svelte";
  import { openPicker, scene } from "./state.svelte";

  let { rail = false }: { rail?: boolean } = $props();
</script>

<button class="sidebar-scenes-row" class:on={scene.picker} aria-haspopup="dialog" aria-expanded={scene.picker} title={tip("Open a scene beside the chat", "scene-open")} aria-label={rail ? "Scenes" : undefined} onclick={openPicker} data-testid="scenes-button">
  <span class="ic"><Icon name="scene" /></span><span class="lbl">Scenes</span>
</button>

<style>
  /* The icon sits on the sidebar's icon column (26px in), full or rail; 4px under Add-ons. */
  .sidebar-scenes-row { flex: none; margin: -8px 8px 12px; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 12px 0 10px; overflow: hidden; white-space: nowrap; border-radius: var(--r-md); color: var(--text-2); font-weight: 500; transition: background var(--t-fast), color var(--t-fast); }
  .sidebar-scenes-row:hover { background: var(--bg-hover); color: var(--text); }
  .sidebar-scenes-row:active { transform: scale(var(--press)); }
  .sidebar-scenes-row.on { background: var(--bg-active); color: var(--text); }
  .sidebar-scenes-row :global(.ico) { color: var(--text-3); }
  .ic { display: inline-grid; flex: none; }
</style>
