<script lang="ts">
  import WaitMatrix from "../components/WaitMatrix.svelte";
  import AskBody from "../components/AskBody.svelte";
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
  import { agentSelection } from "../lib/prefs.svelte";
  import { toast } from "../lib/toast";
  // The Whiteboard's API for a chat: live work on the board, and the board on this chat.
  import { chatHasLiveWork, focusChat } from "../whiteboard/state.svelte";
  import { active as activeScene, openPicker, reopenScene, scene, sceneName } from "../scene/state.svelte";
  import Markdown from "../components/Markdown.svelte";
  import Odometer from "../components/Odometer.svelte";
  import Status from "../components/Status.svelte";
  import { clock } from "../lib/format";
  import { app, txById, data, decideAll, go, openChat, openKey, stoppingOpen } from "../lib/store.svelte";
  import { session } from "../lib/sessions.svelte";
  // Joinery Remote: a phone's request that still holds the project (the hand-over offer).
  import { stopPhoneRequest, waitForPhone } from "../lib/remote.svelte";
  import { errorText, failureOf, oneLine } from "../lib/errors";
  import { showDetails } from "../lib/details.svelte";
  import type { Item } from "../lib/transcript";
  import { enter, expand, MS } from "../lib/motion";

  let scroller: HTMLDivElement | undefined = $state();

  const chat = $derived(app.chats.find((c) => c.id === app.chatId));
  /** This chat's work is live on the Whiteboard: a badge opens the board on it. */
  const onBoard = $derived(!!app.chatId && chatHasLiveWork(app.chatId));
  /** The open chat's record read again in place (a turn ended, a new chat's first one
   *  too): what is on screen stays until the record arrives, rather than the finished turn
   *  blinking out to a skeleton. The same chat is the same session (store `openKey`). */
  let shownAll: Item[] = [];
  /** The live items in `shownAll`: what comes live after them shows while it holds. */
  let shownLive: Item[] = [];
  let shownKey = "";
  const record = $derived.by((): { all: Item[]; holding: boolean } => {
    const now = [...data.items, ...app.live];
    const key = openKey();
    if (app.historyLoading && key === shownKey && shownAll.length) {
      // A message sent meanwhile (and what answers it) shows at once, after what is held.
      const since = app.live.filter((i) => !shownLive.includes(i));
      return { all: since.length ? [...shownAll, ...since] : shownAll, holding: true };
    }
    if (!app.historyLoading) {
      shownAll = now;
      shownLive = [...app.live];
      shownKey = key;
    }
    return { all: now, holding: false };
  });
  const all = $derived(record.all);
  /** This chat works on a scene: a .tscn in what was asked, its steps or its changes.
   *  Only then does the Scene viewer button show. */
  const touchesScene = $derived.by(() => {
    const SCENE = /\.tscn\b/;
    const seen = (i: Item): boolean =>
      i.kind === "user" ? SCENE.test(i.text)
      : i.kind === "steps" ? SCENE.test(JSON.stringify(i.steps))
      : i.kind === "helper" ? i.items.some(seen)
      : i.kind === "change" ? !!txById(i.id)?.files?.some((f) => SCENE.test(f.path))
      : false;
    return all.some(seen);
  });
  const showScene = $derived(!!app.project && !activeScene() && touchesScene);
  /** The chat's newest plan or to-do while it is under way: docked above the message box,
   *  so where the work stands stays in sight however far the chat scrolls. Done, stopped,
   *  or the chat no longer working on it, it goes back into its turn. */
  const docked = $derived.by(() => {
    const plan = all.findLast((i): i is Extract<Item, { kind: "todo" }> => i.kind === "todo");
    if (!plan?.steps.length) return undefined;
    if (plan.state === "waiting") return plan;
    const finished = plan.steps.every((s) => s.state === "done" || s.state === "skipped");
    const over = ["done", "dropped", "cancelled", "stopped"].includes(plan.state);
    return app.busy && !finished && !over ? plan : undefined;
  });
  /** The changes in this chat still waiting for the user, helpers' too. Each card has its
   *  own Accept and Discard; with more than one, Accept all stands above the message box.
   *  The same decisions as the Review window's (store `decide`, `decideAll`: one toast and
   *  one Undo for them all), so both places stay in step. */
  const waiting = $derived.by(() => {
    const ids: string[] = [];
    const walk = (list: Item[]) => {
      for (const i of list) {
        if (i.kind === "helper") walk(i.items);
        else if (i.kind === "change" && txById(i.id)?.state === "review" && !ids.includes(i.id)) ids.push(i.id);
      }
    };
    walk(all);
    return ids;
  });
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
  /** Journeyman is at work in this chat; Stop pressed, it isn't any more, even before the
   *  host has stopped the agent. */
  const working = $derived(app.busy && !stoppingOpen());
  /** The reply still being written: its newest line fades in under a mask. */
  const writing = $derived(working && all.at(-1)?.kind === "agent" ? all.at(-1) : undefined);
  /** The reply went quiet: the agent is thinking or working before its next words. Its
   *  last line stops fading as if mid-word, and the working dots come back under it,
   *  so a long think never looks like a stall. */
  let quiet = $state(false);
  const QUIET_MS = 1500;
  $effect(() => {
    const text = writing && writing.kind === "agent" ? writing.text : null;
    quiet = false;
    if (text === null) return;
    const t = setTimeout(() => (quiet = true), QUIET_MS);
    return () => clearTimeout(t);
  });
  const streaming = $derived(quiet ? undefined : writing);

  // ---------- staying at the latest message, and jumping back to it ----------
  /** Whether the chat follows its newest message: at the bottom, new words keep it in view;
   *  scrolled up, nothing moves and the jump button counts what arrives instead. */
  let atBottom = $state(true);
  /** Messages that arrived while scrolled up, not yet seen (the jump button's count). */
  let unread = $state(0);
  /** The transcript has scrolled under the chat's bar: a hairline separates them. */
  let scrolled = $state(false);
  /** Where the work is now, for the jump button while scrolled up: the newest step line,
   *  else that it's writing; with a plan that isn't docked, its step at work (n of total).
   *  A docked plan already says its step right below, so the button doesn't repeat it. */
  const atWork = $derived.by((): { line: string; n: number; of: number } | null => {
    if (!working) return null;
    const live = app.live;
    const plan = docked ? undefined : live.findLast((i) => i.kind === "todo");
    let line = "";
    for (let k = live.length - 1; k >= 0 && !line; k--) {
      const i = live[k];
      if (i.kind === "steps") line = (i.steps.findLast((x) => x.state === "running") ?? i.steps.at(-1))?.text ?? "";
      else if (i.kind === "helper") line = i.title;
      else if (i.kind === "agent") line = "Writing a reply";
      else if (i.kind === "user") break;
    }
    if (plan?.kind === "todo" && plan.steps.length) {
      const doing = plan.steps.findIndex((x) => x.state === "started");
      const done = plan.steps.filter((x) => x.state === "done" || x.state === "skipped").length;
      const n = doing >= 0 ? doing + 1 : Math.min(done + 1, plan.steps.length);
      return { line: (doing >= 0 ? plan.steps[doing].text : "") || line || "Working", n, of: plan.steps.length };
    }
    return { line: line || "Working", n: 0, of: 0 };
  });
  function countMessages(list: Item[]): number {
    return list.filter((i) => i.kind !== "user" && i.kind !== "steps").length;
  }
  /** Only what arrives live counts as new: a record read again (a turn ending) is the
   *  same messages, so the count holds until the user reaches them. */
  const liveCount = $derived(countMessages(app.live));
  let lastLive = 0;
  $effect(() => {
    const n = liveCount;
    untrack(() => {
      if (n > lastLive && !atBottom) unread += n - lastLive;
      lastLive = n;
    });
  });
  /** Reached the newest message: all seen. */
  function reached() {
    atBottom = true;
    unread = 0;
  }
  let lastTop = 0;
  /** A change being centred (its run number), or 0. */
  let centring = 0;
  /** A jump to the latest is on its way: scrolling meanwhile is its own. */
  let jumping = false;
  /** When the user last pressed in the transcript: what grows from a click (a block
   *  opening) stays where it opens rather than being scrolled to its end. */
  let pressed = 0;
  function onScroll() {
    if (!scroller) return;
    scrolled = scroller.scrollTop > 2;
    // A jump or a centring on its way: its own scrolling says nothing about where the user is.
    if (jumping || centring) return void (lastTop = scroller.scrollTop);
    const gap = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
    const up = scroller.scrollTop < lastTop - 1;
    lastTop = scroller.scrollTop;
    // Any move up leaves the bottom at once, so streaming words never pull the reader back
    // down. The view pinned to the end as the record shrinks (gap 0) still follows.
    if (up && gap > 4) atBottom = false;
    else if (!up && gap < 48) reached();
  }
  /** Scroll smoothly to the newest message. */
  function jumpLatest(): boolean {
    if (!scroller || app.view !== "chat") return false;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches || document.documentElement.hasAttribute("data-reduce-motion");
    scroller.scrollTo({ top: scroller.scrollHeight, behavior: reduce ? "auto" : "smooth" });
    reached();
    // Turns drawn on the way in take their real height (content-visibility): follow the
    // bottom until it holds still for a few frames.
    jumping = true;
    let frames = 0;
    let still = 0;
    let last = -1;
    const follow = () => {
      // The user took the wheel on the way: the jump stops where they are.
      if (!jumping) return;
      if (!scroller) return void (jumping = false);
      const h = scroller.scrollHeight;
      const left = h - scroller.scrollTop - scroller.clientHeight;
      still = h === last && left <= 2 ? still + 1 : 0;
      last = h;
      if (still >= 3 || frames++ > 120) {
        jumping = false;
        lastTop = scroller.scrollTop;
        reached();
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
  /** A new request in this chat (sent here, from the phone, or the next one queued): the
   *  chat goes to it and follows the answer from there. */
  const liveAsks = $derived(app.live.filter((i) => i.kind === "user").length);
  let lastAsks = 0;
  $effect(() => {
    const n = liveAsks;
    untrack(() => {
      const more = n > lastAsks;
      lastAsks = n;
      if (!more || !scroller || app.revealCard) return;
      // A change still being centred gives way to the new request.
      centring = 0;
      reached();
      requestAnimationFrame(() => {
        if (!scroller || !atBottom) return;
        scroller.scrollTop = scroller.scrollHeight;
        lastTop = scroller.scrollTop;
      });
    });
  });
  // Another chat opens at its latest message, nothing new in it yet.
  $effect(() => {
    void app.chatId;
    untrack(() => {
      reached();
      lastLive = liveCount;
      lastAsks = liveAsks;
    });
    centring = 0;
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
      if (scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight < 48) reached();
      else atBottom = false;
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
        // Whether it follows is read now, not when the words came: a scroll up by the
        // user in between (the wheel, Find, Page Up) has the last say.
        if (atBottom) {
          scroller.scrollTop = scroller.scrollHeight;
          lastTop = scroller.scrollTop;
        }
        settled = true;
      }
    };
    requestAnimationFrame(place);
  });

  // Whatever changes size while following (words streaming in, a plan ticking on, the
  // message box growing, the plan docked above it) keeps the newest line in view. Pinned
  // before the frame is painted, so the text never hops. Something the user just opened
  // by a click stays where it opens.
  $effect(() => {
    const el = readEl;
    const box = scroller;
    if (!el || !box) return;
    let top = box.offsetTop;
    const ro = new ResizeObserver((entries) => {
      // The chat's bar coming or going (a scene in the work, the Whiteboard, Find) moves the
      // transcript's top edge. Scrolled up, the lines being read stay where they are.
      const edge = box.offsetTop;
      const moved = edge - top;
      top = edge;
      if (moved && !atBottom && !jumping && !centring) {
        box.scrollTop += moved;
        lastTop = box.scrollTop;
        return;
      }
      if (!atBottom || jumping || centring || app.revealCard) return;
      const grew = entries.some((e) => e.target === el);
      if (grew && performance.now() - pressed < 900) return;
      if (box.scrollHeight - box.scrollTop - box.clientHeight > 0.5) {
        box.scrollTop = box.scrollHeight;
        lastTop = box.scrollTop;
      }
    });
    ro.observe(el);
    ro.observe(box);
    const press = () => (pressed = performance.now());
    // Scrolling up by hand during a jump to the latest calls the jump off.
    const wheel = (e: WheelEvent) => {
      if (jumping && e.deltaY < 0) {
        jumping = false;
        box.scrollTo({ top: box.scrollTop });
      }
    };
    box.addEventListener("pointerdown", press, { passive: true });
    box.addEventListener("wheel", wheel, { passive: true });
    return () => {
      ro.disconnect();
      box.removeEventListener("pointerdown", press);
      box.removeEventListener("wheel", wheel);
    };
  });

  /** Go or Cancel on a to-do waiting for Go. */
  async function todoGo(id: string, go: boolean) {
    try {
      await todoDecide(id, go, agentSelection(app.agent, app.project?.path ?? ""));
    } catch (e) {
      toast.failure(go ? "Couldn't start the to-do" : "Couldn't cancel the to-do", e);
    }
  }
</script>

<!-- The chat's name is in the sidebar. A slim bar at the top holds the chat's own views and
     Find, only while there is one of them; the messages scroll below it, never under it. -->
<div class="chat-wrap">
<!-- The view's heading, for assistive tech and find-by-heading; it isn't drawn. -->
<h1 class="sr-only chat-title">{chat?.title ?? "New chat"}</h1>
{#if showScene || onBoard || ui.find}
  <div class="chat-head" class:lined={scrolled} transition:expand={{ duration: MS.medium }}>
    {#if showScene || onBoard}
      <div class="views" role="toolbar" aria-label="This chat's views">
        {#if showScene}
          <button
            type="button"
            class="btn ghost sm tb"
            aria-label="Scene viewer"
            title={scene.lastClosed ? `Open Scene viewer (${sceneName(scene.lastClosed)})` : "Open Scene viewer"}
            onclick={() => (scene.lastClosed ? void reopenScene() : openPicker())}
            data-testid="scene-reopen"
          >
            <Icon name="panelLeft" cls="sm" /><span>Scene</span>
          </button>
        {/if}
        {#if onBoard}
          <button type="button" class="btn ghost sm tb on-board" aria-label="On the Whiteboard" title="This chat's work is live on the Whiteboard" onclick={() => focusChat(app.chatId)}>
            <span class="tb-ico"><Icon name="whiteboard" cls="sm" /><span class="live-dot" aria-hidden="true"></span></span><span>Whiteboard</span>
          </button>
        {/if}
      </div>
    {/if}
    {#if ui.find}<div class="find-at"><FindBar root={scroller} /></div>{/if}
  </div>
{/if}

<div class="scroll" bind:this={scroller} onscroll={onScroll} data-settled={settled || undefined}>
  <div class="read" class:fill={!items.length && !app.historyLoading} bind:this={readEl}>
    {#if app.historyLoading && !record.holding}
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
          <header class="ask-b"><span class="lbl">You asked{#if t.at}<time>{clock(t.at)}</time>{/if}</span><AskBody text={t.ask.text} /></header>
        {/if}
        {#each t.items as item, j (j)}{@render entry(item)}{/each}
      </section>
    {/each}
    {#if gated?.gate}<div class="block"><ArtGateCard gate={gated.gate} dismiss={() => dropHeld(gated)} /></div>
    {:else if asksLook}<div class="block"><ArtGateCard gate={{ text: "", message: "", look: {} }} dismiss={() => (putDown.look = lastAsk)} /></div>{/if}
    {#if asksOrigin}<div class="block"><OriginCard dismiss={() => (putDown.origin = lastAsk)} /></div>{/if}
    {#if stopTarget}<div class="block"><GenerationStopCard target={stopTarget} /></div>{/if}
    {#if working && (app.live.at(-1)?.kind !== "agent" || quiet)}
      <div class="reply"><span class="typing"><WaitMatrix label="Journeyman is working" /></span></div>
    {/if}
    {#if app.error}<p class="err">{errLine}{#if errFailure}<button class="link" onclick={() => showDetails(errLine, errFailure!)}>Details</button>{/if}</p>{/if}
  </div>
</div>

{#if !atBottom && items.length}
  <!-- Scrolled up: the button says how many messages came since ("3 new") and, while it
       works, where the work is (the plan's step, else the step at work), so the user keeps
       track without scrolling down. -->
  <button type="button" class="jump" class:at-work={!!atWork} class:has-new={unread > 0} aria-label={`${unread ? `Jump to latest, ${unread} new` : "Jump to latest"}${atWork ? `. Now: ${atWork.line}` : ""}`} title="Jump to the latest (⌘↓)" onclick={jumpLatest}>
    {#if atWork}
      <WaitMatrix cols={3} rows={3} dot={3} />
      {#if atWork.of}<span class="jump-of num">{atWork.n}/{atWork.of}</span>{/if}
      <span class="jump-step" data-testid="jump-step">{atWork.line}</span>
    {/if}
    {#if unread}<span class="jump-n" data-testid="jump-new"><Odometer value={Math.min(unread, 99)} />{unread > 99 ? "+" : ""} new</span>{/if}
    <Icon name="arrowDown" cls="sm" />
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
    <!-- The one under way is docked above the message box (below). -->
    {#if item !== docked}<div class="block"><TodoList steps={item.steps} phase={item.state} source={item.source} ongo={item.source === "joinery" ? () => void todoGo(item.id, true) : undefined} oncancel={item.source === "joinery" ? () => void todoGo(item.id, false) : undefined} /></div>{/if}
  {:else if item.kind === "helper"}
    <!-- A helper's changes stand in the turn after it, not folded away inside: each can be
         accepted or discarded where it shows. -->
    {@const made = item.items.filter((i) => i.kind === "change")}
    <div class="block"><Helper title={item.title} phase={item.state} started={item.started} ended={item.ended} count={item.items.length - made.length}>{#each item.items as sub, k (k)}{#if sub.kind !== "change"}{@render entry(sub)}{/if}{/each}</Helper></div>
    {#each made as sub, k (k)}{@render entry(sub)}{/each}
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

<!-- Docked above the message box, wherever the transcript is scrolled: the plan under way,
     and Accept all while more than one change waits. -->
{#if docked || waiting.length > 1}
  <div class="docks" transition:expand={{ duration: MS.medium }}>
    {#if docked}
      <div class="plan-dock" data-testid="plan-dock" transition:expand={{ duration: MS.medium }}>
        <TodoList docked steps={docked.steps} phase={docked.state} source={docked.source} ongo={docked.source === "joinery" ? () => void todoGo(docked.id, true) : undefined} oncancel={docked.source === "joinery" ? () => void todoGo(docked.id, false) : undefined} />
      </div>
    {/if}
    {#if waiting.length > 1}
      <div class="waiting" role="group" aria-label="Changes waiting for you" data-testid="changes-dock" transition:expand={{ duration: MS.medium }}>
        <Status status="pending" />
        <span class="w-t"><Odometer value={waiting.length} /> changes wait for you</span>
        <button type="button" class="btn ghost sm" onclick={() => go("review")}>Review</button>
        <button type="button" class="btn primary sm" title="Accept all {waiting.length} changes waiting in this chat" onclick={() => decideAll(true, waiting)}><Icon name="check" cls="sm" />Accept all</button>
      </div>
    {/if}
  </div>
{/if}

<Composer placeholder={app.chatId ? "Reply to Journeyman…" : "What should Journeyman make or change?"} />

<style>
  /* The transcript's own box: the chat's bar above it, the jump button floating on it. */
  .chat-wrap { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; }
  .chat-wrap > .scroll { flex: 1; min-height: 0; }
  /* The chat's bar: one quiet row above the messages, its views at the left and Find at the
     right. A hairline shows once the transcript has scrolled under it. */
  .chat-head { flex: none; display: flex; align-items: center; gap: 8px; height: 36px; padding: 0 12px; border-bottom: 1px solid transparent; transition: border-color var(--t-fast); user-select: none; -webkit-user-select: none; }
  .chat-head.lined { border-bottom-color: var(--line); }
  .views { display: flex; align-items: center; gap: 2px; min-width: 0; }
  .views .tb { gap: 6px; color: var(--text-2); }
  .views .tb:hover { color: var(--text); }
  .find-at { margin-left: auto; display: flex; }
  .tb-ico { position: relative; display: inline-flex; }
  .tb-ico .live-dot { position: absolute; top: -2px; right: -3px; box-shadow: 0 0 0 2px var(--bg); }
  /* Docked above the message box, the reading column's width: the plan under way, then the
     changes waiting for you. */
  .docks { flex: none; width: 100%; max-width: 720px; margin: 0 auto; padding: 6px 24px 0; display: flex; flex-direction: column; gap: 6px; }
  .waiting { display: flex; align-items: center; gap: 8px; height: 34px; padding: 0 5px 0 10px; border: 1px solid color-mix(in srgb, var(--pending) 45%, var(--line)); border-radius: var(--r-md); background: var(--bg-raised); box-shadow: var(--shadow-sm); font-size: 13px; color: var(--text-2); user-select: none; -webkit-user-select: none; }
  .waiting :global(.st) { flex: none; color: var(--pending-text); }
  .w-t { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .waiting .btn { flex: none; }
  .live-dot { width: 6px; height: 6px; border-radius: var(--r-full); background: var(--making); animation: live-pulse 1.6s var(--ease-io) infinite; }
  @keyframes live-pulse { 0%, 100% { opacity: 1; } 50% { opacity: .35; } }
  /* Jump to the latest message: floats above the composer while scrolled up. */
  .jump { position: absolute; left: 50%; bottom: 12px; translate: -50% 0; z-index: 5; display: inline-flex; align-items: center; gap: 6px; height: 32px; min-width: 32px; padding: 0 9px; justify-content: center; border-radius: var(--r-full); border: 1px solid var(--line-strong); background: var(--bg-raised); box-shadow: var(--shadow-md); color: var(--text); animation: rise var(--t-med) var(--ease-out); transition: background var(--t-fast), transform var(--t-fast); }
  /* The hover tint is see-through: it lies over the solid face, so the chat never shows through. */
  .jump:hover { background: linear-gradient(var(--bg-hover), var(--bg-hover)), var(--bg-raised); }
  .jump.at-work { gap: 8px; padding: 0 10px 0 12px; max-width: min(460px, calc(100% - 48px)); font-size: 12.5px; }
  .jump-of { color: var(--text-3); font-size: 11.5px; flex: none; }
  .jump-step { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text-2); }
  .jump:active { transform: scale(var(--press-icon)); }
  /* "3 new": the messages since the user scrolled up, rolling as more arrive. */
  .jump.has-new { padding: 0 9px 0 4px; }
  .jump.has-new.at-work { padding-left: 12px; }
  .jump-n { flex: none; display: inline-flex; align-items: center; gap: 3px; height: 22px; padding: 0 8px; border-radius: var(--r-full); background: var(--accent); color: var(--on-accent); font-size: 12px; font-weight: 600; white-space: nowrap; }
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
  .typing { display: inline-flex; padding-top: 6px; }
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
  .ask-b { display: flex; flex-direction: column; gap: 6px; }
  .ask-b .lbl { display: flex; gap: 8px; align-items: baseline; font-size: 12px; font-weight: 500; color: var(--text-3); }

</style>
