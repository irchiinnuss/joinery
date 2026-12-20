<script lang="ts">
  import MorphIcon from "./MorphIcon.svelte";
  import Odometer from "./Odometer.svelte";
  import { clearPlayLogsWithUndo, play, togglePlayConsole } from "../lib/play.svelte";
  import { app, newChat, go, send } from "../lib/store.svelte";
  import { openFile } from "../files/state.svelte";
  import Icon from "./Icon.svelte";

  /** One thing the game said: Godot's "ERROR: …" with the "at: …" lines under it is one
   *  entry, so copying it or asking for a fix takes the whole of it. */
  interface Entry { id: number; level: "error" | "warn" | "info"; text: string; file: string | null; line: number | null }

  const CONTINUES = /^\s+(at:|GDScript backtrace|\[\d+\])/;
  const kind = (text: string, level: Entry["level"]): Entry["level"] =>
    /^\s*WARNING:/.test(text) ? "warn" : /^\s*(SCRIPT |USER )?ERROR:/.test(text) ? "error" : level;

  const entries = $derived.by(() => {
    const out: Entry[] = [];
    play.logs.forEach((row, id) => {
      const last = out.at(-1);
      if (last && last.level !== "info" && CONTINUES.test(row.text)) {
        last.text += `\n${row.text}`;
        last.file ??= row.file;
        last.line ??= row.line;
        return;
      }
      if (!row.text.trim()) return;
      out.push({ id, level: kind(row.text, row.level), text: row.text, file: row.file, line: row.line });
    });
    return out;
  });
  const errors = $derived(entries.filter((e) => e.level === "error"));
  const warnings = $derived(entries.filter((e) => e.level === "warn"));

  let filter = $state<"all" | "error" | "warn">("all");
  let query = $state("");
  const visible = $derived(
    entries.filter((e) => {
      if (filter === "error" && e.level !== "error") return false;
      if (filter === "warn" && e.level === "info") return false;
      const q = query.trim().toLowerCase();
      return !q || e.text.toLowerCase().includes(q);
    }),
  );

  function jumpToError(file: string, line: number | null) {
    app.view = "files";
    void openFile(file, line ?? 0);
  }

  /** "Copied" on the button that copied, for a moment. */
  let copied = $state<string | null>(null);
  /** The lines an Undo of Clear brought back settle in. */
  let restored = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  function copy(text: string, key: string) {
    void navigator.clipboard?.writeText(text).then(() => {
      copied = key;
      clearTimeout(copiedTimer);
      copiedTimer = setTimeout(() => (copied = null), 1400);
    }).catch(() => {});
  }
  /** The selection inside the console when there is one, else everything shown. */
  function copyShown() {
    const sel = window.getSelection();
    const picked = sel && !sel.isCollapsed && body?.contains(sel.anchorNode) ? sel.toString() : "";
    copy(picked || visible.map((e) => e.text).join("\n"), "all");
  }

  /** Journeyman gets the errors as printed and finds the cause. A chat that is busy
   *  keeps working: the request starts a new chat beside it. */
  function askToFix(list: Entry[]) {
    if (!list.length) return;
    const what = list.length === 1 ? (list[0].level === "warn" ? "this warning" : "this error") : `these ${list.length} errors`;
    const printed = list.map((e) => e.text).join("\n\n").slice(0, 12000);
    if (app.busy) newChat();
    else go("chat");
    void send(`Playing the game printed ${what}. Find the cause in the project and fix it:\n\n\`\`\`\n${printed}\n\`\`\``);
  }

  // ---------- height: drag the top edge, ↑/↓ on it, double-click for the default ----------
  const KEY = "joinery.playConsole.height";
  const DEFAULT = 220;
  const MIN = 120;
  let section = $state<HTMLElement>();
  let body = $state<HTMLElement>();
  let height = $state(read());
  let dragging = $state(false);
  function read(): number {
    const n = Number(localStorage.getItem(KEY));
    return Number.isFinite(n) && n >= MIN ? n : DEFAULT;
  }
  /** Leaves at least 160px of the view above it. */
  const maxHeight = () => Math.max(MIN, (section?.parentElement?.clientHeight ?? 800) - 160);
  function setHeight(h: number, save = true) {
    height = Math.round(Math.min(maxHeight(), Math.max(MIN, h)));
    if (save) try { localStorage.setItem(KEY, String(height)); } catch { /* not kept */ }
  }
  let start: { y: number; h: number } | null = null;
  function down(e: PointerEvent) {
    if (e.button !== 0) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    start = { y: e.clientY, h: height };
    dragging = true;
  }
  function move(e: PointerEvent) {
    if (start) setHeight(start.h + start.y - e.clientY, false);
  }
  function up() {
    if (!start) return;
    start = null;
    dragging = false;
    setHeight(height);
  }
  function key(e: KeyboardEvent) {
    const step = e.shiftKey ? 80 : 20;
    if (e.key === "ArrowUp") setHeight(height + step);
    else if (e.key === "ArrowDown") setHeight(height - step);
    else if (e.key === "Home") setHeight(MIN);
    else if (e.key === "End") setHeight(maxHeight());
    else if (e.key === "Enter") setHeight(DEFAULT);
    else return;
    e.preventDefault();
  }
