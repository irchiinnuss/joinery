// In-app notifications. Every toast goes through svelte-sonner's queue, which
// components/Toasts.svelte draws in the lower-right corner, themed to DESIGN.md
// (Toast). Desktop notifications, for when the window isn't focused, stay in
// lib/notifier.svelte.ts.
import { toast as sonner, type ExternalToast } from "svelte-sonner";
import DiscardIcon from "../components/DiscardIcon.svelte";
import { openExternal } from "./api";
import { errorText, failureOf, oneLine, type Failure } from "./errors";
import { showDetails } from "./details.svelte";

/** How long a toast stays: the Undo window of an optimistic decision. */
export const TOAST_MS = 4200;

export type ToastKind = "success" | "error" | "warning" | "info";
/** The kinds, and the older tone names still accepted ("discarded" is a muted ×). */
export type ToastTone = ToastKind | "ok" | "failed" | "discarded";

/** The buttons a toast can carry: one action per toast, plus Details on an error. */
export interface ToastAction {
  label: "Undo" | "Open" | "Retry" | "View change" | "Stop" | "Switch";
  run: () => void;
}

export interface ToastOptions {
  /** A toast with the same id replaces the one showing. */
  id?: string | number;
  description?: string;
  action?: ToastAction;
  /** Stays until dismissed (a policy stop); it gets a close button. */
  sticky?: boolean;
  /** An error toast: the error behind its short line. Its command, exit code and
   *  stderr open from a "Details" button (DESIGN.md Error details); the toast itself
   *  never shows them. */
  error?: unknown;
  /** The Details button's label and what its text is ("View log" / "Log" for a game). */
  detailsLabel?: "Details" | "View log";
  detailsKind?: string;
  /** False when the view already shows the error's own words (a settings row): the
   *  toast then keeps to its line, with no description. */
  showReason?: boolean;
}

const KIND: Record<ToastTone, ToastKind> = {
  success: "success",
  ok: "success",
  error: "error",
  failed: "error",
  warning: "warning",
  info: "info",
  discarded: "info",
};

function external(o: ToastOptions = {}, tone?: ToastTone, title = ""): ExternalToast {
  const run = o.action?.run;
  const failure: Failure | null = o.error !== undefined ? failureOf(o.error) : null;
  // A short error of its own words (no command behind it) reads as the description.
  const reason = o.error !== undefined && !failure && o.showReason !== false ? oneLine(errorText(o.error)) : "";
  // Every field is set, so a toast that replaces another by id keeps nothing of it.
  const t: ExternalToast = {
    duration: o.sticky ? Number.POSITIVE_INFINITY : failure ? Math.max(TOAST_MS, 8000) : TOAST_MS,
    description: o.description ?? (reason && reason !== title ? reason : undefined),
    closeButton: !!o.sticky,
    important: !!o.sticky,
    action: o.action && run ? { label: o.action.label, onClick: () => run() } : undefined,
    cancel: failure
      ? { label: o.detailsLabel ?? "Details", onClick: () => showDetails(title, failure, o.detailsKind ?? (failure.command ? "stderr" : "Message")) }
      : undefined,
    // The Undo button's tooltip names its key from the keymap (Toasts.svelte); no keycap on a button.
    class: [o.action?.label === "Undo" ? "has-undo" : "", failure ? "has-details" : ""].filter(Boolean).join(" "),
    icon: tone === "discarded" ? DiscardIcon : undefined,
  };
  if (o.id !== undefined) t.id = o.id;
  return t;
}

function show(text: string, tone: ToastTone, o?: ToastOptions): string | number {
  // An error toast is one short line: raw words (a usage dump, stderr) move to Details.
  if (KIND[tone] === "error") {
    const raw = failureOf(text);
    if (raw) {
      text = raw.message;
      o = { ...o, error: o?.error ?? raw };
    }
  }
  return sonner[KIND[tone]](text, external(o, tone, text));
}

/** Messages for a promise toast: loading first, then success or error. */
export interface PromiseMessages<T> {
  loading: string;
  success: string | ((data: T) => string);
  /** The error toast's short line (e.g. "Couldn't open Godot"); the error itself goes to Details. */
  error: string | ((e: unknown) => string);
  /** Offered on the error toast. */
  retry?: () => void;
  /** Offered on the success toast. */
  action?: ToastAction;
  id?: string | number;
}

/** A loading toast that turns into success or error when `p` settles. Returns `p`. */
async function promise<T>(p: Promise<T>, m: PromiseMessages<T>): Promise<T> {
  const id = sonner.loading(m.loading, { id: m.id, duration: Number.POSITIVE_INFINITY });
  try {
    const data = await p;
    show(typeof m.success === "function" ? m.success(data) : m.success, "success", { id, action: m.action });
    return data;
  } catch (e) {
    show(typeof m.error === "function" ? m.error(e) : m.error, "error", { id, action: m.retry ? { label: "Retry", run: m.retry } : undefined, error: e });
    throw e;
  }
}

/** `toast(text, tone?, undo | options?)`: the old call still works; toast.success() and
 *  the rest name the kind. */
function base(text: string, tone: ToastTone = "info", extra?: (() => void) | ToastOptions): string | number {
  const o: ToastOptions | undefined = typeof extra === "function" ? { action: { label: "Undo", run: extra } } : extra;
  return show(text, tone, o);
}

/** The version an update check found (`joinery update --check --json`). */
export function updateVersion(r: Record<string, unknown>): string {
  const release = r.release as { version?: string } | undefined;
  return String(release?.version ?? r.version ?? "");
}

/** "Joinery X is available", with Open for the release notes when there's a link. */
export function showUpdate(r: Record<string, unknown>) {
  const release = r.release as { url?: string } | undefined;
  const url = String(release?.url ?? r.url ?? "");
  const version = updateVersion(r);
  show(version ? `Joinery ${version} is available` : "A Joinery update is available", "info", {
    id: "updates",
    action: url ? { label: "Open", run: () => void openExternal(url).catch(() => {}) } : undefined,
  });
}

/** An error toast: `title` is the short human line; `e` (with its command, exit code
 *  and stderr) opens from Details. Retry when it makes sense. */
function failure(title: string, e: unknown, o: Omit<ToastOptions, "error"> & { retry?: () => void } = {}) {
  const { retry, ...rest } = o;
  return show(oneLine(title), "error", { ...rest, action: rest.action ?? (retry ? { label: "Retry", run: retry } : undefined), error: e });
}

export const toast = Object.assign(base, {
  success: (text: string, o?: ToastOptions) => show(text, "success", o),
  error: (text: string, o?: ToastOptions) => show(text, "error", o),
  warning: (text: string, o?: ToastOptions) => show(text, "warning", o),
  info: (text: string, o?: ToastOptions) => show(text, "info", o),
  discarded: (text: string, o?: ToastOptions) => show(text, "discarded", o),
  failure,
  promise,
  dismiss: (id?: string | number) => sonner.dismiss(id),
});
