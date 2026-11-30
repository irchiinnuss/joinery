<script lang="ts">
  import Icon from "../../components/Icon.svelte";
  import Status from "../../components/Status.svelte";
  import ToolGlyph from "../../components/ToolGlyph.svelte";
  import { plural } from "../../lib/format";
  import { dayStart, shortDate, STATE_WORD, type TlChange } from "../../lib/timelineData";

  /** One change on the Timeline: status, title, the tools it used, files and when.
   *  A change with a record opens in the inspector; a bare timeline entry doesn't. */
  let { c, selected = false, now, index = 0, onopen }: { c: TlChange; selected?: boolean; now: number; index?: number; onopen: (c: TlChange) => void } = $props();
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
{/snippet}

{#if c.txId}
  <button
    class="tl-row {c.state}"
    class:sel={selected}
    data-card={c.txId}
    data-state={c.state}
    aria-pressed={selected}
    aria-label="{STATE_WORD[c.state]}: {c.title}"
    style:animation-delay="{Math.min(index, 12) * 30}ms"
    onclick={() => onopen(c)}>{@render body()}</button>
{:else}
  <div class="tl-row {c.state} entry" data-state={c.state} title="On the timeline, with no change record" style:animation-delay="{Math.min(index, 12) * 30}ms">{@render body()}</div>
{/if}

<style>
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
</style>
