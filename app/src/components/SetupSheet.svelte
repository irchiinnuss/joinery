<script lang="ts">
  import { convertFileSrc } from "@tauri-apps/api/core";
  import Icon from "./Icon.svelte";
  import { pickPaths, referencesAdd } from "../lib/api";
  import { closeSetup } from "../lib/commands.svelte";
  import { app, go } from "../lib/store.svelte";
  import { toast } from "../lib/toast";
  import { fadeOut, popOut } from "../lib/motion";

  /** /setup and /references: the user adds pictures (each with what to take from it and
   *  where it came from) and design documents as their own import (`joinery references
   *  add`), and finds the project's apps. Only this sheet adds them; agents never do. */
  type Row = { path: string; note: string; broken: boolean };
  let pictures = $state<Row[]>([]);
  let docs = $state<string[]>([]);
  let busy = $state(false);
  let error = $state("");
  let plan = $state("");
  const project = $derived(app.project?.path ?? "");
  const name = (p: string) => p.split(/[\\/]/).pop() ?? p;
  const empty = $derived(!pictures.length && !docs.length);

  async function choosePictures() {
    const got = await pickPaths("Choose reference pictures", "Pictures", ["png", "jpg", "jpeg", "webp"]);
    for (const path of got) if (!pictures.some((r) => r.path === path)) pictures.push({ path, note: "", broken: false });
    plan = "";
  }
  async function chooseDocs() {
    const got = await pickPaths("Choose design documents", "Documents", ["md", "txt", "pdf"]);
    for (const path of got) if (!docs.includes(path)) docs.push(path);
    plan = "";
  }

  async function run(dry: boolean) {
    if (!project || empty || busy) return;
    busy = true;
    error = "";
    try {
      const out = await referencesAdd(project, pictures.map(({ path, note }) => ({ path, note })), docs, dry);
      if (!out.ok) {
        error = out.text || "Joinery couldn't add them.";
      } else if (dry) {
        plan = out.text;
      } else {
        toast.success(`Added ${pictures.length + docs.length === 1 ? "it" : "them"} as your own references`);
        closeSetup();
      }
    } catch (e) {
      error = e instanceof Error ? e.message : typeof e === "object" && e && "message" in e ? String((e as { message: unknown }).message) : String(e);
    } finally {
      busy = false;
    }
  }
</script>

<div class="dialog-scrim" role="presentation" out:fadeOut|global onmousedown={(e) => { if (e.target === e.currentTarget) closeSetup(); }}>
  <div class="dialog sheet" role="dialog" aria-label="Setup" out:popOut|global>
    <header>
      <h2>Setup</h2>
      <button class="icon-btn" aria-label="Close" onclick={closeSetup}><Icon name="x" /></button>
    </header>

    <div class="body">
      <section aria-label="Your references">
        <h3>Your references</h3>
        <p class="t3">Pictures and documents you made or chose. Joinery records them as yours, and Journeyman reads them with the look and the brief.</p>
        {#each pictures as r, i (r.path)}
          <div class="row">
            {#if r.broken}<div class="thumb"><Icon name="image" /></div>{:else}<img class="thumb" src={convertFileSrc(r.path)} alt="" onerror={() => (r.broken = true)} />{/if}
            <div class="fields">
              <span class="nm" title={r.path}>{name(r.path)}</span>
              <input class="input" aria-label={`What to take from ${name(r.path)}`} placeholder="What to take from it, and where it came from (e.g. the bark colours; my own photo)" bind:value={r.note} oninput={() => (plan = "")} />
            </div>
            <button class="icon-btn" aria-label={`Remove ${name(r.path)}`} onclick={() => { pictures.splice(i, 1); plan = ""; }}><Icon name="x" /></button>
          </div>
        {/each}
        {#each docs as d, i (d)}
          <div class="row">
            <div class="thumb"><Icon name="file" /></div>
            <div class="fields"><span class="nm" title={d}>{name(d)}</span><span class="t3 small">Design document</span></div>
            <button class="icon-btn" aria-label={`Remove ${name(d)}`} onclick={() => { docs.splice(i, 1); plan = ""; }}><Icon name="x" /></button>
          </div>
        {/each}
        <div class="pick">
          <button class="btn sm" onclick={() => void choosePictures()}>Choose pictures…</button>
          <button class="btn sm" onclick={() => void chooseDocs()}>Choose documents…</button>
        </div>
        {#if plan}<pre class="plan">{plan}</pre>{/if}
      </section>

      <section aria-label="Project apps" class="apps">
        <div>
          <h3>Project apps</h3>
          <p class="t3">The tools this project uses, and what each one needs.</p>
        </div>
        <button class="btn sm" onclick={() => { closeSetup(); go("addons"); }}>Open Add-ons</button>
      </section>
    </div>

    <footer>
      {#if error}<p class="err" role="alert">{error}</p>{/if}
      <span class="grow"></span>
      <button class="btn ghost" disabled={empty || busy} onclick={() => void run(true)}>Preview</button>
      <button class="btn primary" disabled={empty || busy} onclick={() => void run(false)}>{busy ? "Adding…" : "Add as my references"}</button>
    </footer>
  </div>
</div>

<style>
  .sheet { width: min(680px, calc(100vw - 32px)); max-height: calc(100vh - 64px); display: flex; flex-direction: column; gap: 16px; }
  header { display: flex; align-items: center; justify-content: space-between; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; }
  h3 { margin: 0 0 4px; font-size: 13px; font-weight: 500; }
  p { margin: 0 0 12px; font-size: 13px; }
  .body { overflow: auto; min-height: 0; display: flex; flex-direction: column; gap: 24px; }
  .row { display: flex; align-items: center; gap: 12px; padding: 8px 0; border-top: 1px solid var(--line); }
  .thumb { width: 56px; height: 42px; flex: none; object-fit: cover; border-radius: var(--r-sm); background: var(--bg-sunk); display: grid; place-items: center; color: var(--text-3); }
  .fields { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
  .nm { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fields .input { width: 100%; }
  .pick { display: flex; gap: 8px; margin-top: 8px; }
  .plan { margin: 12px 0 0; font-size: 12px; color: var(--text-2); white-space: pre-wrap; background: var(--bg-sunk); padding: 10px; border-radius: var(--r-sm); }
  .apps { display: flex; align-items: center; justify-content: space-between; gap: 12px; border-top: 1px solid var(--line); padding-top: 16px; }
  .apps p { margin: 0; }
  footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .grow { flex: 1; }
  .err { margin: 0; flex-basis: 100%; font-size: 12px; color: var(--bad-text); }
</style>
