# Joinery Remote (phone page): second pass

The first redesign (`audit.md`) settled the look. This pass came from using it on a real
iPhone: chats started on the phone weren't visible anywhere else, a model was a flat
picture, and getting around relied on swipes nobody is told about. It changes how the page
works more than how it looks; the Workshop direction (`DESIGN.md`) is unchanged.

Checklists, as in the first pass: **unslop** by Damir Sokolovsky (CC BY 4.0,
github.com/heydamir/unslop) in polish mode against the existing direction, and the app
parts of **taste-skill** by leonxlnx (MIT, github.com/leonxlnx/taste-skill). Neither is
installed; both were read as checklists.

**How it was checked.** By driving the page, not by reading it: `tests/remote_ui` runs the
real Remote server and a scripted host and walks the flows below on an emulated iPhone 15,
Pixel 7 and a 360 px Android, light and dark, with and without reduced motion. Each screen
is also checked for control names, 44 px targets, 4.5:1 contrast and sideways overflow.
Before: `shots/v2/before/`. After: `shots/v2/after/`.

## What was wrong, by flow

| Flow | Before | Now |
|---|---|---|
| First open | The picker, unless exactly one project was open. A closed project waited behind "Opening…" for up to 90 s with nothing on screen. | The last project's last chat, at once: chats and assets are read from the project's folder, and its host starts beside that. No project remembered and several to choose from: the list. |
| Which chat am I in | "Harbour" in the top bar, whatever chat was open at the editor, plus "saved chats" that opened in a different mode with a bar explaining it. A phone's message went to whichever chat the host happened to hold, a new one after each restart. | The top bar names the chat; the line under it names the project and the link. Every chat is the same kind of thing: its saved turns, then what it is doing now. A message goes to the chat on screen. |
| New chat | In the drawer only. | In the drawer, and a compose button in the top bar. The empty chat says one thing ("Tell Journeyman what to make or change. It works on your Mac") and the box is ready to type in. |
| Other chats | No sign of them from the chat. A turn in another chat showed as a task card under the open one. | The Chats button carries a dot when another chat finished or has a change waiting, a quiet pulsing one while another is working. The list shows each chat working (its current step), waiting for you, or unread. |
| Getting around | Two icon buttons and two swipes; the left swipe started at the screen edge, where iOS goes back. | "Chats" is a labelled button. New chat and Assets are icon buttons with names. The swipes still work from inside the chat and never from the 20 px at either edge. The drawer has its own Close. |
| Sending | Refused with "The editor hasn't answered yet" whenever the desktop app was open (it never answered). With the host asleep the tap did nothing useful. | With the app open the app runs it (and marks the chat as from the phone). With no host, sending starts one and says so. Stop stops this chat's turn. |
| Offline | A banner that only said "Reconnecting". A host that ended looked the same as a Mac that was unreachable. | The page asks the Mac what is there before it says anything: "Can't reach your Mac · last seen 10:42" with Retry, "Starting Journeyman on your Mac", "Journeyman is asleep. It wakes when you send a message", or, for a project nothing here can start, a line in place of the message box saying what would let you chat. |
| Assets | A model opened as its render, if it had one. Details were a list under the picture. | A model opens in 3D (below). A picture zooms and shows single channels. A sound shows its waveform with Play. Details are a sheet that drags up. |
| Projects | Test folders in the list; no way to remove one. | Only folders that still hold `project.godot`, never one under a temporary folder. A closed project has More → "Remove from this list", which asks first and says the project itself is untouched. |

## The viewer

One finger turns the model, a pinch zooms, two fingers move it, a double tap puts the view
back (eased over 300 ms; at once under reduced motion). Wireframe is Blender's overlay:
dark edges over the shaded model. A model with animations gets one bar: Play, a scrubber,
the time, and the clip when there is more than one. Nothing plays by itself, here or for a
sound.

It is the desktop viewer's studio (the same lights, floor grid and three-quarter fit), so
a model looks the same in both places. three.js is the app's pinned version, built into one
file the page loads only when a model is first opened.

The details sheet rests at three heights: a peek (the handle and the parts), half, and
nearly all. The handle follows the finger; a flick goes one stop; a tap steps to the next.
It carries what the desktop's preview pane carries: kind, size, mesh counts, tool, origin
(with the Generative mark where a generative add-on made the file), add-on, recipe,
sources, the file, and the changes that touched it. The parts strip switches the stage
between the model, its export, its render and its textures.

## unslop, polish mode: what this pass added and how it was held to the system

| Sign | Risk in this pass | What was done |
|---|---|---|
| Every element highlighted | New states (working, waiting, unread, from another chat) could each have taken a colour. | Brass stays "yours to decide": the waiting dot on a chat row and the Chats button. Working is grey dots; unread is an ink dot. The Generative mark is the desktop's outlined pill, in the pending role, never filled. |
| Filler badges and icons | The viewer's tool buttons and part chips. | A model's chip shows the model glyph, a picture's chip the picture itself. No decorative tiles; the "no preview" state is one glyph and two lines. |
| Too many sizes and weights | Top bar with a title, a status and three controls. | Still five sizes and 400/500. The chat title is 17/500, the project line 13/400. |
| Labelled placeholder | The details sheet could have opened as a form of empty rows. | Rows appear only when there is a value; "Changes" says "No listed change touched this file" when that is the case. |
| Looping motion on things that aren't live | Dots and spinners. | Loops only on live work: a chat working, connecting, starting Journeyman, a retry in progress. "Asleep" and "Closed" are still. |
| Bounce, long durations | Sheet and viewer motion. | The sheet settles in 200 ms ease-out; the picture's double-tap zoom the same; Reset 300 ms (the desktop's value). No overshoot: past its ends the sheet gives 20% and holds. |
| Trailing periods, hype | New copy. | Labels have none. Two-sentence lines keep theirs. No exclamation marks. |
| Arbitrary spacing | New components. | 4 px grid. Tool buttons 44 high; channel chips 36 high inside a 44 px group; part chips 48. Sheet radius 20, as the other sheets. |
| Glass, glow, gradient | Controls floating over the 3D view. | One translucent dark plate with a hairline, the same recipe as the top bar. No highlight, no shadow glow. |
| Template look | A chat app's bottom tab bar was the obvious answer to "make navigation visible". | Not used: the message box owns the bottom. One labelled button, two named icons, in the bar that was already there. |

