# Journeyman UI/UX proposal: make review the centre of the sidebar

Status: proposal (2026-11-28). Not accepted. No code or assets were changed for this proposal.

## Summary

Joinery already has the unusual part right: a change is a transaction — staged, checked, shown, then accepted or rejected by the user. The interface does not yet make that the *story* of a turn. This proposal borrows patterns from contemporary creative and agent tools so that the user can see what is pending, decide change by change, and understand what the agent spent.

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

## Accessibility rules (non-negotiable)

- Accept and Reject are real buttons, at least 44 px, named after the change they act on.
- Focus moves to the next pending change after a decision; never back to the top.
- Status is text plus colour, never colour or strike-through alone.
- Announce "Draft ready, N changes to review" and the count as it falls.
- `Tab` reaches every decision; `Enter`/`Space` decide the focused change; reduced motion removes slides and count rolls.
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
4. **Measure** — compare the same review task before and after: time to accept/reject all pending items, number of mis-clicks or wrong-item acceptances in a scripted test, and the visual suite's finding count. Do not claim a UX win from screenshots alone.

## Open questions

- Should a rejected item stay dimmed in the Review tab until the turn ends, or disappear immediately?
- Does the context ring need provider-specific segments, or is "used / left" enough for every agent?
- Should grouped sessions be configurable, or is the state grouping always on?
