<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import DotMatrix from "./DotMatrix.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import { greeting } from "../lib/greeting";
  import { app } from "../lib/store.svelte";
  import { ideas, listenForIdeas, loadIdeas, moreIdeas, page, pool, PAGE, type Idea } from "../lib/ideas.svelte";

  /** The empty chat: a greeting with a small saw at work in the middle, and four ideas
   *  (two by two) right above the composer. An idea only writes in the message box.
   *
   *  Nothing moves once it is drawn: the ideas have their size from the first frame (four
   *  equal slots, two lines each, placeholders the same size as the chips), the ideas
   *  shown stay put while later sources arrive (they come with More ideas), and the
   *  chips fade and rise in place, staggered, on transform and opacity only. */
  const hello = $derived(greeting(new Date(), app.project?.name ?? ""));
  /** The first read: placeholders, so the row doesn't change as the brief's ideas arrive. */
  const waiting = $derived(!ideas.loaded);
  /** The ideas on show: taken once they are read, and again only for More ideas. */
  let shown = $state<Idea[]>([]);
  let shownAt = $state(-1);
  $effect(() => {
    const offset = ideas.offset;
    if (waiting || (shownAt === offset && shown.length)) return;
    shown = page(pool(), offset, PAGE);
    shownAt = offset;
  });

  listenForIdeas();
  $effect(() => {
    void app.project?.path;
    void loadIdeas();
  });

  /** Write the idea in the message box and put the cursor at its end. Nothing is sent. */
  async function choose(idea: Idea) {
    app.draft = idea.prompt;
    await tick();
    const box = document.querySelector<HTMLTextAreaElement>('main textarea[aria-label="Message"]');
    if (!box) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    box.dispatchEvent(new Event("input", { bubbles: true }));
  }
</script>

<div class="hello">
  <DotMatrix />
  <h2>{hello}</h2>
</div>

<section class="ideas" aria-label="Ideas" aria-busy={waiting || !shown.length}>
  <div class="list" role={waiting ? "status" : undefined} aria-label={waiting ? "Finding ideas…" : undefined}>
    {#if waiting || !shown.length}
      {#each [64, 48, 72, 56] as w, i (i)}<span class="idea ph"><span class="skel" style:width="{w}%"></span></span>{/each}
    {:else}
      {#key shownAt}
        {#each shown as idea, i (idea.source + idea.text)}
          <button type="button" class="idea" data-source={idea.source} title={idea.prompt} style:--i={i} onclick={() => choose(idea)}>
            <ToolGlyph tool={idea.tool} />
            <span class="tx">{idea.text}</span>
          </button>
        {/each}
        {#each Array(Math.max(0, PAGE - shown.length)) as _, i (i)}<span class="idea gap" aria-hidden="true"></span>{/each}
      {/key}
    {/if}
  </div>
  <div class="foot">
    <button type="button" class="more" disabled={waiting} onclick={() => moreIdeas(PAGE)}><Icon name="refresh" cls="sm" />More ideas</button>
  </div>
</section>

<style>
  /* The greeting sits in the middle of the empty column; the ideas at its foot. */
  .hello { margin: auto 0; display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; }
  .hello h2 { margin: 0; font-size: 15px; font-weight: 500; line-height: 1.4; color: var(--text); }

  .ideas { margin-top: 24px; display: flex; flex-direction: column; gap: 6px; }
  /* Four equal slots, two by two, each as tall as two lines of text, from the first frame:
     wide enough that an idea reads whole. */
  .list { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 8px; }
  .idea { height: 52px; min-width: 0; display: flex; align-items: center; gap: 8px; padding: 0 12px 0 10px; border: 1px solid var(--line); border-radius: var(--r-lg); background: var(--bg-raised); color: var(--text-2); font-size: 13px; line-height: 1.35; text-align: left; transition: background var(--t-fast) var(--ease-out), color var(--t-fast), border-color var(--t-fast), transform var(--t-fast) var(--ease-out); }
  .idea:hover { color: var(--text); background: var(--bg-hover); border-color: var(--line-strong); }
  .idea:active { transform: scale(var(--press)); }
  .idea :global(.tool-glyph) { flex: none; }
  /* Readable: up to two lines, then an ellipsis. */
  .idea .tx { min-width: 0; overflow: hidden; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; line-clamp: 2; overflow-wrap: anywhere; }
  /* Staggered in place: opacity and a small rise only, so nothing around them moves. */
  .list > button.idea { animation: chip-in var(--t-slow) var(--ease-out) both; animation-delay: calc(var(--i, 0) * 45ms); }
  @keyframes chip-in { from { opacity: 0; transform: translateY(6px); } }
  .idea.ph { pointer-events: none; }
  .idea.ph .skel { height: 10px; flex: 1; }
  .idea.gap { visibility: hidden; }
  .foot { display: flex; justify-content: flex-end; height: 24px; }
  .more { display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px; border-radius: var(--r-sm); color: var(--text-3); font-size: 12px; white-space: nowrap; transition: background var(--t-fast), color var(--t-fast); }
  .more:hover:not(:disabled) { color: var(--text); background: var(--bg-hover); }
  .more:disabled { opacity: .5; }
</style>
