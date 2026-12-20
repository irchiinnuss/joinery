// Shapes the Rust side returns (mostly the `joinery` CLI's JSON, passed through).

export type RepoSource = "env" | "wired" | "build";

export interface ProjectInfo {
  path: string;
  name: string;
  /** Agent ids `joinery chat --agent` accepts. */
  agents: string[];
  repo: string;
  repo_source: RepoSource;
}

export interface Launch {
  project: string | null;
  view: string | null;
  theme: string | null;
  chat: string | null;
  change: string | null;
  palette: boolean;
  preview_path: string | null;
  empty_projects?: boolean;
}

export interface ChatSummary {
  id: string;
  title: string;
  created: string;
  updated: string;
  provider: string;
  turns: number;
}

/** One line of a chat record (`joinery chats show`): user, agent, step, change, notice, ... */
export interface ChatEntry {
  at?: string;
  type: string;
  text?: string;
  level?: string;
  transaction_id?: string;
  summary?: string;
  state?: string;
  outcome?: string;
  title?: string;
  [key: string]: unknown;
}

export interface ChatHistory {
  chat: { id: string; title: string; provider?: string; model?: string };
  entries: ChatEntry[];
  changes: Record<string, { state: string; revertible: boolean }>;
}

export interface TransactionFile {
  path: string;
  change: string;
}

export interface ReviewNote {
  severity?: string;
  text?: string;
}

export interface Transaction {
  id: string;
  state: string;
  summary: string;
  created: number;
  decided?: number | null;
  revertible?: boolean;
  tools: string[];
  file_count?: number;
  files?: TransactionFile[];
  review_notes?: ReviewNote[];
  reviewer?: { status?: string; message?: string };
  guessed?: string[];
  not_as_asked?: string[];
  auto_notes?: string[];
  auto_accepted?: boolean;
  unchecked?: boolean;
  unplayed?: boolean;
}

export interface TransactionList {
  transactions: Transaction[];
  art_bible?: { state?: string; by?: string; reason?: string; transaction_id?: string; from?: string } | null;
}

export interface TimelineEntry {
  commit: string;
  short: string;
  subject: string;
  author: string;
  time: number;
  files: number;
  unplayed?: boolean;
  teammate?: boolean;
}

export interface Timeline {
  state: string;
  message?: string;
  entries: TimelineEntry[];
  more?: boolean;
}

export interface Asset {
  path: string;
  tool: string;
  origin: string;
  integrity: string;
  recipe?: string;
  sources?: string[];
  previews?: string[];
  verification?: string;
  kind: string;
  part_of?: string;
  /** Human-readable generative add-on + model label when produced by a generative add-on. */
  generated_by?: string;
  /** The apps that can open this asset's source (joinery workspace). */
  open_options?: { tool: string; name: string; path: string; available: boolean; reason?: string }[];
}

/** An app the right-hand pane can open documents in (Rust apps::PaneApp). */
export interface PaneApp {
  id: string;
  name: string;
  custom: boolean;
  available: boolean;
  reason: string;
  process: string;
  extensions: string[];
}

export interface AssetInfo {
  exists: boolean;
  size: number;
  modified: number;
  /** `addon` and `generative` are set for an add-on's output (ADR 0097). */
  lock: { origin: string; tool: string; recipe: string; sha256: string; addon?: string; generative?: boolean } | null;
}

export interface WorkspaceTool {
  id: string;
  name: string;
  enabled: boolean;
  available: boolean;
  status_label?: string;
}

export interface Workspace {
  tools: WorkspaceTool[];
  assets: Asset[];
  cached?: boolean;
}

export type HostStatus =
  | { state: "stopped" }
  | { state: "starting"; detail: string }
  | { state: "running"; detail: string }
  | { state: "exited"; detail: string; code: number | null };

export interface HostEvent {
  kind: string;
  [key: string]: unknown;
}

export interface HostLog {
  stream: "stderr" | "noise";
  line: string;
}

/** One agent as `joinery connect status` reports it. */
export interface AgentStatus {
  id: string;
  name: string;
  installed: boolean;
  connected: boolean;
  authenticated: boolean;
  supported: boolean;
  method?: string;
  summary?: string;
}
