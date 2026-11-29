@tool
extends VBoxContainer
## An asset as it is made (ADR 0096): while Journeyman models in Blender or paints in Krita,
## the tool renders its own document between the steps and the frames arrive as the host's
## "asset_progress" events (joinery/asset_progress.py). This shows the newest one, large,
## crossfading from the one before; under it the step it shows ("Bevel the handle"), and a
## filmstrip of every frame so far, newest last. Pressing a frame shows it; the next frame
## that lands takes over again. Once the call ends ([method settle]) it rests on the last frame.
##
## Reduce motion: frames swap without the crossfade. Narrow sidebars: the picture keeps its
## shape inside the width it gets, and the filmstrip scrolls sideways instead of widening the
## card. Every picture is named for screen readers.
## Nothing here makes a picture: every frame is the owning tool's own render (Rule Zero).

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const STYLE := preload("sidebar_style.gd")
## Height of the live picture, in units: large enough to watch the shape change; the picture
## keeps its shape inside whatever width the sidebar gives it.
const FRAME_UNITS := 176.0
## Side of a filmstrip frame, in units.
const THUMB_UNITS := 48.0
## Room under the filmstrip for its sideways scroll bar, in units.
const SCROLL_UNITS := 10.0
## Frames kept (the first and the newest always stay).
const KEEP := 48
## Opacity of the filmstrip frames that are not on show.
const FAINT := 0.55

## The app that renders the frames ("Blender").
var app := ""
## [{texture, step, image}] oldest first.
var _frames: Array = []
var _shown := -1
var _live := true
var _stack: PanelContainer
var _front: TextureRect
var _back: TextureRect
var _caption: Label
var _scroll: ScrollContainer
var _strip: HBoxContainer


func _init() -> void:
	name = "LivePreview"
	theme_type_variation = "JoineryTight"
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	mouse_filter = Control.MOUSE_FILTER_PASS
	_stack = PanelContainer.new()
	_stack.theme_type_variation = "JoineryMediaFrame"
	_stack.name = "Frame"
	_stack.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_stack.mouse_filter = Control.MOUSE_FILTER_PASS
	add_child(_stack)
	_front = _picture("Front")
	_back = _picture("Back")
	_back.hide()
	_caption = UI.label("", "JoineryFaint")
	_caption.name = "Caption"
	_caption.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_caption.mouse_filter = Control.MOUSE_FILTER_PASS
	add_child(_caption)
	_scroll = ScrollContainer.new()
	_scroll.name = "Filmstrip"
	_scroll.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_AUTO
	_scroll.accessibility_name = "Steps so far"
	add_child(_scroll)
	_strip = HBoxContainer.new()
	_strip.theme_type_variation = "JoineryRowTight"
	_scroll.add_child(_strip)
	STYLE.on_theme(self, _size_parts)


## One frame from the host ({call, tool, app, step, index, image}); [param texture] when the
## caller loaded it already. False when the picture can't be read.
func add_frame(event: Dictionary, texture: Texture2D = null) -> bool:
	var image := str(event.get("image", ""))
	if texture == null:
		texture = load_texture(image)
	if texture == null:
		return false
	app = str(event.get("app", app))
	_live = true
	_frames.append({"texture": texture, "step": str(event.get("step", "")), "image": image})
	_strip.add_child(_thumb(_frames.size() - 1))
	if _frames.size() > KEEP:
		_frames.remove_at(1)
		var gone := _strip.get_child(1)
		_strip.remove_child(gone)
		gone.queue_free()
		_renumber()
	_show(_frames.size() - 1)
	_scroll_to_end.call_deferred()
	return true


## The call ended: the preview rests on its last frame, no longer "live".
func settle() -> void:
	if not _live:
		return
	_live = false
	if not _frames.is_empty():
		_show(_frames.size() - 1, false)


## How many frames it holds.
func frame_count() -> int:
	return _frames.size()


## The step under the frame on show ("" before the first).
func shown_step() -> String:
	return str(_frames[_shown].get("step", "")) if _shown >= 0 else ""


