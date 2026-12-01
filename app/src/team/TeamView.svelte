<script lang="ts">
  // The Team tab's centre (ADR 0100, design/collab version A): the sync bar with
  // Pull / Push / Fetch, what Pull will ask of you before you pull, and the feed as
  // a branch-line graph. "Resolve myself" on a waiting file fills it with the chooser.
  import Icon from "../components/Icon.svelte";
  import Graph from "./Graph.svelte";
  import AssetChooser from "./AssetChooser.svelte";
  import SceneResolver from "./SceneResolver.svelte";
  import TeamIcon, { type TeamIconName } from "./TeamIcon.svelte";
  import { ago, firstName } from "../lib/teamGraph";
  import { chatBranch, loadTeam, runTeam, team } from "../lib/team.svelte";
  import { app } from "../lib/store.svelte";

  const d = $derived(team.data);
  const upstream = $derived(d?.upstream || `origin/${d?.branch ?? "main"}`);
  const mates = $derived((d?.people ?? []).filter((p) => !p.me).length);
  const ahead = $derived(d?.ahead ?? 0);
  const behind = $derived(d?.behind ?? 0);
  const theirs = $derived(d?.conflicts?.[0]?.team.theirs ?? "");
  const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

  /** The sync bar's words for each state (ADR 0100 §2). */
  const status = $derived.by((): { icon: TeamIconName; words: string; note: string; tone: "" | "pending" } => {
    if (!d) return { icon: "cloud", words: "", note: "", tone: "" };
    const s = d.settle;
    if (s && (s.state === "settling" || s.state === "open")) return { icon: "merge", words: `Journeyman is settling ${firstName(s.theirs)}'s changes`, note: "Push waits until you accept", tone: "pending" };
    if (s && s.state === "offered") return { icon: "merge", words: "Journeyman settled the merge", note: "Review it; push waits until you accept", tone: "pending" };
    if (d.state === "waiting") return { icon: "merge", words: `${firstName(theirs)}'s version waits for you`, note: "Push waits until you decide", tone: "pending" };
    if (d.state === "offline") return { icon: "offline", words: "Can't reach origin", note: ahead ? `${plural(ahead, "change")} push when it's back` : "", tone: "" };
    switch (d.sync) {
      case "ahead": return { icon: "up", words: `Ahead of ${upstream}`, note: "", tone: "" };
      case "behind": return { icon: "down", words: `Behind ${upstream}`, note: "", tone: "pending" };
      case "diverged": return { icon: "diverged", words: `Ahead and behind ${upstream}`, note: "Pull first, then push", tone: "pending" };
      case "unpublished": return { icon: "branch", words: "Only on this computer", note: `${d.branch} isn't on origin yet`, tone: "" };
      case "detached": return { icon: "branch", words: "Not on a branch", note: "Switch to a branch to pull or push", tone: "" };
      default: return { icon: "check", words: `Up to date with ${upstream}`, note: "", tone: "" };
    }
  });
  /** One primary action: Pull when behind (also when diverged: never a force push), else Push. */
  const primary = $derived.by((): { kind: "pull" | "push" | "fetch"; label: string; n: number } | null => {
    if (!d) return null;
    if (d.state === "offline") return { kind: "fetch", label: "Try again", n: 0 };
    if (d.state === "waiting") return null;
    if (behind) return { kind: "pull", label: "Pull", n: behind };
    if (ahead || d.sync === "unpublished") return { kind: "push", label: "Push", n: ahead };
    return null;
  });
  const onBase = $derived(!!d && d.branch === (d.base || "main"));
  const shareable = $derived(!!d && !onBase && !!d.branch && d.state !== "offline" && d.state !== "waiting" && !(d.reviews ?? []).some((r) => r.branch === d.branch));
  /** Who changed the files you also changed, before you pull (ADR 0100 §2). */
  const forecast = $derived.by(() => {
    if (!d || !behind) return null;
    const files = d.branches.find((b) => b.name === d.branch)?.overlaps ?? [];
    if (!files.length) return null;
    const names = [...new Set(d.graph.filter((c) => c.where === "incoming" && c.files.some((f) => files.includes(f))).map((c) => firstName(c.author)))];
    return { who: names.length ? names.join(" and ") : "Your teammates", files: files.slice(0, 3).map((f) => f.split("/").pop() ?? f) };
  });

  // ---- branch picker: switch, or "Work on a branch" (opt-in, ADR 0100 §3) ----
  let menu = $state(false);
  let naming = $state(false);
  let name = $state("");
  function startNaming() {
    const chat = app.chats.find((c) => c.id === app.chatId);
    name = chatBranch(chat?.title ?? "");
    naming = true;
    menu = false;
  }
  async function start() {
    const out = await runTeam({ kind: "start_branch", value: name.trim() });
    if (out) naming = false;
  }
  // ---- share the current branch for review ----
  let sharing = $state(false);
  let note = $state("");
  async function share() {
    const out = await runTeam({ kind: "share", value: { reviewers: [], note } });
    if (out) {
      sharing = false;
      note = "";
    }
  }
  const busy = $derived(!!team.running);
  /** "Resolve myself" on a choice that is only scenes opens the scene resolver. */
  const resolving = $derived(team.resolving ? d?.conflicts?.find((c) => c.id === team.resolving) : undefined);
  const scene = $derived(resolving && resolving.team.files.every((f) => f.kind === "scene") ? resolving.team.files[0]?.path : "");
  const progress = $derived(team.step || (team.running ? "Working…" : ""));
