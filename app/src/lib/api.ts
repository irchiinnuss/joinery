// The only place the UI touches Tauri: typed wrappers over commands and events.
import { convertFileSrc } from "@tauri-apps/api/core";
// A failed command rejects with a CommandError: a short line, its detail kept (lib/errors.ts).
import { invoke } from "./errors";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { open } from "@tauri-apps/plugin-dialog";
import type {
  AssetInfo,
  PaneApp,
  AgentStatus,
  ChatHistory,
  ChatSummary,
  HostEvent,
  HostLog,
  HostStatus,
  Launch,
  ProjectInfo,
  Timeline,
  TransactionList,
  Workspace,
} from "./types";

export const pickFolder = async (): Promise<string | null> => {
  const chosen = await open({ directory: true, multiple: false, title: "Open a Joinery project" });
  return typeof chosen === "string" ? chosen : null;
};

/** A project file as a URL the webview can load (asset protocol). */
/** A project file for <img>/<audio>. Godot's `res://art/x.png` is `art/x.png`: joined on
 *  as it is, it would name a folder literally called `res:`. */
export const fileUrl = (project: string, path: string) => convertFileSrc(`${project}/${path.replace(/^res:\/\//, "")}`);

/** A pasted file kept in the project for the chat (src-tauri/src/attachments.rs): sent as
 *  the raw body, a length-prefixed JSON head and then the bytes. Answers its path. */
export async function attachBytes(project: string, name: string, data: ArrayBuffer): Promise<string> {
  const head = new TextEncoder().encode(JSON.stringify({ project, name }));
  const body = new Uint8Array(4 + head.length + data.byteLength);
  new DataView(body.buffer).setUint32(0, head.length);
  body.set(head, 4);
  body.set(new Uint8Array(data), 4 + head.length);
  return invoke<string>("chat_attach", body);
}
/** Files dropped from Finder: a project file keeps its path, any other is copied in. */
export const attachPaths = (project: string, paths: string[]) => invoke<string[]>("chat_attach_paths", { project, paths });

export const perfMark = (name: string) => invoke<void>("perf_mark", { name }).catch(() => {});
const thumbs = new Map<string, Promise<string | null>>();
/** A downscaled, cached copy of a project image, as a URL (null: show a placeholder). */
export const thumbnailUrl = (project: string, path: string): Promise<string | null> => {
  const key = `${project}\u0000${path}`;
  let p = thumbs.get(key);
  if (!p) {
    p = invoke<string | null>("thumbnail", { project, path })
      .then((file) => (file ? convertFileSrc(file) : null))
      .catch(() => null);
    thumbs.set(key, p);
  }
  return p;
};
export const paneApps = (project: string) => invoke<PaneApp[]>("pane_apps", { project });
export const openInApp = (project: string, tool: string, asset: string) =>
  invoke<{ command?: string[]; opened?: boolean }>("open_in_app", { project, tool, asset });
export const assetInfo = (project: string, path: string) => invoke<AssetInfo>("asset_info", { project, path });
/** A model's selectable parts as the registry knows them (`joinery parts <asset> --json`):
 *  the source document, its owning tool, and one Part.target() dict per object, material,
 *  map, region… (joinery/parts.py as_json). */
export interface AssetParts {
  resource: string;
  source: string;
  owner: string;
  parts: Record<string, string>[];
}
export const assetParts = (project: string, asset: string) => invoke<AssetParts>("asset_parts", { project, asset });
export const readText = (project: string, path: string) => invoke<string>("read_text", { project, path });
export const launchOptions = () => invoke<Launch>("launch_options");
export const openProject = (path: string) => invoke<ProjectInfo>("open_project", { path });
export const listChats = (project: string) => invoke<ChatSummary[]>("list_chats", { project });
export const chatHistory = (project: string, chatId: string) =>
  invoke<ChatHistory>("chat_history", { project, chatId });
export const listTransactions = (project: string) =>
  invoke<TransactionList>("list_transactions", { project });
export const cachedListing = <T>(kind: "transactions" | "timeline", project: string) =>
  invoke<T | null>("cached_listing", { kind, project });
