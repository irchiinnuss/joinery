extends SceneTree

const SLASH := preload("res://addons/joinery/slash_commands.gd")
const GUIDE := preload("res://addons/joinery/gameplay_help.gd")
const THEME := preload("res://addons/joinery/ui_theme.gd")
const LARGE_FONT_SIZE := 18


class Dock:
	extends Control

	var status := ""
	var command := ""
	var _prompt := TextEdit.new()

	func _ready() -> void:
		add_child(_prompt)

	func fill_composer(text: String) -> void:
		_prompt.text = text

	func show_status(text: String) -> void:
		status = text

	func run_command(entry: String) -> void:
		command = entry


class Chat:
	extends RefCounted

	var sent := {}

	func start_task(_text: String, _targets: Array, data: Dictionary) -> bool:
		sent = data.duplicate(true)
		return true


class InspectTuning:
	extends "res://addons/joinery/gameplay_tuning.gd"

	var inspect_data: Dictionary

	func _start(action: String, _after: Dictionary) -> void:
		_action = action
		# The real inspect answer arrives after popup_centered; reproduce that ordering.
		_build_form.call_deferred(inspect_data)


var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _frames(count := 4) -> void:
	for _index: int in range(count):
		await process_frame


func _inspect_data() -> Dictionary:
	return {
		"values": {"jump_velocity": 300.0, "coyote_time": 0.105, "look_ahead": 24.0},
		"parameters": [
			{"key": "jump_velocity", "label": "Jump speed", "min": 100, "max": 600,
				"step": 5, "unit": "px/s"},
			{"key": "coyote_time", "label": "Coyote time", "min": 0, "max": 0.35,
				"step": 0.01, "unit": "s"},
			{"key": "look_ahead", "label": "Camera look-ahead", "min": 0, "max": 100,
				"step": 1, "unit": "px"},
		],
	}


func _new_dock() -> Dock:
	var dock := Dock.new()
	dock.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.add_child(dock)
	return dock


func _open_tuning(dock: Control, data: Dictionary) -> InspectTuning:
	var tuning := InspectTuning.new()
	tuning.dock = dock
	tuning.inspect_data = data
	root.add_child(tuning)
	tuning.open()
	return tuning


func _run() -> void:
	root.size = Vector2i(1024, 720)
	var theme := Theme.new()
	theme.default_font_size = LARGE_FONT_SIZE
	root.theme = theme
	var config := OS.get_cache_dir().path_join("joinery-gameplay-tuning-test/journeyman.cfg")
	DirAccess.remove_absolute(config)
	Engine.set_meta("joinery_ui_config", config)
	Engine.remove_meta("joinery_ui_prefs")
	_check(THEME.set_pref("text_size", "Large") == OK, "Tune tests can select Large text")
	await _frames(3)
	var data := _inspect_data()
	for screen: Vector2i in [Vector2i(1024, 600), Vector2i(1024, 720)]:
		await _check_layout(data, screen)
	await _check_behavior(data)
	THEME.set_pref("text_size", "Normal")
	Engine.remove_meta("joinery_ui_config")
	Engine.remove_meta("joinery_ui_prefs")
	if not _failed:
		print("gameplay tuning: ok")
	else:
		push_error("Tune gameplay layout, actions, or transaction behavior regressed.")
	quit(0 if not _failed else 1)


func _check_layout(data: Dictionary, screen: Vector2i) -> void:
	root.size = screen
	await _frames(3)
	var dock := _new_dock()
	var tuning := _open_tuning(dock, data)
	await _frames(6)
	var dialog := tuning._dialog as AcceptDialog
	_check(dialog != null and dialog.visible, "Tune opens at %s" % screen)
	if dialog == null:
		tuning._close()
		dock.queue_free()
		return
	_check(dock.get_theme_default_font_size() == LARGE_FONT_SIZE, "Tune tests use Large text")
	_check(tuning._controls.size() == 3 and tuning._buttons.size() == 5, "The async form settles")
	var room := root.get_visible_rect()
	var bounds := Rect2(dialog.position, dialog.size)
	_check(room.encloses(bounds), "Tune fits %s: %s in %s" % [screen, bounds, room])
	_check(
		bounds.size.x <= screen.x * 0.9 + 1.0 and bounds.size.y <= screen.y * 0.8 + 1.0,
		"Tune respects the editor window caps at %s: %s" % [screen, bounds.size]
	)
	_check(
		bounds.size.y <= tuning._body.get_combined_minimum_size().y
			+ dialog.get_contents_minimum_size().y + 1.0,
		"Tune fits its content height instead of leaving an empty band at %s" % screen
	)
	var center := Vector2(
		absf(dialog.position.x - (screen.x - dialog.size.x) / 2.0),
		absf(dialog.position.y - (screen.y - dialog.size.y) / 2.0)
	)
	_check(center.x <= 1.0 and center.y <= 1.0, "Tune is re-centered at %s: %s" % [screen, center])
	var close := dialog.get_ok_button()
	_check(
		close.is_visible_in_tree() and room.encloses(close.get_global_rect()),
		"Close is on screen at %s: %s" % [screen, close.get_global_rect()]
	)
	_check(close.theme_type_variation == "JoinerySecondaryButton", "Close is secondary")
	var footer := close.get_parent() as HBoxContainer
	_check(
		footer != null and footer.has_meta("_joinery_footer"),
		"Tune uses the shared Joinery dialog footer"
	)
	_check(dialog.has_theme_stylebox_override("panel"), "Tune uses the shared dialog surface")
	var scroll := tuning._scroll as ScrollContainer
	_check(
		scroll != null and scroll.horizontal_scroll_mode == ScrollContainer.SCROLL_MODE_DISABLED
			and scroll.size_flags_vertical == Control.SIZE_EXPAND_FILL,
		"The tuning form scrolls vertically without horizontal overflow"
	)
	_check_number(tuning, "jump_velocity", 300.0, "px/s", screen)
	_check_number(tuning, "coyote_time", 0.105, "s", screen)
	_check_number(tuning, "look_ahead", 24.0, "px", screen)
	_check_actions(tuning, screen)
	tuning._close()
	dock.queue_free()
	await _frames(2)


