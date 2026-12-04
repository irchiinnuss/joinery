<script lang="ts">
  /** Settings › Advanced › Godot editor: the editor Open in Godot and Play run.
   *  Automatic by default (src-tauri/src/godot_bin.rs: JOINERY_GODOT_BIN, this
   *  setting, the install's built editor, the release bundle's, another Joinery
   *  install's, then a stock Godot 4.7 with a warning); "Locate…" picks one. */
  import { onMount } from "svelte";
  import { godotEditorSetting, pickProgram, setGodotEditor, type GodotEditorSetting } from "../../lib/api";
  import { app, toast } from "../../lib/store.svelte";

  let s = $state<GodotEditorSetting | null>(null);
  let busy = $state(false);
  const project = () => app.project?.path ?? "";
  const FROM: Record<string, string> = {
    env: "From JOINERY_GODOT_BIN",
    setting: "Set here",
    install: "This install's Joinery editor",
    bundled: "The Joinery editor in this app",
    other_install: "Another Joinery install's editor",
    stock: "A stock Godot 4.7",
  };

  onMount(() => {
    void godotEditorSetting(project()).then((r) => (s = r)).catch(() => {});
  });
  async function save(path: string) {
    busy = true;
    try {
      s = await setGodotEditor(project(), path);
      toast.success(path ? "Godot editor set" : "Godot editor: automatic", { id: "settings:godot" });
    } catch (e) {
      toast.failure("Couldn't use that Godot editor", e, { id: "settings:godot" });
    } finally {
      busy = false;
    }
  }
  async function locate() {
    const path = await pickProgram("Locate the Godot editor");
    if (path) await save(path);
  }
</script>

<div class="srow godot-editor" data-testid="godot-editor-setting">
  <div class="l">
    <b>Godot editor</b>
    {#if s?.choice}
      <span class="mono path" title={s.choice.path}>{s.choice.path}</span>
      <span>{FROM[s.choice.source] ?? ""}{s.setting ? "" : " · found automatically"}</span>
      {#if s.choice.warning}<span class="warn" role="note">{s.choice.warning}</span>{/if}
    {:else if s?.error}
      <span class="warn" role="note">{s.error}</span>
    {:else}
      <span>Looking…</span>
    {/if}
  </div>
  <div class="acts">
    {#if s?.setting}<button class="btn sm ghost" disabled={busy} onclick={() => save("")}>Automatic</button>{/if}
    <button class="btn sm" disabled={busy} onclick={locate}>Locate…</button>
  </div>
</div>

<style>
  .godot-editor { align-items: flex-start; }
  .l { min-width: 0; }
  .path { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; color: var(--text-2); }
  .warn { display: block; margin-top: 4px; color: var(--pending-text); font-size: 12px; }
  .acts { display: flex; gap: 6px; flex: none; }
</style>