export const warmUp = (project?: string) => invoke<void>("warm_up", { project: project ?? null }).catch(() => {});
export const listTimeline = (project: string, limit = 50) =>
  invoke<Timeline>("list_timeline", { project, limit });
export const listAssets = (project: string, refresh = false) =>
  invoke<Workspace>("list_assets", { project, refresh });
/** Accept or discard a change. `device`: the paired device a relayed decision came from
 *  (lib/remote.svelte.ts), named on the change's history and Timeline entry. */
export const decide = (project: string, transactionId: string, accept: boolean, device?: { from: string; via: string }) =>
  invoke<Record<string, unknown>>("decide", { project, transactionId, accept, ...(device ? { decidedFrom: device.from, decidedVia: device.via } : {}) });
export const revertChange = (project: string, transactionId: string) =>
  invoke<Record<string, unknown>>("revert_change", { project, transactionId });

export const connectStatus = (project: string) =>
  invoke<{ agents: AgentStatus[] }>("connect_status", { project });
export const projectTools = (project: string) => invoke<string[]>("project_tools", { project });
/** Pick project files to give a request as context. */
export const pickFiles = async (project: string): Promise<string[]> => {
  const chosen = await open({ multiple: true, defaultPath: project, title: "Add context" });
  const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
  return list.filter((p): p is string => typeof p === "string");
};

export const startChat = (project: string, agent: string) =>
  invoke<void>("start_chat", { project, agent });
export const stopChat = () => invoke<void>("stop_chat");
/** The reply mode and model a request runs with (the prompt's `selection`). */
export interface PromptSelection {
  mode: string;
  model: string;
  /** The reasoning effort chosen in the model menu ("" or absent = Automatic). */
  effort?: string;
}
/** The effort, only when one is chosen (Automatic sends none). */
const withEffort = (selection?: PromptSelection) => (selection?.effort ? { effort: selection.effort } : {});
/** A request. `targets` are the context chips, one flat string dict each, in the shape the
 *  Godot addon's target chips send (src/context/chips.ts toTarget; docs-rs/chat-context.md). */
export const sendMessage = (text: string, chatId?: string, selection?: PromptSelection, targets: Record<string, string>[] = [], beside?: { task: boolean; reference: string }) =>
  invoke<void>("send_message", { text, chatId: chatId ?? null, mode: selection?.mode ?? null, model: selection?.model ?? null, ...withEffort(selection), targets, ...(beside ? { task: beside.task, reference: beside.reference } : {}) });
/** A slash command the chat host runs itself ("playtest", "variants"…; commands.rs `host_command`). */
export const hostCommand = (command: string, words: string, selection?: PromptSelection) =>
  invoke<void>("host_command", { command, words, mode: selection?.mode ?? null, model: selection?.model ?? null, ...withEffort(selection) });
/** Stop a turn: a chat task's (`taskId`, beside the main turn), else the main turn
 *  (`all`: its tasks too). */
export const cancelTurn = (taskId?: string, all = false) => invoke<void>("cancel_turn", { ...(taskId ? { taskId } : {}), ...(all ? { all: true } : {}) });

// ---------- Joinery Remote at the desk (lib/remote.svelte.ts; ADR 0093) ----------
/** What came of a paired device's `remote_action` `reference`, for the device. */
export const remoteAck = (reference: string, ok: boolean, text: string) => invoke<void>("remote_ack", { reference, ok, text });
/** "Stop it now" on a hand-over offer: the phone's request that holds the project stops. */
export const handoverStop = () => invoke<void>("handover_stop");
/** A check's own report (`/doctor`, `/check bible`, `/feature add camera`…): slash_cli.rs. */
export interface SlashReport { ok: boolean; text: string; command: string }
export const slashReport = (project: string, command: string, words: string) => invoke<SlashReport>("slash_report", { project, command, words });
export const featureApply = (project: string, action: string, feature: string) => invoke<SlashReport>("feature_apply", { project, action, feature });
/** The user's own references (each picture with what to take from it) and design documents. */
export const referencesAdd = (project: string, references: { path: string; note: string }[], docs: string[], plan: boolean) =>
  invoke<SlashReport>("references_add", { project, references, docs, plan });
