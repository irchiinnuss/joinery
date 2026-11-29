extends SceneTree
## The header's review chip, headless: it appears only while a change waits for review, names the
## count for screen readers, hands off to the Review panel without duplicating its decisions,
## settles to the outcome, and keeps its focus ring and its place in a 340 px header in both themes.

const UI_THEME := preload("res://addons/joinery/ui_theme.gd")
const UI_MOTION := preload("res://addons/joinery/ui_motion.gd")
const DOCK := preload("res://addons/joinery/journeyman_dock.gd")

## A stand-in Review panel: the chip's job is the handoff, not the panel's own rendering.
class FakeReview extends Control:
	signal accept_pressed
	signal reject_pressed
	signal show_requested
	signal part_picked(part: Dictionary)
	var shows := 0

	func show_scene_review(_summary: String, _count: int) -> void:
		pass

	func show_file_review(_summary: String, _diff: String, _media: Array, _changes: Array) -> void:
		shows += 1

	func set_details_open(_on: bool) -> void:
		pass

	func clear() -> void:
		pass

	func show_result(_accepted: bool, _message: String) -> void:
		pass

	func arrive_from(_rect: Rect2) -> void:
		pass

	func set_applying(_on: bool) -> void:
		pass

	func glance() -> Dictionary:
		return {}

	func request_show() -> void:
		pass

	func show_error(_text: String) -> void:
		pass


## The real dock, with only its Review panel swapped: no panel rendering in this widget case.
class TestDock extends DOCK:
	func _make_review() -> Control:
		return FakeReview.new()


var _failed := false
var _host: Control
var _chat: Control
var _header: Node
var _chip: Button
var _panel: Control
var _reviews := 0
var _cache: String


func _initialize() -> void:
	_cache = OS.get_cache_dir().path_join("joinery-review-chip-test")
	DirAccess.make_dir_recursive_absolute(_cache)
	var config := _cache.path_join("journeyman.cfg")
	DirAccess.remove_absolute(config)
	Engine.set_meta("joinery_ui_config", config)
	Engine.remove_meta("joinery_ui_prefs")
	UI_THEME.set_pref("text_size", "Normal")
	UI_MOTION.set_enabled(false)
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _frames(count := 2) -> void:
	for index: int in count:
		await process_frame


func _luminance(value: Color) -> float:
	var channels: Array[float] = []
	for channel: float in [value.r, value.g, value.b]:
		channels.append(
			channel / 12.92 if channel <= 0.04045 else pow((channel + 0.055) / 1.055, 2.4)
		)
	return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


func _contrast(a: Color, b: Color) -> float:
	var lighter := _luminance(a)
	var darker := _luminance(b)
	return (maxf(lighter, darker) + 0.05) / (minf(lighter, darker) + 0.05)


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


