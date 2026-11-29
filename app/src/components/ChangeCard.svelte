<script lang="ts">
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import { fileUrl } from "../lib/api";
  import { plural, toolInfo, txImage, txStatus, verdictDetail, verdictText } from "../lib/format";
  import { app, decide, openPreview, select } from "../lib/store.svelte";
  import type { Transaction } from "../lib/types";

  let { tx, fallback = "" }: { tx: Transaction | undefined; fallback?: string } = $props();
  let broken = $state(false);
  const status = $derived(tx ? txStatus(tx.state) : "discarded");
  const image = $derived(tx ? txImage(tx) : null);
  /** Without a picture the tool glyphs preview the change's first file. */
  const first = $derived(tx?.files?.find((f) => f.change !== "deleted")?.path ?? null);
</script>

{#if tx}
  <div
    class="ccard"
    data-card={tx.id}
    role="button"
    tabindex="0"
    aria-pressed={app.focus === "change" && app.selected === tx.id}
    onclick={() => select(tx.id)}
    onkeydown={(e) => { if ((e.key === "Enter" || e.key === " ") && e.target === e.currentTarget) { e.preventDefault(); select(tx.id); } }}
  >
    <div class="thumbsc">
      {#if image && app.project && !broken}
        <button class="picbtn" title="Preview {image}" aria-label="Preview {image}" onclick={(e) => { e.stopPropagation(); openPreview(image); }}><img src={fileUrl(app.project.path, image)} alt="" onerror={() => (broken = true)} /></button>
        <span class="thumb-label">After</span>
      {:else}
        {#snippet glyphs()}
          {#each tx.tools as t (t)}<span class="tool-glyph xl {toolInfo(t).cls}">{toolInfo(t).glyph}</span>{:else}<span class="nofile"><Icon name="file" /></span>{/each}
        {/snippet}
        {#if first}
          <button class="glyphs picbtn" title="Preview {first}" aria-label="Preview {first}" onclick={(e) => { e.stopPropagation(); openPreview(first); }}>{@render glyphs()}</button>
        {:else}
          <div class="glyphs">{@render glyphs()}</div>
        {/if}
      {/if}
    </div>
    <div class="ccard-b">
      <div class="ccard-t"><Status {status} /><span>{tx.summary || fallback || tx.id}</span></div>
      <div class="ccard-m">
        <span class="mono">{tx.id.slice(0, 7)}</span>
        <span class="num">{plural(tx.file_count ?? tx.files?.length ?? 0, "file")}</span>
        <span>{tx.tools.map((t) => toolInfo(t).name).join(" · ")}</span>
      </div>
      <div class="ccard-a">
        {#if status === "pending"}
          <button class="btn primary sm" onclick={(e) => { e.stopPropagation(); void decide(true, tx.id); }}><Icon name="check" cls="sm" />Accept</button>
          <button class="btn sm" onclick={(e) => { e.stopPropagation(); void decide(false, tx.id); }}>Discard</button>
        {:else}
          <span class="verdict {status}" title={verdictDetail(tx)}><Status {status} />{verdictText(tx)}</span>
        {/if}
      </div>
    </div>
  </div>
{:else if fallback}
  <div class="ccard gone"><div class="ccard-b"><div class="ccard-t"><Status status={app.txLoaded ? "discarded" : "making"} /><span>{fallback}</span></div><div class="ccard-m">{app.txLoaded ? "This change's record is gone." : "Loading this change…"}</div></div></div>
{/if}

<style>
  .ccard { border: 1px solid var(--line-strong); border-radius: var(--r-xl); background: var(--bg-raised); overflow: hidden; display: grid; grid-template-columns: 200px 1fr; box-shadow: var(--shadow-sm); cursor: pointer; transition: border-color var(--t-fast), box-shadow var(--t-fast); text-align: left; }
  .ccard:hover { box-shadow: var(--shadow-md); }
  .ccard:active { transform: scale(.995); }
  .ccard[aria-pressed="true"] { border-color: var(--accent); box-shadow: 0 0 0 1px var(--accent), var(--shadow-md); }
  .ccard.gone { grid-template-columns: 1fr; cursor: default; }
  .thumbsc { position: relative; border-right: 1px solid var(--line); min-height: 120px; background: var(--bg-sunk); }
  .picbtn { position: absolute; inset: 0; padding: 0; cursor: zoom-in; }
  .thumbsc img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
  .glyphs { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 6px; flex-wrap: wrap; padding: 12px; }
  .nofile { color: var(--text-3); transform: scale(1.4); }
  .ccard-b { padding: 14px 16px; display: flex; flex-direction: column; gap: 8px; min-width: 0; }
  .ccard-t { display: flex; gap: 8px; align-items: flex-start; font-weight: 600; font-size: 13.5px; line-height: 1.35; }
  .ccard-t :global(.st) { margin-top: 3px; }
  .ccard-m { color: var(--text-3); font-size: 12px; display: flex; gap: 8px 12px; flex-wrap: wrap; }
  .ccard-a { display: flex; gap: 8px; margin-top: auto; align-items: center; }
  .verdict { display: inline-flex; gap: 6px; align-items: center; font-weight: 500; font-size: 12.5px; }
  .verdict.accepted { color: var(--ok-text); } .verdict.discarded { color: var(--text-3); } .verdict.failed { color: var(--bad-text); }
  @media (max-width: 1440px) { .ccard { grid-template-columns: 168px 1fr; } }
</style>
