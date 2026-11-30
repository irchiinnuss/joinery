// The Team tab's state (ADR 0100): `joinery team activity` for the open project,
// the actions on the user's clicks (src-tauri/src/team.rs runs them, streaming
// `team://progress`), refs watching (`team://refs`) and the background fetch
// (`team://fetched`). The Team tab shows only once the project has a remote; until
// then "Share with a team…" (project menu, Settings) opens the add-a-remote dialog.
import { untrack } from "svelte";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "./errors";
import { decide as sendDecision, settingsWrite } from "./api";
import { addTab, removeTab } from "./tabs.svelte";
import { app, decide, go, openHooks, refreshTxs, toast, txById } from "./store.svelte";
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
export interface TeamReview { id: string; branch: string; tip: string; base: string; reviewers: string[]; titles: string[]; author: string; email: string; time: number; text: string; comments: { author: string; time: number; text: string }[] }
export interface ConflictFile { path: string; kind: string; mine_size: number; theirs_size: number; mine_picture?: string; theirs_picture?: string }
export interface TeamConflict { id: string; summary: string; team: { kind: string; theirs: string; commit: string; files: ConflictFile[] } }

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
  locking?: boolean;
  locks?: TeamLock[];
}

export type TeamAction =
  | { kind: "fetch" | "pull" | "push" }
  | { kind: "accept_branch" | "start_branch" | "switch_branch" | "lock" | "unlock"; value: string }
  | { kind: "share"; value: { reviewers: string[]; note: string } }
  | { kind: "branch_per_chat"; value: boolean }
  | { kind: "lock_binaries"; value: string };

/** What the right pane shows: teammates, a branch, a commit, or a choice waiting. */
export type TeamSelection = { kind: "none" } | { kind: "branch"; name: string } | { kind: "commit"; sha: string } | { kind: "conflict"; id: string };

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
  return (d.behind ?? 0) + reviews + (d.conflicts?.length ?? 0);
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
    const message = typeof out.message === "string" ? out.message : "";
    if (message && action.kind !== "fetch") toast.success(message);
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
export function answerLock(lock: boolean) {
  team.lockAsk?.resolve(lock);
}

let started = false;
/** Once, from App.svelte: follow the open project, its refs and the window's focus. */
export function startTeam() {
  if (started) return;
  started = true;
  openHooks.beforeOpen = beforeOpen;
  let focused = typeof document === "undefined" || document.hasFocus();
  const watch = () => void invoke("team_watch", { project: app.project?.path ?? null, focused }).catch(() => {});
  window.addEventListener("focus", () => { focused = true; watch(); });
  window.addEventListener("blur", () => { focused = false; watch(); });
  void listen<{ project: string; action: string; step: string; text: string }>("team://progress", (e) => {
    if (e.payload.project !== app.project?.path || e.payload.step === "done") return;
    team.step = e.payload.text;
  }).catch(() => {});
  void listen<{ project: string }>("team://refs", (e) => {
    if (e.payload.project === app.project?.path && !team.running) void loadTeam();
  }).catch(() => {});
  void listen<{ project: string; data?: TeamActivity }>("team://fetched", (e) => {
    if (e.payload.project === app.project?.path && e.payload.data) setData(e.payload.data);
  }).catch(() => {});
  setInterval(() => (team.now = Date.now() / 1000), 30_000);
  $effect.root(() => {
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
