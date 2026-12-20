<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "../components/Icon.svelte";
  import { openFile } from "../files/state.svelte";
  import type { InspectSection } from "./api";
  import InspectorSections from "./InspectorSections.svelte";
  import { editReason, openScene, refreshInspected, scene } from "./state.svelte";

  /** The picked node's properties, as Godot's own Inspector lists them: Godot is asked for its
   *  property list (classes, groups, the script's exported values, built-in resources opened in
   *  place). Each edit shows at once in the field and the picture; it is saved into the scene
   *  file as your own change a moment later, together with any edits made meanwhile (⌘Z undoes). */
  const shown = $derived(scene.inspected);
  const why = $derived(shown ? editReason() : "");
  let filter = $state("");
  let search: HTMLInputElement | undefined = $state();
  // Shown with a node already picked: read it (a pick made while shown brings its own with its frame).
  // The view marks the Inspector as shown in its own effect, which runs after this one, so wait for it.
  $effect(() => {
    const on = scene.inspecting;
    untrack(() => {
      if (on && scene.picked && !scene.inspected) void refreshInspected();
    });
  });
  const short = (res: string) => res.replace(/^res:\/\//, "");
  const total = $derived(shown?.sections.reduce((n, s) => n + s.props.length, 0) ?? 0);
  /** Anything matches the filter, opened resources' own properties too. */
  const any = (sections: InspectSection[], q: string): boolean =>
    sections.some((s) => s.props.some((p) => [p.label, p.name, p.group].some((t) => t.toLowerCase().includes(q)) || any(p.res?.sections ?? [], q)));
  function onkey(e: KeyboardEvent) {
    if (e.key === "Escape" && filter) {
      e.stopPropagation();
      filter = "";
    }
  }
</script>

<aside class="insp" aria-label="Inspector" data-testid="scene-inspector">
  {#if !scene.picked}
    <div class="empty">
      <Icon name="crosshair" />
      <p>Pick something in the scene or the node list to see everything about it.</p>
    </div>
  {:else if !shown}
    <div class="skel-list pad" aria-hidden="true"><span class="skel"></span><span class="skel" style:width="70%"></span><span class="skel" style:width="82%"></span><span class="skel" style:width="60%"></span></div>
  {:else}
    <header class="ih">
      <div class="who">
        <b title={shown.node}>{shown.name}</b>
        <span class="cls">{shown.type}</span>
      </div>
      {#if shown.script || shown.scene}
        <div class="links">
          {#if shown.script}
            <button class="chip" title="Open {shown.script}" onclick={() => void openFile(short(shown.script ?? ""))}><Icon name="script" cls="sm" /><span>{short(shown.script).split("/").pop()}</span></button>
          {/if}
          {#if shown.scene}
            <button class="chip" title="Open {shown.scene}" onclick={() => void openScene(short(shown.scene ?? ""))}><Icon name="scene" cls="sm" /><span>{short(shown.scene).split("/").pop()}</span></button>
          {/if}
        </div>
      {/if}
      <div class="find">
        <Icon name="search" cls="sm" />
        <input bind:this={search} class="input sm" type="text" placeholder="Filter {total} properties" aria-label="Filter properties" spellcheck="false" bind:value={filter} onkeydown={onkey} />
        {#if filter}<button class="icon-btn sm clear" aria-label="Clear the filter" onclick={() => { filter = ""; search?.focus(); }}><Icon name="x" cls="sm" /></button>{/if}
      </div>
      {#if why}<p class="why" role="note"><Icon name="lock" cls="sm" />{why}</p>{/if}
    </header>
    <div class="ib">
      <InspectorSections sections={shown.sections} q={filter} {why} />
      {#if filter.trim() && !any(shown.sections, filter.trim().toLowerCase())}
        <p class="none">No property matches “{filter.trim()}”.</p>
      {/if}
    </div>
  {/if}
</aside>

<style>
  .insp { width: 320px; flex: none; display: flex; flex-direction: column; min-height: 0; height: 100%; background: var(--bg-side); border-left: 1px solid var(--divider); font-size: 12px; user-select: none; -webkit-user-select: none; }
  .insp :global(input), .insp :global(textarea) { user-select: text; -webkit-user-select: text; }
  .empty { display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 48px 24px; color: var(--text-3); text-align: center; }
  .empty p { margin: 0; max-width: 220px; line-height: 1.45; }
  .none { padding: 16px 14px; margin: 0; color: var(--text-3); }
  .pad { padding: 14px 12px; }
  .ih { padding: 12px 10px 10px; display: flex; flex-direction: column; gap: 8px; border-bottom: 1px solid var(--divider); }
  .who { display: flex; align-items: baseline; gap: 8px; min-width: 0; padding: 0 2px; }
  .who b { font-size: 13px; font-weight: 600; color: var(--text); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cls { color: var(--text-3); font-size: 12px; white-space: nowrap; }
  .links { display: flex; flex-wrap: wrap; gap: 4px; }
  .chip { display: inline-flex; align-items: center; gap: 4px; max-width: 100%; height: 22px; padding: 0 8px 0 6px; border-radius: var(--r-full); background: var(--bg-sunk); border: 1px solid var(--line); color: var(--text-2); font-size: 11px; }
  .chip span { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .chip:hover { color: var(--text); border-color: var(--line-strong); }
  .chip :global(.ico) { color: var(--text-3); flex: none; }
  .find { position: relative; display: flex; align-items: center; }
  .find > :global(.ico) { position: absolute; left: 8px; color: var(--text-3); pointer-events: none; }
  .find .input { width: 100%; height: 26px; padding: 0 26px 0 26px; font-size: 12px; }
  .find .clear { position: absolute; right: 2px; width: 22px; height: 22px; }
  .why { display: flex; align-items: flex-start; gap: 6px; margin: 0; padding: 6px 8px; border-radius: var(--r-sm); background: var(--bg-sunk); color: var(--text-2); font-size: 11px; line-height: 1.4; }
  .why :global(.ico) { flex: none; margin-top: 1px; color: var(--text-3); }
  .ib { flex: 1; min-height: 0; overflow: auto; padding-bottom: 16px; overscroll-behavior: contain; }
</style>
