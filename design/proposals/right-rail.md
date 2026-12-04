# Right rail: should the collapsed right pane keep a strip of tab icons?

Status: proposal only, not built.

## The question

The left sidebar now collapses to a 52px icon rail (`sidebar-rail.DESIGN.md`) rather than disappearing. Should the right pane do the same, and leave a thin strip on the right edge holding the inspector's tab icons (Change, Files, Tools) when it is folded?

## What the right column holds today

- **The inspector** (Change / Files / Tools) shows only while a change is selected. With nothing selected it is a single "Select a change to see it here" line.
- **An asset preview** replaces the inspector when an asset or file is picked. It has no Change/Files/Tools tabs.
- **The add-on pane** replaces it in the Add-ons hub.
- **Nothing at all** shows in Settings, or in the Timeline until a change is clicked.
- Picking a change, an asset or a file already opens a folded right pane by itself (`revealRight`). ⌥⌘B, ⌘\ and the top bar's panel-right toggle open it too.

## Against a strip

1. **Most of the time it would be empty or wrong.** The three tabs exist only for a selected change. In the preview, the add-on pane, Settings and most of the Timeline, the strip would show nothing, or disabled icons, or need a different icon set for each view. The left rail works because its items (project, New chat, Add-ons, the chats, the footer) are the same everywhere.
2. **It wouldn't save a click.** Picking the thing you want to inspect already opens the pane, so the usual way in is the selection, not a tab. A tab icon would open the pane on that tab, but the user nearly always wants the Change tab first.
3. **It costs width where width is scarce.** The right pane folds by itself below 1100px to give the centre room. A 44–52px strip would take back part of that from the reading column and the change cards at exactly the widths where they need it.
4. **It adds a second toggle.** The top bar already has the panel-right toggle, in the same corner the strip would occupy.
5. **The tab icons say little.** Change, Files and Tools as bare icons (a document, files, a wrench) are less clear than their words, and the Files and Tools counts would shrink to dots.

## What could help instead (small, optional)

- **A count on the panel-right toggle** while the pane is folded and a change is selected, e.g. a dot when that change has files you haven't seen. This is one element, costs no width, and points at the pane only when there is something in it.
- **Remember the last inspector tab** per window, so opening the pane returns to Files when that is where you were.

## Recommendation

Don't build a right rail. The right column changes with the view and the selection, and the existing behaviour (picking something opens the pane, ⌥⌘B toggles it) already covers what a strip would do, without costing the centre any width. Revisit if the right column gains something that is useful in every view, such as a persistent Godot app pane or a notifications list: that would give a strip a stable set of items, as the left rail has.
