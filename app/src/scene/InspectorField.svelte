<script lang="ts">
  import { tick } from "svelte";
  import Icon from "../components/Icon.svelte";
  import { popOut } from "../lib/motion";
  import { app } from "../lib/store.svelte";
  import { openFile } from "../files/state.svelte";
  import NumField from "./NumField.svelte";
  import { sceneResources, type InspectProp, type ResourceFile } from "./api";
  import { H, T, TUPLES, colorText, editable, enumOf, flagsOf, fromHex, godotNum, hex, nums, rangeOf, relativePath, resourcePath, textOf, unquote } from "./inspect";
  import { openScene, scene, setProps, toggleResource } from "./state.svelte";

  /** One property's editor in the Inspector, by the kind of value Godot says it holds. Every
   *  change is sent as Godot's own text and shows at once; `sub` is the property path to the
   *  built-in resource it belongs to ([] for the node's own). */
  let { p, sub, why }: { p: InspectProp; sub: string[]; why: string } = $props();

  const who = $derived(scene.inspected ? (sub.length ? `${scene.inspected.name}'s ${sub.at(-1)!.replace(/_/g, " ").replace(/\/\d+$/, "")}` : scene.inspected.name) : "");
  const can = $derived(!why && editable(p));
  const range = $derived(rangeOf(p));
  const tuple = $derived(TUPLES[p.type]);
  const values = $derived(nums(p.value));
  const deg = (r: number) => (range.degrees ? (r * 180) / Math.PI : r);
  const rad = (d: number) => (range.degrees ? (d * Math.PI) / 180 : d);

  function send(text: string | null, final = true) {
    void setProps({ [p.name]: text }, `${text === null ? "Reset" : "Changed"} ${p.label} of ${who}`, { sub, final });
  }
  const scrub = (on: boolean) => (scene.scrubbing = on);
  function setNumber(v: number, final: boolean) {
    send(godotNum(rad(v), p.type === T.INT), final);
  }
  function setAxis(i: number, v: number, final: boolean) {
    const next = [...values];
    next[i] = rad(v);
    send(`${tuple.ctor}(${next.map((n) => godotNum(n, tuple.int)).join(", ")})`, final);
  }

  // A colour: the swatch opens the system's picker; the hex and alpha are typed or scrubbed.
  const colour = $derived(values.length >= 3 ? values : [0, 0, 0, 1]);
  function setColour(rgb: number[] | null, alpha: number | null, final: boolean) {
    const [r, g, b] = rgb ?? colour;
    send(colorText([r, g, b, p.hint === H.COLOR_NO_ALPHA ? 1 : (alpha ?? colour[3] ?? 1)]), final);
  }

  // Bits: flags and layers.
  const bits = $derived(Number(p.value) || 0);
  function flip(bit: number) {
    send(String(bits ^ bit));
  }

  // A resource: by its file, or built in; picked from the project's files of its type.
  const file = $derived(resourcePath(p.value));
  const resName = $derived(p.res ? (file ? (file.split("/").pop() ?? file) : p.res.name || p.res.class) : "");
  const isOpen = $derived(scene.inspectOpen.some((o) => JSON.stringify(o) === JSON.stringify([...sub, p.name])));
  let picking = $state<"" | "resource" | "node" | "choice">("");
  let files = $state<ResourceFile[] | null>(null);
  let q = $state("");
  async function pickResource() {
    picking = picking === "resource" ? "" : "resource";
    q = "";
    if (!picking || !app.project) return;
    files = null;
    files = await sceneResources(app.project.path, scene.mode, p.hint_string || "Resource").catch(() => []);
  }
  const shownFiles = $derived((files ?? []).filter((f) => !q.trim() || f.path.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 200));
  function openRes() {
    if (!file) return;
    const rel = file.replace(/^res:\/\//, "");
    void (rel.endsWith(".tscn") ? openScene(rel) : openFile(rel));
  }
  // A node path: typed, or picked from this scene's nodes.
  const nodes = $derived((scene.info?.nodes ?? []).filter((n) => !q.trim() || n.name.toLowerCase().includes(q.trim().toLowerCase())));
  function pickNode(path: string) {
    picking = "";
    if (scene.inspected) send(textOf(T.NPATH, relativePath(scene.inspected.node, path)));
  }

  // One of Godot's own names (an enum): a menu like the app's others. Each choice is the
  // value as the field holds it and its name; a number's enum keeps its numbers.
  const isChoice = $derived(p.hint === H.ENUM && (p.type === T.INT || p.type === T.STRING || p.type === T.SNAME));
  const choices = $derived<[string, string][]>(p.type === T.INT ? enumOf(p.hint_string) : p.hint_string.split(",").map((o) => [o, o]));
  const chosen = $derived(p.type === T.INT ? p.value : unquote(p.value));
  const chosenName = $derived(choices.find(([v]) => v === chosen)?.[1] ?? chosen);
  const listId = $derived(`choices-${sub.join("-")}-${p.name}`.replace(/[^\w-]/g, "_"));
  let choiceButton: HTMLButtonElement | undefined = $state();
  let choiceList: HTMLDivElement | undefined = $state();
  async function openChoices() {
    picking = "choice";
    await tick();
    (choiceList?.querySelector<HTMLElement>('[aria-selected="true"]') ?? choiceList?.querySelector<HTMLElement>("[role=option]"))?.focus();
  }
  function choose(v: string) {
    picking = "";
    choiceButton?.focus();
    if (v !== chosen) send(p.type === T.INT ? v : textOf(p.type, v));
  }
  function choiceKey(e: KeyboardEvent) {
    if (picking !== "choice") {
      if (["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {
        e.preventDefault();
        void openChoices();
      }
      return;
    }
    const items = [...(choiceList?.querySelectorAll<HTMLElement>("[role=option]") ?? [])];
    const at = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === "Escape" || e.key === "Tab") {
      if (e.key === "Escape") e.preventDefault();
      picking = "";
      choiceButton?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      items[(at + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    } else if (e.key === "Home" || e.key === "End") {
      e.preventDefault();
      items[e.key === "Home" ? 0 : items.length - 1]?.focus();
    }
  }
</script>

<svelte:window onmousedown={(e) => { if (picking && !(e.target as HTMLElement).closest(".pick-wrap")) picking = ""; }} />

{#if p.node_ref}
  <!-- A node the script points at, by its path from this one: shown, changed in Godot. -->
  {@const to = unquote(p.value)}
  <div class="res node-ref" class:empty={!to}>
    <span class="res-name static" class:t3={!to} title={to ? `${to} (from ${scene.inspected?.name ?? "this node"})` : "Not set"}>{#if to}<Icon name="target" cls="sm" />{/if}<span class="nm">{to ? (to.split("/").pop() ?? to) : "None"}</span></span>
  </div>
{:else if !can && p.type !== T.OBJECT}
  <span class="ro mono" title={p.value}>{p.type === T.BOOL ? (p.value === "true" ? "On" : "Off") : p.type === T.STRING || p.type === T.SNAME || p.type === T.NPATH ? unquote(p.value) || "—" : isChoice ? chosenName : p.value || "—"}</span>
{:else if isChoice}
  <div class="pick-wrap wide">
    <button class="input sm choice" bind:this={choiceButton} role="combobox" aria-label={p.label} aria-haspopup="listbox" aria-expanded={picking === "choice"} aria-controls={listId} onclick={() => (picking === "choice" ? (picking = "") : void openChoices())} onkeydown={choiceKey}>
      <span class="nm">{chosenName}</span><Icon name="chevD" cls="sm" />
    </button>
    {#if picking === "choice"}
      <div class="menu pick choices" role="listbox" id={listId} aria-label={p.label} tabindex="-1" bind:this={choiceList} onkeydown={choiceKey} out:popOut>
        {#each choices as [v, name] (v)}
          <button class="menu-item" role="option" aria-selected={v === chosen} tabindex="-1" onclick={() => choose(v)}><span class="label">{name}</span>{#if v === chosen}<Icon name="check" cls="sm" />{/if}</button>
        {/each}
      </div>
    {/if}
  </div>
{:else if p.type === T.BOOL}
  <button class="switch" role="switch" aria-checked={p.value === "true"} aria-label={p.label} onclick={() => send(p.value === "true" ? "false" : "true")}><span class="knob"></span></button>
{:else if p.type === T.INT && p.layers}
  <div class="layers" role="group" aria-label={p.label} style:--cols={p.layers.count > 20 ? 8 : 10}>
    {#each Array.from({ length: p.layers.count }, (_, i) => i) as i (i)}
      {@const name = p.layers.names[String(i + 1)]}
      <button class="cell" class:on={(bits & (1 << i)) !== 0} aria-pressed={(bits & (1 << i)) !== 0} aria-label="Layer {i + 1}{name ? `: ${name}` : ''}" title="Layer {i + 1}{name ? `: ${name}` : ''}" onclick={() => flip(1 << i)}>{i + 1}</button>
    {/each}
  </div>
{:else if p.type === T.INT && p.hint === H.FLAGS}
  <div class="flags" role="group" aria-label={p.label}>
    {#each flagsOf(p.hint_string) as [bit, label] (bit)}
      <button class="flag" aria-pressed={(bits & bit) !== 0} onclick={() => flip(bit)}>{label}</button>
    {/each}
  </div>
{:else if p.type === T.INT || p.type === T.FLOAT}
  <NumField value={deg(values[0] ?? 0)} label={p.label} unit={range.unit} step={range.degrees ? 0 : range.step} int={p.type === T.INT} min={range.degrees ? -Infinity : range.min} max={range.degrees ? Infinity : range.max} fill={range.bounded} oninput={(v) => setNumber(v, false)} onchange={(v) => setNumber(v, true)} onscrub={scrub} />
{:else if p.type === T.STRING && p.hint === H.MULTILINE}
  <textarea class="input sm area" rows="3" aria-label={p.label} value={unquote(p.value)} onchange={(e) => send(textOf(p.type, (e.currentTarget as HTMLTextAreaElement).value))}></textarea>
{:else if p.type === T.NPATH}
  <div class="pick-wrap row-ed">
    <input class="input sm mono" aria-label={p.label} value={unquote(p.value)} placeholder="No node" onchange={(e) => send(textOf(p.type, (e.currentTarget as HTMLInputElement).value))} />
    <button class="icon-btn sm" aria-label="Pick a node for {p.label}" title="Pick a node of this scene" aria-expanded={picking === "node"} onclick={() => { picking = picking === "node" ? "" : "node"; q = ""; }}><Icon name="crosshair" cls="sm" /></button>
    {#if picking === "node"}
      <div class="menu right pick" role="menu">
        {#if (scene.info?.nodes.length ?? 0) > 8}<input class="input sm" placeholder="Filter nodes" aria-label="Filter nodes" bind:value={q} />{/if}
        <div class="list">
          {#each nodes as n (n.path)}
            <button class="menu-item" role="menuitem" onclick={() => pickNode(n.path)}><span class="label" style:padding-left="{n.depth * 10}px">{n.name}</span><span class="sub">{n.type}</span></button>
          {/each}
        </div>
      </div>
    {/if}
  </div>
{:else if p.type === T.STRING || p.type === T.SNAME}
  {@const list = p.hint === H.ENUM_SUGGESTION ? `sugg-${p.name}` : undefined}
  <input class="input sm" aria-label={p.label} list={list} value={unquote(p.value)} placeholder={p.hint === H.PLACEHOLDER ? p.hint_string : ""} onchange={(e) => send(textOf(p.type, (e.currentTarget as HTMLInputElement).value))} />
  {#if list}<datalist id={list}>{#each p.hint_string.split(",") as o (o)}<option value={o}></option>{/each}</datalist>{/if}
{:else if p.type === T.COLOR}
  <div class="row-ed">
    <label class="swatch" style:--c="rgba({colour.slice(0, 3).map((v) => Math.round(Math.min(1, Math.max(0, v)) * 255)).join(', ')}, {colour[3] ?? 1})" title="Pick a colour">
      <input type="color" aria-label={p.label} value={hex(colour)} oninput={(e) => setColour(fromHex((e.currentTarget as HTMLInputElement).value), null, false)} onchange={(e) => setColour(fromHex((e.currentTarget as HTMLInputElement).value), null, true)} />
    </label>
    <input class="input sm mono hex" aria-label="{p.label} hex" value={hex(colour)} onchange={(e) => { const c = fromHex((e.currentTarget as HTMLInputElement).value); if (c) setColour(c, null, true); }} />
    {#if p.hint !== H.COLOR_NO_ALPHA}<div class="alpha"><NumField value={colour[3] ?? 1} label="{p.label} alpha" axis="a" step={0.01} min={0} max={1} fill oninput={(v) => setColour(null, v, false)} onchange={(v) => setColour(null, v, true)} onscrub={scrub} /></div>{/if}
  </div>
{:else if tuple}
  <div class="tuple" style:--cols={tuple.cols}>
    {#each tuple.axes as axis, i (i)}
      <NumField value={deg(values[i] ?? 0)} label="{p.label} {axis || i + 1}" {axis} int={tuple.int} step={range.degrees ? 0 : range.step} oninput={(v) => setAxis(i, v, false)} onchange={(v) => setAxis(i, v, true)} onscrub={scrub} />
    {/each}
  </div>
{:else if p.type === T.OBJECT}
  <div class="pick-wrap res" class:empty={!p.res}>
    {#if p.res}
      {#if p.res.builtin && p.res.own}
        <button class="res-name" aria-expanded={isOpen} title="A {p.res.class} built into this scene: {isOpen ? 'fold' : 'show'} its own properties" onclick={() => void toggleResource([...sub, p.name])}><Icon name="chevR" cls="sm {isOpen ? 'rot' : ''}" /><span class="nm">{resName}</span></button>
      {:else}
        <span class="res-name static" title={file || p.res.class}><Icon name={file ? "file" : "cube"} cls="sm" /><span class="nm">{resName}</span></span>
      {/if}
    {:else}
      <span class="res-name static t3"><span class="nm">None</span></span>
    {/if}
    <span class="sp"></span>
    {#if file}<button class="icon-btn sm" aria-label="Open {resName}" title="Open {file}" onclick={openRes}><Icon name="external" cls="sm" /></button>{/if}
    {#if can}
      <button class="icon-btn sm" aria-label="Pick a file for {p.label}" title="Pick a {p.hint_string.split(',')[0] || 'resource'} file" aria-expanded={picking === "resource"} onclick={() => void pickResource()}><Icon name="folderOpen" cls="sm" /></button>
      {#if p.res}<button class="icon-btn sm" aria-label="Clear {p.label}" title="Clear" onclick={() => send("null")}><Icon name="x" cls="sm" /></button>{/if}
    {/if}
    {#if picking === "resource"}
      <div class="menu right pick" role="menu" aria-label="{p.hint_string || 'Resource'} files">
        {#if files === null}
          <div class="skel-list pad" aria-hidden="true"><span class="skel"></span><span class="skel" style:width="70%"></span></div>
        {:else if files.length === 0}
          <p class="none t3">No {p.hint_string.split(",").join(" or ")} files in this project.</p>
        {:else}
          {#if files.length > 8}<input class="input sm" placeholder="Filter {files.length} files" aria-label="Filter files" bind:value={q} />{/if}
          <div class="list">
            {#each shownFiles as f (f.path)}
              {@const parts = f.path.replace(/^res:\/\//, "").split("/")}
              <button class="menu-item" role="menuitem" aria-current={f.path === file} onclick={() => { picking = ""; send(`Resource("${f.path}")`); }}><span class="label">{parts.pop()}</span><span class="sub">{parts.join("/")}</span></button>
            {/each}
          </div>
        {/if}
      </div>
    {/if}
  </div>
{:else}
  <span class="ro mono" title={p.value}>{p.value || "—"}</span>
{/if}

<style>
  .ro { color: var(--text-3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 11px; min-width: 0; }
  .row-ed { display: flex; align-items: center; gap: 4px; min-width: 0; width: 100%; }
  .input.sm { height: 24px; font-size: 12px; padding: 0 6px; }
  .area { height: auto; padding: 4px 6px; resize: vertical; font: inherit; font-size: 12px; line-height: 1.4; }
  /* An enum: the field shows the chosen name; its menu is the app's own. */
  .input.sm.choice { display: flex; align-items: center; gap: 4px; width: 100%; padding: 0 4px 0 6px; text-align: left; }
  .choice .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .choice :global(.ico) { flex: none; color: var(--text-3); transition: transform var(--t-fast) var(--ease-out); }
  .choice[aria-expanded="true"] :global(.ico) { transform: rotate(180deg); }
  /* Opens under the field and as wide as it, so it stays inside the Inspector; long names end in "…". */
  .pick.choices { left: 0; right: auto; width: 100%; min-width: 0; max-width: none; max-height: 280px; overflow: auto; gap: 0; }
  .choices .menu-item :global(.ico) { margin-left: auto; color: var(--accent-text); }
  .node-ref { padding-left: 2px; }
  .mono.input { font-size: 11px; }
  .hex { flex: 1; min-width: 0; }
  .alpha { flex: 0 1 52px; min-width: 40px; display: flex; }
  .tuple { display: grid; grid-template-columns: repeat(var(--cols), minmax(0, 1fr)); gap: 2px; width: 100%; }
  /* An app switch: the knob slides, stretching a little as it goes. */
  .switch { position: relative; width: 28px; height: 16px; border-radius: var(--r-full); background: var(--line-strong); flex: none; transition: background var(--t-fast) var(--ease-out); }
  .switch .knob { position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: var(--r-full); background: var(--bg-raised); box-shadow: var(--shadow-sm); transition: transform var(--t-med) var(--ease-io); }
  .switch[aria-checked="true"] { background: var(--accent); }
  .switch[aria-checked="true"] .knob { transform: translateX(12px); }
  .switch:active .knob { width: 14px; }
  .switch[aria-checked="true"]:active .knob { transform: translateX(10px); }
  .layers { display: grid; grid-template-columns: repeat(var(--cols), 1fr); gap: 2px; width: 100%; max-width: 176px; }
  .cell { height: 15px; border-radius: 3px; background: var(--bg-sunk); border: 1px solid var(--line); font-size: 8.5px; line-height: 1; color: transparent; font-variant-numeric: tabular-nums; transition: background var(--t-fast), color var(--t-fast); }
  .cell:hover { color: var(--text-3); border-color: var(--line-strong); }
  .cell.on { background: var(--brass); border-color: transparent; color: color-mix(in srgb, var(--bg) 60%, transparent); }
  .flags { display: flex; flex-wrap: wrap; gap: 2px; }
  .flag { height: 20px; padding: 0 6px; border-radius: var(--r-xs); border: 1px solid var(--line); color: var(--text-2); font-size: 11px; }
  .flag[aria-pressed="true"] { background: var(--brass-soft); border-color: var(--brass-line); color: var(--text); }
  .swatch { position: relative; width: 28px; height: 24px; flex: none; border-radius: var(--r-sm); border: 1px solid var(--line-strong); overflow: hidden; background: conic-gradient(var(--line) 25%, transparent 0 50%, var(--line) 0 75%, transparent 0) 0 0 / 8px 8px; }
  .swatch::after { content: ""; position: absolute; inset: 0; background: var(--c); pointer-events: none; }
  .swatch input { position: absolute; inset: 0; width: 100%; height: 100%; opacity: 0; border: 0; padding: 0; }
  .pick-wrap { position: relative; }
  .pick-wrap.wide { width: 100%; min-width: 0; }
  .res { display: flex; align-items: center; gap: 2px; min-width: 0; width: 100%; height: 24px; padding-left: 2px; border-radius: var(--r-sm); background: var(--bg-sunk); border: 1px solid var(--line); }
  .res-name { display: inline-flex; align-items: center; gap: 4px; min-width: 0; height: 22px; padding: 0 4px; border-radius: var(--r-xs); color: var(--text); font-size: 12px; }
  button.res-name:hover { background: var(--bg-hover); }
  .res-name :global(.ico) { color: var(--text-3); transition: transform var(--t-fast) var(--ease-out); }
  .res-name :global(.ico.rot) { transform: rotate(90deg); }
  .res-name .nm { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sp { flex: 1; }
  .res .icon-btn.sm { width: 22px; height: 22px; }
  .pick { top: calc(100% + 4px); right: 0; min-width: 240px; max-width: 300px; display: flex; flex-direction: column; gap: 4px; }
  .pick .list { max-height: 240px; overflow: auto; }
  .pick .menu-item { height: 28px; font-size: 12px; }
  .pick .menu-item[aria-current="true"] { background: var(--bg-active); }
  .none { margin: 0; padding: 8px; font-size: 12px; }
  .pad { padding: 6px; }
</style>
