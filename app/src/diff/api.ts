// The diff view's commands (app/src-tauri/src/diff.rs) and the shapes they return.
import { convertFileSrc } from "@tauri-apps/api/core";
// A failed command rejects with a CommandError: a short line, its detail kept (lib/errors.ts).
import { invoke } from "../lib/errors";

export type DiffKind = "text" | "image" | "model" | "audio" | "binary";

/** One file of a change, with its added and removed line counts (text files). */
export interface ChangeFile {
  path: string;
  change: string;
  kind: DiffKind;
  added?: number | null;
  removed?: number | null;
}

export interface ChangeFiles {
  state: string;
  pending: boolean;
  files: ChangeFile[];
}

/** One line: k "c" same, "a" added, "d" removed; o/n its line numbers; w changed word ranges (UTF-16). */
export interface Row {
  k: "c" | "a" | "d";
  o?: number;
  n?: number;
  s: string;
  w?: [number, number][];
}

export interface TextDiff {
  rows: Row[];
  /** Row ranges [start, end) shown at first; the rest folds. */
  hunks: [number, number][];
  added: number;
  removed: number;
}

export interface FileDiff {
  path: string;
  change: string;
  kind: DiffKind | null;
  state: string;
  pending: boolean;
  /** Absolute file paths of each side (pictures, models, sounds). */
  before: string | null;
  after: string | null;
  text: TextDiff | null;
  note: string;
}

const lists = new Map<string, Promise<ChangeFiles | null>>();
/** A change's files with counts, once per change and state (a decision moves its After). */
export function changeFiles(project: string, tx: string, state: string): Promise<ChangeFiles | null> {
  const key = `${project}\u0000${tx}\u0000${state}`;
  let p = lists.get(key);
  if (!p) {
    p = invoke<ChangeFiles | null>("change_files", { project, transactionId: tx }).catch(() => null);
    lists.set(key, p);
    if (lists.size > 64) lists.delete(lists.keys().next().value!);
  }
  return p;
}

export const fileDiff = (project: string, tx: string, path: string) =>
  invoke<FileDiff>("file_diff", { project, transactionId: tx, path });

/** A side's file as a URL the webview loads. */
export const sideUrl = (path: string | null) => (path ? convertFileSrc(path) : null);
