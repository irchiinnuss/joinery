// Errors from the backend, kept whole for the Details sheet but shown as one line.
//
// A command that ran and failed comes from Rust (src-tauri/src/error.rs) as
// {message, command, code, stderr}. It becomes a CommandError: its message is
// the short line, and String(e) gives only that, so a toast or inline message
// never shows stderr or usage text. Everything else stays as it was (a string).
import { invoke as tauriInvoke, type InvokeArgs } from "@tauri-apps/api/core";

export interface Failure {
  /** One short human line. */
  message: string;
  /** What ran, e.g. `joinery launch --project /games/x`. */
  command: string;
  /** Its exit code; null when it was stopped or never started. */
  code: number | null;
  /** What it printed (stderr, or a game's log), for the Details sheet. */
  stderr: string;
}

export class CommandError extends Error implements Failure {
  command: string;
  code: number | null;
  stderr: string;
  constructor(f: Failure) {
    super(f.message);
    this.name = "CommandError";
    this.command = f.command;
    this.code = f.code;
    this.stderr = f.stderr;
  }
  override toString() {
    return this.message;
  }
}

function isFailure(e: unknown): e is Failure {
  return !!e && typeof e === "object" && typeof (e as Failure).message === "string" && typeof (e as Failure).command === "string";
}

/** A rejected command's error, with a structured failure made a CommandError. */
export function toError(e: unknown): unknown {
  return e instanceof CommandError ? e : isFailure(e) ? new CommandError(e) : e;
}

/** Tauri's invoke, with structured failures as CommandErrors. */
export function invoke<T>(cmd: string, args?: InvokeArgs): Promise<T> {
  return tauriInvoke<T>(cmd, args).catch((e: unknown) => {
    throw toError(e);
  });
}

/** The most a one-line message keeps. */
const LINE = 120;

/** Text that looks like a usage dump, a traceback or raw stderr, not a sentence. */
const RAW = /^usage: |^Traceback \(|\bfailed \(exit (status|code)|^error: /im;

/** The words of an error, whatever was thrown. */
export function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  if (isFailure(e)) return e.message;
  return String(e);
}

/** One short line from any text: its first line, cut at a word near LINE characters. */
export function oneLine(text: string): string {
  const first = text.split("\n").find((l) => l.trim())?.trim() ?? "";
  if (first.length <= LINE) return first;
  const cut = first.slice(0, LINE);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), LINE - 20)).replace(/[\s,.;:]+$/, "")}…`;
}

/** What the Details sheet shows for an error, or null when one line already says it all. */
export function failureOf(e: unknown): Failure | null {
  const err = toError(e);
  if (err instanceof CommandError) return err;
  const text = errorText(err);
  // Long or multi-line words (an older backend's dump) keep their whole text too.
  if (text.includes("\n") || text.length > LINE || RAW.test(text)) return { message: oneLine(text), command: "", code: null, stderr: text };
  return null;
}

/** A short human line for an error: the error's own when it is one, else `fallback`. */
export function shortError(e: unknown, fallback: string): string {
  const err = toError(e);
  if (err instanceof CommandError) return fallback;
  const text = errorText(err).trim();
  return !text || text.includes("\n") || text.length > LINE || RAW.test(text) ? fallback : text;
}
