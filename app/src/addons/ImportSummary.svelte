<script lang="ts">
  // The import summary beside a library's search: the chosen items, where they go,
  // how they are recorded and credited. Import N downloads them now, from the app.
  import AddonIcon from "./AddonIcon.svelte";
  import { previewSrc } from "./api";
  import { chosenItems, hub, importChosen } from "./state.svelte";
  import { app } from "../lib/store.svelte";
  import { plural } from "../lib/format";

  const chosen = $derived(chosenItems());
  const credits = $derived(chosen.filter((i) => i.credit));
  const projectName = $derived(app.project?.name ?? "this project");
</script>

<aside class="insp import-summary" aria-label="Import summary">
  <div class="insp-head">
    <div class="insp-kicker">{chosen.length ? `${chosen.length} chosen` : "Nothing chosen"}</div>
    <h2>Import into {projectName}</h2>
  </div>
  <div class="scroll">
    <div class="insp-body">
      {#if chosen.length}
        <ul class="chosen" aria-label="Chosen items">
          {#each chosen as item (item.id)}
            <li>
              <span class="mini">{#if item.preview}<img src={previewSrc(item.preview)} alt="" />{/if}</span>
              <span class="txt"><b>{item.name}</b>{#if item.detail}<span>{item.detail}</span>{/if}</span>
              <span class="tag code">{item.licence}</span>
            </li>
          {/each}
        </ul>
      {:else if !hub.lib.report}
        <p class="quiet">Choose items in the library to import them.</p>
      {/if}
      <dl class="kv">
        <dt>Into</dt><dd class="mono">{hub.lib.into || "…"}</dd>
        <dt>Recorded as</dt><dd>Your import</dd>
        {#if credits.length}
          <dt>Credit</dt><dd class="col">{#each credits as c (c.id)}<span>“{c.credit}” added to CREDITS.md</span>{/each}</dd>
        {/if}
        {#if chosen.length}
          <dt>Source</dt><dd class="col">{#each chosen as c (c.id)}<span class="mono">{c.page.replace(/^https:\/\//, "")}</span>{/each}</dd>
        {/if}
      </dl>
      {#if !hub.by.trim() && chosen.length}
        <label class="field"><span>Imported by</span><input class="input sm" placeholder="Your name" bind:value={hub.by} autocomplete="name" /></label>
      {/if}
      <p class="note-quiet">Journeyman can use imported files, but can't search or download from this library.</p>
      {#if hub.lib.error && hub.lib.items.length}<p class="addon-error" role="alert">{hub.lib.error}</p>{/if}
      {#if hub.lib.report}
        {@const r = hub.lib.report}
        <div class="done" role="status">
          <p>{r.files.length ? `Imported ${plural(r.files.length, "file")} into ${r.into}. Recorded as your import.` : "Nothing new to import."}</p>
          {#if r.skipped.length}<p class="t3">{plural(r.skipped.length, "file was", "files were")} already there and left as they are.</p>{/if}
          {#if r.credits.length}<p class="t3">Added to CREDITS.md: {r.credits.join("; ")}</p>{/if}
        </div>
      {/if}
    </div>
  </div>
  <div class="insp-foot">
    <button class="btn primary lg" disabled={!chosen.length || hub.lib.loading || !hub.by.trim()} onclick={() => void importChosen()}><AddonIcon name="download" cls="sm" />Import {chosen.length}</button>
    <button class="btn lg" disabled={!chosen.length || hub.lib.loading} onclick={() => (hub.lib.chosen = [])}>Clear</button>
  </div>
</aside>

<style>
  .insp { border-left: 1px solid var(--line); background: var(--bg-raised); display: flex; flex-direction: column; min-height: 0; min-width: 0; height: 100%; }
  .insp-head { padding: 16px 16px 0; flex: none; }
  .insp-kicker { color: var(--text-3); font-size: 12px; }
  h2 { margin: 6px 0 12px; font-size: 15px; font-weight: 600; }
  .scroll { overflow: auto; flex: 1; min-height: 0; }
  .insp-body { padding: 4px 16px 16px; display: flex; flex-direction: column; gap: 16px; }
  .quiet { margin: 0; color: var(--text-3); font-size: 13px; }
  .chosen { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; }
  .chosen li { display: flex; align-items: center; gap: 10px; padding: 8px 10px; }
  .chosen li + li { border-top: 1px solid var(--line); }
  .mini { width: 40px; height: 40px; flex: none; border-radius: var(--r-sm); overflow: hidden; background: var(--bg-sunk); }
  .mini img { width: 100%; height: 100%; object-fit: cover; display: block; }
  .txt { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; font-size: 13px; }
  .txt b { font-weight: 500; }
  .txt span { color: var(--text-3); font-size: 12px; }
  .tag.code { font-family: var(--mono); font-size: 11px; font-weight: 400; background: var(--bg-sunk); }
  .kv { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 8px 12px; margin: 0; font-size: 13px; }
  .kv dt { color: var(--text-3); }
  .kv dd { margin: 0; min-width: 0; overflow-wrap: anywhere; }
  .kv dd.col { display: flex; flex-direction: column; gap: 4px; }
  .field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
  .field > span { color: var(--text-2); }
  .note-quiet { margin: 0; color: var(--text-3); font-size: 12px; line-height: 1.5; }
  .addon-error { margin: 0; padding: 10px 12px; border: 1px solid color-mix(in srgb, var(--bad) 40%, var(--line)); border-radius: var(--r-md); color: var(--bad-text); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
  .done { display: flex; flex-direction: column; gap: 4px; font-size: 13px; color: var(--ok-text); }
  .done p { margin: 0; }
  .t3 { color: var(--text-3); }
  .insp-foot { margin-top: auto; padding: 12px 16px; border-top: 1px solid var(--line); display: flex; flex-direction: column; gap: 8px; flex: none; background: var(--bg-raised); }
  .insp-foot .btn { justify-content: center; width: 100%; }
</style>
