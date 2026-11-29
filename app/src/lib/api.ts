// The only place the UI touches Tauri: typed wrappers over commands and events.
import { convertFileSrc, invoke } from "@tauri-apps/api/core";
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
export const fileUrl = (project: string, path: string) => convertFileSrc(`${project}/${path}`);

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
export const decide = (project: string, transactionId: string, accept: boolean) =>
  invoke<Record<string, unknown>>("decide", { project, transactionId, accept });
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
export const sendMessage = (text: string, chatId?: string) =>
  invoke<void>("send_message", { text, chatId: chatId ?? null });
export const cancelTurn = () => invoke<void>("cancel_turn");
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
import type { ConnectStatus, ProjectRow, ImportCheck, Catalogue, Loaded, NewProjectSpec, StepEvent } from "./setup-types";

export const connectOverview = () => invoke<ConnectStatus>("connect_overview");
export const connectLogin = (agent: string) => invoke<{ started?: boolean; message?: string }>("connect_login", { agent });
export const connectUseKey = (agent: string) => invoke<{ started?: boolean; message?: string }>("connect_use_key", { agent });
export const connectConfigure = (form: { id: string; driver: string; endpoint: string; model: string; key: string }) =>
  invoke<{ profile: Record<string, unknown> }>("connect_configure", { form });
export const projectRows = (paths: string[]) => invoke<ProjectRow[]>("project_rows", { paths });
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
