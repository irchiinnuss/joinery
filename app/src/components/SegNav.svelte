<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app, go, pendingTxs, type View } from "../lib/store.svelte";

  /** The top tab bar: the project's views, beside the chats-only sidebar.
   *  Settings opens from the sidebar's cog. */
  const tabs: [View, string][] = [
    ["chat", "Chat"],
    ["review", "Review"],
    ["assets", "Assets"],
    ["godot", "Godot"],
    ["timeline", "Timeline"],
  ];
  const pending = $derived(pendingTxs().length);
</script>

<nav class="segnav" aria-label="Views">
  {#each tabs as [view, label] (view)}
    <button aria-current={app.view === view ? "page" : "false"} onclick={() => go(view)}>
      {label}{#if view === "review" && pending}<span class="n num">{pending}</span>{/if}
    </button>
  {/each}
  <span class="sp"></span>
  <button class="srch" onclick={() => (app.paletteOpen = true)}><Icon name="search" cls="sm" />Search<span class="kbd">⌘K</span></button>
</nav>