## taste-skill items that fit an app

| Item | Result |
|---|---|
| 44 px targets | Checked on every new screen (viewer, details sheet, projects, closed project). The channel chips are 36 px inside a 44 px group with 2 px gaps: the group is the target row, as a segmented control. |
| Named controls, visible focus | Every new control has a name; the 3D canvas has a label that says how to use it. Tab order is Chats, New chat, Assets. |
| Reduced motion | The sheet, the zoom and Reset jump. Nothing waits on an animation. |
| No layout reads while a finger moves | The sheet and the picture read their box when the touch starts; moves only write a height or a transform. The 3D view draws only when something changed (a turn, a playing clip, an ease), not every frame. |
| No shift | A model stays fitted while the sheet takes its place under it, until the model has been turned. The viewer's body can't be scrolled by a focus or a scroll-into-view (`overflow: clip`): found when the sheet sat 24 px off after a tap. The chat frame has the same guard. |
| Verb and object | "Remove from this list", "Show its picture", "Try again", "Stop it now" (desktop). |

## Found by using it, fixed

- A new chat's first message used the host's current chat, not a new one, when the host
  had restarted. The page now always names the chat (`""` for a new one).
- Saved turns and the host's replay of the same turns showed twice once a chat could be
  both. They are merged: the record up to where the live copy begins.
- The banner printed "null" on either side of its text.
- The page could sit 14 px to the left after a tap brought an off-screen panel "into view".
- The viewer's tool buttons sat under the animation bar when a model had a clip.
- A change made in another chat looked like this chat's. Its card now says which chat.
- A project list of one closed project and one open one landed on the picker; it now opens
  the open one.

Found on a second walk through the shots, fixed:

- With the details sheet at half, the model sat under it. The stage is now the room above
  the sheet at peek and half (at full the sheet is read and the stage stays at half), so a
  model can be turned beside its details. The fitted view also frames the model above the
  floating Wireframe/Reset and animation plates instead of behind them; the floor still
  runs on underneath. A picture fits the same room.
- A closed project's row ended in a chevron and a More button, so its chevron sat a
  button's width left of the open project's. A row with More now ends at More.
- The empty chat's two-sentence line lost its full stop.

The sync now has one test that walks both hand-overs through the server a phone talks to
(`tests/test_remote_helper.py`): helper's host, then the app's, then the helper's again.

## Proposals for DESIGN.md (not applied)

- A `details-sheet` component: three stops (peek, 55%, full less 64 px), 20 px top radius,
  36 × 5 handle, 200 ms settle, 20% give past the ends.
- A `viewer-plate` surface for controls over a viewport: `rgb(22 22 24 / 0.72)`, 12 px
  blur, 1 px `rgb(255 255 255 / 0.14)`, text `#e8e6e1`; pressed state inverts.
- The phone's "from the phone" marker on a desktop chat row (a 16 px phone glyph with the
  device's name as its tooltip), added by the desktop relay.

## Not checkable in Chromium: to try on a real iPhone

The suite runs Chromium only. These are written defensively and need a look in Safari and
from the Home Screen:

1. **Keyboard.** With the message box focused the box sits on the keyboard and the top bar
   stays put (the chat is sized from `visualViewport`; Safari doesn't resize the page). Dismiss
   the keyboard: no gap is left under the box.
2. **Toolbars.** Scrolling a long chat while Safari's bars collapse and return: the box
   stays at the bottom, nothing hides under the home indicator.
3. **No zoom on focus.** Message box, Search chats, the pairing fields and the animation
   picker (all 16 px).
4. **Back swipe.** A swipe from the very left edge goes back in Safari and does not open
   the drawer; a swipe that starts a finger's width in does open it. Same on the right.
5. **Overscroll.** Pulling past the end of the chat, the drawer list and the details sheet
   never drags the whole page.
6. **Home Screen.** Added to the Home Screen: the status bar and the notch are cleared,
   notifications can be turned on, and the app reopens in the last project's last chat.
7. **Update.** After Joinery is updated on the Mac, the open page says "Joinery Remote was
   updated" with Reload, once.
8. **3D.** The model draws; a pinch zooms the model and not the page; a double tap resets
   the view and doesn't zoom the page; after switching apps and back the model is still
   there (WebGL context). A large model (tens of MB) may run the phone out of memory.
9. **Sound.** WAV plays. OGG plays only on recent iOS (18.4 and later); earlier the Play
   button says the sound can't be played here.
10. **Back from the background.** After a minute in another app the chat says Connecting…
    and comes back live without a reload.
