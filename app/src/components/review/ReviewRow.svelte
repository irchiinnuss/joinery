<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "../Icon.svelte";
  import Status from "../Status.svelte";
  import ToolGlyph from "../ToolGlyph.svelte";
  import { txStatus, verdictDetail, verdictText } from "../../lib/format";
  import { sameText } from "../../lib/sameText";
  import { ChangePictures } from "../../lib/reviewPictures.svelte";
  import { app, decide, openPreview, select, type Ask } from "../../lib/store.svelte";
  import { fadeOut } from "../../lib/motion";
  import type { Transaction } from "../../lib/types";
  // Chat context: "Add to chat" on the row (on hover): with Discard and Accept on a change
  // waiting for you, else left of its tools.
  import AddToChat from "../../context/AddToChat.svelte";
  import { changeChip } from "../../context/chips";

  /** One change as a list row: its status once, the title, the request it came from,
   *  the tools as their app icons and the time. Accept and Discard show on the
   *  selected or hovered row in place of the time. A picture only when one exists.
   *  `onsettle`: the row looks as it will (its picture is in, or it has none), so the
   *  list can show every row at once. */
  let { tx, ask, when, pic = false, dense = false, onsettle }: { tx: Transaction; ask?: Ask; when: string; pic?: boolean; dense?: boolean; onsettle?: () => void } = $props();
  const status = $derived(txStatus(tx.state));
  const word = $derived(status === "pending" ? "Waiting for you" : [verdictText(tx), verdictDetail(tx)].filter(Boolean).join(": "));
  // Pictures are looked for only where the row shows one (pending rows); fixed per row.
  const pictures = untrack(() => pic) ? new ChangePictures(() => ({ project: app.project?.path, tx })) : null;
  const shot = $derived(pictures?.shot ?? null);
  const hero = $derived(shot ? (shot.after ?? shot.before) : null);
  const selected = $derived(app.focus === "change" && app.selected === tx.id);
  /** The picture that has loaded: it fades in over its well, never pushing the row about. */
  let shown = $state<string | null>(null);
  const settled = $derived(!pictures || (pictures.pics !== null && (!hero || shown === hero)));
  $effect(() => {
    if (settled) untrack(() => onsettle?.());
  });
</script>

<div
  class="rrow"
  class:dense
  class:framed={!!pictures}
  class:pending={status === "pending"}
  class:scribe={selected}
  data-card={tx.id}
  data-status={status}
  role="button"
  tabindex="0"
  aria-pressed={selected}
  onclick={() => select(tx.id)}
  onkeydown={(e) => { if ((e.key === "Enter" || e.key === " ") && !e.metaKey && !e.ctrlKey && e.target === e.currentTarget) { e.preventDefault(); select(tx.id); } }}
