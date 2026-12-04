// Shapes of the start flow's data: `joinery connect status`, the wizard's
// catalogue (blueprints, tools, bible/brief questions) and the creating page.

export interface AgentRow {
  id: string;
  name: string;
  installed: boolean;
  connected: boolean;
  authenticated: boolean;
  supported: boolean;
  reason?: string;
  method?: string;
  api_key_configured?: boolean;
  requires_key_confirmation?: boolean;
  install_url?: string;
  summary?: string;
  /** An API profile row. */
  profile?: boolean;
  driver?: string;
  endpoint?: string;
  model?: string;
}

export interface ConnectStatus {
  agents: AgentRow[];
  profiles?: AgentRow[];
  profiles_error?: string;
}

export interface ProjectRow {
  path: string;
  name: string;
  exists: boolean;
  modified: number;
  icon?: string | null;
  branch?: string | null;
}

export interface ProjectDetails extends ProjectRow {
  description?: string | null;
  godot_version?: string | null;
  renderer?: string | null;
  main_scene?: string | null;
  tools: string[];
  plugins: string[];
  has_joinery: boolean;
  has_art_bible: boolean;
  chat_count: number;
  git_dirty?: number | null;
  git_last_commit?: string | null;
  git_last_commit_time?: number | null;
  git_remote?: string | null;
}

export interface ImportCheck {
  ok: boolean;
  message: string;
  folder: string;
}

export type WizardError =
  | { kind: "no-home" }
  | { kind: "failed"; helper_missing: boolean; reason: string; details: string };

export type Loaded = { ok: unknown } | { error: WizardError };

export interface Catalogue {
  home: string;
  blueprints: Loaded;
  tools: Loaded;
  bible: Loaded;
  brief: Loaded;
}

export interface Feature {
  id: string;
  name: string;
  summary?: string;
  caption?: string;
  default?: boolean;
  available?: boolean;
  reason?: string;
  requires?: string[];
  conflicts?: string[];
  external?: { name: string; licence?: string }[];
  adds?: { files?: string[]; settings?: string[]; features?: string[] };
  licence?: string;
}

export interface RoundQuestion {
  key: string;
  ask: string;
  label?: string;
  section?: string;
  default?: string;
  choices: { id: string; label: string; brief?: string }[];
}

export interface Blueprint {
  id: string;
  name: string;
  pitch?: string;
  dimension?: string;
  capture?: string | null;
  files?: number;
  licence?: string;
  bible_preset?: string;
  default_features?: string[];
  features?: Feature[];
  features_supported?: string[];
  brief?: { pitch?: string; audience?: string };
  questions?: { intro?: string; questions?: RoundQuestion[] };
}

export interface Blueprints {
  blueprints: Blueprint[];
  features?: Feature[];
  presets?: { id: string; name: string }[];
}

export interface McpOption {
  label: string;
  display_name?: string;
  state?: string;
  usable?: boolean;
  summary?: string;
  reason?: string;
  custom?: Record<string, unknown>;
}

export interface Tool {
  id: string;
  name: string;
  domains?: string;
  group?: string;
  required?: boolean;
  available?: boolean;
  enabled?: boolean;
  blurb?: string;
  status?: string;
  status_label?: string;
  status_reason?: string;
  get_url?: string;
  mcp_options?: McpOption[];
}

export interface ToolList {
  tools: Tool[];
  enabled?: string[];
}

export interface Question {
  key: string;
  label: string;
  hint?: string;
  caption?: string;
  placeholder?: string;
  multiline?: boolean;
  optional?: boolean;
}

export interface Questions {
  pages?: { key?: string; label?: string; questions: Question[] }[];
  questions?: Question[];
}

export interface NewProjectSpec {
  name: string;
  path: string;
  renderer: string;
  blueprint: string | null;
  features: string[];
  tools: string[];
  custom_mcps: Record<string, unknown>[];
  steam_app_id: string | null;
  connect: string | null;
  history: string;
  bible: Record<string, string> | null;
  brief: Record<string, unknown> | null;
  references: { path: string; note: string }[];
  documents: string[];
}

export interface StepEvent {
  index: number;
  state: "running" | "done" | "failed" | "skipped";
  warning: string;
  failure: string;
  details: string;
}
