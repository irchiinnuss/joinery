extends SceneTree
## The one-line review handoff, headless: a small change settles to a focusable line, a click
## or Enter expands it onto the preview and one Review action, a bigger change (several assets,
## a reviewer warning or variants) keeps the concise card, and the panel keeps every decision.

const PANEL := preload("res://addons/joinery/review_panel.gd")
const CARD := preload("res://addons/joinery/sidebar_change_card.gd")
const UI_THEME := preload("res://addons/joinery/ui_theme.gd")
const UI_MOTION := preload("res://addons/joinery/ui_motion.gd")

## A stand-in panel that reports variants but is never shown.
class WaysReview extends Control:
	var data := {}
	var shown := 0

	func glance() -> Dictionary:
		return data

	func request_show() -> void:
		shown += 1


var _failed := false
var _host: Control
var _cache: String


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _frames(count := 2) -> void:
	for index: int in count:
		await process_frame


func _run() -> void:
	_cache = OS.get_cache_dir().path_join("joinery-handoff-test")
	DirAccess.make_dir_recursive_absolute(_cache)
	var config := _cache.path_join("journeyman.cfg")
	DirAccess.remove_absolute(config)
	Engine.set_meta("joinery_ui_config", config)
	Engine.remove_meta("joinery_ui_prefs")
	root.size = Vector2i(900, 560)
	_host = Control.new()
	_host.size = Vector2(900, 560)
	root.add_child(_host)
	var panel: PANEL = PANEL.new()
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_host.add_child(panel)
	await _frames()
	var media := [
		{
			"path": "art/sources/door.blend",
			"media": "image",
			"before": _image("door-before.png", Color(0.5, 0.4, 0.3)),
			"after": _image("door-after.png", Color(0.6, 0.5, 0.4)),
		}
	]
	await _check_small(panel, media)
	await _check_big(panel, media)
	await _check_variants()
	await _check_fallback(media)
	panel.clear()
	_host.queue_free()
	Engine.remove_meta("joinery_ui_config")
	Engine.remove_meta("joinery_ui_prefs")
	await _frames()
	print("review handoff: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


func _image(name: String, tint: Color) -> String:
	var image := Image.create(32, 32, false, Image.FORMAT_RGBA8)
	image.fill(tint)
	var path := _cache.path_join(name)
	image.save_png(path)
	return path


func _key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.physical_keycode = code
	event.pressed = true
	root.push_input(event)
	var up := event.duplicate() as InputEventKey
	up.pressed = false
	root.push_input(up)


## A real click through the viewport: Godot toggles a Button on release.
func _click(control: Control) -> void:
	var down := InputEventMouseButton.new()
	down.button_index = MOUSE_BUTTON_LEFT
	down.pressed = true
	down.position = control.get_global_rect().get_center()
	root.push_input(down)
	var up := down.duplicate() as InputEventMouseButton
	up.pressed = false
	root.push_input(up)


func _visible_buttons(node: Node) -> Array[Button]:
	var buttons: Array[Button] = []
	for found: Node in node.find_children("*", "Button", true, false):
		var button := found as Button
		if button.is_visible_in_tree():
			buttons.append(button)
	return buttons


## A small change settles to one named line; click, Enter and Space expand it.
func _check_small(panel: PANEL, media: Array) -> void:
	var card: VBoxContainer = CARD.new("Door model")
	_host.add_child(card)
	card.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	panel.show_file_review("Door model", "", media, [])
	card.set_ready(media, panel)
	await _frames()
	var row: Control = card.review_row()
	_check(row.visible, "A small change is shown")
	_check(
		row._collapsible and row.handoff_line.visible and not row._detail.visible,
		"A small change settles to one line"
	)
	_check(
		(
			row._line_status.text == "Draft"
			and row._line_name.text == "Door model · 1 asset"
			and row._line_cue.text == "Review ›"
		),
		"The line says the state, change and handoff"
	)
	_check(
		row.handoff_line.accessibility_name.contains("Door model"),
		"The line's accessible name includes the change title"
	)
	_check(
		row.handoff_line.focus_mode == Control.FOCUS_ALL,
		"The settled line is keyboard focusable"
	)
	var ring := row.handoff_line.get_theme_stylebox("focus") as StyleBoxFlat
	_check(
		ring != null and ring.get_border_width(SIDE_LEFT) > 0,
		"The settled line has a visible focus ring"
	)
	_check(
		not row._accept.visible and not row._discard.visible and not row._decision.visible,
		"The panel keeps every decision"
	)
	_check(
		_visible_buttons(row).size() == 1 and _visible_buttons(row)[0] == row.handoff_line,
		"Only the focused line is offered while collapsed"
	)
	_click(row.handoff_line)
	await _frames()
	_check(
		row._expanded and row._detail.visible and row._frame.visible and row._open.visible,
		"A click reveals the preview and the one Review action"
	)
	_check(row._open.text == "Review changes", "The revealed action wording is unchanged")
	_check(not row._quiet.visible and not row.ways.visible, "No duplicate review actions in chat")
	row.set_expanded(false)
	await _frames()
	row.handoff_line.grab_focus()
	_check(row.handoff_line.has_focus(), "Focus stays on the line")
	_key(KEY_ENTER)
	await _frames()
	_check(row._expanded, "Enter expands the settled line")
	row.set_expanded(false)
	await _frames()
	_key(KEY_SPACE)
	await _frames()
	_check(row._expanded, "Space expands the settled line too")
	UI_THEME.set_pref("reduce_motion", "on")
	UI_MOTION.set_enabled(true)
	row.set_expanded(false)
	row.set_expanded(true)
	_check(
		is_equal_approx(row._detail.modulate.a, 1.0),
		"Reduced motion reveals the detail instantly"
	)
	UI_THEME.set_pref("reduce_motion", "off")
	UI_MOTION.set_enabled(false)
	var shown: Array[int] = [0]
	panel.show_requested.connect(func() -> void: shown[0] += 1)
	row._open.pressed.emit()
	_check(shown[0] == 1, "Review changes hands off to the panel")
	_check(
		not row._expanded and not row._detail.visible and row.handoff_line.visible,
		"The handoff settles back to one line when the panel takes over"
	)
	card.set_outcome("success", "Change accepted")
	await _frames()
	_check(not row.visible, "The line leaves when the change is decided")
	_check(not row._expanded and not row.handoff_line.button_pressed, "Deciding resets the line")
	card.queue_free()
	await _frames()


## Several assets and a reviewer warning keep the concise card rather than the one line.
func _check_big(panel: PANEL, media: Array) -> void:
	var card: VBoxContainer = CARD.new("Door model and source")
	_host.add_child(card)
	card.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var second := (media[0] as Dictionary).duplicate(true)
	second["path"] = "art/sources/door_handle.blend"
	second["after"] = _image("handle-after.png", Color(0.3, 0.3, 0.35))
	panel.show_file_review("Door model and source", "", media + [second], [])
	card.set_ready(media + [second], panel)
	await _frames()
	var row: Control = card.review_row()
	_check(
		not row._collapsible and not row.handoff_line.visible and row._detail.visible,
		"Several assets keep the full card"
	)
	_check(row._open.visible and row._frame.visible, "The full card keeps its preview and handoff")
	_check(not row._accept.visible and not row._discard.visible, "No duplicate big-change decisions")
	panel.show_glance({"review_notes": [{"severity": "warn", "text": "The grain runs across"}]})
	await _frames()
	_check(
		not row._collapsible and row._open.visible,
		"A reviewer warning keeps the full card"
	)
	_check(not row._accept.visible and not row._discard.visible, "A warning adds no chat decisions")
	card.queue_free()
	await _frames()


## Variants are a bigger change even when every other fact says the change is simple.
func _check_variants() -> void:
	var review := WaysReview.new()
	_host.add_child(review)
	review.data = {
		"title": "Door model",
		"line": "Door wider",
		"count": 1,
		"simple": true,
		"variants": 2,
	}
	var card: VBoxContainer = CARD.new("Door model")
	_host.add_child(card)
	card.set_ready([], review)
	await _frames()
	var row: Control = card.review_row()
	_check(
		not row._collapsible and not row.handoff_line.visible and row._open.visible,
		"Variants keep the full card"
	)
	_check(not row._accept.visible and not row._discard.visible, "The panel owns their decisions")
	card.queue_free()
	review.queue_free()
	await _frames()


## Without a showable panel the card keeps its compact direct decisions, not a dead line.
func _check_fallback(media: Array) -> void:
	var plain := Control.new()
	_host.add_child(plain)
	var card: VBoxContainer = CARD.new("Door model")
	_host.add_child(card)
	card.set_ready(media, plain)
	await _frames()
	var row: Control = card.review_row()
	_check(
		not row._collapsible and not row.handoff_line.visible and row._detail.visible,
		"No one-line handoff without a panel"
	)
	_check(row._accept.visible and row._discard.visible and row.call("decidable"), "Fallback decides")
	card.queue_free()
	plain.queue_free()
	await _frames()
