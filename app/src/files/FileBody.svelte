<script lang="ts" module>
  const LANG: Record<string, string> = {
    gd: "GDScript", tscn: "Scene", tres: "Resource", gdshader: "Shader", gdshaderinc: "Shader", cs: "C#", toml: "TOML", json: "JSON", md: "Markdown",
    cfg: "Config", godot: "Project settings", py: "Python", scd: "SuperCollider", import: "Import settings", txt: "Text",
  };
  export const language = (path: string) => LANG[path.slice(path.lastIndexOf(".") + 1).toLowerCase()] ?? "Text";
</script>

<script lang="ts">
  import { untrack } from "svelte";
  import { files, lists } from "./state.svelte";
  import { clearInlineScene, showInlineScene } from "../scene/state.svelte";
  // The editor (CodeMirror) and visual scene viewer load lazily when first opened.
  const editor = import("./Editor.svelte");
  const sceneView = () => import("../scene/SceneView.svelte");

  /** The open file in the editor, or the visual SceneView for .tscn files in Scene mode. */
  let { path, top = $bindable(1) }: { path: string; top?: number } = $props();
  const text = $derived(path ? lists.text[path] : undefined);
  const meta = $derived(path ? lists.meta[path] : undefined);
  const isVisualScene = $derived(!!path && path.endsWith(".tscn") && files.sceneMode === "scene");

  $effect(() => {
    const p = isVisualScene ? path : "";
    if (p) {
      untrack(() => void showInlineScene(p));
      return () => untrack(() => clearInlineScene());
    } else {
      untrack(() => clearInlineScene());
    }
  });
</script>

{#if !path}
  <div class="empty">
    <h4>Pick a file to open it here</h4>
    <p>Edit code and text files; ⌘S saves your edit as a change on the Timeline.</p>
  </div>
{:else if isVisualScene}
  <div class="scene-inline">
    {#await sceneView()}
      <div class="skel-list" aria-busy="true" aria-label="Loading {path}"></div>
    {:then { default: SceneView }}
      <SceneView inline />
    {/await}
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
  .scene-inline { flex: 1; display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; }
  .skel-list { padding: 16px 24px; display: grid; gap: 10px; }
  .skel-row { height: 10px; }
</style>