/** Ask the host for the look; it answers with an `art_review` event. */
export const artReview = () => invoke<void>("art_review");
/** The user's "Approve look" for the bytes with this hash; the host answers `art_approved`. */
export const artApprove = (sha256: string, allowOpen = false) =>
  invoke<void>("art_approve", allowOpen ? { sha256, allowOpen } : { sha256 });
/** Ask the host for the files with no recorded origin; it answers with `origin_review`. */
export const originReview = () => invoke<void>("origin_review");
/** The user's record of where these files came from, bound to the listing's hash; the
 *  host answers `origin_recorded`. */
export const originRecord = (paths: string[], sha256: string, note: string, reference: boolean) =>
  invoke<void>("origin_record", { paths, sha256, note, reference });
/** Chats written by another process (src-tauri/src/chats.rs): `open` is a request without an end yet. */
export interface ChatsChanged {
  project: string;
  chats: { id: string; open: boolean }[];
  removed: string[];
}
/** Follow the project's chat files (null: stop) while the window is visible. */
export const chatsWatch = (project: string | null, visible: boolean) => invoke<void>("chats_watch", { project, visible }).catch(() => {});
export const onChatsChanged = (fn: (e: ChatsChanged) => void): Promise<UnlistenFn> =>
  listen<ChatsChanged>("chats://changed", (e) => fn(e.payload));
/** Go or Cancel on a to-do waiting for Go. */
export const todoDecide = (todoId: string, go: boolean, selection?: PromptSelection) =>
  invoke<void>("todo_decide", { todoId, go, mode: selection?.mode ?? null, model: selection?.model ?? null, ...withEffort(selection) });
/** Rename a saved chat (`joinery chats rename`; src-tauri/src/context.rs). */
export const renameChat = (project: string, chatId: string, title: string) =>
  invoke<Record<string, unknown>>("chat_rename", { project, chatId, title });

// ---------- Settings → Agent (src-tauri/src/agent_config.rs) ----------
export interface ParallelSetting {
  /** 0 is no limit. */
  parallel: number;
  default: number;
}
/** How many chats work at once (`[agents] parallel` in joinery.toml; 0 or absent is no limit). */
export const parallelRead = (project: string) => invoke<ParallelSetting>("parallel_read", { project });
export const parallelWrite = (project: string, parallel: number) => invoke<ParallelSetting>("parallel_write", { project, parallel });
export interface Endpoint {
  kind: "anthropic" | "openai";
  base_url: string;
  model: string;
  has_key: boolean;
  /** The preset it was set up from (lib/endpoints.svelte.ts PRESETS). */
  preset?: string;
  /** Plain http to a host that isn't local. */
  warning?: string;
}
/** A local model server that answered (Ollama, LM Studio) and its models. */
export interface Detected {
  preset: string;
  base_url: string;
  version?: string;
  models: string[];
  /** It speaks the Anthropic API too (Ollama 0.14 and newer). */
  anthropic?: boolean;
}
export interface ProbeForm {
  kind: string;
  base_url: string;
  model?: string;
  /** undefined: the saved key for the scope, if any. */
  key?: string;
}
/** Local model servers running now (`joinery endpoint detect`). */
export const endpointDetect = (project: string) => invoke<{ found: Detected[] }>("endpoint_detect", { project });
/** The models an endpoint offers (`joinery endpoint models`). */
export const endpointModels = (project: string, scopeName: "project" | "global", form: ProbeForm) =>
  invoke<{ models?: string[]; server?: string; anthropic?: boolean | null; error?: string }>("endpoint_models", { project, scopeName, form });
/** One tiny request to the endpoint (`joinery endpoint test`). */
export const endpointTest = (project: string, scopeName: "project" | "global", form: ProbeForm) =>
  invoke<{ ok: boolean; latency_ms?: number; model?: string; error?: string; status?: number | null }>("endpoint_test", { project, scopeName, form });
