<script lang="ts">
  import { onDestroy } from "svelte";
  import Icon from "../components/Icon.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import ProviderMark from "../components/ProviderMark.svelte";
  import Status from "../components/Status.svelte";
  import LiveFrame from "./LiveFrame.svelte";
  import ReviewActions from "./ReviewActions.svelte";
  import { go, openChat } from "../lib/store.svelte";
  import { agentName, toolInfo } from "../lib/format";
  import { sameText } from "../lib/sameText";
  import { reduced } from "../lib/motion";
  import { board, chatOf, closeFocus, elapsed, workEnd } from "./state.svelte";
  import { STATE_STATUS, STATE_WORD } from "./words";
  import type { Work } from "./types";

  /** The focused piece of work, in a 400px panel beside the canvas: a bigger live
   *  view, "How it was made" (a replay of the frames the board has kept, ADR 0096),
   *  its step log and a way to its chat. Watching only: nothing here reaches the tool. */
  let { work }: { work: Work } = $props();
  const c = $derived(chatOf(work));
  /** With Reduce motion the replay doesn't play by itself (ADR 0096); the scrubber still moves. */
  const canPlay = !reduced();

  const replaying = $derived(board.replay >= 0 && work.frames.length > 1);
  const index = $derived(replaying ? Math.min(board.replay, work.frames.length - 1) : work.frames.length - 1);
  const shownStep = $derived(replaying ? work.frames[index]?.step : work.state === "live" ? work.step : STATE_WORD[work.state]);

  let timer: ReturnType<typeof setInterval> | null = null;
  function stopPlay() {
    if (timer) clearInterval(timer);
    timer = null;
    board.playing = false;
  }
  /** Replays the saved frames at two a second (ADR 0096's pace), from the start or where it is. */
  function play() {
    if (board.playing) return stopPlay();
    if (board.replay < 0 || board.replay >= work.frames.length - 1) board.replay = 0;
    board.playing = true;
    timer = setInterval(() => {
      if (board.replay >= work.frames.length - 1) return stopPlay();
      board.replay++;
    }, 500);
  }
  /** The scrubber's end is the newest frame: the same as Last, so it leaves the replay. */
  function scrub(e: Event) {
    stopPlay();
    const v = Number((e.target as HTMLInputElement).value);
    board.replay = v >= work.frames.length - 1 ? -1 : v;
  }
  function backToLive() {
    stopPlay();
    board.replay = -1;
  }
  $effect(() => {
    void work.id;
    return stopPlay;
  });
  onDestroy(stopPlay);

  function toChat() {
    void openChat(work.chat.id);
    go("chat");
  }
  const t0 = $derived(work.startedAt);
  const mark = (at: number) => elapsed(t0, at);
</script>

