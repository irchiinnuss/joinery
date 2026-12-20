<script lang="ts" module>
  /** Which sections and groups are open, kept while the app runs (like Godot, a folded group
   *  stays folded on the next node of that class). Keyed "Node3D" or "Node3D/Transform". */
  export const folds: Record<string, boolean> = $state({});
</script>

<script lang="ts">
  import Icon from "../components/Icon.svelte";
  import { expand } from "../lib/motion";
  import type { InspectProp, InspectSection } from "./api";
  import { H, T, TUPLES, editable, rangeOf } from "./inspect";
  import InspectorField from "./InspectorField.svelte";
  import InspectorSections from "./InspectorSections.svelte";
  import { scene, setProps } from "./state.svelte";

  /** A list of Inspector sections (the node's, or a built-in resource's opened in place), each
   *  with its groups and rows. `q`: the filter, which opens everything it matches. */
  let { sections, sub = [], q = "", why }: { sections: InspectSection[]; sub?: string[]; q?: string; why: string } = $props();

  const matches = (p: InspectProp, s: string) => !s || p.label.toLowerCase().includes(s) || p.name.toLowerCase().includes(s) || p.group.toLowerCase().includes(s);
  /** A resource opened in place whose own properties match keeps its row (and opens). */
  const deep = (p: InspectProp, s: string): boolean => !!p.res?.sections?.some((x) => x.props.some((c) => matches(c, s) || deep(c, s)));
  const view = $derived.by(() => {
    const s = q.trim().toLowerCase();
    return sections
      .map((sec) => {
        const props = sec.props.filter((p) => matches(p, s) || deep(p, s));
        const groups: { key: string; name: string; open: boolean; props: InspectProp[] }[] = [];
        for (const p of props) {
          const name = [p.group, p.subgroup].filter(Boolean).join(" · ");
          const key = `${sec.category}/${name}`;
          // As Godot: a group named again later (or plain rows after a group ends) joins the one it has.
          const g = groups.find((x) => x.key === key);
          if (g) g.props.push(p);
          else groups.push({ key, name, open: OPEN_GROUPS.has(p.group) || sub.length > 0, props: [p] });
        }
        return { category: sec.category, open: sec.category !== "Node", groups, count: props.length };
      })
      .filter((sec) => sec.count > 0);
  });
  /** As Godot: every class open but plain Node's; groups folded but a node's place (and a
   *  resource opened in place, which was asked for). */
  const OPEN_GROUPS = new Set(["Transform"]);
  const open = (key: string, dflt: boolean) => (q.trim() ? true : (folds[key] ?? dflt));
  const toggle = (key: string, dflt: boolean) => (folds[key] = !open(key, dflt));

  /** Big editors (a grid of numbers, layers, a long text) take the row's whole width. */
  function wide(p: InspectProp): boolean {
    const t = TUPLES[p.type];
    if (t) return t.axes.length > t.cols || t.cols > 3;
    return !!p.layers || (p.type === T.STRING && p.hint === H.MULTILINE) || (p.type === T.INT && p.hint === H.FLAGS);
  }
  const who = () => scene.inspected?.name ?? "";
  const revertable = (p: InspectProp) => p.changed && editable(p) && !why;
  function reset(p: InspectProp) {
    void setProps({ [p.name]: null }, `Reset ${p.label} of ${who()}`, { sub });
  }
  const isOpen = (p: InspectProp) => scene.inspectOpen.some((o) => o.length === sub.length + 1 && o.every((x, i) => x === (i < sub.length ? sub[i] : p.name)));
</script>

