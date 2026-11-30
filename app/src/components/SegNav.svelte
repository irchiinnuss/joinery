<script lang="ts">
  import { tick, untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import OpenInGodot from "./OpenInGodot.svelte";
  import { app, go, pendingTxs, type View } from "../lib/store.svelte";
  import { chatNav, keyLabel, run } from "../lib/shortcuts.svelte";
  import { panes, togglePane } from "../lib/panes.svelte";
  import { rollOut } from "../lib/motion";

  /** The top row, and the window's title bar: [traffic-light inset] [sidebar toggle,
   *  when the sidebar is folded] [back, forward] [view tabs] … [Open in Godot]
   *  [Search] [right pane toggle]. Its empty parts drag the window
   *  (data-tauri-drag-region on the element itself, so buttons never drag).
   *  Settings opens from the sidebar's cog. */
  const tabs: [View, string][] = [
    ["chat", "Chat"],
    ["review", "Review"],
    ["assets", "Assets"],
    ["timeline", "Timeline"],
  ];
  const pending = $derived(pendingTxs().length);
  // The Review count rolls like an odometer when it changes (not when it first shows).
  let prev = untrack(() => pending);
  let dir = $state(0);
  $effect.pre(() => {
    const p = pending;
    if (p !== prev) {
      dir = p > prev ? 1 : -1;
      prev = p;
    }
  });

  /** Unfold the sidebar and hand focus to its own toggle, which takes this one's place. */
  async function openSidebar() {
    togglePane("side");
    await tick();
    document.querySelector<HTMLElement>('.side [data-pane-toggle="side"]')?.focus();
  }
</script>

<nav class="segnav" class:inset={panes.inset && !panes.side} aria-label="Views" data-tauri-drag-region>
  {#if panes.inset && !panes.side}<span class="lights" aria-hidden="true" data-tauri-drag-region></span>{/if}
  {#if !panes.side}
    <button class="pt" data-pane-toggle="side" aria-label="Toggle sidebar" aria-expanded="false" aria-controls="sidebar" title="Show sidebar ({keyLabel('Mod+B')})" onclick={openSidebar}><Icon name="panelLeft" /></button>
  {/if}
  <button class="pt" aria-label="Previous chat" title="Previous chat ({keyLabel('Mod+[')})" disabled={!chatNav.back} onclick={() => run("chat-back")}><Icon name="chevL" /></button>
  <button class="pt" aria-label="Next chat" title="Next chat ({keyLabel('Mod+]')})" disabled={!chatNav.forward} onclick={() => run("chat-forward")}><Icon name="chevR" /></button>
  <span class="gap" aria-hidden="true" data-tauri-drag-region></span>
  {#each tabs as [view, label] (view)}
    <button aria-current={app.view === view ? "page" : "false"} onclick={() => go(view)}>
      {label}{#if view === "review" && pending}<span class="odo num" class:up={dir > 0} class:down={dir < 0}>{#key pending}<span class="n" out:rollOut={{ dir }}>{pending}</span>{/key}</span>{/if}
    </button>
  {/each}
  <span class="sp" data-tauri-drag-region></span>
  <OpenInGodot />
  <button class="srch" onclick={() => (app.paletteOpen = true)}><Icon name="search" cls="sm" />Search<span class="kbd">{keyLabel("Mod+K")}</span></button>
  <button class="pt" data-pane-toggle="right" aria-label="Toggle right pane" aria-expanded={panes.right} aria-controls="right-pane" title="{panes.right ? 'Hide' : 'Show'} right pane ({keyLabel('Alt+Mod+B')})" onclick={() => togglePane("right")}><Icon name="panelRight" /></button>
</nav>

<style>
  /* Icon buttons in the row: 28px square (DESIGN.md icon-button). */
  .segnav .pt { width: 28px; padding: 0; justify-content: center; color: var(--text-3); flex: none; }
  .segnav .pt:disabled { opacity: .5; pointer-events: none; }
  .segnav .gap { width: 8px; flex: none; align-self: stretch; }
  /* The macOS traffic lights sit here while the sidebar is folded (titleBarStyle
     Overlay); full screen hides them and the inset with them. */
  .segnav.inset { padding-left: 0; }
  .lights { width: var(--titlebar-inset, 78px); flex: none; align-self: stretch; }
</style>
