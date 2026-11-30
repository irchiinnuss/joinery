# Unslop applied: the Workshop direction across the app

Process: unslop by Damir Sokolovsky (CC BY 4.0), github.com/heydamir/unslop. Skill files re-read for this run: `skills/unslop/SKILL.md`, `references/signs.md`, `tokens.md`, `refs.md`, `effects.md` and `visuals.md`.

Date: 2026-11-30. Source of truth: `DESIGN.md` (the approved Workshop direction, merged with chat layout B, Review A, Timeline C, asset preview B, Sonner toasts and new chat C). The audit this answers is `design/unslop/audit.md`. DESIGN.md was not edited, and no token change was needed.

Rendered with `app/tests/e2e/unslop-shots.spec.ts` (`cd app && UNSLOP=1 UNSLOP_OUT=after-applied npx playwright test unslop-shots --workers=4`), at 1440×900 in dark and light, against the mocked backend. That is 20 screens in two themes, 40 pictures.

**Concurrent work.** Other sessions were editing the app during this run: the diff view, the Checks redesign, new chat C, and a new Joinery mark (two selection corners holding a butterfly key, `app/src/assets/logo/`, which replaced the dovetail). Every file was re-read before it was edited. Shared changes went into `theme.css` where possible.

## Direction (unchanged from the audit)

- **Product:** a desktop studio where one person makes a Godot game by asking Journeyman for changes. The changes are made in the real tools and come back to accept or discard.
- **Character:** patient, exact, hands-on.
- **World:** a joiner's bench: brass fittings, a marking gauge, pencil lines.
- **Moments:** the change card's after-image and the inspector's before/after. The user's own game art carries the colour.
- **Signature:** the scribe line, a 2px brass rule on the one change being decided.

## Per pass

### 1. Spacing

- Every off-grid gap, margin and padding the audit listed is gone: `gap: 5px` in the palette footer, the `3px` typing-dot gap and the `3px` notice nudge. The 6px gaps between rows and items became 8px: asset filters, the ideas line, swatches, the parts strip, the timeline breakdown, Checks lists, wizard radios and connect cards. Steps of 10px and 14px became 12px and 16px: the Checks stack, the timeline totals and the material viewer.
- The sidebar's "Chats" label now sits 20px below the New chat button and 4px above its rows (`Sidebar.svelte` `.sec-lbl`).
- Small items: the shortcut sheet rows are 28px (`ShortcutsSheet.svelte`), the top bar's back/forward gap is 8px (`SegNav.svelte`), the wizard tile inputs and close buttons sit on 8px insets, and the asset search icon pad is 28px.
- Kept on purpose: values DESIGN.md specifies (the inspector tab gap of 18px, the 14px change-card body, the 26px picker and the 30px send button), plus odd values that exactly centre an icon on a text line (`.ccard-t .st` 3px).

### 2. Color

- **Brass is the one accent.** `theme.css` gains the aliases `--brass` (→ `--color-accent`), `--brass-soft`, `--brass-line` and `--tint` (the focus and selection colour, brass by default). It is used for:
  - focus rings (`:focus-visible`, inputs, the find bar, the pane handle, the before/after knob, the API key form and the toast buttons);
  - text selection;
  - the inspector tab underline (`Inspector.svelte` `.ink`);
  - the selection chip: the composer's selected-change chip (`Composer.svelte` `.ctx.sel`) and every pressed `.chip`, such as the asset filters;
  - selection rings as one brass hairline, with no second ring (the asset card, the preview's parts strip, the wizard's starting-point card and the connect card);
  - the sidebar workspace mark.

  Pending stays the same brass, through `--pending` from the tokens.
