# Review A: open a change in place

A proposal only. Review is unchanged; this describes how the Timeline's
in-place rows (app/src/views/timeline/TimelineRow.svelte and TimelineDetail.svelte)
would carry over to Review A's list (app/src/views/ReviewView.svelte and
components/review/ReviewRow.svelte).

## How it would read

Today a Review row selects the change and the inspector on the right shows it.
With this change the row opens downward, like an accordion, and the right pane
stays closed until the user asks for it:

- The row itself stays as it is: status, title, the request it came from, tool
  icons, time, and Accept/Discard on the selected or hovered pending row.
- Under it, in the row's width (720px reading column): the full summary; the
  After picture (or Before/After when both exist) at a modest height, not the
  inspector's 4:3 stage; Checks, compact (Needs your eye first); the files with
  +/− counts, each opening the diff sheet; the tools as their icons.
- The footer of the open row repeats the decision: Accept and Discard for a
  pending change, Undo while the last decision can be undone, Revert for an
  accepted revertible one. "Open in inspector" opens the full right pane on
  purpose.
- One row open at a time. The height opens through grid-template-rows
  0fr → 1fr, as the tool steps and the Timeline do; reduced motion makes it
  instant.

After a decision the open row leaves the "Waiting for you" list as rows do now
(leaveAside, flip), and the next pending row opens in its place, so deciding a
queue reads top to bottom with no jump to the side.

## Pros

- Picture, checks and decision sit together in one column, close to where the
  eye already is; no travel to the right edge.
- The reading column (720px) gets the whole window; the right pane is for
  the deep look, not every look.
- Same pattern as the Timeline: one learned gesture for both lists.
- Works at narrow widths where the inspector folds away.

## Cons

- The list moves: rows below an open one shift down, so a long queue feels
  less stable than a fixed side panel. Opening the next row after a decision
  partly hides this.
- Less room for the picture than the inspector's stage; big models and
  textures still want the inspector or the preview.
- The inspector's Change/Files/Tools tabs become a stacked section list; a
  change with many files makes the open row tall (show the first 8, then
  "Show all").
- Two ways to see a change (in place and in the inspector) to keep in step;
  both must be the same components (Checks, FilesList, ToolGlyph).

## Keyboard

- J / K (and ↓ / ↑ on a row) move the selection; when a row is open, the open
  row follows the selection.
- Enter or Space opens or folds the selected row (the row is a button with
  aria-expanded and aria-controls naming its details region).
- Esc folds the open row and returns focus to its row; with nothing open it
  does what it does today (sheets, find, preview).
- A accepts and D discards the selected change, as now, open or not; Z undoes.
- I (or the "Open in inspector" link) opens the full right pane for the
  selected change. A new key, so it should be checked against the shortcuts
  sheet first.
- The details are inert while folded, so Tab never lands inside a closed row.
