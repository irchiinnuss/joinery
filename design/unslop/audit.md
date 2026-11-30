# Unslop audit: Joinery desktop app

Process: unslop by Damir Sokolovsky (CC BY 4.0), github.com/heydamir/unslop. Skill files read: `skills/unslop/SKILL.md`, `references/signs.md`, `references/tokens.md`, `references/refs.md`, `references/effects.md`, `references/visuals.md` (the visuals pass points to it).

Date: 2026-11-30. Rendered with `app/tests/e2e/unslop-shots.spec.ts` (`cd app && UNSLOP=1 npx playwright test unslop-shots --workers=4`), 1440×900, dark and light, against the mocked backend. The shots are in `design/unslop/shots/`.

Screens covered: chat in layouts A, B and C, the empty chat, review, the empty review, assets, the empty assets view, the preview pane, the Godot pane, timeline, the empty timeline, settings, the command palette, the shortcuts sheet (⌘/), the project menu, connect, projects, projects on first run, and wizard steps 1 to 3. That is 22 screens in two themes, 44 pictures.

**The app changed during the audit.** Other sessions were editing it at the same time. Between the first and the final render, Review became a list of rows instead of cards, the timeline gained a stats panel (an acceptance ring, counts, a "Changes over time" chart, and by-tool and by-area bars), and the top bar gained back/forward and Godot status controls. The final `shots/` and all `after-*/` sets were rendered together in one pass, so each before/after pair shows the same app. The findings below are checked against the final render.

**Godot pane:** it was captured in the first runs (`shots/godot-*.png`, `after-polish/godot-*.png`, `after-brass/godot-dark.png`). Partway through this task, concurrent work removed the docked Godot view and its `.vp-pill` bar from the app, and took the screen out of the shot spec. Those pictures show the app as it was before that change. There are no workshop "after" pictures of it.

## Severity

The skill defines no severity scale. Signs are listed with their fixes, and the mode decision depends on how many signs there are and how widely they spread. The **weight** column is my own ranking, added to help order the work: **H** changes how the whole product reads, **M** is visible on several screens, **L** is local or small.

## Summary

| Group (signs.md) | Signs in list | Present | Not present | Not applicable |
|---|---|---|---|---|
| Surfaces and color | 8 | 2 | 6 | 0 |
| Type | 6 | 3 | 3 | 0 |
| Icons | 5 | 1 | 4 | 0 |
| Spacing | 5 | 2 | 3 | 0 |
| Copy | 7 | 2 | 4 | 1 |
| Components | 9 | 1 | 7 | 1 |
| Landing pages and heroes | 9 | 0 | 0 | 9 |
| Visuals | 5 | 0 | 5 | 0 |
| Motion | 6 | 2 | 4 | 0 |
| Right to left | 13 | 0 | 0 | 13 |
| Template look | 4 | 3 | 0 | 1 |
| **Total** | **77** | **16** | **36** | **25** |

By weight: **1 H**, **6 M**, **9 L**.

The app has none of the classic tells. There are no hue gradients, gradient text, glows, blobs, glass, emoji, sparkles, hype words, exclamation marks, greeting headlines, uppercase nav labels or decorative loops. The surfaces are one neutral ramp with three text roles, there is one line-icon set, copy is sentence case, and everything is tokenised from DESIGN.md. What remains is mostly in type discipline and punctuation. The one big issue is the template look: a clean grey Inter shell whose real brand colour, the brass of the dovetail mark, never appears inside the app.

## Every sign, with location

### Surfaces and color

