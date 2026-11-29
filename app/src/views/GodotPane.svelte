<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Status from "../components/Status.svelte";
  import { app, decide, txById } from "../lib/store.svelte";
  import { STATUS_WORD, plural } from "../lib/format";

  /** The Godot column (option B): the scene to the right of the chat, in place of the
   *  inspector, with an accept bar over it for the change in review. */
  const tx = $derived(app.focus === "change" ? txById(app.selected) : undefined);
  const pending = $derived(tx?.state === "review" ? tx : undefined);
</script>

<aside class="vpcol" aria-label="Godot">
  <div class="vp-bar">
    <span class="scene-name"><Icon name="viewport" cls="sm" />Godot editor</span>
    <span class="sp"></span>
    <span class="tag">not docked</span>
  </div>
  <div class="vp">
    <div class="vp-empty">
      <Icon name="dock" />
      <h4>The Godot editor isn't docked here yet</h4>
      <p>Keep the project open in Godot beside Joinery for now. Docking the editor into this pane is planned; the chat works on the project either way.</p>
    </div>
    {#if pending}
      <div class="vp-pill">
        <Status status="pending" />
        <span class="t">{pending.summary}<small>{STATUS_WORD.pending} · {plural(pending.file_count ?? pending.files?.length ?? 0, "file")}</small></span>
        <button class="btn primary sm" onclick={() => decide(true, pending.id)}><Icon name="check" cls="sm" />Accept</button>
        <button class="btn sm" onclick={() => decide(false, pending.id)}>Discard</button>
      </div>
    {/if}
  </div>
</aside>

<style>
  /* The chat/viewport divider: --divider, which reads against the dark viewport in both themes. */
  .vpcol { display: flex; flex-direction: column; min-height: 0; min-width: 0; background: var(--viewport); border-left: 1px solid var(--divider); }
  .vp-bar { display: flex; align-items: center; gap: 6px; height: var(--header); padding: 0 12px; background: var(--bg-side); border-bottom: 1px solid var(--divider); flex: none; }
  .scene-name { font-size: 12px; color: var(--text-2); display: inline-flex; gap: 6px; align-items: center; }
  .sp { flex: 1; }
  .vp { position: relative; flex: 1; min-height: 0; overflow: hidden; display: grid; place-items: center; }
  .vp-empty { text-align: center; color: var(--on-viewport-2); max-width: 360px; padding: 24px; display: flex; flex-direction: column; align-items: center; gap: 8px; }
  .vp-empty h4 { margin: 0; color: var(--on-viewport); font-size: 15px; font-weight: 600; }
  .vp-empty p { margin: 0; line-height: 1.55; font-size: 13px; }
  .vp-empty :global(.ico) { color: var(--on-viewport-2); }
  .vp-pill { position: absolute; left: 12px; right: 12px; bottom: 12px; display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-lg); box-shadow: var(--shadow-lg); }
  .vp-pill .t { flex: 1; min-width: 0; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 12.5px; }
  .vp-pill .t small { display: block; font-weight: 400; color: var(--text-3); font-size: 11.5px; }
</style>
