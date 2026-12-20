<script lang="ts">
  import { expand } from "../lib/motion";
  import { onMount } from "svelte";
  import Icon from "../components/Icon.svelte";
  import FormCheck from "../components/FormCheck.svelte";
  import ToolGlyph from "../components/ToolGlyph.svelte";
  import { createPlainProject, fileUrl, openExternal, pickDirectory, pickPaths } from "../lib/api";
  import { CREATE_ROWS, HISTORY, STEP_TITLES, createWizard } from "../lib/wizard-state.svelte";
  import { GROUPS, addsLine, connectorLabel, paletteFrom, readiness, steamError, summary, tilde, toolGroup } from "../lib/wizard";
  import type { Tool } from "../lib/setup-types";
  import { enter } from "../lib/motion";

  /** New project (the project manager's wizard, ProjectDialog MODE_NEW). */
  let { oncancel, oncreated }: { oncancel: () => void; oncreated: (path: string) => void } = $props();

  const wiz = createWizard();
  const w = wiz.w;
  let nameInput: HTMLInputElement | undefined = $state();
  // Each step slides in from the side it comes from: Next from the right, Back from the left.
  let bodyEl: HTMLDivElement | undefined = $state();
  let shownStep = -1;
  $effect(() => {
    const at = w.creating ? 99 : w.step;
    if (shownStep >= 0 && at !== shownStep) enter(bodyEl, { dx: at > shownStep ? 12 : -12, dy: 0, duration: 200 });
    shownStep = at;
  });
  let home = $state("");
  let detailsOpen = $state(false);
  let bannerDetails = $state(false);
  let broken = $state<Record<string, boolean>>({});

  onMount(() => {
    void wiz.load().then(() => {
      // $HOME shows as "~": the default folder is ~/Documents when it exists.
      if (w.parent.endsWith("/Documents")) home = w.parent.slice(0, -"/Documents".length);
    });
    requestAnimationFrame(() => {
      nameInput?.focus();
      nameInput?.select();
    });
  });

  const total = $derived(wiz.totalSteps());
  const last = $derived(w.step === total - 1);
  const problem = $derived(wiz.catalogueProblem());
  const bp = $derived(wiz.bp());
  const feats = $derived(wiz.features());
  const sum = $derived(summary(bp, feats, w.featuresOn));
  const steamOn = $derived(w.featuresOn.has("steam"));
  const bible = $derived(wiz.bibleQuestions());
  const brief = $derived(wiz.briefQuestions());
  const presets = $derived(wiz.blueprints()?.presets ?? []);
  const round = $derived(bp?.questions?.questions ?? []);
  const blocked = $derived(w.step === 0 ? wiz.step1Blocked() : w.step === 1 ? wiz.step2Blocked() : "");
  const title = $derived(
    w.creating ? (w.failedAt >= 0 ? "Project setup stopped" : w.finished && w.warning ? "Your project is ready" : "Setting up your project…") : (STEP_TITLES[w.step] ?? ""),
  );
  const primaryText = $derived(
    w.creating ? (w.failedAt >= 0 ? "Try again" : w.finished && w.warning ? "Open project" : "") : problem && w.step === 0 ? "Create plain project" : last ? "Create project" : "Next",
  );
  const progress = $derived.by(() => {
    const done = w.rows.filter((r) => r.state === "done" || r.state === "skipped").length;
    const running = w.rows.some((r) => r.state === "running") ? 0.4 : 0;
    return Math.max(4, ((done + running) / CREATE_ROWS.length) * 100);
  });
  const groupedTools = $derived(GROUPS.map(([g, label]) => [label, w.tools.filter((t) => toolGroup(t) === g)] as const).filter(([, list]) => list.length));
  const chosenNames = $derived(w.tools.filter((t) => w.chosenTools.has(t.id)).map((t) => t.name));
  const needsDocker = $derived(w.tools.find((t) => w.chosenTools.has(t.id) && t.status === "needs_docker"));
  const shownLook = $derived(bible.filter((q) => q.key !== "references" && q.key !== "palette"));
  const hasPalette = $derived(bible.some((q) => q.key === "palette"));

  // A finished project without warnings opens at once.
  $effect(() => {
    if (w.finished && !w.warning && w.failedAt < 0) oncreated(w.finished);
  });

  async function primary() {
    if (w.creating) {
      if (w.failedAt >= 0) await wiz.create(w.failedAt);
      else if (w.finished) oncreated(w.finished);
      return;
    }
    if (problem && w.step === 0) {
      if (wiz.nameError() || w.folderMessage) return;
      try {
        oncreated(await createPlainProject(w.name.trim(), wiz.path(), w.renderer));
      } catch (e) {
        w.folderMessage = String(e);
      }
      return;
    }
    if (blocked) return;
    if (w.step === 1 && !wiz.checkCustom()) return;
    if (last) {
      await wiz.checkFolder();
      if (w.folderMessage) {
        w.step = 0;
        return;
      }
      await wiz.create(0);
    } else {
      w.step += 1;
    }
  }
  function back() {
    if (w.step > 0) w.step -= 1;
  }
  async function changeFolder() {
    const dir = await pickDirectory("Choose a folder", w.parent);
    if (dir) {
      w.parent = dir;
      void wiz.checkFolder();
    }
  }
  function toggleTool(t: Tool, on: boolean) {
    const next = new Set(w.chosenTools);
    if (on) next.add(t.id);
    else next.delete(t.id);
    w.chosenTools = next;
  }
  async function addReferences() {
    const picked = await pickPaths("Add reference images", "Images", ["png", "jpg", "jpeg", "webp"]);
    addRefs(picked);
  }
  function addRefs(paths: string[]) {
    w.refError = "";
    w.refDetail = "";
    for (const p of paths) {
      const name = p.split("/").pop() ?? p;
      if (!/\.(png|jpe?g|webp)$/i.test(p)) {
        w.refError = `${name} isn't an image`;
        w.refDetail = "References can be PNG, JPEG or WebP images.";
        continue;
      }
      if (w.references.some((r) => r.path === p)) continue;
      if (w.references.length >= 20) {
        w.refError = "Up to 20 images";
        break;
      }
      w.references = [...w.references, { path: p, note: "" }];
    }
  }
  async function addDocuments() {
    const picked = await pickPaths("Add design documents", "Markdown, text or PDF", ["md", "txt", "pdf"]);
    w.docError = "";
    for (const p of picked) {
      const name = p.split("/").pop() ?? p;
      if (!/\.(md|txt|pdf)$/i.test(p)) {
        w.docError = `${name} can't be a design document. Use Markdown (.md), text (.txt) or PDF.`;
        continue;
      }
      if (w.documents.includes(p)) continue;
      if (w.documents.length >= 10) {
        w.docError = "Add up to 10 design documents.";
        break;
      }
      w.documents = [...w.documents, p];
    }
  }
  async function pickPalette() {
    const colours = await paletteFrom(w.references.map((r) => fileUrl("", r.path.replace(/^\//, ""))));
    if (colours.length) w.palette = [...colours, "", "", "", "", ""].slice(0, 5);
  }
  const docKind = (p: string) => (p.toLowerCase().endsWith(".pdf") ? "PDF" : p.toLowerCase().endsWith(".txt") ? "Text" : "Markdown");
  const shortPath = (p: string) => {
    const t = tilde(p, home);
    return t.length > 56 ? `${t.slice(0, 20)}…${t.slice(-34)}` : t;
  };
  const featureLabel = (id: string) => feats.find((f) => f.id === id)?.name ?? id;
  void featureLabel;
  /** A modal keeps the keyboard: Tab and Shift+Tab cycle through the wizard, never the start screen behind it. */
  let dialog: HTMLDivElement | undefined = $state();
  function trapTab(e: KeyboardEvent) {
    if (e.key !== "Tab" || !dialog) return;
    const all = [...dialog.querySelectorAll<HTMLElement>('button, a[href], input, select, textarea, [tabindex]:not([tabindex="-1"])')].filter((el) => !el.hasAttribute("disabled") && el.getClientRects().length && !el.closest("[inert]"));
    if (!all.length) return;
    const first = all[0], last = all[all.length - 1];
    const at = document.activeElement as HTMLElement | null;
    const inside = !!at && dialog.contains(at);
    if (!inside || (e.shiftKey && at === first) || (!e.shiftKey && at === last)) {
      e.preventDefault();
      (e.shiftKey ? last : first).focus();
    }
  }
</script>

<svelte:window onkeydown={trapTab} />

<div class="scrim" role="presentation" onkeydown={(e) => { if (e.key === "Escape" && !(w.creating && !w.finished && w.failedAt < 0)) oncancel(); }}>
  <div class="wizard" role="dialog" aria-label="New project" aria-modal="true" bind:this={dialog}>
    <header>
      <div class="titlerow">
        <h2>{title}</h2>
        {#if !w.creating && w.step === 2}<span class="opt">Optional</span>{/if}
        {#if w.creating}<span class="opt">{w.name}</span>{/if}
        <span class="sp"></span>
        {#if !w.creating}
          <span class="count num">Step {w.step + 1} of {total}</span>
        {/if}
      </div>
      {#if !w.creating && w.step === 1 && bp}<p class="intro">Picked for {bp.name}</p>{/if}
    </header>

    <div class="body" bind:this={bodyEl}>
      {#if w.creating}
        <div class="progress" class:bad={w.failedAt >= 0}><i style:--p={progress / 100}></i></div>
        <ol class="rows">
          {#each CREATE_ROWS as label, i (i)}
            {@const row = w.rows[i]}
            <li class={row.state}>
              {#if row.state === "running"}<span class="spinner"></span>{:else if row.state === "done" || row.state === "skipped"}<Icon name="check" cls="sm ok" />{:else if row.state === "failed"}<Icon name="x" cls="sm bad" />{:else}<span class="pend"></span>{/if}
              <span>{i === 2 && bp ? `Copying the ${bp.name} starting point` : label}{#if i === 2 && steamOn && row.state === "pending"}<span class="t3"> · Downloading GodotSteam</span>{/if}</span>
              {#if row.warning}<span class="warn">{row.warning}</span>{/if}
            </li>
          {/each}
        </ol>
        {#if w.failedAt >= 0}
          <div class="banner">
            <p>{w.failure} {w.details ? "Open Details to see why, then try again." : "Check the folder, then try again."}</p>
            {#if w.details}
              <button class="disclose" onclick={() => (detailsOpen = !detailsOpen)}><Icon name="chevR" cls="sm" />Details</button>
              {#if detailsOpen}<textarea class="mono details" readonly>{w.details}</textarea>{/if}
            {/if}
          </div>
        {/if}
      {:else if w.step === 0}
        <label class="field">Name
          <input bind:this={nameInput} value={w.name} aria-label="Project name" oninput={(e) => wiz.setName((e.currentTarget as HTMLInputElement).value)} onkeydown={(e) => { if (e.key === "Enter") void primary(); }} />
        </label>
        <div class="folder">
          <span class="t3">Saved in</span>
          <span class="mono path" title={wiz.path()}>{shortPath(wiz.path())}</span>
          <button class="link" aria-label="Change the folder" onclick={changeFolder}>Change…</button>
        </div>
        {#if problem}
          <div class="banner">
            <p>{problem.text}</p>
            <div class="row">
              <button class="btn sm" onclick={() => wiz.load()}>Try again</button>
              {#if problem.details}<button class="disclose" onclick={() => (bannerDetails = !bannerDetails)}><Icon name="chevR" cls="sm" />Details</button>{/if}
            </div>
            {#if bannerDetails}<pre class="mono details">{problem.details}</pre>{/if}
          </div>
        {:else if w.loading}
          <div class="loading"><span>Loading the starting points…</span><div class="bar"><i></i></div></div>
        {:else}
          <div class="cards" role="radiogroup" aria-label="Starting point">
            {#each wiz.blueprints()?.blueprints ?? [] as b (b.id)}
              <button class="card" role="radio" aria-checked={w.blueprint === b.id} title={b.pitch} onclick={() => wiz.chooseBlueprint(b.id)}>
                <span class="shot">
                  <!-- The starting point's real capture; without one, the plain well (no labelled placeholder). -->
                  {#if b.capture && !broken[b.id]}<img src={fileUrl("", b.capture.replace(/^\//, ""))} alt="" onerror={() => (broken[b.id] = true)} />{/if}
                </span>
                <span class="cname">{b.name}</span>
              </button>
            {/each}
          </div>
        {/if}
        {#if wiz.nameError() || w.folderMessage}<p class="msg error" role="alert">{wiz.nameError() || w.folderMessage}</p>{/if}
        <label class="field" title="Journeyman reads this before every request">One-sentence pitch (optional)
          <input bind:value={w.pitch} aria-label="One-sentence pitch" placeholder="e.g. A lighthouse keeper fixes the harbour before a storm." oninput={() => wiz.prefillBrief()} onkeydown={(e) => { if (e.key === "Enter") void primary(); }} />
        </label>
        <button class="disclose" aria-expanded={w.advancedOpen} onclick={() => (w.advancedOpen = !w.advancedOpen)}><Icon name="chevR" cls="sm {w.advancedOpen ? 'rot' : ''}" />Advanced</button>
        {#if w.advancedOpen}
          <fieldset class="radios" transition:expand>
            <legend>Renderer</legend>
            {#each [["forward_plus", "Forward+", "Best for desktop"], ["mobile", "Mobile", "Phones and tablets"], ["gl_compatibility", "Compatibility", "Older or web hardware"]] as [value, label, note] (value)}
              <label class="radio"><FormCheck kind="radio" name="renderer" {value} checked={w.renderer === value} onchange={(on) => { if (on) w.renderer = value as typeof w.renderer; }} />{label}<span class="t3"> – {note}</span></label>
            {/each}
          </fieldset>
        {/if}
      {:else if w.step === 1}
        <section>
          <h3>Features</h3>
          {#each feats as f (f.id)}
            <div class="feat" title={[f.summary, addsLine(f)].filter(Boolean).join("\n")}>
              <label class="switch">
                <FormCheck kind="switch" checked={w.featuresOn.has(f.id)} disabled={f.available === false} why={f.reason ?? ""} onchange={(on) => wiz.toggle(f.id, on)} />
                <span>{f.name}</span>
              </label>
              <span class="cap">{f.available === false ? f.reason : addsLine(f)}</span>
              {#if w.featureNotes[f.id]}<span class="note">{w.featureNotes[f.id]}</span>{/if}
              {#if f.id === "steam" && steamOn}
                <div class="steam">
                  <label class="field">Steam app ID
                    <input bind:value={w.steamId} inputmode="numeric" placeholder="Add later" title="From your Steamworks account. Without one, Steam stays off until you add it." class:err={!!steamError(w.steamId)} />
                  </label>
                  {#if steamError(w.steamId)}<p class="msg error">{steamError(w.steamId)}</p>{/if}
                  {#if w.featuresOn.has("online-play")}
                    <div class="seg-field"><span class="t3">Players connect through</span>
                      <div class="seg" role="radiogroup" aria-label="Players connect through">
                        <button role="radio" aria-checked={w.connect === "steam"} onclick={() => (w.connect = "steam")}>Steam</button>
                        <button role="radio" aria-checked={w.connect === "direct"} onclick={() => (w.connect = "direct")}>Direct (IP)</button>
                      </div>
                    </div>
                  {/if}
                </div>
              {/if}
            </div>
          {/each}
        </section>
        <section>
          <h3>Apps</h3>
          {#if !w.tools.length}
            <p class="t3">Loading the app list…</p>
          {:else}
            <div class="apps-sum">
              <span>{chosenNames.length ? chosenNames.join(", ") : "No apps chosen yet."}</span>
              <button class="link" aria-label="Change the apps" onclick={() => (w.appsOpen = !w.appsOpen)}>{w.appsOpen ? "Done" : "Change…"}</button>
            </div>
            <p class="cap">{w.toolsLoading ? "Checking…" : readiness(w.tools, w.chosenTools)}</p>
            {#if needsDocker}
              <div class="docker"><span>{needsDocker.status_reason || "Docker isn't running. Start Docker, then check again."}</span><button class="btn sm" onclick={() => wiz.checkTools()}>Check again</button></div>
            {/if}
            {#if w.appsOpen}
              {#each groupedTools as [label, list] (label)}
                <div class="tgroup"><h4>{label}</h4>
                  {#each list as t (t.id)}
                    <label class="tool" title={t.required ? "Always on: Godot is the engine every project runs on." : ""}>
                      <FormCheck checked={w.chosenTools.has(t.id) || !!t.required} disabled={!!t.required || t.available === false} why={t.required ? "Always on: Godot is the engine every project runs on." : (t.status_reason ?? "Not available on this computer")} onchange={(on) => toggleTool(t, on)} />
                      <ToolGlyph tool={t.id} />
                      <span class="tn">{t.name}</span>
                      <span class="blurb t3">{t.blurb ?? ""}</span>
                      <span class="tstatus" title={t.status_reason ?? ""}>{t.required ? "Always included" : (t.status_label ?? "")}</span>
                      {#if t.status === "needs_licence" && t.get_url}<button class="link" onclick={(e) => { e.preventDefault(); void openExternal(t.get_url!); }}>Get it</button>{/if}
                    </label>
                  {/each}
                </div>
              {/each}
              <button class="disclose" title="Choose how Joinery connects to each app" aria-expanded={w.appsAdvanced} onclick={() => (w.appsAdvanced = !w.appsAdvanced)}><Icon name="chevR" cls="sm {w.appsAdvanced ? 'rot' : ''}" />Advanced</button>
              {#if w.appsAdvanced}
                {#each w.tools.filter((t) => t.mcp_options?.length) as t (t.id)}
                  <div class="conn">
                    <span class="tn">{t.name}</span>
                    <select aria-label="{t.name} connection" value={w.connector[t.id]} onchange={(e) => {
                      const v = (e.currentTarget as HTMLSelectElement).value;
                      w.connector[t.id] = v;
                      if (v === "__own__") { w.custom[t.id] ??= { command: "", args: "" }; toggleTool(t, true); }
                    }}>
                      {#each t.mcp_options ?? [] as o (o.label)}<option value={o.label} disabled={o.usable === false} title="{o.label}\n{o.reason ?? ''}">{connectorLabel(o)}</option>{/each}
                      <option disabled>──────────</option>
                      <option value="__own__" title="A connection you choose. Joinery doesn't review it.">Use my own…</option>
                    </select>
                    {#if w.connector[t.id] !== "__own__"}
                      {@const o = t.mcp_options?.find((x) => x.label === w.connector[t.id])}
                      {#if o && o.state !== "chosen"}<p class="cap warnc">Not recommended: {(o.summary || "not reviewed yet").replace(/\.$/, "")}.</p>{/if}
                    {:else}
                      <div class="custom"><h4>Custom command</h4>
                        <label class="field">Command<input bind:value={w.custom[t.id].command} placeholder="e.g. npx my-connector" /></label>
                        <label class="field">Arguments<input bind:value={w.custom[t.id].args} placeholder="e.g. --stdio --port 8080" /></label>
                        {#if w.customErrorTool === t.id}<p class="msg error">{w.customError}</p>{/if}
                      </div>
                    {/if}
                  </div>
                {/each}
              {/if}
            {/if}
          {/if}
        </section>
        <section>
          <label class="field" title="Older versions of models, textures and sounds, so a change can be reverted. Fewer takes less space. Change it any time in Settings.">Keep older versions
            <select bind:value={w.history} aria-label="Keep older versions">
              {#each HISTORY as [id, label] (id)}<option value={id}>{label}</option>{/each}
            </select>
          </label>
        </section>
      {:else}
        {#if bible.length}
          <section>
            <div class="tiles">
              {#each w.references as r, i (r.path)}
                <div class="tile">
                  <img src={fileUrl("", r.path.replace(/^\//, ""))} alt="" />
                  <button class="x" title="Remove {r.path.split('/').pop()}" onclick={() => (w.references = w.references.filter((_, j) => j !== i))}>×</button>
                  <input bind:value={w.references[i].note} maxlength="200" placeholder="What to take" title="What to take from {r.path.split('/').pop()}" aria-label="What to take from {r.path.split('/').pop()}" />
                </div>
              {/each}
              <button class="drop" class:tile={w.references.length > 0} title="PNG, JPEG or WebP, up to 20. Drop them here or click to choose." aria-label="Add reference images" onclick={addReferences}>{w.references.length ? "+ Add" : "Drop images"}</button>
            </div>
            {#if w.refError}
              <div class="err-line"><span>{w.refError}{#if w.refDetail}<span class="t3"> {w.refDetail}</span>{/if}</span><button class="link" onclick={() => (w.refError = "")}>Dismiss</button></div>
            {/if}
            {#if hasPalette}
              <h3>Palette</h3>
              <div class="swatches">
                {#each w.palette as c, i (i)}
                  <label class="swatch" class:empty={!c} style:background={c || "transparent"} title="Choose a colour">
                    <input type="color" aria-label="Colour {i + 1}" value={c || "#808080"} onchange={(e) => (w.palette[i] = (e.currentTarget as HTMLInputElement).value)} />
                  </label>
                {/each}
                <button class="btn sm" disabled={!w.references.length} onclick={pickPalette}>Pick from references</button>
                <button class="link" onclick={() => (w.palette = ["", "", "", "", ""])}>Clear</button>
              </div>
            {/if}
          </section>
          <section>
            <h3>Look and sound</h3>
            {#each shownLook as q (q.key)}
              <label class="field">{q.key === "vision" && q.label.endsWith("?") ? "Feel" : q.label}
                {#if q.multiline}<textarea rows="2" bind:value={w.look[q.key]} placeholder={q.placeholder ?? ""}></textarea>{:else}<input bind:value={w.look[q.key]} placeholder={q.placeholder ?? ""} />{/if}
              </label>
            {/each}
          </section>
        {/if}
        {#if brief.length}
          <section>
            <h3>Game brief</h3>
            {#each brief as q (q.key)}
              <label class="field">{q.label}
                {#if q.key === "pitch"}
                  <input value={w.briefPitch} placeholder={q.placeholder ?? ""} oninput={(e) => { w.briefPitch = (e.currentTarget as HTMLInputElement).value; w.typed = new Set([...w.typed, "pitch"]); }} />
                {:else}
                  <input value={w.briefAudience} placeholder={q.placeholder ?? ""} oninput={(e) => { w.briefAudience = (e.currentTarget as HTMLInputElement).value; w.typed = new Set([...w.typed, "audience"]); }} />
                {/if}
                {#if q.hint}<span class="cap">{q.hint}</span>{/if}
              </label>
            {/each}
            <h4 title="Markdown, text or PDF, up to 10. Open parts of the brief are copied from their matching headings.">Design documents</h4>
            {#each w.documents as d, i (d)}
              <div class="doc"><Icon name="file" cls="sm" /><span>{d.split("/").pop()}</span><span class="t3">{docKind(d)}</span><button class="x" title="Remove {d.split('/').pop()}" onclick={() => (w.documents = w.documents.filter((_, j) => j !== i))}>×</button></div>
            {/each}
            <button class="btn sm" onclick={addDocuments}>Add documents…</button>
            {#if w.docError}<p class="msg error">{w.docError}</p>{/if}
          </section>
        {/if}
        {#if round.length}
          <section>
            <button class="disclose" title="Optional. Each answer goes into the brief marked as yours. A question left as suggested stays a suggestion, and Skip leaves it open." aria-expanded={w.roundOpen} onclick={() => (w.roundOpen = !w.roundOpen)}><Icon name="chevR" cls="sm {w.roundOpen ? 'rot' : ''}" />Answer {round.length} short questions</button>
            {#if w.roundOpen}
              {#if bp?.questions?.intro}<p class="cap">{bp.questions.intro}</p>{/if}
              {#each round as q (q.key)}
                <label class="field">{q.ask}
                  <select value={w.round[q.key] ?? q.default} onchange={(e) => (w.round[q.key] = (e.currentTarget as HTMLSelectElement).value)}>
                    {#each q.choices as c (c.id)}
                      <option value={c.id} title={c.brief}>{c.id === q.default ? `${c.label} (suggested)` : c.label}</option>
                    {/each}
                    <option disabled>──────────</option>
                    <option value="skip" title="Leave this open in the brief">Skip</option>
                  </select>
                </label>
              {/each}
            {/if}
          </section>
        {/if}
        {#if presets.length && bible.length}
          <section>
            <label class="field" title="Camera, model and animation rules to start from. Change them any time in the look.">Starting rules
              <select bind:value={w.preset}>{#each presets as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select>
            </label>
          </section>
        {/if}
      {/if}
    </div>

    <footer>
      <button class="btn ghost" onclick={oncancel}>Cancel</button>
      <span class="sp"></span>
      {#if !w.creating && last && sum.short}
        <button class="sumbtn t3" title={sum.long} onclick={() => (w.summaryOpen = !w.summaryOpen)}>{w.summaryOpen ? sum.long : sum.short}</button>
      {/if}
      {#if !w.creating && w.step > 0}<button class="btn" onclick={back}>Back</button>{/if}
      {#if primaryText}
        <button class="btn primary" disabled={!w.creating && !problem && !!blocked} title={blocked} onclick={primary}>{primaryText}</button>
      {/if}
    </footer>
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; background: var(--scrim); display: grid; place-items: center; z-index: 60; animation: fade var(--t-med) var(--ease-out); }
  :global(:root[data-platform="mac"]) .scrim { padding-top: var(--titlebar-h); }
  .wizard { width: min(720px, 90vw); height: min(760px, calc(100vh - var(--titlebar-h) - 48px)); background: var(--bg-raised); border: 1px solid var(--line-strong); border-radius: var(--r-xl); box-shadow: var(--shadow-lg); display: flex; flex-direction: column; overflow: hidden; animation: pop var(--t-slow) var(--ease-out); }
  header { padding: 24px 24px 8px; }
  .titlerow { display: flex; align-items: center; gap: 8px; }
  h2 { margin: 0; font-size: 15px; font-weight: 500; }
  .opt { color: var(--text-3); font-size: 13px; }
  .sp { flex: 1; }
  .count { color: var(--text-3); font-size: 12px; }
  .intro { margin: 4px 0 0; color: var(--text-3); font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .body { flex: 1; overflow: auto; padding: 12px 24px 24px; display: flex; flex-direction: column; gap: 16px; }
  footer { display: flex; align-items: center; gap: 8px; padding: 12px 24px; border-top: 1px solid var(--line); }
  .field { display: flex; flex-direction: column; gap: 4px; font-size: 13px; font-weight: 500; color: var(--text-2); }
  .field input, .field select, .field textarea { height: 32px; padding: 0 12px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg-raised); color: var(--text); font-weight: 400; font-size: 13px; transition: border-color var(--t-fast), box-shadow var(--t-fast); }
  .field input:focus-visible, .field select:focus-visible, .field textarea:focus-visible { outline: none; border-color: var(--tint); box-shadow: 0 0 0 3px color-mix(in srgb, var(--tint) 18%, transparent); }
  .field textarea { height: auto; padding: 8px 12px; resize: vertical; font: inherit; font-weight: 400; }
  .field input.err { border-color: var(--bad); }
  .folder { display: flex; align-items: center; gap: 8px; font-size: 13px; min-width: 0; }
  .path { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
  .link { color: var(--text-2); font-weight: 500; text-decoration: underline; text-underline-offset: 3px; font-size: 13px; flex: none; transition: color var(--t-fast); }
  .link:hover { color: var(--text); }
  .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .card { display: flex; flex-direction: column; border: 1px solid var(--line); border-radius: var(--r-lg); overflow: hidden; background: var(--bg); text-align: left; transition: border-color var(--t-fast), box-shadow var(--t-fast), transform var(--t-fast); }
  .card:hover { box-shadow: var(--shadow-md); }
  .card:active { transform: scale(.99); }
  /* The chosen starting point: the brass selection hairline. */
  .card[aria-checked="true"] { border-color: var(--brass); }
  .shot { aspect-ratio: 16 / 9; background: var(--bg-sunk); display: grid; place-items: center; overflow: hidden; }
  .shot img { width: 100%; height: 100%; object-fit: cover; }
  .cname { padding: 8px 12px; font-weight: 500; }
  .loading { display: flex; flex-direction: column; gap: 8px; color: var(--text-3); font-size: 13px; }
  .bar { height: 3px; background: var(--bg-active); border-radius: var(--r-full); overflow: hidden; }
  .bar i { display: block; width: 30%; height: 100%; background: var(--making); animation: indet 1.2s var(--ease-io) infinite; }
  @keyframes indet { from { transform: translateX(-100%); } to { transform: translateX(340%); } }
  .msg { margin: 0; font-size: 13px; color: var(--text-3); }
  .msg.error, .error { color: var(--bad-text); }
  .disclose { align-self: flex-start; display: inline-flex; gap: 4px; align-items: center; color: var(--text-2); font-size: 13px; font-weight: 500; transition: color var(--t-fast); }
  .disclose:hover { color: var(--text); }
  .disclose :global(.rot) { transform: rotate(90deg); }
  .radios { border: 0; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
  .radios legend { font-size: 13px; font-weight: 500; color: var(--text-2); margin-bottom: 8px; }
  .radio { display: flex; gap: 8px; align-items: center; font-size: 13px; }
  section { display: flex; flex-direction: column; gap: 8px; }
  section > .btn { align-self: flex-start; }
  h3 { margin: 8px 0 0; font-size: 13px; font-weight: 500; }
  h4 { margin: 4px 0 0; font-size: 12px; font-weight: 500; color: var(--text-3); }
  .feat { display: flex; flex-direction: column; gap: 2px; padding: 4px 0; }
  .switch { display: flex; gap: 8px; align-items: center; font-weight: 500; }
  .cap { color: var(--text-3); font-size: 12px; margin: 0; }
  .warnc { color: var(--pending-text); }
  .note { color: var(--text-2); font-size: 12px; }
  .steam { margin: 8px 0 0 24px; display: flex; flex-direction: column; gap: 8px; }
  .seg-field { display: flex; align-items: center; gap: 12px; font-size: 13px; }
  .seg button { padding: 0 12px; font-size: 13px; transition: background var(--t-fast); }
  .seg button:hover { background: var(--bg-hover); }
  .seg button[aria-checked="true"] { background: var(--bg-active); font-weight: 500; }
  .apps-sum { display: flex; gap: 12px; align-items: baseline; justify-content: space-between; }
  .docker { display: flex; gap: 12px; align-items: center; padding: 8px 12px; border: 1px solid var(--line); border-radius: var(--r-sm); font-size: 13px; }
  .tgroup { display: flex; flex-direction: column; gap: 4px; }
  .tool { display: grid; grid-template-columns: 16px 16px auto 1fr auto auto; gap: 8px; align-items: center; font-size: 13px; min-height: 28px; }
  .tn { font-weight: 500; }
  .blurb { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .tstatus { color: var(--text-3); font-size: 12px; }
  .conn { display: flex; flex-direction: column; gap: 8px; padding: 8px 0; border-top: 1px solid var(--line); }
  .conn select { height: 32px; border: 1px solid var(--line-strong); border-radius: var(--r-sm); background: var(--bg-raised); padding: 0 8px; }
  .custom { display: flex; flex-direction: column; gap: 8px; }
  .tiles { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; }
  .tile { position: relative; aspect-ratio: 4 / 3; border-radius: var(--r-lg); overflow: hidden; border: 1px solid var(--line); background: var(--bg-sunk); }
  .tile img { width: 100%; height: 100%; object-fit: cover; }
  .tile input { position: absolute; left: 8px; right: 8px; bottom: 8px; height: 28px; padding: 0 8px; border-radius: var(--r-sm); border: 1px solid var(--line-strong); background: var(--bg-raised); font-size: 12px; }
  .x { position: absolute; top: 8px; right: 8px; width: 24px; height: 24px; border-radius: var(--r-full); background: var(--overlay); color: var(--on-overlay); }
  .doc .x { position: static; background: none; color: var(--text-3); }
  .drop { grid-column: 1 / -1; height: 72px; border: 1px dashed var(--line-strong); border-radius: var(--r-lg); color: var(--text-2); font-weight: 500; }
  .drop.tile { grid-column: auto; height: auto; aspect-ratio: 4 / 3; }
  .err-line { display: flex; gap: 12px; align-items: center; color: var(--bad-text); font-size: 13px; }
  .swatches { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
  .swatch { position: relative; width: 32px; height: 32px; border-radius: var(--r-md); border: 1px solid var(--line-strong); cursor: default; }
  .swatch.empty { border-style: dashed; }
  .swatch input { position: absolute; inset: 0; opacity: 0; cursor: default; }
  .doc { display: flex; gap: 8px; align-items: center; font-size: 13px; }
  .sumbtn { font-size: 12px; max-width: 360px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .progress { height: 4px; border-radius: var(--r-full); background: var(--bg-active); overflow: hidden; }
  /* Scaled, never resized (transform only). */
  .progress i { display: block; width: 100%; height: 100%; background: var(--making); transform: scaleX(var(--p, 0)); transform-origin: left center; transition: transform var(--t-progress) var(--ease-out); }
  .progress.bad i { background: var(--bad); }
  .rows { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 8px; }
  .rows li { display: flex; flex-wrap: wrap; gap: 8px 12px; align-items: center; font-size: 13px; }
  .rows li.pending { color: var(--text-3); }
  .rows :global(.ok) { color: var(--ok); } .rows :global(.bad) { color: var(--bad); }
  .warn { flex-basis: 100%; margin-left: 24px; color: var(--bad-text); font-size: 12px; }
  .pend { width: 14px; height: 14px; border-radius: var(--r-full); border: 1.5px solid var(--line-strong); }
  .spinner { color: var(--making); }
  .banner { border: 1px solid var(--line-strong); border-radius: var(--r-lg); padding: 12px; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
  .banner p { margin: 0; }
  .banner .row { display: flex; gap: 12px; align-items: center; }
  .details { max-height: 180px; overflow: auto; white-space: pre-wrap; background: var(--bg-sunk); border-radius: var(--r-md); padding: 8px; margin: 0; width: 100%; min-height: 120px; border: 0; color: var(--text); }
</style>