func _run() -> void:
	root.size = Vector2i(340, 760)
	_host = Control.new()
	_host.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_host.theme = Theme.new()
	_host.theme.set_color("base_color", "Editor", Color("f7f6f3"))
	root.add_child(_host)
	_chat = TestDock.new()
	_chat.min_em = _chat.SHARED_MIN_EM
	_host.add_child(_chat)
	_chat.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_chat.review_requested.connect(func() -> void: _reviews += 1)
	await _frames()
	_chat.set_chat_agent("codex")
	_chat.set_chat_state("connected", "Codex connected")
	await _frames()
	# Behind the chat: the panel can take focus, without covering the chip's hit target.
	_panel = _chat.take_review_panel()
	_panel.focus_mode = Control.FOCUS_ALL
	_host.add_child(_panel)
	_panel.show()
	_host.move_child(_panel, 0)
	_header = _chat.get("_header")
	_chip = _header.get("review_chip")
	_check(_chip != null, "The header has a review chip")
	_check(not _chip.is_visible_in_tree(), "An idle header is quiet")

	# A plain chat message never shows it.
	_chat.show_agent_message("Just talking, no change yet.")
	await _frames()
	_check(not _chip.is_visible_in_tree(), "A plain chat message shows no chip")

	# Two pending assets: the chip names both, is focusable and hands off on a click.
	_chat.show_file_review(
		"Widen the door",
		"~ art/props/door.blend",
		[{"path": "art/props/door.glb"}, {"path": "art/props/hinge.glb"}]
	)
	await _frames()
	_check(_reviews >= 1, "A ready review asks to open the panel by itself")
	_check(_chip.is_visible_in_tree(), "A pending review shows the chip")
	_check(_chip.text == "2 to review ›", "The chip names the count: " + _chip.text)
	_check(_header.get("review_chip_count") == 2, "The header keeps the pending count")
	_check(_chip.accessibility_name.contains("2"), "The accessible name includes the count")
	_check(not _chip.tooltip_text.is_empty(), "The chip has a tooltip")
	_check(_chip.focus_mode == Control.FOCUS_ALL, "The chip is keyboard focusable")
	var ring := _chip.get_theme_stylebox("focus") as StyleBoxFlat
	_check(
		ring != null and ring.get_border_width(SIDE_LEFT) > 0,
		"The chip has a visible focus ring"
	)
	_chip.grab_focus()
	_check(_chip.has_focus(), "The chip takes keyboard focus")
	await _check_layout()

	var before := _reviews
	_click(_chip)
	await _frames()
	_check(
		_reviews == before + 1, "A click hands off once (%d -> %d)" % [before, _reviews]
	)
	_check(
		_panel.has_focus(),
		"The handoff focuses the Review panel (visible=%s, focus=%s)" % [
			_panel.is_visible_in_tree(), _panel.has_focus()
		]
	)
	_check(
		not _chip.disabled and _chip.text == "2 to review ›",
		"The chip stays a handoff, not a decision"
	)
	await _check_themes()

	# The decision settles the chip, then a new review replaces the outcome.
	_chat.hide_edit_review("Change accepted", "success")
	await _frames()
	_check(_chip.is_visible_in_tree(), "The chip settles on accept")
	_check(_chip.text == "2 accepted ✓", "The settled chip names the count: " + _chip.text)
	_check(_chip.accessibility_name.contains("2"), "The settled name keeps the count")
	_chat.show_file_review("Add a hinge", "", [{"path": "art/props/hinge.glb"}])
	await _frames()
	_check(_chip.text == "1 to review ›", "A new review replaces the outcome")
	_chat.hide_edit_review("Change discarded", "rejected")
	await _frames()
	_check(_chip.text == "Change discarded", "A discard settles the chip")
	_chat.hide_edit_review("", "info")
	await _frames()
	_check(not _chip.is_visible_in_tree(), "Closing with no review clears the chip")
	_chat.hide_edit_review("Change kept without asking", "success")
	await _frames()
	_check(not _chip.is_visible_in_tree(), "A kept-without-asking change shows no chip")
	_chat.show_agent_message("All done.")
	await _frames()
	_check(not _chip.is_visible_in_tree(), "A later plain message leaves it hidden")

	# Reduced motion: the chip arrives at rest, with no tween to wait out.
	UI_THEME.set_pref("reduce_motion", "on")
	UI_MOTION.set_enabled(true)
	_chat.show_file_review("One more", "", [{"path": "art/props/knob.glb"}])
	_check(is_equal_approx(_chip.modulate.a, 1.0), "Reduced motion shows the chip at once")
	UI_THEME.set_pref("reduce_motion", "off")
	UI_MOTION.set_enabled(false)
	_chat.hide_edit_review("", "info")
	Engine.remove_meta("joinery_ui_config")
	Engine.remove_meta("joinery_ui_prefs")
	_host.free()
	await _frames()
	print("review chip: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


## The chip shares the narrow header with the ring and its Details/Plain switch, without a clip.
func _check_layout() -> void:
	var usage: Control = _header.get("usage")
	usage.call(
		"show_usage",
		{"context_used": 50, "context_window": 100, "context_categories": {}}
	)
	await _frames(2)
	var switch: Button = _header.get("detail_switch")
	_check(usage.is_visible_in_tree(), "The context ring shows beside the chip")
	_check(switch.is_visible_in_tree(), "The Details/Plain switch shows beside the chip")
	_check(_chip.get_parent() != _header.get("row"), "The chip stays out of the header's icon row")
	var dock := _chat.get_global_rect()
	var right := dock.end.x - float(UI_THEME.gutter(_chat))
	var chip_rect := _chip.get_global_rect()
	var switch_rect := switch.get_global_rect()
	_check(
		chip_rect.position.x >= dock.position.x - 0.5
			and chip_rect.end.x <= right + 1.0 and chip_rect.size.x > 0.0,
		"The chip fits 340 px, from %.0f to %.0f (%.0f wide)" % [
			chip_rect.position.x, chip_rect.end.x, chip_rect.size.x
		]
	)
	_check(chip_rect.end.y <= dock.end.y + 0.5, "The chip stays inside the header")
	_check(switch_rect.end.x <= right + 1.0, "The switch still fits with the chip shown")
	_check(
		chip_rect.end.y <= switch_rect.position.y + 1.0,
		"The chip and the switch keep their own lines"
	)


## The focus ring and the quiet link's text stay legible in both editor themes.
func _check_themes() -> void:
	for mode: String in ["dark", "light"]:
		UI_THEME.set_pref("theme", mode)
		await _frames(2)
		var focus := _chip.get_theme_stylebox("focus") as StyleBoxFlat
		_check(
			focus != null and focus.get_border_width(SIDE_LEFT) > 0,
			"The focus ring shows in the %s theme" % mode
		)
		var colors: Dictionary = UI_THEME.palette(_chip)
		var ratio := _contrast(_chip.get_theme_color("font_color"), colors["surface"])
		_check(ratio >= 3.0, "%s chip text reads at %.2f:1" % [mode, ratio])
		var chip_rect := _chip.get_global_rect()
		_check(chip_rect.end.x <= _chat.get_global_rect().end.x + 0.5, "%s chip fits" % mode)
	UI_THEME.set_pref("theme", "match")
