# Docking the Godot editor in the Joinery app — research note

Status: research only, nothing built. Read on 2026-11-29. Where a claim is my
inference rather than something a source says, it is marked *(inference)*.

## The question

The Rust app (Tauri 2) should show the Godot 4.7 editor as part of its own
window: the chat, review and project panes around it, the editor's viewport in
the middle. Three families of approach exist:

1. **In-process engine (LibGodot)** — load Godot as a library inside the app
   process and have it render into a surface the app owns.
2. **Cross-process reparenting** — run the stock editor as its own process and
   make its top-level window a child of the app's window (Windows `SetParent`,
   X11 `XReparentWindow`).
3. **Cross-process docking without reparenting** — keep the editor's window
   top-level, borderless, and keep it glued over a hole in the app window
   (position/size/z-order tracking); or, on macOS, share the editor's rendered
   layer with the host (`CARemoteLayer`, as Godot itself does for the game view).

## 1. LibGodot (Godot 4.6+)

- Core LibGodot was merged for Godot 4.6 through PR #110863 ("LibGodot: Core -
  Build Godot Engine as a Library"), split out of the original Migeran umbrella
  PR #90510. It builds Godot as a static or shared library, and the host
  controls startup, iteration and shutdown through a `GodotInstance` exposed over
  the GDExtension API. Only one Godot instance may exist per process.
  [PR #90510](https://github.com/godotengine/godot/pull/90510),
  [PR #110863](https://github.com/godotengine/godot/pull/110863)
- **Rendering into a host surface is not upstream.** The 2026-04-23 Migeran
  status table quoted on #90510: Core LibGodot *merged in 4.6*; "UI Embedding
  Infrastructure" and "Apple UI Embedding Support" *stable in the Migeran 4.6
  branch, PR ready for upstreaming*; Windows UI embedding *PR in progress*. A
  commenter expects further work to land around 4.8. The umbrella PR's
  `DisplayServerEmbedded`, `RenderingNativeSurface` and
  `Window.set_native_surface()` are what a host would use.
  [PR #90510](https://github.com/godotengine/godot/pull/90510)
- godot-proposals#14435 (open, no milestone) proposes
  `libgodot_set_native_window(instance, os_surface)` before instance creation,
  taking `HWND` on Windows, `CAMetalLayer*`/`NSView*` on macOS, and
  `wl_surface*` or an X11 XID on Linux. It notes that for Windows today "a host
  HWND cannot be provided to the DisplayServerWindows boot sequence", and a
  maintainer questioned whether one surface covers every case (the editor opens
  popups and extra windows).
  [proposal #14435](https://github.com/godotengine/godot-proposals/issues/14435)
- Neither page talks about embedding the **editor**; both are about running a
  game or app inside a host. *(inference)* The editor is far more window-hungry
  than a game (popups, dialogs, floating docks, the embedded game view, its own
  subprocesses), so it should run with `--single-window` in any embedding.
- Joinery-specific: we carry `godot_patches/` on 4.7 tags anyway, so picking up
  the Migeran surface patches is possible, but it ties the app process to the
  engine's lifetime: an editor crash takes the whole app down, and the
  one-instance-per-process limit means one editor per app *(inference)*.

## 2. Cross-process reparenting (Windows, X11)

**Prior art inside Godot.** Since 4.4 the editor's Game workspace embeds the
running game, which is a separate process, as a child of the editor window on
Windows and X11 (PR #99010). The editor passes its window's native ID on the
game's command line ("Add the editor window's native ID so the started game can
directly set it as its parent", `editor/plugins/game_view_plugin.cpp`), and the
game parents itself. Godot's CLI exposes this generally as `--wid <id>`:
"Request parented to window." Known problems listed on the PR: on Windows a
quick click in the editor right after focusing the game can be lost, because
Windows is slow to reactivate the editor window; on X11 windows can't be moved
outside the screen; native Wayland is unsupported (XWayland works); popups and
tooltips draw under the embedded window in single-window mode; runtime window
settings raise errors while embedded; OS shortcuts (Win+Shift+arrows,
Win+drag on Linux) can still move the child.
[PR #99010](https://github.com/godotengine/godot/pull/99010),
[command line docs](https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html)

**Windows `SetParent`.** Allowed across processes, but you have to fix the
styles yourself: when reparenting a former top-level window, "clear the
WS_POPUP style and set the WS_CHILD style before calling SetParent", and keep
UISTATE in sync. If the two windows run in different DPI awareness modes,
cross-process `SetParent` forces a DPI-awareness reset of the child's process.
Raymond Chen: a cross-process parent/child relationship is "technically legal",
but it attaches the threads' input queues (transitively), some messages are
blocked between processes, and grafting another process's window that wasn't
built for it means "things will definitely stop working".
[SetParent](https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setparent),
[The Old New Thing](https://devblogs.microsoft.com/oldnewthing/20130412-00/?p=4683)
*(inference)* The editor *is* built for this: `--wid` is Godot's own path, so
Godot calls `SetParent` on itself with the right styles. Tauri's main window
must use the same DPI awareness as Godot (both per-monitor v2), and a hung
editor can stall the app's input through the attached queues, so the app should
watch for that and detach.

**X11 `XReparentWindow`.** The server unmaps the window, moves it under the new
parent, maps it again if it was mapped, and sends `ReparentNotify`. It fails
with BadMatch if the new parent is InputOnly. Any client can reparent any
window, which is how window managers work.
[XReparentWindow](https://tronche.com/gui/x/xlib/window-and-session-manager/XReparentWindow.html)
*(inference)* Tauri on Linux renders through GTK/WebKitGTK; the app would add a
native GTK child (a `GtkSocket`-style X window, or a bare X window) for Godot to
parent into via `--wid`. **Wayland has no equivalent**: a client can't put
another client's surface inside its own. The options there are running both
under XWayland (`GDK_BACKEND=x11`, plus Godot's X11 display server), a nested
compositor, or LibGodot.

## 3. macOS: no cross-process reparenting

- Godot itself doesn't reparent on macOS. Its 4.5 game-view embedding (PR
  #105884) uses `CARemoteLayer`, "similar to how we implemented it for OpenEmu":
  the child process creates a `CALayer` and sends its `CAContextID` back to the
  editor, which shows it through a `CARemoteLayer`. The host serializes input
  events with a compact binary codec and sends them to the child; joystick,
  cursor, IME and mouse capture each needed explicit forwarding. Listed issues:
  V-Sync breaks in Compatibility, the floating window's close button does
  nothing, and input sometimes sticks after clicking outside.
  [PR #105884](https://github.com/godotengine/godot/pull/105884)
  *(inference)* `CARemoteLayer`/`CAContext` are private QuartzCore API: fine for
  a Developer ID build, a problem for the Mac App Store.
- `NSWindow.addChildWindow(_:ordered:)` keeps a child window moving and
  z-ordered with its parent, but it takes an `NSWindow` object, so it only works
  for windows in the same process *(inference from the API shape; I couldn't get
  the page text)*.
  [addChildWindow](https://developer.apple.com/documentation/appkit/nswindow/addchildwindow(_:ordered:))
- So the cross-process option on macOS is a **docked borderless window**: start
  the editor with `--single-window`, borderless, at the screen rect of the app's
  editor pane (`--position`, `--resolution`, then live updates over the editor
  link). The app follows its own window's move/resize/minimize/Space changes and
  sends the new rect; the slim addon applies it with
  `DisplayServer.window_set_position/size` and keeps the window always-on-top
  *relative to the app* (raise both together when the app activates). The
  editor shows as a second app in the Dock and Cmd-Tab unless its activation
  policy is changed (an `LSUIElement` Info.plist key on the editor bundle, which
  we build in `godot_patches/`) *(inference)*.

## Recommendation for Joinery

| OS | Phase 2 (stock-ish 4.7 editor, separate process) | Later |
|---|---|---|
| Windows | `--wid <HWND of a child pane>` + `--single-window`; the app creates a native child HWND over the editor pane area and keeps it sized. Same DPI awareness. Watch for hangs (attached input queues). | LibGodot once Windows UI embedding is upstream. |
| Linux X11 | `--wid <XID>` into a native child window under the GTK window. | Same, or LibGodot. |
| Linux Wayland | Force XWayland for both (`GDK_BACKEND=x11`, Godot `--display-driver x11`), or fall back to a separate window. | Nested compositor or LibGodot surface. |
| macOS | Docked borderless editor window, tracked by the app over the editor link; `LSUIElement` editor build. | `CARemoteLayer` patch in `godot_patches/` (as for the game view) or Migeran's Apple UI embedding via LibGodot. |

On every OS keep the editor a **separate process** for now: a crash or a long
import doesn't freeze the chat, the editor stays stock-compatible (a
non-negotiable), and the editor link (app/src-tauri/src/editor_link.rs) is the
one channel for geometry, focus and the `editor_action`/`editor_view` traffic.
Revisit LibGodot once surface embedding is upstream (watch #90510's follow-ups
and proposal #14435).

## Sources

- https://github.com/godotengine/godot/pull/90510
- https://github.com/godotengine/godot/pull/110863
- https://github.com/godotengine/godot-proposals/issues/14435
- https://github.com/godotengine/godot/pull/99010
- https://github.com/godotengine/godot/pull/105884
- https://docs.godotengine.org/en/stable/tutorials/editor/command_line_tutorial.html
- https://learn.microsoft.com/en-us/windows/win32/api/winuser/nf-winuser-setparent
- https://devblogs.microsoft.com/oldnewthing/20130412-00/?p=4683
- https://tronche.com/gui/x/xlib/window-and-session-manager/XReparentWindow.html
- https://developer.apple.com/documentation/appkit/nswindow/addchildwindow(_:ordered:) (page text couldn't be retrieved)
