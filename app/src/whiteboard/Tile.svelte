<script lang="ts">
  import { spotlight } from "../lib/fx";
  import { cubicOut } from "svelte/easing";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import ProviderMark from "../components/ProviderMark.svelte";
  import WorkStatus from "./WorkStatus.svelte";
  import LiveFrame from "./LiveFrame.svelte";
  import ReviewActions from "./ReviewActions.svelte";
  import { board, chatOf, elapsed, focusWork, workEnd, workName } from "./state.svelte";
  import { toolInfo } from "../lib/format";
  import { STATE_WORD } from "./words";
  import { reduced } from "../lib/motion";
  import type { Work } from "./types";

  /** One piece of work: the tool, what it makes, the live view, the step, the chat
   *  and the time so far. It rises in when work starts, pulses once on each new
   *  frame, and settles with a brass ring into "Done · waiting for you". Done work
   *  stops its spinner and drops its progress bar. Focus is a neutral ring; only a
   *  focused change waiting for you carries the brass scribe line (DESIGN.md Signature:
   *  the change being decided). */
  let { work, chat = true, compact = false, times = 1 }: { work: Work; chat?: boolean; compact?: boolean; times?: number } = $props();
  const selected = $derived(board.focus === work.id);
  const c = $derived(chatOf(work));
  const name = $derived(workName(work));
  const toolLabel = $derived(!work.turn && work.tool && work.tool !== "code" && toolInfo(work.tool).name !== name ? toolInfo(work.tool).name : "");
  /** What it did, in its own words ("Run project in Godot"), when that says more than the tool's name. */
  const did = $derived(work.log.find((l) => l.step !== "Started" && l.step !== "Done")?.step ?? "");
  const line = $derived(work.state === "live" ? work.step : work.state === "failed" ? work.message || STATE_WORD.failed : compact && did ? did : STATE_WORD[work.state]);
  /** Earlier failed tries folded into this tile. */
  const tries = $derived(work.state === "failed" && work.fails > 1 ? work.fails : 0);

  /** Enter: rising 4px into place over 200ms, ease-out (DESIGN.md Motion). */
  function rise(_node: Element) {
    return { duration: reduced() ? 0 : 200, easing: cubicOut, css: (t: number) => `opacity: ${t}; transform: translateY(${(1 - t) * 4}px) scale(${0.98 + 0.02 * t});` };
  }
</script>

