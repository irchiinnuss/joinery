// The Files view's Tauri commands (src-tauri/src/files.rs): typed wrappers.
import { invoke } from "@tauri-apps/api/core";

export interface FileRow {
  path: string;
  size: number;
}
export interface SearchMatch {
  path: string;
  /** 1-based. */
  line: number;
  /** Character column of the first hit in `text`. */
  col: number;
  /** Characters in the hit. */
  len: number;
  text: string;
}
export interface SearchResult {
  matches: SearchMatch[];
  files_searched: number;
  files_matched: number;
  truncated: boolean;
  elapsed_ms: number;
  /** Why a regular expression didn't compile; no files are searched then. */
  error: string | null;
}

/** The project's files (.gitignore applies); `show` adds ".godot" and/or ".joinery". */
export const listFiles = (project: string, show: string[]) => invoke<FileRow[]>("files_list", { project, show });
/** Lines with the words (ASCII case-insensitive), or a case-insensitive regular expression when `regex`, in text files with one of `exts` (all when empty). */
export const searchFiles = (project: string, query: string, exts: string[], regex: boolean) => invoke<SearchResult>("files_search", { project, query, exts, regex });
export const revealFile = (project: string, path: string) => invoke<void>("files_reveal", { project, path });
export const openFileExternally = (project: string, path: string) => invoke<void>("files_open_external", { project, path });

/** A file as the editor opens it (files.rs `FileText`). */
export interface FileText {
  text: string;
  /** sha256 of the bytes on disk when read: a save over a newer file is a conflict. */
  sha256: string;
  editable: boolean;
  /** Why it is read-only ("" when editable). */
  reason: string;
}
export interface SaveResult {
  conflict?: boolean;
  unchanged?: boolean;
  transaction_id?: string;
  summary?: string;
  sha256: string;
  /** Changes waiting for review that touch the same file. */
  pending?: { id: string; summary: string }[];
}
export interface Problem {
  line: number;
  severity: "error" | "warning";
  message: string;
}
export interface CheckResult {
  checked: boolean;
  problems: Problem[];
  note?: string;
}
export const readFile = (project: string, path: string) => invoke<FileText>("files_read", { project, path });
/** The user's own edit, saved as an accepted change (`joinery edit save`); `base` is the hash it was opened at. */
export const saveFile = (project: string, path: string, text: string, base: string) => invoke<SaveResult>("files_save", { project, path, text, base });
/** Godot's check of a saved script or shader (`joinery edit check`); never blocks a save. */
export const checkFile = (project: string, path: string) => invoke<CheckResult>("files_check", { project, path });

export interface BlameLine {
  line: number;
  commit: string;
  author: string;
  summary: string;
}
export const gitBlame = (project: string, path: string) => invoke<BlameLine[]>("files_git_blame", { project, path });
export const gitStash = (project: string, action: "list" | "save" | "pop", message?: string) =>
  invoke<string>("files_git_stash", { project, action, message: message ?? null });

export interface LspStatus {
  connected: boolean;
  port: number;
  message: string;
}
export interface LspCompletion {
  label: string;
  detail: string;
  kind: number;
}
export const lspStatus = (port?: number) => invoke<LspStatus>("lsp_status", { port: port ?? null });
export const lspCompletions = (project: string, path: string, text: string, line: number, character: number, port?: number) =>
  invoke<LspCompletion[]>("lsp_completions", { project, path, text, line, character, port: port ?? null });