- **Settings → Accent** now defaults to Brass (`prefs.svelte.ts`). Ink and the other swatches retint focus, selection and links only.
- **The warmed graphite ramp** comes straight from the regenerated tokens. No component hard-codes a surface any more: the model viewer's and model diff's `#3a3b40 → #1c1d21` studio is now a tone shift inside `--viewport`, and their HUD text uses `--on-viewport` / `--overlay` (`ModelViewer.svelte`, `ModelDiff.svelte`).
- **No neon selection edge.** The change card loses its accent border and 1px ring, and the scribe line marks it instead (see Details).
- **No repeated pending indicators.**
  - The chat header's "N to review" chip is removed (`ChatView.svelte`), along with its `.pend-chip` rule.
  - The sidebar row no longer shows a pending ring next to its badge (`Sidebar.svelte`). It shows the provider mark or the making ring, and the count badge stays.
  - The loading toast spins in `--making` grey, not pending brass (`Toasts.svelte`).

  Per region there is now one count or one ring: the Review tab count, the sidebar badge and the change's own status ring.

### 3. Icons

- `icons.ts`: the jagged polygon `settings`/`cog` gear is replaced with Lucide's gear, drawn on its 24 grid and scaled to 16 with the stroke held at 1.5. The `sparkle` used for info notices is removed and replaced with Lucide's `info` (`ChatView.svelte` notices and `ToastIcon.svelte`, which drew its own).
- Generic icons no longer stand in for a missing picture:
  - asset cards (`ItemThumb.svelte`, `Thumb.svelte`);
  - the change card's glyph cluster or file icon (`ChangeCard.svelte`), where the plain well is still the click target to preview the first file;
  - the projects list's viewport icon (`ProjectsScreen.svelte`).

### 4. Copy

- Trailing periods are removed from single-line hints and empty-state lines in about 35 places. Examples:
  - "No chats yet", "Nothing to note", "No projects match", "No tools are turned on for this project";
  - the preview pane, image, audio and diff messages;
  - the asset and timeline empty lines, the settings hints, the Remote lines, the wizard tooltips and "Select a project first".

  Multi-sentence text keeps its periods.
- The palette placeholder "Type a command or search…" is now "Search" (`Palette.svelte`).
- The wizard's default name "New Game Project" is now "New game", with the folder `new-game` (`wizard-state.svelte.ts`). "Picked for Blank." lost its period.
- **"Recipe" is out of primary UI.** The preview's parts strip says "Tool steps" (`assetItems.ts`), and Settings → Troubleshooting says "Check assets can be rebuilt" in place of "Verify recipes". "Recipe" stays only in Details, next to the plain explanation.
- The timeline's "not played" is quiet muted text, not a pill (`TimelineRow.svelte` `.np`).

### 5. Type

- **One scale: 11/12/13/14/15/20.**
  - 12.5px is now 13 (buttons, tabs, menus, steps, segments).
  - 11.5px is now 12 (tags, captions, labels, the thumbnail label, the palette group and footer). The exception is mono text, which stays at `code-md` 11.5px.
  - 13.5px is now 14 (messages, the composer). 10 and 10.5px are now 11. The 18px pairing code is now 20.
- **Weights 400 and 500.** All 32 uses of 600 and 700 are now 500: the view titles, the workspace name, the menu label, the tab count, the badge, avatars, the asked-quote, the wizard and connect titles and the Review header. The one exception is the 9px tool-glyph letters, which are 600 per the `glyph` token, and they lost their 700.
- **No negative tracking below 16px.** It is removed from the glyphs, the 15px and 20px titles and the timeline totals. The wizard's tracked uppercase "2D/3D/UI" sketch label is gone.
- The chat time is tabular, and the wizard step count is `.num`.

### 6. Layout

- **Connect** now sits at the window's optical centre instead of 10vh from the top over an empty lower half (`ConnectScreen.svelte`). Projects on first run already centred, and the projects list stays top-aligned, as a list should.
- The wizard header drops the step dots that repeated "Step 1 of 3".
- The toast stays bottom right, as `toasts.spec.ts` expects (the Sonner pick). DESIGN.md's Toast line says bottom centre: see Not done.
- Settings stays in its 720px reading column. It is a form, and DESIGN.md sets the reading width.

### 7. Details