<section class="focus" aria-label="Focused: {work.target}" data-focus={work.id}>
  <header class="fh">
    <ToolGlyph tool={work.tool} size="lg" />
    <div class="fh-t">
      <span class="ttl">{work.target.split("/").pop()}</span>
      <span class="sub mono" title={work.target}>{toolInfo(work.tool).name} · {work.target}</span>
    </div>
    <Status status={STATE_STATUS[work.state]} />
    <button class="icon-btn" aria-label="Close" title="Close (Esc)" onclick={closeFocus}><Icon name="x" /></button>
  </header>

  <div class="big" class:replaying>
    <LiveFrame {work} at={replaying ? index : -1} lines={18} />
    {#if replaying}<span class="replay-tag">Replay · frame {index + 1} of {work.frames.length}</span>{/if}
  </div>

  {#if work.mode === "frame" && work.frames.length > 1}
    <div class="scrub" role="group" aria-label="How it was made">
      {#if canPlay}<button class="icon-btn" aria-label={board.playing ? "Pause" : "Replay how it was made"} onclick={play}><Icon name={board.playing ? "pause" : "play"} /></button>{/if}
      <div class="track">
        <input type="range" min="0" max={work.frames.length - 1} step="1" value={index} oninput={scrub} aria-label="How it was made" aria-valuetext="Frame {index + 1} of {work.frames.length}: {work.frames[index]?.step}" />
        <div class="ticks" aria-hidden="true">{#each work.frames as _f, i (i)}<i class:on={i <= index} style:left="{work.frames.length > 1 ? (i / (work.frames.length - 1)) * 100 : 0}%"></i>{/each}</div>
      </div>
      <span class="num t3 when">{mark(work.frames[index]?.at ?? t0)}</span>
      <button class="btn sm" class:ghost={!replaying} disabled={!replaying} onclick={backToLive}>{work.state === "live" ? "Live" : "Last"}</button>
    </div>
  {/if}

  <div class="meta">
    <div class="step" class:pending={work.state === "review" && !replaying}>{shownStep}</div>
    {#if work.state === "live"}<div class="progress"><i style:transform="scaleX({work.progress < 0 ? 0.3 : Math.max(0.04, work.progress)})"></i></div>{/if}
    <div class="who">
      <ProviderMark agent={c.agent} size={14} />
      <!-- The chat's title only when the step above doesn't already say it. -->
      <span class="chat" title={c.title}>{agentName(c.agent)}{#if c.title && !sameText(c.title, shownStep)} · {c.title}{/if}</span>
      <span class="num t3">{elapsed(work.startedAt, workEnd(work))}</span>
    </div>
    <div class="acts">
      {#if work.state === "review"}<ReviewActions {work} size="md" />{/if}
      <span class="sp"></span>
      <button class="btn ghost" onclick={toChat}><Icon name="chat" cls="sm" />Go to chat</button>
    </div>
  </div>

  <div class="log">
    <div class="log-h">Steps</div>
    <ol>
      {#each work.log as l, i (i)}
        <li class:now={i === work.log.length - 1 && work.state === "live"}><span class="num t3">{mark(l.at)}</span><span class="op">{l.step}</span></li>
      {/each}
    </ol>
  </div>
</section>

<style>
  .focus { display: flex; flex-direction: column; min-height: 0; width: 400px; flex: none; background: var(--bg-raised); border-left: 1px solid var(--divider); box-shadow: var(--shadow-lg); overflow: auto; }
  .fh { display: flex; align-items: center; gap: 10px; padding: 12px 12px 12px 16px; border-bottom: 1px solid var(--line); }
  .fh-t { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .ttl { font-size: 14px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub { color: var(--text-3); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .big { position: relative; aspect-ratio: 4 / 3; flex: none; overflow: hidden; border-bottom: 1px solid var(--line); }
  .replay-tag { position: absolute; top: 10px; left: 10px; display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px; border-radius: var(--r-full); background: var(--overlay); color: var(--on-overlay); font-size: 12px; font-weight: 500; }
  .scrub { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  .track { position: relative; flex: 1; height: 24px; display: grid; align-items: center; }
  .track input { width: 100%; height: 24px; margin: 0; accent-color: var(--brass); position: relative; z-index: 1; background: transparent; }
  .ticks { position: absolute; left: 7px; right: 7px; top: 50%; height: 0; pointer-events: none; }
  .ticks i { position: absolute; top: 5px; width: 2px; height: 5px; margin-left: -1px; border-radius: 1px; background: var(--line-strong); }
  .ticks i.on { background: var(--text-3); }
  .when { font-size: 12px; min-width: 32px; text-align: right; }
  .meta { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  .step { font-size: 13px; color: var(--text); }
  .step.pending { color: var(--pending-text); font-weight: 500; }
  .who { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--text-2); min-width: 0; }
  .chat { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .acts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
  .sp { flex: 1; }
  .log { padding: 8px 8px 16px; min-height: 0; }
  .log-h { padding: 4px 8px 6px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  ol { list-style: none; margin: 0; padding: 0; }
  li { display: flex; gap: 10px; align-items: baseline; padding: 4px 8px; border-radius: var(--r-sm); font-size: 12px; }
  li .num { width: 36px; flex: none; text-align: right; }
  li .op { font-family: var(--mono); font-size: 11px; color: var(--text-2); }
  li.now { background: var(--bg-hover); }
  li.now .op { color: var(--text); }
</style>