export interface EndpointState {
  project: Endpoint | null;
  global: Endpoint | null;
  effective: "project" | "global" | "";
  keychain: boolean;
}
/** A custom LLM endpoint for the agent (`joinery endpoint show`). */
export const endpointRead = (project: string) => invoke<EndpointState>("endpoint_read", { project });
/** Save (form; `key` undefined keeps the saved one, "" removes it) or remove (null) an endpoint. */
export const endpointWrite = (project: string, scopeName: "project" | "global", form: { kind: string; base_url: string; model: string; key?: string; preset?: string } | null) =>
  invoke<Record<string, unknown>>("endpoint_write", { project, scopeName, form });
export const hostStatus = () => invoke<HostStatus>("host_status");

export const onHostEvent = (fn: (event: HostEvent) => void): Promise<UnlistenFn> =>
  listen<HostEvent>("host://event", (e) => fn(e.payload));
export const onHostStatus = (fn: (status: HostStatus) => void): Promise<UnlistenFn> =>
  listen<HostStatus>("host://status", (e) => fn(e.payload));
export const onHostLog = (fn: (log: HostLog) => void): Promise<UnlistenFn> =>
  listen<HostLog>("host://log", (e) => fn(e.payload));
/** Live scene edits the host asked for; answered by the editor link (stubbed). */
export const onEditorAction = (fn: (event: HostEvent) => void): Promise<UnlistenFn> =>
  listen<HostEvent>("editor://action", (e) => fn(e.payload));

// ---------- start flow (connect, projects, new-project wizard) ----------
import type { ConnectStatus, ProjectRow, ProjectDetails, ImportCheck, Catalogue, Loaded, NewProjectSpec, StepEvent } from "./setup-types";

export const connectOverview = () => invoke<ConnectStatus>("connect_overview");
export const connectLogin = (agent: string) => invoke<{ started?: boolean; message?: string }>("connect_login", { agent });
export const connectUseKey = (agent: string) => invoke<{ started?: boolean; message?: string }>("connect_use_key", { agent });
export const connectConfigure = (form: { id: string; driver: string; endpoint: string; model: string; key: string }) =>
  invoke<{ profile: Record<string, unknown> }>("connect_configure", { form });
export const projectRows = (paths: string[]) => invoke<ProjectRow[]>("project_rows", { paths });
export const projectDetails = (path: string) => invoke<ProjectDetails>("project_details", { path });
export const importCheck = (path: string) => invoke<ImportCheck>("import_check", { path });
export const wizardCatalogue = () => invoke<Catalogue>("wizard_catalogue");
export const wizardTools = () => invoke<Loaded>("wizard_tools");
export const defaultProjectsDir = () => invoke<string>("default_projects_dir");
export const checkNewProjectFolder = (path: string) => invoke<string>("check_new_project_folder", { path });
export const createProject = (spec: NewProjectSpec, from: number) => invoke<string>("create_project", { spec, from });
export const createPlainProject = (name: string, path: string, renderer: string) =>
  invoke<string>("create_plain_project", { name, path, renderer });
export const checkUpdates = () => invoke<Record<string, unknown>>("check_updates");
export const openExternal = (target: string) => invoke<void>("open_external", { target });
export const onSetupStep = (fn: (e: StepEvent) => void): Promise<UnlistenFn> =>
  listen<StepEvent>("setup://step", (e) => fn(e.payload));
/** Pick a folder (the wizard's "Change…"). */
export const pickDirectory = async (title: string, defaultPath?: string): Promise<string | null> => {
  const chosen = await open({ directory: true, multiple: false, title, defaultPath });
  return typeof chosen === "string" ? chosen : null;
};
/** Pick files of the given kinds. */
export const pickPaths = async (title: string, name: string, extensions: string[], multiple = true): Promise<string[]> => {
  const chosen = await open({ multiple, title, filters: [{ name, extensions }] });
  const list = Array.isArray(chosen) ? chosen : chosen ? [chosen] : [];
  return list.filter((p): p is string => typeof p === "string");
};

