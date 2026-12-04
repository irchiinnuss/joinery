# Design system workflow (DESIGN.md)

Joinery's look and feel is defined in one file: [`/DESIGN.md`](../DESIGN.md). It uses Google's open [DESIGN.md format](https://github.com/google-labs-code/design.md) (Apache-2.0, version `alpha`). The YAML front matter holds the tokens: colours, typography, rounded, spacing and components. The markdown sections explain how to use them: Overview, Colors, Typography, Layout, Elevation & Depth, Shapes, Motion & Micro-interaction, Voice & Content Strategy, Components, Do's and Don'ts.

The CLI is `@google/design.md`, pinned to **0.4.0**. Run it with `npx` from a local install. Never install it globally.

```sh
npx @google/design.md@0.4.0 lint DESIGN.md           # broken refs, WCAG AA contrast, section order, orphaned tokens
npx @google/design.md@0.4.0 diff DESIGN.md other.md  # token-level changes between two files
cd app && npm run tokens        # export css-vars + dtcg, add the motion and dark blocks (app/src/lib/tokens.css, design/tokens.*)
cd app && npm run tokens:check  # fails when any generated token file differs from DESIGN.md
npx @google/design.md@0.4.0 spec --rules             # the format spec plus lint rules, for agents
```

## Conventions in our DESIGN.md

- **Two themes.** An unsuffixed colour token is the light value and `<name>-dark` is the dark value. Every theme-dependent component also exists as `<component>` and `<component>-dark`. Tool colours, the image overlay and avatars are shared.
- **Opaque component colours.** The linter can't composite translucent colours, so hover and selected surfaces are written as their opaque results. The app may keep the translucent overlays if the result matches.
- **Status colours have two roles.** The base `status-*` tokens are for dots and icons (3:1). The `status-*-text` tokens are for words (4.5:1).
- **Motion lives in prose.** The alpha schema has no motion group, and a top-level `motion:` key, even inside a fenced YAML block, is flagged and dropped by export. The motion table in DESIGN.md is normative; `app/scripts/tokens.mjs` reads it into the `--motion-*` block.
- **The generated tokens.css has two blocks after the exported `:root` block:** the motion variables, and a `:root[data-theme="dark"]` block that points each `--color-x` at `--color-x-dark`. Both are generated; don't edit the file.
- **The app's theme.css only aliases tokens** (`--text-3: var(--color-on-surface-muted)` and so on) and holds the shared components. Hover and selected stay translucent overlays, which DESIGN.md allows.

## Proposing a UI/UX change

Every new direction or variant is proposed as a DESIGN.md diff before anyone builds it.

1. Copy the current file: `design/proposals/<short-name>.DESIGN.md`. For example, `design/proposals/warm-accent.DESIGN.md`.
2. Change tokens and prose in the copy. Keep names stable: rename only when the meaning changes, so `diff` reports a modification and not a remove plus add.
3. Check it:
   ```sh
   npx @google/design.md@0.4.0 lint design/proposals/<short-name>.DESIGN.md   # must report 0 errors, 0 warnings
   npx @google/design.md@0.4.0 diff DESIGN.md design/proposals/<short-name>.DESIGN.md
   ```
4. Put the `diff` output and a before/after screenshot (`design/shots/`) in the proposal's PR description or chat message. A prototype can read the proposal's exported tokens. `design/v2-options` shows how to put options side by side.
5. When the user accepts it, the proposal replaces `DESIGN.md`. Run `npm run tokens` in `app/`; theme.css follows. Delete the proposal file.

Nobody but the user approves a proposal. Agents propose, lint and diff.

## For agents

- Before any UI work, read `DESIGN.md` and run `npx @google/design.md@0.4.0 spec --rules` if you don't know the format.
- Use token names, not raw values. If a value you need isn't a token, propose a token in a proposal file instead of hard-coding it.
- After changing UI, check light and dark screenshots against DESIGN.md's Do's and Don'ts and the Voice rules.
- `design/audit.md` lists where the current app drifts from DESIGN.md.

## Files

| Path | What |
|---|---|
| `DESIGN.md` | The source of truth. |
| `design/tokens.dtcg.json` | W3C Design Tokens export (generated). |
| `design/tokens.css`, `app/src/lib/tokens.css` | CSS custom properties, generated with the motion and dark-mapping blocks (`npm run tokens`). |
| `design/proposals/` | Proposed changes as full DESIGN.md copies. |
| `design/audit.md` | The current app checked against DESIGN.md. |
| `design/variants/`, `design/v2-options/` | The prototypes the choices came from. |
