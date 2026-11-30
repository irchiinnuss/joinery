<script lang="ts">
  // The selected add-on in the inspector pattern: kicker, name, labels, tabs
  // (Overview · Permissions · Settings) and the action in the inspector footer.
  // Installing goes through a review step here; removing through a confirm step.
  // No button here approves anything: a generative call is allowed only from the
  // user's own terminal, with the command shown in a command-row.
  import Icon from "../components/Icon.svelte";
  import CommandRow from "./CommandRow.svelte";
  import GenerativeLabel from "./GenerativeLabel.svelte";
  import ErrorNotice from "../components/ErrorNotice.svelte";
  import {
    approveCommand, browseLibrary, confirmInstall, confirmRemove, costShort, hub, isGenerative, kindOf, KIND_WORD, loadFields,
    saveSettings, selectedEntry, setEnabled, shortSha,
  } from "./state.svelte";
  import type { AddonInfo, ConfigField } from "./types";
  import { app } from "../lib/store.svelte";
  import { openExternal } from "../lib/api";

  const TABS = ["overview", "permissions", "settings"] as const;
  const TAB_LABEL = { overview: "Overview", permissions: "Permissions", settings: "Settings" };

  const e = $derived(selectedEntry());
  const info = $derived<AddonInfo | null>(e?.info ?? null);
  const kind = $derived(e ? kindOf(e) : "tool");
  const gen = $derived(!!e && isGenerative(e));
  const installed = $derived(!!e?.row);
  const fields = $derived<ConfigField[]>(e ? (hub.fields[e.id] ?? []) : []);
  const needsKey = $derived(fields.some((f) => f.kind === "secret"));
  const projectName = $derived(app.project?.name ?? "this project");

  $effect(() => {
    if (e) void loadFields(e.id);
  });

  // The sliding brass indicator under the tabs.
  let tabEls: HTMLButtonElement[] = $state([]);
  const ink = $derived.by(() => {
    const el = tabEls[TABS.indexOf(hub.tab)];
    return el ? { x: el.offsetLeft, w: el.offsetWidth } : { x: 0, w: 0 };
  });

  const and = (list: string[]) => (list.length < 2 ? list.join("") : `${list.slice(0, -1).join(", ")} and ${list.at(-1)}`);
  const hostWord = (n: number) => (n === 1 ? "1 host" : `${n} hosts`);
  const madeAs = (i: AddonInfo) => (i.origin === "human-import" ? "Your import" : "Your custom tool");
  const credit = (i: AddonInfo) => (i.attribution === "never" ? "no credit needed" : i.attribution === "always" ? "credit needed" : "credit when the item asks");

  // Settings: typed values; secrets are never shown once saved.
  let values = $state<Record<string, string | boolean>>({});
  let replacing = $state<Record<string, boolean>>({});
  $effect(() => {
    void e?.id;
    values = {};
    replacing = {};
  });
  const saved = $derived(e ? (hub.saved[e.id] ?? []) : []);
  function valueOf(f: ConfigField): string | boolean {
    if (f.key in values) return values[f.key];
    if (f.kind === "bool") return f.default === true;
    if (f.kind === "choice") return typeof f.default === "string" ? f.default : (f.choices[0] ?? "");
    return "";
  }
  function submit(ev: SubmitEvent) {
    ev.preventDefault();
    if (!e) return;
    const out: Record<string, string | boolean> = {};
    for (const f of fields) {
      const v = values[f.key];
      if (v === undefined || (typeof v === "string" && !v.trim() && f.kind !== "choice")) continue;
      out[f.key] = v;
    }
    if (!Object.keys(out).length) {
      hub.error = "Nothing to save.";
      return;
    }
    void saveSettings(e.id, out).then(() => {
      values = {};
      replacing = {};
    });
  }
</script>

