# Joinery Remote (phone page): redesign audit

Checklists used:

- **unslop** by Damir Sokolovsky (CC BY 4.0), github.com/heydamir/unslop. Files read: `skills/unslop/SKILL.md` and `references/signs.md`, `tokens.md`, `refs.md`, `effects.md` and `visuals.md`.
- **taste-skill** by leonxlnx (MIT), github.com/leonxlnx/taste-skill. Files read: `skills/taste-skill/SKILL.md` and `references/motion.md`, `perf.md`, `gate.md`, `icons.md`, `copy-tells.md` and `cards.md`.

Neither skill was installed. Both were used only as checklists.

**Mode.** unslop in polish mode against the existing Workshop direction (`DESIGN.md`). The page already had a brand: the B4 brass-on-charcoal mark and DESIGN.md's tokens. So the direction comes from there and was not invented. From taste-skill only the parts that fit an app were used: tap size, the Tab walk and focus, reduced motion, no layout reads in move handlers, and no shift. Its landing-page rules (hero, sections, scenes, effects and copy for "what is sold") do not apply to an app shell.

**How it was checked.** Every screen was rendered by `tests/remote_ui` on emulated phones: iPhone 15, Pixel 7 and a 360 px Android, in light and dark, with and without reduced motion. The same suite checks names, 44 px targets, 4.5:1 contrast and sideways overflow on each screen. The before set is `design/remote/shots/before/` and the after set is `design/remote/shots/after/`.

## Direction (from DESIGN.md, unchanged)

- **Product:** a phone remote for Joinery. Follow Journeyman as it works on your Mac, answer it, and keep or drop its changes.
- **Character:** calm, exact, workshop-warm.
- **World:** a well-kept bench: graphite warmed toward wood, brass fittings.
- **Moments:** the change's after picture (the before/after compare) and the assets panel's real thumbnails and waveforms. These are the only places with rich colour, and the colour is the user's own game.
- **Signature:** the 2 px brass scribe line down the change being decided. It is used once, only on the waiting change card.

## Audit: the page before this redesign

