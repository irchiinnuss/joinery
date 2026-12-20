<script lang="ts">
  import { expand } from "../../lib/motion";
  import FormCheck from "../../components/FormCheck.svelte";
  // Remote: follow and direct Journeyman from a phone (remote_setting.gd, remote_devices.gd).
  import { onDestroy, onMount } from "svelte";
  import { openExternal, settingsRead, settingsWrite } from "../../lib/api";
  import { CliSetting, failure, when } from "./cli.svelte";

  let { project }: { project: string } = $props();

  interface Device {
    id: string;
    name: string;
    platform?: string;
    scopes?: string[];
    projects?: string[];
    last_seen?: number;
    push?: number;
    state?: string;
  }
  interface Status {
    error?: string;
    enabled: boolean;
    running?: boolean;
    url?: string;
    served?: boolean;
    funnel?: boolean;
    tailscale?: { installed?: boolean; running?: boolean; message?: string };
    devices?: Device[];
    helper?: boolean;
    keep_awake?: boolean;
    known_projects?: { id: string; name: string }[];
    expiry?: { unused_days?: number; absolute_days?: number };
  }
  const status = new CliSetting<Status>("remote", "Remote");

  const EXPIRY: [number, number][] = [[7, 30], [30, 90], [90, 365]];
  const SCOPES: [string, string][] = [["Follow only", "watch"], ["Follow and chat", "watch,chat"], ["Everything", "watch,chat,decide"]];
  const ACTIONS: Record<string, string> = {
    prompt: "Sent a message",
    chat_task: "Sent to another chat",
    cancel: "Stopped",
    cancel_tasks: "Stopped tasks",
    todo_go: "Pressed Go",
    todo_cancel: "Cancelled a to-do",
    decision: "Decided a change",
    provider_switch: "Answered a limit",
    art_review: "Read the art direction",
    open: "Opened a project",
    pair: "Pairing",
    revoke: "Revoked",
    scopes: "Changed what it may do",
    push: "Notifications",
    art_approval: "Approve the look",
    origin_review: "Read the files with no recorded origin",
    origin_record: "Record where files came from",
    auto_accept: "Tried to change automatic Accept",
    remote_on: "Remote turned on",
    remote_off: "Remote turned off",
    helper_on: "Kept available when Joinery is closed",
    helper_off: "No longer kept available when closed",
    tailscale_serve: "Put on the tailnet",
    forget_all: "Unpaired every device",
    projects: "Changed which projects it opens",
    expiry: "Changed how long devices last",
  };

  onMount(() => void status.load(project));

  const s = $derived(status.value);
  const readError = $derived(status.error && !s ? status.error : (s?.error ?? ""));
  const on = $derived(!!s?.enabled);
  const tsInstalled = $derived(s?.tailscale?.installed !== false);
  const tsRunning = $derived(s?.tailscale?.running !== false);
  const devices = $derived(s?.devices ?? []);
  const known = $derived(s?.known_projects ?? []);

  async function toggle(next: boolean) {
    if (await status.write(project, "remote", next, { enabled: next })) await status.load(project);
  }

  let askServe = $state(false);
  async function serve() {
    askServe = false;
    if (await status.write(project, "remote_tailscale")) await status.load(project);
  }

  let copied = $state(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(s?.url ?? "");
      copied = true;
      setTimeout(() => (copied = false), 1600);
    } catch {
      status.error = "Couldn't copy the address.";
    }
  }

  async function sub(key: string, value: boolean, field: "helper" | "keep_awake") {
    if (await status.write(project, key, value, { [field]: value })) await status.load(project);
  }

  // ---------- pairing ----------
  type Pairing = { pairing_id: string; code: string; expires?: number; url?: string; qr_data?: string };
  type Request = { id: string; name?: string; question?: string };
  let pairing = $state<Pairing | null>(null);
  let request = $state<Request | null>(null);
  let pairNote = $state("");
  let pairError = $state("");
  let pairBusy = $state(false);
  let poll: ReturnType<typeof setInterval> | undefined;
  let expiry: ReturnType<typeof setTimeout> | undefined;
  const pairTip = $derived(!on ? "Turn Remote on first" : !s?.served ? "Put Remote on your tailnet first" : "");

  function stopPairing() {
    clearInterval(poll);
    clearTimeout(expiry);
    poll = expiry = undefined;
  }
  onDestroy(stopPairing);

  async function pair() {
    stopPairing();
    pairBusy = true;
    pairNote = pairError = "";
    request = null;
    try {
      pairing = await settingsWrite<Pairing>(project, "remote_pair");
      const id = pairing.pairing_id;
      poll = setInterval(() => void check(id), 2000);
      expiry = setTimeout(() => {
        stopPairing();
        pairing = null;
        request = null;
        pairNote = "The code expired. Pair a device makes a new one.";
      }, 300_000);
    } catch (e) {
      pairError = failure(e, "Remote", "change");
    } finally {
      pairBusy = false;
    }
  }
  async function check(id: string) {
    if (request) return;
    try {
      const out = await settingsRead<{ requests?: Request[]; pairing?: string; text?: string }>(project, "remote_requests", id);
      if (pairing?.pairing_id !== id) return;
      if (out.text) {
        stopPairing();
        pairing = null;
        pairNote = out.text;
        return;
      }
      request = out.requests?.[0] ?? null;
    } catch (e) {
      pairError = failure(e, "Remote");
    }
  }
  async function answer(allow: boolean) {
    const r = request;
    if (!r) return;
    try {
      await settingsWrite(project, "remote_confirm", { request: r.id, allow });
      request = null;
      if (allow) {
        stopPairing();
        pairing = null;
        pairNote = `${r.name ?? "The device"} is paired.`;
        await status.load(project);
      }
    } catch (e) {
      pairError = failure(e, "Remote", "change");
    }
  }

  // ---------- devices ----------
  const scopeOf = (d: Device) => (d.scopes?.includes("decide") ? SCOPES[2][1] : d.scopes?.includes("chat") ? SCOPES[1][1] : SCOPES[0][1]);
  async function setScopes(d: Device, scopes: string) {
    const devicesNext = devices.map((x) => (x.id === d.id ? { ...x, scopes: scopes.split(",") } : x));
    if (await status.write(project, "remote_scopes", { device: d.id, scopes }, { devices: devicesNext })) await status.load(project);
  }
  async function revoke(d: Device) {
    if (await status.write(project, "remote_revoke", d.id)) await status.load(project);
  }
  const allowedOf = (d: Device) => known.filter((p) => d.projects?.includes(p.id)).map((p) => p.id);
  const projectsText = (d: Device) => {
    const allowed = allowedOf(d);
    return allowed.length ? `Only ${known.filter((p) => allowed.includes(p.id)).map((p) => p.name).join(", ")}` : "Every project";
  };
  let projMenu = $state("");
  async function setProjects(d: Device, item: string) {
    projMenu = "";
    let chosen = allowedOf(d);
    if (item) chosen = chosen.includes(item) ? chosen.filter((x) => x !== item) : [...chosen, item];
    else chosen = [];
    const devicesNext = devices.map((x) => (x.id === d.id ? { ...x, projects: chosen } : x));
    if (await status.write(project, "remote_projects", { device: d.id, projects: chosen }, { devices: devicesNext })) await status.load(project);
  }
  let askForget = $state(false);
  async function forgetAll() {
    askForget = false;
    if (await status.write(project, "remote_forget_all")) await status.load(project);
  }

  const expiryIndex = $derived.by(() => {
    const e = s?.expiry;
    const i = EXPIRY.findIndex(([u, a]) => u === Number(e?.unused_days ?? 30) && a === Number(e?.absolute_days ?? 90));
    return i < 0 ? 1 : i;
  });
  async function setExpiry(i: number) {
    const [unused_days, absolute_days] = EXPIRY[i];
    await status.write(project, "remote_expiry", { unused_days, absolute_days }, { expiry: { unused_days, absolute_days } });
  }

  // ---------- activity ----------
  let activityOpen = $state(false);
  let entries = $state<Record<string, unknown>[] | null>(null);
  let activityError = $state("");
  async function loadActivity() {
    try {
      const out = await settingsRead<{ entries?: Record<string, unknown>[] }>(project, "remote_log");
      entries = [...(out.entries ?? [])].reverse().slice(0, 20);
      activityError = "";
    } catch (e) {
      activityError = failure(e, "Remote");
    }
  }
  function line(e: Record<string, unknown>): string {
    const action = String(e.action ?? "");
    let words = ACTIONS[action] ?? action.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
    if (action === "decision" && "accept" in e) words = e.accept ? "Accepted a change" : "Discarded a change";
    let out = `${when(Number(e.ts ?? 0))}  ${words}`;
    if (e.device_name) out += ` · ${e.device_name}`;
    if (e.result !== "ok") {
      out += e.result === "refused" ? " · refused" : " · failed";
      if (e.reason) out += `: ${e.reason}`;
    }
    return out;
  }
