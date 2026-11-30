// The preview's back stack: the asset first, then each view opened from it (another
// part, the recipe, a file, a change's diff). × / Esc / ⌘[ go back one level and
// put the parent back as it was: the same part, camera and scroll.
//
// `app.preview` (store.svelte.ts) stays the one source of what the pane shows. A
// preview opened from anywhere else (an asset card, a chat card, the launch path)
// is a new root: the stack only counts while its top is what the pane shows.
import { app, closePreview, openPreview } from "../lib/store.svelte";
import { closeDiff, diffView, openDiff } from "../diff/state.svelte";

/** What a view looked like when the user left it. */
export interface ViewState {
  /** The model viewer's camera, as its `data-camera` says it ("x,y,z;tx,ty,tz"). */
  camera?: string;
  /** Scrolled elements inside the viewer, by their index among its elements. */
  scroll?: { i: number; top: number; left: number }[];
  /** The details card's own scroll. */
  card?: number;
}

export interface Entry {
  path: string;
  /** Another part of the same item, picked from the strip: a sibling replaces it. */
  part?: boolean;
  /** A change's diff opened over the preview (the pane stays as it is under it). */
  diff?: boolean;
  view?: ViewState;
}

const nav = $state({ list: [] as Entry[] });

/** The pane says how to read its view state (set while it is mounted). */
export const previewHooks = { capture: (): ViewState => ({}) };

/** The stack as it stands: a diff closed by its own button drops out, and a preview
 *  opened from elsewhere starts afresh. Pure, so templates and $derived can read it. */
export function previewEntries(): Entry[] {
  const p = app.preview;
  if (!p) return [];
  let list = nav.list;
  if (list.length && list[list.length - 1].diff && !diffView.open) list = list.slice(0, -1);
  return list.length && list[list.length - 1].path === p ? list : [{ path: p }];
}

/** How deep the preview is: 0 closed, 1 at the asset, more inside a nested view. */
export const previewDepth = () => previewEntries().length;

/** The view state to put back for what the pane shows now, if it was left before. */
export const restoreView = (): ViewState | undefined => previewEntries().at(-1)?.view;

/** The top entry with what the pane shows saved on it. */
function saved(list: Entry[]): Entry[] {
  const top = list[list.length - 1];
  return [...list.slice(0, -1), { ...top, view: previewHooks.capture() }];
}

/** Open a view nested in the current one; from a closed pane it is the root. */
export function pushPreview(path: string, part = false) {
  const list = previewEntries();
  if (!list.length) return openPreview(path);
  if (list[list.length - 1].path === path) return;
  nav.list = [...saved(list), { path, part }];
  openPreview(path);
}

/** A part from the strip: the root's own part goes back to the root, a sibling of
 *  the open part replaces it, anything else nests. */
export function showPart(path: string) {
  const list = previewEntries();
  if (list.length > 1 && list[0].path === path) {
    while (previewDepth() > 1) backPreview();
    return;
  }
  const top = list[list.length - 1];
  if (list.length > 1 && top.part && !top.diff) {
    if (top.path === path) return;
    nav.list = [...list.slice(0, -1), { path, part: true }];
    openPreview(path);
    return;
  }
  pushPreview(path, true);
}

/** Swap what the pane shows without a level (the source's default part). */
export function replacePreview(path: string) {
  const list = previewEntries();
  nav.list = [...list.slice(0, -1), { ...list[list.length - 1], path, view: undefined }];
  openPreview(path);
}

/** A change's diff of this file, over the preview; closing it comes back here. */
export function pushDiff(tx: string, path: string, paths: string[]) {
  const list = previewEntries();
  if (!list.length) return openDiff(tx, path, paths);
  nav.list = [...saved(list), { path: list[list.length - 1].path, diff: true }];
  openDiff(tx, path, paths);
}

/** The diff's "Preview the file": nested in the preview the diff came from, else a new root. */
export function previewFromDiff(path: string) {
  const list = previewEntries();
  const fromPreview = list.length > 1 && list[list.length - 1].diff;
  closeDiff();
  if (!fromPreview) return openPreview(path);
  nav.list = list.slice(0, -1);
  if (path !== app.preview) pushPreview(path);
}

/** × / Esc / ⌘[: one level back; at the root, close the pane. */
export function backPreview() {
  const list = previewEntries();
  if (list.length <= 1) {
    nav.list = [];
    closePreview();
    return;
  }
  const top = list[list.length - 1];
  nav.list = list.slice(0, -1);
  if (top.diff) closeDiff();
  else openPreview(list[list.length - 2].path);
}

/** The pane went away (closed, hidden): nothing to go back to. */
export function resetPreviewStack() {
  nav.list = [];
}
