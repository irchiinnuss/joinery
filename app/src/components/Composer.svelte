<script lang="ts">
  import { magnetic } from "../lib/fx";
  import Icon from "./Icon.svelte";
  import { popOut } from "../lib/motion";
  import ToolGlyph from "./ToolGlyph.svelte";
  import MicButton from "./MicButton.svelte";
  import ModelMenu from "./ModelMenu.svelte";
  import UsageRing from "./UsageRing.svelte";
  import PermissionMenu from "./PermissionMenu.svelte";
  import { attachBytes, attachPaths, pickFiles } from "../lib/api";
  import { toolInfo } from "../lib/format";
  import { onMount } from "svelte";
  import { app, data, interruptWith, loadAssets, openSession, queuesOpen, requestHooks, send, stopOpen, stoppingOpen, toast, txById, unqueue } from "../lib/store.svelte";
  import { flip } from "svelte/animate";
  import { expand, flipOpts } from "../lib/motion";
  import { isMac, keyLabel } from "../lib/keymap.svelte";
  // Chat context (src/context): chips, the "@" picker, drops and pasted res:// paths.
  import ContextChip from "../context/ContextChip.svelte";
  import AtPicker from "../context/AtPicker.svelte";
  import { attachmentChip, chipFromRef, fileChip, type Chip } from "../context/chips";
  import { addChip, assets, chips, ctx, removeChip, selectedChange } from "../context/state.svelte";
  import SlashMenu from "./SlashMenu.svelte";
  import { loadProjectCommands, parseSlash, slashQuery, startSlash, type SlashCommand } from "../lib/slash.svelte";

  /** The rich composer (option C): context chips, a tool picker and a model picker.
   *  The agent itself is changed from the project menu, the palette or Settings. */
  let { placeholder = "Reply to Journeyman…" }: { placeholder?: string } = $props();
  let box: HTMLTextAreaElement | undefined = $state();
  let menu = $state<"" | "tools">("");
  /** The model menu (ModelMenu.svelte): /model opens it. */
  let modelMenu: ModelMenu | undefined = $state();

  /** Typing anywhere in the chat lands in the message box: no click needed first.
   *  Focus moves on keydown, so the key's own character (or the paste) goes into the box. */
  function typeAhead(e: KeyboardEvent) {
    if (!box || e.defaultPrevented || e.isComposing || app.view !== "chat" || document.activeElement === box) return;
    const paste = (e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "v";
    // A character: one, even outside the BMP ("😀" is two UTF-16 units). An input method's
    // first key ("Process") and a dead key start one: its text follows into the box.
    const starts = e.key === "Process" || e.key === "Dead";
    const char = starts || (!!e.key && [...e.key].length === 1);
    // ⌥ types characters on a Mac and AltGr (Ctrl+Alt on Windows) everywhere; ⌘ and Ctrl alone never do.
    const altGr = e.getModifierState?.("AltGraph") ?? false;
    const typed = char && !e.metaKey && (altGr || (!e.ctrlKey && (!e.altKey || isMac)));
    if (!paste && !typed) return;
    const t = e.target as HTMLElement | null;
    if (t?.closest?.("input, textarea, select, [contenteditable], .cm-editor, [data-testid='scene-stage']")) return;
    // Space presses the focused control; it types only when nothing pressable has focus.
    if (e.key === " " && t?.closest?.("button, a, summary, [role='button'], [role='tab'], [role='option'], [tabindex]")) return;
    if (app.paletteOpen || app.menuOpen || document.querySelector("[role='dialog'], [aria-modal='true'], [role='menu']")) return;
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  }

  const selectedTx = $derived(app.focus === "change" ? txById(app.selected) : undefined);
  const shownTools = $derived(app.toolChoice.length ? app.toolChoice : app.tools);
  /** The open chat waits for a free turn: other chats are using them all. */
  const queued = $derived(!!openSession()?.queued);

  function grow() {
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 180) + "px";
  }
  /** Messages waiting for this chat's turn to end, oldest first; held ones (Stop) last. */
  const next = $derived(openSession()?.next ?? []);
  /** Stop was pressed and the turn is ending: shown at once, before the agent has stopped. */
  const stopping = $derived(stoppingOpen());
  /** Words sent now would queue: the chat works, its request is on its way, or the
   *  messages queued before them are about to go. */
  const queues = $derived(app.busy || queuesOpen());
  /** The one round button: Send; while the chat works, Stop, or Queue once there are words. */
  const action = $derived(app.draft.trim() ? (queues ? "queue" : "send") : !app.busy ? "send" : stopping ? "stopping" : "stop");
  const sendNow = keyLabel("Mod+Enter");
  const actionLabel = $derived({ send: "Send", queue: "Queue", stop: "Stop", stopping: "Stopping…" }[action]);
  const actionTip = $derived(
    { send: undefined, queue: `Send when this turn ends (Enter). ${sendNow} sends it now.`, stop: "Stop (Esc)", stopping: "Stopping…" }[action],
  );
  function act() {
    // Stopping already: the spinner only shows it (a message sent now still goes).
    if (action === "stopping") return;
    if (action === "stop") return void stopOpen();
    void submit();
  }
  /** Send the draft. While the chat works it queues behind the turn; `now` (⌘Enter)
   *  stops the turn and sends it first. */
  async function submit(e?: Event, now = false) {
    e?.preventDefault();
    const text = app.draft;
    if (!text.trim()) return;
    // A command runs as Joinery runs it (lib/slash.svelte.ts); any other "/word" is text.
    const named = parseSlash(text);
    if (named) return void runSlash(named.command, named.words);
    app.draft = "";
    grow();
    await send(text, now);
  }
  /** Take a queued message back into the box to change it, with the context it had. */
  function editQueued(id: number) {
    const q = unqueue(id);
    if (!q) return;
    app.draft = app.draft.trim() ? `${q.text}\n${app.draft}` : q.text;
    requestHooks.restore(q.chips);
    caretToEnd();
  }

  // ---------- slash commands ----------
  /** The "/query" typed at the start of the message (null: the menu is closed). */
  let slash = $state<string | null>(null);
  let slashMenu: SlashMenu | undefined = $state();
  onMount(startSlash);
  function slashScan() {
    if (!box) return;
    const q = slashQuery(app.draft, box.selectionStart);
    if (q !== null && slash === null) loadProjectCommands();
    slash = q;
  }
  function caretToEnd() {
    requestAnimationFrame(() => { box?.focus(); const n = box?.value.length ?? 0; box?.setSelectionRange(n, n); grow(); });
  }
  function runSlash(c: SlashCommand, words: string) {
    if (c.needsWords && !words) {
      app.draft = c.name + " ";
      slash = null;
      toast.info(`Add ${c.hint ?? "what to do"} after ${c.name}`);
      return caretToEnd();
    }
    app.draft = "";
    slash = null;
    grow();
    if (c.run(words) === "model") modelMenu?.toggle();
  }
  function pickSlash(c: SlashCommand, how: "run" | "complete") {
    if (how === "complete" || c.needsWords) {
      app.draft = c.name + " ";
      slash = null;
      return caretToEnd();
    }
    runSlash(c, "");
  }
  /** "Browse files…" in the picker: project files only, named relative to it as the agent sees them. */
  async function browseFiles() {
    if (!app.project) return;
    const root = app.project.path.replace(/\/$/, "") + "/";
    for (const path of await pickFiles(app.project.path)) {
      if (path.startsWith(root)) addChip(fileChip(path.slice(root.length)), { quiet: true });
    }
  }

  // ---------- chat context ----------
  // Chips resolve against the workspace listing (source, owning tool, recipe): have it.
  onMount(() => {
    if (!data.assets && !app.assetsLoading) void loadAssets();
  });
  let picker: AtPicker | undefined = $state();
  let dropping = $state(false);
  const list = $derived(chips());
  const selChip = $derived(app.contextChange ? selectedChange() : null);
  /** "@" before the caret opens the picker; what follows it narrows the list. */
  function atScan() {
    if (!box) return;
    const m = /(^|\s)@([^\s@]*)$/.exec(app.draft.slice(0, box.selectionStart));
    ctx.picker = !!m;
    ctx.query = m ? m[2] : "";
  }
  /** The typed "@query" gives way to the chip. */
  function pickAt(c: Chip) {
    addChip(c, { quiet: true });
    if (!box) return;
    const at = box.selectionStart;
    const before = app.draft.slice(0, at).replace(/@([^\s@]*)$/, "");
    app.draft = before + app.draft.slice(at);
    requestAnimationFrame(() => { box?.focus(); box?.setSelectionRange(before.length, before.length); grow(); });
  }
  function openAt() {
    ctx.query = "";
    ctx.picker = !ctx.picker;
    box?.focus();
  }
  // ---------- files pasted or dropped from outside ----------
  // Kept in the project (.joinery/attachments, out of git and the game) so the agent can
  // read them; each becomes a chip. A screenshot on the clipboard is "Pasted image.png".
  let attaching = $state(0);
  async function attach(work: () => Promise<string[]>) {
    attaching++;
    try {
      for (const path of await work()) addChip(path.startsWith(".joinery/attachments/") ? attachmentChip(path) : fileChip(path), { quiet: true });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      attaching--;
    }
  }
  function attachFiles(files: File[]) {
    const project = app.project?.path;
    if (!project || !files.length) return;
    void attach(() => Promise.all(files.map(async (f) => attachBytes(project, f.name && f.name !== "image.png" ? f.name : `Pasted image.${f.type.split("/")[1] || "png"}`, await f.arrayBuffer()))));
  }
  const filesOf = (d: DataTransfer | null | undefined): File[] =>
    d ? [...d.items].filter((i) => i.kind === "file").map((i) => i.getAsFile()).filter((f): f is File => !!f) : [];
  // Finder drops reach the app as paths (Tauri's drag-drop event), not as page drops.
  onMount(() => {
    let off: (() => void) | undefined;
    let gone = false;
    void import("@tauri-apps/api/webview")
      .then(({ getCurrentWebview }) =>
        getCurrentWebview().onDragDropEvent((e) => {
          if (app.view !== "chat" || !app.project) return;
          const p = e.payload;
          if (p.type === "enter" || p.type === "over") dropping = true;
          else if (p.type === "leave") dropping = false;
          else if (p.type === "drop") {
            dropping = false;
            const project = app.project.path;
            if (p.paths.length) void attach(() => attachPaths(project, p.paths));
          }
        }),
      )
      .then((u) => { if (gone) u(); else off = u; })
      .catch(() => {});
    return () => { gone = true; off?.(); };
  });

  /** Files on the clipboard are attached; a res:// path pasted on its own (one per line) becomes a chip. */
  function onpaste(e: ClipboardEvent) {
    const files = filesOf(e.clipboardData);
    if (files.length) {
      e.preventDefault();
      attachFiles(files);
      return;
    }
    const t = (e.clipboardData?.getData("text/plain") ?? "").trim();
    const refs = t.split(/\s+/);
    if (!t || !refs.every((r) => /^res:\/\/\S+$/.test(r))) return;
    const found = refs.map((r) => chipFromRef(r, assets())).filter((c): c is Chip => !!c);
    if (!found.length) return;
    e.preventDefault();
    for (const c of found) addChip(c, { quiet: true });
  }
  /** Anything with "Add to chat" can be dropped here; so can a res:// path. */
  function ondrop(e: DragEvent) {
    dropping = false;
    if (!e.dataTransfer || e.dataTransfer.types.includes("application/x-joinery-chip-move")) return;
    const files = filesOf(e.dataTransfer);
    if (files.length) {
      e.preventDefault();
      attachFiles(files);
      return;
    }
    const raw = e.dataTransfer.getData("application/x-joinery-chip");
    let c: Chip | null = null;
    try {
      c = raw ? (JSON.parse(raw) as Chip) : chipFromRef(e.dataTransfer.getData("text/plain"), assets());
    } catch {
      c = null;
    }
    if (!c) return;
    e.preventDefault();
    addChip(c, { quiet: true });
  }
  const droppable = (e: DragEvent) => !!e.dataTransfer && ["application/x-joinery-chip", "text/plain", "Files"].some((t) => e.dataTransfer!.types.includes(t));

  function toggleTool(id: string) {
    app.toolChoice = app.toolChoice.includes(id) ? app.toolChoice.filter((t) => t !== id) : [...app.toolChoice, id];
  }
