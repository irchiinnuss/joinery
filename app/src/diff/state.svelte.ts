// The diff view's state: which change and file it shows, and how.
// Opened from the inspector's Files tab; mounted by App.svelte while open.

export type DiffMode = "unified" | "split";

function storedMode(): DiffMode {
  try {
    return localStorage.getItem("joinery.diffMode") === "split" ? "split" : "unified";
  } catch {
    return "unified";
  }
}

export const diffView = $state({
  open: false,
  /** The change whose files are shown. */
  tx: "",
  /** The file shown (project path). */
  path: "",
  /** The change's files in list order, for j/k and the file list. */
  paths: [] as string[],
  mode: storedMode(),
});

export function openDiff(tx: string, path: string, paths: string[] = []) {
  diffView.tx = tx;
  diffView.path = path;
  diffView.paths = paths.length ? paths : [path];
  diffView.open = true;
}

export function closeDiff() {
  diffView.open = false;
}

/** The next (1) or previous (-1) file of the change; stays at either end. */
export function stepFile(dir: 1 | -1) {
  if (!diffView.open || !diffView.paths.length) return;
  const i = diffView.paths.indexOf(diffView.path);
  const to = Math.max(0, Math.min(diffView.paths.length - 1, (i < 0 ? 0 : i) + dir));
  diffView.path = diffView.paths[to];
}

export function setMode(mode: DiffMode) {
  diffView.mode = mode;
  try {
    localStorage.setItem("joinery.diffMode", mode);
  } catch {
    /* a convenience only */
  }
}
