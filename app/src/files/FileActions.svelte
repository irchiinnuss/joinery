<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { askAbout, copyPath, files, isDirty, isEditable, openExternal, openInGodotAt, reveal, saveFile } from "./state.svelte";
  import { tip } from "../lib/shortcuts.svelte";
  // Chat context: ⌘L adds the file or the lines picked.
  import { fileChip, linesChip } from "../context/chips";
  import { ctx } from "../context/state.svelte";
  import { openScene } from "../scene/state.svelte";

  /** The file's toolbar, in groups split by hairlines, every control 28px: Save (with
   *  unsaved edits) and Add to chat (the file, or the lines picked); open it in Godot at
   *  the line or in your own editor; copy its res:// path or show it in Finder; and, in
   *  the viewer, the minimap and the outline. */
  let { path, line = 1, labels = false, view = true }: { path: string; line?: number; labels?: boolean; view?: boolean } = $props();
  const sel = $derived(files.active === path ? files.sel : null);
  const chipFor = () => (sel ? linesChip(path, sel.from, sel.to) : fileChip(path));
  $effect(() => {
    ctx.selection = chipFor();
    return () => { ctx.selection = null; };
  });
  const askLabel = $derived(sel ? (sel.from === sel.to ? `Add line ${sel.from} to chat` : `Add lines ${sel.from}–${sel.to} to chat`) : "Add to chat");
  const dirty = $derived(isDirty(path) && isEditable(path));
  // A scene opens beside the chat, never as a picture inside Files (src/scene).
  const isScene = $derived(path.endsWith(".tscn"));
  const mod = typeof navigator !== "undefined" && /Mac/.test(navigator.platform) ? "⌘" : "Ctrl+";
</script>

<div class="actions" role="toolbar" aria-label="File">
  <div class="grp">
    {#if dirty}<button class="btn" title="Save your edit as a change on the Timeline ({mod}S)" disabled={files.saving === path} onclick={() => void saveFile(path)} data-testid="save-file"><Icon name="check" cls="sm" />{files.saving === path ? "Saving…" : "Save"}</button>{/if}
    <button class="btn ask" aria-label={askLabel} title={tip(`Add ${sel ? "these lines" : "this file"} to the chat`, "add-to-chat")} onclick={() => askAbout(path, sel)} data-testid="ask-journeyman"><Icon name="msgPlus" cls="sm" /><span class="lbl">{askLabel}</span></button>
  </div>
  <span class="sep" aria-hidden="true"></span>
  <div class="grp">
    {#if isScene}
      <div class="seg scene-mode" role="radiogroup" aria-label="Scene view">
        <button role="radio" aria-checked={files.sceneMode === "scene"} title="Visual scene viewer" onclick={() => (files.sceneMode = "scene")} data-testid="file-scene-mode"><Icon name="scene" cls="sm" />Scene</button>
        <button role="radio" aria-checked={files.sceneMode === "source"} title="Raw .tscn source" onclick={() => (files.sceneMode = "source")} data-testid="file-source-mode"><Icon name="fileCode" cls="sm" />Source</button>
      </div>
      {#if labels}<button class="btn ghost" onclick={() => void openScene(path)} data-testid="open-scene"><Icon name="scene" cls="sm" />Open scene</button>
      {:else}<button class="icon-btn" aria-label="Open scene beside chat" title="Open this scene beside the chat" onclick={() => void openScene(path)} data-testid="open-scene"><Icon name="panelLeft" cls="sm" /></button>{/if}
    {/if}
    {#if labels}
      <button class="btn ghost" onclick={() => void openInGodotAt(path, sel?.from ?? line)}><Icon name="viewport" cls="sm" />Open in Godot</button>
      <button class="btn ghost" onclick={() => void openExternal(path)}><Icon name="external" cls="sm" />Open in editor</button>
    {:else}
      <button class="icon-btn" aria-label="Open in Godot" title="Open in Godot at line {sel?.from ?? line}" onclick={() => void openInGodotAt(path, sel?.from ?? line)}><Icon name="viewport" cls="sm" /></button>
      <button class="icon-btn" aria-label="Open in external editor" title="Open in your own editor" onclick={() => void openExternal(path)}><Icon name="external" cls="sm" /></button>
    {/if}
  </div>
  <span class="sep" aria-hidden="true"></span>
  <div class="grp">
    <button class="icon-btn" aria-label="Copy path" title="Copy res://{path}" onclick={() => void copyPath(path)}><Icon name="copy" cls="sm" /></button>
    <button class="icon-btn" aria-label="Reveal in Finder" title="Reveal in Finder" onclick={() => void reveal(path)}><Icon name="folder" cls="sm" /></button>
  </div>
  {#if view}
    <span class="sep" aria-hidden="true"></span>
    <div class="grp">
      <button class="icon-btn" aria-label="Minimap" title={files.minimap ? "Hide the minimap" : "Show the minimap"} aria-pressed={files.minimap} class:pressed={files.minimap} onclick={() => (files.minimap = !files.minimap)}><Icon name="minimap" cls="sm" /></button>
      <button class="icon-btn" aria-label="Outline" title={files.outline ? "Hide the outline" : "Show the outline"} aria-pressed={files.outline} class:pressed={files.outline} onclick={() => (files.outline = !files.outline)}><Icon name="listTree" cls="sm" /></button>
    </div>
  {/if}
</div>

<style>
  /* 4px inside a group, a hairline with 8px either side between groups (DESIGN.md gaps). */
  .actions { display: inline-flex; align-items: center; gap: 8px; flex: none; }
  .grp { display: inline-flex; align-items: center; gap: 4px; }
  .sep { width: 1px; height: 16px; background: var(--line-strong); flex: none; }
  .scene-mode { height: 26px; }
  .scene-mode button { display: inline-flex; align-items: center; gap: 4px; padding: 0 8px; font-size: 12px; }
  .icon-btn.pressed { color: var(--text); background: var(--bg-active); }
</style>
