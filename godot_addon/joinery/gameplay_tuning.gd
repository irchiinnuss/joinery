@tool
extends Node
## Compare a few platformer controls from the same starting level and seed.

const COMMAND := preload("command_job.gd")
const UI := preload("ui_components.gd")
const THEME := preload("ui_theme.gd")
const WIDTH_SCREEN := 0.9
const HEIGHT_SCREEN := 0.8

var dock: Control
var chat: Object
var _dialog: AcceptDialog
var _status: Label
var _body: VBoxContainer
var _scroll: ScrollContainer
var _controls: Dictionary = {}
var _initial_controls: Dictionary = {}
var _before: Dictionary = {}
var _job: RefCounted
var _action := ""
var _buttons: Array[Button] = []


func open() -> void:
	if is_instance_valid(_dialog):
		_dialog.grab_focus()
		_fit_dialog.call_deferred()
		return
	_dialog = AcceptDialog.new()
	_dialog.title = "Tune gameplay"
	_dialog.ok_button_text = "Close"
	_dialog.theme = THEME.build(dock)
	_dialog.wrap_controls = false
	_dialog.get_ok_button().theme_type_variation = "JoinerySecondaryButton"
	_dialog.confirmed.connect(_close)
	_dialog.canceled.connect(_close)
	_scroll = ScrollContainer.new()
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_scroll.follow_focus = true
	_scroll.accessibility_name = "Gameplay tuning settings"
	_dialog.add_child(_scroll)
	var gutter := MarginContainer.new()
	gutter.theme_type_variation = "JoineryGutter"
	gutter.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.add_child(gutter)
	_body = VBoxContainer.new()
	_body.theme_type_variation = "JoineryStack"
	gutter.add_child(_body)
	_status = UI.label("Reading the controller…", "", true)
	_status.accessibility_name = "Tuning status"
	_body.add_child(_status)
	dock.add_child(_dialog)
	_paint_dialog()
	UI.dialog_footer(_dialog)
	var target := _dialog_target()
	_dialog.min_size = Vector2i(target.x, 0)
	_dialog.popup_centered(target)
	_fit_dialog.call_deferred()
	_start("inspect", {})


## Keep the window inside the editor even when the form arrives after the first layout.
func _dialog_target() -> Vector2i:
	var screen := get_tree().root.get_visible_rect().size
	var preferred := THEME.dialog_size(dock, "doc")
	return Vector2i(
		maxi(1, mini(preferred.x, roundi(screen.x * WIDTH_SCREEN))),
		maxi(1, mini(preferred.y, roundi(screen.y * HEIGHT_SCREEN)))
	)


func _fit_dialog() -> void:
	await get_tree().process_frame
	if not is_instance_valid(_dialog) or not _dialog.visible:
		return
	var target := _dialog_target()
	var wanted := _body.get_combined_minimum_size().y + _dialog.get_contents_minimum_size().y
	var shortest := maxi(wanted, THEME.control_h(_dialog, "lg") * 4)
	target.y = mini(target.y, shortest)
	_dialog.min_size = Vector2i(target.x, 0)
	_dialog.reset_size()
	_dialog.size = target
	_dialog.move_to_center()


func _paint_dialog() -> void:
	var box := StyleBoxFlat.new()
	box.bg_color = _dialog.get_theme_color("surface", "Joinery")
	var pad := float(THEME.space(_dialog.get_ok_button(), 4))
	box.content_margin_left = pad
	box.content_margin_right = pad
	box.content_margin_top = pad
	box.content_margin_bottom = pad
	_dialog.add_theme_stylebox_override("panel", box)


func _start(action: String, after: Dictionary) -> void:
	if _job != null:
		return
	_action = action
	var args := ["tune", action, "--project", ProjectSettings.globalize_path("res://")]
	if action != "inspect":
		args.append_array(["--before", JSON.stringify(_before), "--after", JSON.stringify(after)])
	if action == "play":
		args.append_array(["--godot", OS.get_executable_path()])
	_job = COMMAND.joinery(PackedStringArray(), args)
	if _job == null:
		_status.text = "Joinery could not start the tuning command."
		return
	_busy(true)
	set_process(true)


