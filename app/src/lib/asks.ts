// What the chat asks of the user that only the user can do, found in its own words.
//
// The host's structured events (`art_gate`, a change's `art_gate`, `file_decision`'s
// `art_review`) are the first signal, but not the only one: an agent says "approve the
// look in /art" after reading the bible itself, a to-do's stop notice carries the gate's
// words, a reopened chat has only its record, and Rule Zero's stop names a terminal
// command. Every such ask gets its action (components/ArtGateCard.svelte,
// components/OriginCard.svelte, components/GenerationStopCard.svelte), checked against
// the real state (the look's approval, the files' list) before it is shown.

import type { Item } from "./transcript";

/** The look (art bible / art direction) waits for the user's approval. */
const LOOK_ASK =
  /\b(?:approv\w*|re-?approv\w*)\b[^.\n]{0,120}\b(?:look|art[ -]?bible|art direction|bible\.md|\/art)\b|\b(?:look|art[ -]?bible|art direction|bible\.md)\b[^.\n]{0,120}\b(?:approv\w*|unapproved|not approved)\b|\/art\b[^.\n]{0,60}\bApprove\b/i;
/** Files under art/ or audio/ have no recorded origin. */
const ORIGIN_ASK = /\b(?:no|without (?:a|any)?)\s*recorded origin\b|\bno joinery\.lock entry\b|\bhave no record of where\b/i;
/** Rule Zero's stop: only the user approves this one call, in their own terminal. */
const GENERATION = /joinery approve generation\s+([^\s`'"]+)/i;

type Said = Extract<Item, { kind: "agent" | "notice" }>;

/** The words of the latest turn (everything after the last thing the user asked). */
function latestWords(items: Item[]): Said[] {
  const out: Said[] = [];
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i];
    if (item.kind === "user") break;
    if (item.kind === "agent" || item.kind === "notice") out.push(item);
  }
  return out.reverse();
}

/** The latest turn asks the user to approve the look. */
export function asksForLook(items: Item[]): boolean {
  return latestWords(items).some((i) => LOOK_ASK.test(i.text));
}

/** The latest turn says files have no recorded origin. */
export function asksForOrigin(items: Item[]): boolean {
  return latestWords(items).some((i) => ORIGIN_ASK.test(i.text));
}

/** The target a Rule Zero stop in the latest turn names, or "". */
export function generationTarget(items: Item[]): string {
  for (const i of latestWords(items).reverse()) {
    const found = GENERATION.exec(i.text);
    if (found && found[1] !== "<target>") return found[1].replace(/[.,;:)]+$/, "");
  }
  return "";
}
