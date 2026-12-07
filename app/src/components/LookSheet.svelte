<script lang="ts">
  import Icon from "./Icon.svelte";
  import Markdown from "./Markdown.svelte";
  import { approveLook, closeLook, look } from "../lib/look.svelte";
  import { fileUrl } from "../lib/api";
  import { app, send } from "../lib/store.svelte";
  import { fadeOut, popOut } from "../lib/motion";

  /** The look (art/bible.md) as the user approves it: its palette, its reference board,
   *  what is still to fill, the text itself, and one "Approve look" (lib/look.svelte.ts). */
  const r = $derived(look.review);
  const palette = $derived((r?.palette ?? []).filter((p) => p.hex));
  const refs = $derived((r?.references ?? []).filter((x) => x.file || x.reference));
  const open = $derived((r?.gaps ?? []).filter((g) => g.required));
  // The bible's notes for whoever edits it are HTML comments: not part of the look.
  const body = $derived((r?.text ?? "").replace(/<!--[\s\S]*?-->\s*/g, "").trim());
  const project = $derived(app.project?.path ?? "");
  /** Why it waits, in the user's words. */
  const reason = $derived.by(() => {
    if (!r || r.approved) return "";
    switch (r.reason) {
      case "never": return "Not approved yet: asset work waits until you approve it.";
      case "change": return `Journeyman's change edits the look${r.summary ? ` (“${r.summary}”)` : ""}: approving keeps the change and lets asset work go on with it.`;
      case "teammate": return `${r.by_teammate || "A teammate"} changed it: it needs your own approval.`;
      case "edited": return `Edited since you approved it${r.approved_by ? ` (approved by ${r.approved_by}${r.approved_from ? ` from ${r.approved_from}` : ""})` : ""}: the new version needs your approval.`;
      default: return "Waiting for your approval.";
    }
  });
  const diff = $derived(r && !r.approved && r.diff?.known && r.diff.lines?.length ? r.diff : null);
  const approveLabel = $derived(r?.keep ? "Approve and keep" : open.length ? "Approve with open sections" : "Approve look");

  function finish() {
    const names = open.map((g) => g.heading || g.section).join(", ");
    closeLook();
    void send(`Fill in the open sections of the look (art/bible.md): ${names}. Ask me what you need to know.`);
  }
</script>

