<script lang="ts">
  import MorphIcon from "../components/MorphIcon.svelte";
  import { onDestroy } from "svelte";
  import Icon from "../components/Icon.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import ProviderMark from "../components/ProviderMark.svelte";
  import WorkStatus from "./WorkStatus.svelte";
  import LiveFrame from "./LiveFrame.svelte";
  import WorkDiff from "./WorkDiff.svelte";
  import { openFile } from "../files/state.svelte";
  import ReviewActions from "./ReviewActions.svelte";
  import ModelOrbit from "../components/ModelOrbit.svelte";
  import { ChangePictures } from "../lib/reviewPictures.svelte";
  import { fileUrl } from "../lib/api";
  import { app, data, go, openChat } from "../lib/store.svelte";
  import { agentName, toolInfo } from "../lib/format";
  import { sameText } from "../lib/sameText";
  import { reduced } from "../lib/motion";
  import { board, chatOf, chatWorks, closeFocus, elapsed, focusWork, workEnd, workName } from "./state.svelte";
  import { STATE_WORD } from "./words";
  import type { Work } from "./types";

  /** The focused piece of work, in a panel beside the canvas (400px, or 680px wider):
   *  a bigger live view, or the model itself in 3D to turn and zoom, "How it was made" (a replay of the frames the board has kept, ADR 0096),
   *  its step log, the chat's plan and helpers when it has them, and a way to its chat.
   *  It is the Whiteboard's right pane: the top bar's right-pane toggle opens and closes it.
   *  Watching only: nothing here reaches the tool. */
  let { work }: { work: Work } = $props();
  const c = $derived(chatOf(work));
  const name = $derived(workName(work));
  /** The chat's plan (the agent's to-do list, or Joinery's to-do steps), as last sent. */
  const plan = $derived(board.todos[c.id]?.items ?? board.todos[work.chat.id]?.items ?? []);
  const planDone = $derived(plan.filter((t) => t.state === "done" || t.state === "skipped").length);
  /** The chat's helpers (subagents, tasks) beside this one. */
  const helpers = $derived(chatWorks(c.id).filter((w) => w.sub));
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
  // ---- the model in 3D ----
  const MODEL = /\.(glb|gltf)$/i;
  /** The change this work belongs to: its own once the request ended, otherwise the
   *  one being made now (its stage holds the model as it stands). */
  const tx = $derived.by(() => {
    if (work.txId) return data.txs.find((t) => t.id === work.txId);
    if (work.state === "accepted" || work.state === "discarded") return undefined;
    return data.txs.filter((t) => t.state === "new" || t.state === "staging").sort((a, b) => b.created - a.created)[0];
  });
  const pictures = new ChangePictures(() => ({ project: app.project?.path, tx: work.txId ? tx : undefined }));
  const target = $derived(!work.turn && MODEL.test(work.target) ? work.target.replace(/^res:\/\//, "") : "");
  /** Model files that didn't load: the next place to find it is tried. */
  let bad = $state.raw(new Set<string>());
  const model = $derived.by(() => {
    const s = pictures.shot;
    if (s && (s.afterModel || s.beforeModel))
      return { key: `${tx?.id}\n${s.path}`, after: s.afterModel ?? null, before: s.afterModel ? (s.beforeModel ?? null) : null, placeholder: s.after ?? s.before, fail: (u: string) => pictures.fail(u) };
    const project = app.project?.path;
    if (!project || !target || work.state === "discarded") return null;
    const staged = tx && !work.txId ? fileUrl(project, `.joinery/transactions/${tx.id}/stage/${target}`) : null;
    const url = staged && !bad.has(staged) ? staged : fileUrl(project, target);
    if (bad.has(url)) return null;
    return { key: url, after: url, before: null, placeholder: work.frames.at(-1)?.image ?? null, fail: (u: string) => (bad = new Set([...bad, u])) };
  });
  /** The picture while it's being made; the model to inspect once it isn't (or as chosen). */
  let pick = $state<"" | "frames" | "model">("");
  /** A file written in code: what it changed, not a picture of it. */
  const code = $derived(!work.turn && work.tool === "code" && !!work.target);
  /** Something to look at above the facts: the model, the file, a frame, a waveform.
   *  Work with only steps has none; its steps are listed below. */
  const view = $derived(model ? pick || (work.state === "live" ? "frames" : "model") : code ? "code" : work.frames.length || work.peaks.length || (work.mode === "frame" && work.state === "live") ? "frames" : "");

  const t0 = $derived(work.startedAt);
  const mark = (at: number) => elapsed(t0, at);
</script>

<section class="focus" class:wide={board.wide} aria-label="Focused: {name}" data-focus={work.id}>
  <header class="fh">
    <ToolGlyph tool={work.tool} size="lg" />
    <div class="fh-t">
      <span class="ttl" title={name}>{name}</span>
      {#if work.sub || (work.target && !work.turn) || toolInfo(work.tool).name !== name}<span class="sub mono" title={work.target}>{work.sub ? "Helper" : toolInfo(work.tool).name}{#if work.target && !work.turn} · {work.target}{/if}</span>{/if}
    </div>
    <WorkStatus state={work.state} />
    <button class="icon-btn" aria-label={board.wide ? "Narrower" : "Wider"} aria-pressed={board.wide} title={board.wide ? "Narrower" : "Wider, to look closer"} onclick={() => (board.wide = !board.wide)}><Icon name="maximize" /></button>
    <button class="icon-btn" aria-label="Close" title="Close (Esc)" onclick={closeFocus}><Icon name="x" /></button>
  </header>

  {#if view}
  <div class="big" class:replaying class:tall={view === "code"} data-view={view}>
    {#if view === "code"}
      <WorkDiff {work} />
    {:else if view === "model" && model}
      {#key model.key}<ModelOrbit after={model.after} before={model.before} placeholder={model.placeholder} onfail={model.fail} />{/key}
    {:else}
      <LiveFrame {work} at={replaying ? index : -1} lines={18} />
      {#if replaying}<span class="replay-tag">Replay · frame {index + 1} of {work.frames.length}</span>{/if}
    {/if}
    {#if model}
      <div class="seg sm views" role="radiogroup" aria-label="Show">
        <button role="radio" aria-checked={view === "frames"} onclick={() => (pick = "frames")}>{work.state === "live" ? "Live" : "Picture"}</button>
        <button role="radio" aria-checked={view === "model"} title="Turn and zoom the model" onclick={() => (pick = "model")}>3D</button>
      </div>
    {/if}
  </div>
  {/if}

  {#if view === "frames" && work.mode === "frame" && work.frames.length > 1}
    <div class="scrub" role="group" aria-label="How it was made">
      {#if canPlay}<button class="icon-btn" aria-label={board.playing ? "Pause" : "Replay how it was made"} onclick={play}><MorphIcon name={board.playing ? "pause" : "play"} /></button>{/if}
      <div class="track">
        <input type="range" min="0" max={work.frames.length - 1} step="1" value={index} oninput={scrub} aria-label="How it was made" aria-valuetext="Frame {index + 1} of {work.frames.length}: {work.frames[index]?.step}" />
        <div class="ticks" aria-hidden="true">{#each work.frames as _f, i (i)}<i class:on={i <= index} style:left="{work.frames.length > 1 ? (i / (work.frames.length - 1)) * 100 : 0}%"></i>{/each}</div>
      </div>
      <span class="num t3 when">{mark(work.frames[index]?.at ?? t0)}</span>
      <button class="btn sm" class:ghost={!replaying} disabled={!replaying} onclick={backToLive}>{work.state === "live" ? "Live" : "Last"}</button>
    </div>
  {/if}

  <div class="meta">
    <div class="now-step" class:pending={work.state === "review" && !replaying}>{shownStep}</div>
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
      {#if code}<button class="btn ghost" onclick={() => void openFile(work.target)}><Icon name="fileCode" cls="sm" />Open in Files</button>{/if}
      <button class="btn ghost" onclick={toChat}><Icon name="chat" cls="sm" />Go to chat</button>
    </div>
  </div>

  {#if plan.length}
    <div class="plan" role="group" aria-label="Plan">
      <div class="log-h">Plan <span class="num t3">{planDone} of {plan.length}</span></div>
      <ol>
        {#each plan as t, i (i)}
          <li class="todo" data-state={t.state || "todo"}><span class="tick" aria-hidden="true">{t.state === "done" ? "✓" : t.state === "skipped" ? "–" : ""}</span><span class="tt">{t.text}</span><span class="sr-only">{t.state === "done" ? "done" : t.state === "started" ? "in progress" : t.state === "skipped" ? "skipped" : "to do"}</span></li>
        {/each}
      </ol>
    </div>
  {/if}

  {#if helpers.length}
    <div class="helpers" role="group" aria-label="Helpers">
      <div class="log-h">Helpers <span class="num t3">{helpers.length}</span></div>
      <ul>
        {#each helpers as h (h.id)}
          <li><button class="hl" class:on={h.id === work.id} aria-current={h.id === work.id ? "true" : undefined} onclick={() => focusWork(h.id)}><WorkStatus state={h.state} /><span class="tt">{h.sub}</span><span class="num t3">{elapsed(h.startedAt, workEnd(h))}</span></button></li>
        {/each}
      </ul>
    </div>
  {/if}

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
  .focus { display: flex; flex-direction: column; min-height: 0; width: 400px; transition: width var(--t-med) var(--ease-out); flex: none; background: var(--bg-raised); border-left: 1px solid var(--divider); box-shadow: var(--shadow-lg); overflow: auto; }
  .focus.wide { width: min(680px, 60vw); }
  .views { position: absolute; top: 10px; right: 10px; z-index: 2; background: var(--overlay); }
  .views button { color: var(--on-overlay); }
  .views button[aria-checked="true"] { background: color-mix(in srgb, var(--on-overlay) 18%, transparent); color: var(--on-overlay); }
  .fh { display: flex; align-items: center; gap: 10px; padding: 12px 12px 12px 16px; border-bottom: 1px solid var(--line); }
  .fh-t { display: flex; flex-direction: column; min-width: 0; flex: 1; }
  .ttl { font-size: 14px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sub { color: var(--text-3); font-size: 11px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .big { position: relative; aspect-ratio: 4 / 3; flex: none; overflow: hidden; border-bottom: 1px solid var(--line); }
  /* A file is as tall as it is (up to about half the window), then scrolls in its own box. */
  .big.tall { aspect-ratio: auto; }
  .replay-tag { position: absolute; top: 10px; left: 10px; display: inline-flex; align-items: center; gap: 6px; height: 22px; padding: 0 8px; border-radius: var(--r-full); background: var(--overlay); color: var(--on-overlay); font-size: 12px; font-weight: 500; }
  .scrub { display: flex; align-items: center; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--line); }
  .track { position: relative; flex: 1; height: 24px; display: grid; align-items: center; }
  .track input { width: 100%; height: 24px; margin: 0; accent-color: var(--brass); position: relative; z-index: 1; background: transparent; }
  .ticks { position: absolute; left: 7px; right: 7px; top: 50%; height: 0; pointer-events: none; }
  .ticks i { position: absolute; top: 5px; width: 2px; height: 5px; margin-left: -1px; border-radius: 1px; background: var(--line-strong); }
  .ticks i.on { background: var(--text-3); }
  .when { font-size: 12px; min-width: 32px; text-align: right; }
  .meta { display: flex; flex-direction: column; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--line); }
  /* Not `.step`: theme.css gives that a fixed 30 px row, which a long step spilled out of. */
  .now-step { font-size: 13px; color: var(--text); overflow-wrap: anywhere; }
  .now-step.pending { color: var(--pending-text); font-weight: 500; }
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
  .plan, .helpers { padding: 8px 8px 4px; border-bottom: 1px solid var(--line); }
  .log-h .num { font-weight: 400; margin-left: 4px; }
  .todo { gap: 8px; align-items: flex-start; font-size: 12px; color: var(--text-2); }
  .tick { width: 14px; height: 14px; flex: none; margin-top: 1px; border-radius: var(--r-full); border: 1.5px solid var(--line-strong); display: grid; place-items: center; font-size: 9px; line-height: 1; color: var(--text-3); }
  .todo[data-state="started"] .tick { border-color: var(--making); }
  .todo[data-state="started"] .tt { color: var(--text); }
  .todo[data-state="done"] .tt, .todo[data-state="skipped"] .tt { color: var(--text-3); }
  .tt { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  ul { list-style: none; margin: 0; padding: 0; }
  .helpers li { padding: 0; }
  .hl { display: flex; align-items: center; gap: 8px; width: 100%; padding: 4px 8px; border-radius: var(--r-sm); font-size: 12px; color: var(--text-2); text-align: left; }
  .hl:hover { background: var(--bg-hover); }
  .hl.on { background: var(--bg-hover); color: var(--text); }
</style>
