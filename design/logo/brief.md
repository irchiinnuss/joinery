# Design brief — Joinery

Written from the skill's discovery-brief template (`references/discovery-brief.md` §5). Sources: `README.md`, `CLAUDE.md`, `DESIGN.md`, `docs/releases/1.0.0.md` and the current icon (`release/icon/joinery.svg`, `joinery-small.svg`, `joinery-mono.svg`; the same artwork is in `app/public/joinery.svg`, `app/src/start/Wordmark.svelte`, `app/src-tauri/icons/` and godot_patches patch 0027, "the editor wears Joinery's icon").

**Summary**
Joinery is a desktop game studio built on Godot 4.7. You select something in your game and tell Journeyman, the agent, what to change. The work happens in the real program that owns it: Godot, Blender, Krita, Material Maker, SuperCollider or Surge XT. You see a before/after and **accept** or **discard** it. "Made in the Joinery, not generated": no generative image, 3D or audio models. Every asset is an editable source file with a recipe that rebuilds it, and every game is a plain Godot project.

**Audience**
- Primary: indie and hobby game makers who want to direct the work rather than click through six programs.
- Secondary: Godot developers and open-source contributors.

They'll meet the mark as:
- the macOS/Windows/Linux app and Dock icon;
- the Godot editor's window icon;
- the app's start-screen wordmark and the sidebar;
- the GitHub README, the favicon of docs pages, and release downloads.

**Brand adjectives:** crafted · calm · precise · trustworthy · open
**Avoid feeling:** magic or "AI sparkle", toy-like, corporate, loud

**Promise / big idea:** parts fitted together by hand. Joinery is the woodworking craft of joining parts so they hold without glue. The product joins your request, the real tools and your project, and every joint can be inspected (before/after) and taken apart (discard, revert).

**Competitive landscape**
- **Game engines and editors.** Godot's robot head (blue, round, friendly mascot), Unity's cube, Unreal's U in a circle, GameMaker's G, Defold's hexagon.
- **Creative tools.** Blender's orbit/eye (orange and blue rings), Krita's brush, Material Maker's node shapes, SuperCollider's grey orb, Surge's waveform.
- **Developer tools.** In the skill's library: abstract 25%, pictorial 22%, combination 22%. Colours: multi 28%, blue 19%, mono 16%.
- **AI tools.** Sparkles, gradients, stars, chat bubbles.

Avoid robots, orbits/rings, cubes, sparkles, gradients and blue as the lead colour. Open territory: a **monochrome mark with a craft origin**, angular joinery geometry and a single warm accent (the existing brass) instead of tech blue.

**Mark type hypothesis.** A symbol that works alone as an app icon, paired with a quiet wordmark.
- Explore a **letterform** (the J of Joinery and Journeyman), an **abstract/pictorial joint**, and a **combination with the product's own sign** (the conversation).
- No mascot: Godot already owns the friendly-robot space.

**Must work on:** 16 px favicon and title bar; 32 px sidebar and taskbar; the 1024 px macOS Dock tile; one-colour (the app UI is greyscale, per DESIGN.md); reversed on dark (dark is the default theme); the Godot editor window icon; GitHub social card; possibly laser engraving and stickers.

**Constraints**
- The app UI is monochrome (DESIGN.md accent D), so the mark must be complete in black or white.
- The brass/charcoal pair is existing equity and may stay as the icon's only colour.
- No generated imagery: hand-built SVG only.
- No resemblance to Godot's or Blender's marks.

**Success criteria**
- Recognisable at 16 px.
- Reads as crafted, not "AI".
- Explainable in one sentence.
- Clearly different from Godot, Blender and generic chat or AI icons.
- Works in one colour and reversed.
- Pairs with Inter (the UI face) without fighting it.

**Decision-maker:** the project owner (the user). Agents propose; only the user picks.

**Deliverables at this stage:** three concepts with tests and a presentation board (`design/logo/index.html`). After a pick: the full kit (refined geometry, small-size cut, palette, lockups, icon set, usage page).

**Assumptions I made** (please correct):
- The name stays "Joinery", sentence-case, no tagline in the mark.
- The agent's name, Journeyman, does not need its own mark.
- Brass on charcoal is liked enough to keep as the icon colour.
- The godot_addon has no separate icon (none was found there; patch 0027 carries the same artwork).

## The current mark (audit)

A through-dovetail on a charcoal rounded tile: a light-brass tail board (#E6B66B) sits in the socket of a darker pin board (#B07D36), with a 36-unit joint line between them. There is a 16 px pixel-grid redraw and a mono version. The audit (`svg_audit.py`) scored it 99/100: clean geometry, 3 colours, 27 anchors.

**First impression (2 s):** a brass funnel or "download into tray" shape on a dark tile. It reads as woodwork only if you already know what a dovetail looks like.

**What works:** a true, relevant idea (a dovetail is the emblem of joinery); exact hand-built geometry with a proper 16 px cut; warm brass that is distinct from tech blue.

| Dimension | Score | Evidence |
|---|---|---|
| Idea | 4 | Dovetail = joinery; one sentence |
| Simplicity | 4 | Two shapes, survives 16 px thanks to the redraw |
| Distinction | 3 | Silhouette is close to generic funnel, download and inbox-tray icons |
| Memorability | 3 | No single ownable detail beyond "brass trapezoid" |
| Relevance / tone | 4 | Crafted, calm |
| Craft | 4 | Exact geometry, consistent joint gap, pixel-snapped small version |
| Versatility | 3 | Relies on the tile and two brass tones; off-tile and one-colour use are weak (the two boards merge without the tile contrast) |
| Longevity | 4 | Conceptual, not trendy |
| Colour | 3 | Ownable brass, but needs two tones plus charcoal to work |
| Typography | 2 | No wordmark: the app sets "Joinery" in live Inter 600 next to the tile |
| **Total** | **34/50** | |

**Top 3 changes:**
1. Tie the mark to the name or the product (the J, or the conversation), so it identifies Joinery and not woodworking in general.
2. Make the one-colour version the master: a joint read from negative space, not from two brass tones on a tile.
3. Design the symbol and wordmark as a pair (shared angles and stroke weight) instead of a tile beside live text.

## Word map (abridged)

```
joinery      → dovetail, mortise & tenon, butterfly key, mitre, finger joint, board, grain, square
journeyman   → J, apprentice → journeyman → master, a travelling craftsperson, the work of hands
change       → before/after, accept/discard, a joint you can take apart, a dry fit
conversation → speech bubble, two voices, turn-taking
real tools   → workbench, the tool wall, one hand guiding many tools
open/plain   → nothing hidden, joints visible, through-dovetail (shows on both faces)
Intersections:
  • the J of Joinery/Journeyman whose head is a dovetail fitted through a board
  • selection corners (you select something) made as mitred frame corners
  • a conversation made of two pieces that hold because they're joined
```
