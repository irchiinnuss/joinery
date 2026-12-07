<script lang="ts">
  import Icon from "./Icon.svelte";
  import { showDetails } from "../lib/details.svelte";
  import type { Item } from "../lib/transcript";

  /** A check the user ran from the chat (/doctor, /tidy…): its title, what it printed,
   *  and what can follow it (lib/commands.svelte.ts). Long reports start folded. */
  let { r }: { r: Extract<Item, { kind: "report" }> } = $props();
  const LONG = 18;
  const lines = $derived(r.text.split("\n").length);
  let open = $state(false);
  const folded = $derived(!open && lines > LONG);
  const icon = $derived(r.state === "ok" ? "check" : r.state === "running" ? "loader" : "warn");
  const status = $derived(r.state === "running" ? "Running…" : r.state === "ok" ? "Done" : r.state === "warn" ? "Needs a look" : "Couldn't run");
</script>

<div class="report {r.state}" role="group" aria-label={r.title}>
  <header>
    <Icon name={icon} cls="sm" />
    <b>{r.title}</b>
    <span class="st">{status}</span>
    {#if r.command}<button class="link" onclick={() => showDetails(r.title, { message: status, command: r.command, code: null, stderr: r.text })}>Details</button>{/if}
  </header>
  {#if r.text}
    <pre class:folded>{r.text}</pre>
    {#if lines > LONG}<button class="link more" onclick={() => (open = !open)}>{open ? "Show less" : `Show all ${lines} lines`}</button>{/if}
  {/if}
  {#if r.actions.length}
    <div class="actions">
      {#each r.actions as a (a.label)}<button class="btn sm" class:primary={a.primary} onclick={() => void a.run()}>{a.label}</button>{/each}
    </div>
  {/if}
</div>

<style>
  .report { display: flex; flex-direction: column; gap: 10px; padding: 12px 14px; border: 1px solid var(--line); border-radius: var(--r-md, 10px); background: var(--bg-raised); }
  header { display: flex; align-items: center; gap: 8px; font-size: 13px; min-width: 0; }
  header b { font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .st { color: var(--text-3); font-size: 12px; margin-right: auto; }
  .ok header :global(svg) { color: var(--ok-text); }
  .warn header :global(svg), .failed header :global(svg) { color: var(--bad-text); }
  .running header :global(svg) { animation: spin 1s linear infinite; }
  pre { margin: 0; font-size: 12px; line-height: 1.5; color: var(--text-2); white-space: pre-wrap; word-break: break-word; max-height: none; }
  pre.folded { max-height: calc(1.5em * 18); overflow: hidden; mask-image: linear-gradient(to bottom, #000 70%, transparent); }
  .more { align-self: flex-start; font-size: 12px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  @keyframes spin { to { transform: rotate(360deg); } }
  @media (prefers-reduced-motion: reduce) { .running header :global(svg) { animation: none; } }
</style>
