<script lang="ts">
  // A wide sheet over the chat and inspector showing one change's files: the
  // file list on the left (⌥⌘↓ / ⌥⌘↑), the chosen file's diff on the right. Text gets
  // a unified or split line diff; pictures a wipe or onion skin; models two
  // views with one orbit; sounds A/B. Esc closes. A pending change keeps Accept
  // and Discard here; a decided one is read-only.
  import Icon from "../components/Icon.svelte";
  import { app, decide, txById } from "../lib/store.svelte";
  import { previewFromDiff } from "../preview/stack.svelte";
  import { splitPath, txStatus } from "../lib/format";
  import { tip, ui } from "../lib/shortcuts.svelte";
  import { commandAt, comboOf, firesWhileTyping, isEditable } from "../lib/keymap.svelte";
  import { changeFiles, fileDiff, sideUrl, type ChangeFile, type FileDiff } from "./api";
  import { closeDiff, diffView, setMode, stepFile } from "./state.svelte";
  // Chat context: each hunk's "Add to chat" adds its after-side lines with the change.
  import { hunkChip } from "../context/chips";
  import { addChip } from "../context/state.svelte";
  import TextDiff from "./TextDiff.svelte";
  import ImageDiff from "./ImageDiff.svelte";
  import AudioDiff from "./AudioDiff.svelte";

  const tx = $derived(txById(diffView.tx));
  const pending = $derived(tx?.state === "review");
  let files = $state<ChangeFile[]>([]);
  let diff = $state<FileDiff | null>(null);
  let error = $state("");
  let loading = $state(false);
  let textView: TextDiff | undefined = $state();
  let sheet: HTMLDivElement | undefined = $state();
  const glyph: Record<string, string> = { created: "+", deleted: "−", modified: "~" };
  const word: Record<string, string> = { created: "Added", deleted: "Deleted", modified: "Changed" };

  // The change's files: the list with counts, falling back to the change's own list.
  $effect(() => {
    const project = app.project?.path;
    const t = tx;
    if (!project || !t) return;
    files = (t.files ?? []).map((f) => ({ path: f.path.replace(/^res:\/\/?/, ""), change: f.change, kind: "binary" }));
    void changeFiles(project, t.id, t.state).then((list) => {
      if (list?.files.length && diffView.tx === t.id) {
        files = list.files;
        diffView.paths = list.files.map((f) => f.path);
      }
    });
  });

  // The shown file's diff.
  let seq = 0;
  $effect(() => {
    const project = app.project?.path;
    const path = diffView.path;
    const id = diffView.tx;
    void tx?.state;
    if (!project || !path || !id) return;
    const mine = ++seq;
    loading = true;
    error = "";
    void fileDiff(project, id, path)
      .then((d) => {
        if (mine === seq) diff = d;
      })
      .catch((e) => {
        if (mine === seq) {
          diff = null;
          error = String(e);
        }
      })
      .finally(() => {
        if (mine === seq) loading = false;
      });
  });

  // Keep the chosen file in view in the list.
  $effect(() => {
    const p = diffView.path;
    queueMicrotask(() => sheet?.querySelector(`[data-path="${CSS.escape(p)}"]`)?.scrollIntoView({ block: "nearest" }));
  });

  $effect(() => {
    sheet?.focus();
  });

  function accept(yes: boolean) {
    if (!tx || !pending) return;
    void decide(yes, tx.id);
  }
  function preview() {
    previewFromDiff(diffView.path);
  }

  /** Keys while the sheet is open, ahead of the app's own: the diff's commands, and
   *  Accept and Discard on this change (⌘↩, ⌘⌫), act here, never on the view under it.
   *  Other ⌘ combos (the palette, ⌘W) go on to the shortcuts table. */
  const KEYS: Record<string, () => void> = {
    "diff-next-file": () => stepFile(1),
    "diff-prev-file": () => stepFile(-1),
    "diff-mode": () => setMode(diffView.mode === "unified" ? "split" : "unified"),
    "diff-expand": () => textView?.expandAll(),
    "diff-preview": () => preview(),
    "review-accept": () => accept(true),
    "review-discard": () => accept(false),
  };
  function onkey(e: KeyboardEvent) {
    if (app.paletteOpen || ui.sheet || document.querySelector('[role="menu"]')) return;
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Escape" && !mod) {
      e.stopPropagation();
      e.preventDefault();
      closeDiff();
      return;
    }
    // Plain arrows scroll the diff; they don't move the list under the sheet.
    if (!mod) {
      if (e.key.startsWith("Arrow")) e.stopPropagation();
      return;
    }
    const combo = comboOf(e);
    const id = combo ? commandAt(combo) : undefined;
    const fn = id ? KEYS[id] : undefined;
    if (!combo || !id || !fn || (isEditable(e.target) && !firesWhileTyping(id, combo))) return;
    e.stopPropagation();
    e.preventDefault();
    fn();
  }
  $effect(() => {
    window.addEventListener("keydown", onkey, true);
    return () => window.removeEventListener("keydown", onkey, true);
  });
  const count = (f: ChangeFile) => f.added != null && f.removed != null;
