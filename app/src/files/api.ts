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
  /** Byte column of the first hit in `text`. */
  col: number;
  text: string;
}
export interface SearchResult {
  matches: SearchMatch[];
  files_searched: number;
  files_matched: number;
  truncated: boolean;
  elapsed_ms: number;
}

/** The project's files (.gitignore applies); `show` adds ".godot" and/or ".joinery". */
export const listFiles = (project: string, show: string[]) => invoke<FileRow[]>("files_list", { project, show });
/** Lines with the words (ASCII case-insensitive) in text files with one of `exts` (all when empty). */
export const searchFiles = (project: string, query: string, exts: string[]) => invoke<SearchResult>("files_search", { project, query, exts });
export const revealFile = (project: string, path: string) => invoke<void>("files_reveal", { project, path });
export const openFileExternally = (project: string, path: string) => invoke<void>("files_open_external", { project, path });