// ---------- tool app icons ----------
const appIcons = new Map<string, Promise<string | null>>();
/** A tool's own app icon, read from its local install, as a URL (null: show the letter badge). */
export const appIconUrl = (project: string, tool: string): Promise<string | null> => {
  const key = `${project}\u0000${tool}`;
  let p = appIcons.get(key);
  if (!p) {
    p = invoke<string | null>("app_icon", { project, tool })
      .then((file) => (file ? convertFileSrc(file) : null))
      .catch(() => null);
    appIcons.set(key, p);
  }
  return p;
};

// ---------- desktop notifications, attention and the dock badge (lib/notifier.svelte.ts) ----------
// Called through invoke directly (not the plugin's window.Notification shim) so the
// tests' mocked IPC sees each call. The window is always the one labelled "main".
import { addPluginListener } from "@tauri-apps/api/core";

export interface NotifyAction {
  actionId?: string;
  notification?: { id?: number; title?: string; body?: string; extra?: Record<string, unknown> };
}

export const notifyPermission = () => invoke<boolean | null>("plugin:notification|is_permission_granted");
export const requestNotifyPermission = () => invoke<string>("plugin:notification|request_permission");
export const notify = (options: { id: number; title: string; body: string; extra?: Record<string, unknown> }) =>
  invoke<void>("plugin:notification|notify", { options });
/** A click on a notification (desktop: actionId "tap"), as far as the platform reports it. */
export const onNotifyAction = (fn: (action: NotifyAction) => void) =>
  addPluginListener<NotifyAction>("notification", "actionPerformed", fn);
export const windowFocused = () => invoke<boolean>("plugin:window|is_focused", { label: "main" });
/** Bounce the Dock icon once / flash the taskbar (UserAttentionType.Informational = 2). */
export const requestAttention = () =>
  invoke<void>("plugin:window|request_user_attention", { label: "main", value: 2 });
/** The pending-change count on the Dock icon; 0 clears it. */
export const setBadgeCount = (count: number) =>
  invoke<void>("plugin:window|set_badge_count", { label: "main", value: count > 0 ? count : undefined });
export const focusWindow = async () => {
  await invoke<void>("plugin:window|unminimize", { label: "main" }).catch(() => {});
  await invoke<void>("plugin:window|show", { label: "main" }).catch(() => {});
  await invoke<void>("plugin:window|set_focus", { label: "main" });
};
export const onWindowFocus = (fn: (focused: boolean) => void): Promise<UnlistenFn[]> =>
  Promise.all([listen("tauri://focus", () => fn(true)), listen("tauri://blur", () => fn(false))]);

// ---------- settings rows (src-tauri/src/settings.rs: a fixed set of typed operations) ----------
export const settingsRead = <T = Record<string, unknown>>(project: string, key: string, value?: unknown) =>
  invoke<T>("settings_read", { project, key, value: value ?? null });
export const settingsWrite = <T = Record<string, unknown>>(project: string, key: string, value?: unknown) =>
  invoke<T>("settings_write", { project, key, value: value ?? null });
export const requestModels = () => invoke<void>("request_models");

// ---------- Open in Godot (src-tauri/src/godot_editor.rs) ----------
export interface GodotEditorState {
  running: boolean;
  pid: number | null;
}
/** Open the project in the Joinery Godot editor, or bring its open editor forward. */
export const openProjectInGodot = (project: string, scene?: string) =>
  invoke<{ action: "focused" | "opened"; pid: number | null; editor?: string; warning?: string }>(
    "open_project_in_godot",
    scene ? { project, scene } : { project },
  );