</script>

{#if play.consoleOpen}
  <section class="play-console" class:dragging aria-label="Playtest console" bind:this={section} style:height="{height}px">
    <div
      class="pc-edge"
      role="separator"
      aria-orientation="horizontal"
      aria-label="Resize console"
      aria-valuenow={height}
      aria-valuemin={MIN}
      title="Drag to resize · double-click for the default size"
      tabindex="0"
      onpointerdown={down}
      onpointermove={move}
      onpointerup={up}
      onpointercancel={up}
      ondblclick={() => setHeight(DEFAULT)}
      onkeydown={key}
    ></div>
    <header class="pc-head">
      <div class="pc-title">
        <span class="dot" class:live={play.running}></span>
        <strong>Playtest Console</strong>
        {#if errors.length}<span class="pill err num"><Odometer value={errors.length} /> {errors.length === 1 ? "error" : "errors"}</span>{/if}
        {#if warnings.length}<span class="pill warn num"><Odometer value={warnings.length} /> {warnings.length === 1 ? "warning" : "warnings"}</span>{/if}
      </div>
      <div class="pc-tools">
        {#if errors.length}
          <button class="btn-mini fix" onclick={() => askToFix(errors)} title="Send the errors to Journeyman to find and fix the cause">
            <Icon name="bolt" cls="sm" />Ask Journeyman to fix
          </button>
        {/if}
        <div class="seg-mini" role="tablist" aria-label="Filter log level">
          <button role="tab" aria-selected={filter === "all"} class:on={filter === "all"} onclick={() => (filter = "all")}>All</button>
          <button role="tab" aria-selected={filter === "error"} class:on={filter === "error"} onclick={() => (filter = "error")}>Errors</button>
          <button role="tab" aria-selected={filter === "warn"} class:on={filter === "warn"} onclick={() => (filter = "warn")}>Warn+</button>
        </div>
        <input class="pc-search" type="search" placeholder="Filter output…" aria-label="Filter output" bind:value={query} />
        <button class="btn-mini" onclick={copyShown} title="Copy the selected text, or everything shown">
          <MorphIcon name={copied === "all" ? "check" : "copy"} cls="sm" />{copied === "all" ? "Copied" : "Copy"}
        </button>
        <button class="btn-mini" onclick={() => clearPlayLogsWithUndo(() => { restored = true; setTimeout(() => (restored = false), 400); })}>Clear</button>
        <button class="btn-mini icon" aria-label="Close console" title="Close" onclick={() => togglePlayConsole(false)}><Icon name="x" cls="sm" /></button>
      </div>
    </header>
    <div class="pc-body mono" class:undone={restored} bind:this={body}>
      {#if visible.length === 0}
        <div class="pc-empty">
          {play.running ? "Listening for game output…" : entries.length ? "Nothing matches the filter." : "No playtest logs yet. Press Play to stream what the game prints, with clickable GDScript errors."}
        </div>
      {:else}
        {#each visible as e (e.id)}
          <div class="pc-row {e.level}">
            <span class="pc-tag" aria-hidden="true">{e.level === "error" ? "ERR" : e.level === "warn" ? "WRN" : "OUT"}</span>
            <div class="pc-main">
              <span class="pc-text">{e.text}</span>
              {#if e.file}
                <button class="pc-link" title="Open in Files" onclick={() => jumpToError(e.file!, e.line)}>{e.file}{e.line ? `:${e.line}` : ""}</button>
              {/if}
            </div>
            <div class="pc-acts">
              <button class="act" title="Copy" aria-label="Copy this line" onclick={() => copy(e.text, `row${e.id}`)}>
                <MorphIcon name={copied === `row${e.id}` ? "check" : "copy"} cls="sm" />
              </button>
              {#if e.level !== "info"}
                <button class="act fix" title="Ask Journeyman to fix this" aria-label="Ask Journeyman to fix this" onclick={() => askToFix([e])}>
                  <Icon name="bolt" cls="sm" />Fix
                </button>
              {/if}
            </div>
          </div>
        {/each}
      {/if}
    </div>
  </section>
{/if}

<style>
  .play-console {
    position: relative;
    flex: none;
    border-top: 1px solid var(--line-strong);
    background: var(--bg-elevated, var(--bg));
    display: flex;
    flex-direction: column;
    min-height: 120px;
  }
  /* A 6px hit area on the top edge; the edge shows as a 2px rule on hover, drag and focus. */
  .pc-edge {
    position: absolute; left: 0; right: 0; top: -4px; height: 7px; z-index: 3; cursor: row-resize;
    touch-action: none; outline: none; -webkit-user-select: none; user-select: none;
  }
  .pc-edge::after {
    content: ""; position: absolute; left: 0; right: 0; top: 2px; height: 2px; background: var(--line-strong);
    opacity: 0; transform: scaleY(.5); transition: opacity var(--t-fast) var(--ease-out), transform var(--t-fast) var(--ease-out);
  }
  .pc-edge:hover::after, .pc-edge:focus-visible::after, .dragging .pc-edge::after { opacity: 1; transform: none; }
  .dragging .pc-edge::after { background: var(--text-3); }
  .dragging { -webkit-user-select: none; user-select: none; }

  .pc-head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: 6px 12px;
    border-bottom: 1px solid var(--divider);
    font-size: 12px;
  }
  .pc-head { flex-wrap: wrap; row-gap: 6px; }
  .pc-title { display: flex; align-items: center; gap: 8px; min-width: 0; white-space: nowrap; }
  .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--text-3); }
  .dot.live { background: var(--ok); }
  .pill { padding: 1px 6px; border-radius: 99px; background: var(--bg-active); color: var(--text-2); font-size: 11px; }
  .pill.err { background: color-mix(in srgb, var(--bad) 18%, transparent); color: var(--bad); }
  .pill.warn { background: color-mix(in srgb, var(--warn, #d97706) 18%, transparent); color: var(--warn, #d97706); }
  .pc-tools { display: flex; align-items: center; gap: 6px; margin-left: auto; white-space: nowrap; }
  .seg-mini { display: inline-flex; border: 1px solid var(--line); border-radius: var(--r-sm); overflow: hidden; }
  .seg-mini button { padding: 2px 7px; font-size: 11px; border: 0; background: transparent; color: var(--text-2); cursor: pointer; }
  .seg-mini button.on { background: var(--bg-active); color: var(--text); }
  .pc-search { width: 150px; padding: 2px 7px; font-size: 11px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg); color: var(--text); }
  .btn-mini { display: inline-flex; align-items: center; gap: 4px; padding: 2px 7px; font-size: 11px; border: 1px solid var(--line); border-radius: var(--r-sm); background: transparent; color: var(--text-2); cursor: pointer; }
  .btn-mini:hover { color: var(--text); background: var(--bg-active); }
  .btn-mini.icon { padding: 2px 4px; }
  .btn-mini.fix { border-color: transparent; background: var(--accent); color: var(--on-accent); font-weight: 500; }
  .btn-mini.fix:hover { background: var(--accent-hover); color: var(--on-accent); }
  .btn-mini :global(.ico), .act :global(.ico) { width: 12px; height: 12px; }

  /* The output is text you can select and copy (⌘C) like any terminal. */
  .pc-body { flex: 1; min-height: 0; overflow: auto; padding: 4px 0; font-size: 11.5px; line-height: 1.45; -webkit-user-select: text; user-select: text; cursor: text; }
  .pc-body.undone { animation: rise var(--t-slow) var(--ease-out); }
  .pc-empty { color: var(--text-3); padding: 16px 12px; }
  .pc-row { display: grid; grid-template-columns: 28px minmax(0, 1fr) auto; gap: 8px; align-items: start; padding: 2px 12px; border-bottom: 1px solid color-mix(in srgb, var(--divider) 40%, transparent); }
  .pc-row:hover { background: color-mix(in srgb, var(--bg-hover) 60%, transparent); }
  .pc-row.error { color: var(--bad); }
  .pc-row.warn { color: var(--warn, #d97706); }
  .pc-tag { font-size: 10px; opacity: 0.7; padding-top: 1px; -webkit-user-select: none; user-select: none; }
  .pc-main { min-width: 0; display: flex; flex-direction: column; align-items: flex-start; }
  .pc-text { white-space: pre-wrap; word-break: break-word; }
  .pc-link { font-size: 11px; color: var(--accent, #2563eb); background: transparent; border: 0; padding: 0; text-decoration: underline; cursor: pointer; }
  /* Per entry, shown on hover or keyboard focus: copy it, or ask for a fix. */
  .pc-acts { display: flex; gap: 4px; opacity: 0; transition: opacity var(--t-fast) var(--ease-out); -webkit-user-select: none; user-select: none; }
  .pc-row:hover .pc-acts, .pc-acts:focus-within { opacity: 1; }
  .act { display: inline-flex; align-items: center; gap: 3px; height: 20px; padding: 0 5px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg-raised, var(--bg)); color: var(--text-2); font: 11px var(--font); cursor: pointer; }
  .act:hover { color: var(--text); background: var(--bg-active); }
  .act.fix { color: var(--text); }
  @media (prefers-reduced-motion: reduce) { .pc-acts, .pc-edge::after { transition: none; } }
</style>
