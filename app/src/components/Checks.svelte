<script lang="ts">
  // The inspector's Checks: the reviewer's verdict on one line, then what the change
  // asks of the user grouped by meaning (lib/checks.ts) in sections with quiet headers:
  // Needs your eye, Assumptions, Notes, How it was kept.
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import { checksModel, type CheckItem } from "../lib/checks";
  import type { Transaction } from "../lib/types";

  /** `shown`: what the panel already says above (title, request); not repeated here. */
  let { tx, shown = [] }: { tx: Transaction; shown?: (string | undefined)[] } = $props();

  /** A section longer than this shows its first items and "Show all (n)". */
  const FIRST = 3;
  const model = $derived(checksModel(tx, shown));
  let open: Record<string, boolean> = $state({});
  // Another change starts folded; a refresh of the same change keeps what was opened.
  let shownId = "";
  $effect(() => {
    if (tx.id === shownId) return;
    shownId = tx.id;
    open = {};
  });
</script>

{#snippet text(item: CheckItem)}
  <span class="tx">{#if item.lead}<b class="lead">{item.lead}:</b>{" "}{/if}{item.text}</span>
{/snippet}

<div class="checks" data-checks>
  {#if !model.summary && !model.groups.length}
    <p class="none">Nothing to note</p>
  {:else}
    {#if model.summary}
      {@const s = model.summary}
      <p class="rv {s.tone}" data-check-summary>
        <span class="mark">{#if s.tone === "warn"}<Icon name="warn" cls="sm warn" />{:else if s.tone === "ok"}<Icon name="check" cls="sm ok" />{:else}<Status status="discarded" />{/if}</span>
        <span class="tx">{s.text}</span>
      </p>
    {/if}
    {#each model.groups as g (g.id)}
      {@const shown = open[g.id] ? g.items : g.items.slice(0, FIRST)}
      <section class="sec {g.id}" data-group={g.id} aria-label={g.title}>
        <h4>{g.title}</h4>
        <ul>
          {#each shown as item, i (i)}
            <li class="item" data-item>
              <span class="mark">{#if g.id === "eye"}<Icon name="warn" cls="sm warn" />{:else}<i class="dot"></i>{/if}</span>
              {@render text(item)}
            </li>
          {/each}
        </ul>
        {#if g.items.length > FIRST}
          <button class="more" onclick={() => (open[g.id] = !open[g.id])}>{open[g.id] ? "Show fewer" : `Show all (${g.items.length})`}</button>
        {/if}
      </section>
    {/each}
  {/if}
</div>

<style>
  /* One text column at the inspector's full width; every icon sits on its row's first line.
     body-md (13/1.45, rounded to whole pixels so rows never land on half pixels); --lh is
     one line, so a mark of that height centres on the first line. */
  .checks { --lh: 19px; display: flex; flex-direction: column; gap: 16px; font-size: 13px; line-height: var(--lh); }
  p { margin: 0; }
  .none { color: var(--text-3); line-height: 1.6; }
  .mark { width: 14px; height: var(--lh); flex: none; display: inline-flex; align-items: center; justify-content: center; }
  .mark :global(.warn) { color: var(--pending); }
  .mark :global(.ok) { color: var(--ok); }
  .mark :global(.st) { color: var(--text-3); }
  .tx { min-width: 0; overflow-wrap: anywhere; text-wrap: pretty; }
  .lead { font-weight: 500; color: var(--pending-text); }

  .rv { display: grid; grid-template-columns: 14px minmax(0, 1fr); gap: 8px; color: var(--text-2); }
  .rv.warn .tx { color: var(--text); }

  /* Quiet section headers (caption, muted). */
  .sec { display: flex; flex-direction: column; }
  .sec h4 { margin: 0 0 4px; font-size: 12px; line-height: 16px; font-weight: 500; color: var(--text-3); }
  ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .item { display: grid; grid-template-columns: 14px minmax(0, 1fr); gap: 8px; color: var(--text-2); }
  .eye .item { color: var(--text); }
  .kept .item { color: var(--text-3); }
  .dot { width: 4px; height: 4px; border-radius: var(--r-full); background: var(--text-3); opacity: .55; }
  .more { align-self: flex-start; margin: 4px 0 0 22px; font-size: 12px; line-height: var(--lh); color: var(--text-2); font-weight: 500; transition: color var(--t-fast); }
  .more:hover { color: var(--text); text-decoration: underline; }
</style>
