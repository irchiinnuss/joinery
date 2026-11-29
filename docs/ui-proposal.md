# Journeyman UI/UX proposal: make review the centre of the sidebar

Status: proposal (2026-11-28). P2 accepted for implementation; P1, P3 and P4 are exploratory; P5/P7 remains undecided.

## User feedback

- **P1 — Explore.** Keep Journeyman from becoming another dense review surface. Combine the change card with the bottom Review panel instead of duplicating Accept/Discard and file controls in chat.
- **P2 — Keep.** Implement the adaptive unified/split diff.
- **P3 — Explore.** Try state-grouped sessions as a review queue.
- **P4 — Explore.** Try the context ring, with an honest unreported state.
- **P5 / P7 — Undecided.** Do not change the command-palette or keyboard-verb direction yet.

## Summary

Joinery already has the unusual part right: a change is a transaction — staged, checked, shown, then accepted or rejected by the user. The interface does not yet make that the *story* of a turn. This proposal borrows patterns from contemporary creative and agent tools — including Linear's calm chrome and keyboard grammar — so that the user can see what is pending, decide change by change, and understand what the agent spent.

The theme is **review, not chat**. The transcript stays, but the change card and the Review tab become the primary surface after work lands.

## Context

- The profiled Yard Day sessions produced 129 changes, 396 agent turns and 94 submits. Most turns ended in an accept/reject decision, so the decision surface deserves as much care as the composer.
- Recent harness work added a check-progress line with a working **Stop** link and a quiet "About X tokens this turn" line (`sidebar_change_card.gd`, `journeyman_dock.gd`, `chat_history.gd`). Those are the seeds for the patterns below.
- Joinery has dark and light themes enforced by a visual suite (`tests/godot/visual_sidebar_test.gd`, `tests/godot/run_visual_suite.py`), so any new state must be checked in both.

## References

