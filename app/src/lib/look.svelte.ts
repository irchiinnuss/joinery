// The look (art/bible.md) in the app: the sheet that shows it and its one "Approve look"
// button, and the requests the art gate held, sent again by themselves once it is
// approved. The host does the work (bridge/stdio.py): `art_review` answers with the
// bible's exact bytes and hash, `art_approval` records the user's approval of those
// bytes and answers `art_approved`. Agents never approve; only this button does.

import * as api from "./api";
import { app, ensureHost } from "./store.svelte";
import { agentModel, prefs } from "./prefs.svelte";
import { dispatch, onTurnEnded, sessions, type Session } from "./sessions.svelte";
import { toast } from "./toast";

export interface LookReview {
  text: string;
  sha256: string;
  approved: boolean;
  approved_on?: string;
  palette?: { role?: string; hex?: string; use?: string }[];
  references?: { id?: string; reference?: string; kind?: string; take?: string; avoid?: string; file?: string }[];
  gaps?: { section: string; heading: string; required: boolean }[];
  suggestions?: string[];
  /** Whose version this is: the project's file, or a change that edits it ("change"). */
  source?: string;
  /** Why it waits: "edited" since approved, "never" approved, a "change" edits it. */
  reason?: string;
  approved_by?: string;
  approved_from?: string;
  by_teammate?: string;
  transaction_id?: string;
  summary?: string;
  /** Approving keeps the change that edits the look (the art gate held it). */
  keep?: boolean;
  /** What changed since the last approved version. `known` false: nothing approved before. */
  diff?: { known: boolean; added: number; removed: number; lines: [string, string][]; cut?: boolean };
}

/** The look's approval as the asset gate judges it (`list_transactions`' `art_bible`):
 *  what a chat's words about approval are checked against before a card is shown. */
export const lookStatus = $state({ state: "", reason: "", project: "" });

/** Read the look's approval for the open project again. */
export async function refreshLookStatus() {
  const project = app.project?.path;
  if (!project) return;
  listen();
  try {
    const list = await api.listTransactions(project);
    if (app.project?.path !== project) return;
    lookStatus.state = list.art_bible?.state ?? "";
    lookStatus.reason = list.art_bible?.reason ?? "";
    lookStatus.project = project;
  } catch {
    // Unknown: words alone show no card.
  }
}

/** The look waits for the user's approval in the open project. */
export function lookWaits(): boolean {
  return !!app.project && lookStatus.project === app.project.path && lookStatus.state === "needs_approval";
}

export const look = $state({
  open: false,
  loading: false,
  approving: false,
  error: "",
  review: null as LookReview | null,
});

let listening = false;
let approveTimer: ReturnType<typeof setTimeout> | undefined;

/** Follow the host's look events. Once. */
function listen() {
  if (listening) return;
  listening = true;
  void api
    .onHostEvent((event) => {
      if (event.kind === "art_review") {
        look.review = event as unknown as LookReview;
        look.loading = false;
        look.error = "";
      } else if (event.kind === "art_approved") {
        approved();
      } else if (event.kind === "file_decision" || event.kind === "art_gate") {
        void refreshLookStatus();
      } else if (look.approving && event.kind === "message" && event.level === "warn" && typeof event.text === "string") {
        // The host said why it couldn't approve (an open section, a changed file).
        look.approving = false;
        look.error = event.text;
        clearTimeout(approveTimer);
      }
    })
    .catch(() => (listening = false));
}

/** Open the look's sheet (/art, the gate card, Settings) and read it as it is now. */
export async function openLook() {
  listen();
  look.open = true;
  look.error = "";
  look.loading = true;
  try {
    await ensureHost();
    await api.artReview();
  } catch (e) {
    look.loading = false;
    look.error = e instanceof Error ? e.message : String(e);
  }
}

export function closeLook() {
  look.open = false;
  look.approving = false;
}

/** The user's "Approve look", bound to the bytes on screen. `allowOpen`: the user
 *  approves it with sections still open (the host refuses only template text). */
export async function approveLook(allowOpen = false) {
  const sha = look.review?.sha256;
  if (!sha || look.approving) return;
  listen();
  look.approving = true;
  look.error = "";
  try {
    await ensureHost();
    await api.artApprove(sha, allowOpen);
    clearTimeout(approveTimer);
    approveTimer = setTimeout(() => {
      if (!look.approving) return;
      look.approving = false;
      look.error = "The chat host didn't answer. Try again.";
    }, 15000);
  } catch (e) {
    look.approving = false;
    look.error = e instanceof Error ? e.message : String(e);
  }
}

function approved() {
  clearTimeout(approveTimer);
  look.approving = false;
  look.open = false;
  if (look.review) look.review = { ...look.review, approved: true };
  lookStatus.state = "approved";
  lookStatus.reason = "";
  // A card that only showed the gate's words (nothing held) goes with the approval.
  for (const s of Object.values(sessions)) if (s.gate && !s.gate.text) s.gate = null;
  const held = Object.values(sessions).filter((s) => s.gate);
  void refreshLookStatus();
  toast.success(held.length ? "Look approved. Picking up where it stopped." : "Look approved");
  for (const s of held) resume(s);
}

/** Send `s`'s held request again, as it was, once its chat is free. */
function resume(s: Session) {
  const gate = s.gate;
  s.gate = null;
  if (!gate?.text || !app.project) return;
  const project = app.project.path;
  const go = () => {
    if (app.project?.path !== project) return;
    s.live.push({ kind: "user", text: gate.text });
    void dispatch(s, { text: gate.text, selection: { mode: prefs.mode, model: agentModel(app.agent, project) }, targets: [] }).catch((e) => {
      s.live.pop();
      toast.failure("Couldn't pick the request up again", e);
    });
  };
  if (!s.busy && !s.queued) return go();
  waitFor(s, go);
}

const after = new Map<string, () => void>();
let watching = false;
function waitFor(s: Session, fn: () => void) {
  after.set(s.key, fn);
  if (watching) return;
  watching = true;
  onTurnEnded((ended) => {
    const fn = after.get(ended.key);
    if (!fn) return;
    after.delete(ended.key);
    // After the turn's own bookkeeping (lib/store.svelte.ts afterTurn).
    setTimeout(fn, 0);
  });
}

/** Put the held request down without sending it ("Not now" on the gate card). */
export function dropHeld(s: Session) {
  s.gate = null;
  after.delete(s.key);
}
