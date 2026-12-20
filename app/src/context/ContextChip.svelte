<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import Thumb from "../components/Thumb.svelte";
  import { app } from "../lib/store.svelte";
  import { kindWord, resolve, toTarget, type Chip } from "./chips";
  import { assets, moveChip } from "./state.svelte";

  /** One context chip in the composer: a picture or icon, the name, the kind. × removes
   *  it; dragging (or ⌥← / ⌥→ while it has focus) reorders it; hovering or focusing it
   *  shows exactly what the prompt carries for it. `index` is its place in the draft
   *  (-1: the selected change, which isn't in the draft and doesn't move). */
  let { chip, index, onremove }: { chip: Chip; index: number; onremove: () => void } = $props();
  const project = $derived(app.project?.path ?? "");
  const target = $derived(toTarget(chip, assets()));
  const r = $derived(resolve(chip, assets()));
  const shown = $derived(Object.entries(target).filter(([, v]) => v !== ""));
  let hover = $state(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const show = () => { clearTimeout(timer); timer = setTimeout(() => (hover = true), 350); };
  const hide = () => { clearTimeout(timer); hover = false; };
  let over = $state(false);
  /** Picked up: it lifts out of the row while it is dragged. */
  let lifted = $state(false);
  const movable = $derived(index >= 0);
  function onkey(e: KeyboardEvent) {
    if (!movable || !e.altKey || (e.key !== "ArrowLeft" && e.key !== "ArrowRight")) return;
    e.preventDefault();
    moveChip(chip.key, index + (e.key === "ArrowLeft" ? -1 : 1));
  }
</script>

<!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions (a chip: focus shows what is sent; ⌥←/⌥→ reorder) -->
<span
  class="ctx"
  class:sel={index < 0}
  class:over
  class:lifted
  role="listitem"
  tabindex="0"
  aria-label="{chip.label}, {index < 0 ? 'the selected change' : kindWord(chip)}"
  data-chip={chip.key}
  draggable={movable}
  ondragstart={(e) => { e.dataTransfer?.setData("application/x-joinery-chip-move", chip.key); hide(); lifted = true; }}
  ondragend={() => (lifted = false)}
  ondragover={(e) => { if (movable && e.dataTransfer?.types.includes("application/x-joinery-chip-move")) { e.preventDefault(); e.stopPropagation(); over = true; } }}
  ondragleave={() => (over = false)}
  ondrop={(e) => { const k = e.dataTransfer?.getData("application/x-joinery-chip-move"); over = false; if (k && movable) { e.preventDefault(); e.stopPropagation(); moveChip(k, index); } }}
  onmouseenter={show}
  onmouseleave={hide}
  onfocus={show}
  onblur={hide}
  onkeydown={onkey}
>
  <span class="pic">{#if index < 0}<Icon name="target" cls="sm" />{:else if chip.image}<Thumb {project} path={chip.image} />{:else}<Icon name={chip.icon} cls="sm" />{/if}</span>
  <span class="cl">{chip.label}</span>
  {#if index >= 0}<span class="kd">{kindWord(chip)}</span>{/if}
  <button type="button" class="rm" aria-label="Remove {chip.label}" onclick={onremove}><Icon name="x" cls="sm" /></button>
  {#if hover}
    <span class="sent" role="tooltip">
      <span class="sh">Sent with your message</span>
      {#if r && (r.source !== r.resource || r.tool)}
        <span class="chain">
          {#if r.source !== r.resource}<span class="mono">{r.source.split("/").pop()}</span><Icon name="chevR" cls="sm" />{/if}
          {#if chip.part || r.part}<span>{chip.part ? (chip.part.material ? `${chip.part.object} › ${chip.part.material}` : chip.part.object) : r.part}</span>{#if r.tool}<Icon name="chevR" cls="sm" />{/if}{/if}
          {#if r.tool}<span class="tl">{target.tool || r.tool}</span>{/if}
          {#if r.recipe}<Icon name="chevR" cls="sm" /><span class="mono">{r.recipe.split("/").pop()}</span>{/if}
        </span>
      {/if}
      {#if chip.named === "gltf"}<span class="note"><Icon name="info" cls="sm" />Named from the model file: the registry didn't list this part</span>{/if}
      <span class="kv">
        {#each shown as [k, v] (k)}<span class="k mono">{k}</span><span class="v mono">{v}</span>{/each}
      </span>
    </span>
  {/if}
</span>

<style>
  .ctx { position: relative; display: inline-flex; align-items: center; gap: 6px; height: 24px; padding: 0 4px 0 2px; min-width: 0; max-width: 280px; border-radius: var(--r-sm); background: var(--bg-sunk); border: 1px solid transparent; color: var(--text-2); font-size: 12px; font-weight: 500; outline: none; transition: border-color var(--t-fast), box-shadow var(--t-fast), opacity var(--t-fast), transform var(--t-fast) var(--ease-out); }
  .ctx.lifted { opacity: .45; transform: scale(.96); }
  .ctx[draggable="true"] { cursor: grab; }
  .ctx:hover, .ctx:focus-visible { border-color: var(--line-strong); }
  .ctx:focus-visible { box-shadow: 0 0 0 2px var(--accent-soft); }
  .ctx.sel { background: var(--accent-soft); color: var(--accent-text); }
  .ctx.over { box-shadow: -2px 0 0 var(--brass); }
  .pic { flex: none; width: 20px; height: 20px; display: grid; place-items: center; overflow: hidden; border-radius: var(--r-xs); background: var(--bg-raised); color: var(--text-3); }
  .sel .pic { background: transparent; color: inherit; }
  .cl { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; color: var(--text); }
  .sel .cl { color: inherit; }
  .kd { color: var(--text-3); font-size: 11px; font-weight: 400; white-space: nowrap; flex: none; }
  .sel .kd { color: inherit; opacity: .8; }
  /* A 24px target (WCAG 2.5.8) drawn as a 16px button: the margin gives the space back. */
  .rm { width: 24px; height: 24px; margin: -4px -4px -4px -2px; display: grid; place-items: center; border-radius: var(--r-xs); color: inherit; opacity: .7; flex: none; }
  .rm:hover { opacity: 1; background: var(--bg-active); }

  /* Exactly what goes with the message for this chip. */
  .sent { position: absolute; left: 0; bottom: calc(100% + 8px); z-index: 70; width: 360px; padding: 10px 12px; display: flex; flex-direction: column; gap: 8px; cursor: default; background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-md); box-shadow: var(--shadow-lg); color: var(--text-2); font-weight: 400; animation: rise var(--t-fast) var(--ease-out); }
  .sh { font-size: 11px; color: var(--text-3); font-weight: 500; }
  .chain { display: flex; flex-wrap: wrap; align-items: center; gap: 4px; color: var(--text); font-size: 12px; }
  .chain :global(.ico) { color: var(--text-3); }
  .tl { font-weight: 500; }
  .note { display: flex; align-items: center; gap: 6px; font-size: 11px; color: var(--text-2); }
  .kv { display: grid; grid-template-columns: auto minmax(0, 1fr); gap: 2px 10px; font-size: 11px; min-width: 0; }
  .k { color: var(--text-3); }
  .v { color: var(--text-2); word-break: break-all; }
</style>
