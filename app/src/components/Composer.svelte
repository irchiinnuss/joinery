<script lang="ts">
  import Icon from "./Icon.svelte";
  import { popOut } from "../lib/motion";
  import ToolGlyph from "./ToolGlyph.svelte";
  import MicButton from "./MicButton.svelte";
  import ProviderMark from "./ProviderMark.svelte";
  import { pickFiles, requestModels } from "../lib/api";
  import { agentName, toolInfo } from "../lib/format";
  import { agentModel, agentModels, setAgentModel } from "../lib/prefs.svelte";
  import { claudeFamily, modelName, pickerModels } from "../lib/models";
  import { effective, endpointLabel } from "../lib/endpoints.svelte";
  import { onMount } from "svelte";
  import { isMac } from "../lib/keymap.svelte";
  import { app, data, loadAssets, openSession, send, stopOpen, toast, txById } from "../lib/store.svelte";
  // Chat context (src/context): chips, the "@" picker, drops and pasted res:// paths.
  import ContextChip from "../context/ContextChip.svelte";
  import AtPicker from "../context/AtPicker.svelte";
  import { chipFromRef, fileChip, type Chip } from "../context/chips";
  import { addChip, assets, chips, ctx, removeChip, selectedChange } from "../context/state.svelte";
  import SlashMenu from "./SlashMenu.svelte";
  import { loadProjectCommands, parseSlash, slashQuery, startSlash, type SlashCommand } from "../lib/slash.svelte";

  /** The rich composer (option C): context chips, a tool picker and a model picker.
   *  The agent itself is changed from the project menu, the palette or Settings. */
  let { placeholder = "Reply to Journeyman…" }: { placeholder?: string } = $props();
  let box: HTMLTextAreaElement | undefined = $state();
  let menu = $state<"" | "tools" | "model">("");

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
  const shownAgent = $derived(app.agentName || agentName(app.agent));
  // The list belongs to the agent that reported it; another agent's means nothing here.
  const reported = $derived(!agentModels.agent || agentModels.agent === app.agent ? agentModels.list : []);
  // Friendly names and a hint each; Claude's current models from the maintained table (lib/models.ts).
  // A custom endpoint (Settings → Agent): its models, grouped under its name.
  const ep = $derived(effective());
  const models = $derived(
    ep
      ? reported.length
        ? reported.map((m) => ({ id: m.id, name: m.name, hint: m.hint ?? "", isDefault: !!m.isDefault }))
        : [{ id: ep.model, name: ep.model, hint: "", isDefault: true }]
      : pickerModels(app.agent, reported),
  );
  // The model chosen for this project's agent ("" = Automatic), remembered per project and agent.
  let model = $state("");
  $effect(() => {
    model = agentModel(app.agent, app.project?.path ?? "");
  });
  const modelLabel = $derived(!model ? "Automatic" : modelName(model, models));
  /** The saved model, or the one of its family the list names ("opus" is Opus 5.5). */
  const chosen = $derived(models.find((m) => m.id === model) ?? (claudeFamily(model) ? models.find((m) => claudeFamily(m.id) === claudeFamily(model)) : undefined));
  const unavailable = $derived(!!model && models.length > 0 && !chosen);
  /** The open chat waits for a free turn: other chats are using them all. */
  const queued = $derived(!!openSession()?.queued);

  function grow() {
    if (!box) return;
    box.style.height = "auto";
    box.style.height = Math.min(box.scrollHeight, 180) + "px";
  }
  async function submit(e?: Event) {
    e?.preventDefault();
    const text = app.draft;
    if (!text.trim()) return;
    // A command runs as Joinery runs it (lib/slash.svelte.ts); any other "/word" is text.
    const named = parseSlash(text);
    if (named) return void runSlash(named.command, named.words);
    if (app.busy) return;
    app.draft = "";
    grow();
    await send(text);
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
    if (c.run(words) === "model") openModels();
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
  /** A res:// path pasted on its own (one per line) becomes a chip. */
  function onpaste(e: ClipboardEvent) {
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
  const droppable = (e: DragEvent) => !!e.dataTransfer && (e.dataTransfer.types.includes("application/x-joinery-chip") || e.dataTransfer.types.includes("text/plain"));

  function toggleTool(id: string) {
    app.toolChoice = app.toolChoice.includes(id) ? app.toolChoice.filter((t) => t !== id) : [...app.toolChoice, id];
  }
  function openModels() {
    menu = menu === "model" ? "" : "model";
    // Ask the connected agent again when it hasn't said what it offers.
    if (menu === "model" && !reported.length && app.status.state === "running") void requestModels().catch(() => {});
  }
  function pickModel(id: string) {
    menu = "";
    if (id === model) return;
    if (!setAgentModel(app.agent, id, app.project?.path ?? "")) return void toast.error("Couldn't remember the model. Check that your settings folder can be written.");
    model = id;
  }
</script>

<svelte:window onmousedown={(e) => { if (menu && !(e.target as HTMLElement).closest(".pop, .picker")) menu = ""; if (ctx.picker && !(e.target as HTMLElement).closest(".at, .composer")) ctx.picker = false; }} onkeydown={(e) => { if (e.key === "Escape" && menu) menu = ""; typeAhead(e); }} />

<!-- svelte-ignore a11y_no_static_element_interactions (a drop target; everything that can be dropped also has "Add to chat") -->
<div class="composer-wrap" class:dropping ondragover={(e) => { if (droppable(e)) { e.preventDefault(); dropping = true; } }} ondragleave={(e) => { if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dropping = false; }} {ondrop}>
  <form class="composer" onsubmit={submit}>
    {#if slash !== null}<SlashMenu bind:this={slashMenu} query={slash} onpick={pickSlash} onclose={() => (slash = null)} />{/if}
    {#if ctx.picker}<AtPicker bind:this={picker} onpick={pickAt} onbrowse={() => { ctx.picker = false; void browseFiles(); }} />{/if}
    <div class="ctx-row" role="list" aria-label="Chat context">
      {#if selChip}<ContextChip chip={selChip} index={-1} onremove={() => (app.contextChange = false)} />{/if}
      {#each list as c, i (c.key)}<ContextChip chip={c} index={i} onremove={() => removeChip(c.key)} />{/each}
      <button type="button" class="ctx-add" onclick={openAt} title="Add an asset, part, file, scene or change (@)"><Icon name="at" cls="sm" />Context</button>
      {#if selectedTx && !app.contextChange && !list.some((c) => c.tx === selectedTx.id && !c.lines)}
        <button type="button" class="ctx-add" onclick={() => (app.contextChange = true)}><Icon name="target" cls="sm" />Selected change</button>
      {/if}
    </div>
    <textarea
      bind:this={box}
      bind:value={app.draft}
      rows="1"
      {placeholder}
      aria-label="Message"
      aria-controls={slash !== null ? "slash-menu" : undefined}
      oninput={() => { grow(); atScan(); slashScan(); }}
      onclick={() => { atScan(); slashScan(); }}
      onblur={() => (slash = null)}
      {onpaste}
      onkeydown={(e) => { if (slash !== null && slashMenu?.key(e)) return; if (ctx.picker && picker?.key(e)) return; if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); void submit(); } }}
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
      <div class="anchor">
        <button type="button" class="picker" onclick={openModels} title="The model {shownAgent} replies with" aria-label="Model: {modelLabel}">
          <span class="pm"><ProviderMark agent={app.agent} size={13} /><span class="dot" class:on={app.status.state === "running"}></span></span><span class="pl">{modelLabel}</span><Icon name="chevD" cls="sm" />
        </button>
        {#if menu === "model"}
          <div class="menu up pop" role="menu" aria-label="Model" out:popOut>
            <div class="menu-label mh" role="presentation"><ProviderMark agent={app.agent} size={14} /><span class="label">{shownAgent}</span></div>
            <button type="button" class="menu-item mi" role="menuitemradio" aria-checked={!model} onclick={() => pickModel("")}>
              <span class="ck">{#if !model}<Icon name="check" cls="sm" />{/if}</span><span class="mt"><span class="mrow"><span class="label">Automatic</span></span><span class="hint">Picks a model per request</span></span>
            </button>
            {#if ep}<div class="menu-label grp" role="presentation"><span class="label">{endpointLabel(ep)}</span></div>{/if}
            {#each models as m (m.id)}
              {@const on = m === chosen}
              <button type="button" class="menu-item mi" role="menuitemradio" aria-checked={on} onclick={() => pickModel(m.id)}>
                <span class="ck">{#if on}<Icon name="check" cls="sm" />{/if}</span><span class="mt"><span class="mrow"><span class="label">{m.name}</span>{#if m.isDefault}<span class="sub">default</span>{/if}</span>{#if m.hint}<span class="hint">{m.hint}</span>{/if}</span>
              </button>
            {/each}
            {#if unavailable}
              <button type="button" class="menu-item" role="menuitemradio" aria-checked="true" disabled>
                <span class="ck"><Icon name="check" cls="sm" /></span><span class="label">Unavailable: {model}</span>
              </button>
            {/if}
            {#if !models.length}
              <p class="t3 none">{app.status.state === "running" ? `${shownAgent} offers no other model.` : `${shownAgent} lists its models once it starts.`}</p>
            {/if}
          </div>
        {/if}
      </div>
      <span class="sp"></span>
      {#if queued}<span class="wait t3" role="status">Waiting for a free turn…</span>{/if}
      {#if app.busy}
        <button type="button" class="btn sm" onclick={() => void stopOpen()}><Icon name="stop" cls="sm" />Stop</button>
      {/if}
      <!-- Voice input: hidden where speech can't be recognised on this computer. -->
      <MicButton />
      <button class="send" type="submit" aria-label="Send" disabled={!app.draft.trim() || app.busy}><Icon name="send" /></button>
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
  .ctx-add:active, .picker:active { transform: scale(var(--press)); }
  .cbar { display: flex; align-items: center; gap: 6px; padding: 4px 8px 8px; }
  .sp { flex: 1; }
  .anchor { position: relative; }
  .picker { display: inline-flex; align-items: center; gap: 6px; height: 26px; padding: 0 8px; border-radius: var(--r-sm); border: 1px solid var(--line); color: var(--text-2); font-size: 12px; font-weight: 500; max-width: 280px; white-space: nowrap; overflow: hidden; }
  .picker { transition: background var(--t-fast), color var(--t-fast), transform var(--t-fast); }
  .picker:hover { background: var(--bg-hover); color: var(--text); }
  .stack { display: inline-flex; }
  .stack :global(.tool-glyph + .tool-glyph) { margin-left: -4px; box-shadow: 0 0 0 1.5px var(--bg-raised); }
  /* The agent's mark with a small dot for its connection (green: connected). */
  .pm { position: relative; display: inline-grid; place-items: center; }
  .dot { position: absolute; right: -3px; bottom: -2px; width: 6px; height: 6px; border-radius: var(--r-full); background: var(--muted); box-shadow: 0 0 0 1.5px var(--bg-raised); }
  .dot.on { background: var(--ok); }
  .mh :global(.mark) { background: var(--text-2); }
  .grp { font-size: 11px; color: var(--text-3); text-transform: none; padding-top: 6px; }
  /* A model: its name on one line (cut with an ellipsis), its hint under it; every row the same height. */
  .mi { height: 46px; padding-block: 0; align-items: center; }
  .mt { flex: 1; display: flex; flex-direction: column; justify-content: center; gap: 1px; min-width: 0; }
  .mrow { display: flex; gap: 6px; align-items: baseline; min-width: 0; }
  .mrow .label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .mrow :global(.sub) { flex: none; }
  .hint { font-size: 12px; color: var(--text-3); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .wait { font-size: 12px; }
  .pop { bottom: calc(100% + 6px); left: 0; z-index: 60; min-width: 240px; }
  .ck { width: 14px; display: inline-grid; place-items: center; }
  .pl { overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .none { padding: 8px; margin: 0; font-size: 12px; }
  /* Chat context: the picker opens above the composer; a drop target turns brass. */
  .composer { position: relative; }
  .composer-wrap.dropping .composer { border-color: var(--brass); box-shadow: 0 0 0 3px var(--brass-soft), var(--shadow-md); }
  .send { width: 30px; height: 30px; border-radius: var(--r-md); background: var(--accent); color: var(--on-accent); display: grid; place-items: center; transition: background var(--t-fast), transform var(--t-fast), opacity var(--t-fast); }
  .send:hover { background: var(--accent-hover); }
  .send:active:not(:disabled) { transform: scale(var(--press-icon)); }
  .send:disabled { opacity: .5; cursor: default; }
</style>