| Sign (unslop `signs.md`) | Before | Where | Fix |
|---|---|---|---|
| Every element highlighted | **Present.** Brass carried the send button, primary buttons, the project avatar of a waiting project, the eyebrow, the toast, chips and the connecting dot. Several brass fills competed on one chat screen. | `app.css` `.button.primary`, `.round.send.ready`, `.toast.accent`, `.avatar.waiting` | Ink (`primary`) is now the one action colour: Send, Accept, Go and Pair. Brass marks only what is yours to decide: the scribe line, the "Waiting for you" words and dot, the pending dot and focus rings. |
| Too many sizes and weights | **Present.** 600 and 700 weights on titles, rows, pills, eyebrows and step labels, and nine font sizes. | `h1`…`h3`, `.row-title`, `.pill`, `.eyebrow`, `.how-n` | Weights 400 and 500 (600 kept only for `strong` inside Journeyman's prose). Five sizes: 13, 15, 16, 17 and 22 px. |
| Uppercase labels with wide tracking | **Present.** The change card's "WAITING FOR YOU" eyebrow: uppercase, 0.06em, 700. | `.eyebrow` | Sentence case at 500 in `status-pending-text`. |
| Off-system palette | **Present.** The phone used the old Godot sidebar palette (`ui_theme.gd`: #f7f6f3 / #202123, brass #875309), not DESIGN.md. | `:root` | DESIGN.md's Workshop tokens, light and dark, with three text roles. |
| Chat bubbles where DESIGN asks for document turns | **Present.** The user's text sat in a brass-tinted right-aligned bubble. | `.bubble` | Document style: the request is a quoted block (`ask`, 2 px `line-strong` rule) that opens its turn, with a hairline between turns. No bubbles or avatars. |
| Filler badges | **Present.** A tinted icon tile on every steps group, every drawer row and the empty states (a big folder or offline tile). | `.badge-icon` in steps and rows, `emptyState` | Steps use a plain 16 px glyph. Chat rows show the agent's glyph, which carries information. The empty states have no icon tile (DESIGN: a new chat is a greeting only). |
| Labelled placeholder | Not present | | |
| Emoji, sparkle for AI | Not present. The Claude agent glyph is an asterisk mark that names the provider, not an "AI" sparkle. | | |
| Gradients, glows, glass | Not present. The top bar's backdrop blur is a plain translucent bar, not glass with a highlight. Kept. | | |
| Arbitrary spacing | Minor. 5 px, 6 px and 10 px nudges in chips and rows. | `.chip`, `.notes li` | On the 4 px grid except 2 px nudges inside small controls, as unslop allows. Rows share one height in each list: drawer chats 52, assets 68, projects 56/64. |
| Trailing periods on labels | **Present.** "Paired.", "No projects to show." and "Nothing in this chat yet." | toasts, empty lines | Removed from labels and single lines. Kept in two-sentence text. |
| Exclamation marks, hype, greetings | Not present. The new chat greeting follows DESIGN ("Good evening", "Back to Harbour?", "Working late?"). There is no name and no exclamation mark. | | |
| Looping motion on things that are not live | **Present (minor).** The connection dot pulsed while offline, which is not live. | `.link.asleep .link-dot` | Pulses only while connecting. Offline is a steady red dot plus a reconnecting banner with a spinner, which is live work. |
| Bounce or overshoot | **Present.** `settle` scaled 0.8 → 1.04 → 1 on every decision line. | `@keyframes settle` | Removed. A confirm pulse (0.9 → 1.06 → 1, 420 ms) plays only when a change is accepted, per the user's motion rule 8 ("pulse to confirm success"). |
| Durations over 200 ms | **Present.** Sheets 240 ms, drawer 240 ms. | `.sheet`, `.drawer` | Entrances 200 ms, exits 160 ms, presses 120 ms (DESIGN.md motion tokens). |
| Template look | **Present (mild).** A clean grey shell where brass was everywhere and so meant nothing. | | Brass now means "yours to decide". The scribe line and the real after picture carry the identity. |

By weight: 1 high (off-system palette, with brass everywhere), 5 medium (weights and sizes, the uppercase eyebrow, bubbles, filler badges, durations) and 4 low.

## Fixes by pass (unslop order)

1. **Spacing.** 4 px grid throughout. Lists use one row height and a 2 px gap: drawer chats 52, assets 68. Section labels are 16 px above and 4 px below their list. The change card body sits on the scribe line with 16 px inset. The composer has 6 px padding inside a 24 px radius.
2. **Color.** DESIGN.md light and dark ramps. Ink is the single action colour (one primary per region). Brass appears only on the scribe line, the pending words, the pending dot and focus rings. Status colours were re-checked on their tints. `status-accepted-text` and `status-failed-text` in light were darkened (#1F6F3F, #B13A3A) because the DESIGN.md values reach only 4.21:1 and 4.38:1 on the `-soft` tints. The suite's contrast check caught this, and it is a proposed DESIGN.md token change (below).
3. **Icons.** One Lucide-style set at a 1.6 stroke, 16–22 px by role. New icons: assets (layers), search, compose, model, image, sound, material, scene and ask. Provider glyphs are simple marks (asterisk, code brackets, four-point star, square brackets), not brand logos. Icons take the text role colour.
4. **Copy.** Sentence case and no trailing periods on labels. Pairing says what pairing is for ("Then you can follow Journeyman, answer it and review changes from here"). The offline screen names the cause and what to try. The status line is short: "Live · editor open", "Connecting…" or "Offline". The banner gives the detail. Empty assets: "No assets yet" plus one line on where they come from.
5. **Type.** System UI font. DESIGN.md's Inter can't be fetched, and shipping it would add about 300 KB to a page that must load over Tailscale on a phone. Size and colour carry the hierarchy at 400/500. Mono only for paths, tool ops and the pairing code. Tabular numbers for counts, times and steps.
6. **Layout.** The chat is the main screen. Chats live in a left drawer and assets in a right panel, each following the finger. The composer is one rounded box with chips, text, model and Send/Stop. The project picker appears only when there is more than one project and none was remembered.
7. **Details.** Nested radii: composer 24 with 6 inside, chip 34 high and fully round, cards 12, the media inside the change card 10 with 12 padding, asset row 12 with 6 padding and an 8 px thumbnail. Focus is a 2 px brass outline with a 1 px offset. The before/after knob stretches 12% while held (motion rule 5).
8. **Visuals.** No decoration was added. The moments are real: the after render in the change card, and asset thumbnails (the image itself, a model's recipe render or the sound's real waveform drawn from the WAV). An asset with no picture is a plain sunk box with no icon, per DESIGN's "Don't fill a missing picture".
9. **Motion.** One ease-out curve for entrances and ease-in-out for exits. Panels follow the finger with no tween while held, rubber-band past open, and snap by velocity (≥0.35 px/ms) or position, continuing at the finger's speed and capped at 200 ms in and 160 ms out. Press is scale 0.97 (icon buttons 0.94) with no tween while held. The Send button pops to ready when there is text. Lists stagger 30 ms, capped at 12 rows. Under reduced motion every animation and transition is removed and panels jump.

## taste-skill items that fit an app

| Item | Result |
|---|---|
| Tap size 44 px, nothing under 8 px from another target | Checked on every screen by the suite (`targets(44)`). The context chip's remove button is 44 × 44 with negative margin. |
| Tab walk, visible focus ring, named controls | The suite checks that Tab starts at Chats then Assets, that every stop shows a 2 px ring and that every control has a name. Closed panels are `inert`, so they are out of the Tab order and hidden from screen readers. |
| Reduced motion rests and hides nothing | Checked: panels and sheets don't animate under reduced motion, and nothing waits on an animation to appear. |
| No layout reads in move handlers | **Found and fixed.** `Panels.paint` measured the panel's width on every pointer move. It now uses the width taken at the start of the drag. |
| Animate transform and opacity only, no shift | Panels, stage and scrim move by `transform` and `opacity`. Images keep their space: thumbnails are fixed 56 × 56 and the compare box is 4:3. |
| No loops that are not live | Only live states loop: the working dots, connecting, the spinner while reconnecting and the skeleton while loading. |
| Buttons say a verb and an object | "Ask about this", "Open the change", "Back to assets", "Try again", "New chat". |
| No violet anywhere | None. |

## Template check

If the product name were swapped out, the screen would still say Joinery. The brass scribe line on a change waiting for you, the before/after of the user's own texture, a sound's real waveform and a model's render, and the agent named in the composer all belong to this product.

## Proposed DESIGN.md changes (for the user)

- `status-accepted-text` light #27824B → #1F6F3F and `status-failed-text` light #C24444 → #B13A3A. On their `-soft` tints the current values are 4.21:1 and 4.38:1.
- A phone scale beside the desktop one: type 13/15/16/17/22 px and radii one step up, as `app.css` uses now. DESIGN.md's 11–15 px desktop scale is too small to read at arm's length.
- A composer radius of 24 px on the phone (14 px on desktop), for the rounded bottom composer the user asked for.

## Found by the check pass and fixed

- **A moved message replayed its entrance.** `reconcile` inserted new nodes in front of one that was leaving, so it moved every message after it, and a moved node restarts its CSS animation. Loading earlier messages made what you were reading jump by about 4 px. Now departing nodes are removed first, so kept nodes never move, and the `enter` class is dropped once its animation ends. Loading earlier messages now keeps the message you are reading in place instead of adding the change in height once.
- **Taps right after a swipe were lost.** The guard that stops a drag from also "clicking" the button under the finger lasted 400 ms. It now covers only the click a drag itself causes (under 100 ms).
- **Focus after "Ask about this".** The closing preview gave focus back to the asset row after the message box had taken it. Focus is now set in the tap, so a phone keyboard comes up, and again once the preview has closed.
- **The composer's focus.** The text area showed a square brass outline inside the round box. Now the box shows the focus: a brass edge plus the soft ring.
- **Flick speed on a busy phone.** Moves that arrive more than 100 ms apart used to read as no speed. Now the last two moves give the speed, unless the finger rested for more than 300 ms before lifting.