</script>

<div class="diff-scrim" role="presentation" onclick={(e) => e.target === e.currentTarget && closeDiff()}>
  <div class="sheet" role="dialog" aria-modal="true" aria-label="Changes" tabindex="-1" bind:this={sheet} data-testid="diff-view">
    <header class="top">
      <div class="title">
        <span class="kicker">{tx ? tx.summary || tx.id.slice(0, 7) : ""}</span>
        <h2 class="mono">{diffView.path}</h2>
      </div>
      {#if diff?.text}
        <span class="num counts"><span class="add">+{diff.text.added}</span> <span class="del">−{diff.text.removed}</span></span>
        <div class="seg" role="group" aria-label="Layout" title={tip("Unified or split", "diff-mode")}>
          <button aria-pressed={diffView.mode === "unified"} onclick={() => setMode("unified")}>Unified</button>
          <button aria-pressed={diffView.mode === "split"} onclick={() => setMode("split")}>Split</button>
        </div>
        <button class="btn" title={tip("Expand every unchanged run", "diff-expand")} onclick={() => textView?.expandAll()}>Expand all</button>
      {/if}
      <button class="btn" title={tip("Preview the file", "diff-preview")} onclick={preview} disabled={diff?.change === "deleted"}>Preview</button>
      <button class="icon-btn" aria-label="Close changes" title="Close (Esc)" onclick={closeDiff}><Icon name="x" /></button>
    </header>
    <div class="body">
      <nav class="files" aria-label="Files in this change">
        {#each files as f (f.path)}
          {@const [dir, name] = splitPath(f.path)}
          <button class="frow" data-path={f.path} aria-current={f.path === diffView.path ? "true" : undefined} title={f.path} onclick={() => (diffView.path = f.path)}>
            <i class="fg {f.change}" title={word[f.change] ?? "Changed"} aria-label={word[f.change] ?? "Changed"}>{glyph[f.change] ?? "~"}</i>
            <span class="p"><span class="d">{dir}</span><b>{name}</b></span>
            {#if count(f)}<span class="num c"><span class="add">+{f.added}</span> <span class="del">−{f.removed}</span></span>{/if}
          </button>
        {/each}
      </nav>
      <section class="pane" aria-busy={loading}>
        {#if error}
          <p class="msg">{error}</p>
        {:else if diff && diff.path === diffView.path}
          {#if diff.note}<p class="note">{diff.note}</p>{/if}
          <div class="content">
            {#if diff.text}
              <TextDiff bind:this={textView} diff={diff.text} path={diff.path} mode={diffView.mode} onhunk={(from, to) => addChip(hunkChip(diff!.path, from, to, diffView.tx))} />
            {:else if diff.kind === "image" && (diff.before || diff.after)}
              <ImageDiff before={sideUrl(diff.before)} after={sideUrl(diff.after)} />
            {:else if diff.kind === "model" && (diff.before || diff.after)}
              {#key diff}{#await import("./ModelDiff.svelte") then m}<m.default before={sideUrl(diff.before)} after={sideUrl(diff.after)} />{/await}{/key}
            {:else if diff.kind === "audio" && (diff.before || diff.after)}
              <AudioDiff before={sideUrl(diff.before)} after={sideUrl(diff.after)} />
            {:else if !diff.note}
              <p class="msg">Nothing to compare for this file</p>
            {/if}
          </div>
        {:else}
          <p class="msg t3">Loading…</p>
        {/if}
      </section>
    </div>
    <footer class="foot">
      {#if tx && pending}
        <button class="btn primary" title={tip("Accept", "review-accept")} onclick={() => accept(true)}><Icon name="check" cls="sm" />Accept</button>
        <button class="btn" title={tip("Discard", "review-discard")} onclick={() => accept(false)}>Discard</button>
        <span class="t3">Accept or discard the whole change</span>
      {:else if tx}
        <span class="t3 decided" data-state={txStatus(tx.state)}>{txStatus(tx.state) === "accepted" ? "Accepted: read-only" : "Decided: read-only"}</span>
      {/if}
      <span style="flex:1"></span>
    </footer>
  </div>
</div>

<style>
  .diff-scrim { position: fixed; inset: 0; z-index: 90; background: var(--scrim); display: flex; justify-content: flex-end; animation: fade var(--t-med) var(--ease-out); }
  .sheet { width: min(1280px, calc(100vw - 96px)); height: 100%; background: var(--bg-raised); border-left: 1px solid var(--line); box-shadow: var(--shadow-lg); display: flex; flex-direction: column; min-width: 0; outline: none; animation: rise var(--t-slow) var(--ease-out); }
  .top { display: flex; align-items: center; gap: 8px; padding: 12px 16px; border-bottom: 1px solid var(--line); flex: none; }
  .title { flex: 1; min-width: 0; }
  .kicker { display: block; color: var(--text-3); font-size: 12px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  h2 { margin: 2px 0 0; font-size: 13px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .seg button[aria-pressed="true"] { background: var(--bg-active); color: var(--text); }
  .counts { font-size: 12px; margin-right: 4px; }
  .add { color: var(--ok-text); } .del { color: var(--bad-text); }
  .body { flex: 1; min-height: 0; display: grid; grid-template-columns: 280px minmax(0, 1fr); }
  .files { overflow: auto; border-right: 1px solid var(--line); padding: 4px 0; display: flex; flex-direction: column; }
  .frow { display: flex; align-items: center; gap: 8px; min-height: 28px; padding: 0 12px; text-align: left; font-size: 12px; flex: none; }
  .frow:hover { background: var(--bg-hover); }
  .frow[aria-current="true"] { background: var(--bg-active); }
  .frow .p { flex: 1; min-width: 0; font-family: var(--mono); font-size: 11.5px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .frow .p .d { color: var(--text-3); }
  /* On a hovered or current row the folder steps up to --text-2, so it stays AA (4.5:1). */
  .frow:hover .p .d, .frow[aria-current="true"] .p .d { color: var(--text-2); }
  .frow .p b { color: var(--text); font-weight: 500; }
  .frow .c { font-size: 11px; flex: none; }
  .fg { flex: none; width: 16px; height: 16px; border-radius: var(--r-xs); display: grid; place-items: center; font-style: normal; font-family: var(--mono); font-size: 11px; font-weight: 500; color: var(--pending-text); box-shadow: inset 0 0 0 1px currentColor; }
  .fg.created { color: var(--ok-text); } .fg.deleted { color: var(--bad-text); }
  .pane { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .content { flex: 1; min-height: 0; }
  .note { margin: 0; padding: 8px 16px; font-size: 12px; color: var(--text-2); border-bottom: 1px solid var(--line); background: var(--bg-sunk); }
  .msg { margin: 0; padding: 24px; color: var(--text-2); }
  .foot { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-top: 1px solid var(--line); flex: none; }
  .foot .t3 { font-size: 12px; }
  @media (max-width: 1100px) { .body { grid-template-columns: 220px minmax(0, 1fr); } .sheet { width: calc(100vw - 48px); } }
</style>
