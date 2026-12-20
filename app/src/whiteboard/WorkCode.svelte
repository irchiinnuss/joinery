<script lang="ts">
  import { readFile } from "../files/api";
  import { app, data } from "../lib/store.svelte";
  import type { Work } from "./types";

  /** A code tile's file as it stands, in the focus panel: the copy the change being made
   *  holds while it is open, else the project's own. The lines the work wrote are marked
   *  and the first of them is scrolled to. Reads only; the file opens in Files to edit. */
  let { work }: { work: Work } = $props();

  const path = $derived(work.target.replace(/^res:\/\//, ""));
  const lang = $derived(path.includes(".") ? path.slice(path.lastIndexOf(".") + 1) : "");
  /** The change being made now (its stage holds the file as it is being written). */
  const staged = $derived.by(() => {
    if (work.txId || work.state === "accepted" || work.state === "discarded") return "";
    const tx = data.txs.filter((t) => t.state === "new" || t.state === "staging").sort((a, b) => b.created - a.created)[0];
    return tx ? `.joinery/transactions/${tx.id}/stage/${path}` : "";
  });

  let text = $state<string | null>(null);
  let failed = $state(false);
  let html = $state<string[]>([]);
  $effect(() => {
    const project = app.project?.path;
    const p = path;
    const s = staged;
    void work.seq;
    if (!project || !p) return;
    let gone = false;
    const read = (f: string) => readFile(project, f).then((r) => r.text);
    (s ? read(s).catch(() => read(p)) : read(p))
      .then((t) => {
        if (gone) return;
        text = t;
        failed = false;
      })
      .catch(() => {
        if (!gone) failed = true;
      });
    return () => (gone = true);
  });
  $effect(() => {
    const t = text;
    if (t === null) return;
    const plain = t.split("\n");
    html = plain.map((l) => l.replace(/&/g, "&amp;").replace(/</g, "&lt;"));
    void import("../lib/codeHighlight").then((h) => {
      if (t === text) html = h.highlightCode(t, lang).split("\n");
    });
  });

  /** The lines it wrote, found in the file by their text. */
  const written = $derived(new Set(work.lines.map((l) => l.trim()).filter((l) => l.length > 2)));
  const lines = $derived((text ?? "").split("\n"));
  const marked = $derived(lines.map((l) => written.has(l.trim())));
  const first = $derived(marked.indexOf(true));

  let box: HTMLDivElement | undefined = $state();
  $effect(() => {
    const at = first;
    void html.length;
    if (!box || at < 0) return;
    const row = box.querySelector<HTMLElement>(`[data-line="${at}"]`);
    if (row) box.scrollTop = Math.max(0, row.offsetTop - 48);
  });
</script>

{#if failed}
  <p class="none">Couldn't read {path}.</p>
{:else if text === null}
  <p class="none">Reading {path}…</p>
{:else}
  <div class="code prose" bind:this={box} data-testid="work-code" aria-label="{path}, as it stands">
    <pre>{#each html as h, i (i)}<span class="ln" class:add={marked[i]} data-line={i}><span class="no">{i + 1}</span><span class="tx">{@html h || " "}</span></span>{/each}</pre>
  </div>
{/if}

<style>
  .code { max-height: min(52vh, 460px); overflow: auto; background: var(--bg-sunk); }
  pre { margin: 0; padding: 8px 0; font: 400 11.5px/17px var(--mono); color: var(--text); background: none; border: 0; border-radius: 0; }
  .ln { display: flex; gap: 10px; padding-right: 12px; white-space: pre; }
  .ln.add { background: color-mix(in srgb, var(--ok) 12%, transparent); box-shadow: inset 2px 0 0 var(--ok); }
  .no { width: 36px; flex: none; text-align: right; color: var(--text-3); font-variant-numeric: tabular-nums; user-select: none; }
  .none { margin: 0; padding: 16px; font-size: 12px; color: var(--text-3); }
</style>
