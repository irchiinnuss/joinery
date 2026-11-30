// The Team tab's state (ADR 0100): `joinery team activity` for the open project,
// the actions on the user's clicks (src-tauri/src/team.rs runs them, streaming
// `team://progress`), refs watching (`team://refs`) and the background fetch
// (`team://fetched`). The Team tab shows only once the project has a remote; until
// then "Share with a team…" (project menu, Settings) opens the add-a-remote dialog.
import { untrack } from "svelte";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "./errors";
import { cancelTurn, decide as sendDecision, openInApp, settingsWrite } from "./api";
import { addTab, removeTab } from "./tabs.svelte";
import { UNDO_WINDOW, app, decide, go, openHooks, refreshTxs, send, toast, txById } from "./store.svelte";
import type { GraphCommit } from "./teamGraph";

export interface TeamBranch {
  name: string;
  tip: string;
  author: string;
  email: string;
  time: number;
  base: string;
  mine: boolean;
  ahead: number;
  behind: number;
  changes: { commit: string; title: string; author: string; time: number }[];
  files: string[];
  overlaps: string[];
}
export interface TeamPerson { name: string; email: string; me: boolean; last: number; branches: string[] }
export interface TeamLock { id: string; path: string; owner: string; locked_at: string; mine: boolean }
export interface TeamReview { id: string; branch: string; tip: string; base: string; reviewers: string[]; titles: string[]; author: string; email: string; time: number; text: string; comments: { author: string; email?: string; time: number; text: string; path?: string; node?: string }[]; checks?: SettleCheck[] }
export interface ConflictFile { path: string; kind: string; mine_size?: number; theirs_size?: number; mine_picture?: string; theirs_picture?: string; result_picture?: string; outcome?: SettleOutcome; reason?: string; picks?: ScenePickItem[]; chosen?: Record<string, "mine" | "theirs">; choices?: Record<string, "mine" | "theirs"> }
/** One property both sides changed in a scene (joinery/scene_merge.py Pick). */
export interface ScenePickItem { section: string; label: string; key: string; base: string | null; mine: string | null; theirs: string | null }
export interface SettleCheck { name: string; ok: boolean; detail?: string }
export interface TeamConflict { id: string; summary: string; team: { kind: string; theirs: string; commit: string; files: ConflictFile[]; checks?: SettleCheck[]; conflict?: string; kept_for_you?: string[] } }
export type SettleOutcome = "keep-mine" | "keep-theirs" | "merged" | "replayed";
/** What a merge left open, settled by Journeyman first (ADR 0100 §11; joinery/team_settle.py). */
export interface TeamSettle {
  id: string;
  state: "open" | "settling" | "offered" | "manual" | "accepted" | "resolved" | "";
  summary: string;
  theirs: string;
  settle_tx: string;
  message: string;
  picks: { path: string; outcome: SettleOutcome; reason: string; choices?: Record<string, "mine" | "theirs"> }[];
  checks: SettleCheck[];
  files: { path: string; kind: string; agent: boolean }[];
  agent_files: number;
}

export interface TeamActivity {
  state: string;
  sync: string;
  branch: string;
  base?: string;
  upstream?: string;
  ahead?: number;
  behind?: number;
  me?: { name: string; email: string };
  unpushed_files?: string[];
  branches: TeamBranch[];
  people: TeamPerson[];
  graph: GraphCommit[];
  remote?: string;
  last_fetch?: number;
  fetch_error?: string;
  conflicts?: TeamConflict[];
  claims?: { path: string; name: string; email: string; until: number; note?: string }[];
  reviews?: TeamReview[];
  settings?: { branch_per_chat: boolean; lock_binaries: "ask" | "always" | "never" };
  local_branches?: string[];
  chat_branches?: Record<string, string>;
  locking?: boolean;
  locks?: TeamLock[];
  settle?: TeamSettle;
}

export type TeamAction =
  | { kind: "fetch" | "pull" | "push" }
  | { kind: "accept_branch" | "start_branch" | "switch_branch" | "lock" | "unlock"; value: string }
  | { kind: "share"; value: { reviewers: string[]; note: string } }
  | { kind: "branch_per_chat"; value: boolean }
  | { kind: "lock_binaries"; value: string }
  | { kind: "settle_stop"; value: string }
  | { kind: "chat_branch"; value: { chat: string; branch: string } }
  | { kind: "open_both"; value: { id: string; path: string | null } }
  | { kind: "comment"; value: { branch: string; text: string; path: string | null } }
  | { kind: "scene_pick"; value: { id: string; path: string; choices: Record<string, "mine" | "theirs"> } };

