<script lang="ts">
  import { magnetic } from "../lib/fx";
  import Odometer from "./Odometer.svelte";
  import Icon from "./Icon.svelte";
  import ScenePicker from "./ScenePicker.svelte";
  import { tip } from "../lib/shortcuts.svelte";
  import { elapsed, initPlay, openSceneMenu, play, playGame, sceneName, stopGame, togglePlayConsole } from "../lib/play.svelte";

  /** Play (DESIGN.md Play): the top bar's split button beside Open in Godot. Play runs
   *  the main scene; its ▾ (and ⇧⌘R) opens the scene picker, a centred overlay like
   *  ⌘K: the scene in front of you, recent ones, or any scene by search. While a game
   *  runs it is Stop with the elapsed time. */
  $effect(() => initPlay());

  const label = $derived(play.running ? `Stop ${play.scene ? sceneName(play.scene) : "the game"}` : "Play");
</script>

<div class="play-split" class:running={play.running}>
  {#if play.running}
    <button class="play-main stop" aria-label={label} title={tip("Stop the game", "stop")} onclick={() => stopGame()}>
      <Icon name="stop" cls="sm" /><span class="time num" data-elapsed>{elapsed(play.now - play.startedAt)}</span>
    </button>
  {:else}
    <button class="play-main" aria-label="Play" use:magnetic={3} title={tip("Play the main scene", "play")} disabled={play.starting} onclick={() => void playGame(null)}>
      <Icon name="play" cls="sm" /><span class="word">Play</span>
    </button>
  {/if}
  <span class="div" aria-hidden="true"></span>
  <button class="play-more" aria-label="Play scene…" aria-haspopup="dialog" aria-expanded={play.menu} title={tip("Play a scene", "play-scene")} onclick={() => (play.menu ? (play.menu = false) : openSceneMenu())}>
    <Icon name="chevD" cls="sm" />
  </button>
  {#if play.running || play.logs.length > 0}
    <span class="div" aria-hidden="true"></span>
    <button
      class="play-console-btn"
      class:has-err={play.errorCount > 0}
      aria-label="Toggle playtest console"
      aria-pressed={play.consoleOpen}
      title="Toggle live playtest console"
      onclick={() => togglePlayConsole()}
    >
      Log{#if play.errorCount > 0}&nbsp;(<Odometer value={play.errorCount} />){/if}
    </button>
  {/if}
</div>
{#if play.menu}<ScenePicker />{/if}

<style>
  /* One split control, 28px tall with its border, like a .seg: Play (or Stop with the
     time), a hairline, and the ▾ that opens the scene picker. Both halves fill the
     height, so the label, the play icon and the chevron share one centre line. */
  .play-split { display: inline-flex; align-items: stretch; flex: none; height: var(--titlebar-btn, 28px); border: 1px solid var(--line-strong); border-radius: var(--r-sm); overflow: hidden; }
  .play-split > button { height: auto !important; border-radius: 0 !important; display: inline-flex !important; align-items: center; }
  .play-main { padding: 0 10px 0 8px !important; gap: 6px !important; line-height: 1; }
  .play-main :global(.ico) { color: var(--ok); }
  .play-main:disabled { opacity: .5; }
  .div { width: 1px; flex: none; background: var(--line-strong); }
  .play-more { width: 26px; padding: 0 !important; justify-content: center; color: var(--text-2) !important; }
  .play-more:hover, .play-more[aria-expanded="true"] { color: var(--text) !important; }
  .play-more[aria-expanded="true"] { background: var(--bg-active) !important; }
  .play-console-btn { padding: 0 8px !important; font-size: 11px; color: var(--text-2) !important; }
  .play-console-btn[aria-pressed="true"] { background: var(--bg-active) !important; color: var(--text) !important; }
  .play-console-btn.has-err { color: var(--bad) !important; font-weight: 600; }
  /* Running: the button is Stop, with the time it has run. */
  .running > button { background: var(--bg-active); color: var(--text); }
  .running .play-main :global(.ico) { color: var(--bad); fill: currentColor; }
  .time { font-variant-numeric: tabular-nums; min-width: 4ch; text-align: left; }
  /* A narrow window keeps the icons only, so the top bar never scrolls sideways. */
  @media (max-width: 1100px) { .play-main .word { display: none; } .play-main { padding: 0 6px !important; } }
</style>
