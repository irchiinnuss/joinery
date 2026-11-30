# Team tab: unslop audit (polish mode)

Method: [unslop](https://github.com/heydamir/unslop) by Damir Sokolovsky ([@heydamir](https://x.com/heydamir)), CC BY 4.0. We read its SKILL.md and references/signs.md and followed them; we didn't install it.

- **Scope:** every Team screen, `design/collab/mock.html?v=a`, in dark and light.
- **Before:** `before/a-<screen>-<theme>.png`, 9 screens. This was the state before Journeyman resolved merges.
- **After:** `after/a-<screen>-<theme>.png`, 10 screens. The new one is `resolved`; `merge` now shows Journeyman working.

## Mode and direction

This is **light slop**. The design system (DESIGN.md, the Workshop direction) is already chosen and approved, so polish mode applies: fix only what the audit found, and keep the palette, type, layout and signature.

The direction is DESIGN.md's own:

- **Product:** a desktop studio where a team makes one Godot game by talking to an agent, and shares it over git.
- **Character:** calm, exact, a little warm.
- **World:** a workbench. Graphite warmed toward bench wood, with brass from the Joinery mark.
- **Moments:** the real pictures. The scene and model previews, and the before/after.
- **Signature:** the brass scribe line on the one thing being decided. Here it is the selected graph row, and a shared branch waiting for you gets the brass lane.

No sign from the surfaces and colour, icons, type or motion groups was found. There are no gradients, glows, emoji, uppercase labels, heavy weights or looping motion. The slop was in copy, spacing and repeated information.

## Signs found (before)

| # | Sign | Where | Fix |
|---|---|---|---|
| 1 | Duplicated count | ahead, behind, diverged: "2 to push" in the sync state, the count on the Push/Pull button, and the Team tab count | The state is now words ("Ahead of origin/main", "Behind origin/main"); the count stays on the button and the tab |
| 2 | Duplicated status | diverged: Push shown disabled beside "Pull first, then push" | Removed the disabled Push; the words say what to do |
| 3 | Redundant text | header: a "4 teammates" button repeats the teammates column; "main · 4 teammates" repeats the branch picker | Removed the button; the subtitle is "4 teammates · fetched 2 min ago" |
| 4 | Redundant text | sync bar "Fetched 2 min ago", repeated by the teammates kicker "From origin · fetched 2 min ago" | Kept once, in the header subtitle; the kicker is gone |
| 5 | Redundant text | graph rows: "You · main", "Mira · mira/beehive-remake", "Theo · theo/gate-swing · pushed 40 min ago" next to a branch tag and a time | Second lines name only the person, plus what is new ("merged from …", "changes yard.tscn") |
| 6 | Duplicated status | behind, diverged: inline "Same scene as yours" / "Same model as yours" in pending colour under a forecast that already says it | Kept as a 14px warn icon with the file in its tooltip |
| 7 | Filler | teammates footer: "Everything here comes from git … No accounts, no server." | Removed (it belongs in docs and the ADR) |
| 8 | Filler | lock list note: "Locks come from origin's file locking …" | Removed |
| 9 | Redundant row | teammates column: a "You" row repeating the sync bar's "2 not pushed" | Removed; the column is about other people |
| 10 | Duplicated status | teammates: brass branch tag plus "shared for review" text | Kept the tag only |
| 11 | Heavy box | forecast strip: 1px pending border plus pending tint | Tint only, no border; the offline strip is a plain line with a hairline under it |
| 12 | Heavy box | Journeyman suggestion: bordered card in a column of bordered cards | A sunk well with no border |
| 13 | Redundant text | review inspector: kicker "Shared for review · mira/beehive-remake" plus "Mira asks you to look · 3 changes · 12 min ago", both repeating the selected row | One kicker: "Shared for review by Mira · 12 min ago" |
| 14 | Redundant text | scene resolver: header "2 of 14 nodes need you · 6 settled", then the same numbers in the right column; the tree note "Changes only one of you made are taken as they are" repeats the right column | The right column is the only place for progress; the header subtitle and tree note are gone |
| 15 | Wordy copy | scene resolver: "Mix picks per property. Here: scale stays yours, position and rotation become Mira's." and the closing note "The merged scene is saved as plain .tscn text …" | "Scale yours, position and rotation Mira's"; the closing note is gone |
| 16 | Duplicated controls | asset chooser: Keep mine / Use Mira's inside each card and again in the footer | Cards are picked by clicking (primary ring); the actions are in the footer only |
| 17 | Redundant rows | asset chooser: identical "Made: Blender · tool-created", "Steps kept: Yes" and HUD "Orbit · Wire · 12.4k tris" on both cards | Removed; each card shows only what differs (author, change, time) |
| 18 | Wordy copy | lock hint: "Next time Joinery asks for the lock when Journeyman first opens it." | "Mira locked this file at 10:42, after you'd started" |
| 19 | Wordy copy | forecasts and offline: "Changes keep committing here; the list below is from the last fetch, 3 hours ago." | "Working offline. Accepted changes still commit here." The fetch age moved to the header |
| 20 | Off-grid spacing | right column padding 18px, kicker 2px, tags 7px, forecast 9px/10px, steps 10px, lock rows 5px, property cells 10px, teammates gap 2px/10px | All moved to the 4px scale: 16, 4, 8, 8/12, 12, 4, 12, 4/12 |
| 21 | Hard-coded colours | teammate avatars as raw hex | Tokens `avatar-teammate-a/b/c` proposed in `collab-a.DESIGN.md` (the mock keeps a fallback) |
| 22 | Inconsistent icon | "Not shared yet" dialog uses a cloud icon on a terminal command | Terminal icon |

## Passes (in skill order)

1. **Spacing.** Item 20. Inspector edges are now 16px everywhere, rows and lists sit on one rhythm, and steps and cells use 12px.
2. **Colour.** No change to the palette. Brass stays on the shared-for-review lane, the selection scribe line and the pending strip. The forecast lost its border (11), and avatars move to tokens (21).
3. **Icons.** All icons are Lucide, 16 and 14px, 1.5 stroke, in their text colour. The warn icon replaces repeated words (6), and the terminal icon replaces the cloud (22).
4. **Copy.** Items 1–10 and 13–19. Labels have no full stops. Status words are said once per region.
5. **Type.** Unchanged: Inter at 400/500, mono for paths and branches, tabular numbers.
6. **Layout.** Unchanged sections. The header lost its button, and the asset cards lost their buttons and duplicate rows.
7. **Details.** Lighter boxes (11, 12). The picked card uses the `primary` ring, and radii nest (cards 12, wells 8, controls 6).
8. **Visuals.** The moments are the real previews: before/after, and the Yours / Mira's / Result trios in the new Journeyman result. Nothing decorative was added.
9. **Motion.** None in the static mock. The spec keeps DESIGN.md's motion: only the "being made" spinner turns while Journeyman works.

## Checklist

- [x] The direction is written and every pass follows it (DESIGN.md Workshop, polish mode)
- [x] Every spacing value is on the 4px scale and equal things have equal sizes
- [x] Icons, labels and numbers each sit in one aligned column
- [x] One tinted neutral ramp, three text roles, one accent with enough contrast (DESIGN.md tokens, lint 0/0)
- [x] No hue gradients, gradient text, glows, coloured shadows or colour blobs (the pictures are content)
- [x] No emoji left in the interface
- [x] One icon set at one size and stroke (Lucide)
- [x] Weights 400 to 500 (600 only in tool glyphs), no uppercase tracked labels, no italic, no negative tracking on small text
- [x] RTL: not applicable (English UI)
- [x] No exclamation marks, no trailing periods on short strings, no greeting headline, no unverified claims
- [x] Numbers in one format with tabular figures
- [x] Nested radii add up
- [x] Row states read apart: hover, selected (surface step plus scribe line) and decided
- [x] Buttons share the control radius
- [x] Hero visual: not applicable (app screen); the moments are real previews
- [x] The first screen is composed as a whole (the feed fills the column; the right column carries the decision)
- [x] No looping or bouncy motion
- [x] Template check: brass lanes for "yours to decide", scene node tables, model previews and Journeyman's result read as this product only

## Left as suggestions, not changed

- The graph could fold old shared history behind "Earlier" after about 20 rows, as the Timeline does.
- The teammates column could show a 16px thumbnail of each teammate's latest asset when one exists. That would be a real moment, not decoration.
