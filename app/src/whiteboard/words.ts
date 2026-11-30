import type { Status } from "../lib/format";
import type { WorkState } from "./types";

/** A piece of work's state as the app's status circle and words (DESIGN.md Voice). */
export const STATE_STATUS: Record<WorkState, Status> = {
  live: "making",
  review: "pending",
  accepted: "accepted",
  discarded: "discarded",
  failed: "failed",
};
export const STATE_WORD: Record<WorkState, string> = {
  live: "Being made",
  review: "Done · waiting for you",
  accepted: "Accepted",
  discarded: "Discarded",
  failed: "Failed",
};