func _process(_delta: float) -> void:
	if _job == null:
		set_process(false)
		return
	var reply: Dictionary = _job.call("poll")
	if reply.is_empty():
		return
	_job = null
	set_process(false)
	if not is_instance_valid(_dialog):
		return
	_busy(false)
	_status.show()
	var parsed: Dictionary = COMMAND.object(str(reply.get("output", "")))
	if int(reply.get("code", 1)) != 0:
		_status.text = str(parsed["error"]) if parsed.has("error") else (
			"Could not run the tuning preview. " + str(reply.get("error", "")).get_slice("\n", 0)
		)
	elif _action == "inspect" and not parsed.is_empty():
		_build_form(parsed)
	elif _action == "compare" and not parsed.is_empty():
		_render_measures(parsed)
	else:
		_status.text = "Preview closed."


func _busy(on: bool) -> void:
	for button: Button in _buttons:
		button.disabled = on
	for field: SpinBox in _controls.values():
		field.editable = not on


func _build_form(data: Dictionary) -> void:
	_before = data["values"]
	var intro := UI.label(
		"Play both versions from the same start. Your settings go to Review when you choose Keep tuning.",
		"", true
	)
	_body.add_child(intro)
	_body.move_child(intro, 0)
	_status.text = ""
	_status.hide()
	for parameter: Dictionary in data["parameters"]:
		var key := str(parameter["key"])
		var row := HBoxContainer.new()
		row.theme_type_variation = "JoineryRow"
		row.name = "Parameter_" + key
		_body.add_child(row)
		var label := UI.label(str(parameter["label"]), "", true)
		label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(label)
		var input := HBoxContainer.new()
		input.theme_type_variation = "JoineryRowTight"
		row.add_child(input)
		var control := SpinBox.new()
		control.name = "Value"
		control.accessibility_name = "%s in %s" % [label.text, parameter["unit"]]
		if key == "coyote_time":
			control.tooltip_text = "How long you can still jump after stepping off a ledge"
			label.tooltip_text = control.tooltip_text
		control.min_value = float(parameter["min"])
		control.max_value = float(parameter["max"])
		control.step = 0.001
		control.custom_arrow_step = float(parameter["step"])
		for state: String in ["normal", "read_only", "focus"]:
			control.add_theme_stylebox_override(state, control.get_theme_stylebox(state, "LineEdit"))
		control.value = float(_before[key])
		control.get_line_edit().add_theme_font_override("font", THEME.numeric_font(control))
		_initial_controls[key] = control.value
		control.value_changed.connect(_on_changed)
		_controls[key] = control
		input.add_child(control)
		var unit := UI.label(str(parameter["unit"]), "JoineryCaption")
		unit.name = "Unit"
		unit.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		input.add_child(unit)
		UI.bind_height(control, "md")
		_fit_number(control)
	var actions := VBoxContainer.new()
	actions.theme_type_variation = "JoineryTight"
	actions.name = "Actions"
	_body.add_child(actions)
	var previews := HBoxContainer.new()
	previews.theme_type_variation = "JoineryRow"
	previews.name = "Play"
	actions.add_child(previews)
	_button(previews, "Play original", _play.bind(false))
	_button(previews, "Play tuned", _play.bind(true))
	var decisions := HBoxContainer.new()
	decisions.theme_type_variation = "JoineryRow"
	decisions.name = "Decisions"
	actions.add_child(decisions)
	_button(decisions, "Measure", _compare)
	_button(decisions, "Keep tuning", _keep)
	_button(decisions, "Remember these values", _remember)
	_fit_dialog.call_deferred()


