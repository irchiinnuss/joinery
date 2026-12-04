<script lang="ts">
  // "Resolve myself" for a scene you both changed (ADR 0100 §6): the node merge already
  // took every property only one of you changed; what's left are the properties you both
  // changed. Each node: Yours / Theirs / Mix, and per property the value to keep. It opens
  // on Journeyman's picks when it settled first. Apply writes the scene into the waiting
  // change, which is then accepted through Review like any choice.
  import Avatar from "./Avatar.svelte";
  import TeamIcon from "./TeamIcon.svelte";
  import { firstName } from "../lib/teamGraph";
  import { applyScenePicks, team, type ScenePickItem, type TeamConflict } from "../lib/team.svelte";

  let { conflict, path }: { conflict: TeamConflict; path: string } = $props();
  const d = $derived(team.data);
  const file = $derived(conflict.team.files.find((f) => f.path === path));
  const picks = $derived(file?.picks ?? []);
  const theirs = $derived(firstName(conflict.team.theirs));
  const keyOf = (p: ScenePickItem) => `${p.section}\u001f${p.key}`;
  /** Journeyman's choices for this scene, when it settled first and you chose to resolve. */
  const journeyman = $derived(d?.settle?.id === conflict.id ? d.settle.picks.find((p) => p.path === path) : undefined);

  let choices = $state<Record<string, "mine" | "theirs">>({});
  let seeded = "";
  $effect(() => {
    const seed = `${conflict.id}:${path}`;
    if (seeded === seed) return;
    seeded = seed;
    const start: Record<string, "mine" | "theirs"> = {};
    for (const p of picks) start[keyOf(p)] = journeyman?.choices?.[keyOf(p)] ?? file?.chosen?.[keyOf(p)] ?? "mine";
    choices = start;
  });

  /** The nodes (and resources) that hold picks, in the scene's order. */
  const nodes = $derived.by(() => {
    const out: { section: string; label: string; picks: ScenePickItem[] }[] = [];
    for (const p of picks) {
      let n = out.find((x) => x.section === p.section);
      if (!n) out.push((n = { section: p.section, label: p.label, picks: [] }));
      n.picks.push(p);
    }
    return out;
  });
  let current = $state("");
  const node = $derived(nodes.find((n) => n.section === current) ?? nodes[0]);
  function mode(n: { picks: ScenePickItem[] }): "mine" | "theirs" | "mix" {
    const sides = new Set(n.picks.map((p) => choices[keyOf(p)] ?? "mine"));
    return sides.size > 1 ? "mix" : sides.has("theirs") ? "theirs" : "mine";
  }
  function all(n: { picks: ScenePickItem[] }, side: "mine" | "theirs") {
    for (const p of n.picks) choices[keyOf(p)] = side;
  }
  const show = (v: string | null) => (v === null ? "—" : v === "kept" ? "kept" : v === "removed" ? "removed" : v === "changed" ? "changed" : v);
  const name = (k: string) => (k === "@section" ? "the node itself" : k.startsWith("@") ? k.slice(1) : k);
  let busy = $state(false);
  async function apply() {
    busy = true;
    try {
      await applyScenePicks(conflict.id, path, { ...choices });
    } finally {
      busy = false;
    }
  }
  const index = $derived(node ? nodes.indexOf(node) : -1);
</script>

<header class="ahead">
  <button class="btn sm ghost" onclick={() => (team.resolving = "")}><TeamIcon name="back" size={13} />Back to the feed</button>
  <h1 class="mono">{path}</h1>
