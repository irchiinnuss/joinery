<script lang="ts">
  // The Team tab's right pane: teammates and locks by default; a teammate's branch
  // (shared for review or not) with "Accept into main"; one commit; or a teammate's
  // version waiting for your choice (Use theirs / Keep mine / Resolve myself).
  import { convertFileSrc } from "@tauri-apps/api/core";
  import Avatar from "./Avatar.svelte";
  import TeamIcon from "./TeamIcon.svelte";
  import Icon from "../components/Icon.svelte";
  import { ago, firstName } from "../lib/teamGraph";
  import { acceptIntoMain, cancelAcceptIntoMain, decideSettle, resolveSettleMyself, runTeam, settleChange, settleConflict, settleNow, stopSettle, team } from "../lib/team.svelte";

  const d = $derived(team.data);
  const me = $derived(d?.me?.email ?? "");
  const reviewed = $derived(new Set((d?.reviews ?? []).map((r) => r.branch)));
  const sel = $derived(team.selected);
  const people = $derived((d?.people ?? []).filter((p) => !p.me));
  const theirLocks = $derived((d?.locks ?? []).filter((l) => !l.mine));
  const claims = $derived((d?.claims ?? []).filter((c) => c.email.toLowerCase() !== me.toLowerCase()));
  const lockOwner = (owner: string) => people.find((p) => firstName(p.name).toLowerCase() === owner.toLowerCase() || p.email.split("@")[0].toLowerCase() === owner.toLowerCase());

  /** A person's newest branch, and its changes' titles. */
  function work(branches: string[]) {
    const own = (d?.branches ?? []).filter((b) => branches.includes(b.name)).sort((a, b) => b.time - a.time);
    const top = own.find((b) => b.name !== d?.base) ?? own[0];
    return { branch: top?.name ?? "", titles: (top?.changes ?? []).map((c) => c.title).slice(0, 3) };
  }

  const branch = $derived(sel.kind === "branch" ? d?.branches.find((b) => b.name === sel.name) : undefined);
  const request = $derived(branch ? d?.reviews?.find((r) => r.branch === branch.name) : undefined);
  const commit = $derived(sel.kind === "commit" ? d?.graph.find((c) => c.commit === sel.sha) : undefined);
  const conflict = $derived(sel.kind === "conflict" ? d?.conflicts?.find((c) => c.id === sel.id) : undefined);
  const clean = $derived(branch ? branch.files.filter((f) => !branch.overlaps.includes(f)).length : 0);
  let tab = $state<"change" | "files">("change");
  const pic = (p?: string) => (p ? convertFileSrc(p) : "");
  const accepting = $derived(team.running === "accept_branch");
  let said = $state("");
  async function sendComment() {
    if (!branch) return;
    const out = await runTeam({ kind: "comment", value: { branch: branch.name, text: said.trim(), path: null } });
    if (out) said = "";
  }
  const settle = $derived(sel.kind === "settle" ? settleNow() : null);
  const settled = $derived(settle ? settleChange() : undefined);
  const OUTCOME: Record<string, string> = { "keep-mine": "Yours kept", "keep-theirs": "Theirs kept", merged: "Merged", replayed: "Replayed in its tool" };
  const KIND: Record<string, string> = { text: "Text", scene: "Scene", binary: "Asset", lock: "Asset records", document: "Yours to approve" };
  const failing = $derived((settled?.team.checks ?? []).filter((c) => !c.ok));
</script>

