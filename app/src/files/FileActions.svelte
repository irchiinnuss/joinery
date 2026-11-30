<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { askAbout, copyPath, files, openExternal, openInGodotAt, reveal } from "./state.svelte";

  /** What you can do with a read-only file: ask Journeyman about it (or the lines
   *  picked), open it in Godot at the line, in your own editor, copy its res:// path,
   *  or show it in Finder. Nothing here edits it. */
  let { path, line = 1, labels = false }: { path: string; line?: number; labels?: boolean } = $props();
  const sel = $derived(files.active === path ? files.sel : null);
  const askLabel = $derived(sel ? (sel.from === sel.to ? `Ask about line ${sel.from}` : `Ask about lines ${sel.from}–${sel.to}`) : "Ask Journeyman");
</script>

<div class="actions">
  <button class="btn sm" title="Add {sel ? 'these lines' : 'this file'} to the chat's context" onclick={() => askAbout(path, sel)} data-testid="ask-journeyman"><Icon name="chat" cls="sm" />{askLabel}</button>
  {#if labels}
    <button class="btn sm ghost" onclick={() => void openInGodotAt(path, sel?.from ?? line)}><Icon name="viewport" cls="sm" />Open in Godot</button>
    <button class="btn sm ghost" onclick={() => void openExternal(path)}><Icon name="external" cls="sm" />Open in editor</button>
  {:else}
    <button class="icon-btn" aria-label="Open in Godot" title="Open in Godot at line {sel?.from ?? line}" onclick={() => void openInGodotAt(path, sel?.from ?? line)}><Icon name="viewport" cls="sm" /></button>
    <button class="icon-btn" aria-label="Open in external editor" title="Open in external editor" onclick={() => void openExternal(path)}><Icon name="external" cls="sm" /></button>
  {/if}
  <button class="icon-btn" aria-label="Copy path" title="Copy res://{path}" onclick={() => void copyPath(path)}><Icon name="copy" cls="sm" /></button>
  <button class="icon-btn" aria-label="Reveal in Finder" title="Reveal in Finder" onclick={() => void reveal(path)}><Icon name="folder" cls="sm" /></button>
</div>

<style>
  .actions { display: inline-flex; align-items: center; gap: 2px; flex: none; }
  .actions .btn.sm:first-child { margin-right: 4px; }
</style>