</header>
<div class="resolver">
  <nav class="tree" aria-label="Nodes you both changed">
    <div class="capt">Nodes</div>
    {#each nodes as n (n.section)}
      <button class="tn" class:sel={n === node} onclick={() => (current = n.section)}>
        <span class="dot"></span><span class="nm mono">{n.label}</span><span class="why">{mode(n) === "mix" ? "Mix" : mode(n) === "theirs" ? theirs : "Yours"}</span>
      </button>
    {/each}
  </nav>
  {#if node}
    <section class="card" aria-label="Properties of {node.label}">
      <div class="top"><b class="mono">{node.label}</b><span class="t3">{index + 1} of {nodes.length}</span></div>
      <div class="grid" role="table">
        <div class="h" role="columnheader"></div>
        <div class="h" role="columnheader">Before</div>
        <div class="h" role="columnheader"><Avatar name="You" email={d?.me?.email ?? ""} me={d?.me?.email ?? ""} />Yours</div>
        <div class="h" role="columnheader"><Avatar name={conflict.team.theirs} email={d?.people.find((p) => p.name === conflict.team.theirs)?.email ?? ""} />{theirs}'s</div>
        {#each node.picks as p (keyOf(p))}
          <div class="k mono" role="rowheader">{name(p.key)}</div>
          <div class="v mono">{show(p.base)}</div>
          <button class="v mono pickable" class:pick={choices[keyOf(p)] !== "theirs"} aria-pressed={choices[keyOf(p)] !== "theirs"} aria-label="Keep yours for {name(p.key)}" onclick={() => (choices[keyOf(p)] = "mine")}>{show(p.mine)}</button>
          <button class="v mono pickable" class:pick={choices[keyOf(p)] === "theirs"} aria-pressed={choices[keyOf(p)] === "theirs"} aria-label="Use {theirs}'s for {name(p.key)}" onclick={() => (choices[keyOf(p)] = "theirs")}>{show(p.theirs)}</button>
        {/each}
      </div>
      <div class="choice" role="group" aria-label="Whole node">
        <button class:on={mode(node) === "mine"} onclick={() => all(node, "mine")}>Yours</button>
        <button class:on={mode(node) === "theirs"} onclick={() => all(node, "theirs")}>{theirs}'s</button>
        <span class:on={mode(node) === "mix"} aria-hidden="true">Mix</span>
      </div>
      {#if journeyman}
        <div class="suggest"><b>Journeyman's pick</b><span>{journeyman.reason}</span></div>
      {/if}
    </section>
  {/if}
</div>
<footer class="foot">
  <span class="t3">Everything else in the scene was changed by one of you and is taken as it is.</span>
  {#if index >= 0 && index < nodes.length - 1}<button class="btn" onclick={() => (current = nodes[index + 1].section)}>Next: {nodes[index + 1].label}</button>{/if}
  <button class="btn primary" disabled={busy || !nodes.length} onclick={() => void apply()}>Use these picks</button>
</footer>

<style>
  .ahead { display: flex; align-items: center; gap: 12px; height: var(--header); padding: 0 20px; border-bottom: 1px solid var(--line); flex: none; }
  .ahead h1 { margin: 0; font-size: 13px; font-weight: 500; }
  .resolver { flex: 1; min-height: 0; display: grid; grid-template-columns: 220px 1fr; overflow: hidden; }
  .tree { border-right: 1px solid var(--line); overflow: auto; padding: 12px 8px; display: flex; flex-direction: column; gap: 2px; }
  .capt { color: var(--text-3); font-size: 12px; padding: 2px 8px 6px; }
  .tn { display: flex; align-items: center; gap: 8px; height: 28px; padding: 0 8px; border-radius: var(--r-sm); text-align: left; font-size: 13px; color: var(--text-2); }
  .tn:hover { background: var(--bg-hover); }
  .tn.sel { background: var(--bg-selected, var(--bg-hover)); color: var(--text); }
  .tn .dot { width: 6px; height: 6px; border-radius: 50%; background: var(--pending); flex: none; }
  .tn .nm { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tn .why { font-size: 11px; color: var(--text-3); }
  .card { overflow: auto; padding: 16px 20px; display: flex; flex-direction: column; gap: 16px; }
  .top { display: flex; align-items: center; gap: 10px; font-size: 15px; }
  .top b { font-weight: 500; flex: 1; }
  .grid { display: grid; grid-template-columns: minmax(120px, auto) 1fr 1fr 1fr; gap: 4px 8px; font-size: 12.5px; align-items: stretch; }
  .h { color: var(--text-3); font-size: 12px; display: flex; align-items: center; gap: 6px; padding: 0 8px 4px; }
  .k { color: var(--text-2); padding: 6px 8px; }
  .v { padding: 6px 8px; border-radius: var(--r-sm); border: 1px solid transparent; text-align: left; overflow-wrap: anywhere; white-space: pre-wrap; color: var(--text-2); }
  .pickable:hover { border-color: var(--line-strong); }
  .pick { border-color: var(--brass); color: var(--text); background: var(--bg-raised); }
  .choice { display: inline-flex; border: 1px solid var(--line-strong); border-radius: var(--r-full); padding: 2px; align-self: flex-start; }
  .choice > * { height: 26px; padding: 0 12px; border-radius: var(--r-full); font-size: 12.5px; color: var(--text-2); display: inline-flex; align-items: center; }
  .choice .on { background: var(--bg-hover); color: var(--text); }
  .suggest { display: flex; flex-direction: column; gap: 2px; padding: 10px 14px; border-radius: var(--r-md); border: 1px solid var(--line); background: var(--bg-raised); font-size: 13px; color: var(--text-2); }
  .suggest b { font-weight: 500; color: var(--text); }
  .foot { display: flex; align-items: center; gap: 8px; padding: 12px 20px; border-top: 1px solid var(--line); flex: none; }
  .foot .t3 { flex: 1; color: var(--text-3); font-size: 12px; }
  .foot .btn { height: 32px; padding: 0 14px; }
</style>