- **The scribe line** is a shared `theme.css` `.scribe`. It is a 2px brass left rule that follows the item's own corner and draws down over 200ms with transform only. It is on the selected change card (`ChangeCard.svelte`) and the selected Review row (`ReviewRow.svelte`), and nowhere else. One item carries it at a time.
- **The workspace tile is the Joinery mark** in brass (`Sidebar.svelte`, using the other session's `JoineryMark.svelte`; brass `#E6B66B` on dark and bench brass `#8A5F22` on light, per `design/logo/guidelines.html`). The task asked for the dovetail, but the user has since approved the new mark, which replaced it.
- **Hover rules:** hovers are colour or surface steps only. The New chat button's accent-tinted border on hover is now a surface step.
- **Placeholder rules:** a missing picture is a plain `surface-sunk` well with no text or icon in it. This applies to the change card, asset cards, the wizard's starting points and the parts strip.
- **Contrast fixes** found by the suite: muted request text on a hovered Review row steps up to `--text-2`; calendar day numbers on ink-heavy cells use `--text-2` or `--text`; the preview's history hover is a colour change, so muted times keep 4.5:1.

### 8. Visuals

- No generated images and no paid generation. The only visuals are real product content: model renders, captures and the user's textures, plus the real Joinery mark from the logo kit.
- Decorative fallbacks were removed rather than replaced (see Icons and Details). The new chat's ASCII saw stays: DESIGN.md's New chat section approves it as decoration that pauses when hidden and is still under reduced motion.

### 9. Motion

- **No 1.03 zoom.** The asset thumbnail zoom is gone (`AssetsView.svelte`), and so is the Review row picture zoom (`ReviewRow.svelte`), which now gets a border step instead.
- **Progress is animated by transform.**
  - `theme.css` `.progress > i` is `scaleX(var(--p))` with a left origin.
  - The wizard's create progress uses `--p` the same way (`NewProjectWizard.svelte`).
  - The inspector tab underline is a 1px rule moved by `translateX() scaleX()`, with no width tween.
  - The wizard step dots, which tweened `width`, are removed.

## Checklist (SKILL.md)

| Item | Status |
|---|---|
| The direction is written and every pass follows it | Pass |
| Every spacing value is on the 4px scale and equal things have equal sizes | Pass, with DESIGN.md-specified exceptions (18px tab gap, 14px card body, 26px picker, 30px send button) |
| Icons, labels and numbers each sit in one aligned column | Pass |
| One tinted neutral ramp, three text roles, one accent with enough contrast | Pass: contrast.spec passes in both themes |
| No hue gradients, gradient text, glows, coloured shadows or colour blobs | Pass: the remaining gradients are a neutral studio inside `--viewport`, checkerboards, masks and the skeleton sheen |
| No emoji left in the interface | Pass |
| One icon set at one size and stroke | Pass: 16/14px, 1.5 stroke, Lucide shapes. Tool glyphs are brand tiles, by design |
| Type chosen for the character, weights 400–600, no uppercase tracked labels, no italic, no negative tracking on small text | Pass: 400/500, 600 only in 9px glyphs. Italic remains only for code comments in syntax colouring |
| Right to left | Not applicable (English only) |
| No exclamation marks, no trailing periods on short strings, no greeting headline, no unverified claims | Pass: "Hello!" is DESIGN.md's approved greeting |
| Numbers in one format with tabular figures | Pass |
| Nested radii add up | Pass |
| Table row states read apart (header, value, selection, focus) | Pass: the selected row is a surface step plus the scribe line, and focus is a brass ring |
| Buttons share the control radius | Pass |
| A hero has a real visual or a product preview, never a labelled placeholder | Pass: plain wells, with no labelled sketches |
| The first screen is composed as a whole with no dead empty band | Pass: connect is centred. Settings keeps its reading column |
| No looping or bouncy motion, one easing curve, no animated layout properties | Pass: live work loops only (spinners, the busy dot), plus the approved ASCII saw |
| Template check | Pass: the brass mark, the scribe line, brass selections and the tool glyphs make the shell this product's own |

## Before and after

Before: `design/unslop/shots/`. After: `design/unslop/after-applied/`. Each name is `<screen>-dark.png` and `<screen>-light.png`.

| Screen | Before | After |
|---|---|---|
| Chat (document style) | shots/chat-b-* | after-applied/chat-b-* |
| New chat | shots/chat-empty-* | after-applied/chat-empty-* |
| Review list | shots/review-* | after-applied/review-* |
| Review, nothing waiting | shots/review-empty-* | after-applied/review-empty-* |
| Assets items | shots/assets-* | after-applied/assets-* |
| Assets, empty | shots/assets-empty-* | after-applied/assets-empty-* |
| Preview pane | shots/preview-* | after-applied/preview-* |
| Timeline | shots/timeline-* | after-applied/timeline-* |
| Timeline, empty | shots/timeline-empty-* | after-applied/timeline-empty-* |
| Settings | shots/settings-* | after-applied/settings-* |
| Palette | shots/palette-* | after-applied/palette-* |
| Shortcuts sheet | shots/shortcuts-* | after-applied/shortcuts-* |
| Project menu and top bar | shots/project-menu-* | after-applied/project-menu-* |
| Toast (new) | none | after-applied/toast-* |
| Connect | shots/connect-* | after-applied/connect-* |
| Projects | shots/projects-* | after-applied/projects-* |
| Projects, first run | shots/projects-empty-* | after-applied/projects-empty-* |
| Wizard steps 1–3 | shots/wizard-{1,2,3}-* | after-applied/wizard-{1,2,3}-* |

`shots/chat-a-*`, `shots/chat-c-*` and `shots/godot-*` have no after: those layouts were not picked, and the Godot pane is gone.

## Tests

All runs used a private-port copy of the Playwright config, which was deleted afterwards.

- `npx svelte-check`: 0 errors, 0 warnings.
- `npm run tokens:check`: tokens match DESIGN.md.
- `npx playwright test contrast tokens --workers=2`: 13 passed, in both themes.
- `npx playwright test perf --workers=1`: 5 passed.
- `npx playwright test --workers=4 --grep-invert "theme|perf"`: 247 passed, 7 failed, 77 skipped.
  - 3 are visual baselines left for the owner to update: `checks.spec` "looks right" and `open-menu.spec` in dark and light.
  - 4 come from other sessions' changes and are unrelated to these passes:
    - `motion.spec:41` expects the old card's `rise-in`, but Review rows use `rise`.
    - `views.spec:76` expects "waiting for you" with nothing pending.
    - `settings.spec:322` matches two "Back" buttons, because the top bar gained Back.
    - `review-pictures.spec:25` uses an accepted change, and Review rows show pictures only on pending rows.
  - `voice.spec:113` failed once with or without these edits and passed on the rerun.
- Tests updated for intended copy changes: "New game" and `new-game`, "Picked for First-person 3D", "Select a project first", "Tool steps", "Older entries are on the project's timeline", the settings hints without periods, the default accent "Brass", and the primary fill `rgb(31, 29, 26)` from the regenerated tokens.

## Not done, or for a decision

- **Toast position:** DESIGN.md says bottom centre, but the app and `toasts.spec.ts` use bottom right (the Sonner pick). At bottom right the toast covers the inspector's Accept and Discard for about 4s. Either DESIGN.md or the app should change.
- **The `code-md` token is 11.5px.** That breaks DESIGN.md's own "one scale" rule. Mono text was left at 11.5 to follow the token. If 12 is wanted, the token change belongs in DESIGN.md.
- **The calendar's selected day** keeps DESIGN.md's 1px `primary` ring, not brass, because DESIGN.md names it explicitly.
- **Syntax colours** in `TextViewer.svelte` and `TextDiff.svelte` are still hard-coded One Dark and One Light hues. They are content colouring, not chrome.
- **An out-of-sync asset** shows the pending ring on its card and in the inspector kicker. It is not "waiting for you", so a different mark may fit better. That needs a design call.
- Visual baselines were not updated, and the app was not built or launched.
