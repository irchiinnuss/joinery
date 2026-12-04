// The Add-ons hub's data: what `joinery addons list|info` print (joinery/addons_cli.py),
// and what the app's library commands answer (src-tauri/src/addons.rs).

export type AddonKind = "tool" | "mcp" | "library" | "generative";

/** One row of `joinery addons list`. */
export interface AddonRow {
  id: string;
  version: string;
  kind: AddonKind;
  enabled: boolean;
  active: boolean;
  installed_by: string;
  /** "not set up on this computer" or "its manifest changed after install"; empty when fine. */
  problem: string;
}

/** `joinery addons info <id | file>` (addons.summary). */
export interface AddonInfo {
  id: string;
  name: string;
  version: string;
  kind: AddonKind;
  generative: boolean;
  example: boolean;
  author: string;
  homepage: string;
  licence: string;
  summary: string;
  hosts: string[];
  mcp_server: string | null;
  writes: string[];
  imports_assets: boolean;
  origin: "custom-tool" | "human-import";
  sha256: string;
  enabled?: boolean;
  problem?: string;
  // Generative add-ons.
  sends?: string;
  sends_to?: string;
  cost?: { model: string; note?: string };
  generative_tools?: string[];
  // Library add-ons.
  library_licences?: string[];
  attribution?: string;
}

/** One setting a manifest asks for (never a value). */
export interface ConfigField {
  key: string;
  label: string;
  kind: "secret" | "text" | "choice" | "bool";
  required: boolean;
  choices: string[];
  default: unknown;
  help: string;
}

/** An add-on as the hub lists it: installed (row), a local manifest (file), or both. */
export interface AddonEntry {
  id: string;
  info: AddonInfo | null;
  row: AddonRow | null;
  /** A local manifest file it can be installed from. */
  file: string | null;
}

export interface ItemFile {
  url: string;
  name: string;
}

/** One item a library offers. */
export interface LibraryItem {
  id: string;
  name: string;
  licence: string;
  page: string;
  preview: string;
  detail: string;
  credit: string;
  kind: string;
  files: ItemFile[];
}

export interface LibraryPage {
  into: string;
  items: LibraryItem[];
}

export interface ImportReport {
  files: string[];
  skipped: string[];
  credits: string[];
  into: string;
}

export type HubFilter = "all" | "installed" | "library" | "tool" | "generative";