| Source | What is useful |
|---|---|
| [Ingot: an AI IDE where you review every edit](https://dev.to/ingotide/no-more-vs-code-introducing-ingot-the-ai-ide-where-you-review-every-edit-kch) | Hunk-by-hunk accept/reject kept in sync between chat and editor; Before/After review tab; per-file status pills; keyboard review; threads by state; a context ring for model usage |
| [AX Patterns: draft mode and review](https://axpatterns.design/patterns/draft-mode) | "Draft · 3 to review · nothing is changed yet"; past-tense result; name each change; focus moves to the next change; never colour alone |
| [UX Patterns Guide: change review](https://uxpatternsguide.com/compare/change-review-vs-review-before-submit-vs-approval-workflow-vs-review-queue/) | Distinguishes change review from approval workflow and a review queue; accessibility names must include the affected scope |
| [goodui diff view](https://goodui.dev/components/ai/diff-view) | Unified in a narrow sidebar, split on a wide screen; changed-character highlights; labelled "Change n"; reduced motion |
| [Iris: ChangeApproval](https://irisui.dev/components/change-approval), [Satin: reviewable changes](https://uisatin.dev/ai-patterns/agent-changes-review) | One change at a time, old value struck through and new one shown; "Apply N changes" when some are left out; status pill per outcome |
| [Candor: approvals inbox](https://candor.themethodic.com/screens/approvals-inbox) | List-and-detail and "needs you / waiting / decided" columns; a control that cannot be used says why; a decision tied to the exact change |
| [Mobbin: Deel pending-items review](https://mobbin.com/explore/screens/c3ce92d8-4112-4fda-b4d7-595882028c86), [Remote: approving a request](https://mobbin.com/explore/flows/75fd654c-f131-4bc7-ad7b-ca17261177f2), [Front: marking as reviewed](https://mobbin.com/explore/flows/e5eac210-0bd4-40bf-bbb6-a7d0bb186c3f) | Filters over pending items; an explicit approve flow; a confirmation when marking something reviewed |
| [Dribbble: AI coding workspace](https://designgallery.fourangled.com/design/ai-powered-coding-platform-ide-interface-thmai), [AI sidebar designs](https://dribbble.com/search/ai-sidebar-design), [ChatGPT redesign with folders](https://dribbble.com/shots/24044559-AI-Chatbot-Interface-Chatgpt-Redesign) | File tree + editor + chat in one dark shell; sidebar organisation; folders and a prompts library |
| [Awwwards: dark mode collection](https://www.awwwards.com/awwwards/collections/dark-mode), [UI design collection](https://www.awwwards.com/websites/ui-design), [Muzli on dark mode](https://muz.li/inspiration/dark-mode) | Dark-first tokens, restrained colour, tuned icons in both themes, WCAG contrast |
| [Linear: a calmer interface for a product in motion](https://linear.app/now/behind-the-latest-design-refresh) | "Don't compete for attention you haven't earned": dimmer navigation, compact tabs, fewer icons and softer borders; "structure should be felt, not seen" |
| [Linear: how we redesigned the UI (part II)](https://linear.app/now/how-we-redesigned-the-linear-ui) | Align labels/icons/buttons on a tiny sidebar surface; LCH-based tokens with base, accent and contrast; stress-test every view before rollout |
| [Interface Lineage: Linear, keyboard-first](https://interfacelineage.com/linear-keyboard-first-multiplayer), [Command-palette teardown](https://www.setproduct.com/blog/command-palette-ui-design-guide) | `Cmd-K` as the front door, two-key navigation grammar, `?` cheat sheet; nested sub-pages with breadcrumbs, Backspace goes back, Escape closes, shortcuts printed on rows |
| [Linear: Triage](https://linear.app/docs/triage), [Inbox](https://linear.app/docs/inbox) | Single-key verbs pinned over the item under review (Accept, Decline, Snooze); priority tab separates "needs you" from updates; `J`/`K` to move through a queue |

## Proposals

### P1 — Make the change card a review card

**Today:** a change card in the transcript carries steps, media and Accept/Discard; the Review tab has its own rail and summary. The two tell the story in different vocabularies.

**Borrow:** Ingot's per-file status pills and running tally; AX Patterns' draft wording and past-tense result; Iris/Satin's one-change-at-a-time footer.

**Propose:**
- One status line on the card: `Draft · 3 changes to review · nothing is written yet`, then `2 accepted · 1 rejected` after the decision. The word "Draft" is the promise the transaction already keeps.
- A small tally beside the Accept row (`3 files · +42 −7 · 2 pending`) using the change's existing diff, not a new computation.
- Per-item decisions in the Review tab with **Accept**, **Reject** and a **Skip/Next** control, plus a quiet `Accept all` / `Reject all` (never the primary button).
- Name each item in a few words ("Gate hinge: lower the handle", not "Change 2"), and carry that name into the button's accessible name.

**Where:** `godot_addon/joinery/sidebar_change_card.gd`, `godot_addon/joinery/review_panel.gd`, `godot_addon/joinery/review_rail.gd`, `godot_addon/joinery/review_summary.gd`.

**Accept when:** both themes capture cleanly; a keyboard-only pass can accept or reject each item and hears its name; the wording is identical in the chat and the Review tab.

### P2 — Diff that fits the column

**Today:** before/after media and a file list, with review surfaces that can get wide.

**Borrow:** goodui's unified/split switch and changed-character highlights; the accessibility rules for hidden +/− and labelled changes.

**Propose:** a unified diff inside the narrow sidebar, a split view on the wide Review tab, and a toggle between them. Changed characters inside a replaced line get a stronger tint; unchanged regions fold with a little context. Reduced motion swaps views instantly.

**Where:** the review media/summary scripts in `godot_addon/joinery/`.

**Accept when:** a change with a single moved character is visible without hunting; split view never pushes controls off-screen at 1280×720.

### P3 — Session list as a review queue

**Today:** chat sessions are listed by recency.

**Borrow:** Ingot's threads by state; Candor's "needs you / waiting / decided" grouping; Dribbble's folder idea.

**Propose:** group the session list by **Needs review**, **Working**, **Done**, **Stopped**, with a count on the group header. Keep recency inside a group. Folders can wait — grouping solves the actual problem first.

**Where:** `godot_addon/joinery/chat_sessions.gd`.

**Accept when:** a user with several pending changes can find the one that needs a decision without reading every title.

### P4 — Turn budget as a context ring

**Today:** a quiet "About X tokens this turn" line under the reply, plus header usage.

**Borrow:** Ingot's context ring split into system, rules, files, memories and conversation.

**Propose:** replace neither — put a small ring in the header showing the share of the model window used, segmented by what Joinery actually knows (instructions, project map, transcript, tool results). Keep the exact token line for people who want the number. Never imply precision the providers don't report.

**Where:** `godot_addon/joinery/sidebar_header.gd`, `godot_addon/joinery/chat_history.gd`.

**Accept when:** the ring reads correctly in both themes and with reduced motion; an unreported usage leaves an honest "not reported" state, not a fake fraction.

### P5 — Composer and stopped work

**Today:** target chips, slash commands, and now a check line with Stop.

**Borrow:** Ingot's chips for pasted lines, queue/edit/rerun and a mode pill; Candor's rule that a disabled control says why.

**Propose:**
- A **mode pill** for Read-only / Agent / Multi-step, mapped to the existing roles and step settings — not a new permission system.
- Prompt queue/edit/rerun for a running turn where the bridge supports it; otherwise a plain notice that it must wait.
- Keep the "Redirected by Joinery" and policy-refusal notices on the exact control that was blocked, with the reason in text.

**Where:** `godot_addon/joinery/sidebar_composer.gd`, `godot_addon/joinery/journeyman_dock.gd`, `godot_addon/joinery/slash_commands.gd`.

**Accept when:** a denied call never looks like a silent no-op; a queued prompt is visibly queued.

### P6 — Theme tokens, not decoration

**Today:** `ui_theme.gd` / `ui_theme_build.gd` with dark and light variants.

**Borrow:** Awwwards/Muzli and the 2026 trend reports: dark-first tokens, high contrast, icons tuned per theme, clear hierarchy as a baseline.

**Propose:** introduce named semantic tokens for the new states (`draft`, `pending`, `accepted`, `rejected`, `blocked`) instead of raw colours, and verify each token in both themes in the visual suite. No glass effects, blur or large decorative type in the dock.

**Accept when:** every new state has a text label as well as a colour, and passes the existing contrast expectations.

### P7 — Linear-inspired chrome, density and keyboard grammar

**Today:** the sidebar is present at the same visual weight as the change being reviewed; actions are mostly clicks, with some shortcuts; the Review tab and chat duplicate controls.

**Borrow:** Linear's 2026 refresh ("don't compete for attention you haven't earned", "structure should be felt, not seen"), its command palette as the front door, its two-key grammar with a searchable `?` cheat sheet, and Triage's single-key verbs pinned over the item under review.

**Propose:**
- **Quiet the chrome:** dim the session list and header relative to the active change card; compact the tab strip; remove unnecessary icon treatments and hairline separators. When a change is waiting, the review is the brightest thing in the dock.
- **A command palette (`Cmd/Ctrl-K`) scoped to the sidebar:** accept/reject the pending change, open Review, run checks, Stop the current check, change agent, reproduce an error. Results grouped by what is relevant now, with the shortcut printed on each row. A nested action (e.g. "Send back with a note") keeps a breadcrumb; `Backspace` walks back one level and `Esc` closes — back is never the same key as close.
- **Single-key review verbs while a change has focus:** `A` accept, `R` reject, `J`/`K` next/previous pending item, with `?` opening a searchable cheat sheet. Scope every binding to the sidebar so it cannot fire while the user types in the Godot editor or the composer. Print the key on the button rather than hiding it in a hover tooltip.
- **Priority split for notices:** errors and review requests that need the user are separated from ordinary progress lines, the way Linear's Inbox separates Priority from other updates. Snooze-like deferral is explicitly out of scope for a transaction — the decision stays pending.
- **Theme generation discipline:** semantic tokens built from base/accent/contrast rather than dozens of hand-picked colours; elevation by small lightness steps, not shadows. Do **not** copy Linear's faintest grey verbatim: its ~3.6:1 contrast is below WCAG AA for body text. Keep the high-contrast option honest.
- **Stress-test before rollout:** mirror Linear's method — run each Joinery view (chat, change card, Review tab, errors panel, sessions) through the visual suite in both themes before calling a state done.

**Where:** `godot_addon/joinery/journeyman_dock.gd`, `godot_addon/joinery/sidebar_composer.gd`, `godot_addon/joinery/slash_commands.gd`, `godot_addon/joinery/ui_theme.gd`, `tests/godot/visual_sidebar_test.gd`.

**Accept when:** a user can finish a review without moving the mouse; every shortcut is discoverable from `?` and from the button label; no binding fires outside the sidebar; both themes still pass contrast checks.

## Accessibility rules (non-negotiable)

- Accept and Reject are real buttons, at least 44 px, named after the change they act on.
- Focus moves to the next pending change after a decision; never back to the top.
- Status is text plus colour, never colour or strike-through alone.
- Announce "Draft ready, N changes to review" and the count as it falls.
- `Tab` reaches every decision; `Enter`/`Space` decide the focused change; reduced motion removes slides and count rolls.
- The command palette keeps focus in its input, tracks the active row for screen readers, never reorders groups between keystrokes, and uses a back gesture different from close.
- Shortcut hints must stay readable on the dark surface; a hint that disappears at low opacity is worse than no hint.
- Test at 1280×720, 1366×768 and 1920×1080 with both themes.

## What this proposal deliberately does not do

- No generative AI assets, image models or upscaling (Joinery Rule Zero).
- No new fonts, illustration style, liquid glass or progressive blur.
- No change to the transaction rules: staged work remains unwritten until the user accepts, and Reject never becomes an undo of a write that already happened.
- No new content created without the user asking; this document is a proposal only.

## Implementation phases and measurement

1. **P1 + P6** — status line, tally, per-item decisions, semantic tokens; run `tests/godot/run_widget_tests.py` and the visual suite in both themes.
2. **P2 + P4** — diff modes and context ring; add a capture with a one-character change and one with unreported usage.
3. **P3 + P5** — grouped sessions, mode pill, queued prompts; a keyboard-only walkthrough test.
4. **P7** — quiet the chrome, add the scoped command palette and review verbs, regenerate theme tokens; run the full view-by-view visual stress test in both themes.
5. **Measure** — compare the same review task before and after: time to accept/reject all pending items (mouse and keyboard separately), number of mis-clicks or wrong-item acceptances in a scripted test, share of decisions made without the mouse, and the visual suite's finding count. Do not claim a UX win from screenshots alone.

## Open questions

- Should a rejected item stay dimmed in the Review tab until the turn ends, or disappear immediately?
- Does the context ring need provider-specific segments, or is "used / left" enough for every agent?
- Should grouped sessions be configurable, or is the state grouping always on?
- Should the command palette be global in the editor or strictly scoped to the focused sidebar? Scoping avoids Godot shortcut collisions but makes it less discoverable.
- Which two-key chords are safe to claim without colliding with Godot's editor shortcuts?
- Do the review verbs need a short opt-out for users who work entirely with the mouse?

## Implementation status (2026-11-28)

P2 is implemented as chosen: `review_diff.gd` now switches between unified and
split by preview width, highlights replaced characters, folds unchanged context
while keeping two lines around a change, and keeps the full diff in Details.
P1 is implemented as a concise handoff: `sidebar_review_row.gd` shows a Draft
tally, a small preview and one **Review changes** action; the panel owns Details,
Ask for changes, variants and the decisions. P3 groups saved chats into Needs
review / Working / Done / Stopped / Other with counts, filters and search. P4
draws the ring's coloured segments only when a provider reports all four
category counts and they add up to the used context; otherwise it shows one
used/left arc and "not reported" rows. P5 and P7 are unchanged while undecided.

A split-layout rendering bug found during the second visual pass was fixed in
`review_diff.gd`: the split container now expands vertically so both readers
paint their text. The editor harness checks the readers have real height.

## Round-two feedback (2026-11-28)

The user selected **Keep for R1, R2, R3 and R4**: collapse the handoff to one
line, add diff density and visible line numbers, triage sessions from the list,
and make the ring's reported/unreported switch visible with exact counts on
demand. These are the next implementation set; a further design round follows.

## Second interactive round

`out/ui-proposals-round2/` takes those implementations as the baseline: each
left panel is a real visual-suite capture, each right panel is a new interactive
next pass. R1 collapses the handoff to one settled line, R2 adds diff density
and keyboard modes, R3 tries single-key queue triage, and R4 makes the ring's
reported/unreported switch visible with exact counts on demand. Run it with
`python3 -m http.server 4174 --directory out/ui-proposals-round2`; the 23
interaction checks in `test-interactions.mjs` cover every direction in both
themes and widths. Feedback is saved locally and copyable as before.

The four kept directions are now implemented: the handoff can settle to one line
for a small change, the diff has hunk-derived line numbers and a density toggle,
the Chats page has a scoped J/K/A/S triage strip with a text skip marker and
Undo, and the ring has a Details/Plain switch that never invents data. Two
visual-check issues found on the way were fixed: the collapsed handoff's title
now uses single-line ellipsis with a full-text tooltip (no clipped text), and
`chats_page.gd`'s group counts have explicit `int` types so Godot can compile
them.

A third interactive round (`out/ui-proposals-round3/`, port 4175) starts from
those implementations: T1 a header review chip, T2 decide each hunk in place,
T3 batch selection of sessions, T4 an optional forecast explicitly labelled an
estimate. All 22 interaction checks pass.

### Round-three feedback (2026-11-28)

The user chose **Drop for T3** (no batch triage) and **Keep for T1, T2 and T4**:
a header review chip, per-hunk accept/skip in the diff, and an optional forecast
explicitly labelled an estimate. T3 stays a prototype only. After these are
implemented, Joinery is relaunched for the user to inspect.

### Round-three implementation (2026-11-28)

T1 is implemented as a quiet `N to review ›` chip in the sidebar header
(`sidebar_header.gd`): it appears only for a pending change, focuses the Review
panel when pressed and settles to a past-tense outcome before leaving. No
decision control is duplicated there.

T2 is implemented in `review_diff.gd` and the new `review_hunk_bar.gd`: each
hunk can be marked Accepted, Skipped or Undecided with buttons or scoped H/S,
with a tally mirrored in the Review rail. Marks are advisory UI state — they
never write files or bypass the panel's Accept/Discard — and reset with a new
diff.

T4 is implemented in `usage_meter.gd`: `set_forecast()` shows a compact figure
under the ring with the full line in the tooltip and hover card, always labelled
as an estimate from the change's diff and explicitly not a provider count. The
dock computes it from the pending diff with a documented roughly-4-characters-
per-token rule. The meter's minimum width never grows, so the dock still fits
340 px.

T3 was not implemented: the user dropped batch triage. The gallery prototype
remains as a record only.
