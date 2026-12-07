// Files under art/ or audio/ with no recorded origin, and the user's own record of where
// they came from (joinery/origin_record.py through the host). Only the user does this:
// an agent's `joinery origin record` is refused by the hook, and the host takes it only
// from this sheet or a paired device allowed to decide. The record is bound to the hash
// of the list on screen, so files that appeared since are never recorded unseen.

import * as api from "./api";
import { ensureHost } from "./store.svelte";
import { toast } from "./toast";

export interface OriginFile {
  path: string;
  bytes?: number;
  folder?: string;
}

export interface OriginListing {
  files: OriginFile[];
  count: number;
  cut: boolean;
  sha256: string;
}

export const origin = $state({
  open: false,
  loading: false,
  recording: false,
  error: "",
  listing: null as OriginListing | null,
  /** How many times the user recorded files: a card asked before that is settled. */
  recorded: 0,
});

let listening = false;
let timer: ReturnType<typeof setTimeout> | undefined;

function listen() {
  if (listening) return;
  listening = true;
  void api
    .onHostEvent((event) => {
      if (event.kind === "origin_review") {
        origin.listing = {
          files: Array.isArray(event.files) ? (event.files as OriginFile[]) : [],
          count: Number(event.count ?? 0),
          cut: event.cut === true,
          sha256: String(event.sha256 ?? ""),
        };
        origin.loading = false;
      } else if (event.kind === "origin_recorded") {
        clearTimeout(timer);
        origin.recording = false;
        origin.open = false;
        origin.recorded += 1;
        const n = Number(event.recorded ?? 0);
        toast.success(`Recorded where ${n} file${n === 1 ? "" : "s"} came from`);
      } else if (origin.recording && event.kind === "message" && event.level === "warn" && typeof event.text === "string") {
        clearTimeout(timer);
        origin.recording = false;
        origin.error = event.text;
      }
    })
    .catch(() => (listening = false));
}

/** Open the sheet and read the list as it is now. */
export async function openOrigin() {
  listen();
  origin.open = true;
  origin.error = "";
  origin.loading = true;
  origin.listing = null;
  try {
    await ensureHost();
    await api.originReview();
  } catch (e) {
    origin.loading = false;
    origin.error = e instanceof Error ? e.message : String(e);
  }
}

export function closeOrigin() {
  origin.open = false;
  origin.recording = false;
}

/** The user's record, after their confirmation, of every file on screen. */
export async function recordOrigins(note: string, reference: boolean) {
  const listing = origin.listing;
  if (!listing?.files.length || origin.recording) return;
  origin.recording = true;
  origin.error = "";
  try {
    await ensureHost();
    await api.originRecord(listing.files.map((f) => f.path), listing.sha256, note.trim(), reference);
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (!origin.recording) return;
      origin.recording = false;
      origin.error = "The chat host didn't answer. Try again.";
    }, 15000);
  } catch (e) {
    origin.recording = false;
    origin.error = e instanceof Error ? e.message : String(e);
  }
}
