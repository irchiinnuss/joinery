# Joinery design and usability audit — 2026-12-04

## Result

Five confirmed usability defects remain open. Six executable defect probes reproduce them (D4 is tested in both themes). Eighteen additional render smoke checks cover nine major views in dark and light at the app's supported minimum 720 × 480 window. No production code was changed.

The full audit command reports **24 passed**, comprising **18 ordinary passes and 6 expected failures**. This does **not** mean the six defect assertions passed: each asserts the desired behavior and deliberately records the current defect with `test.fail`. A repair causes an unexpected pass until its expected-failure annotation is removed. An independent confirmation run reproduced all six after moving annotations below setup and measurement, so setup failures cannot silently satisfy those probes.

| ID | Priority | Confirmed problem | Evidence |
|---|---|---|---|
| D1 | P2 | Shift+Tab leaves the command dialog and focuses the obscured background | Focus becomes `DIV`, label `Resize right pane` |
| D2 | P2 | Keyboard selection moves outside the command list's visible area | Selected row top 1217px; list visible range 211–571px |
| D3 | P2 | Find in chat throws on Unicode whose lowercase representation expands | Searching `a` in `İa` throws `IndexSizeError`, offset 3 versus node length 2 |
| D4 | P2 | Navigation clips actions at the configured minimum width | Search extends to x=728.69; right-pane toggle spans x=730.69–758.69 in a 720px window |
| D5 | P2 | Command dialog extends below the configured minimum height | Dialog y=67.19, height=481, bottom=548.19 in a 480px window |

P2 means a reproducible user-visible defect with a workaround, suitable for near-term repair. No P0/P1 design defect was established by this slice.

## Reproduction and recommended repairs

### D1 — Focus escapes the command dialog

1. Open a project/chat, press Ctrl/⌘K.
2. The Command input receives focus.
3. Press Shift+Tab. Focus moves behind the scrim to Resize right pane while the menu remains open.

`app/src/components/Palette.svelte:41` focuses the input, but its key handler at line 52 does not contain Tab, and the markup at line 63 uses a plain `role="dialog"` without a modal boundary or an inert background. The concrete tested consequence is focus escape; other dialogs have similar patterns but were not counted as separately confirmed bugs.

Repair: use a shared modal primitive with focus containment, focus restoration, `aria-modal`, and an inert background. For keyboard-driven options, also wire the input to the active option with a combobox/listbox relationship and `aria-activedescendant`. The screen-reader consequence is source-based; no assistive-technology session was run.

[Focus evidence](audit-2026-12-04/design/audit-design-audit-D1-comm-90f13-keyboard-focus-on-Shift-Tab-chromium/focused-element.json) · [Failure context](audit-2026-12-04/design/audit-design-audit-D1-comm-90f13-keyboard-focus-on-Shift-Tab-chromium/error-context.md)

### D2 — Arrow navigation selects an invisible command

1. Open a project/chat, press Ctrl/⌘K.
2. Press ArrowDown 24 times without scrolling.
3. The selected command is `Open chat: Backyard blockout`, below the scrollport; Enter would run that invisible selection.

`Palette.svelte:53` changes `sel`; neither that handler nor an effect scrolls the active option into view. The default 1440 × 900 viewport was used for this case, so this is not limited to tiny windows.

Repair: after selection changes, scroll the selected item with `block: "nearest"`, including wraparound and filtered lists. Preserve focus on the input while updating the active descendant.

[Measured rectangles](audit-2026-12-04/design/audit-design-audit-D2-arro-44569-remains-in-the-visible-list-chromium/geometry.json) · [Screenshot](audit-2026-12-04/design/audit-design-audit-D2-arro-44569-remains-in-the-visible-list-chromium/palette-keyboard-scroll.png)

### D3 — Unicode chat find creates an invalid DOM Range

1. Load a reply consisting of `İa` (Latin capital I with dot, then a).
2. Open Find in chat and search for `a`.
3. The page reports `Failed to execute 'setEnd' on 'Range': The offset 3 is larger than the node's length (2).`

`app/src/components/FindBar.svelte:43` lowercases the original text to search, then lines 46–47 apply those transformed offsets to the original DOM node. `İ`.toLowerCase() produces `i` followed by a combining dot, changing the string length. This can also produce a wrong highlight without throwing when additional original text remains after the match.

Repair: match against the original string with Unicode-aware case-insensitive search, or retain an explicit map from folded offsets to original UTF-16 offsets. Add boundary cases for expanding case conversions and combining characters; catching the exception alone would leave broken search results.

[Captured page error](audit-2026-12-04/design/audit-design-audit-D3-Unic-39e70--expanded-case-fold-offsets-chromium/page-errors.json) · [Failure context](audit-2026-12-04/design/audit-design-audit-D3-Unic-39e70--expanded-case-fold-offsets-chromium/error-context.md)

### D4 — Actions disappear at a supported window width

The production configuration explicitly permits 720px minimum width (`app/src-tauri/tauri.conf.json:20`). Open an existing chat at 720 × 480. Both dark and light captures show the rightmost controls outside the navigation's clipped bounds: Search is partially cut off, and Toggle right pane is fully outside the viewport when available.

`app/src/components/SegNav.svelte:72` intentionally uses `overflow: hidden`; container queries reduce some labels/padding but keep all eight tabs, back/forward, Scenes, Play, Godot, Search and panel controls in the row. `app/src/lib/tabs.svelte.ts:14` now defines eight base tabs, exceeding the older five-tab fit assumption in SegNav's comment.

