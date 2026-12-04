<script lang="ts">
  import Icon from "../../components/Icon.svelte";
  import Checks from "../../components/Checks.svelte";
  import ToolGlyph from "../../components/ToolGlyph.svelte";
  // Each file with its +/− counts; a click opens the diff sheet, as from the inspector.
  import FilesList from "../../diff/FilesList.svelte";
  import { plural } from "../../lib/format";
  import { newText } from "../../lib/sameText";
  import { app, decide, revert, txById, undo } from "../../lib/store.svelte";
  import type { TlChange } from "../../lib/timelineData";

  /** A Timeline change opened in place: what it did, its checks, its files and tools,
   *  what can still be done with it, and a way to the full inspector. */
  let { c, oninspect }: { c: TlChange; oninspect: (c: TlChange) => void } = $props();
  const tx = $derived(txById(c.txId));
  const canUndo = $derived(app.undoStack.at(-1)?.id === c.txId);
  // The row above already shows the title: each line here says something new or nothing.
  const summary = $derived(newText(tx?.summary, c.title));
</script>

{#if tx}
  <div class="ex" data-detail={c.txId}>
    {#if summary}<p class="sum">{summary}</p>{/if}
    <section aria-label="Checks"><h4>Checks</h4><div class="checks-c"><Checks {tx} shown={[c.title, summary]} /></div></section>
    <section aria-label="Files"><h4>Files <span class="num n">{plural(c.files, "file")}</span></h4><FilesList {tx} /></section>
    {#if c.tools.length}
      <section aria-label="Tools"><h4>Tools</h4><div class="tools">{#each c.tools as tool (tool)}<ToolGlyph {tool} named />{/each}</div></section>
    {/if}
    <div class="acts">
      {#if tx.state === "review"}
        <button class="btn sm primary" onclick={() => void decide(true, tx.id)}><Icon name="check" cls="sm" />Accept</button>
        <button class="btn sm" onclick={() => void decide(false, tx.id)}>Discard</button>
      {:else if canUndo}
        <button class="btn sm" onclick={() => void undo()}><Icon name="undo" cls="sm" />Undo</button>
      {:else if tx.state === "accepted" && tx.revertible}
        <button class="btn sm" onclick={() => void revert(tx.id)}><Icon name="revert" cls="sm" />Revert</button>
      {/if}
      <span class="sp"></span>
      <button class="link" onclick={() => oninspect(c)}>Open in inspector</button>
    </div>
  </div>
{/if}

<style>
  .ex { display: flex; flex-direction: column; gap: 12px; padding: 8px 8px 16px 34px; }
  .sum { margin: 0; font-size: 13px; line-height: 1.5; color: var(--text-2); text-wrap: pretty; }
  section { display: flex; flex-direction: column; min-width: 0; }
  h4 { margin: 0 0 4px; font-size: 12px; line-height: 16px; font-weight: 500; color: var(--text-3); display: flex; gap: 6px; }
  h4 .n { font-weight: 400; }
  /* Checks, compact: tighter sections than the inspector's. */
  .checks-c :global(.checks) { gap: 8px; }
  .checks-c :global(ul) { gap: 4px; }
  .tools { display: flex; flex-wrap: wrap; gap: 6px 12px; font-size: 12px; }
  .acts { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .sp { flex: 1; }
  .link { font-size: 12px; }
</style>
