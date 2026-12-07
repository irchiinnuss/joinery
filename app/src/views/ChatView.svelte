<script lang="ts">
  import { untrack } from "svelte";
  import Icon from "../components/Icon.svelte";
  import Steps from "../components/Steps.svelte";
  import TodoList from "../components/TodoList.svelte";
  import Helper from "../components/Helper.svelte";
  import ChangeCard from "../components/ChangeCard.svelte";
  import ArtGateCard from "../components/ArtGateCard.svelte";
  import OriginCard from "../components/OriginCard.svelte";
  import GenerationStopCard from "../components/GenerationStopCard.svelte";
  import { asksForLook, asksForOrigin, generationTarget } from "../lib/asks";
  import { dropHeld, lookWaits, refreshLookStatus } from "../lib/look.svelte";
  import { origin } from "../lib/origin.svelte";
  import ReportCard from "../components/ReportCard.svelte";
  import Composer from "../components/Composer.svelte";
  import FindBar from "../components/FindBar.svelte";
  import NewChatIdeas from "../components/NewChatIdeas.svelte";
  import OpenInGodot from "../components/OpenInGodot.svelte";
  import { needsEditor } from "../lib/godot.svelte";
  import { shortcutHooks, ui } from "../lib/shortcuts.svelte";
  import { todoDecide } from "../lib/api";
  import { agentModel, prefs } from "../lib/prefs.svelte";
  import { toast } from "../lib/toast";
  // The Whiteboard's API for a chat: live work on the board, and the board on this chat.
  import { chatHasLiveWork, focusChat } from "../whiteboard/state.svelte";
  import { active as activeScene, openPicker, reopenScene, scene, sceneName } from "../scene/state.svelte";
  import Markdown from "../components/Markdown.svelte";
  import { clock } from "../lib/format";
  import { app, txById, data, openChat, openKey } from "../lib/store.svelte";
  import { session } from "../lib/sessions.svelte";
  // Joinery Remote: a phone's request that still holds the project (the hand-over offer).
  import { stopPhoneRequest, waitForPhone } from "../lib/remote.svelte";
  import { errorText, failureOf, oneLine } from "../lib/errors";
  import { showDetails } from "../lib/details.svelte";
  import type { Item } from "../lib/transcript";
  import { enter } from "../lib/motion";

  let scroller: HTMLDivElement | undefined = $state();

  const chat = $derived(app.chats.find((c) => c.id === app.chatId));
  /** This chat's work is live on the Whiteboard: a badge opens the board on it. */
  const onBoard = $derived(!!app.chatId && chatHasLiveWork(app.chatId));
  const all = $derived<Item[]>([...data.items, ...app.live]);
  /** The open chat's request the art gate holds, if any (components/ArtGateCard.svelte). */
  const gated = $derived.by(() => {
    const s = session(openKey());
    return s?.gate ? s : undefined;
  });
  /** What the latest turn asks of the user in its own words (lib/asks.ts), each with its
   *  action: the look's approval while it really waits, the files' origin, and a Rule
   *  Zero stop's terminal command. "Not now" puts a card down until the chat asks again. */
  let putDown = $state({ look: -1, origin: -1 });
  let originSeen = $state(0);
  const lastAsk = $derived(all.findLastIndex((i) => i.kind === "user"));
  const asksLook = $derived(!gated && lookWaits() && asksForLook(all) && putDown.look !== lastAsk);
  const asksOrigin = $derived(asksForOrigin(all) && putDown.origin !== lastAsk && origin.recorded <= originSeen);
  const stopTarget = $derived(generationTarget(all));
  $effect(() => {
    // A new turn's ask shows again after an earlier record.
    void lastAsk;
    originSeen = untrack(() => origin.recorded);
  });
  // The look's approval for this project and chat, read when either opens and after each turn.
  $effect(() => {
    void app.project?.path;
    void app.chatId;
    void app.busy;
    void refreshLookStatus();
  });
  /** Long chats draw their latest part first; earlier parts on request. */
  const WINDOW = 120;
  let shown = $state(WINDOW);
  $effect(() => {
    void app.chatId;
    shown = WINDOW;
  });
  $effect(() => {
    // A change to reveal further back than the window widens it.
    const at = app.revealCard ? all.findIndex((i) => i.kind === "change" && i.id === app.revealCard) : -1;
    if (at >= 0 && all.length - at > shown) shown = all.length - at + 10;
  });
  const hidden = $derived(Math.max(0, all.length - shown));
  const items = $derived(hidden ? all.slice(hidden) : all);
  /** The record as turns: what the user asked, then everything that answered it. */
  type Turn = { ask?: Extract<Item, { kind: "user" }>; items: Item[]; at?: string; key: number };
  const turns = $derived.by((): Turn[] => {
    const out: Turn[] = [];
    let cur: Turn | null = null;
    items.forEach((item, i) => {
      if (item.kind === "user" || !cur) {
        cur = { items: [], key: hidden + i };
        out.push(cur);
      }
      if (item.kind === "user") {
        cur.ask = item;
        cur.at = item.at;
      } else {
        cur.items.push(item);
        cur.at ??= (item as { at?: string }).at;
      }
    });
    return out;
  });

  // Another chat fades in where the last one was.
  let readEl: HTMLDivElement | undefined = $state();
  let lastChat: string | null | undefined;
  $effect(() => {
    const id = app.chatId;
    if (lastChat !== undefined && id !== lastChat) enter(readEl);
    lastChat = id;
  });
  /** An error says what failed in a line; the command's own words are behind Details (DESIGN.md Error details). */
  const errLine = $derived(app.error ? oneLine(errorText(app.error)) : "");
  const errFailure = $derived(app.error ? failureOf(app.error) : null);
  /** A failed load always keeps its own words behind Details (they name ids and files, not what to do). */
  const loadFailure = $derived(app.chatError !== null ? (failureOf(app.chatError) ?? { message: "Couldn't open this chat", command: "", code: null, stderr: errorText(app.chatError) }) : null);
  /** The reply still being written: its newest line fades in under a mask. */
  const streaming = $derived(app.busy && all.at(-1)?.kind === "agent" ? all.at(-1) : undefined);

  // ---------- staying at the latest message, and jumping back to it ----------
  /** Whether the newest message is in view: new words keep it there; scrolled up, they don't. */
  let atBottom = $state(true);
  /** Messages that arrived while scrolled up (the jump button's count). */
  let seen = $state(0);
  const unread = $derived(atBottom ? 0 : Math.max(0, countMessages(all) - seen));
  function countMessages(list: Item[]): number {
    return list.filter((i) => i.kind !== "user" && i.kind !== "steps").length;
  }
  let lastTop = 0;
  /** A change being centred (its run number), or 0. */
  let centring = 0;
  /** A jump to the latest is on its way: scrolling meanwhile is its own. */
  let jumping = false;
  function onScroll() {
    // A jump or a centring on its way: its own scrolling says nothing about where the user is.
    if (!scroller || jumping || centring) return;
    const bottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
    // Moving down (a jump on its way) never counts as leaving the bottom.
    const down = scroller.scrollTop >= lastTop;
    lastTop = scroller.scrollTop;
    if (bottom !== atBottom && (bottom || !down)) atBottom = bottom;
    if (bottom) seen = countMessages(all);
  }
  /** Scroll smoothly to the newest message. */
  function jumpLatest(): boolean {
    if (!scroller || app.view !== "chat") return false;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.hasAttribute("data-reduce-motion");
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    atBottom = true;
    seen = countMessages(all);
    // Turns drawn on the way in take their real height (content-visibility): follow the
    // bottom until it holds still for a few frames.
    jumping = true;
    let frames = 0;
    let still = 0;
    let last = -1;
    const follow = () => {
      if (!scroller) return void (jumping = false);
      const h = scroller.scrollHeight;
      const left = h - scroller.scrollTop - scroller.clientHeight;
      still = h === last && left <= 2 ? still + 1 : 0;
      last = h;
      if (still >= 3 || frames++ > 120) {
        jumping = false;
        atBottom = true;
        seen = countMessages(all);
        return;
      }
      // Smooth while far away; the last stretch (and with Reduce motion) at once.
      if (left > 2 && (reduce || frames > 24 || left < scroller.clientHeight)) scroller.scrollTop = h;
      requestAnimationFrame(follow);
    };
    requestAnimationFrame(follow);
    return true;
  }
  $effect(() => {
    shortcutHooks.jumpLatest = jumpLatest;
    return () => {
      if (shortcutHooks.jumpLatest === jumpLatest) shortcutHooks.jumpLatest = () => false;
    };
  });
  // Another chat opens at its latest message.
  $effect(() => {
    void app.chatId;
    atBottom = true;
    centring = 0;
  });
  // A record read in full (opening a chat, a turn ending) is all seen: only what
  // arrives live while scrolled up counts as new.
  $effect(() => {
    void data.items;
    seen = untrack(() => countMessages(all));
  });

  let placing = 0;
  /** The record has taken its place (the change centred, or the bottom reached) and holds still. */
  let settled = $state(false);
  /** Centre a card, again every frame while the turns around it take their real height
   *  (content-visibility) or the fonts load, until it holds still: it lands in the same place every time. */
  function centre(card: HTMLElement) {
    const run = ++centring;
    let frames = 0;
    let still = 0;
    let last = "";
    /** Held still: whether the latest is in view is read from where it landed, not from the way there. */
    const done = () => {
      centring = 0;
      settled = true;
      if (!scroller) return;
      lastTop = scroller.scrollTop;
      atBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48;
      if (atBottom) seen = countMessages(all);
    };
    const step = () => {
      // Another chat, or another card to centre: this one stops.
      if (!scroller || run !== centring) return;
      if (!card.isConnected) return done();
      card.scrollIntoView({ block: "center" });
      const now = `${scroller.scrollTop}:${scroller.scrollHeight}`;
      still = now === last && document.fonts.status === "loaded" ? still + 1 : 0;
      last = now;
      if (still >= 3 || frames++ > 90) return done();
      requestAnimationFrame(step);
    };
    step();
  }
  // Opening a chat shows its latest change; new words in a turn keep the bottom in view
  // while it is in view (scrolled up, the jump button counts them instead).
  $effect(() => {
    void items.length;
    void (items.at(-1) as { text?: string } | undefined)?.text;
    void (items.at(-1) as { steps?: unknown[] } | undefined)?.steps?.length;
    let tries = 0;
    const run = ++placing;
    const follow = untrack(() => atBottom);
    const place = () => {
      // A newer run took over (more items, or the card was placed): this one stops.
      if (!scroller || run !== placing) return;
      const card = app.revealCard && scroller.querySelector<HTMLElement>(`[data-card="${app.revealCard}"]`);
      if (card) {
        app.revealCard = "";
        settled = false;
        centre(card);
      } else if (app.revealCard && tries++ < 30) requestAnimationFrame(place);
      else if (!centring) {
        if (follow) {
          scroller.scrollTop = scroller.scrollHeight;
          seen = countMessages(all);
        }
        settled = true;
      }
    };
    requestAnimationFrame(place);
  });

  // A turn's lines grow in place too (a plan ticking on, a helper's steps): while the
  // newest is in view it stays in view.
  $effect(() => {
    const el = readEl;
    if (!el || !scroller) return;
    let frame = 0;
    const ro = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        if (scroller && atBottom && !jumping && !app.revealCard && app.busy) scroller.scrollTop = scroller.scrollHeight;
      });
    });
    ro.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      ro.disconnect();
    };
  });

  /** Go or Cancel on a to-do waiting for Go. */
  async function todoGo(id: string, go: boolean) {
    try {
      await todoDecide(id, go, { mode: prefs.mode, model: agentModel(app.agent, app.project?.path ?? "") });
    } catch (e) {
      toast.failure(go ? "Couldn't start the to-do" : "Couldn't cancel the to-do", e);
    }
  }
