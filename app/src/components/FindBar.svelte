<script lang="ts">
  import Icon from "./Icon.svelte";
  import { app, data } from "../lib/store.svelte";
  import { ui } from "../lib/shortcuts.svelte";

  /** Find in the open chat (⌘F): highlights every match in `root` and steps through them.
   *  Highlights use the CSS Custom Highlight API, so the chat's DOM is never changed. */
  let { root }: { root: HTMLElement | undefined } = $props();
  let input: HTMLInputElement | undefined = $state();
  let query = $state("");
  let count = $state(0);
  let at = $state(0);
  let ranges: Range[] = [];
  /** Bring the current match into view after the next search (a new query or a step). */
  let reveal = false;
  const supported = typeof CSS !== "undefined" && "highlights" in CSS;

  $effect(() => {
    void ui.findSeq;
    input?.focus();
    input?.select();
  });
  // Search again when the query or the chat's content changes.
  $effect(() => {
    const q = query;
    void data.items;
    void app.live.length;
    void (app.live.at(-1) as { text?: string } | undefined)?.text;
    void root;
    const raf = requestAnimationFrame(() => search(q));
    return () => cancelAnimationFrame(raf);
  });
  $effect(() => clear);

  function search(q: string) {
    ranges = [];
    if (root && q) {
      // Take UTF-16 offsets directly from the original text so they match DOM Range.
      const needle = new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "giu");
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (n) => (n.parentElement?.closest("button, time, [aria-hidden='true']") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
      });
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        for (const match of (n.nodeValue ?? "").matchAll(needle)) {
          const r = new Range();
          r.setStart(n, match.index);
          r.setEnd(n, match.index + match[0].length);
          ranges.push(r);
        }
      }
    }
    count = ranges.length;
    if (at >= count) at = 0;
    paint();
  }
  function paint() {
    const cur = ranges[at];
    if (supported) {
      CSS.highlights.set("chat-find", new Highlight(...ranges));
      if (cur) CSS.highlights.set("chat-find-current", new Highlight(cur));
      else CSS.highlights.delete("chat-find-current");
    }
    if (cur && reveal) cur.startContainer.parentElement?.scrollIntoView({ block: "center" });
    reveal = false;
  }
  function step(dir: number) {
    if (!count) return;
    at = (at + dir + count) % count;
    reveal = true;
    paint();
  }
  function clear() {
    if (!supported) return;
    CSS.highlights.delete("chat-find");
    CSS.highlights.delete("chat-find-current");
  }
  function onkey(e: KeyboardEvent) {
    const mod = e.metaKey || e.ctrlKey;
    if (e.key === "Enter" || (mod && e.key.toLowerCase() === "g")) {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      ui.find = false;
    }
  }
</script>

<div class="find" role="search" aria-label="Find in chat">
  <Icon name="search" cls="sm" />
  <input
    bind:this={input}
    bind:value={query}
    oninput={() => { at = 0; reveal = true; }}
    onkeydown={onkey}
    type="text"
    placeholder="Find in chat"
    aria-label="Find in chat"
    spellcheck="false"
  />
  <span class="n num" aria-live="polite">{query ? (count ? `${at + 1}/${count}` : "0/0") : ""}</span>
  <button class="icon-btn sm" aria-label="Previous match" disabled={!count} onclick={() => step(-1)}><Icon name="chevD" cls="sm up" /></button>
  <button class="icon-btn sm" aria-label="Next match" disabled={!count} onclick={() => step(1)}><Icon name="chevD" cls="sm" /></button>
  <button class="icon-btn sm" aria-label="Close find" onclick={() => (ui.find = false)}><Icon name="x" cls="sm" /></button>
</div>

<style>
  .find { display: inline-flex; align-items: center; gap: 4px; height: 28px; padding: 0 2px 0 8px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--bg-raised); color: var(--text-3); flex: none; }
  .find:focus-within { border-color: var(--tint); }
  input { width: 160px; border: 0; background: transparent; outline: none; font-size: 13px; color: var(--text); }
  input::placeholder { color: var(--text-3); }
  .n { min-width: 32px; text-align: right; font-size: 12px; }
  .icon-btn.sm { width: 22px; height: 22px; }
  .icon-btn:disabled { opacity: .4; }
  :global(::highlight(chat-find)) { background-color: var(--pending-soft); color: inherit; }
  :global(::highlight(chat-find-current)) { background-color: color-mix(in srgb, var(--pending) 60%, transparent); color: inherit; }
  .find :global(.ico.up) { transform: rotate(180deg); }
</style>
