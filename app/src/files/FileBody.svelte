<script lang="ts" module>
  const LANG: Record<string, string> = {
    gd: "GDScript", tscn: "Scene", tres: "Resource", gdshader: "Shader", gdshaderinc: "Shader", cs: "C#", toml: "TOML", json: "JSON", md: "Markdown",
    cfg: "Config", godot: "Project settings", py: "Python", scd: "SuperCollider", import: "Import settings", txt: "Text",
  };
  export const language = (path: string) => LANG[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "Text";
</script>

<script lang="ts">
  import { keyLabel } from "../lib/shortcuts.svelte";
  import CodeView from "./CodeView.svelte";
  import { files, lists } from "./state.svelte";

  /** The open file's text, or what stands in for it (loading, nothing open). */
  let { path, top = $bindable(1) }: { path: string; top?: number } = $props();
  const text = $derived(path ? lists.text[path] : undefined);
</script>

{#if !path}
  <div class="empty">
    <h4>Pick a file to read it here</h4>
    <p>Files are read-only. Ask Journeyman to change one.</p>
    <p><span class="kbd">{keyLabel("Mod+P")}</span> open a file · <span class="kbd">{keyLabel("Shift+Mod+F")}</span> search in files</p>
  </div>
{:else if text === undefined}
  <div class="skel-list" aria-busy="true" aria-label="Loading {path}">{#each Array(14) as _, i (i)}<div class="skel skel-row" style:width="{30 + ((i * 37) % 60)}%"></div>{/each}</div>
{:else}
  <CodeView {path} {text} minimap={files.minimap} bind:top />
{/if}

<style>
  .skel-list { padding: 16px 24px; display: grid; gap: 10px; }
  .skel-row { height: 10px; }
</style>
