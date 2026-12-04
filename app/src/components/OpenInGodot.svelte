<script lang="ts">
  import ToolGlyph from "./ToolGlyph.svelte";
  import { godot, openInGodot, watchGodot } from "../lib/godot.svelte";
  import { shortcutLabel } from "../lib/shortcuts.svelte";
  import { active as activeScene } from "../scene/state.svelte";

  /** "Open in Godot": `bar` is the compact top-bar button (Godot's icon and a dot for
   *  whether an editor is open on the project, which it keeps current); `inline` is a
   *  small labelled button in a chat message. */
  let { variant = "bar" }: { variant?: "bar" | "inline" } = $props();
  $effect(() => (variant === "bar" ? watchGodot() : undefined));
  const state = $derived(godot.running ? "Godot editor open" : "Godot editor not open");
  const open = () => void openInGodot(activeScene() || undefined);
</script>

{#if variant === "bar"}
  <button
    class="godot-open"
    aria-label="Open in Godot"
    title="Open in Godot{shortcutLabel('open-godot') ? ` (${shortcutLabel('open-godot')})` : ''} · {state}"
    disabled={godot.opening}
    onclick={open}
  >
    <ToolGlyph tool="godot" size="md" />
    <span class="link-dot" class:on={godot.running} data-state={godot.running ? "running" : "stopped"} aria-label={state} role="img"></span>
  </button>
{:else}
  <button class="btn sm godot-inline" disabled={godot.opening} onclick={open}>
    <ToolGlyph tool="godot" size="sm" />Open in Godot
  </button>
{/if}

<style>
  .godot-open { position: relative; width: var(--titlebar-btn, 28px); flex: none; padding: 0 !important; justify-content: center; }
  .godot-open:disabled { opacity: .5; }
  /* The link dot: filled when an editor is open on the project, a hollow ring when not. */
  .link-dot { position: absolute; right: 3px; bottom: 4px; width: 7px; height: 7px; border-radius: var(--r-full); background: var(--bg-side); box-shadow: inset 0 0 0 1.5px var(--text-3), 0 0 0 1.5px var(--bg-side); transition: background var(--t-fast), box-shadow var(--t-fast); }
  .link-dot.on { background: var(--ok); box-shadow: 0 0 0 1.5px var(--bg-side); }
  .godot-inline { align-self: flex-start; gap: 6px; }
</style>
