<script lang="ts">
  // The feed drawn as a git graph (design/collab version A): sections top to bottom,
  // one 44px row per commit, grey lanes, the brass lane for a branch shared for review,
  // dashed for what isn't pulled yet, hollow nodes for what isn't pushed.
  import Avatar from "./Avatar.svelte";
  import TeamIcon, { type TeamIconName } from "./TeamIcon.svelte";
  import Icon from "../components/Icon.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import { edgePath, feedTime, firstName, layout, sections, toolsOf, type GraphCommit, type SectionId } from "../lib/teamGraph";
  import { team, type TeamActivity } from "../lib/team.svelte";

  let { data }: { data: TeamActivity } = $props();

  const ROW = 44;
  const HEAD = 28;
  const LANE = 16;
  const me = $derived(data.me?.email ?? "");
  const reviewed = $derived((data.reviews ?? []).map((r) => r.branch));
  const head = $derived(data.graph.find((c) => c.refs.includes(data.branch)) ?? data.graph.find((c) => c.where !== "incoming"));
  /** A choice waiting in Review (a teammate's version of a file) is a row of its own. */
  /** While Journeyman settles a merge (or offers its result) that is the one row; the
   *  per-file choice it stands in for comes back if the settle is stopped or discarded. */
  const settle = $derived(data.settle && ["settling", "offered", "open"].includes(data.settle.state) ? data.settle : null);
  const waiting = $derived.by(() => {
    const rows = (data.conflicts ?? [])
      .filter((c) => !(settle && (c.id === settle.id || c.team.kind === "settle")))
      .map((c): GraphCommit => ({
        commit: `conflict:${c.id}`,
        parents: head ? [head.commit] : [],
        title: c.summary,
        author: c.team.theirs,
        email: data.people.find((p) => p.name === c.team.theirs)?.email ?? c.team.theirs,
        time: team.now,
        refs: [],
        files: c.team.files.map((f) => f.path),
        tools: [],
        where: "waiting",
        branch: "",
      }));
    if (settle) {
      rows.unshift({
        commit: `settle:${settle.id}`,
        parents: head ? [head.commit] : [],
        title: settle.summary,
        author: "Journeyman",
        email: "journeyman",
        time: team.now,
        refs: [],
        files: settle.files.filter((f) => f.agent).map((f) => f.path),
        tools: [],
        where: "waiting",
        branch: "",
      });
    }
    return rows;
  });
  /** The history's name: "Shared" next to what isn't pulled yet, the base's own name under branches. */
  const history = $derived(
    data.sync === "behind" || data.sync === "diverged" ? "Shared" : data.graph.some((c) => c.where === "branch") ? data.base || "main" : "On origin",
  );
  const secs = $derived(sections(data.graph, { reviewed, waiting, historyLabel: history }));
  const rows = $derived(secs.flatMap((s) => s.rows));
  const lay = $derived(layout(rows, (c) => c.where === "branch" && reviewed.includes(c.branch)));
  /** Each row's centre, with the section headers above them. */
  const ys = $derived.by(() => {
    const out: number[] = [];
    let y = 0;
    for (const s of secs) {
      y += HEAD;
      for (const _ of s.rows) {
        out.push(y + ROW / 2);
        y += ROW;
      }
    }
    return { out, total: y };
  });
  const x = (lane: number) => 12 + lane * LANE;
  const gutter = $derived(Math.max(48, 24 + lay.width * LANE));
  const overlaps = $derived(new Set(data.branches.flatMap((b) => b.overlaps)));
  const incomingFiles = $derived(new Set(data.graph.filter((c) => c.where === "incoming").flatMap((c) => c.files)));
  const ICON: Record<SectionId, TeamIconName> = { incoming: "pull", waiting: "merge", local: "push", review: "review", working: "branch", base: "cloud" };

  function touches(c: GraphCommit): string[] {
    if (c.where === "incoming") return c.files.filter((f) => overlaps.has(f));
    if (c.where === "local" && data.sync === "diverged") return c.files.filter((f) => incomingFiles.has(f));
    return [];
  }
  function mergedFrom(c: GraphCommit): string {
    if (c.parents.length < 2) return "";
    const second = data.graph.find((g) => g.commit === c.parents[1]);
    const ref = second?.refs.find((r) => r !== data.branch)?.replace(/^origin\//, "");
    return ref ?? second?.branch ?? "";
  }
  const who = (c: GraphCommit) => (c.commit.startsWith("settle:") ? (settle?.state === "offered" ? "Journeyman · waiting for you" : "Journeyman · being made") : c.where === "waiting" ? `${firstName(c.author)}'s version` : c.email.toLowerCase() === me.toLowerCase() ? "You" : firstName(c.author));
  function sub(c: GraphCommit): string {
    const bits: string[] = [];
    const from = mergedFrom(c);
    if (from) bits.push(`merged from ${from}`);
    else if (c.where === "base" && c.refs.some((r) => r.startsWith("origin/") && r !== `origin/${data.base}`)) bits.push(c.refs.find((r) => r.startsWith("origin/"))!.replace(/^origin\//, ""));
    if (c.where === "waiting") bits.push(c.files.join(", "));
    const t = touches(c);
    if (t.length) bits.push(`changes ${t.map((f) => f.split("/").pop()).join(", ")}`);
    return bits.join(" · ");
  }
  function pick(c: GraphCommit) {
    if (c.commit.startsWith("settle:")) team.selected = { kind: "settle" };
    else if (c.where === "waiting") team.selected = { kind: "conflict", id: c.commit.slice(9) };
    else if (c.where === "branch" && c.branch) team.selected = { kind: "branch", name: c.branch };
    else team.selected = { kind: "commit", sha: c.commit };
  }
  const isSelected = (c: GraphCommit) => {
    const s = team.selected;
    return (s.kind === "commit" && s.sha === c.commit) || (s.kind === "conflict" && c.commit === `conflict:${s.id}`) || (s.kind === "settle" && c.commit.startsWith("settle:")) || (s.kind === "branch" && c.where === "branch" && c.branch === s.name && c.refs.length > 0);
  };
  /** The branch tag on a tip: yours, origin's copy of it, or a teammate's branch by its own name. */
  const tag = (c: GraphCommit) => {
    const ref = c.refs.find((r) => r === data.branch) ?? c.refs.find((r) => r === data.upstream) ?? c.refs[0] ?? (c.where === "waiting" ? data.branch : "");
    return ref.startsWith("origin/") && ref !== data.upstream && ref !== `origin/${data.base}` ? ref.slice(7) : ref;
  };
</script>

<div class="graph" style:--gutter="{gutter}px" aria-label="Commits">
  <svg class="lanes" width={gutter} height={ys.total} aria-hidden="true">
    {#each lay.edges as e, i (i)}
      <path d={edgePath(e, (r) => ys.out[r], x, ys.total)} class:dashed={e.dashed} class:shared={e.shared} class:trunk={e.lane === 0 && !e.dashed && !e.shared} />
    {/each}
    {#each rows as c, i (c.commit)}
      <circle cx={x(lay.lanes[i])} cy={ys.out[i]} r={c.parents.length > 1 ? 4.5 : 3.5} class="node {c.where}" class:merge={c.parents.length > 1} class:shared={c.where === "branch" && reviewed.includes(c.branch)} />
    {/each}
  </svg>
  {#each secs as s (s.id)}
    <div class="sec" data-section={s.id}><TeamIcon name={ICON[s.id]} size={13} /><span>{s.label}{#if s.id !== "base" && s.id !== "working"}{` · ${s.count}`}{/if}</span><i></i></div>
    {#each s.rows as c (c.commit)}
      {@const shared = s.id === "review"}
      {@const t = touches(c)}
      <button class="row" class:sel={isSelected(c)} aria-current={isSelected(c) ? "true" : undefined} onclick={() => pick(c)}>
        <span class="main">
          <span class="line1">
            {#if tag(c)}<span class="btag" class:shared={shared || c.where === "waiting"}><TeamIcon name="branch" size={11} />{tag(c)}</span>{/if}
            <span class="title">{c.title}</span>
          </span>
          <span class="line2"><Avatar name={c.author} email={c.email} {me} /><span>{who(c)}{#if sub(c)}{` · ${sub(c)}`}{/if}</span></span>
        </span>
        <span class="end">
          {#if t.length && c.where === "incoming"}<span class="warn" title="You changed this too"><Icon name="warn" cls="sm" /></span>{/if}
          {#each toolsOf(c) as tool (tool)}<ToolGlyph {tool} />{/each}
          <span class="time num">{c.where === "waiting" ? "now" : feedTime(c.time, team.now)}</span>
        </span>
      </button>
    {/each}
  {/each}
</div>

<style>
  .graph { position: relative; padding-left: var(--gutter); }
  .lanes { position: absolute; left: 0; top: 0; overflow: visible; pointer-events: none; }
  .lanes path { fill: none; stroke: var(--text-3); stroke-width: 1.5; }
  .lanes path.trunk { stroke: var(--text-2); stroke-width: 2; }
  .lanes path.shared { stroke: var(--pending); }
  .lanes path.dashed { stroke-dasharray: 3 3; }
  .node { fill: var(--text-2); stroke: var(--bg); stroke-width: 2; }
  .node.local { fill: var(--bg); stroke: var(--text-2); stroke-width: 1.5; }
  .node.incoming, .node.waiting { fill: var(--bg); stroke: var(--text-3); stroke-width: 1.5; stroke-dasharray: 2 2; }
  .node.waiting, .node.shared { stroke: var(--pending); }
  .node.shared:not(.waiting) { fill: var(--pending); }
  .node.merge { fill: var(--bg); stroke: var(--text-2); stroke-width: 1.5; }
  .sec { height: 28px; display: flex; align-items: center; gap: 6px; color: var(--text-3); font-size: 12px; }
  .sec i { flex: 1; height: 1px; background: var(--line); margin-left: 6px; }
  .row { display: flex; align-items: center; gap: 12px; width: 100%; height: 44px; padding: 0 8px; margin-left: -8px; border-radius: var(--r-sm); text-align: left; transition: background var(--t-fast); }
  .row:hover { background: var(--bg-hover); }
  .row.sel { background: var(--bg-active); }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; }
  .line1, .line2 { display: flex; align-items: center; gap: 6px; min-width: 0; white-space: nowrap; }
  .title { font-size: 13.5px; font-weight: 500; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
  .line2 { font-size: 12px; color: var(--text-3); }
  .line2 > span:last-child { overflow: hidden; text-overflow: ellipsis; }
  .btag { display: inline-flex; align-items: center; gap: 4px; height: 18px; padding: 0 7px; border: 1px solid var(--line-strong); border-radius: var(--r-full); font-family: var(--mono); font-size: 11px; color: var(--text-2); flex: none; }
  .btag.shared { border-color: var(--pending); color: var(--pending-text); }
  .end { display: flex; align-items: center; gap: 4px; flex: none; color: var(--text-3); font-size: 12px; }
  .warn { color: var(--pending-text); display: inline-flex; margin-right: 4px; }
  .time { min-width: 64px; text-align: right; margin-left: 4px; }
</style>
