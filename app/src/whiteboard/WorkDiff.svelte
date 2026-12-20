<script lang="ts">
  import TextDiff from "../diff/TextDiff.svelte";
  import WorkCode from "./WorkCode.svelte";
  import { fileDiff, type TextDiff as Diff } from "../diff/api";
  import { app, data } from "../lib/store.svelte";
  import type { Work } from "./types";

  /** What a code tile changed, in the focus panel: the file's diff in its change (its
   *  own once the request ended, else the one being made now), unified, the unchanged
   *  runs folded. With no change to compare against, the file as it stands. */
  let { work }: { work: Work } = $props();

  const path = $derived(work.target.replace(/^res:\/\//, ""));
  const tx = $derived.by(() => {
    if (work.txId) return work.txId;
    if (work.state === "discarded") return "";
    return data.txs.filter((t) => t.state === "new" || t.state === "staging").sort((a, b) => b.created - a.created)[0]?.id ?? "";
  });

  let diff = $state<Diff | null>(null);
  let none = $state(false);
  $effect(() => {
    const project = app.project?.path;
    const t = tx;
    const p = path;
    void work.seq;
    void work.state;
    diff = null;
    none = false;
    if (!project || !t || !p) {
      none = true;
      return;
    }
    let gone = false;
    fileDiff(project, t, p)
      .then((d) => {
        if (gone) return;
        if (d.text && (d.text.added || d.text.removed)) diff = d.text;
        else none = true;
      })
      .catch(() => {
        if (!gone) none = true;
      });
    return () => (gone = true);
  });
  /** As tall as its shown rows and fold lines (20 px each), up to about half the window. */
  const height = $derived.by(() => {
    if (!diff) return 0;
    const h = diff.hunks;
    const shown = h.reduce((n, [a, b]) => n + b - a, 0);
    const folds = Math.max(0, h.length - 1) + (h.length && h[0][0] > 0 ? 1 : 0) + (h.length && h.at(-1)![1] < diff.rows.length ? 1 : 0);
    return Math.min(460, (shown + folds) * 20 + 2);
  });
</script>

{#if diff}
  <div class="wd" data-testid="work-diff" style:height="{height}px">
    <div class="sum num" aria-label="{diff.added} added, {diff.removed} removed"><span class="a">+{diff.added}</span><span class="d">−{diff.removed}</span></div>
    <TextDiff {diff} {path} mode="unified" />
  </div>
{:else if none}
  <WorkCode {work} />
{:else}
  <p class="wait">Reading the change…</p>
{/if}

<style>
  .wd { position: relative; max-height: min(52vh, 460px); }
  .sum { position: absolute; top: 6px; right: 12px; z-index: 2; display: flex; gap: 6px; padding: 1px 6px; border-radius: var(--r-sm); background: var(--bg-raised); box-shadow: var(--shadow-sm); font-size: 11px; }
  .a { color: var(--ok-text); }
  .d { color: var(--bad-text); }
  .wait { margin: 0; padding: 16px; font-size: 12px; color: var(--text-3); }
</style>
