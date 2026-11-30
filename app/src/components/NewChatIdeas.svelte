<script lang="ts">
  import { tick } from "svelte";
  import Icon from "./Icon.svelte";
  import SawAscii from "./SawAscii.svelte";
  import ToolGlyph from "./ToolGlyph.svelte";
  import { greeting } from "../lib/greeting";
  import { app } from "../lib/store.svelte";
  import { ideas, listenForIdeas, loadIdeas, moreIdeas, page, pool, PAGE, type Idea } from "../lib/ideas.svelte";

  /** The empty chat: a greeting with a small saw at work in the middle, and one line of
   *  ideas right above the composer. An idea only writes in the message box. */
  const hello = $derived(greeting(new Date(), app.project?.name ?? ""));
  const shown = $derived(page(pool(), ideas.offset, PAGE));
  /** Ideas that start with the same words ("Write the brief's …") would cut down to the same
   *  chip on a narrow line: after the first of them, a chip shows only where it differs. */
  const labels = $derived.by(() => {
    const words = shown.map((i) => i.text.split(" "));
    return shown.map((idea, n) => {
      let k = 0;
      for (let m = 0; m < n; m++) {
        let c = 0;
        while (c < words[n].length - 1 && words[n][c] === words[m][c]) c++;
        k = Math.max(k, c);
      }
      return k >= 2 ? `…${words[n].slice(k).join(" ")}` : idea.text;
    });
  });
  /** The first read: placeholders, so the line doesn't reorder as the brief's ideas arrive. */
  const waiting = $derived(ideas.loading && !ideas.loaded);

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
  <SawAscii />
  <h2>{hello}</h2>
</div>

<section class="ideas" aria-label="Ideas" aria-busy={waiting}>
  {#if waiting}
    <div class="list" role="status" aria-label="Finding ideas…">
      {#each [64, 48, 72, 56] as w, i (i)}<span class="idea ph"><span class="skel" style:width="{w}%"></span></span>{/each}
    </div>
  {:else}
    {#key ideas.offset}
      <div class="list">
        {#each shown as idea, i (idea.source + idea.text)}
          <button type="button" class="idea" data-source={idea.source} title={idea.prompt} style:--i={i} onclick={() => choose(idea)}>
            <ToolGlyph tool={idea.tool} />
            <span class="tx">{labels[i]}</span>
          </button>
        {/each}
        <button type="button" class="more" onclick={() => moreIdeas(PAGE)}><Icon name="refresh" cls="sm" />More ideas</button>
      </div>
    {/key}
  {/if}
</section>

<style>
  /* The greeting sits in the middle of the empty column; the ideas at its foot. */
  .hello { margin: auto 0; display: flex; flex-direction: column; align-items: center; gap: 12px; text-align: center; }
  .hello h2 { margin: 0; font-size: 15px; font-weight: 500; line-height: 1.4; color: var(--text); }

  .ideas { margin-top: 24px; }
  .list { display: flex; align-items: center; gap: 8px; flex-wrap: nowrap; overflow: hidden; }
  /* Equal shares of the line, each no wider than its words: every chip stays readable. */
  .idea { flex: 1 1 0; max-width: max-content; min-width: 0; display: flex; align-items: center; gap: 6px; height: 28px; padding: 0 10px 0 6px; border: 1px solid var(--line); border-radius: var(--r-full); background: var(--bg-raised); color: var(--text-2); font-size: 13px; transition: background var(--t-fast) var(--ease-out), color var(--t-fast), border-color var(--t-fast), transform var(--t-fast) var(--ease-out); }
  .idea:hover { color: var(--text); background: var(--bg-hover); border-color: var(--line-strong); }
  .idea:active { transform: scale(var(--press)); }
  .idea :global(.tool-glyph) { flex: none; }
  .idea .tx { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .list > .idea { animation: rise var(--t-slow) var(--ease-out) both; animation-delay: calc(var(--i, 0) * 30ms); }
  .idea.ph { pointer-events: none; width: 22%; }
  .idea.ph .skel { height: 10px; flex: 1; }
  .more { flex: none; margin-left: auto; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 8px; border-radius: var(--r-sm); color: var(--text-3); font-size: 12px; white-space: nowrap; transition: background var(--t-fast), color var(--t-fast); }
  .more:hover { color: var(--text); background: var(--bg-hover); }
</style>