<aside class="insp tpane" aria-label="Team">
  {#if branch && d}
    <div class="insp-head">
      <div class="insp-kicker">{request ? `Shared for review by ${firstName(branch.author)}` : `${firstName(branch.author)}'s branch`} · {ago(branch.time, team.now)}</div>
      <h2>{branch.changes[0]?.title ?? branch.name}</h2>
    </div>
    <div class="itabs" role="tablist">
      <button class="itab" role="tab" aria-selected={tab === "change"} onclick={() => (tab = "change")}>Change</button>
      <button class="itab" role="tab" aria-selected={tab === "files"} onclick={() => (tab = "files")}>Files <span class="n num">{branch.files.length}</span></button>
    </div>
    <div class="scroll"><div class="insp-body">
      {#if tab === "change"}
        <section>
          <h3>Merges into {branch.base || "main"}</h3>
          {#if clean}<p class="ok"><Icon name="check" cls="sm" /><span>{clean} {clean === 1 ? "file merges" : "files merge"} cleanly</span></p>{/if}
          {#if branch.overlaps.length}<p class="warn"><Icon name="warn" cls="sm" /><span>{#each branch.overlaps as f, i (f)}{#if i}{i === branch.overlaps.length - 1 ? " and " : ", "}{/if}<span class="mono">{f.split("/").pop()}</span>{/each} {branch.overlaps.length === 1 ? "was" : "were"} changed by you both. Journeyman settles {branch.overlaps.length === 1 ? "it" : "them"} when you accept, and you review the result.</span></p>{/if}
          {#if branch.behind}<p class="t3">{branch.behind} newer {branch.behind === 1 ? "change" : "changes"} on {branch.base} since it started.</p>{/if}
        </section>
        <section>
          <h3>{branch.ahead} {branch.ahead === 1 ? "change" : "changes"}</h3>
          <ul class="titles">{#each branch.changes as c (c.commit)}<li>{c.title}</li>{/each}</ul>
        </section>
        {#if request?.text}
          <section class="comment"><span class="who"><Avatar name={request.author} email={request.email} {me} /><b>{firstName(request.author)}</b><span class="t3">· {ago(request.time, team.now)}</span></span><p>{request.text}</p></section>
        {/if}
        {#if request?.checks?.length}
          <section class="checks"><h3>Checks on {firstName(request.author)}'s computer</h3>
            {#each request.checks as c (c.name)}<p class={c.ok ? "ok" : "warn"}><Icon name={c.ok ? "check" : "warn"} cls="sm" /><span>{c.name}{#if c.detail}<span class="t3"> · {c.detail}</span>{/if}</span></p>{/each}
            <p class="t3">Run on their machine, not here.</p>
          </section>
        {/if}
        {#each request?.comments ?? [] as c, i (i)}<section class="comment"><span class="who"><Avatar name={c.author} email={c.email ?? c.author} {me} /><b>{firstName(c.author)}</b><span class="t3">· {ago(c.time, team.now)}{#if c.path} · <span class="mono">{c.path.split("/").pop()}</span>{/if}</span></span><p>{c.text}</p></section>{/each}
        {#if request}
          <form class="say" onsubmit={(e) => { e.preventDefault(); void sendComment(); }}>
            <textarea class="input" rows="2" aria-label="Comment on {branch.name}" placeholder="Comment for {firstName(branch.author)}…" bind:value={said}></textarea>
            <button class="btn sm" disabled={!said.trim() || !!team.running}><Icon name="send" cls="sm" />Comment</button>
          </form>
        {/if}
      {:else}
        <ul class="files">{#each branch.files as f (f)}<li class="mono" class:clash={branch.overlaps.includes(f)}>{f}</li>{/each}</ul>
      {/if}
    </div></div>
    <div class="insp-foot">
      <button class="btn" onclick={() => (team.selected = { kind: "none" })}>Back</button>
      {#if team.holding === branch.name}
        <button class="btn primary" onclick={cancelAcceptIntoMain}>Undo accept</button>
      {:else}
        <button class="btn primary" disabled={!!team.running || !!team.holding || branch.ahead === 0} onclick={() => acceptIntoMain(branch.name)}><TeamIcon name="merge" />{accepting ? "Accepting…" : `Accept into ${d.branch || "main"}`}</button>
      {/if}
    </div>
  {:else if settle && settled}
    <div class="insp-head">
      <div class="insp-kicker">Waiting for you · Journeyman</div>
      <h2>{settle.summary}</h2>
    </div>
    <div class="scroll"><div class="insp-body">
      {#each settled.team.files as f (f.path)}
        <section class="rfile">
          <h3 class="mono">{f.path}</h3>
          {#if f.mine_picture || f.theirs_picture || f.result_picture}
            <div class="trio">
              <figure><div class="thumb">{#if f.mine_picture}<img src={pic(f.mine_picture)} alt="" />{/if}</div><figcaption>Yours</figcaption></figure>
              <figure><div class="thumb">{#if f.theirs_picture}<img src={pic(f.theirs_picture)} alt="" />{/if}</div><figcaption>{firstName(settle.theirs)}'s</figcaption></figure>
              <figure><div class="thumb res">{#if f.result_picture}<img src={pic(f.result_picture)} alt="" />{/if}</div><figcaption>Result</figcaption></figure>
            </div>
          {/if}
          <p class="t3">{OUTCOME[f.outcome ?? ""] ?? ""}</p>
          <p class="why">{f.reason}</p>
        </section>
      {/each}
      {#if settled.team.kept_for_you?.length}
        <p class="t3">{settled.team.kept_for_you.join(", ")} {settled.team.kept_for_you.length === 1 ? "waits" : "wait"} for your own approval; Journeyman never decides the look or the brief.</p>
      {/if}
      {#if settled.team.checks?.length}
        <section class="checks"><h3>Checks</h3>
          {#each settled.team.checks as c (c.name)}<p class={c.ok ? "ok" : "warn"}><Icon name={c.ok ? "check" : "warn"} cls="sm" /><span>{c.name}{#if c.detail}<span class="t3"> · {c.detail}</span>{/if}</span></p>{/each}
        </section>
      {/if}
      <p class="t3">Nothing is committed or pushed until you accept. Push waits until then.</p>
    </div></div>
    <div class="insp-foot col">
      <div class="two">
        <button class="btn" onclick={() => void decideSettle(false)}>Discard</button>
        <button class="btn" onclick={() => void resolveSettleMyself()}>Resolve myself</button>
      </div>
      <button class="btn primary" disabled={failing.length > 0} onclick={() => void decideSettle(true)}>Accept</button>
    </div>
  {:else if settle}
    <div class="insp-head">
      <div class="insp-kicker">{settle.state === "manual" ? "Waiting for you" : "Being made · Journeyman"}</div>
      <h2>{settle.summary}</h2>
    </div>
    <div class="scroll"><div class="insp-body">
      {#if settle.message}<p class="warn" role="status"><Icon name="warn" cls="sm" /><span>{settle.message}</span></p>{/if}
      <ul class="settle-files" aria-label="Files to settle">
        {#each settle.files as f (f.path)}
          {@const done = settle.picks.find((p) => p.path === f.path)}
          <li class:done={!!done}>
            {#if done}<Icon name="check" cls="sm" />{:else if f.agent && settle.state !== "manual"}<Icon name="loader" cls="sm spin" />{:else}<span class="dot"></span>{/if}
            <div><b class="mono">{f.path}</b><span class="t3">{f.agent ? (done ? `${OUTCOME[done.outcome]} · ${done.reason}` : KIND[f.kind] ?? f.kind) : "Yours to approve"}</span></div>
          </li>
        {/each}
      </ul>
      <p class="t3">Git, the scene merge and the asset records settled the rest. Nothing is committed or pushed until you accept.</p>
    </div></div>
    <div class="insp-foot">
      {#if settle.state === "manual"}
        <button class="btn primary" onclick={() => (team.resolving = settle.id)}>Choose each file</button>
      {:else}
        <button class="btn" onclick={() => void stopSettle()}>Stop and resolve myself</button>
      {/if}
    </div>
  {:else if conflict}
    <div class="insp-head">
      <div class="insp-kicker">Waiting for you · {firstName(conflict.team.theirs)}'s version</div>
      <h2>{conflict.summary}</h2>
    </div>
    <div class="scroll"><div class="insp-body">
      {#each conflict.team.files as f (f.path)}
        <section>
          <h3 class="mono">{f.path}</h3>
          {#if f.picks}<p class="t3">{f.picks.length} {f.picks.length === 1 ? "property" : "properties"} you both changed; the rest of the scene merged node by node.</p>{/if}
          {#if f.mine_picture || f.theirs_picture}<div class="pair">
            <figure><div class="thumb">{#if f.mine_picture}<img src={pic(f.mine_picture)} alt="" onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)} />{/if}</div><figcaption>Yours</figcaption></figure>
            <figure><div class="thumb">{#if f.theirs_picture}<img src={pic(f.theirs_picture)} alt="" onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)} />{/if}</div><figcaption>{firstName(conflict.team.theirs)}'s</figcaption></figure>
          </div>{/if}
        </section>
      {/each}
      <p class="t3">You both changed {conflict.team.files.length === 1 ? "this file" : "these files"}. Your version is in the project now; push waits until you choose.</p>
    </div></div>
    <div class="insp-foot col">
      <div class="two">
        <button class="btn" onclick={() => void settleConflict(conflict.id, false)}>Keep mine</button>
        <button class="btn" onclick={() => (team.resolving = conflict.id)}>Resolve myself</button>
      </div>
      <button class="btn primary" onclick={() => void settleConflict(conflict.id, true)}>Use {firstName(conflict.team.theirs)}'s</button>
    </div>
  {:else if commit && d}
    <div class="insp-head">
      <div class="insp-kicker"><span class="mono">{commit.commit.slice(0, 7)}</span> · {commit.email.toLowerCase() === me.toLowerCase() ? "You" : firstName(commit.author)} · {ago(commit.time, team.now)}</div>
      <h2>{commit.title}</h2>
    </div>
    <div class="scroll"><div class="insp-body">
      <section><h3>Where it is</h3><p>{commit.where === "incoming" ? "On origin, not pulled here yet" : commit.where === "local" ? "Only on this computer: Push shares it" : "On origin"}</p></section>
      <section><h3>Files</h3><ul class="files">{#each commit.files as f (f)}<li class="mono">{f}</li>{/each}</ul>{#if commit.more_files}<p class="t3">and {commit.more_files} more</p>{/if}</section>
    </div></div>
    <div class="insp-foot"><button class="btn" onclick={() => (team.selected = { kind: "none" })}>Back</button></div>
  {:else}
    <div class="insp-head"><h2 class="ttl">Teammates</h2></div>
    <div class="scroll"><div class="insp-body tight">
      {#each people as p (p.email)}
        {@const w = work(p.branches)}
        <div class="mate">
          <Avatar name={p.name} email={p.email} {me} size={24} />
          <div class="mt">
            <div class="mrow"><b>{firstName(p.name)}</b><span class="t3 num">{ago(p.last, team.now)}</span></div>
            {#if w.branch}<button class="btag" class:shared={reviewed.has(w.branch)} onclick={() => w.branch !== d?.base && (team.selected = { kind: "branch", name: w.branch })}><TeamIcon name="branch" size={11} />{w.branch}</button>{/if}
            {#if w.titles.length}<span class="t2">{w.titles.join(" · ")}</span>{/if}
          </div>
        </div>
      {:else}
        <p class="t3">No teammate has pushed yet. Share the remote's address with them; they open it with "Open project…".</p>
      {/each}
      {#if theirLocks.length || claims.length}
        <h3 class="lh">Locked by a teammate</h3>
        {#each theirLocks as l (l.path)}
          {@const who = lockOwner(l.owner)}
          <div class="lock"><TeamIcon name="lock" /><span class="mono">{l.path}</span>{#if who}<Avatar name={who.name} email={who.email} {me} />{/if}<span>{who ? firstName(who.name) : l.owner}</span></div>
        {/each}
        {#each claims as c (c.path)}
          <div class="lock" title={c.note ?? ""}><TeamIcon name="lock" /><span class="mono">{c.path}</span><Avatar name={c.name} email={c.email} {me} /><span>{firstName(c.name)}</span></div>
        {/each}
      {/if}
    </div></div>
  {/if}
</aside>

<style>
  .insp { border-left: 1px solid var(--line); background: var(--bg-raised); display: flex; flex-direction: column; min-height: 0; min-width: 0; height: 100%; }
  .insp-head { padding: 16px 16px 0; flex: none; }
  .insp-kicker { color: var(--text-3); font-size: 12px; }
  h2 { margin: 8px 0 12px; font-size: 15px; line-height: 1.35; font-weight: 500; }
  h2.ttl { margin: 4px 0 8px; }
  .itabs { display: flex; gap: 18px; border-bottom: 1px solid var(--line); padding: 0 16px; flex: none; }
  .itab { height: 34px; color: var(--text-3); font-weight: 500; font-size: 13px; display: inline-flex; gap: 6px; align-items: center; border-bottom: 2px solid transparent; }
  .itab[aria-selected="true"] { color: var(--text); border-bottom-color: var(--brass); }
  .itab .n { color: var(--text-3); font-weight: 400; }
  .scroll { overflow: auto; flex: 1; min-height: 0; }
  .insp-body { padding: 16px; display: flex; flex-direction: column; gap: 16px; font-size: 13px; }
  .insp-body.tight { gap: 0; padding-top: 4px; }
  h3 { margin: 0 0 8px; font-size: 12px; font-weight: 500; color: var(--text-3); }
  p { margin: 0 0 6px; line-height: 1.55; }
  .ok, .warn { display: flex; gap: 8px; align-items: flex-start; }
  .ok :global(.ico) { color: var(--ok); margin-top: 3px; flex: none; }
  .warn :global(.ico) { color: var(--pending-text); margin-top: 3px; flex: none; }
  .t3 { color: var(--text-3); }
  .t2 { color: var(--text-2); font-size: 12px; }
  .titles { margin: 0; padding-left: 18px; line-height: 1.7; color: var(--text-2); }
  .files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
  .files li.clash { color: var(--pending-text); }
  .comment .who { display: flex; align-items: center; gap: 6px; margin-bottom: 4px; font-size: 12px; }
  .comment p { color: var(--text-2); }
  .pair { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  figure { margin: 0; }
  .thumb { aspect-ratio: 4 / 3; border-radius: var(--r-sm); background: var(--viewport); border: 1px solid var(--line); overflow: hidden; }
  .thumb img { width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; }
  figcaption { font-size: 12px; color: var(--text-3); margin-top: 4px; }
  .mate { display: flex; gap: 12px; padding: 12px 0; border-bottom: 1px solid var(--line); }
  .mt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .mrow { display: flex; justify-content: space-between; width: 100%; font-size: 13px; }
  .mrow b { font-weight: 500; }
  .mrow span { font-size: 12px; }
  .btag { display: inline-flex; align-items: center; gap: 4px; height: 20px; padding: 0 8px; border: 1px solid var(--line-strong); border-radius: var(--r-full); font-family: var(--mono); font-size: 11px; color: var(--text-2); }
  .btag.shared { border-color: var(--pending); color: var(--pending-text); }
  .lh { margin-top: 20px; }
  .lock { display: flex; align-items: center; gap: 8px; height: 28px; font-size: 12.5px; color: var(--text-2); }
  .lock .mono { flex: 1; color: var(--text); overflow: hidden; text-overflow: ellipsis; }
  .insp-foot { margin-top: auto; padding: 12px 16px; border-top: 1px solid var(--line); display: flex; gap: 8px; flex: none; }
  .insp-foot.col { flex-direction: column; }
  .insp-foot .btn { height: 32px; padding: 0 12px; justify-content: center; }
  .insp-foot .btn.primary { flex: 1; }
  .say { display: flex; flex-direction: column; gap: 6px; align-items: flex-end; }
  .say textarea { width: 100%; resize: vertical; min-height: 52px; font: inherit; font-size: 13px; }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .trio { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
  .thumb.res { border-color: var(--brass); }
  .why { color: var(--text-2); }
  .rfile p { margin: 4px 0 0; }
  .settle-files { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
  .settle-files li { display: flex; gap: 8px; align-items: flex-start; }
  .settle-files li div { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
  .settle-files li b { font-weight: 400; }
  .settle-files li.done :global(.ico) { color: var(--ok); }
  .settle-files :global(.ico) { margin-top: 2px; flex: none; }
  .dot { width: 8px; height: 8px; margin: 5px 3px 0; border-radius: 50%; border: 1px solid var(--line-strong); flex: none; }
</style>