</script>

<svelte:window onmousedown={(e) => { if (menu && !(e.target as HTMLElement).closest(".bmenu")) menu = false; }} />

<div class="team">
  {#if team.resolving && resolving && scene}
    <SceneResolver conflict={resolving} path={scene} />
  {:else if team.resolving}
    <AssetChooser id={team.resolving} />
  {:else}
    <h2 class="sr-only">Team</h2>
    {#if !d}
      <div class="pad"><div class="skel-list" role="status" aria-label="Loading the team…">{#each [0, 1, 2, 3] as i (i)}<span class="skel" style:height="36px"></span>{/each}</div></div>
    {:else if d.state === "no-remote"}
      <div class="unshared">
        <TeamIcon name="share" size={20} />
        <h3>This project isn't shared yet</h3>
        <p>Share it first. Then teammates' branches, reviews and locks show here.</p>
        <button class="btn primary" onclick={() => (team.shareOpen = true)}>Share with a team…</button>
      </div>
    {:else}
      <div class="sync" role="group" aria-label="Sync">
        <div class="bmenu">
          <button class="btn sm" aria-haspopup="menu" aria-expanded={menu} aria-label="Branch {d.branch}" disabled={busy} onclick={() => (menu = !menu)}><TeamIcon name="branch" size={13} /><span class="mono">{d.branch || "no branch"}</span><Icon name="chevD" cls="sm" /></button>
          {#if menu}
            <div class="menu" role="menu">
              {#each d.local_branches ?? [] as b (b)}
                <button class="menu-item" role="menuitem" onclick={() => { menu = false; if (b !== d.branch) void runTeam({ kind: "switch_branch", value: b }); }}><TeamIcon name="branch" size={13} /><span class="label mono">{b}</span>{#if b === d.branch}<Icon name="check" cls="sm cur" />{/if}</button>
              {/each}
              <div class="menu-sep"></div>
              <button class="menu-item" role="menuitem" onclick={startNaming}><Icon name="plus" /><span class="label">Work on a branch…</span></button>
            </div>
          {/if}
        </div>
        {#if progress}
          <span class="state" role="status"><Icon name="loader" cls="sm spin" /><span>{progress}</span></span>
        {:else}
          <span class="state" class:pending={status.tone === "pending"} role="status"><TeamIcon name={status.icon} size={13} /><span>{status.words}</span>{#if status.note}<span class="note">{status.note}</span>{/if}</span>
        {/if}
        <span class="sub num">{plural(mates, "teammate")}{#if d.last_fetch}{` · fetched ${ago(d.last_fetch, team.now)}`}{/if}</span>
        <span class="sp"></span>
        {#if d.state !== "offline"}<button class="btn sm ghost" disabled={busy} onclick={() => void runTeam({ kind: "fetch" })}><TeamIcon name="fetch" size={13} />Fetch</button>{/if}
        {#if shareable}<button class="btn sm" disabled={busy} onclick={() => (sharing = !sharing)}><TeamIcon name="shareBranch" size={13} />Share for review…</button>{/if}
        {#if d.sync === "diverged" && d.state !== "offline"}<button class="btn sm" disabled title="Pull first, then push">Push {ahead}</button>{/if}
        {#if primary}
          <button class="btn sm go" class:primary={primary.kind !== "fetch"} disabled={busy} onclick={() => void runTeam({ kind: primary.kind })}><TeamIcon name={primary.kind === "fetch" ? "fetch" : primary.kind} size={13} />{primary.label}{#if primary.n}<span class="n num">{primary.n}</span>{/if}</button>
        {/if}
      </div>
      {#if naming}
        <form class="strip" onsubmit={(e) => { e.preventDefault(); void start(); }}>
          <TeamIcon name="branch" />
          <span>This chat's accepted changes land on a branch of their own.</span>
          <input class="input sm mono" aria-label="Branch name" bind:value={name} />
          <button type="button" class="btn sm ghost" onclick={() => (naming = false)}>Cancel</button>
          <button class="btn sm primary" disabled={!name.trim() || busy}>Start branch</button>
        </form>
      {/if}
      {#if sharing}
        <form class="strip" onsubmit={(e) => { e.preventDefault(); void share(); }}>
          <TeamIcon name="review" />
          <span>Push <span class="mono">{d.branch}</span> and ask teammates to review it.</span>
          <input class="input sm" aria-label="Note for reviewers" placeholder="A note for reviewers (optional)" bind:value={note} />
          <button type="button" class="btn sm ghost" onclick={() => (sharing = false)}>Cancel</button>
          <button class="btn sm primary" disabled={busy}>Share</button>
        </form>
      {/if}
      <div class="scroll">
        <div class="pad">
          {#if forecast}
            <div class="forecast" role="note"><Icon name="warn" cls="sm" /><p>{forecast.who} changed {#each forecast.files as f, i (f)}{#if i}{i === forecast.files.length - 1 ? " and " : ", "}{/if}<span class="mono">{f}</span>{/each}, which you also changed. {app.agent ? "Journeyman settles them after the pull, and you review the result." : "Pull keeps your version and puts theirs in Review, for you to choose."}</p></div>
          {:else if d.state === "offline"}
            <div class="offline" role="note"><TeamIcon name="offline" /><span>Working offline. Accepted changes still commit here.</span><button class="link" onclick={() => void loadTeam()}>Refresh</button></div>
          {/if}
          {#if d.graph.length}
            <Graph data={d} />
          {:else}
            <p class="empty">Nothing on origin yet. Push to share the project.</p>
          {/if}
        </div>
      </div>
    {/if}
  {/if}
</div>

<style>
  /* The view's title is for screen readers only; on the type scale all the same. */
  .sr-only { font-size: 14px; font-weight: 500; }
  .team { display: flex; flex-direction: column; min-height: 0; height: 100%; }
  .sync .sub { color: var(--text-3); font-size: 12px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .sync { display: flex; align-items: center; gap: 8px; height: 48px; padding: 0 20px; border-bottom: 1px solid var(--line); flex: none; }
  .state { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 500; color: var(--text); min-width: 0; white-space: nowrap; }
  .state.pending { color: var(--pending-text); }
  .state .note { color: var(--text-3); font-weight: 400; margin-left: 6px; overflow: hidden; text-overflow: ellipsis; }
  .sp { flex: 1; }
  .go .n { margin-left: 4px; }
  .bmenu { position: relative; }
  .bmenu .menu { position: absolute; left: 0; top: calc(100% + 4px); z-index: 20; min-width: 240px; }
  .bmenu :global(.cur) { color: var(--accent-text); margin-left: auto; }
  .strip { display: flex; align-items: center; gap: 8px; padding: 8px 20px; border-bottom: 1px solid var(--line); font-size: 13px; color: var(--text-2); flex: none; flex-wrap: wrap; }
  .strip .input { flex: 1; min-width: 180px; }
  .scroll { flex: 1; min-height: 0; overflow: auto; }
  .pad { padding: 12px 20px 24px; }
  .forecast { display: flex; gap: 10px; align-items: flex-start; padding: 10px 14px; margin-bottom: 8px; border-radius: var(--r-md); background: var(--pending-soft); color: var(--text); font-size: 13px; line-height: 1.5; }
  .forecast :global(.ico) { color: var(--pending-text); margin-top: 3px; flex: none; }
  .forecast p { margin: 0; }
  .offline { display: flex; align-items: center; gap: 8px; padding: 6px 0 12px; margin-bottom: 8px; border-bottom: 1px solid var(--line); color: var(--text-2); font-size: 13px; }
  .offline .link { margin-left: auto; font-size: 12px; }
  .empty { color: var(--text-3); font-size: 13px; }
  .unshared { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center; color: var(--text-2); }
  .unshared h3 { font-size: 15px; font-weight: 600; color: var(--text); margin: 4px 0 0; }
  .unshared p { font-size: 13px; max-width: 320px; margin: 0 0 8px; }
  .skel-list { display: flex; flex-direction: column; gap: 8px; }
  :global(.spin) { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
</style>