{#each view as s (s.category)}
  {@const sk = `${sub.length ? "sub:" : ""}${s.category}`}
  <section class="sec" class:nested={sub.length > 0}>
    {#if !(sub.length && view.length === 1)}
      <button class="sh" aria-expanded={open(sk, s.open)} onclick={() => toggle(sk, s.open)}>
        <Icon name="chevR" cls="sm {open(sk, s.open) ? 'rot' : ''}" /><span class="nm">{s.category}</span>
        {#if q.trim()}<span class="n t3">{s.count}</span>{/if}
      </button>
    {/if}
    {#if open(sk, s.open) || (sub.length && view.length === 1)}
      <div transition:expand={{ duration: 160 }}>
        {#each s.groups as g (g.key)}
          {@const gk = `${sub.length ? "sub:" : ""}${g.key}`}
          {#if g.name}
            <button class="gh" aria-expanded={open(gk, g.open)} onclick={() => toggle(gk, g.open)}><Icon name="chevR" cls="sm {open(gk, g.open) ? 'rot' : ''}" />{g.name}</button>
          {/if}
          {#if !g.name || open(gk, g.open)}
            <div class="props" class:inset={!!g.name}>
              {#each g.props as p (p.name)}
                <div class="row" class:wide={wide(p)} class:changed={p.changed} data-prop={p.name}>
                  <span class="lbl" title="{p.name}{p.default !== undefined && p.changed ? ` (default ${p.default})` : ''}">{p.label}{#if TUPLES[p.type] && rangeOf(p).unit}<span class="unit">{rangeOf(p).unit}</span>{/if}</span>
                  <div class="ed"><InspectorField {p} {sub} {why} /></div>
                  {#if revertable(p)}
                    <button class="rev" aria-label="Reset {p.label} to its default" title="Reset to {p.default ?? 'its default'}" onclick={() => reset(p)}><Icon name="revert" cls="sm" /></button>
                  {:else}<span class="rev-gap" aria-hidden="true"></span>{/if}
                </div>
                {#if p.res?.sections && isOpen(p)}
                  <div class="inner" transition:expand={{ duration: 160 }}>
                    <InspectorSections sections={p.res.sections} sub={[...sub, p.name]} {q} {why} />
                  </div>
                {/if}
              {/each}
            </div>
          {/if}
        {/each}
      </div>
    {/if}
  </section>
{/each}

<style>
  .sh { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 4px; width: 100%; height: 28px; padding: 0 10px 0 6px; font-weight: 500; font-size: 12px; color: var(--text); background: var(--bg-side); border-bottom: 1px solid var(--divider); text-align: left; }
  .sec:not(:first-child) > .sh { border-top: 1px solid var(--divider); margin-top: -1px; }
  .nested > .sh { position: static; height: 24px; background: transparent; border: 0; color: var(--text-2); font-weight: 500; }
  .sh .nm { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .sh .n { font-size: 11px; font-variant-numeric: tabular-nums; }
  .gh { display: flex; align-items: center; gap: 4px; width: 100%; height: 24px; padding: 0 8px 0 12px; color: var(--text-2); text-align: left; font-size: 12px; }
  .sh:hover, .gh:hover { background: var(--bg-hover); }
  .sh :global(.ico), .gh :global(.ico) { color: var(--text-3); transition: transform var(--t-fast) var(--ease-out); }
  .sh :global(.ico.rot), .gh :global(.ico.rot) { transform: rotate(90deg); }
  .props { padding: 2px 0 4px; }
  .props.inset { padding-left: 8px; }
  .row { display: grid; grid-template-columns: minmax(0, 0.8fr) minmax(0, 1.4fr) 20px; align-items: center; column-gap: 6px; row-gap: 3px; min-height: 28px; padding: 2px 6px 2px 14px; }
  .row.wide { grid-template-columns: minmax(0, 1fr) 20px; padding-top: 4px; padding-bottom: 4px; }
  .row.wide .ed { grid-column: 1 / -1; grid-row: 2; }
  .row:hover { background: color-mix(in srgb, var(--bg-hover) 55%, transparent); }
  .lbl { color: var(--text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 12px; user-select: none; }
  .row.changed .lbl { color: var(--text); }
  /* A row of numbers has no room for its unit in each: it sits by the name. */
  .unit { margin-left: 5px; color: var(--text-3); font-size: 11px; }
  .ed { display: flex; align-items: center; gap: 4px; min-width: 0; }
  .ed :global(.input) { width: 100%; min-width: 0; }
  .rev { width: 20px; height: 20px; display: inline-grid; place-items: center; border-radius: var(--r-sm); color: var(--text-3); }
  .rev:hover { color: var(--text); background: var(--bg-hover); }
  .rev-gap { width: 20px; }
  .inner { margin: 0 6px 6px 20px; padding: 2px 0; border-left: 2px solid var(--brass-line); background: color-mix(in srgb, var(--bg-sunk) 50%, transparent); border-radius: 0 var(--r-sm) var(--r-sm) 0; }
  .inner :global(.row) { padding-left: 8px; }
</style>
