// Chat context: the chips on each chat's draft (assets, parts, textures, files and
// lines, scenes, changes), "Add to chat" and ⌘L from wherever something is selected,
// and what a request carries for them: the prompt's structured `targets` (the Godot
// addon's shape, chips.ts toTarget) plus a "Context:" line each in the text.
// The selected change rides along as a chip of its own until the user removes it
// (app.contextChange), as it always has.
import { app, data, go, requestHooks, toast, txById } from "../lib/store.svelte";
import type { WorkspaceAsset } from "../lib/assetItems";
import { changeChip, contextLine, toTarget, type Chip } from "./chips";

const draftKey = (project: string) => `joinery.contextDraft:${project}`;

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* a convenience only */
  }
}

export const ctx = $state({
  /** Chips per chat draft, by project and chat id ("" a new chat). */
  drafts: {} as Record<string, Chip[]>,
  /** The @ picker: open, and what has been typed after the @. */
  picker: false,
  query: "",
  /** What ⌘L adds: whatever the user selected last (set by the preview and Files). */
  selection: null as Chip | null,
});

export const assets = (): WorkspaceAsset[] => (data.assets?.assets ?? []) as WorkspaceAsset[];

/** Drafts saved earlier, read once per project (plain, not state: reading them happens
 *  inside the composer's derived values). */
const stored = new Map<string, Record<string, Chip[]>>();
function storedFor(project: string): Record<string, Chip[]> {
  let all = stored.get(project);
  if (!all) {
    try {
      const raw: unknown = JSON.parse(read(draftKey(project)) ?? "{}");
      all = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, Chip[]>) : {};
    } catch {
      all = {};
    }
    stored.set(project, all);
  }
  return all;
}
const keyOf = (project: string, chat: string) => `${project}\u0000${chat}`;

/** The open chat's chips (the draft), without the selected change. */
export function chips(): Chip[] {
  const project = app.project?.path ?? "";
  // Unsent new-chat drafts (chatId === "") are never loaded from localStorage so opening a new chat starts clean.
  if (!app.chatId) return ctx.drafts[keyOf(project, "")] ?? [];
  return ctx.drafts[keyOf(project, app.chatId)] ?? storedFor(project)[app.chatId] ?? [];
}
function setChips(list: Chip[]) {
  const project = app.project?.path ?? "";
  ctx.drafts = { ...ctx.drafts, [keyOf(project, app.chatId)]: list };
  const all = storedFor(project);
  if (list.length && app.chatId) all[app.chatId] = list;
  else delete all[app.chatId];
  if (project) write(draftKey(project), JSON.stringify(all));
}

/** The selected change, unless it is a chip already. */
export function selectedChange(): Chip | null {
  const tx = app.focus === "change" ? txById(app.selected) : undefined;
  if (!tx || chips().some((c) => c.tx === tx.id && !c.lines)) return null;
  return changeChip(tx);
}
/** Everything the next request carries, in order: the selected change, then the draft. */
export function outgoing(): Chip[] {
  const sel = app.contextChange ? selectedChange() : null;
  return sel ? [sel, ...chips()] : chips();
}

/** Add to the open chat's draft; a chip already there moves to the end. */
export function addChip(c: Chip, opts: { quiet?: boolean; open?: boolean } = {}) {
  const list = chips().filter((x) => x.key !== c.key);
  setChips([...list, c]);
  if (opts.open && app.view !== "chat") go("chat");
  if (!opts.quiet) toast.info(`${c.label} added to the chat`, { id: "context:add" });
}
export function removeChip(key: string) {
  setChips(chips().filter((c) => c.key !== key));
}
/** Move a chip to another place in the draft (drag and drop, or ⌥← / ⌥→ on a chip). */
export function moveChip(key: string, to: number) {
  const list = [...chips()];
  const from = list.findIndex((c) => c.key === key);
  if (from < 0) return;
  const [c] = list.splice(from, 1);
  list.splice(Math.max(0, Math.min(list.length, to)), 0, c);
  setChips(list);
}
export function clearChips() {
  setChips([]);
}

/** The prompt's targets (UiPrompt.targets) and the request text's context lines. */
export const targets = () => outgoing().map((c) => toTarget(c, assets()));
export const lines = () => outgoing().map(contextLine);

/** ⌘L: add what's selected: the file in the preview, the lines picked in Files, else
 *  the selected change. False when there's nothing to add. */
export function addSelection(): boolean {
  if (!app.project) return false;
  if (ctx.selection) {
    addChip(ctx.selection);
    return true;
  }
  const tx = app.focus === "change" ? txById(app.selected) : undefined;
  if (tx) {
    addChip(changeChip(tx));
    return true;
  }
  return false;
}

requestHooks.lines = lines;
requestHooks.targets = targets;
requestHooks.sent = clearChips;
requestHooks.newChat = clearChips;
// A request that couldn't go, or a queued one taken back to edit, puts its chips back.
requestHooks.draft = () => [...chips()];
requestHooks.restore = (list) => {
  for (const c of list as Chip[]) addChip(c, { quiet: true });
};