</script>

<div class="remote-section">
  <div class="card">
    <div class="srow">
      <div class="l">
        <b>Remote</b>
        <span>Follow and direct Journeyman from your phone</span>
      </div>
      {#if s || readError}
        <FormCheck kind="switch" aria-label="Remote" checked={on} disabled={!!readError || status.busy} why={readError ? "Remote settings couldn't be read" : ""} onchange={(on) => void toggle(on)} />
      {:else}<span class="skel" aria-label="Checking"></span>{/if}
    </div>
    {#if readError || status.error}
      <div class="srow"><span class="err">{readError || status.error}</span></div>
    {/if}
    {#if s && !s.error}
      <div class="srow state">
        <div class="l">
          {#if !on}<span>Off. Paired devices stay paired.</span>
          {:else if !tsInstalled}<span>Your phone reaches this Mac through Tailscale. Install it here and on your phone.</span>
          {:else if !tsRunning}<span>{s.tailscale?.message}</span>
          {:else if s.funnel}<span>Tailscale Funnel puts Remote on the public internet, and Remote refuses that. Turn Funnel off for it in Tailscale.</span>
          {:else if !s.served}<span>One step left: put Remote on your tailnet, so your phone can open it</span>
          {:else}<span>On your phone: <span class="mono">{s.url}</span></span>{/if}
        </div>
        {#if on && !tsInstalled}<button class="btn sm" onclick={() => void openExternal("https://tailscale.com/download")}>Get Tailscale</button>
        {:else if on && tsRunning && !s.funnel && !s.served}<button class="btn sm" disabled={askServe} onclick={() => (askServe = true)}>Put it on my tailnet</button>
        {:else if on && tsRunning && !s.funnel && s.served}<button class="btn sm" onclick={() => void copy()}>{copied ? "Copied" : "Copy address"}</button>{/if}
      </div>
      {#if askServe}
        <div class="confirm" role="alertdialog" aria-label="Put Remote on your tailnet">
          <p>Run <code class="mono">tailscale serve</code> for Remote? Only devices signed in to your tailnet can reach it, over HTTPS. You can undo it with <code class="mono">tailscale serve reset</code>.</p>
          <button class="btn sm" onclick={() => (askServe = false)}>Cancel</button>
          <button class="btn sm primary" onclick={() => void serve()}>Put it on my tailnet</button>
        </div>
      {/if}
      {#if on}
        <div class="srow sub">
          <div class="l"><b>When Joinery is closed</b><span>Your phone can still open your projects</span></div>
          <FormCheck kind="switch" aria-label="When Joinery is closed" checked={!!s.helper} disabled={status.busy} onchange={(on) => void sub("remote_helper", on, "helper")} />
        </div>
        <div class="srow sub">
          <div class="l"><b>Keep this Mac awake</b><span>While it's plugged in and Remote is on</span></div>
          <FormCheck kind="switch" aria-label="Keep this Mac awake" checked={!!s.keep_awake} disabled={status.busy} onchange={(on) => void sub("remote_keep_awake", on, "keep_awake")} />
        </div>
      {/if}

      <div class="srow">
        <div class="l">
          <b>Pair a device</b>
          {#if pairError}<span class="err">{pairError}</span>{:else if pairNote}<span>{pairNote}</span>{:else}<span>A code your phone uses once</span>{/if}
        </div>
        <span title={pairTip}><button class="btn sm" disabled={!on || !s.served || pairBusy} onclick={() => void pair()}>Pair a device</button></span>
      </div>
      {#if pairing}
        <div class="srow pairing">
          {#if pairing.qr_data}<img src={pairing.qr_data} width="192" height="192" alt="Pairing QR code" />{/if}
          <div class="l">
            <b class="mono code">{pairing.code}</b>
            <span>Scan it with your phone's camera, or open the address and type the code. It works for 5 minutes.</span>
            {#if pairing.url}<span class="mono">{pairing.url}</span>{/if}
          </div>
        </div>
      {/if}
      {#if request}
        <div class="confirm" role="alertdialog" aria-label="Pairing request">
          <p>{request.question ?? `Pair "${request.name ?? "a device"}"?`}</p>
          <button class="btn sm" onclick={() => void answer(false)}>Cancel</button>
          <button class="btn sm primary" onclick={() => void answer(true)}>Pair</button>
        </div>
      {/if}

      <div class="srow">
        <div class="l">
          <b>Unpair after</b>
          <span>And {EXPIRY[expiryIndex][1]} days after pairing, used or not.</span>
        </div>
        <select class="input" aria-label="Unpair after" value={String(expiryIndex)} disabled={status.busy} onchange={(e) => void setExpiry(Number(e.currentTarget.value))}>
          {#each EXPIRY as [u], i (u)}<option value={String(i)}>{u} days unused</option>{/each}
        </select>
      </div>
    {/if}
  </div>

  {#if s && !s.error}
    <h4>Devices</h4>
    <div class="card devices">
      {#each devices as d (d.id)}
        <div class="srow device">
          <div class="l">
            <b>{d.name || "Phone"}</b>
            {#if (d.last_seen ?? 0) > 0 || (d.push ?? 0) > 0}
              <span>{[(d.last_seen ?? 0) > 0 ? `Last seen ${when(Number(d.last_seen))}` : "", (d.push ?? 0) > 0 ? "Notifications on" : ""].filter(Boolean).join(" · ")}</span>
            {/if}
            {#if known.length}
              <div class="menu-wrap">
                <button class="link" aria-haspopup="menu" aria-expanded={projMenu === d.id} aria-label={`Projects ${d.name} can open`} onclick={() => (projMenu = projMenu === d.id ? "" : d.id)}>{projectsText(d)}</button>
                {#if projMenu === d.id}
                  <div class="menu" role="menu">
                    <button class="menu-item" role="menuitemradio" aria-checked={allowedOf(d).length === 0} onclick={() => void setProjects(d, "")}><span class="label">Every project</span></button>
                    <div class="menu-sep"></div>
                    {#each known as p (p.id)}
                      <button class="menu-item" role="menuitemcheckbox" aria-checked={allowedOf(d).includes(p.id)} onclick={() => void setProjects(d, p.id)}><span class="label">{p.name}</span></button>
                    {/each}
                  </div>
                {/if}
              </div>
            {/if}
          </div>
          <div class="ctl">
            <select class="input" aria-label={`What ${d.name} may do`} title="Everything includes Accept and Discard, approving the look, and recording where files came from" value={scopeOf(d)} disabled={status.busy} onchange={(e) => void setScopes(d, e.currentTarget.value)}>
              {#each SCOPES as [label, value] (value)}<option {value}>{label}</option>{/each}
            </select>
            <button class="btn" aria-label={`Revoke ${d.name}`} disabled={status.busy} onclick={() => void revoke(d)}>Revoke</button>
          </div>
        </div>
      {:else}
        <div class="srow"><span class="t3">No phone is paired yet</span></div>
      {/each}
      {#if devices.length > 1}
        <div class="srow end"><button class="btn sm" aria-label="Unpair every device" onclick={() => (askForget = true)}>Unpair all</button></div>
      {/if}
      {#if askForget}
        <div class="confirm" role="alertdialog" aria-label="Unpair every device">
          <p>Unpair every device? Each one needs a new code to come back.</p>
          <button class="btn sm" onclick={() => (askForget = false)}>Cancel</button>
          <button class="btn sm primary" onclick={() => void forgetAll()}>Unpair all</button>
        </div>
      {/if}
    </div>
    <button class="fold" aria-expanded={activityOpen} onclick={() => { activityOpen = !activityOpen; if (activityOpen) void loadActivity(); }}><span class="chev">›</span>Activity</button>
    {#if activityOpen}
      <div class="activity" transition:expand>
        {#if activityError}<span class="err">{activityError}</span>
        {:else if entries === null}<span class="skel" aria-label="Checking"></span>
        {:else if !entries.length}<span class="t3">Nothing yet</span>
        {:else}{#each entries as e, i (i)}<div class="act">{line(e)}</div>{/each}{/if}
      </div>
    {/if}
  {/if}
</div>

<style>
  .pairing { align-items: flex-start; padding-block: 12px; }
  .pairing img { width: 192px; height: 192px; image-rendering: pixelated; border-radius: var(--r-sm); background: #fff; flex: none; }
  .code { font-size: 20px; letter-spacing: .12em; margin-bottom: 4px; }
  .end { justify-content: flex-end; }
  .menu-wrap { position: relative; display: block; width: fit-content; margin-top: 2px; }
  .menu-wrap .link { font-size: 12px; }
  .menu-wrap .menu { left: 0; top: calc(100% + 4px); }
  .activity { display: flex; flex-direction: column; gap: 2px; padding: 4px 0 0 18px; font-size: 12px; color: var(--text-2); }
  .act { white-space: pre-wrap; font-variant-numeric: tabular-nums; }
</style>
