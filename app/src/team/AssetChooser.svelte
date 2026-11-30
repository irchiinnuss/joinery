<script lang="ts">
  // "Resolve myself" for a file you both changed (ADR 0100 §7, 0071): both versions
  // side by side, then Use theirs / Keep mine. The project holds yours until you choose;
  // the version not kept stays in history.
  import { convertFileSrc } from "@tauri-apps/api/core";
  import Avatar from "./Avatar.svelte";
  import TeamIcon from "./TeamIcon.svelte";
  import { firstName } from "../lib/teamGraph";
  import { settleConflict, team } from "../lib/team.svelte";

  let { id }: { id: string } = $props();
  const d = $derived(team.data);
  const conflict = $derived(d?.conflicts?.find((c) => c.id === id));
  const theirs = $derived(firstName(conflict?.team.theirs ?? "Teammate"));
  const lock = $derived(conflict ? (d?.locks ?? []).find((l) => !l.mine && conflict.team.files.some((f) => f.path === l.path)) : undefined);
  const size = (n: number) => (n < 0 ? "deleted" : n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
  const pic = (p?: string) => (p ? convertFileSrc(p) : "");
</script>

{#if conflict}
  <header class="ahead">
    <button class="btn sm ghost" onclick={() => (team.resolving = "")}><TeamIcon name="back" size={13} />Back to the feed</button>
    <span class="mono">{conflict.team.files.map((f) => f.path).join(", ")}</span>
  </header>
  <div class="body">
    {#if lock}<p class="lockhint"><TeamIcon name="lock" />{firstName(lock.owner)} locked this file{lock.locked_at ? ` at ${lock.locked_at.slice(11, 16)}` : ""}.</p>{/if}
    {#each conflict.team.files as f (f.path)}
      <div class="cards" role="radiogroup" aria-label="Versions of {f.path}">
        <div class="card">
          <div class="pic">{#if f.mine_picture}<img src={pic(f.mine_picture)} alt="Your version" onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)} />{:else}<span>No picture</span>{/if}</div>
          <div class="meta"><Avatar name="You" email={d?.me?.email ?? ""} me={d?.me?.email ?? ""} size={20} /><b>Yours</b><span class="t3 num">{size(f.mine_size)}</span></div>
        </div>
        <div class="card">
          <div class="pic">{#if f.theirs_picture}<img src={pic(f.theirs_picture)} alt="{theirs}'s version" onerror={(e) => ((e.currentTarget as HTMLImageElement).hidden = true)} />{:else}<span>No picture</span>{/if}</div>
          <div class="meta"><Avatar name={conflict.team.theirs} email={d?.people.find((p) => p.name === conflict.team.theirs)?.email ?? conflict.team.theirs} size={20} /><b>{theirs}'s</b><span class="t3 num">{size(f.theirs_size)}</span></div>
        </div>
      </div>
    {/each}
    <div class="choose">
      <button class="btn" onclick={() => void settleConflict(conflict.id, false)}>Keep mine</button>
      <button class="btn primary" onclick={() => void settleConflict(conflict.id, true)}>Use {theirs}'s</button>
    </div>
  </div>
{:else}
  <p class="gone">That choice was settled. <button class="link" onclick={() => (team.resolving = "")}>Back to the feed</button></p>
{/if}

<style>
  .ahead { display: flex; align-items: center; gap: 12px; height: var(--header); padding: 0 20px; border-bottom: 1px solid var(--line); flex: none; }
  .body { flex: 1; min-height: 0; overflow: auto; padding: 16px 20px 24px; display: flex; flex-direction: column; gap: 16px; }
  .lockhint { display: flex; align-items: center; gap: 8px; margin: 0; padding-bottom: 12px; border-bottom: 1px solid var(--line); color: var(--text-2); font-size: 13px; }
  .cards { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
  .card { border: 1px solid var(--line); border-radius: var(--r-xl); background: var(--bg-raised); overflow: hidden; }
  .pic { aspect-ratio: 4 / 3; background: var(--viewport); display: grid; place-items: center; color: var(--on-viewport); font-size: 12px; }
  .pic img { width: 100%; height: 100%; object-fit: contain; image-rendering: pixelated; }
  .meta { display: flex; align-items: center; gap: 8px; padding: 12px 16px; font-size: 13px; }
  .meta b { font-weight: 500; flex: 1; }
  .t3 { color: var(--text-3); font-size: 12px; }
  .choose { display: flex; gap: 8px; justify-content: flex-end; }
  .choose .btn { height: 32px; padding: 0 16px; }
  .gone { padding: 24px; color: var(--text-3); }
</style>
