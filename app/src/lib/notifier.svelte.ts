// Desktop notifications at run time: follows the chat host through each request and,
// when it ends, tells a user who is elsewhere what it came to (lib/notify.ts says what).
// Also keeps the Dock badge at the pending-change count and marks chats that finished
// while another one was on screen.
//
// Clicking a notification brings the app to its chat (and its change, for a review).
// tauri-plugin-notification reports clicks where the platform tells it; on macOS a
// notification posted by notify-rust often reports nothing. So, until a click has been
// reported once in this session, the app becoming focused within ACTIVATION_MS of a
// notification it posted while in the background (and not yet used) counts as its click:
// macOS activates the app when its notification is clicked.
import { untrack } from "svelte";
import * as api from "./api";
import { allowed, clean, collect, describe, isSideEvent, SPACING_MS, title, type NotifyKind, type TurnFacts } from "./notify";
import { app, openNotificationTarget, pendingTxs } from "./store.svelte";
import { toast } from "./toast";

/** How long after a notification the app coming to the front still opens its target. */
export const ACTIVATION_MS = 30_000;

export interface NotifyTarget {
  chatId: string;
  txId?: string;
}

/** Chats that finished while another chat was on screen (the sidebar's dot). */
export const unread: Record<string, true> = $state({});

let started = false;
/** JOINERY_BACKGROUND / --background: the app runs for tests and never takes focus. */
let background = false;
let turn: TurnFacts = {};
/** The chat on screen when the request started. */
let turnChat = "";
/** Focus as the window events last said (when asking the window fails). */
let focusedNow = true;
const sent = new Map<NotifyKind, number>();
const held = new Map<NotifyKind, ReturnType<typeof setTimeout>>();
let nextId = 1;
let permission: Promise<void> | null = null;
/** The last notification posted: its target, for the activation fallback. */
let last: { target: NotifyTarget; at: number; used: boolean } | null = null;
/** Set once the plugin reported a click; the activation fallback then stands down. */
let clicksReported = false;

/** The user stopped the request in progress: it ends without a notification. */
export function noteStopped() {
  turn.stopped = true;
}

async function isFocused(): Promise<boolean> {
  try {
    return await api.windowFocused();
  } catch {
    return focusedNow;
  }
}

function ensurePermission(): Promise<void> {
  permission ??= (async () => {
    try {
      if ((await api.notifyPermission()) !== true) await api.requestNotifyPermission();
    } catch {
      /* desktop needs no permission; the notify call says if it fails */
    }
  })();
  return permission;
}

async function post(kind: NotifyKind, line: string, target: NotifyTarget) {
  sent.set(kind, Date.now());
  await ensurePermission();
  const extra: Record<string, unknown> = { chatId: target.chatId, kind };
  if (target.txId) extra.txId = target.txId;
  try {
    await api.notify({ id: nextId++, title: title(app.project?.name ?? ""), body: clean(line), extra });
    last = { target, at: Date.now(), used: false };
  } catch {
    /* the Dock bounce still brings the user back */
  }
}

/** Tell the user `line` (`kind`), unless they are looking at the app or the settings say not to. */
export async function notifyUser(kind: NotifyKind, line: string, target: NotifyTarget) {
  if (!allowed(kind) || background || (await isFocused())) return;
  void api.requestAttention().catch(() => {});
  const due = (sent.get(kind) ?? -Infinity) + SPACING_MS;
  const now = Date.now();
  clearTimeout(held.get(kind));
  held.delete(kind);
  if (now >= due) {
    await post(kind, line, target);
    return;
  }
  // Held back by the spacing; a newer one replaces it, sent when due if still away.
  held.set(
    kind,
    setTimeout(() => {
      held.delete(kind);
      void (async () => {
        if (allowed(kind) && !(await isFocused())) await post(kind, line, target);
      })();
    }, due - now),
  );
}

function onEvent(event: Parameters<Parameters<typeof api.onHostEvent>[0]>[0]) {
  if (isSideEvent(event)) return;
  if (event.kind !== "done") {
    collect(turn, event);
    return;
  }
  const facts = turn;
  turn = {};
  const chat = facts.chatId || turnChat;
  // Not elsewhere while the chat on screen is the one it started in or the one it ran in.
  const elsewhere = app.chatId !== turnChat && (!facts.chatId || app.chatId !== facts.chatId);
  if (elsewhere && chat) unread[chat] = true;
  if (facts.stopped) return;
  const [kind, line] = describe(facts, event.ok === true, elsewhere);
  const target = { chatId: chat, txId: kind === "review" ? facts.txId : undefined };
  void notifyUser(kind, line, target);
  void (async () => {
    if (!background && (await isFocused())) toastTurn(facts, event.ok === true, kind, line, target, elsewhere);
  })();
}

/** The same news as a toast while the user is in the app (the desktop notification is
 *  for when they aren't). A reply finishing in the chat on screen says nothing: it's
 *  right there. A policy stop is a warning that stays until dismissed. */
export function toastTurn(facts: TurnFacts, ok: boolean, kind: NotifyKind, line: string, target: NotifyTarget, elsewhere: boolean) {
  const text = clean(line);
  const open = { label: "Open", run: () => void openNotificationTarget(target) } as const;
  if (facts.stop !== undefined) return void toast.warning(text, { id: "policy-stop", sticky: true, action: open });
  if (kind === "review") return void toast.info(text, { action: { label: "View change", run: open.run } });
  if (!ok && facts.go === undefined && !facts.needsUser) return void toast.error(text, { action: open });
  if (kind === "finished") {
    if (elsewhere || app.view !== "chat") toast.success(text, { action: open });
    return;
  }
  toast.info(text, { action: open });
}

function onFocus(focused: boolean) {
  focusedNow = focused;
  if (!focused || clicksReported || !last || last.used) return;
  const target = last.target;
  last.used = true;
  if (Date.now() - last.at <= ACTIVATION_MS) void openNotificationTarget(target);
}

function onClick(action: api.NotifyAction) {
  clicksReported = true;
  const extra = action.notification?.extra ?? {};
  if (last) last.used = true;
  void openNotificationTarget({ chatId: String(extra.chatId ?? ""), txId: extra.txId ? String(extra.txId) : undefined });
}

let badge = -1;
function setBadge(count: number) {
  if (count === badge) return;
  badge = count;
  void api.setBadgeCount(count).catch(() => {});
}

/** Start following the host (once). */
export async function startNotifications() {
  if (started) return;
  started = true;
  $effect.root(() => {
    // A request starting: its facts begin afresh.
    let wasBusy = false;
    $effect(() => {
      const busy = app.busy;
      if (busy && !wasBusy) {
        turn = {};
        turnChat = untrack(() => app.chatId);
      }
      wasBusy = busy;
    });
    $effect(() => {
      setBadge(app.project ? pendingTxs().length : 0);
    });
    $effect(() => {
      const id = app.chatId;
      if (untrack(() => unread[id])) delete unread[id];
    });
  });
  await api.onHostEvent(onEvent);
  await api.onWindowFocus(onFocus).catch(() => []);
  void api.onNotifyAction(onClick).catch(() => {});
  try {
    const launch = (await api.launchOptions()) as { background?: boolean };
    background = !!launch.background;
  } catch {
    /* not launched for tests */
  }
  focusedNow = await isFocused();
}