</script>

<svelte:window onmousedown={(e) => { if (menu && !(e.target as HTMLElement).closest(".pop, .picker")) menu = ""; if (ctx.picker && !(e.target as HTMLElement).closest(".at, .composer")) ctx.picker = false; }} onkeydown={(e) => { if (e.key === "Escape" && menu) menu = ""; typeAhead(e); }} />

<!-- svelte-ignore a11y_no_static_element_interactions (a drop target; everything that can be dropped also has "Add to chat") -->
<div class="composer-wrap" class:dropping ondragover={(e) => { if (droppable(e)) { e.preventDefault(); dropping = true; } }} ondragleave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dropping = false; }} {ondrop}>
  <!-- Queued messages: a tray tucked behind the composer's top edge, oldest first. Each can
       go now (the turn stops for it), go back into the box to change, or be removed. -->
  {#if next.length}
    <div class="queue" transition:expand>
      <ol aria-label="Waiting to send">
        {#each next as q, i (q.id)}
          <!-- Sending: the turn is stopping for it. Next: it goes when the turn ends. Held:
               it waits for the user (said once, on the first held row). -->
          {@const going = i === 0 && !q.held && stopping}
          {@const when = going ? "Sending…" : q.held ? (i === 0 || !next[i - 1].held ? "Held" : "") : i === 0 ? "Next" : ""}
          <li class="qrow" class:going animate:flip={flipOpts()} transition:expand data-testid="queued">
            <span class="qmark" aria-hidden="true">
              <span class="qglyph" class:on={!going && !q.held}><Icon name="clock" cls="sm" /></span>
              <span class="qglyph" class:on={!going && q.held}><Icon name="pause" cls="sm" /></span>
              <span class="qglyph" class:on={going}><span class="spinner"></span></span>
            </span>
            <span class="qtext" title={q.text}>{q.text}</span>
            {#if when}
              <span class="qwhen t3" title={q.held ? "Stopped: it waits until you send it" : undefined}>{when}</span>
            {/if}
            <button type="button" class="qbtn" disabled={going} onclick={() => void interruptWith(q.id)} title={app.busy ? "Stop this turn and send this now" : "Send this now"}><Icon name="send" cls="sm" />Send now</button>
            <button type="button" class="qbtn icon" onclick={() => editQueued(q.id)} aria-label="Edit queued" title="Edit"><Icon name="pencil" cls="sm" /></button>
            <button type="button" class="qbtn icon" onclick={() => unqueue(q.id)} aria-label="Remove queued" title="Remove"><Icon name="x" cls="sm" /></button>
          </li>
        {/each}
      </ol>
    </div>
  {/if}
  <form class="composer" onsubmit={submit}>
    {#if slash !== null}<SlashMenu bind:this={slashMenu} query={slash} onpick={pickSlash} onclose={() => (slash = null)} />{/if}
    {#if ctx.picker}<AtPicker bind:this={picker} onpick={pickAt} onbrowse={() => { ctx.picker = false; void browseFiles(); }} />{/if}
    <div class="ctx-row" role="list" aria-label="Chat context">
      {#if selChip}<ContextChip chip={selChip} index={-1} onremove={() => (app.contextChange = false)} />{/if}
      {#each list as c, i (c.key)}<ContextChip chip={c} index={i} onremove={() => removeChip(c.key)} />{/each}
      {#if attaching}<span class="ctx-add attaching" role="status"><span class="spinner sm" aria-hidden="true"></span>Attaching…</span>{/if}
      <button type="button" class="ctx-add" onclick={openAt} title="Add an asset, part, file, scene or change (@)"><Icon name="at" cls="sm" />Context</button>
      {#if selectedTx && !app.contextChange && !list.some((c) => c.tx === selectedTx.id && !c.lines)}
        <button type="button" class="ctx-add" onclick={() => (app.contextChange = true)}><Icon name="target" cls="sm" />Selected change</button>
      {/if}
    </div>
    <textarea
      bind:this={box}
      bind:value={app.draft}
      rows="1"
      placeholder={queues ? `Queue a reply · ${sendNow} sends it now` : placeholder}
      aria-label="Message"
      aria-controls={slash !== null ? "slash-menu" : undefined}
      oninput={() => { grow(); atScan(); slashScan(); }}
      onclick={() => { atScan(); slashScan(); }}
      onblur={() => (slash = null)}
      {onpaste}
      onkeydown={(e) => { if (slash !== null && slashMenu?.key(e)) return; if (ctx.picker && picker?.key(e)) return; if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(undefined, e.metaKey || e.ctrlKey); } }}
    ></textarea>
    <div class="cbar">
      <div class="anchor">
        <button type="button" class="picker" onclick={() => (menu = menu === "tools" ? "" : "tools")} title="Tools this request may use">
          <span class="stack">{#each shownTools.slice(0, 4) as t (t)}<ToolGlyph tool={t} />{/each}</span>
          Tools: {app.toolChoice.length ? app.toolChoice.map((t) => toolInfo(t).name).join(", ") : "auto"}<Icon name="chevD" cls="sm" />
        </button>
        {#if menu === "tools"}
          <div class="menu up pop" role="menu" out:popOut>
            <button type="button" class="menu-item" role="menuitemradio" aria-checked={!app.toolChoice.length} onclick={() => (app.toolChoice = [])}>
              <span class="ck">{#if !app.toolChoice.length}<Icon name="check" cls="sm" />{/if}</span><span class="label">Auto</span><span class="sub">any enabled tool</span>
            </button>
            <div class="menu-sep"></div>
            {#each app.tools as t (t)}
              <button type="button" class="menu-item" role="menuitemcheckbox" aria-checked={app.toolChoice.includes(t)} onclick={() => toggleTool(t)}>
                <span class="ck">{#if app.toolChoice.includes(t)}<Icon name="check" cls="sm" />{/if}</span><ToolGlyph tool={t} /><span class="label">{toolInfo(t).name}</span>
              </button>
            {:else}
              <p class="t3 none">No tools are turned on for this project</p>
            {/each}
          </div>
        {/if}
      </div>
      <ModelMenu bind:this={modelMenu} />
      <span class="sp"></span>
      <!-- How much Journeyman may do before asking, and how much of the context this chat holds. -->
      <PermissionMenu />
      <UsageRing />
      {#if queued}<span class="wait t3" role="status">Waiting for a free turn…</span>{/if}
      <!-- Stopping shows on the round button itself, so nothing in the bar moves; said aloud here. -->
      <span class="sr-only" role="status">{stopping ? "Stopping…" : ""}</span>
      <!-- Voice input: hidden where speech can't be recognised on this computer. -->
      <MicButton />
      <!-- One button that changes in place: Send; while the chat works, Stop (a square), or
           Queue (the arrow) once there are words; a spinner while it stops. -->
      <button class="send" type="button" onclick={act} aria-label={actionLabel} title={actionTip} use:magnetic disabled={action === "send" && !app.draft.trim()} data-action={action}>
        <span class="glyph" class:on={action === "send" || action === "queue"}><Icon name="send" /></span>
        <span class="glyph stop" class:on={action === "stop"}><Icon name="stop" /></span>
        <span class="glyph" class:on={action === "stopping"}><span class="spinner"></span></span>
      </button>
    </div>
  </form>
</div>

<style>
  .composer-wrap { padding: 8px 24px 16px; flex: none; }
  .composer { max-width: 720px; margin: 0 auto; border: 1px solid var(--line-strong); border-radius: var(--r-2xl); background: var(--bg-raised); box-shadow: var(--shadow-md); transition: border-color var(--t-fast), box-shadow var(--t-fast); }
  .composer:focus-within { border-color: color-mix(in srgb, var(--accent) 40%, var(--line-strong)); box-shadow: 0 0 0 3px var(--accent-soft), var(--shadow-md); }
  textarea { width: 100%; border: 0; background: transparent; resize: none; font-size: 14px; min-height: 44px; padding: 12px 12px 4px; line-height: 1.5; outline: none; }
  textarea::placeholder { color: var(--text-3); }
  .ctx-row { display: flex; gap: 6px; flex-wrap: wrap; padding: 8px 12px 0; }
  .ctx-add { height: 24px; padding: 0 8px; border-radius: var(--r-sm); border: 1px dashed var(--line-strong); color: var(--text-3); font-size: 12px; display: inline-flex; align-items: center; gap: 4px; }
  .ctx-add:hover { color: var(--text); background: var(--bg-hover); }
  .ctx-add.attaching { border-style: solid; }
  .ctx-add.attaching:hover { background: none; color: var(--text-3); }
  .attaching .spinner { width: 12px; height: 12px; }
  .ctx-add:active, .picker:active { transform: scale(var(--press)); }
  .cbar { display: flex; align-items: center; gap: 6px; padding: 4px 8px 8px; }
  .sp { flex: 1; }
  .anchor { position: relative; }
  .picker { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); border: 1px solid var(--line); color: var(--text-2); font-size: 12px; font-weight: 500; max-width: 280px; white-space: nowrap; overflow: hidden; }
  .picker { transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .picker:hover { background: var(--bg-hover); color: var(--text); }
  .stack { display: inline-flex; }
  .stack :global(.tool-glyph + .tool-glyph) { margin-left: -4px; box-shadow: 0 0 0 1.5px var(--bg-raised); }
  .wait { font-size: 12px; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; animation: fade var(--t-med) var(--ease-out); }
  /* Queued messages: a tray tucked behind the composer's top edge (inset past its round
     corners), oldest first. A row's radius is the tray's less the tray's padding. */
  .queue { width: min(688px, calc(100% - 32px)); margin: 0 auto -1px; padding: 4px; border: 1px solid var(--line); border-bottom: 0; border-radius: var(--r-lg) var(--r-lg) 0 0; background: var(--bg-sunk); user-select: none; -webkit-user-select: none; }
  .queue ol { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
  .qrow { display: flex; align-items: center; gap: 6px; height: 30px; padding: 0 2px 0 8px; border-radius: calc(var(--r-lg) - 4px); color: var(--text-2); font-size: 13px; min-width: 0; transition: background var(--t-fast); }
  .qrow:hover { background: var(--bg-hover); }
  .qmark { width: 14px; height: 14px; flex: none; display: grid; color: var(--text-3); }
  .qrow.going .qmark { color: var(--accent); }
  .qtext { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .qwhen { font-size: 11px; white-space: nowrap; }
  .qbtn { display: inline-flex; align-items: center; gap: 4px; height: 24px; padding: 0 8px; flex: none; border: 0; border-radius: var(--r-sm); background: none; color: var(--text-3); font: inherit; font-size: 12px; cursor: default; transition: background var(--t-fast), color var(--t-fast), opacity var(--t-fast), transform var(--t-fast); }
  .qbtn.icon { width: 24px; padding: 0; justify-content: center; }
  .qrow:hover .qbtn, .qbtn:focus-visible { color: var(--text-2); }
  .qbtn:hover:not(:disabled) { background: var(--bg-active); color: var(--text); }
  .qbtn:active:not(:disabled) { transform: scale(var(--press)); }
  .qbtn:disabled { opacity: .4; }
  /* Glyphs that change in place share one cell and crossfade with a blur; the one
     leaving goes a little faster than the one arriving. */
  .glyph, .qglyph { grid-area: 1 / 1; display: grid; place-items: center; opacity: 0; transform: scale(.5); filter: blur(4px); transition: opacity var(--t-exit) var(--ease-io), transform var(--t-exit) var(--ease-io), filter var(--t-exit) var(--ease-io); }
  .glyph.on, .qglyph.on { opacity: 1; transform: none; filter: none; transition-duration: var(--t-med); transition-timing-function: var(--ease-out); }
  .glyph.stop :global(svg) { width: 12px; height: 12px; fill: currentColor; }
  .glyph .spinner { width: 14px; height: 14px; }
  .qglyph .spinner { width: 12px; height: 12px; }
  .pop { bottom: calc(100% + 6px); left: 0; z-index: 60; min-width: 240px; }
  .ck { width: 14px; display: inline-grid; place-items: center; }
  .none { padding: 8px; margin: 0; font-size: 12px; }
  /* Chat context: the picker opens above the composer; a drop target turns brass. */
  .composer { position: relative; }
  .composer-wrap.dropping .composer { border-color: var(--brass); box-shadow: 0 0 0 3px var(--brass-soft), var(--shadow-md); }
  .send { width: 30px; height: 30px; border-radius: var(--r-md); background: var(--accent); color: var(--on-accent); display: grid; place-items: center; transition: background var(--t-fast), transform var(--t-fast), opacity var(--t-fast); }
  .send:hover:not(:disabled) { background: var(--accent-hover); }
  .send:active:not(:disabled) { transform: scale(var(--press-icon)); }
  .send:disabled { opacity: .5; cursor: default; }
</style>
