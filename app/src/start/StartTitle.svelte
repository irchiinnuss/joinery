<script lang="ts">
  /** The start screens' title row (Projects, Connect): the same row as the main
   *  app's top bar (theme.css --titlebar-*). On macOS the window draws its traffic
   *  lights over it (titleBarStyle "Overlay"), so the row starts after
   *  --titlebar-inset and the lockup sits clear of them; the row itself is the
   *  window's drag region (each control inside is not). */
  import type { Snippet } from "svelte";
  import Wordmark from "./Wordmark.svelte";
  import { panes } from "../lib/panes.svelte";

  let { children }: { children?: Snippet } = $props();
</script>

<header class="start-title" class:inset={panes.inset} data-tauri-drag-region data-testid="start-title">
  <span class="lockup" data-tauri-drag-region><Wordmark /></span>
  <span class="sp" data-tauri-drag-region></span>
  {@render children?.()}
</header>

<style>
  .start-title {
    display: flex; align-items: center; gap: 8px; flex: none;
    height: calc(var(--titlebar-h) + var(--titlebar-rule)); padding: 0 16px;
    border-bottom: 1px solid var(--line); background: var(--bg-side);
  }
  /* The lights end at 80px: the lockup starts a clear gap after them. */
  .start-title.inset { padding-left: calc(var(--titlebar-inset) + 8px); }
  .lockup { display: inline-flex; align-items: center; }
  .sp { flex: 1; align-self: stretch; }
</style>
