# 0098. The Joinery mark: selected key

Status: accepted (2026-11-30). Supersedes decision 1 of [0084](0084-joinery-icon.md).

## Context

The dovetail icon from 0084 read as a funnel or a download tray at a glance,
depended on two brass tones and its tile, and had no wordmark to pair with.
The desktop app (1.0) needed a mark that works in one colour, at 16 px in a
title bar, and beside the name. Three directions were drawn and tested
(`design/logo/`, brief in `design/logo/brief.md`); the user chose B, then its
iteration B4.

## Decision

1. **The mark.** Two selection corners, the first thing you do in Joinery, hold
   a butterfly key, the joint that keeps two boards together. The key is short
   with a wide waist and 15-degree flanks, laid on the open diagonal. Brass
   `#E6B66B` on a charcoal rounded square `#1F1D1A`; the light-on-dark artwork
   is thinned 2 % against irradiation. No text, no gradients.
2. **Two cuts.** `release/icon/joinery.svg` (1024 units) is the full drawing;
   `joinery-small.svg` redraws it on a 16-unit pixel grid for 16 and 32 px;
   `joinery-mono.svg` is the one-colour small cut for menu bars and trays.
   `release/icon/build_icons.py` makes every raster from these, as before.
3. **A drawn wordmark.** "Joinery" is drawn as outlines to match the mark
   (26-unit stems, flat terminals, a square tittle), with horizontal and stacked
   lockups. Masters, the platform icon sets, web icons and usage rules live in
   `design/logo/kit/` and `design/logo/guidelines.html`.
4. **Same places as 0084.** The editor's window, Dock and Windows icons, the boot
   splash (now on `#1F1D1A`, so only the mark shows) and the Project Manager's
   logo come from the same build, carried by godot_patches 0027. The desktop app
   and the phone remote use the same artwork.

Rule Zero holds: every file is hand-written SVG and its rasters; no generated
imagery, and nothing traced from existing marks.

## Consequences

- Release packages, the notifier and the editor show the new mark after a
  rebuild; `release/icon/icons.lock.json` records the new hashes.
- Screenshots in `docs/images/` that show the old icon are out of date until
  they are next retaken.
- A trademark search should be run before a public launch.