## Which frame is on show (0 is the oldest kept), -1 before the first.
func shown_index() -> int:
	return _shown


## True until [method settle].
func is_live() -> bool:
	return _live


## The words under the picture.
func caption() -> String:
	return _caption.text


## A PNG the host wrote, as a texture; null when it is missing or not a whole picture.
static func load_texture(path: String) -> Texture2D:
	var file := ProjectSettings.globalize_path(path) if path.begins_with("res://") else path
	if file.is_empty() or not FileAccess.file_exists(file):
		return null
	var image := Image.load_from_file(file)
	if image == null or image.is_empty():
		return null
	return ImageTexture.create_from_image(image)


func _picture(title: String) -> TextureRect:
	var picture := TextureRect.new()
	picture.name = title
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	picture.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	picture.mouse_filter = Control.MOUSE_FILTER_PASS
	_stack.add_child(picture)
	return picture


func _size_parts() -> void:
	var unit := UI_THEME.unit(self)
	_stack.custom_minimum_size = Vector2(0, unit * FRAME_UNITS)
	var side := unit * THUMB_UNITS
	for thumb: Node in _strip.get_children():
		(thumb as Control).custom_minimum_size = Vector2(side, side)
	# Room for the frames and a sideways scroll bar under them.
	_scroll.custom_minimum_size = Vector2(0, side + unit * SCROLL_UNITS)


## Frame [param index] on show: the newest crossfades in from the one before (or swaps
## at once with Reduce motion); the words say its step.
func _show(index: int, fade := true) -> void:
	var frame: Dictionary = _frames[index]
	var texture: Texture2D = frame["texture"]
	if index != _shown:
		if _front.texture == null:
			_front.texture = texture
			_front.show()
		else:
			_back.texture = texture
			if fade:
				UI_MOTION.crossfade(_front, _back)
			else:
				_back.show()
				_front.hide()
			var was := _front
			_front = _back
			_back = was
	_shown = index
	var step := str(frame["step"]).strip_edges()
	var where := app if not app.is_empty() else "its tool"
	var said := step if not step.is_empty() else "Making it in " + where
	_caption.text = ("%s…" % said) if _live else said
	_caption.tooltip_text = "%s · frame %d of %d" % [said, index + 1, _frames.size()]
	var state := "live from" if _live else "made in"
	_stack.accessibility_name = "Preview %s %s: %s" % [state, where, said]
	_stack.tooltip_text = _caption.tooltip_text
	for each: int in _strip.get_child_count():
		var thumb := _strip.get_child(each) as Control
		thumb.modulate.a = 1.0 if each == index else FAINT


func _thumb(index: int) -> Button:
	var frame: Dictionary = _frames[index]
	var thumb := Button.new()
	thumb.flat = true
	thumb.focus_mode = Control.FOCUS_ALL
	# The frame fills the button (an icon would be capped at the theme's icon size).
	var picture := TextureRect.new()
	picture.texture = frame["texture"]
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	picture.mouse_filter = Control.MOUSE_FILTER_IGNORE
	thumb.add_child(picture)
	picture.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	thumb.mouse_default_cursor_shape = Control.CURSOR_POINTING_HAND
	var side := UI_THEME.unit(self) * THUMB_UNITS if is_inside_tree() else THUMB_UNITS
	thumb.custom_minimum_size = Vector2(side, side)
	_name_thumb(thumb, index)
	thumb.pressed.connect(func() -> void: _show(_strip.get_children().find(thumb), false))
	return thumb


func _name_thumb(thumb: Button, index: int) -> void:
	var step := str(_frames[index]["step"])
	var said := "Step %d" % (index + 1) + (": " + step if not step.is_empty() else "")
	thumb.tooltip_text = said
	thumb.accessibility_name = said


func _renumber() -> void:
	for index: int in _strip.get_child_count():
		_name_thumb(_strip.get_child(index) as Button, index)


func _scroll_to_end() -> void:
	if is_inside_tree():
		_scroll.scroll_horizontal = int(_strip.size.x)