Repair: keep primary actions reachable with an overflow menu or a horizontally scrollable tab area, while reserving space for the action cluster. Include the collapsed rail, macOS titlebar inset, additional tabs, and text-size preference in layout tests. Keyboard shortcuts provide a workaround but do not repair the missing mouse affordances.

[Dark geometry](audit-2026-12-04/design/audit-design-audit-D4-all--640d5-ported-720x480-window-dark--chromium/navigation-bounds.json) · [Dark screenshot](audit-2026-12-04/design/audit-design-audit-D4-all--640d5-ported-720x480-window-dark--chromium/minimum-window-dark.png) · [Light screenshot](audit-2026-12-04/design/audit-design-audit-D4-all--c7779-orted-720x480-window-light--chromium/minimum-window-light.png)

### D5 — Palette footer and content fall below the window

Open a chat with a selected change at 720 × 480 and press Ctrl/⌘K. Its context chip, search, list and footer make the dialog 481px tall; adding the 14vh top inset places its bottom at 548.19px. The screen cuts off the footer and lower list area.

`app/src/lib/theme.css:198` positions the scrim at `padding-top: 14vh`; line 217 allows a 360px list, without constraining the whole dialog against the available viewport height. Body overflow is hidden. This is separate from D2: a menu could correctly scroll its selected option while its footer still falls below the window.

Repair: constrain the dialog to available height, make its list the shrinking scroll region, and bound the inset using available viewport space. Test with/without a context chip and a selected change, at 480px height.

[Measured dialog](audit-2026-12-04/design/audit-design-audit-D5-comm-dcbf9-pported-480px-window-height-chromium/palette-bounds.json) · [Screenshot](audit-2026-12-04/design/audit-design-audit-D5-comm-dcbf9-pported-480px-window-height-chromium/minimum-height-palette.png)

## Coverage and useful existing behavior

The minimum-window render sweep opens Chat, Review, Assets, Files, Timeline, Whiteboard, Team, Export and Settings in each theme. Every view loaded and rendered without an uncaught page error in the normal smoke checks. Captures and view geometry are in [the evidence directory](audit-2026-12-04/design/). The configured 720 × 480 desktop minimum was tested, not a mobile-only size.

Source inspection confirms several deliberate mitigations worth preserving: shared design tokens/theme colors; visible global keyboard focus treatment; automatic sidebar/right-pane collapse; virtualized asset rows; lazy loading of secondary views; system/app reduced-motion support; wrapping asset filters; and Timeline's narrow-window stacking. These are implementation observations, not proof that all accessibility/performance requirements pass.

The narrow Timeline places its calendar/statistics before its change list, so the first screen at 480px height is mostly analytics. This is a product-priority observation, not a confirmed functional defect. Assets/accepted-change pictures in the fixture sweep are blank because the mock project paths do not supply real media; these captures must not be used to claim broken native preview rendering. Whiteboard, Team and Export show their empty/unshared/no-presets state in this sweep. Populated states and the rest of the interactions are covered by the parent audit's full existing suite, not by these 18 checks alone.

## Test and evidence log

```sh
cd app
npx --no-install playwright test tests/e2e/audit-design.spec.ts \
  --workers=1 --ignore-snapshots --output=/tmp/joinery-design-audit --reporter=list
# 24 passed (49.0s): 18 render checks + 6 expected defect failures.

npx --no-install playwright test tests/e2e/audit-design.spec.ts --grep 'audit D' \
  --workers=1 --ignore-snapshots --output=/tmp/joinery-design-confirm --reporter=list
# 6 passed (9.1s): all 6 are expected defect failures, reproduced independently.
```

[Durable probe source](../app/tests/e2e/audit-design.spec.ts) · [Full run log](audit-2026-12-04/design/run.log) · [Confirmation log](audit-2026-12-04/design/confirm-run.log) · [Confirmation evidence](audit-2026-12-04/design/confirm/)

The probes keep expected-failure annotations immediately before defect assertions, after setup/measurements. Screenshots are evidence captures, not approved baselines or pixel-comparison passes. Existing tracked design images were not edited by this agent.

Harness development notes: the initial D1 hypothesis used forward Tab and did not reproduce escape; Shift+Tab does reproduce it. One initial file-creation path used `app/` twice and resulted in no tests found. One confirmation invocation from the repository root resolved a separate cached Playwright CLI and failed test discovery/version compatibility; rerunning the installed CLI from `app/` succeeded. These are audit-harness mistakes, not product defects, and are excluded from product failure counts.

## Method and limits

The UI/UX Pro Max skill's keyboard-focus guidance was consulted (`keyboard focus modal`, UX domain; valid match). Svelte-specific searches `responsive overflow layout` then `focus` returned no matches, so recommendations use the source evidence and the skill's general interaction/layout defaults, not a claimed Svelte database match. Existing DESIGN.md and the current Svelte/Tauri source were read.

Interactive browser connection was refused by the project policy (`node_repl` MCP server not enabled). No browser-session bypass was attempted. The repository's supported Playwright harness was used for automated local tests. It exercises real Svelte code with mocked Tauri/CLI responses, Chromium desktop settings, and fixture data. It does not establish native WKWebView behavior, macOS traffic-light layout, screen-reader compatibility, OS dialogs, actual creative-tool rendering, or phone touch usability. No live user project or remote service was modified.
