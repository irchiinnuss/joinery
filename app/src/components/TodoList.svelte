<script lang="ts">
  import { expand } from "../lib/motion";
  import Icon from "./Icon.svelte";
  import Status from "./Status.svelte";
  import type { TodoStep } from "../lib/transcript";

  /** A turn's to-do, live: Joinery's own (it may wait for Go) or the agent's plan.
   *  Checkboxes, the step at work highlighted, collapsible. Open while it is under way. */
  let {
    steps,
    phase,
    source = "agent",
    ongo,
    oncancel,
    docked = false,
  }: { steps: TodoStep[]; phase: string; source?: "joinery" | "agent"; ongo?: () => void; oncancel?: () => void; docked?: boolean } = $props();

  const done = $derived(steps.filter((s) => s.state === "done" || s.state === "skipped").length);
  const finished = $derived(steps.length > 0 && done === steps.length);
  const waiting = $derived(phase === "waiting");
  const stopped = $derived(["dropped", "cancelled", "stopped"].includes(phase));
  /** The step at work: the started one, else (while it goes) the first not done. */
  const current = $derived.by(() => {
    if (finished || stopped || waiting) return -1;
    const started = steps.findIndex((s) => s.state === "started");
    return started >= 0 ? started : steps.findIndex((s) => s.state === "");
  });
  let open = $state<boolean | null>(null);
  /** Docked above the message box it stays one line (how far along, and the step at work)
   *  until opened, unless it waits for Go. Opened, it stays open until folded again. */
  const shown = $derived(open ?? (docked ? waiting : !finished && !stopped));
  // Opened while docked, the list scrolls its step at work into view.
  let body: HTMLOListElement | undefined = $state();
  $effect(() => {
    if (!docked || !body || current < 0) return;
    const at = body.querySelector<HTMLElement>(".item.current");
    if (at && (at.offsetTop < body.scrollTop || at.offsetTop + at.offsetHeight > body.scrollTop + body.clientHeight)) body.scrollTop = at.offsetTop - body.clientHeight / 3;
  });
  const label = $derived(source === "joinery" ? "To-do" : "Plan");
</script>

<div class="todo" class:docked class:waiting data-open={shown} data-state={phase}>
  <button type="button" class="todo-head" aria-expanded={shown} onclick={() => (open = !shown)}>
    <Icon name="listChecks" cls="sm" />
    <span class="label"><b>{label}</b>{#if current >= 0}<span class="t3">&nbsp;· {steps[current].text}</span>{:else if waiting}<span class="t3">&nbsp;· waiting for your Go</span>{:else if stopped}<span class="t3">&nbsp;· stopped</span>{/if}</span>
    {#if docked}
      <!-- How far along, one mark a step: done, the one at work, still to do. -->
      <span class="meter" class:dense={steps.length > 12} style:width="{Math.min(88, steps.length * 10)}px" aria-hidden="true">
        {#each steps as s, i (i)}<i class:done={s.state === "done" || s.state === "skipped"} class:now={i === current}></i>{/each}
      </span>
    {:else if current >= 0}<Status status="making" />{/if}
    <span class="t3 num cnt">{done} of {steps.length}</span>
    <Icon name="chevR" cls="sm chev" />
  </button>
  {#if shown}
    <ol class="todo-body" aria-label={label} bind:this={body} transition:expand>
      {#each steps as s, i (i)}
        <li class="item" class:done={s.state === "done"} class:skipped={s.state === "skipped"} class:current={i === current} aria-current={i === current ? "step" : undefined}>
          <span class="box" aria-hidden="true">{#if s.state === "done"}<Icon name="check" cls="sm" />{:else if s.state === "skipped"}<Icon name="minus" cls="sm" />{/if}</span>
          <span class="tx">{s.text}</span>
          <span class="sr">{s.state === "done" ? "done" : s.state === "skipped" ? "skipped" : i === current ? "in progress" : "to do"}</span>
        </li>
      {/each}
    </ol>
    {#if waiting && (ongo || oncancel)}
      <div class="go">
        {#if ongo}<button type="button" class="btn sm primary" onclick={ongo}><Icon name="play" cls="sm" />Go</button>{/if}
        {#if oncancel}<button type="button" class="btn ghost sm" onclick={oncancel}>Cancel</button>{/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .todo { border: 1px solid var(--line); border-radius: var(--r-md); background: var(--bg-raised); overflow: hidden; }
  .todo.waiting { border-color: color-mix(in srgb, var(--pending) 45%, var(--line)); }
  .todo-head { width: 100%; display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 10px; font-size: 13px; color: var(--text-2); text-align: left; transition: background var(--t-fast); }
  .todo-head:hover { background: var(--bg-hover); }
  .label { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .label b { font-weight: 500; color: var(--text); }
  .cnt { flex: none; font-size: 12px; }
  .todo-head :global(.chev) { color: var(--text-3); transition: transform var(--t-fast) var(--ease-out); }
  .todo[data-open="true"] .todo-head :global(.chev) { transform: rotate(90deg); }
  /* Docked, the open list scrolls in its own box so the chat keeps its room. */
  .todo.docked { box-shadow: var(--shadow-sm); }
  .todo.docked .todo-body { position: relative; max-height: min(40vh, 320px); overflow-y: auto; }
  /* Docked, a row of small marks says how far along the plan is. */
  .meter { flex: none; display: flex; gap: 2px; }
  .meter.dense { gap: 1px; }
  .meter i { flex: 1; min-width: 0; height: 4px; border-radius: var(--r-full); background: var(--line-strong); transition: background var(--t-slow) var(--ease-out); }
  .meter i.done { background: var(--ok); }
  .meter i.now { background: var(--accent); animation: live-pulse 1.6s var(--ease-io) infinite; }
  @keyframes live-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .4; } }
  .todo-body { list-style: none; margin: 0; padding: 2px 6px 8px; display: flex; flex-direction: column; gap: 1px; }
  .item { display: flex; align-items: flex-start; gap: 8px; padding: 4px 6px; border-radius: var(--r-sm); font-size: 13px; line-height: 1.45; color: var(--text-2); transition: background var(--t-med), color var(--t-med); }
  .item.current { background: var(--accent-soft); color: var(--text); font-weight: 500; }
  .item.done .tx { color: var(--text-3); text-decoration: line-through; text-decoration-color: color-mix(in srgb, var(--text-3) 60%, transparent); }
  .item.skipped .tx { color: var(--text-3); }
  .box { flex: none; width: 14px; height: 14px; margin-top: 2px; border: 1.5px solid var(--line-strong); border-radius: 4px; display: grid; place-items: center; transition: background var(--t-fast), border-color var(--t-fast); }
  .item.done .box { background: var(--ok); border-color: var(--ok); color: var(--bg-raised); }
  .item.done .box :global(.ico) { width: 11px; height: 11px; stroke-width: 2.5; }
  .item.current .box { border-color: var(--accent); }
  .tx { min-width: 0; overflow-wrap: anywhere; }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .go { display: flex; gap: 8px; padding: 0 12px 10px; }
</style>