<div class="dialog-scrim" role="presentation" out:fadeOut|global onmousedown={(e) => { if (e.target === e.currentTarget) closeLook(); }}>
  <div class="dialog sheet" role="dialog" aria-label="The look" out:popOut|global>
    <header>
      <div class="title">
        <h2>The look</h2>
        {#if r}
          <span class="state" class:ok={r.approved}>{r.approved ? `Approved${r.approved_on ? ` · ${r.approved_on}` : ""}` : "Waiting for your approval"}</span>
        {/if}
      </div>
      <button class="icon-btn" aria-label="Close" onclick={closeLook}><Icon name="x" /></button>
    </header>

    <div class="body">
      {#if look.loading && !r}
        <div class="skel-block" aria-label="Loading the look"><span class="skel"></span><span class="skel"></span><span class="skel short"></span></div>
      {:else if r}
        {#if reason}<p class="why">{reason}</p>{/if}
        {#if diff}
          <section aria-label="Changes">
            <h3>What changed <span class="t3 num">+{diff.added} −{diff.removed}</span></h3>
            <ul class="diff mono" aria-label="What changed">
              {#each diff.lines as [op, line], i (i)}
                <li class={op === "+" ? "add" : op === "-" ? "del" : op === "@" ? "gap" : ""}><span class="op" aria-hidden="true">{op === "@" ? "…" : op}</span>{op === "@" ? "" : line}{#if op === "+"}<span class="sr">added</span>{:else if op === "-"}<span class="sr">removed</span>{/if}</li>
              {/each}
            </ul>
            {#if diff.cut}<p class="t3">Only part of the change is shown; the whole look is below.</p>{/if}
          </section>
        {/if}
        {#if palette.length}
          <section aria-label="Palette">
            <div class="palette">
              {#each palette as p, i (i)}
                <div class="sw" title={p.use || p.role}>
                  <span class="chip" style:background={p.hex}></span>
                  <span class="role">{p.role}</span>
                  <span class="hex num">{p.hex}</span>
                </div>
              {/each}
            </div>
          </section>
        {/if}
        {#if refs.length}
          <section aria-label="Reference board">
            <div class="refs">
              {#each refs as x, i (x.id || i)}
                <figure>
                  {#if x.file && project}<img src={fileUrl(project, x.file)} alt={x.reference || x.file} loading="lazy" />{:else}<div class="noimg"><Icon name="image" /></div>{/if}
                  <figcaption>{x.reference || x.file}</figcaption>
                </figure>
              {/each}
            </div>
          </section>
        {/if}
        {#if open.length}
          <p class="gaps">Still to fill: {open.map((g) => g.heading || g.section).join(", ")}.</p>
        {/if}
        <article class="text"><Markdown text={body} /></article>
      {:else if !look.error}
        <p class="t3">No look yet.</p>
      {/if}
    </div>

    <footer>
      {#if look.error}<p class="err" role="alert">{look.error}</p>{/if}
      <span class="grow"></span>
      {#if r && !r.approved && open.length}
        <button class="btn" onclick={finish}>Ask Journeyman to finish it</button>
      {/if}
      {#if r?.approved}
        <button class="btn" onclick={closeLook}>Close</button>
      {:else}
        <button class="btn ghost" onclick={closeLook}>Not now</button>
        <button class="btn primary" disabled={!r || look.loading || look.approving} title={open.length ? "Approve it with these sections still to fill" : ""} onclick={() => void approveLook(open.length > 0)}>
          {look.approving ? "Approving…" : approveLabel}
        </button>
      {/if}
    </footer>
  </div>
</div>

<style>
  .sheet { width: min(760px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column; gap: 16px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .title { display: flex; align-items: baseline; gap: 10px; min-width: 0; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; }
  .state { font-size: 12px; color: var(--text-3); }
  .state.ok { color: var(--ok-text); }
  .body { overflow: auto; min-height: 0; display: flex; flex-direction: column; gap: 20px; }
  .palette { display: flex; flex-wrap: wrap; gap: 12px; }
  .sw { display: grid; grid-template-columns: 28px auto; grid-template-rows: auto auto; column-gap: 8px; align-items: center; }
  .chip { grid-row: span 2; width: 28px; height: 28px; border-radius: var(--r-sm); box-shadow: inset 0 0 0 1px var(--line); }
  .role { font-size: 12px; color: var(--text-2); }
  .hex { font-size: 11px; color: var(--text-3); }
  .refs { display: grid; grid-template-columns: repeat(auto-fill, minmax(140px, 1fr)); gap: 12px; }
  figure { margin: 0; display: flex; flex-direction: column; gap: 6px; }
  img, .noimg { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: var(--r-sm); background: var(--bg-sunk); }
  .noimg { display: grid; place-items: center; color: var(--text-3); }
  figcaption { font-size: 12px; color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .why { margin: 0; font-size: 13px; color: var(--text); }
  h3 { margin: 0 0 6px; font-size: 12px; font-weight: 500; color: var(--text-2); }
  .diff { margin: 0; padding: 8px 0; list-style: none; font-size: 12px; border-radius: var(--r-sm); background: var(--bg-sunk); max-height: 240px; overflow: auto; }
  .diff li { padding: 0 10px; white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-2); }
  .diff .op { display: inline-block; width: 1.5em; color: var(--text-3); }
  .diff .add { background: var(--ok-bg, color-mix(in srgb, var(--ok-text) 12%, transparent)); color: var(--text); }
  .diff .del { background: var(--bad-bg, color-mix(in srgb, var(--bad-text) 12%, transparent)); color: var(--text); }
  .diff .gap { color: var(--text-3); }
  .sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .gaps { margin: 0; font-size: 13px; color: var(--text-2); }
  .text { font-size: 13px; color: var(--text-2); border-top: 1px solid var(--line); padding-top: 16px; }
  footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .grow { flex: 1; }
  .err { margin: 0; font-size: 12px; color: var(--bad-text); flex-basis: 100%; }
  .skel-block { display: flex; flex-direction: column; gap: 10px; }
  .skel-block .skel { height: 14px; }
  .skel-block .short { width: 40%; }
</style>
