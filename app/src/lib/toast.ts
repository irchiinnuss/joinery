// In-app notifications. Every toast goes through svelte-sonner's queue, which
// components/Toasts.svelte draws in the lower-right corner, themed to DESIGN.md
// (Toast). Desktop notifications, for when the window isn't focused, stay in
// lib/notifier.svelte.ts.
import { toast as sonner, type ExternalToast } from "svelte-sonner";
import DiscardIcon from "../components/DiscardIcon.svelte";
import { openExternal } from "./api";

/** How long a toast stays: the Undo window of an optimistic decision. */
export const TOAST_MS = 4200;

export type ToastKind = "success" | "error" | "warning" | "info";
/** The kinds, and the older tone names still accepted ("discarded" is a muted ×). */
export type ToastTone = ToastKind | "ok" | "failed" | "discarded";

/** The buttons a toast can carry: one per toast. */
export interface ToastAction {
  label: "Undo" | "Open" | "Retry" | "View change";
  run: () => void;
}

export interface ToastOptions {
  /** A toast with the same id replaces the one showing. */
  id?: string | number;
  description?: string;
  action?: ToastAction;
  /** Stays until dismissed (a policy stop); it gets a close button. */
  sticky?: boolean;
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

function external(o: ToastOptions = {}, tone?: ToastTone): ExternalToast {
  const run = o.action?.run;
  // Every field is set, so a toast that replaces another by id keeps nothing of it.
  const t: ExternalToast = {
    duration: o.sticky ? Number.POSITIVE_INFINITY : TOAST_MS,
    description: o.description,
    closeButton: !!o.sticky,
    important: !!o.sticky,
    action: o.action && run ? { label: o.action.label, onClick: () => run() } : undefined,
    // The Undo button shows its Z keycap (Toasts.svelte).
    class: o.action?.label === "Undo" ? "has-undo" : "",
    icon: tone === "discarded" ? DiscardIcon : undefined,
  };
  if (o.id !== undefined) t.id = o.id;
  return t;
}

function show(text: string, tone: ToastTone, o?: ToastOptions): string | number {
  return sonner[KIND[tone]](text, external(o, tone));
}

/** Messages for a promise toast: loading first, then success or error. */
export interface PromiseMessages<T> {
  loading: string;
  success: string | ((data: T) => string);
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
    show(typeof m.error === "function" ? m.error(e) : m.error, "error", { id, action: m.retry ? { label: "Retry", run: m.retry } : undefined });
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

export const toast = Object.assign(base, {
  success: (text: string, o?: ToastOptions) => show(text, "success", o),
  error: (text: string, o?: ToastOptions) => show(text, "error", o),
  warning: (text: string, o?: ToastOptions) => show(text, "warning", o),
  info: (text: string, o?: ToastOptions) => show(text, "info", o),
  discarded: (text: string, o?: ToastOptions) => show(text, "discarded", o),
  promise,
  dismiss: (id?: string | number) => sonner.dismiss(id),
});