/** Settings › Advanced › Godot editor (src-tauri/src/godot_bin.rs). */
export interface GodotEditorSetting {
  setting: string;
  choice: { path: string; source: "env" | "setting" | "install" | "bundled" | "other_install" | "stock"; warning: string } | null;
  error: string;
}
export const godotEditorSetting = (project: string) => invoke<GodotEditorSetting>("godot_editor_setting", { project });
export const setGodotEditor = (project: string, path: string) => invoke<GodotEditorSetting>("set_godot_editor", { project, path });
/** Pick any one file or app (no filter): the Godot editor's "Locate…". */
export const pickProgram = async (title: string): Promise<string | null> => {
  const chosen = await open({ multiple: false, directory: false, title });
  return typeof chosen === "string" ? chosen : null;
};
/** Whether an editor is open on the project now. */
export const godotEditorState = (project: string) => invoke<GodotEditorState>("godot_editor_state", { project });

// ---------- what the project's Joinery install can do (src-tauri/src/caps.rs) ----------
export interface JoineryCaps {
  repo: string;
  /** "0.8.4"; empty when the install couldn't be asked. */
  version: string;
  commands: string[];
  launch_editor: boolean;
  addons: boolean;
}
export const joineryCaps = (project: string) => invoke<JoineryCaps>("joinery_capabilities", { project });
/** The install this app came with. */
export const joineryAppInstall = () => invoke<JoineryCaps>("joinery_app_install");
/** Repoint the project's agent hooks (all four agents) at this app's install. Only on a confirmed click. */
export const useAppInstall = (project: string) => invoke<string[]>("use_app_install", { project });

// ---------- Play (src-tauri/src/play.rs: the game as a child process the app owns) ----------
export interface Playing {
  project: string;
  /** Project-relative; null for the main scene. */
  scene: string | null;
  pid: number | null;
  started_ms: number;
}
export interface PlayExit {
  project: string;
  scene: string | null;
  code: number | null;
  stopped: boolean;
  crashed: boolean;
  command: string;
  log: string;
}
export interface PlayLogLine {
  stream: string;
  text: string;
  level: "error" | "warn" | "info";
  file: string | null;
  line: number | null;
  ts_ms: number;
}
export const playScenes = (project: string) => invoke<{ main: string | null; scenes: string[] }>("play_scenes", { project });
export const playStart = (project: string, scene: string | null) => invoke<Playing>("play_start", { project, scene });
export const playStop = () => invoke<boolean>("play_stop");
export const playState = () => invoke<Playing | null>("play_state");
export const onPlayExit = (fn: (e: PlayExit) => void) => listen<PlayExit>("play://exit", (e) => fn(e.payload));
export const onPlayLog = (fn: (e: PlayLogLine) => void) => listen<PlayLogLine>("play://log", (e) => fn(e.payload));

// ---------- new-chat ideas (src-tauri/src/ideas.rs: the brief, its features, missing sounds) ----------
export interface ProjectIdea {
  text: string;
  prompt: string;
  tool: string;
  source: "brief" | "assets";
}
export const newChatIdeas = (project: string) => invoke<{ ideas: ProjectIdea[] }>("new_chat_ideas", { project });

// ---------- local asset import & Web export preview ----------
export const importLocalAsset = (
  project: string,
  srcPath: string,
  destFolder: string,
  licence: string,
  credit: string,
  by: string,
) =>
  invoke<{ into: string; files: string[]; skipped: string[]; credits: string[] }>("addons_import_local_file", {
    project,
    srcPath,
    destFolder,
    licence,
    credit,
    by,
  });

export const exportWebPreviewStart = (dir: string) => invoke<string>("export_web_preview_start", { dir });
export const exportWebPreviewStop = () => invoke<boolean>("export_web_preview_stop");

// ---------- voice input (src-tauri/src/voice.rs: on-device speech to text only) ----------
export type VoicePermission = "granted" | "denied" | "restricted" | "not_determined" | "not_needed" | "unknown";
export interface VoiceStatus {
  available: boolean;
  on_device: boolean;
  engine: "apple-speech" | "whisper.cpp" | "";
  platform: "macos" | "linux" | "windows";
  microphone: VoicePermission;
  speech: VoicePermission;
  locale: string;
  reason: string;
}
export const voiceStatus = () => invoke<VoiceStatus>("voice_status");
export const voiceStart = () => invoke<void>("voice_start");
export const voiceStop = (cancel = false) => invoke<void>("voice_stop", { cancel });
