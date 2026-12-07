<script lang="ts">
  import Icon from "./Icon.svelte";
  import { closeOrigin, origin, recordOrigins } from "../lib/origin.svelte";
  import { fadeOut, popOut } from "../lib/motion";

  /** The files with no recorded origin, by folder, and the user's own record of where
   *  they came from: as references (never shipped) or their own files, with a note, after
   *  a confirmation (lib/origin.svelte.ts). */
  const files = $derived(origin.listing?.files ?? []);
  const folders = $derived.by(() => {
    const groups = new Map<string, string[]>();
    for (const f of files) {
      const folder = f.folder || f.path.split("/").slice(0, -1).join("/") || ".";
      groups.set(folder, [...(groups.get(folder) ?? []), f.path]);
    }
    return [...groups];
  });
  let note = $state("");
  let reference = $state(true);
  let confirming = $state(false);
  let cancel: HTMLButtonElement | undefined = $state();
  const n = $derived(files.length);
  const label = $derived(`${n} file${n === 1 ? "" : "s"}`);

  $effect(() => {
    if (confirming) cancel?.focus();
  });
</script>

<div class="dialog-scrim" role="presentation" out:fadeOut|global onmousedown={(e) => { if (e.target === e.currentTarget) closeOrigin(); }}>
  <div class="dialog sheet" role="dialog" aria-label="Files with no recorded origin" out:popOut|global>
    <header>
      <h2>Files with no recorded origin</h2>
      <button class="icon-btn" aria-label="Close" onclick={closeOrigin}><Icon name="x" /></button>
    </header>

    <div class="body">
      {#if origin.loading}
        <div class="skel-block" aria-label="Loading the files"><span class="skel"></span><span class="skel"></span><span class="skel short"></span></div>
      {:else if origin.listing && !n}
        <p class="t3">Every file under art/ and audio/ has its origin recorded.</p>
      {:else if origin.listing}
        <p class="lead">Joinery won't save work that uses files nobody has said the origin of. Only you can say where these came from; Journeyman can't.</p>
        {#each folders as [folder, paths] (folder)}
          <section aria-label={folder}>
            <h3>{folder}/ <span class="t3 num">{paths.length}</span></h3>
            <ul>
              {#each paths as p (p)}<li class="mono">{p}</li>{/each}
            </ul>
          </section>
        {/each}
        {#if origin.listing.cut}<p class="t3">Only the first {n} of {origin.listing.count} are shown and recorded; the rest stay as they are.</p>{/if}
        <fieldset>
          <legend>Record them as</legend>
          <label><input type="radio" name="origin-as" checked={reference} onchange={() => (reference = true)} /> References, not shipped with the game</label>
          <label><input type="radio" name="origin-as" checked={!reference} onchange={() => (reference = false)} /> My own files</label>
        </fieldset>
        <label class="note">
          <span>Where they came from</span>
          <input class="input" type="text" bind:value={note} placeholder="Optional, for example: sketches I scanned" maxlength="300" />
        </label>
      {/if}
    </div>

    <footer>
      {#if origin.error}<p class="err" role="alert">{origin.error}</p>{/if}
      {#if confirming}
        <div class="confirm" role="alertdialog" aria-label="Record these files" aria-describedby="origin-confirm-q">
          <p id="origin-confirm-q">Record {label} as {reference ? "references you imported" : "your own files"}? This is your statement of where they came from.</p>
          <div class="row">
            <button class="btn" bind:this={cancel} onclick={() => (confirming = false)}>Cancel</button>
            <button class="btn primary" disabled={origin.recording} onclick={() => void recordOrigins(note, reference)}>{origin.recording ? "Recording…" : "Record"}</button>
          </div>
        </div>
      {:else}
        <span class="grow"></span>
        <button class="btn ghost" onclick={closeOrigin}>Not now</button>
        <button class="btn primary" disabled={!n || origin.loading} onclick={() => (confirming = true)}>Record {label}…</button>
      {/if}
    </footer>
  </div>
</div>

<style>
  .sheet { width: min(640px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column; gap: 16px; }
  header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; }
  h3 { margin: 0 0 6px; font-size: 12px; font-weight: 500; color: var(--text-2); }
  .body { overflow: auto; min-height: 0; display: flex; flex-direction: column; gap: 16px; font-size: 13px; }
  .lead { margin: 0; color: var(--text-2); }
  ul { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 2px; }
  li { font-size: 12px; color: var(--text-2); overflow-wrap: anywhere; }
  fieldset { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; }
  legend { font-size: 12px; color: var(--text-2); margin-bottom: 6px; }
  label { display: flex; align-items: center; gap: 8px; color: var(--text); }
  .note { flex-direction: column; align-items: stretch; gap: 6px; }
  .note span { font-size: 12px; color: var(--text-2); }
  footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .grow { flex: 1; }
  .confirm { flex: 1; display: flex; flex-direction: column; gap: 10px; padding: 12px; border: 1px solid var(--line); border-radius: var(--r-sm); background: var(--bg-sunk); }
  .confirm p { margin: 0; font-size: 13px; }
  .row { display: flex; gap: 8px; justify-content: flex-end; }
  .err { margin: 0; font-size: 12px; color: var(--bad-text); flex-basis: 100%; }
  .skel-block { display: flex; flex-direction: column; gap: 10px; }
  .skel-block .skel { height: 14px; }
  .skel-block .short { width: 40%; }
</style>
