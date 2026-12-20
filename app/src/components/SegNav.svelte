<script lang="ts">
  import Odometer from "./Odometer.svelte";
  import { tick, untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import OpenInGodot from "./OpenInGodot.svelte";
  import PlayButton from "./PlayButton.svelte";
  import { app, go, pendingTxs } from "../lib/store.svelte";
  import { chatNav, run, shortcutHooks, tip } from "../lib/shortcuts.svelte";
  import { visibleTabs } from "../lib/tabs.svelte";
  // The Team tab's count: pulls, reviews asked of you and choices waiting.
  import { teamBadge } from "../lib/team.svelte";
  import { RAIL, panes, togglePane } from "../lib/panes.svelte";
  import { rollOut } from "../lib/motion";
  // The chat's Scenes button: the picker of every scene, opened beside the chat (src/scene).
  import { openPicker, scene } from "../scene/state.svelte";

  /** The top row, and the window's title bar: [traffic-light inset] [sidebar toggle,
   *  when the sidebar is collapsed to its rail] [back, forward] [view tabs] … [Play ▾] [Open in Godot]
   *  [Search] [right pane toggle]. Its empty parts drag the window
   *  (data-tauri-drag-region on the element itself, so buttons never drag).
   *  Settings opens from the sidebar's cog. */
  // The tabs come from lib/tabs.svelte.ts: ⌘1–⌘8 and ⌘9 (the last) follow their order.
  const tabs = $derived(visibleTabs());
  let tabStrip: HTMLDivElement | undefined = $state();
  $effect(() => {
    void app.view;
    void tabs;
    tabStrip?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
  /** A tab's shortcut: its place, or ⌘9 for the last one past the numbered eight. */
  const tabTip = (label: string, i: number) => tip(label, i < 8 ? `tab-${i + 1}` : i === tabs.length - 1 ? "tab-last" : "");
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

  /** Expand the sidebar and hand focus to its own toggle, which takes this one's place. */
  async function openSidebar() {
    togglePane("side");
    await tick();
    document.querySelector<HTMLElement>('[data-pane-toggle="side"]')?.focus();
  }
</script>

<nav class="segnav" class:inset={panes.inset && !panes.side} aria-label="Views" data-tauri-drag-region>
  <!-- The rail is narrower than the traffic lights: the rest of their inset is here. -->
  <!-- With the lights, the sidebar toggle is the Sidebar's fixed title-row button; this keeps its place. -->
  {#if panes.inset && !panes.side}<span class="lights" style:width="calc(var(--titlebar-inset) + var(--titlebar-btn) - {RAIL}px)" aria-hidden="true" data-tauri-drag-region></span>{/if}
  {#if !panes.side && !panes.inset}
    <button class="pt" data-pane-toggle="side" aria-label="Toggle sidebar" aria-expanded="false" aria-controls="sidebar" title={tip("Expand sidebar", "toggle-sidebar")} onclick={openSidebar}><Icon name="panelLeft" /></button>
  {/if}
  <button class="pt" aria-label="Previous chat" title={tip("Previous chat", "chat-back")} disabled={!chatNav.back} onclick={() => run("chat-back")}><Icon name="chevL" /></button>
  <button class="pt" aria-label="Next chat" title={tip("Next chat", "chat-forward")} disabled={!chatNav.forward} onclick={() => run("chat-forward")}><Icon name="chevR" /></button>
  <span class="gap" aria-hidden="true" data-tauri-drag-region></span>
  <div class="view-tabs" bind:this={tabStrip}>
    {#each tabs as { view, label }, i (label)}
    <button aria-current={app.view === view ? "page" : "false"} title={tabTip(label, i)} onclick={() => go(view)}>
      {label}{#if view === "team" && teamBadge()}<span class="n"><Odometer value={teamBadge()} /></span>{/if}{#if view === "review" && pending}<span class="odo num" class:up={dir > 0} class:down={dir < 0}>{#key pending}<span class="n" out:rollOut={{ dir }}>{pending}</span>{/key}</span>{/if}
    </button>
    {/each}
  </div>
  <span class="sp" data-tauri-drag-region></span>
  {#if app.project}
    <button class="scn-btn" class:on={scene.picker} aria-label="Scenes" aria-haspopup="dialog" aria-expanded={scene.picker} title={tip("Open a scene", "scene-open")} onclick={openPicker} data-testid="scenes-button"><Icon name="scene" cls="sm" /><span class="scn-words">Scenes</span></button>
  {/if}
  <PlayButton />
  <OpenInGodot />
  <button class="srch" aria-label="Search" aria-haspopup="dialog" title={tip("Search", "palette")} onclick={shortcutHooks.openPalette}><Icon name="search" cls="sm" /><span class="srch-words">Search</span></button>
  <!-- The right pane's toggle: the view's own right-hand panel when it has one (the Whiteboard's focus panel); hidden in a view with no right pane. -->
  {#if panes.rightAvailable}
    <button class="pt" data-pane-toggle="right" aria-label="Toggle right pane" aria-expanded={panes.rightOpen} aria-controls={panes.rightOwned ? "view-right" : "right-pane"} title={tip(`${panes.rightOpen ? "Hide" : "Show"} right pane`, "toggle-right-pane")} onclick={() => togglePane("right")}><Icon name="panelRight" /></button>
  {/if}
</nav>

<style>
  .segnav { min-width: 0; container-type: inline-size; }
  .view-tabs {
    display: flex; align-items: center; gap: 2px; min-width: 0; padding-block: 2px;
    overflow: auto hidden; overscroll-behavior-inline: contain; scrollbar-width: thin;
  }
  .view-tabs > button, .segnav .srch { flex: none; white-space: nowrap; }
  @container (max-width: 900px) { .srch-words, .scn-words { display: none; } }
  /* Seven tabs and more: narrower, Play keeps its icon and the tabs pack closer. */
  @container (max-width: 800px) {
    .segnav :global(.play-main .word) { display: none; }
    .view-tabs > button { padding-inline: 5px; }
  }
  @container (max-width: 700px) { .view-tabs > button { padding-inline: 3px; } }
  /* Icon buttons in the row: square, the row's control size (28px; 32px with 18px icons
     on macOS, beside the traffic lights, in text-2 like the system's own). */
  .segnav .pt { width: var(--titlebar-btn); padding: 0; justify-content: center; color: var(--text-3); flex: none; }
  .segnav .pt :global(.ico) { width: var(--titlebar-icon); height: var(--titlebar-icon); }
  :global(:root[data-platform="mac"]) .segnav .pt { color: var(--text-2); }
  .segnav .scn-btn { display: inline-flex; align-items: center; gap: 5px; height: var(--titlebar-btn); padding: 0 8px; border-radius: var(--r-sm); color: var(--text-2); font-size: 12.5px; font-weight: 500; flex: none; }
  .segnav .scn-btn:hover { color: var(--text); background: var(--bg-hover); }
  .segnav .scn-btn.on { color: var(--text); background: var(--bg-active); }
  .segnav .pt:disabled { opacity: .5; pointer-events: none; }
  .segnav .gap { width: 8px; flex: none; align-self: stretch; }
  /* The macOS traffic lights overhang the rail into this row while the sidebar is
     collapsed (titleBarStyle Overlay); full screen hides them and the inset with them. */
  .segnav.inset { padding-left: 0; }
  /* The row's 2px gap is taken back, so the toggle starts at the inset, as in the sidebar. */
  .lights { flex: none; align-self: stretch; margin-right: -2px; }
</style>
