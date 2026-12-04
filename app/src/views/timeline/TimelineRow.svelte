<script lang="ts">
  import Icon from "../../components/Icon.svelte";
  import Status from "../../components/Status.svelte";
  import ToolGlyph from "../../components/ToolGlyph.svelte";
  import { plural } from "../../lib/format";
  import TimelineDetail from "./TimelineDetail.svelte";
  import { dayStart, shortDate, STATE_WORD, type TlChange } from "../../lib/timelineData";
  // Chat context: "Add to chat" on the row (on hover): the change, or the bare commit.
  import AddToChat from "../../context/AddToChat.svelte";
  import { changeChip, commitChip } from "../../context/chips";

  /** One change on the Timeline: status, title, the tools it used, files and when.
   *  A change with a record opens in place under its row (one at a time); a bare
   *  timeline entry doesn't. */
  let {
    c, selected = false, open = false, now, index = 0, onopen, oninspect,
  }: { c: TlChange; selected?: boolean; open?: boolean; now: number; index?: number; onopen: (c: TlChange) => void; oninspect: (c: TlChange) => void } = $props();
  /** The details mount the first time the row opens and stay while it folds away. */
  let seen = $state(false);
  $effect(() => {
    if (open) seen = true;
  });
  const detailId = $derived(`tl-detail-${c.key}`);
  const when = $derived(
    c.time >= dayStart(now) ? new Date(c.time * 1000).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : shortDate(c.time),
  );
  const full = $derived(new Date(c.time * 1000).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }));
</script>

{#snippet body()}
  {#if c.state === "reverted"}<span class="rv" role="img" aria-label="Reverted"><Icon name="revert" cls="sm" /></span>{:else}<Status status={c.state} />{/if}
  <span class="t">{c.title}</span>
  {#if c.state === "reverted"}<span class="tag rv-tag">Reverted</span>{/if}
  {#if c.unplayed && c.state === "accepted"}<span class="np">not played</span>{/if}
  {#if c.teammate}<span class="tag">{c.author}</span>{/if}
  <span class="tools">{#each c.tools.slice(0, 4) as tool (tool)}<ToolGlyph {tool} />{/each}</span>
  <span class="f num">{plural(c.files, "file")}</span>
  <time class="w num" datetime={new Date(c.time * 1000).toISOString()} title={full}>{when}</time>
  {#if c.txId}<span class="chev" aria-hidden="true"><Icon name="chevR" cls="sm" /></span>{/if}
{/snippet}

{#if c.txId}
  <div class="tl-item" data-open={open}>
    <button
      class="tl-row {c.state}"
      class:sel={selected || open}
      data-card={c.txId}
      data-state={c.state}
      aria-expanded={open}
      aria-controls={detailId}
      aria-label="{STATE_WORD[c.state]}: {c.title}"
      style:animation-delay="{Math.min(index, 12) * 30}ms"
      onclick={() => onopen(c)}>{@render body()}</button>
    <AddToChat chip={() => changeChip({ id: c.txId!, summary: c.title })} cls="tl-add" />
    <div class="tl-more" id={detailId} role="region" aria-label="{c.title}, details" inert={!open}>
      <div>{#if seen}<TimelineDetail {c} {oninspect} />{/if}</div>
    </div>
  </div>
{:else}
  <div class="tl-row {c.state} entry" data-state={c.state} title="On the timeline, with no change record" style:animation-delay="{Math.min(index, 12) * 30}ms">{@render body()}{#if c.commit}<AddToChat chip={() => commitChip(c.commit, c.title)} cls="tl-add" />{/if}</div>
{/if}

<style>
  /* Chat context: "Add to chat" over the row's right end, before the chevron, on hover. */
  .tl-item, .tl-row.entry { position: relative; }
  :global(.tl-add) { position: absolute; right: 28px; top: calc(var(--row) / 2 - 12px); width: 24px; height: 24px; background: var(--bg-raised); box-shadow: var(--shadow-sm); opacity: 0; transition: opacity var(--t-fast); }
  .tl-item:hover > :global(.tl-add), .tl-row.entry:hover > :global(.tl-add), :global(.tl-add:focus-visible) { opacity: 1; }
  .tl-row {
    animation: rise var(--t-slow) var(--ease-out) backwards;
    display: flex; align-items: center; gap: 12px; width: 100%; min-height: var(--row); padding: 4px 8px; text-align: left;
    border-radius: var(--r-sm); transition: background var(--t-fast);
  }
  button.tl-row:hover { background: var(--bg-hover); }
  button.tl-row:active { transform: scale(.995); }
  .tl-row.sel { background: var(--bg-active); }
  .t { flex: 1; font-weight: 500; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
  .discarded .t { color: var(--text-2); font-weight: 400; }
  .reverted .t { color: var(--text-3); font-weight: 400; text-decoration: line-through; text-decoration-color: var(--line-strong); }
  .rv { display: inline-grid; place-items: center; width: 14px; height: 14px; color: var(--text-3); flex: none; }
  .rv-tag { color: var(--text-3); border-style: dashed; border-color: var(--line-strong); }
  /* A per-row fact is quiet muted text, not a pill (DESIGN.md Do's and Don'ts). */
  .np { flex: none; font-size: 12px; color: var(--text-3); }
  .tools { display: inline-flex; gap: 4px; min-width: 16px; justify-content: flex-end; }
  .f { font-size: 12px; color: var(--text-3); min-width: 56px; text-align: right; }
  .w { color: var(--text-3); font-size: 12px; width: 52px; text-align: right; }
  /* On a selected or hovered row the muted meta steps up to --text-2, so it stays AA (4.5:1). */
  button.tl-row:hover :is(.f, .w, .np), .tl-row.sel :is(.f, .w, .np) { color: var(--text-2); }
  .chev { display: inline-grid; place-items: center; width: 14px; flex: none; color: var(--text-3); transition: transform var(--t-med) var(--ease-out); }
  .tl-item[data-open="true"] .chev { transform: rotate(90deg); }
  /* The details open in place: height through grid-template-rows, as the steps do. */
  .tl-more { display: grid; grid-template-rows: 0fr; transition: grid-template-rows var(--t-slow) var(--ease-out); }
  .tl-item[data-open="true"] .tl-more { grid-template-rows: 1fr; }
  .tl-more > div { overflow: hidden; min-height: 0; opacity: 0; transition: opacity var(--t-med) var(--ease-out); }
  .tl-item[data-open="true"] .tl-more > div { opacity: 1; }
  @media (prefers-reduced-motion: reduce) { .tl-more, .tl-more > div, .chev { transition: none; } }
  .tl-item[data-open="true"] { background: color-mix(in srgb, var(--bg-active) 40%, transparent); border-radius: var(--r-sm); }
</style>
