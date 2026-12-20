<script lang="ts">
  import { expand } from "../lib/motion";
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";

  /** A helper the agent started (a subagent): its title, status, time so far, and its
   *  own steps inside, collapsible. */
  let { title, phase, started, ended, count = 0, children }: { title: string; phase: string; started: number; ended: number; count?: number; children?: Snippet } = $props();
  let open = $state(false);
  let now = $state(Date.now());
  $effect(() => {
    if (phase !== "running") return;
    const t = setInterval(() => (now = Date.now()), 1000);
    return () => clearInterval(t);
  });
  /** "12 s", "1:05": how long it ran, or has run so far. */
  const elapsed = $derived.by(() => {
    if (!started) return "";
    const s = Math.max(0, Math.round(((ended || now) - started) / 1000));
    return s < 60 ? `${s} s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
  });
  const word = $derived(phase === "running" ? "Working" : phase === "failed" ? "Stopped" : "Done");
</script>

<div class="helper" data-open={open} data-state={phase}>
  <button type="button" class="helper-head" aria-expanded={open} onclick={() => (open = !open)} disabled={!count}>
    <Icon name="helper" cls="sm" />
    <span class="label"><b>Helper</b><span class="t3">&nbsp;· {title}</span></span>
    {#if phase === "running"}<Status status="making" />{:else if phase === "failed"}<Status status="failed" />{:else}<Status status="accepted" />{/if}
    <span class="t3 num meta">{word}{#if elapsed} · {elapsed}{/if}</span>
    {#if count}<Icon name="chevR" cls="sm chev" />{/if}
  </button>
  {#if open && children}
    <div class="helper-body" transition:expand>{@render children()}</div>
  {/if}
</div>

<style>
  .helper { border-left: 2px solid var(--line-strong); padding-left: 10px; }
  .helper[data-state="running"] { border-left-color: var(--making); }
  .helper[data-state="failed"] { border-left-color: var(--bad); }
  .helper-head { width: 100%; display: flex; align-items: center; gap: 8px; height: 32px; padding: 0 6px; border-radius: var(--r-sm); font-size: 13px; color: var(--text-2); text-align: left; transition: background var(--t-fast); }
  .helper-head:not(:disabled):hover { background: var(--bg-hover); }
  .helper-head:disabled { cursor: default; color: var(--text-2); }
  .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .label b { font-weight: 500; color: var(--text); }
  .meta { flex: none; font-size: 12px; }
  .helper[data-state="accepted"] :global(.st), .helper[data-state="done"] :global(.st) { color: var(--ok); }
  .helper[data-state="failed"] :global(.st) { color: var(--bad); }
  .helper-head :global(.chev) { color: var(--text-3); transition: transform var(--t-fast) var(--ease-out); }
  .helper[data-open="true"] .helper-head :global(.chev) { transform: rotate(90deg); }
  .helper-body { display: flex; flex-direction: column; gap: 8px; padding: 4px 0 6px 6px; }
</style>