</script>

<!-- No header row: the chat's name is in the sidebar. Find and the Whiteboard badge float at the top. -->
<div class="chat-wrap">
<!-- The view's heading, for assistive tech and find-by-heading; it isn't drawn. -->
<h1 class="sr-only chat-title">{chat?.title ?? "New chat"}</h1>
{#if app.project && !activeScene()}
  <button
    type="button"
    class="scene-reopen"
    aria-label="Scene viewer"
    title={scene.lastClosed ? `Open Scene viewer (${sceneName(scene.lastClosed)})` : "Open Scene viewer"}
    onclick={() => (scene.lastClosed ? void reopenScene() : openPicker())}
    data-testid="scene-reopen"
  >
    <Icon name="panelLeft" cls="sm" /><span>Scene viewer</span>
  </button>
{/if}
{#if ui.find || onBoard}
  <div class="float-top">
    {#if onBoard}
      <button type="button" class="on-board" title="This chat's work is live on the Whiteboard" onclick={() => focusChat(app.chatId)}>
        <span class="live-dot" aria-hidden="true"></span><Icon name="whiteboard" cls="sm" />On the Whiteboard
      </button>
    {/if}
    {#if ui.find}<FindBar root={scroller} />{/if}
  </div>
{/if}

<div class="scroll" bind:this={scroller} onscroll={onScroll} data-settled={settled || undefined}>
  <div class="read" class:fill={!items.length && !app.historyLoading} bind:this={readEl}>
    {#if app.historyLoading}
      <div class="skel-list chat-skel" role="status" aria-label="Loading the chat…">
        <span class="skel ask"></span>
        <span class="skel" style:width="92%"></span><span class="skel" style:width="84%"></span><span class="skel" style:width="60%"></span>
        <span class="skel step"></span>
        <span class="skel" style:width="88%"></span><span class="skel" style:width="48%"></span>
      </div>
    {:else if app.chatId && app.chatError !== null}
      <div class="load-err" role="alert">
        <Icon name="warn" cls="sm" />
        <div class="le-t">
          <p class="le-h">Couldn't open this chat</p>
          <p class="le-s">Its record couldn't be read. Try again, or look at the details.</p>
          <div class="le-a">
            <button class="btn sm" onclick={() => void openChat(app.chatId)}><Icon name="refresh" cls="sm" />Retry</button>
            {#if loadFailure}<button class="btn ghost sm" onclick={() => showDetails("Couldn't open this chat", loadFailure!)}>Details</button>{/if}
          </div>
        </div>
      </div>
    {:else if !items.length && !app.busy}
      <NewChatIdeas />
    {/if}
    {#if hidden}<button class="btn ghost sm earlier" onclick={() => (shown += WINDOW * 2)}>Show earlier messages ({hidden})</button>{/if}
    {#each turns as t (t.key)}
      <section class="turn">
        {#if t.ask}
          <header class="ask-b"><span class="lbl">You asked{#if t.at}<time>{clock(t.at)}</time>{/if}</span><blockquote>{t.ask.text}</blockquote></header>
        {/if}
        {#each t.items as item, j (j)}{@render entry(item)}{/each}
      </section>
    {/each}
    {#if gated?.gate}<div class="block"><ArtGateCard gate={gated.gate} dismiss={() => dropHeld(gated)} /></div>
    {:else if asksLook}<div class="block"><ArtGateCard gate={{ text: "", message: "", look: {} }} dismiss={() => (putDown.look = lastAsk)} /></div>{/if}
    {#if asksOrigin}<div class="block"><OriginCard dismiss={() => (putDown.origin = lastAsk)} /></div>{/if}
    {#if stopTarget}<div class="block"><GenerationStopCard target={stopTarget} /></div>{/if}
    {#if app.busy && app.live.at(-1)?.kind !== "agent"}
      <div class="reply"><span class="typing" aria-label="Journeyman is working"><i></i><i></i><i></i></span></div>
    {/if}
    {#if app.error}<p class="err">{errLine}{#if errFailure}<button class="link" onclick={() => showDetails(errLine, errFailure!)}>Details</button>{/if}</p>{/if}
  </div>
</div>

{#if !atBottom && items.length}
  <button type="button" class="jump" aria-label={unread ? `Jump to latest, ${unread} new` : "Jump to latest"} title="Jump to the latest (⌘↓)" onclick={jumpLatest}>
    <Icon name="arrowDown" cls="sm" />
    {#if unread}<span class="jump-n num">{unread > 99 ? "99+" : unread}</span>{/if}
  </button>
{/if}
</div>

{#snippet entry(item: Item)}
  {#if item.kind === "agent"}
    <div class="reply" class:streaming={item === streaming}>
      <Markdown text={item.text} streaming={item === streaming} />
      {#if needsEditor(item.text) && item !== streaming}<OpenInGodot variant="inline" />{/if}
    </div>
  {:else if item.kind === "steps"}
    <div class="block si"><Steps tool={item.tool} steps={item.steps} /></div>
  {:else if item.kind === "todo"}
    <div class="block"><TodoList steps={item.steps} phase={item.state} source={item.source} ongo={item.source === "joinery" ? () => void todoGo(item.id, true) : undefined} oncancel={item.source === "joinery" ? () => void todoGo(item.id, false) : undefined} /></div>
  {:else if item.kind === "helper"}
    <div class="block"><Helper title={item.title} phase={item.state} started={item.started} ended={item.ended} count={item.items.length}>{#each item.items as sub, k (k)}{@render entry(sub)}{/each}</Helper></div>
  {:else if item.kind === "change"}
    <div class="block"><ChangeCard tx={txById(item.id)} fallback={item.summary} /></div>
  {:else if item.kind === "report"}
    <div class="block"><ReportCard r={item} /></div>
  {:else if item.kind !== "user"}
    <div class="block notice {item.level}"><Icon name={item.level === "info" ? "info" : "warn"} cls="sm" /><span>{item.text}</span></div>
    {#if needsEditor(item.text)}<div class="block"><OpenInGodot variant="inline" /></div>{/if}
  {/if}
{/snippet}

<!-- A phone's request still holds the project (Joinery Remote): said right above the
     composer, wherever the transcript is scrolled, with Stop it now or Wait. -->
{#if app.handover && !app.handover.hidden}
  <div class="handover-wrap">
    {#if app.handover.state === "waiting"}
      <div class="handover" role="group" aria-label="A request from your phone is still running">
        <Icon name="phone" cls="sm" /><span class="ho-t">{app.handover.text}</span>
        <button type="button" class="btn sm" onclick={() => void stopPhoneRequest()}>Stop it now</button>
        <button type="button" class="btn ghost sm" onclick={waitForPhone}>Wait</button>
      </div>
    {:else}
      <div class="handover" role="status"><Icon name="info" cls="sm" /><span class="ho-t">{app.handover.text}</span></div>
    {/if}
  </div>
{/if}

<Composer placeholder={app.chatId ? "Reply to Journeyman…" : "What should Journeyman make or change?"} />

<style>
  /* The transcript's own box: the floating Find / Whiteboard badge and the jump button sit on it. */
  .chat-wrap { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .chat-wrap > .scroll { flex: 1; min-height: 0; }
  .float-top { position: absolute; top: 8px; right: 16px; z-index: 5; display: flex; align-items: center; gap: 8px; }
  .scene-reopen { position: absolute; top: 10px; left: 16px; z-index: 5; display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px 0 8px; border-radius: var(--r-full); border: 1px solid var(--line); background: var(--bg-raised); box-shadow: var(--shadow-sm); color: var(--text-2); font-size: 12px; font-weight: 500; transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .scene-reopen:hover { background: var(--bg-hover); color: var(--text); }
  .scene-reopen:active { transform: scale(var(--press)); }
  .on-board { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 10px 0 8px; border-radius: var(--r-full); border: 1px solid var(--line); background: var(--bg-raised); box-shadow: var(--shadow-sm); color: var(--text-2); font-size: 12px; font-weight: 500; transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .on-board:hover { background: var(--bg-hover); color: var(--text); }
  .on-board:active { transform: scale(var(--press)); }
  .live-dot { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--making); animation: live-pulse 1.6s var(--ease-io) infinite; }
  @keyframes live-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  /* Jump to the latest message: floats above the composer while scrolled up. */
  .jump { position: absolute; left: 50%; bottom: 12px; translate: -50% 0; z-index: 5; display: inline-flex; align-items: center; gap: 6px; height: 32px; min-width: 32px; padding: 0 9px; justify-content: center; border-radius: var(--r-full); border: 1px solid var(--line-strong); background: var(--bg-raised); box-shadow: var(--shadow-md); color: var(--text); animation: rise var(--t-med) var(--ease-out); transition: background var(--t-fast), transform var(--t-fast); }
  .jump:hover { background: var(--bg-hover); }
  .jump:active { transform: scale(var(--press-icon)); }
  .jump-n { min-width: 18px; height: 18px; padding: 0 5px; border-radius: var(--r-full); background: var(--accent); color: var(--on-accent); font-size: 11px; font-weight: 600; display: grid; place-items: center; }
  .read { max-width: 720px; margin: 0 auto; padding: 24px 24px 12px; display: flex; flex-direction: column; gap: 0; }
  .earlier { align-self: center; }
  /* An empty chat centres its hint in the space above the composer. */
  .read.fill { min-height: 100%; }
  /* The newest turn rises in as it arrives. */
  .turn:last-of-type { animation: rise var(--t-slow) var(--ease-out); }
  .chat-skel { gap: 12px; }
  .chat-skel .skel { height: 10px; }
  .chat-skel .ask { align-self: flex-end; width: 46%; height: 36px; border-radius: var(--r-xl); margin-bottom: 8px; }
  .chat-skel .step { height: 34px; border-radius: var(--r-md); margin: 8px 0; }
  /* Streaming: the newest line fades in under a soft mask, so words arrive without a hard edge. */
  .turn:last-of-type .reply :global(.prose) { mask-image: linear-gradient(to bottom, #000 calc(100% - var(--reveal)), transparent); transition: --reveal var(--t-slow) var(--ease-out); }
  .reply.streaming :global(.prose) { --reveal: 1.4em; }
  .turn { display: flex; flex-direction: column; gap: 12px; content-visibility: auto; contain-intrinsic-size: auto 160px; }
  .reply { position: relative; font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
  .block { display: flex; flex-direction: column; gap: 8px; }
  .block.si + .block.si { margin-top: -4px; }
  time { color: var(--text-3); font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; }
  .notice { flex-direction: row; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--text-2); white-space: pre-wrap; }
  .notice.warn, .notice.refuse { color: var(--pending-text); }
  .notice :global(.ico) { margin-top: 4px; }
  /* A phone's request still holds the project: one line on the composer's column, then
     Stop it now / Wait at its end. */
  .handover-wrap { flex: none; padding: 4px 24px 0; }
  .handover { max-width: 720px; margin: 0 auto; display: flex; align-items: center; gap: 8px; padding: 8px 8px 8px 12px; border: 1px solid var(--line); border-radius: var(--r-md); background: var(--bg-raised); font-size: 13px; color: var(--text-2); animation: rise var(--t-med) var(--ease-out); }
  .handover :global(.ico) { flex: none; color: var(--text-3); }
  .ho-t { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .handover .btn { flex: none; }
  .typing { display: inline-flex; gap: 4px; padding-top: 4px; }
  .typing i { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--text-3); animation: blink 1.2s var(--ease-io) infinite; }
  .typing i:nth-child(2) { animation-delay: .15s; } .typing i:nth-child(3) { animation-delay: .3s; }
  @keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
  .err { display: flex; gap: 8px; align-items: baseline; color: var(--bad-text); font-size: 13px; overflow-wrap: anywhere; }
  .load-err { margin: auto; display: flex; gap: 8px; align-items: flex-start; max-width: 420px; padding: 16px; color: var(--bad-text); }
  .load-err :global(.ico) { margin-top: 2px; flex: none; }
  .le-t { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .le-h { margin: 0; font-size: 14px; font-weight: 500; color: var(--text); }
  .le-s { margin: 0; font-size: 13px; color: var(--text-2); overflow-wrap: anywhere; }
  .le-a { display: flex; gap: 8px; margin-top: 8px; }

  /* Document style (DESIGN.md Message). Each turn opens with the request as a quoted block; hairlines between turns. */
  .turn { padding: 24px 0; border-top: 1px solid var(--line); gap: 12px; }
  .turn:first-of-type { border-top: 0; padding-top: 0; }
  .ask-b { display: flex; flex-direction: column; gap: 4px; }
  .ask-b .lbl { display: flex; gap: 8px; align-items: baseline; font-size: 12px; font-weight: 500; color: var(--text-3); }
  .ask-b blockquote { margin: 0; padding: 0 0 0 12px; border-left: 2px solid var(--line-strong); font-size: 15px; font-weight: 500; line-height: 1.45; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text); }

</style>