## SpinBox's native minimum leaves no room for its value. Include the formatted extrema and
## breathing room beside its arrows/insets; units live outside so they cannot squeeze the digits.
func _fit_number(control: SpinBox) -> void:
	var line := control.get_line_edit()
	var font := line.get_theme_font("font")
	var font_size := line.get_theme_font_size("font_size")
	var widest := 0.0
	for text: String in [line.text, str(control.min_value), str(control.max_value)]:
		widest = maxf(widest, font.get_string_size(text, HORIZONTAL_ALIGNMENT_LEFT, -1, font_size).x)
	control.custom_minimum_size.x = ceili(
		control.get_combined_minimum_size().x + widest + 2.0 * THEME.space(control, 3)
	)


func _button(row: Control, text: String, action: Callable) -> void:
	var button: Button
	match text:
		"Keep tuning":
			button = UI.primary(text)
			button.tooltip_text = "Send these settings to Review. Accept there to apply them."
		"Remember these values":
			button = UI.quiet(text)
			button.tooltip_text = "Draft a note about these values for future work on the player controller."
		_:
			button = UI.secondary(text)
	button.pressed.connect(action)
	_buttons.append(button)
	row.add_child(button)


func _changes() -> Dictionary:
	var changed := {}
	for key: String in _controls:
		var control: SpinBox = _controls[key]
		if not is_equal_approx(control.value, float(_initial_controls[key])):
			changed[key] = control.value
	return changed


func _on_changed(_value: float) -> void:
	_status.hide()


func _play(tuned: bool) -> void:
	_status.show()
	_status.text = "Starting tuned preview…" if tuned else "Starting original preview…"
	_start("play", _changes() if tuned else {})


func _compare() -> void:
	_status.show()
	_status.text = "Measuring the same jump and camera movement…"
	_start("compare", _changes())


func _render_measures(data: Dictionary) -> void:
	var before: Dictionary = data["before"]
	var after: Dictionary = data["after"]
	_status.text = (
		"Original → Tuned\nJump height %s → %s px\nAir time %s → %s s\nCamera lead %s → %s px"
		% [before.height, after.height, before.airtime, after.airtime, before.camera, after.camera]
	)
	_status.text += "\nRun distance %s → %s px" % [before.run_distance, after.run_distance]
	_status.text += "\nCoyote window %.2f → %.2f s" % [before.coyote, after.coyote]


func _keep() -> void:
	_status.show()
	var changes := _changes()
	if changes.is_empty():
		_status.text = "Change a setting before keeping it."
		return
	if chat == null or not chat.call("start_task", "", [], {
		"kind": "keep_tuning", "before": _before, "after": changes,
	}):
		_status.text = "Connect Journeyman to send these settings to Review."
		return
	_close()
	dock.call("show_status", "Tuning submitted. Accept it in Review to apply the settings.")


func _remember() -> void:
	_status.show()
	var changes := _changes()
	if changes.is_empty():
		_status.text = "Choose the tuning you want to remember first."
		return
	var prompt := dock.get("_prompt") as TextEdit
	if prompt != null and not prompt.text.strip_edges().is_empty():
		_status.text = "Send or clear the existing Journeyman draft first."
		return
	var words := PackedStringArray()
	for key: String in changes:
		words.append("%s %s" % [key.replace("_", " "), str(changes[key])])
	_close()
	dock.call(
		"fill_composer",
		"/remember for game/player/player.gd: Preferred platformer tuning is " + ", ".join(words) + "."
	)


func _close() -> void:
	if _job != null:
		if _action == "play":
			_job.call("close_pipes")
		else:
			_job.call("cancel")
		_job = null
	set_process(false)
	if is_instance_valid(_dialog):
		_dialog.hide()
		_dialog.queue_free()
	_dialog = null
	_scroll = null
	_buttons.clear()
	_controls.clear()
	_initial_controls.clear()


func _exit_tree() -> void:
	_close()
