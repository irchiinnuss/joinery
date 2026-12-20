<script lang="ts">
  import { magnetic, spotlight } from "../lib/fx";
  import { untrack } from "svelte";
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import { plural, toolInfo, txStatus, verdictDetail, verdictText } from "../lib/format";
  import { ChangePictures } from "../lib/reviewPictures.svelte";
  import { app, decide, openPreview, select } from "../lib/store.svelte";
  import type { Transaction } from "../lib/types";
  // Chat context (prototype): "Add to chat" on the card while a layout is picked.
  import AddToChat from "../context/AddToChat.svelte";
  import { changeChip } from "../context/chips";

  let { tx, fallback = "" }: { tx: Transaction | undefined; fallback?: string } = $props();
  const status = $derived(tx ? txStatus(tx.state) : "discarded");
  /** What the review shows: the change's After (its model rendered, or a picture), and its Before. */
  const pictures = new ChangePictures(() => ({ project: app.project?.path, tx }));
  const shot = $derived(pictures.shot);
  const hero = $derived(shot ? (shot.after ?? shot.before) : null);
  /** Without a picture the well still previews the change's first file. */
  const first = $derived(tx?.files?.find((f) => f.change !== "deleted")?.path ?? null);
  /** Set once the card's state changes in front of the user (Accept, Discard, Undo):
   *  the new actions or verdict settle in, and the status ring pulses. */
  let morph = $state(false);
  let was = untrack(() => status);
  $effect(() => {
    const s = status;
    if (s !== was) {
      morph = true;
      was = s;
    }
  });
</script>

{#if tx}
  <div
    use:spotlight
    class="ccard"
    class:scribe={app.focus === "change" && app.selected === tx.id}
    data-card={tx.id}
    role="button"
    tabindex="0"
    aria-pressed={app.focus === "change" && app.selected === tx.id}
    onclick={() => select(tx.id)}
    onkeydown={(e) => { if ((e.key === "Enter" || e.key === " ") && !e.metaKey && !e.ctrlKey && e.target === e.currentTarget) { e.preventDefault(); select(tx.id); } }}
  >
    <div class="thumbsc">
      {#if shot && hero}
        <button class="picbtn" title="Preview {shot.path}" aria-label="Preview {shot.path}" onclick={(e) => { e.stopPropagation(); openPreview(shot.path); }}><img class="hero" src={hero} alt="" onerror={() => pictures.fail(hero)} /></button>
        <span class="thumb-label">{shot.after ? "After" : "Before"}</span>
        {#if shot.after && shot.before}
          <span class="before"><img src={shot.before} alt="" onerror={() => pictures.fail(shot.before)} /><span class="thumb-label">Before</span></span>
        {/if}
      {:else if first}
        <!-- No picture yet: the plain well, with no generic icon or tool logo in it (DESIGN.md). -->
        <button class="picbtn" title="Preview {first}" aria-label="Preview {first}" onclick={(e) => { e.stopPropagation(); openPreview(first); }}></button>
      {/if}
    </div>
    <div class="ccard-b">
      <div class="ccard-t"><Status {status} /><span>{tx.summary || fallback || tx.id}</span></div>
      <div class="ccard-m">
        <span class="mono">{tx.id.slice(0, 7)}</span>
        <span class="num">{plural(tx.file_count ?? tx.files?.length ?? 0, "file")}</span>
        <span>{tx.tools.map((t) => toolInfo(t).name).join(" · ")}</span>
        <AddToChat chip={() => changeChip(tx)} cls="card-add" />
      </div>
      <div class="ccard-a" class:morph>
        {#if status === "pending"}
          <button class="btn primary sm" use:magnetic={3} onclick={(e) => { e.stopPropagation(); void decide(true, tx.id); }}><Icon name="check" cls="sm" />Accept</button>
          <button class="btn sm" onclick={(e) => { e.stopPropagation(); void decide(false, tx.id); }}>Discard</button>
        {:else}
          <span class="verdict {status}" title={verdictDetail(tx)}><Status {status} />{verdictText(tx)}</span>
        {/if}
      </div>
    </div>
  </div>
{:else if fallback}
  <div class="ccard gone"><div class="ccard-b"><div class="ccard-t"><Status status={app.txLoaded ? "discarded" : "making"} /><span>{fallback}</span></div><div class="ccard-m">{app.txLoaded ? "This change's record is gone" : "Loading this change…"}</div></div></div>
{/if}

<style>
  .ccard :global(.card-add) { margin-left: auto; width: 22px; height: 22px; opacity: 0; transition: opacity var(--t-fast); }
  .ccard:hover :global(.card-add), .ccard :global(.card-add:focus-visible) { opacity: 1; }
  .ccard { border: 1px solid var(--line-strong); border-radius: var(--r-xl); background: var(--bg-raised); overflow: hidden; display: grid; grid-template-columns: 200px 1fr; box-shadow: var(--shadow-sm); cursor: default; transition: border-color var(--t-fast), box-shadow var(--t-fast), transform var(--t-fast) var(--ease-out); text-align: left; animation: rise-in var(--t-slow) var(--ease-out) var(--enter-delay, 0ms) backwards; }
  .ccard:hover { box-shadow: var(--shadow-md); }
  .ccard:active { transform: scale(.995); }
  /* Selected: the border stays; the scribe line (theme.css .scribe) marks it. */
  .ccard[aria-pressed="true"] { box-shadow: var(--shadow-md); }
  .ccard { --scribe-inset: var(--r-xl); }
  .ccard.gone { grid-template-columns: 1fr; cursor: default; }
  .thumbsc { position: relative; border-right: 1px solid var(--line); min-height: 120px; background: var(--bg-sunk); }
  .picbtn { position: absolute; inset: 0; padding: 0; cursor: zoom-in; }
  .thumbsc img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  /* A rendered model is framed on a clear ground: shown whole, not cropped. */
  .thumbsc img.hero { object-fit: contain; }
  .before { position: absolute; right: 8px; top: 8px; width: 40%; aspect-ratio: 4 / 3; border-radius: var(--r-sm); border: 1px solid var(--line-strong); background: var(--bg-sunk); overflow: hidden; pointer-events: none; box-shadow: var(--shadow-sm); }
  .before img { object-fit: contain; }
  .before .thumb-label { left: 4px; bottom: 4px; height: 16px; padding: 0 4px; font-size: 11px; }
  .ccard-b { padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .ccard-t { display: flex; gap: 8px; align-items: flex-start; font-weight: 500; font-size: 14px; line-height: 1.35; }
  .ccard-t :global(.st) { margin-top: 3px; }
  .ccard-m { color: var(--text-3); font-size: 12px; display: flex; gap: 8px 12px; flex-wrap: wrap; }
  .ccard-a { display: flex; gap: 8px; margin-top: auto; align-items: center; }
  .morph > * { animation: rise var(--t-slow) var(--ease-out); }
  .morph .verdict :global(.st) { animation: settle var(--t-slow) var(--ease-out); }
  .verdict { display: inline-flex; gap: 6px; align-items: center; font-weight: 500; font-size: 13px; }
  .verdict.accepted { color: var(--ok-text); } .verdict.discarded { color: var(--text-3); } .verdict.failed { color: var(--bad-text); }
  @media (max-width: 1440px) { .ccard { grid-template-columns: 168px 1fr; } }
</style>
