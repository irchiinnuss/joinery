<script lang="ts" module>
  const LANG: Record<string, string> = {
    gd: "GDScript", tscn: "Scene", tres: "Resource", gdshader: "Shader", gdshaderinc: "Shader", cs: "C#", toml: "TOML", json: "JSON", md: "Markdown",
    cfg: "Config", godot: "Project settings", py: "Python", scd: "SuperCollider", import: "Import settings", txt: "Text",
  };
  export const language = (path: string) => LANG[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "Text";
</script>

<script lang="ts">
  import { files, lists } from "./state.svelte";
  // The editor (CodeMirror) loads with the first file opened, not with the view.
  const editor = import("./Editor.svelte");

  /** The open file in the editor, or what stands in for it (loading, nothing open). */
  let { path, top = $bindable(1) }: { path: string; top?: number } = $props();
  const text = $derived(path ? lists.text[path] : undefined);
  const meta = $derived(path ? lists.meta[path] : undefined);
</script>

{#if !path}
  <div class="empty">
    <h4>Pick a file to open it here</h4>
    <p>Edit code and text files; ⌘S saves your edit as a change on the Timeline.</p>
  </div>
{:else if text === undefined}
  <div class="skel-list" aria-busy="true" aria-label="Loading {path}">{#each Array(14) as _, i (i)}<div class="skel skel-row" style:width="{30 + ((i * 37) % 60)}%"></div>{/each}</div>
{:else}
  {#await editor}
    <div class="skel-list" aria-busy="true" aria-label="Loading {path}"></div>
  {:then { default: Editor }}
    <Editor {path} {text} editable={!!meta?.editable} minimap={files.minimap} bind:top />
  {/await}
{/if}

<style>
  .skel-list { padding: 16px 24px; display: grid; gap: 10px; }
  .skel-row { height: 10px; }
</style>
