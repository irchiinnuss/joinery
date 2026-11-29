<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Status from "../components/Status.svelte";
  import Steps from "../components/Steps.svelte";
  import ChangeCard from "../components/ChangeCard.svelte";
  import Composer from "../components/Composer.svelte";
  import { clock, markdown } from "../lib/format";
  import { app, go, pendingInChat, txById, data } from "../lib/store.svelte";
  import type { Item } from "../lib/transcript";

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
  const pending = $derived(app.chatId ? pendingInChat(app.chatId) : 0);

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
  {#if pending}<button class="pend-chip" onclick={() => go("review")}><Status status="pending" />{pending} to review</button>{/if}
</div>

<div class="scroll" bind:this={scroller}>
  <div class="read">
    {#if app.historyLoading}
      <p class="t3">Loading the chat…</p>
    {:else if !items.length}
      <div class="empty">
        <Icon name="chat" />
        <h4>{app.chatId ? "This chat is empty" : "A new chat"}</h4>
        <p>Say what to make or change. Journeyman does it in the tool that owns it, and you accept or discard the result.</p>
      </div>
    {/if}
    {#if hidden}<button class="btn ghost sm earlier" onclick={() => (shown += WINDOW * 2)}>Show earlier messages ({hidden})</button>{/if}
    {#each items as item, i (hidden + i)}
      {#if item.kind === "user"}
        <div class="msg me"><span class="av me" aria-hidden="true">Y</span><div class="body"><div class="who">You {#if item.at}<time>{clock(item.at)}</time>{/if}</div><div class="bubble">{item.text}</div></div></div>
      {:else if item.kind === "agent"}
        <div class="msg"><span class="av jm" aria-hidden="true">J</span><div class="body"><div class="who">Journeyman {#if item.at}<time>{clock(item.at)}</time>{/if}</div><div class="prose">{@html markdown(item.text)}</div></div></div>
      {:else if item.kind === "steps"}
        <div class="indent si"><Steps tool={item.tool} steps={item.steps} /></div>
      {:else if item.kind === "change"}
        <div class="indent"><ChangeCard tx={txById(item.id)} fallback={item.summary} /></div>
      {:else}
        <div class="indent notice {item.level}"><Icon name={item.level === "info" ? "sparkle" : "warn"} cls="sm" /><span>{item.text}</span></div>
      {/if}
    {/each}
    {#if app.busy && app.live.at(-1)?.kind !== "agent"}
      <div class="msg"><span class="av jm">J</span><div class="body"><div class="who">Journeyman</div><span class="typing"><i></i><i></i><i></i></span></div></div>
    {/if}
    {#if app.error}<p class="err">{app.error}</p>{/if}
  </div>
</div>

<Composer placeholder={app.view === "godot" ? "Say what to change in the scene…" : app.chatId ? "Reply to Journeyman…" : "What should Journeyman make or change?"} />

<style>
  .read { max-width: 720px; margin: 0 auto; padding: 24px 24px 12px; display: flex; flex-direction: column; gap: 16px; }
  .msg { display: flex; gap: 12px; font-size: 13.5px; line-height: 1.55; content-visibility: auto; contain-intrinsic-size: auto 60px; }
  .indent { content-visibility: auto; contain-intrinsic-size: auto 40px; }
  .earlier { align-self: center; }
  .msg .av { margin-top: 1px; }
  .who { font-weight: 600; font-size: 13px; margin-bottom: 2px; display: flex; gap: 8px; align-items: baseline; }
  .who time { color: var(--text-3); font-weight: 400; font-size: 12px; }
  .body { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .me .bubble { display: inline-block; background: var(--bg-raised); border: 1px solid var(--line); border-radius: var(--r-xl); padding: 8px 12px; white-space: pre-wrap; }
  .indent { margin-left: 36px; display: flex; flex-direction: column; gap: 8px; }
  .indent.si + .indent.si { margin-top: -8px; }
  .notice { flex-direction: row; align-items: flex-start; gap: 8px; font-size: 13px; color: var(--text-2); white-space: pre-wrap; }
  .notice.warn, .notice.refuse { color: var(--pending-text); }
  .notice :global(.ico) { margin-top: 3px; }
  .typing { display: inline-flex; gap: 3px; padding-top: 8px; }
  .typing i { width: 5px; height: 5px; border-radius: var(--r-full); background: var(--text-3); animation: blink 1.2s var(--ease-io) infinite; }
  .typing i:nth-child(2) { animation-delay: .15s; } .typing i:nth-child(3) { animation-delay: .3s; }
  @keyframes blink { 0%, 80%, 100% { opacity: .25; } 40% { opacity: 1; } }
  .err { color: var(--bad-text); white-space: pre-wrap; font-size: 12.5px; }
</style>