<aside class="insp addon-detail" aria-label="Add-on details">
  {#if !e}
    <p class="quiet">{hub.loading ? "Reading add-ons…" : "Select an add-on to see it here"}</p>
  {:else}
    <div class="insp-head">
      <div class="insp-kicker">{KIND_WORD[kind] ?? kind} · {installed ? "installed" : "not installed"}</div>
      <h2>{info?.name ?? e.id}</h2>
      <div class="labels">
        {#if gen}<GenerativeLabel />{:else}<span class="tag">{KIND_WORD[kind] ?? kind}</span>{/if}
        {#if info?.licence}<span class="tag code">{info.licence}</span>{/if}
        {#if info?.example}<span class="tag">Example</span>{/if}
      </div>
    </div>

    {#if hub.step === "review" && info}
      <!-- The review step: nothing is installed until Install is pressed here. -->
      <div class="scroll">
        <div class="insp-body">
          <h3 class="step-title">Review before installing in {projectName}</h3>
          {#if gen}
            <dl class="addon-sends">
              <dt>Sends</dt><dd>{info.sends}</dd>
              <dt>To</dt><dd>{info.sends_to}</dd>
              <dt>Cost</dt><dd>{info.cost?.note || info.cost?.model}</dd>
            </dl>
          {/if}
          {@render permissions(info)}
          <dl class="kv">
            <dt>Made files</dt><dd>{madeAs(info)}</dd>
            <dt>Version</dt><dd>{info.version} · by {info.author}</dd>
            <dt>Manifest</dt><dd class="mono">sha256 {shortSha(info.sha256)}</dd>
          </dl>
          <label class="field">
            <span>Installed by</span>
            <input class="input sm" placeholder="Your name" bind:value={hub.by} autocomplete="name" />
          </label>
          {#if hub.error}<ErrorNotice text={hub.error} failure={hub.detail?.line === hub.error ? hub.detail.failure : null} />{/if}
        </div>
      </div>
      <div class="insp-foot inspector-footer col">
        <div class="row">
          <button class="btn primary lg" disabled={hub.busy || !hub.by.trim()} onclick={() => void confirmInstall(e.id)}>Install</button>
          <button class="btn lg" disabled={hub.busy} onclick={() => ((hub.step = null), (hub.error = ""))}>Cancel</button>
        </div>
        <p class="fine">Not vetted by Joinery · sha256 {shortSha(info.sha256)}</p>
      </div>
    {:else}
      <div class="itabs" role="tablist">
        {#each TABS as t, i (t)}
          <button class="itab" role="tab" bind:this={tabEls[i]} aria-selected={hub.tab === t} onclick={() => (hub.tab = t)}>{TAB_LABEL[t]}</button>
        {/each}
        <i class="ink" style:transform="translateX({ink.x}px) scaleX({ink.w})"></i>
      </div>
      <div class="scroll">
        <div class="insp-body">
          {#if e.row?.problem}<p class="problem">This add-on is {e.row.problem}{e.row.installed_by ? ` (installed by ${e.row.installed_by})` : ""}.</p>{/if}
          {#if !info}
            <p class="quiet">Its manifest isn't here, so there is nothing more to show.</p>
          {:else if hub.tab === "overview"}
            <p class="desc">{info.summary}</p>
            <!-- Community add-ons aren't vetted by Joinery: said here, where the user decides. -->
            <p class="caution" role="note"><Icon name="shield" cls="sm" /><span>Not vetted by Joinery. Check what it contacts and writes before you install it; only you install, turn on or remove it.</span></p>
            <dl class="kv">
              {#if kind === "library" && info.library_licences}<dt>Items</dt><dd>{#each info.library_licences as l (l)}<span class="tag code">{l}</span> {/each}· {credit(info)}</dd>{/if}
              <dt>Contacts</dt><dd>{#if info.hosts.length}{#each info.hosts as h (h)}<span class="mono">{h}</span>{/each}{:else}Nothing · works offline{/if}</dd>
              {#if info.writes.length}<dt>Writes</dt><dd>{#each info.writes as w (w)}<span class="mono">{w}</span>{/each}</dd>{/if}
              <dt>Made files</dt><dd>{madeAs(info)}</dd>
              {#if info.licence}<dt>Licence</dt><dd><span class="tag code">{info.licence}</span></dd>{/if}
              {#if gen}<dt>Cost</dt><dd>{info.cost?.note || costShort(info) || "Not stated"}</dd>{/if}
              <dt>Version</dt><dd class="num">{info.version}</dd>
              <dt>Author</dt><dd>{info.author}</dd>
              <dt>Homepage</dt><dd><button class="link" onclick={() => void openExternal(info.homepage)}>{info.homepage.replace(/^https:\/\//, "")}</button></dd>
              {#if e.row?.installed_by}<dt>Installed by</dt><dd>{e.row.installed_by}</dd>{/if}
            </dl>
            <p class="fine">sha256 {shortSha(info.sha256)} · local file</p>
          {:else if hub.tab === "permissions"}
            {#if gen}
              <dl class="addon-sends">
                <dt>Sends</dt><dd>{info.sends}</dd>
                <dt>To</dt><dd>{info.sends_to}</dd>
                <dt>Cost</dt><dd>{info.cost?.note || costShort(info)}</dd>
              </dl>
            {/if}
            {@render permissions(info)}
            {#if gen && info.generative_tools?.length}
              <p class="intro">To allow one call, run this in your own terminal:</p>
              <div class="commands">
                {#each info.generative_tools as tool (tool)}<CommandRow command={approveCommand(info.mcp_server ?? info.id, tool)} />{/each}
              </div>
            {/if}
          {:else}
            {#if !fields.length}
              <p class="quiet">This add-on has no settings.</p>
            {:else if !installed || e.row?.problem}
              <p class="quiet">Install it first to change its settings.</p>
              <ul class="plain">{#each fields as f (f.key)}<li>{f.label}{f.kind === "secret" ? " (kept privately on this computer)" : ""}</li>{/each}</ul>
            {:else}
              <form class="settings" onsubmit={submit}>
                {#each fields as f (f.key)}
                  <div class="field">
                    <span id="lbl-{f.key}">{f.label}{#if f.required}<span class="t3"> · needed</span>{/if}</span>
                    {#if f.kind === "secret"}
                      {#if saved.includes(f.key) && !replacing[f.key]}
                        <div class="saved"><Icon name="lock" cls="sm" /><span>Saved</span><button type="button" class="btn sm" onclick={() => (replacing[f.key] = true)}>Replace</button></div>
                      {:else}
                        <input class="input sm" type="password" autocomplete="off" spellcheck="false" aria-labelledby="lbl-{f.key}" value={String(values[f.key] ?? "")} oninput={(ev) => (values[f.key] = (ev.currentTarget as HTMLInputElement).value)} />
                      {/if}
                    {:else if f.kind === "choice"}
                      <select class="input sm" aria-labelledby="lbl-{f.key}" value={String(valueOf(f))} onchange={(ev) => (values[f.key] = (ev.currentTarget as HTMLSelectElement).value)}>
                        {#each f.choices as c (c)}<option value={c}>{c}</option>{/each}
                      </select>
                    {:else if f.kind === "bool"}
                      <input type="checkbox" aria-labelledby="lbl-{f.key}" checked={valueOf(f) === true} onchange={(ev) => (values[f.key] = (ev.currentTarget as HTMLInputElement).checked)} />
                    {:else}
                      <input class="input sm" aria-labelledby="lbl-{f.key}" value={String(valueOf(f))} oninput={(ev) => (values[f.key] = (ev.currentTarget as HTMLInputElement).value)} />
                    {/if}
                    {#if f.help}<small>{f.help}</small>{/if}
                  </div>
                {/each}
                {#if hub.missing[e.id]?.length}<p class="problem">Still needed: {and(hub.missing[e.id].map((k) => fields.find((f) => f.key === k)?.label ?? k))}.</p>{/if}
                <button class="btn" type="submit" disabled={hub.busy}>Save settings</button>
              </form>
            {/if}
          {/if}
          {#if hub.error}<ErrorNotice text={hub.error} failure={hub.detail?.line === hub.error ? hub.detail.failure : null} />{/if}
          {#if hub.note}<p class="note" role="status">{hub.note}</p>{/if}
        </div>
      </div>

      <div class="insp-foot inspector-footer col">
        {#if hub.step === "remove"}
          <p class="confirm">Remove {info?.name ?? e.id}? Files it made stay, with their records.</p>
          <div class="row">
            <button class="btn lg danger" disabled={hub.busy} onclick={() => void confirmRemove(e.id)}>Remove</button>
            <button class="btn lg" disabled={hub.busy} onclick={() => (hub.step = null)}>Cancel</button>
          </div>
        {:else if !installed}
          <button class="btn primary lg wide" disabled={hub.busy || !e.file} onclick={() => ((hub.step = "review"), (hub.error = ""), (hub.note = ""))}>Install in {projectName}</button>
          <p class="fine">{info ? `Not vetted by Joinery · sha256 ${shortSha(info.sha256)}` : "Not vetted by Joinery"}</p>
        {:else}
          {#if kind === "library" && e.row?.active}
            <button class="btn primary lg wide" onclick={() => void browseLibrary(e.id)}><Icon name="search" cls="sm" />Browse library</button>
          {/if}
          <div class="row">
            {#if !e.row?.problem}
              <button class="btn lg" disabled={hub.busy} onclick={() => void setEnabled(e.id, !e.row?.enabled)}>{e.row?.enabled ? "Turn off" : "Turn on"}</button>
            {/if}
            <button class="btn lg" disabled={hub.busy} onclick={() => ((hub.step = "remove"), (hub.error = ""), (hub.note = ""))}>Remove</button>
          </div>
        {/if}
      </div>
    {/if}
  {/if}
</aside>

{#snippet permissions(i: AddonInfo)}
  <ul class="perms" aria-label="Permissions">
    {#if i.generative}
      <li class="addon-permission-row"><span class="pi gen"><Icon name="half" /></span><div><b>Runs a generative model</b><span>Every generating call stops until you allow it from your terminal. Made files are labelled as made with your custom tool.</span></div></li>
    {/if}
    <li class="addon-permission-row"><span class="pi"><Icon name="globe" /></span><div>
      {#if i.hosts.length}<b>Contacts {hostWord(i.hosts.length)}</b>{#each i.hosts as h (h)}<span class="mono">{h}</span>{/each}
      {:else}<b>Works offline</b><span>Contacts nothing over the network.</span>{/if}
    </div></li>
    {#if i.mcp_server}
      <li class="addon-permission-row"><span class="pi"><Icon name="plug" /></span><div><b>Journeyman can call it</b>
        <span>As <code class="mono inline">{i.mcp_server}</code>{#if i.generative && i.generative_tools?.length}: {and(i.generative_tools)} stop each time{/if}</span></div></li>
    {:else if i.kind === "library"}
      <li class="addon-permission-row"><span class="pi"><Icon name="plug" /></span><div><b>Only you import from it</b><span>Journeyman can use imported files, but can't search or download from this library.</span></div></li>
    {/if}
    {#if i.writes.length}
      <li class="addon-permission-row"><span class="pi"><Icon name="folder" /></span><div><b>Writes files</b>{#each i.writes as w (w)}<span class="mono">{w}</span>{/each}</div></li>
    {/if}
    {#if needsKey}
      <li class="addon-permission-row"><span class="pi"><Icon name="key" /></span><div><b>Needs an API key</b><span>Kept privately on this computer, never in the project</span></div></li>
    {/if}
  </ul>
{/snippet}

<style>
  .insp { border-left: 1px solid var(--line); background: var(--bg-raised); display: flex; flex-direction: column; min-height: 0; min-width: 0; height: 100%; }
  .insp-head { padding: 16px 48px 0 16px; flex: none; }
  .caution { margin: 0; display: flex; gap: 8px; align-items: flex-start; padding: 10px 12px; border: 1px solid var(--line-strong); border-radius: var(--r-md); background: var(--bg-sunk); color: var(--text-2); font-size: 12px; line-height: 1.5; }
  .caution :global(.ico) { flex: none; margin-top: 2px; color: var(--pending); }
  .insp-kicker { color: var(--text-3); font-size: 12px; }
  h2 { margin: 6px 0 8px; font-size: 15px; line-height: 1.35; font-weight: 500; }
  .labels { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 12px; }
  .tag.code { font-family: var(--mono); font-size: 11px; font-weight: 400; background: var(--bg-sunk); }
  .itabs { position: relative; display: flex; gap: 18px; border-bottom: 1px solid var(--line); padding: 0 16px; flex: none; }
  .itab { height: 34px; color: var(--text-3); font-weight: 500; font-size: 13px; transition: color var(--t-fast); }
  .itab:hover, .itab[aria-selected="true"] { color: var(--text); }
  .itab:active { transform: scale(var(--press)); }
  .ink { position: absolute; left: 0; bottom: -1px; width: 1px; height: 2px; background: var(--brass); transform-origin: left center; transition: transform var(--t-slow) var(--ease-io); }
  .scroll { overflow: auto; flex: 1; min-height: 0; }
  .insp-body { padding: 16px; display: flex; flex-direction: column; gap: 14px; }
  .quiet { margin: 0; padding: 0; color: var(--text-3); font-size: 13px; }
  aside > .quiet { padding: 16px; }
  .desc { margin: 0; line-height: 1.55; color: var(--text-2); }
  .step-title { margin: 0; font-size: 13px; font-weight: 500; }
  .kv { display: grid; grid-template-columns: 96px minmax(0, 1fr); gap: 8px 12px; margin: 0; font-size: 13px; }
  .kv dt { color: var(--text-3); }
  .kv dd { margin: 0; display: flex; flex-wrap: wrap; gap: 4px 6px; align-items: baseline; min-width: 0; overflow-wrap: anywhere; }
  .kv dd .mono, .perms span.mono { display: block; width: 100%; }
  code.inline { font-family: var(--mono); font-size: 11.5px; }
  .link { color: var(--accent-text); text-decoration: underline; text-underline-offset: 2px; text-align: left; overflow-wrap: anywhere; }
  .fine { margin: 0; color: var(--text-3); font-size: 12px; text-align: center; }
  .insp-body > .fine { text-align: left; }
  .addon-sends { display: grid; grid-template-columns: 44px minmax(0, 1fr); gap: 6px 12px; margin: 0; padding: 12px; border: 1px solid var(--pending); border-radius: var(--r-md); background: var(--pending-soft); font-size: 13px; line-height: 1.45; }
  .addon-sends dt { color: var(--pending-text); }
  .addon-sends dd { margin: 0; color: var(--text); }
  .perms { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: var(--r-md); overflow: hidden; }
  .addon-permission-row { display: flex; gap: 10px; padding: 9px 12px; font-size: 13px; line-height: 1.45; background: var(--bg-raised); }
  .addon-permission-row + .addon-permission-row { border-top: 1px solid var(--line); }
  .addon-permission-row div { display: flex; flex-direction: column; min-width: 0; overflow-wrap: anywhere; }
  .addon-permission-row b { font-weight: 500; }
  .addon-permission-row span { color: var(--text-2); }
  .pi { flex: none; padding-top: 1px; color: var(--text-3); }
  .pi.gen { color: var(--pending); }
  .intro { margin: 0; color: var(--text-2); font-size: 13px; line-height: 1.5; }
  .commands { display: flex; flex-direction: column; gap: 6px; }
  .problem { margin: 0; color: var(--pending-text); font-size: 13px; }
  .note { margin: 0; color: var(--ok-text); font-size: 13px; }
  .field { display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
  .field > span { color: var(--text-2); }
  .field small { color: var(--text-3); font-size: 12px; }
  .t3 { color: var(--text-3); }
  .settings { display: flex; flex-direction: column; gap: 14px; align-items: stretch; }
  .settings > .btn { align-self: flex-start; }
  .saved { display: flex; align-items: center; gap: 6px; color: var(--ok-text); }
  .saved .btn { margin-left: auto; }
  .plain { margin: 0; padding-left: 18px; color: var(--text-2); font-size: 13px; }
  .insp-foot { margin-top: auto; padding: 12px 16px; border-top: 1px solid var(--line); display: flex; gap: 8px; flex: none; background: var(--bg-raised); }
  .insp-foot.col { flex-direction: column; align-items: stretch; }
  .insp-foot .row { display: flex; gap: 8px; }
  .insp-foot .row .btn { flex: 1; justify-content: center; }
  .insp-foot .wide { justify-content: center; width: 100%; }
  .confirm { margin: 0; font-size: 13px; line-height: 1.45; }
  .btn.danger { color: var(--bad-text); }
</style>