func _check_number(
	tuning: Node, key: String, value: float, unit: String, screen: Vector2i
) -> void:
	var field := tuning._controls.get(key) as SpinBox
	_check(field != null, "%s has a numeric field at %s" % [key, screen])
	if field == null:
		return
	var line := field.get_line_edit()
	_check(is_equal_approx(field.value, value), "%s keeps its value at %s" % [key, screen])
	if key == "jump_velocity":
		_check("300.0" in line.text, "Jump speed renders 300.0, not a clipped 0.0")
	var font := line.get_theme_font("font")
	var font_size := line.get_theme_font_size("font_size")
	var text_width := font.get_string_size(line.text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x
	var arrows := 0.0
	for child: Node in field.get_children():
		if child is Button:
			arrows += (child as Button).get_combined_minimum_size().x
	var box := field.get_theme_stylebox("normal")
	var insets := float(box.get_margin(SIDE_LEFT) + box.get_margin(SIDE_RIGHT))
	_check(
		field.custom_minimum_size.x >= text_width + arrows + insets,
		"%s minimum width includes its value, arrows, and insets at %s" % [key, screen]
	)
	var line_box := line.get_theme_stylebox("normal")
	var line_insets := float(line_box.get_margin(SIDE_LEFT) + line_box.get_margin(SIDE_RIGHT))
	_check(
		line.size.x >= text_width + line_insets,
		"%s shows its full formatted value at %s: %.1f available, %.1f needed" % [
			key, screen, line.size.x, text_width + line_insets
		]
	)
	var unit_label := field.get_parent().find_child("Unit", true, false) as Label
	_check(
		field.suffix.is_empty() and unit_label != null and unit_label.text == unit,
		"%s keeps %s outside the digits" % [key, unit]
	)


func _check_actions(tuning: Node, screen: Vector2i) -> void:
	var expected := {
		"Play original": "JoinerySecondaryButton",
		"Play tuned": "JoinerySecondaryButton",
		"Measure": "JoinerySecondaryButton",
		"Keep tuning": "JoineryPrimaryButton",
		"Remember these values": "JoineryQuietButton",
	}
	var seen := {}
	var primary_count := 0
	var play_parent: Node = null
	for button: Button in tuning._buttons:
		seen[button.text] = true
		_check(
			expected.get(button.text, "") == button.theme_type_variation,
			"%s has the right action style at %s: %s" % [
				button.text, screen, button.theme_type_variation
			]
		)
		if button.theme_type_variation == "JoineryPrimaryButton":
			primary_count += 1
		if button.text.begins_with("Play "):
			if play_parent == null:
				play_parent = button.get_parent()
			_check(button.get_parent() == play_parent, "The two Play actions stay grouped")
	_check(seen.size() == 5, "Tune has all five actions at %s" % screen)
	_check(primary_count == 1, "Keep tuning is the only primary action at %s" % screen)
	_check(
		play_parent is HBoxContainer and (play_parent as HBoxContainer).name == "Play",
		"Play original and Play tuned share one row"
	)


func _check_behavior(data: Dictionary) -> void:
	root.size = Vector2i(1024, 720)
	await _frames(2)
	var dock := _new_dock()
	var chat := Chat.new()
	var tuning := _open_tuning(dock, data)
	tuning.chat = chat
	await _frames(6)
	var ok: bool = SLASH.COMMANDS.has("/tune") and tuning._changes().is_empty()
	tuning._controls.jump_velocity.value = 325.0
	tuning._keep()
	ok = ok and chat.sent.get("kind") == "keep_tuning"
	ok = ok and chat.sent.get("after") == {"jump_velocity": 325.0}
	_check(ok, "Tune keeps only changed values and submits them to Review")
	tuning.queue_free()
	await _frames(2)

	tuning = _open_tuning(dock, data)
	tuning.chat = chat
	await _frames(6)
	tuning._controls.coyote_time.value = 0.13
	dock._prompt.text = "Keep this unrelated draft"
	tuning._remember()
	_check(dock._prompt.text == "Keep this unrelated draft", "Remember preserves an existing draft")
	dock._prompt.clear()
	tuning._remember()
	_check(
		dock._prompt.text.begins_with("/remember for game/player/player.gd:"),
		"Remember these values drafts the preference command"
	)
	# The public guide starts recording through the normal editor command.
	ProjectSettings.set_setting("autoload/BugReports", "*res://fixture.gd")
	var guide := GUIDE.new()
	guide.open(dock, Callable(tuning, "open"))
	for button: Button in guide.find_children("*", "Button", true, false):
		if button.text == "Record gameplay":
			button.pressed.emit()
			break
	_check(dock.command == "/record", "The public gameplay guide still starts recording")
	guide.queue_free()
	tuning.queue_free()
	dock.queue_free()
	await _frames(2)
