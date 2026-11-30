<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Steps from "../components/Steps.svelte";
  import ChangeCard from "../components/ChangeCard.svelte";
  import Composer from "../components/Composer.svelte";
  import FindBar from "../components/FindBar.svelte";
  import NewChatIdeas from "../components/NewChatIdeas.svelte";
  import OpenInGodot from "../components/OpenInGodot.svelte";
  import { needsEditor } from "../lib/godot.svelte";
  import { ui } from "../lib/shortcuts.svelte";
  import { clock, markdown } from "../lib/format";
  import { app, txById, data, openChat } from "../lib/store.svelte";
  import { errorText, failureOf, oneLine } from "../lib/errors";
  import { showDetails } from "../lib/details.svelte";
  import type { Item } from "../lib/transcript";
  import { enter } from "../lib/motion";

  let scroller: HTMLDivElement | undefined = $state();

  const chat = $derived(app.chats.find((c) => c.id === app.chatId));
  const all = $derived<Item[]>([...data.items, ...app.live]);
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

  let placing = 0;
  // Opening a chat shows its latest change; new words in a turn keep the bottom in view.
  $effect(() => {
    void items.length;
    void (items.at(-1) as { text?: string } | undefined)?.text;
    let tries = 0;
    const run = ++placing;
    const place = () => {
      // A newer run took over (more items, or the card was placed): this one stops.
      if (!scroller || run !== placing) return;
      const card = app.revealCard && scroller.querySelector<HTMLElement>(`[data-card="${app.revealCard}"]`);
      if (card) {
        app.revealCard = "";
        card.scrollIntoView({ block: "center" });
      } else if (app.revealCard && tries++ < 30) requestAnimationFrame(place);
      else scroller.scrollTop = scroller.scrollHeight;
    };
    requestAnimationFrame(place);
  });
</script>

<div class="bar">
  <h1>{chat?.title ?? "New chat"}</h1>
  <span class="sp"></span>
  {#if ui.find}<FindBar root={scroller} />{/if}
</div>

<div class="scroll" bind:this={scroller}>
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
        {#each t.items as item, j (j)}
          {#if item.kind === "agent"}
            <div class="reply" class:streaming={item === streaming}>
              <div class="prose">{@html markdown(item.text)}</div>
              {#if needsEditor(item.text) && item !== streaming}<OpenInGodot variant="inline" />{/if}
            </div>
          {:else if item.kind === "steps"}
            <div class="block si"><Steps tool={item.tool} steps={item.steps} /></div>
          {:else if item.kind === "change"}
            <div class="block"><ChangeCard tx={txById(item.id)} fallback={item.summary} /></div>
          {:else if item.kind !== "user"}
            <div class="block notice {item.level}"><Icon name={item.level === "info" ? "info" : "warn"} cls="sm" /><span>{item.text}</span></div>
            {#if needsEditor(item.text)}<div class="block"><OpenInGodot variant="inline" /></div>{/if}
          {/if}
        {/each}
      </section>
    {/each}
    {#if app.busy && app.live.at(-1)?.kind !== "agent"}
      <div class="reply"><span class="typing" aria-label="Journeyman is working"><i></i><i></i><i></i></span></div>
    {/if}
    {#if app.error}<p class="err">{errLine}{#if errFailure}<button class="link" onclick={() => showDetails(errLine, errFailure!)}>Details</button>{/if}</p>{/if}
  </div>
</div>

<Composer placeholder={app.chatId ? "Reply to Journeyman…" : "What should Journeyman make or change?"} />

<style>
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
  .turn:last-of-type .reply .prose { mask-image: linear-gradient(to bottom, #000 calc(100% - var(--reveal)), transparent); transition: --reveal var(--t-slow) var(--ease-out); }
  .reply.streaming .prose { --reveal: 1.4em; }
  .turn { display: flex; flex-direction: column; gap: 12px; content-visibility: auto; contain-intrinsic-size: auto 160px; }
  .reply { position: relative; font-size: 14px; line-height: 1.55; overflow-wrap: anywhere; }
  .block { display: flex; flex-direction: column; gap: 8px; }
  .block.si + .block.si { margin-top: -4px; }
  time { color: var(--text-3); font-size: 12px; font-weight: 400; font-variant-numeric: tabular-nums; }
  .notice { flex-direction: row; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--text-2); white-space: pre-wrap; }
  .notice.warn, .notice.refuse { color: var(--pending-text); }
  .notice :global(.ico) { margin-top: 4px; }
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
