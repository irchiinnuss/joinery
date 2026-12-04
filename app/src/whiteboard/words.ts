import type { Status } from "../lib/format";
import type { WorkState } from "./types";

/** A piece of work's state as the app's status circle and words (DESIGN.md Voice).
 *  `done` has no change to decide: it shows no status circle at all (null), only its word. */
export const STATE_STATUS: Record<WorkState, Status | null> = {
  live: "making",
  done: null,
  review: "pending",
  accepted: "accepted",
  discarded: "discarded",
  failed: "failed",
};
export const STATE_WORD: Record<WorkState, string> = {
  live: "Being made",
  done: "Done",
  review: "Done · waiting for you",
  accepted: "Accepted",
  discarded: "Discarded",
  failed: "Failed",
};