/** What the right pane shows: teammates, a branch, a commit, or a choice waiting. */
export type TeamSelection = { kind: "none" } | { kind: "branch"; name: string } | { kind: "commit"; sha: string } | { kind: "conflict"; id: string } | { kind: "settle" };

export const team = $state({
  data: null as TeamActivity | null,
  loading: false,
  error: "",
  /** The action running and its current step's words (the sync bar shows them). */
  running: "" as string,
  step: "",
  selected: { kind: "none" } as TeamSelection,
  /** "Resolve myself": the conflict whose files fill the centre. */
  resolving: "",
  shareOpen: false,
  /** A file waiting for the "lock it?" answer (lock_binaries = "ask"). */
  lockAsk: null as null | { path: string; resolve: (lock: boolean) => void },
  /** "Accept into main" in its Undo window: nothing merged yet. */
  holding: "" as string,
  now: Date.now() / 1000,
});

/** `chat/<slug>` for a chat's title, as `joinery team` names it (team.chat_branch). */
export function chatBranch(title: string): string {
  const slug = title.toLowerCase().replace(/\//g, "-").replace(/[^a-z0-9._/-]+/g, "-").replace(/^[-.]+|[-.]+$/g, "").slice(0, 60);
  return `chat/${slug || "work"}`;
}

export const shared = () => !!team.data && team.data.state !== "no-remote";

/** The tab's count: what waits on you (pulls, reviews asked, choices). */
export function teamBadge(): number {
  const d = team.data;
  if (!d || d.state === "no-remote") return 0;
  const me = d.me?.email.toLowerCase() ?? "";
  const reviews = (d.reviews ?? []).filter((r) => r.email.toLowerCase() !== me).length;
  // A merge Journeyman is settling (or offers) is one thing waiting, not its files' choice too.
  const s = d.settle && ["open", "settling", "offered"].includes(d.settle.state) ? d.settle : null;
  const choices = (d.conflicts ?? []).filter((c) => !(s && (c.id === s.id || c.team.kind === "settle"))).length + (s ? 1 : 0);
  return (d.behind ?? 0) + reviews + choices;
}

let seq = 0;
export async function loadTeam() {
  const project = app.project?.path;
  if (!project) return;
  const mine = ++seq;
  team.loading = true;
  try {
    const data = await invoke<TeamActivity>("team_activity", { project });
    if (mine !== seq || app.project?.path !== project) return;
    setData(data);
    team.error = "";
  } catch (e) {
    if (mine === seq) team.error = String(e);
  } finally {
    if (mine === seq) team.loading = false;
  }
}

function setData(data: TeamActivity) {
  team.data = data;
  team.now = Date.now() / 1000;
  if (data.state === "no-remote") {
    removeTab("Team");
    if (app.view === "team") go("chat");
  } else addTab({ view: "team", label: "Team" });
}

const VERB: Record<string, string> = {
  fetch: "Fetch", pull: "Pull", push: "Push", accept_branch: "Accept into main", start_branch: "Start a branch",
  switch_branch: "Switch branch", share: "Share for review", lock: "Lock", unlock: "Unlock", branch_per_chat: "Save", lock_binaries: "Save",
  settle_stop: "Stop",
  scene_pick: "Apply",
  comment: "Comment",
  open_both: "Open both",
  chat_branch: "Remember the branch",
};

/** Run one action; its steps stream into the sync bar. The result's message is a toast. */
export async function runTeam(action: TeamAction): Promise<Record<string, unknown> | null> {
  const project = app.project?.path;
  if (!project || team.running) return null;
  team.running = action.kind;
  team.step = "";
  try {
    const out = await invoke<Record<string, unknown>>("team_run", { project, action });
    if (action.kind === "fetch") setData(out as unknown as TeamActivity);
    else await loadTeam();
    if (["pull", "accept_branch"].includes(action.kind)) void refreshTxs();
    const settle = out.settle as TeamSettle | undefined;
    const settling = ["pull", "accept_branch"].includes(action.kind) && !!settle && settle.agent_files > 0;
    const message = typeof out.message === "string" ? out.message : "";
    if (message && action.kind !== "fetch" && action.kind !== "settle_stop" && !settling) toast.success(message);
    if (settling) void startSettle(settle);
    if (action.kind === "accept_branch") team.selected = { kind: "none" };
    return out;
  } catch (e) {
    toast.failure(`Couldn't ${VERB[action.kind]?.toLowerCase() ?? action.kind}`, e, action.kind === "fetch" || action.kind === "pull" || action.kind === "push" ? { retry: () => void runTeam(action) } : {});
    await loadTeam();
    return null;
  } finally {
    team.running = "";
    team.step = "";
  }
}

// ---- "Accept into main", held for the same Undo window as Review's decisions ----

let held: { name: string; project: string; timer: ReturnType<typeof setTimeout> } | null = null;

/** Accept a teammate's branch into the current one: the merge waits for the Undo window,
 *  like any decision, and Undo (the toast, or ⌘Z's toast button) calls it off. */
export function acceptIntoMain(name: string) {
  const project = app.project?.path;
  if (!project || held || team.running) return;
  team.holding = name;
  const into = team.data?.branch || "main";
  toast.success(`Accepting ${name} into ${into}`, { id: `accept-branch:${name}`, action: { label: "Undo", run: () => cancelAcceptIntoMain() } });
  held = { name, project, timer: setTimeout(() => void sendAccept(), UNDO_WINDOW) };
}

export function cancelAcceptIntoMain() {
  if (!held) return;
  clearTimeout(held.timer);
  const name = held.name;
  held = null;
  team.holding = "";
  toast.dismiss(`accept-branch:${name}`);
  toast.info("Accept undone");
}

/** The window is over (or the project is closing): merge now, in the project it was meant for. */
async function sendAccept() {
  if (!held) return;
  const { name, project, timer } = held;
  clearTimeout(timer);
  held = null;
  team.holding = "";
  if (app.project?.path === project) {
    await runTeam({ kind: "accept_branch", value: name });
  } else {
    await invoke("team_run", { project, action: { kind: "accept_branch", value: name } }).catch((e) => toast.failure(`Couldn't accept ${name}`, e));
  }
}

/** "Use Mira's" accepts the teammate's version; "Keep mine" discards it (ADR 0071). */
export async function settleConflict(id: string, useTheirs: boolean) {
  const project = app.project?.path;
  if (!project) return;
  // Through Review's own decision, like any Accept: held for the Undo window, then sent
  // (Undo re-stages it). Review's list is refreshed first if it doesn't hold the choice yet;
  // only a choice Review can't list is sent at once.
  if (txById(id)?.state !== "review") await refreshTxs().catch(() => {});
  if (txById(id)?.state === "review") {
    await decide(useTheirs, id);
    if (team.data?.conflicts) team.data.conflicts = team.data.conflicts.filter((c) => c.id !== id);
    team.resolving = "";
    team.selected = { kind: "none" };
    // After the Undo window the choice is sent (or undone): show what the project holds then.
    setTimeout(() => void loadTeam(), 5000);
    return;
  } else {
    try {
      await sendDecision(project, id, useTheirs);
      void refreshTxs();
    } catch (e) {
      toast.failure("Couldn't settle the file", e);
    }
  }
  team.resolving = "";
  team.selected = { kind: "none" };
  await loadTeam();
}

/** The settle a merge left, while it matters to the Team view (being made, offered, or by hand). */
export function settleNow(): TeamSettle | null {
  const s = team.data?.settle;
  return s && ["open", "settling", "offered", "manual"].includes(s.state) ? s : null;
}
/** The settle's pending change, once Journeyman offered it. */
export function settleChange(): TeamConflict | undefined {
  const s = settleNow();
  return s?.settle_tx ? team.data?.conflicts?.find((c) => c.id === s.settle_tx && c.team.kind === "settle") : undefined;
}

/** Journeyman settles first (ADR 0100 §11): git, the scene merge and the lock union already ran;
 *  what they left goes to the connected agent as one task. With no agent connected, the
 *  per-file choice opens at once, saying why. */
export async function startSettle(s: TeamSettle) {
  if (!app.agent) {
    await runTeam({ kind: "settle_stop", value: "no agent is connected" });
    toast.success(`${firstWord(s.theirs)}'s version waits for you: choose each file yourself.`);
    return;
  }
  const n = s.agent_files;
  toast.success(`${firstWord(s.theirs)} changed ${n === 1 ? "a file" : `${n} files`} you also changed. Journeyman settles ${n === 1 ? "it" : "them"}; you review the result.`);
  team.selected = { kind: "settle" };
  go("team");
  await send(settlePrompt(s));
  if (app.error) {
    // The agent couldn't start: never left half-way, the user chooses each file.
    await runTeam({ kind: "settle_stop", value: `the agent couldn't start (${app.error.slice(0, 200)})` });
    team.selected = { kind: "settle" };
  }
}

function firstWord(name: string): string {
  return name.trim().split(/\s+/)[0] || "A teammate";
}

/** The settle task, in the user's words: every tool it names is typed and gated like any other. */
export function settlePrompt(s: TeamSettle): string {
  return [
    `${s.summary}.`,
    "Call team_conflicts for the files git couldn't settle, decide every one with team_settle (keep mine, keep theirs, a merged text, or for an asset: replay the other side's recipe on the kept version in its owning tool), with a one-line reason each,",
    `then submit_for_review with the summary “${s.summary}”. Never blend a binary, and never commit, merge or push: I accept the result in Review.`,
  ].join(" ");
}

/** "Stop and resolve myself": the agent's turn ends, and the per-file choice opens. */
export async function stopSettle() {
  if (app.busy) await cancelTurn().catch(() => {});
  await runTeam({ kind: "settle_stop", value: "" });
  const s = team.data?.settle;
  team.selected = { kind: "none" };
  if (s?.id) team.resolving = s.id;
}

/** Accept / Discard Journeyman's settle, through Review's held decision like any change. */
export async function decideSettle(accept: boolean) {
  const change = settleChange();
  if (!change) return;
  await settleConflict(change.id, accept);
}

/** "Resolve myself" on the offered settle: its change is discarded and the chooser opens on its picks. */
export async function resolveSettleMyself() {
  const s = settleNow();
  const change = settleChange();
  if (!s || !change) return;
  await settleConflict(change.id, false);
  team.resolving = s.id;
}

/** The scene resolver's picks: written into the waiting change, then accepted through Review. */
export async function applyScenePicks(id: string, path: string, choices: Record<string, "mine" | "theirs">) {
  const out = await runTeam({ kind: "scene_pick", value: { id, path, choices } });
  if (!out) return;
  if (out.state === "review") await settleConflict(id, true);
  else {
    team.resolving = "";
    team.selected = { kind: "none" };
    await loadTeam();
    void refreshTxs();
  }
}

const TOOL_NAME: Record<string, string> = { blender: "Blender", krita: "Krita", godot: "Godot", audacity: "Audacity", supercollider: "SuperCollider", "material-maker": "Material Maker", "surge-xt": "Surge XT" };
export const toolName = (tool: string) => TOOL_NAME[tool] ?? tool;

/** "Open both" (ADR 0100 §7): read-only copies of each version, each opened in the owning
 *  tool through the desktop open path. Choosing stays Use theirs / Keep mine. */
export async function openBoth(id: string, path: string | null = null) {
  const project = app.project?.path;
  if (!project) return;
  const out = await runTeam({ kind: "open_both", value: { id, path } });
  const files = (out?.files ?? []) as { path: string; tool: string; mine?: string; theirs?: string }[];
  for (const f of files) {
    if (!f.tool) {
      toast.failure(`No app opens ${f.path.split("/").pop()}`, "Set one up in Project apps.");
      continue;
    }
    for (const copy of [f.mine, f.theirs]) {
      if (!copy) continue;
      try {
        await openInApp(project, f.tool, copy);
      } catch (e) {
        toast.failure(`Couldn't open ${f.path.split("/").pop()} in ${toolName(f.tool)}`, e);
        return;
      }
    }
  }
}

/** Share: connect a remote (settings row `team_connect`), then the Team tab appears. */
export async function connectRemote(remote: string): Promise<string> {
  const project = app.project?.path;
  if (!project) return "";
  const out = await settingsWrite<Record<string, unknown>>(project, "team_connect", remote);
  await loadTeam();
  if (out.connected === false) return typeof out.message === "string" ? out.message : "Couldn't connect.";
  team.shareOpen = false;
  if (shared()) go("team");
  toast.success(typeof out.message === "string" ? out.message : "Connected.");
  return "";
}

const BINARY = /\.(blend|kra|psd|aseprite|png|jpe?g|webp|wav|ogg|mp3|flac|glb|fbx|exr)$/i;

/** `[team] lock_binaries`: before a binary opens in its tool, ask (default), lock, or not. */
export async function beforeOpen(path: string): Promise<void> {
  const d = team.data;
  if (!d || d.state === "no-remote" || !d.locking || !BINARY.test(path)) return;
  if ((d.locks ?? []).some((l) => l.path === path && l.mine)) return;
  const mode = d.settings?.lock_binaries ?? "ask";
  if (mode === "never") return;
  const lock = mode === "always" ? true : await new Promise<boolean>((resolve) => (team.lockAsk = { path, resolve }));
  team.lockAsk = null;
  if (lock) await runTeam({ kind: "lock", value: path });
}
/** Journeyman is about to edit a binary in its tool (the gateway's `lock_ask`): the same
 *  question, once per file; the change goes on either way. */
export async function askLock(path: string): Promise<void> {
  const d = team.data;
  if (!d || d.state === "no-remote" || team.lockAsk) return;
  if ((d.locks ?? []).some((l) => l.path === path && l.mine)) return;
  const lock = await new Promise<boolean>((resolve) => (team.lockAsk = { path, resolve }));
  team.lockAsk = null;
  if (lock) await runTeam({ kind: "lock", value: path });
}
export function answerLock(lock: boolean) {
  team.lockAsk?.resolve(lock);
}

// ---- a branch per chat (`[team] branch_per_chat`, ADR 0100 §3) ----

/** The branch a new chat just started, kept until the chat has an id to remember it by. */
let newChatBranch = "";

/** Before a new chat's first request: with branch_per_chat on, start `chat/<slug>` from here.
 *  Pending changes keep the project where it is (joinery refuses); the chat then carries on
 *  on the current branch and says so. */
export async function beforeNewChat(text: string) {
  const d = team.data;
  if (!d || d.state === "no-remote" || !d.settings?.branch_per_chat) return;
  const words = text.trim().split(/\s+/).slice(0, 6).join(" ");
  let name = chatBranch(words);
  const taken = new Set(d.local_branches ?? []);
  for (let n = 2; taken.has(name); n++) name = `${chatBranch(words)}-${n}`;
  const out = await runTeam({ kind: "start_branch", value: name });
  if (out) newChatBranch = name;
}

/** Remember a new chat's branch once it has an id; on opening another chat whose branch isn't
 *  checked out, offer to switch (only when nothing is pending: joinery refuses otherwise). */
function followChat(chatId: string) {
  const d = team.data;
  if (!chatId || !d || d.state === "no-remote") return;
  if (newChatBranch) {
    const branch = newChatBranch;
    newChatBranch = "";
    void runTeam({ kind: "chat_branch", value: { chat: chatId, branch } });
    return;
  }
  const branch = d.chat_branches?.[chatId];
  if (!branch || branch === d.branch || !(d.local_branches ?? []).includes(branch)) return;
  toast.info(`This chat works on ${branch}; you're on ${d.branch}.`, {
    action: { label: "Switch", run: () => void runTeam({ kind: "switch_branch", value: branch }) },
  });
}

let started = false;
/** Once, from App.svelte: follow the open project, its refs and the window's focus. */
export function startTeam() {
  if (started) return;
  started = true;
  openHooks.beforeOpen = beforeOpen;
  openHooks.beforeNewChat = beforeNewChat;
  openHooks.flush = sendAccept;
  let focused = typeof document === "undefined" || document.hasFocus();
  const watch = () => void invoke("team_watch", { project: app.project?.path ?? null, focused }).catch(() => {});
  window.addEventListener("focus", () => { focused = true; watch(); });
  window.addEventListener("blur", () => { focused = false; watch(); });
  void listen<{ project: string; action: string; step: string; text: string }>("team://progress", (e) => {
    if (e.payload.project !== app.project?.path || e.payload.step === "done") return;
    team.step = e.payload.text;
  }).catch(() => {});
  void listen<{ kind?: string; path?: string }>("host://event", (e) => {
    if (e.payload.kind === "lock_ask" && e.payload.path) void askLock(e.payload.path);
  }).catch(() => {});
  void listen<{ project: string }>("team://refs", (e) => {
    if (e.payload.project === app.project?.path && !team.running) void loadTeam();
  }).catch(() => {});
  void listen<{ project: string; data?: TeamActivity }>("team://fetched", (e) => {
    if (e.payload.project === app.project?.path && e.payload.data) setData(e.payload.data);
  }).catch(() => {});
  setInterval(() => (team.now = Date.now() / 1000), 30_000);
  $effect.root(() => {
    let followed = "";
    $effect(() => {
      // Once per chat opened, as soon as the Team data is there to compare with.
      const chatId = app.chatId;
      const ready = !!team.data;
      if (!ready || followed === chatId) return;
      followed = chatId;
      untrack(() => followChat(chatId));
    });
    $effect(() => {
      const project = app.project?.path;
      untrack(() => {
        team.data = null;
        team.selected = { kind: "none" };
        team.resolving = "";
        removeTab("Team");
        watch();
        if (project) void loadTeam();
      });
    });
  });
}