| Sign | Status | Where | Weight |
|---|---|---|---|
| Purple–blue / violet–pink gradients | Not present | | |
| Gradient text | Not present | | |
| Colored glows | Not present. The composer and input focus rings (`0 0 0 3px var(--accent-soft)`, Composer.svelte:154, theme.css:374) are neutral rings, not glows. | | |
| Radial washes / blobs behind content | Not present. ModelViewer.svelte:122 and MaterialViewer.svelte:104 use a radial gradient as a neutral studio backdrop inside the preview stage, a tone shift within one grey, which the skill allows. ModelViewer hard-codes `#3a3b40 → #1c1d21` instead of tokens. | | |
| Neon / high-contrast colored borders | **Present.** The selected card gets a full-strength `--accent` border plus a 1px ring. In dark that is a near-white 2px outline, the brightest edge on the screen, louder than the content it frames. | ChangeCard.svelte:85 (the chat's inline change card), review/ReviewCard.svelte:60, AssetsView.svelte:262 (asset grid), PreviewPane.svelte:186, wizard `.card[aria-checked]` NewProjectWizard.svelte:479. Screens: chat A/B/C, assets, wizard-1. The new Review list marks its selected row with a raised surface step, which is the right treatment. | M |
| Five near-identical text tints | Not present. Three text roles: `on-surface`, `-variant`, `-muted`. | | |
| Every element highlighted | **Present (pending).** One pending change is announced up to five times on one screen: the Review tab count "1", the header chip "1 to review", the sidebar chat row's amber ring and its "1" badge, the card's status ring and the inspector kicker ring. DESIGN.md's own rule is "Don't add badges, counts or labels that repeat what's already on screen". | SegNav (`.segnav .n`, theme.css:323), view header `pending-chip`, Sidebar.svelte:133 `.badge` plus the row status icon, ChangeCard status ring, Inspector kicker. Screens: chat A/B/C, Godot. | M |
| Glass cards with highlights | Not present | | |

### Type

| Sign | Status | Where | Weight |
|---|---|---|---|
| Headings at 800/900 | Not present. No 700+ outside the 9px tool-glyph letters. | | |
| Uppercase labels with wide tracking | **Present.** The blueprint sketches in the wizard are "2D", "3D" and "UI" set at 600 with `letter-spacing: .1em`, a tracked label standing in for a picture. | NewProjectWizard.svelte:482 `.sketch` (wizard-1). The pairing code in RemoteSection.svelte:383 (`.12em`) is a code readout, not a label, so it is fine. | L |
| Too many sizes and weights | **Present.** 12 font sizes in components: 10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 15, 18 and 20px. The halves (10.5/11.5/12.5/13.5) sit 0.5px from their neighbours and do not read as steps. Weight 600 is used in about 25 places (titles, card titles, the workspace name, group labels, the pane pill, the menu label, the tab count), so most screens carry 400, 500 and 600, with 700 in the glyphs. | DESIGN.md typography (title-xs 13.5, body-lg 13.5, label-md 12.5, caption 11.5) plus local `font-size` in components (55× 12px, 54× 12.5px, 30× 11.5px). 600: ChangeCard.svelte:98, Inspector.svelte:187, theme.css:307/323/356/380, Sidebar.svelte:115, ReviewView.svelte:53/66, AssetsView.svelte:242, SettingsView.svelte:484, GodotPane.svelte:42/46, PreviewPane.svelte:197, ShortcutsSheet.svelte:36, NewProjectWizard.svelte:456/482/483/498, ChatView.svelte:189. All screens. | M |
| Mixed number formats | Not present. Relative times, file counts and 7-character ids are consistent. | | |
| Negative letter spacing on small text | **Present.** −.01em on a 15px wizard title, −.02em on 9px glyph letters, −.015em on the 20px titles. The skill allows negative tracking only from 40px. | NewProjectWizard.svelte:456, theme.css:170 `.tool-glyph` (every screen with a tool glyph), ReviewView.svelte:53, ConnectScreen.svelte:206, ProjectsScreen.svelte:199. DESIGN.md `title-lg` and `glyph` carry it as tokens. | L |
| Italic for emphasis | Not present. The only italic is code comments in TextViewer.svelte:15, a syntax-colouring convention. | | |

### Icons

| Sign | Status | Where | Weight |
|---|---|---|---|
| Emoji as icons or decoration | Not present | | |
| Emoji inside pills and counts | Not present | | |
| Icons in many sizes and colors | **Present, by design.** Tool glyphs are letter tiles in eight hues (Blender orange, SuperCollider green, Godot and Krita blue, Material Maker violet, Surge red and others). They stack in the composer's "Tools: auto" picker, and on a change card with no render they fill the thumbnail as a cluster of large coloured tiles. DESIGN.md chooses this on purpose ("tool-coloured identity only where a tool is named"), and the skill itself suggests a coloured status dot for categories. Kept as brand. Flagged because the large glyph cluster used as a thumbnail fallback is where it starts to read as decoration. | theme.css:168 `.tool-glyph`, ToolGlyph.svelte, ChangeCard.svelte:54 (glyph fallback thumbnail), Composer picker. Screens: chat, review, assets, Godot. | L |
| Icons nudged off the column | Not present. The sidebar provider icons, palette icons and settings agent tiles sit in one column. | | |
| Sparkle for AI | Not present. The orange asterisk on the Claude Code rows is Anthropic's real product mark, a provider logo rather than an "AI" sparkle. | | |

### Spacing

| Sign | Status | Where | Weight |
|---|---|---|---|
| Arbitrary values | **Present (minor).** `gap: 5px`, `margin-top: 3px` and `gap: 3px` nudges. | theme.css:221 and ReviewView.svelte:55 (the key legend under "2 waiting for you"), ChangeCard.svelte:99, ChatView.svelte:169–170. | L |
| Rows with different heights / gaps | Not present. Sidebar, timeline, palette and settings rows are uniform. | | |
| Groups closer to neighbours than own items | Not present | | |
| Uneven padding in sibling cards | Not present | | |
| Big empty gap above, cramped below | **Present.** Connect and projects sit as a narrow column at the top of a 900px window, with the bottom half empty. Projects on first run centres a single line, "Make your first game", in muted grey in an empty window. The settings column also floats in the middle of a wide view with a large empty right side. | start/ConnectScreen.svelte, start/ProjectsScreen.svelte (connect, projects, projects-empty), SettingsView.svelte (settings). | L |

### Copy

| Sign | Status | Where | Weight |
|---|---|---|---|
| Greeting headlines | Not present | | |
| Exclamation marks | Not present | | |
| Changes without reference | Not applicable (no metrics shown) | | |
| Wordy placeholders | **Present (light).** "Type a command or search…" in the palette. The composer prompts ("Reply to Journeyman…", "What should Journeyman make or change?") are useful instructions and can stay. | Palette.svelte:63 (palette). | L |
| Hype words | Not present | | |
| Trailing periods on labels | **Present.** At least 20 single-line hints and empty-state lines end in a full stop, against both the skill and DESIGN.md's own punctuation rule. The palette group label "Go to …" carries an ellipsis although it opens no dialog. The wizard's default name "New Game Project" is Title Case. | Sidebar.svelte:91 "No chats yet.", Inspector.svelte:115/124, empty states "Pick a change to see it here." and "Ask Journeyman for the next thing.", PreviewPane.svelte:97/109/144, ImageViewer.svelte:55, ProjectsScreen.svelte:162, Composer.svelte:111, TimelineView.svelte:31, AssetsView.svelte:181, ApiKeyForm.svelte:118, settings/ProjectSection.svelte:165/183, settings/RemoteSection.svelte:355/373, wizard "Picked for Blank.", palette "Go to …", wizard name field. Screens: chat-empty, review-empty, assets-empty, timeline-empty, palette, wizard-1/2, settings. | M |
| Fake-looking data | Not present. The fixtures are real CLI output. | | |

### Components

| Sign | Status | Where | Weight |
|---|---|---|---|
| Glowing pills for counts / status | **Present (pills, not glowing).** A "not played" pill repeats on 9 of the first 11 timeline rows, a per-row fact styled as a badge. The connect screen's "Recommended" is one quiet text badge, which the skill allows. | TimelineView.svelte (timeline). | L |
| PRO / New / Beta badges | Not present | | |
| Everything a full pill | Not present. The radius follows size (4/6/8/10/12/14). | | |
| Rainbow / glowing chart bars | Not present. The timeline's by-tool and by-area bars are thin, single-series and neutral ink. | | |
| Charts in shades of the accent | Not present. "Changes over time" is one green series (Accepted) over a dashed grey one (Decided). | | |
| Sparklines on stat cards | Not present. The timeline stats (Accepted 43, Discarded 13, Reverted 0, Files changed 767, Assets made 3) are plain numbers. | | |
| Equal cards side by side | Not applicable. The asset grid and the blueprint grid are galleries of like items, where equal cells are right. | | |
| Logo as a gradient tile with a sparkle | Not present. The Joinery mark (release/icon/joinery.svg) is a flat two-tone brass dovetail. | | |
| Logo as a glossy orb | Not present | | |

### Landing pages and heroes

All 9 are not applicable. The app has no landing page. Connect and projects are start screens: a short stacked block with no visual, the one case the skill says may stay centred.

### Visuals

| Sign | Status | Where | Weight |
|---|---|---|---|
| Glossy blobs / nebula | Not present | | |
| Robots / brains / circuits | Not present | | |
| Text baked into images | Not present | | |
| Image that does not blend into the page | Not present. The preview stage is the `viewport` token by design. | | |
| A visual on every section | Not present | | |

### Motion

| Sign | Status | Where | Weight |
|---|---|---|---|
| Pulse / ping on things that aren't live | Not present. `dot-pulse` (Sidebar.svelte:143), `sheen` (theme.css:286), the typing dots (ChatView.svelte:171) and the indeterminate bar all mark live work. `skel-pulse` (settings.css:19) marks loading. | | |
| `transition-all` / hover scale | **Present.** Asset thumbnails zoom to 1.03 on hover. | AssetsView.svelte:255 (assets). | L |
| Bouncy springs | Not present. One ease-out, no overshoot. | | |
| Everything flying in | Not present | | |
| Parallax / floating loops | Not present | | |
| Animating width / height / top / left | **Present.** Progress bars tween `width` over 600ms, and the wizard step dots tween `width`. Use `transform: scaleX` instead. | theme.css:244 `.progress > i`, NewProjectWizard.svelte:461 `.dots i` and :537 `.progress i` (wizard header, any "being made" bar). | L |

### Right to left

All 13 are not applicable. The interface is English only.

### Template look

| Sign | Status | Where | Weight |
|---|---|---|---|
| Pure grey page, Inter, white text and the brand colour on one button, on a product whose world is warm | **Present.** The surfaces are #101010 / #FAFAFA, the type is Inter, and the primary is near-white on dark and near-black on light. Joinery has a real brand colour: the brass of the dovetail mark (#E6B66B / #B07D36, release/icon/joinery.svg), from a woodworking world. That brass appears only in the 22px mark on the three start screens. The main app never shows it: the sidebar workspace tile is a letter on an ink square (Sidebar.svelte:114), and the user-pickable accent (Settings → Appearance) defaults to ink and offers amber, blue, green and violet, but not brass. | DESIGN.md colours, theme.css, Sidebar.svelte:114, start/Wordmark.svelte. Every screen. | **H** |
| Headline / screen fits another product with the name swapped | **Present (partly).** The chat shell (a chat list, a tab bar, a centred column and a rounded composer with model and tool pickers) would fit any agent client. Identity comes only from the change cards, tool glyphs, before/after and Accept/Discard keycaps. The chat and Godot screens show it most. Review, assets and timeline are already specific. | ChatView, Composer, Sidebar (chat A/B/C, chat-empty, Godot). | M |
| Hero visual that is an empty box or generic picture | **Present.** Where a render is missing, the moments of this product (the after-image on a change card and the asset thumbnail) fall back to empty boxes with a generic file or cube icon, or a cluster of tool letters. The wizard's blueprint "sketches" are empty boxes labelled 2D/3D/UI, and its palette is five empty dashed slots. Part of this is the harness, since most mocked assets have no render, but the fallbacks are what a new project shows too. | ChangeCard.svelte:44–54, AssetsView.svelte (`.thumb`), NewProjectWizard.svelte:482 (sketch) and the step-3 palette (chat, assets, wizard-1, wizard-3). | M |
| Same layout for every product | Not applicable | | |

## Other observations (not in the signs list)

- **Timeline chart labels collide.** The x axis of "Changes over time" prints "24 No25 Nov" and "28 No29 Nov", where adjacent labels overlap. Thin out the ticks or drop the month on repeats (timeline, right panel).
- **Tool glyphs in every timeline row** put up to eight hues in one column next to green and grey status rings. The by-tool panel already names tools. The row could carry a muted tool name or none.
- **"Recipe" appears in primary UI** (the preview pane's bottom bar: Source · Recipe), although DESIGN.md's Voice section keeps "recipe" for Details.
- **The "Open in Krita" button reads as disabled** in the light preview: a translucent fill over the checkerboard.
- **ModelViewer's backdrop and TextViewer's syntax colours are hard-coded** (#3a3b40/#1c1d21, One Dark hues) rather than tokens.

## Mode

**Polish mode** (light slop).

The skill's rule is: heavy means many signs across colour, type, icons and copy; light means a screen that is mostly designed with a few signs left; none means none. Here:

- **Colour:** 2 signs, both about emphasis (the selection edge, a repeated pending indicator). There are no gradients, glows, washes or tints.
- **Icons:** none, apart from the tool glyphs that DESIGN.md chose on purpose.
- **Copy:** punctuation and one placeholder. No hype, greetings or exclamations.
- **Type:** the most signs (scale, weights, tracking), but all of them are refinements of an already disciplined system.
- **Tokens:** everything is tokenised, both themes pass WCAG AA (DESIGN.md lint: 0 errors, 0 warnings), and the visual language is already deliberate.

That is a designed product with a handful of leftovers. So, per the skill: fix only what the audit found, take the direction from the existing brand instead of inventing one, and keep the palette, type, layout and visual. The bigger ideas (bringing the brass in, a warmer ramp, a signature) are offered as **suggestions** in proposals 2 and 3, not as changes. Proposal 1 is the strict polish.

## Direction (the five lines)

- **Product:** a desktop studio where one person makes a Godot game by asking Journeyman for changes, which are made in the real tools (Blender, Krita, Godot, SuperCollider) and come back to accept or discard.
- **Character:** patient, exact, hands-on.
- **World:** a joiner's bench: marked-out timber, brass fittings, a marking gauge and pencil lines, and the dovetail of the Joinery mark.
- **Moments:** the change card's after-image and the inspector's before/after slider, where the user's own game art carries all the colour. The tool glyphs naming who did the work are the secondary moment.
- **Signature:** the scribe line, a 2px brass rule on the one change you are deciding, like a marking-gauge line on wood.

Stopped here, as the skill requires. No pass has been applied to the app.