>
  <span class="lead" title={word}><Status {status} /></span>
  <span class="txt">
    <span class="ttl">{tx.summary || tx.id}</span>
    {#if ask?.text && !dense && !sameText(ask.text, tx.summary || tx.id)}<span class="ask">“{ask.text}”</span>{/if}
  </span>
  {#if pictures}
    <!-- The picture's place is kept from the start: a plain well while it is looked for,
         the picture fading in over it, or nothing once there is none. -->
    <span class="picslot">
      {#if shot && hero}
        <button class="pic" class:on={shown === hero} title="Preview {shot.path}" aria-label="Preview {shot.path}" onclick={(e) => { e.stopPropagation(); openPreview(shot.path); }}><img src={hero} alt="" onload={() => (shown = hero)} onerror={() => pictures?.fail(hero)} /></button>
      {:else if !pictures.pics}
        <span class="pic wait" aria-hidden="true" out:fadeOut></span>
      {/if}
    </span>
  {/if}
  <span class="tools">{#if status !== "pending"}<AddToChat chip={() => changeChip(tx)} cls="row-add" />{/if}{#each tx.tools as t (t)}<ToolGlyph tool={t} />{/each}</span>
  <span class="end">
    <time class="when num">{when}</time>
    {#if status === "pending"}
      <span class="acts">
        <AddToChat chip={() => changeChip(tx)} cls="sm" />
        <button class="btn sm" title="Discard (D)" onclick={(e) => { e.stopPropagation(); void decide(false, tx.id); }}>Discard</button>
        <button class="btn primary sm" title="Accept (A)" onclick={(e) => { e.stopPropagation(); void decide(true, tx.id); }}><Icon name="check" cls="sm" />Accept</button>
      </span>
    {/if}
  </span>
</div>

<style>
  .rrow {
    position: relative; display: grid; grid-template-columns: 14px minmax(0, 1fr) auto auto 56px; align-items: center; gap: 12px;
    min-height: 44px; padding: 6px 12px; border-radius: var(--r-md); cursor: default; text-align: left;
    transition: background var(--t-fast) var(--ease-out);
    /* Every row of a list rises in together; a change that arrives later rises in on its own. */
    animation: rise var(--t-slow) var(--ease-out) backwards;
  }
  .rrow.dense { min-height: var(--row); padding: 4px 12px; }
  /* A row with a picture's place is as tall as the picture from the start, so neither the
     picture nor the request line arriving moves the rows below. */
  .rrow.framed { min-height: calc(42px + 12px); }
  .rrow:hover { background: var(--bg-hover); }
  .rrow[aria-pressed="true"] { background: var(--bg-active); }
  .rrow:active { transform: scale(.998); }
  .lead { display: inline-grid; place-items: center; }
  .txt { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .ttl { font-weight: 500; font-size: 13px; line-height: 20px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .pending .ttl { font-weight: 500; font-size: 14px; }
  .dense .ttl { color: var(--text-2); font-weight: 400; }
  .ask { color: var(--text-3); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; animation: fade var(--t-med) var(--ease-out); }
  /* On the row's hover or selected fill, muted text steps up to keep 4.5:1. */
  .rrow:is(:hover, [aria-pressed="true"]) .ask { color: var(--text-2); }
  /* The well and the picture share one cell, so one crossfades into the other. */
  .picslot { display: grid; width: 56px; height: 42px; }
  .picslot > * { grid-area: 1 / 1; }
  .pic { display: block; width: 56px; height: 42px; padding: 0; border-radius: var(--r-sm); border: 1px solid var(--line); background: var(--bg-sunk); overflow: hidden; cursor: zoom-in; transition: border-color var(--t-fast); }
  .pic img { width: 100%; height: 100%; object-fit: contain; display: block; opacity: 0; transition: opacity var(--t-slow) var(--ease-out); }
  .pic.on img { opacity: 1; }
  .pic.wait { cursor: default; }
  .pic:hover { border-color: var(--line-strong); }
  .tools { display: inline-flex; gap: 4px; align-items: center; }
  /* Up to three tools take the same room on every row, so the pictures line up row to row. */
  .framed .tools { min-width: 56px; justify-content: flex-end; }
  /* Out of the flow (it keeps its place before the tools) so the row's columns never move. */
  .tools :global(.row-add) { position: absolute; margin-left: -32px; width: 24px; height: 24px; opacity: 0; transition: opacity var(--t-fast); }
  .rrow:is(:hover, :focus-within) .tools :global(.row-add) { opacity: 1; }
  /* The time keeps a fixed cell, so tools and times line up row to row. On the row in focus
     the actions fade in over the row's right end, on the row's own fill. */
  .end { grid-column: 5; display: flex; justify-content: flex-end; }
  .tools { grid-column: 4; }
  .picslot { grid-column: 3; }
  .when { color: var(--text-3); font-size: 12px; white-space: nowrap; pointer-events: none; transition: opacity var(--t-fast); }
  .acts {
    --fill: var(--bg-hover);
    position: absolute; right: 0; top: 0; bottom: 0; display: inline-flex; align-items: center; gap: 8px; padding: 0 12px 0 24px;
    border-radius: 0 var(--r-md) var(--r-md) 0;
    /* The row's fill over the opaque page, fading in from the left so a long title runs under it. */
    background: linear-gradient(90deg, transparent, var(--fill) 16px), linear-gradient(90deg, transparent, var(--bg) 16px);
    opacity: 0; pointer-events: none; transition: opacity var(--t-fast) var(--ease-out);
  }
  .rrow[aria-pressed="true"] .acts { --fill: var(--bg-active); }
  .rrow:is(:hover, :focus-within, [aria-pressed="true"]) .acts { opacity: 1; pointer-events: auto; }
  .rrow.pending:is(:hover, :focus-within, [aria-pressed="true"]) .when { opacity: 0; }
</style>
