# QA and design audit: findings

App frontend, branch rust-rewrite, 2026-11-30. Chromium with the mocked backend (real yard-day fixtures). Every screen at 820, 1024, 1280, 1440 and 1920 px, dark and light.

Checklists: DESIGN.md (lint clean), the user's 20 visual and 20 motion rules, the parts of taste-skill that fit an app, and unslop's signs list.

Evidence: `design/qa/shots/`, `design/qa/raw/`. Tests: `app/tests/qa` (run `cd app && npx playwright test -c tests/qa`); known failures are marked `test.fail()` with the id below.

Severity: **High** = broken or blocking, or can change the project unexpectedly. **Medium** = visible inconsistency or broken rule. **Low** = polish.

| ID | Sev | Screen | What's wrong | Evidence | Expected (rule) | Suggested fix |
|---|---|---|---|---|---|---|
| QA-001 | High | Whiteboard | At 820 px the header can't wrap or shrink; `.app` is 853 px wide and fitting centres tiles off-screen. | shots/whiteboard-820-dark.png, shots/wf-wb-header-820.png | Nothing past the screen | Let `.wb-head` wrap / `min-width:0`; under ~1000 px fold filters into one "View" menu; hide "Watching only" and counts first. |
| QA-011 | High | Whiteboard | Tab to an off-view tile scrolls the `overflow:hidden` canvas; board slides under zoom bar/minimap, pan model desyncs. | shots/wf-wb-tab-offscreen.png | Keyboard-first | `overflow: clip` or reset scroll; on `focusin` pan to the tile. |
| QA-034 | High | Review / toast | Undo right after Accept calls `revert_change`; toast says "Reverted", change never returns to "Waiting for you". | shots/state-toasts-stack.png | DESIGN Voice: Undo vs Revert | Re-stage within the Undo window, otherwise label it Revert. |
| QA-003 | Medium | Whiteboard | Pan has no limit; long drag / scroll burst / minimap drag empties the view. | shots/wf-wb-pan-away.png, shots/wf-wb-minimap-drag.png | Rubber band past bounds | Clamp so ~one tile stays visible; ease back. |
| QA-002 | Medium | Whiteboard | Zoom bar and minimap cover tiles and their buttons; fit ignores them. | shots/whiteboard-820-dark.png, shots/whiteboard-focus-1024-dark.png | Nothing interactive hidden | Reserve their space when fitting, or dock the minimap. |
| QA-008 | Medium | Whiteboard | Focus centres once; after resize the tile slides under the focus sheet. | shots/wf-wb-focus-resize-1024.png | Keep subject in view | Re-centre on resize while focused. |
| QA-010 | Medium | Whiteboard | Focus sheet stays open on a tile hidden by the tool filter. | shots/wf-wb-focus-filtered.png | Coherent state | Close focus or show that tool. |
| QA-007 | Medium | Chat | Failed chat load shows the new-chat greeting plus raw "No chat 2026…"; sidebar still says "3 turns". | shots/palette-1024-dark.png, shots/wf-chat-load-error.png | Errors say what failed | "Couldn't open this chat" + Retry. |
| QA-036 | Medium | Error states | Toast and inline text print raw CLI errors (twice in Chat); failed chat list says "No chats yet". | shots/state-err-chats.png | No CLI text in main UI | Plain line + Details; empty state only when truly empty. |
| QA-037 | Medium | New chat | Idea chips truncate into duplicates ("Write the brief…" ×3); tool glyph letter has font-size 0. | shots/chat-new-1280-light.png | Ideas readable; glyph letter | Drop shared prefix / fewer chips narrow; keep glyph letter. |
| QA-028 | Medium | Wizard | Tab escapes the dialog to the start screen behind (regression). | workflows.spec APP-13 | Dialog focus trap | `inert` background or trap focus. |
| QA-035 | Medium | Toasts | Bottom-right over inspector Accept/Discard; stack animates 400 ms. | shots/state-toasts-stack.png | Toast placement vs DESIGN; motion ≤ 200 ms | Avoid covering the inspector footer; durations from motion tokens. |
| QA-033 | Medium | Review / DESIGN.md | Keymap uses ↑/↓ ⌘↵ ⌘⌫ ⌘Z but DESIGN.md and toast hint still say J/K/A/D/Z. | shots/state-toasts-stack.png | One source of truth | Hints from keymap; update DESIGN.md. |
| QA-039 | Medium | Settings → Agent | "Claude Code" listed twice; "Used for this project" beside a primary "Connect"; three button styles. | shots/settings-820-dark.png | One primary per region | One row for the current agent; "Use" on others. |
| QA-049 | Medium | Files | At 820–1024 px the status bar overprints; breadcrumb cut; editor ~320 px. | shots/files-open-1024-dark-statusbar.png | No spill/clip | Ellipsis status items; fold outline below ~1100 px. |
| QA-023 | Medium | Assets / Add-ons / Files / Whiteboard | Filter controls are 22/24/26/28 px chips and segmented controls in different styles. | shots/assets-1280-dark.png, shots/addons-1024-light.png, shots/files-1440-dark.png, shots/whiteboard-1440-dark.png | One system | One 24 px chip component; segmented only for exclusive choices. |
| QA-029 | Medium | Timeline, Add-ons | Grey meta text on selected/hovered rows 3.98–4.37:1; add-on detail 4.0:1. | raw/timeline-inspect-dark.json, raw/addons-dark.json | AA 4.5:1 | AA-safe muted colour on selection. |
| QA-030 | Low | Light theme | Green "On" 4.02:1, brass sidebar count 4.29:1, green "+" 3.75/4.29:1. | raw/addons-light.json, raw/whiteboard-light.json | `-text` status colours | Use the `-text` colours. |
| QA-046 | Low | New chat | Right pane shows only "Select a change to see it here" while ideas truncate. | shots/chat-new-1280-light.png | No empty pane | Fold the pane when empty. |
| QA-038 | Low | Sidebar | Chat meta cut mid-word ("3 t…"). | shots/whiteboard-1440-dark.png | Plain copy | Drop agent name when narrow. |
| QA-042 | Low | Whiteboard | "Watching only" filler pill; three live signals per tile; focus shows status twice. | shots/whiteboard-1440-dark.png | One status mark | Drop pill; one live signal. |
| QA-043 | Low | Whiteboard | Primary Accept on every done tile; minimap fills pending tiles solid brass. | shots/whiteboard-1440-dark.png | Primary once per region; brass not a fill | Secondary Accept; outlined minimap marks. |
| QA-013 | Low | Whiteboard | Leaving and returning re-fits the board, losing zoom/pan. | workflows.spec WB-13 | Keep the user's place | Persist the view. |
| QA-016 | Low | Whiteboard | Zoom buttons stay enabled at 200% / 25%. | WB-05 | Feedback | Disable at limits. |
| QA-018 | Low | Whiteboard focus | Scrubber at last frame still says "Replay · frame 2 of 2". | WB-18 | One meaning per control | End of scrubber = Last. |
| QA-027 | Low | Whiteboard focus | Scrubber hit area 16 px tall. | raw/whiteboard-focus-dark.json | 24 px targets | 24 px. |
| QA-022 | Low | Whiteboard | Tiles settle 700 ms, pulse 900 ms on every frame. | consistency.spec | Motion ≤ 200 ms | 200 ms; pulse only live tiles. |
| QA-024 | Low | Whiteboard, shortcuts sheet | "Diff" used as button text and group name. | shots/whiteboard-1440-dark.png | Voice: never "diff" | "Show changes". |
| QA-009 | Low | Whiteboard | Intermittent: opening focus re-fits the board. | WB-09 | Stable view | Don't re-fit on first frame of focus. |
| QA-047 | Low | Whiteboard (empty) | 40 px boxed icon on dotted background. | shots/whiteboard-empty-1440-dark.png | Empty states use 16 px icon | 16 px icon. |
| QA-040 | Low | Project menu | Item text starts at 49 / 43 / 45 px. | shots/project-menu-1024-dark.png | Equal edges | One icon box size. |
| QA-041 | Low | Assets | At 1280 with preview open, Refresh wraps alone. | shots/assets-1280-dark.png | Grouping | Move Refresh into header. |
| QA-025 | Low | Assets, Files | No 44 px view header (others have one). | consistency.spec | DESIGN Layout | Add the header. |
| QA-021 | Low | Add-ons, Chat | Weight 600 / 700 used. | consistency.spec | Weights 400/500 | Use 500. |
| QA-026 | Low | Top bar | Play menu caret 20×28 px. | layout.spec | 24 px targets | 24 px wide. |
| QA-045 | Low | Settings → Appearance | "Violet" accent swatch; 20 px swatches. | shots/settings-1440-dark.png | Brass is the one accent | Drop Violet; 24 px swatches. |
| QA-031 | Low | Assets preview | Intermittent Svelte `derived_inert` warning. | raw/assets-preview-dark.json | Quiet console | Fix stale read on close. |
| QA-048 | Low | Sidebar, chat text | Off-grid spacing 9, 11, 8.4, 18.2 px. | raw/* | 4 px base | 8 or 12 px. |
| QA-044 | Low | DESIGN.md | No Whiteboard section; `code-md` token is 11.5 px despite the no-11.5 rule. | DESIGN.md | One source of truth | Add section; resolve the 11.5 px rule. |

Passes: visible focus on every sampled Tab stop; reduced motion ≤ 1 ms; ⌘1–6 from every view; digits stay in the composer; pane limits keep centre ≥ 480 px; sidebar toggle mid-animation stable; rapid Accept decides once; 1351 assets scroll to the end; Esc on palette over focus closes only the palette; theme switch keeps state; no other screen overflows; no uncaught page errors.

Not covered: real WebKit webview, native menus, real trackpad pinch, real `asset://` thumbnails, Team (screen not built at audit time).