<article class="tile" use:spotlight class:compact class:selected class:scribe={selected && work.state === "review"} class:sub={!!work.sub} data-state={work.state} data-work={work.id} in:rise>
  <button class="hit" aria-label="Focus {name}" aria-pressed={selected} onclick={() => focusWork(work.id)}></button>
  {#if !compact}
    <div class="view">
      <LiveFrame {work} lines={8} />
      {#key work.seq}{#if work.seq && work.state === "live"}<span class="pulse" aria-hidden="true"></span>{/if}{/key}
    </div>
  {/if}
  <div class="body">
    <div class="r1">
      <ToolGlyph tool={work.tool} size="sm" />
      <span class="name" title={work.sub || work.target}>{name}</span>
      {#if times > 1}<span class="times num" data-testid="work-times" title="Ran {times} times; this is the last">×{times}</span>{/if}
      {#if toolLabel}<span class="tbadge" title="Made with {toolLabel}">{toolLabel}</span>{/if}
      <WorkStatus state={work.state} />
    </div>
    <div class="r2" class:pending={work.state === "review"} title={tries ? `Failed ${tries} times. Last: ${line}` : line}>{#if tries}<span class="tries" data-testid="work-tries">{tries}×</span> {/if}{line}</div>
    {#if work.state === "live"}
      <div class="progress" class:indet={work.progress < 0} role="progressbar" aria-label="Progress" aria-valuemin="0" aria-valuemax="100" aria-valuenow={work.progress < 0 ? undefined : Math.round(work.progress * 100)}><i style:transform="scaleX({work.progress < 0 ? 0.3 : Math.max(0.04, work.progress)})"></i></div>
    {/if}
    <div class="r3">
      {#if chat}<ProviderMark agent={c.agent} size={12} /><span class="chat" title={c.title}>{c.title}</span>{:else}<span class="chat"></span>{/if}
      <span class="num t3">{elapsed(work.startedAt, workEnd(work))}</span>
    </div>
    {#if work.state === "review"}<ReviewActions {work} />{/if}
  </div>
</article>

<style>
  .tile { position: relative; display: flex; flex-direction: column; min-width: 0; height: 100%; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-xl); box-shadow: var(--shadow-sm); overflow: hidden; transition: box-shadow var(--t-fast) var(--ease-out), border-color var(--t-fast); }
  .tile:hover { box-shadow: var(--shadow-md); }
  /* Focus is the brass scribe line on the left edge (theme.css .scribe), as on a selected change card. */
  .tile { --scribe-inset: var(--r-xl); }
  /* Focus: a neutral ring. The brass scribe line is only for a focused change waiting for you. */
  .tile.selected { box-shadow: 0 0 0 1px var(--text-3), var(--shadow-md); }
  .tile.selected.scribe { box-shadow: var(--shadow-md); }
  /* Settle: done work rings once in brass, the colour of what is yours to decide. */
  .tile[data-state="review"] { animation: settle var(--t-slow) var(--ease-out); }
  @keyframes settle { from { box-shadow: 0 0 0 3px var(--brass-line), var(--shadow-md); } to { box-shadow: 0 0 0 0 transparent, var(--shadow-sm); } }
  .hit { position: absolute; inset: 0; z-index: 1; border-radius: inherit; }
  .hit:focus-visible { outline: 2px solid var(--tint); outline-offset: -2px; }
  .view { position: relative; aspect-ratio: 4 / 3; flex: none; overflow: hidden; border-bottom: 1px solid var(--line); }
  .pulse { position: absolute; inset: 0; pointer-events: none; box-shadow: inset 0 0 0 2px color-mix(in srgb, var(--making) 70%, transparent); animation: pulse var(--t-slow) var(--ease-out) forwards; }
  @keyframes pulse { from { opacity: 1; } to { opacity: 0; } }
  .body { display: flex; flex-direction: column; gap: 6px; padding: 10px 12px 12px; min-width: 0; flex: 1; }
  .r1 { display: flex; align-items: center; gap: 8px; min-width: 0; }
  .name { flex: 1; min-width: 0; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tbadge { flex: none; max-width: 120px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; color: var(--text-3); background: var(--bg-soft); border: 1px solid var(--line); border-radius: var(--r-sm); padding: 1px 6px; }
  .r2 { font-size: 12px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .r2.pending { color: var(--pending-text); font-weight: 500; }
  [data-state="failed"] .r2 { color: var(--bad-text); }
  .times { flex: none; font-size: 11px; color: var(--text-2); background: var(--bg-soft); border: 1px solid var(--line); border-radius: var(--r-sm); padding: 0 5px; }
  /* A compact row: settled work with nothing to see, no empty well above it. */
  .tile.compact .body { gap: 4px; padding: 10px 12px; }
  .tile.compact .r3 { margin-top: 0; }
  .tries { font-variant-numeric: tabular-nums; font-weight: 600; }
  .r3 { display: flex; align-items: center; gap: 6px; font-size: 12px; min-width: 0; color: var(--text-3); margin-top: auto; }
  .chat { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .progress > i { transform-origin: left; transition: transform var(--t-progress) var(--ease-out); }
  .progress.indet > i { animation: indet 1.6s var(--ease-io) infinite; }
  @keyframes indet { from { translate: -100% 0; } to { translate: 340% 0; } }
  /* Above the hit area, so they take their own clicks. */
  .body :global(.ra) { position: relative; z-index: 2; }
  .tile[data-state="accepted"] .view, .tile[data-state="discarded"] .view { opacity: .6; }
  @media (prefers-reduced-motion: reduce) { .pulse { display: none; } .progress.indet > i, .tile[data-state="review"] { animation: none; } }
  :global(:root[data-reduce-motion]) .pulse { display: none; }
  :global(:root[data-reduce-motion]) .progress.indet > i, :global(:root[data-reduce-motion]) .tile[data-state="review"] { animation: none; }
</style>
