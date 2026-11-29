@tool
extends AcceptDialog
## A short guide at the point where the developer can start recording or tuning.

const UI := preload("ui_components.gd")
const THEME := preload("ui_theme.gd")


func open(dock: Control, tune: Callable) -> void:
	title = "Play & Test"
	ok_button_text = "Close"
	var scroll := ScrollContainer.new()
	scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	scroll.follow_focus = true
	add_child(scroll)
	var body := VBoxContainer.new()
	body.theme_type_variation = "JoineryStack"
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	scroll.add_child(body)
	if ProjectSettings.has_setting("autoload/BugReports") and bool(
		ProjectSettings.get_setting("game/bug_reports/enabled", true)
	):
		_section(
			body, "Capture what happened",
			"While playing from the editor, choose Capture this moment from the pause menu or press F8. "
			+ "Describe what you expected and attach the moment. Send the draft when you’re ready."
		)
		_section(
			body, "Save a playthrough as a test",
			"Start with Record gameplay, play through behavior you want to preserve, then capture it. "
			+ "Choose Save as replay test in the draft. Joinery verifies it before opening Review."
		)
		var record := UI.secondary("Record gameplay")
		record.tooltip_text = "Start from the main scene with recording on"
		record.pressed.connect(_go.bind(Callable(dock, "run_command").bind("/record")))
		body.add_child(record)
	else:
		_section(
			body, "Capture and replay tests",
			"These need the Joinery game core with bug reports enabled."
		)
	_section(
		body, "Try a change before accepting it",
		"In Review, choose Play preview to try the proposed change in a separate game window."
	)
	var controller := FileAccess.get_file_as_string("res://game/player/player.gd") if (
		FileAccess.file_exists("res://game/player/player.gd")
	) else ""
	if (
		controller.contains("@export var coyote_time:")
		and controller.contains("@export var jump_velocity:")
		and controller.contains("@export var look_ahead:")
	):
		_section(
			body, "Tune 2D platformer controls",
			"Compare jump speed, coyote time and camera look-ahead from the same starting level."
		)
		var button := UI.secondary("Tune gameplay")
		button.pressed.connect(_go.bind(tune))
		body.add_child(button)
	confirmed.connect(queue_free)
	canceled.connect(queue_free)
	dock.add_child(self)
	popup_centered(THEME.dialog_size(dock, "doc"))


func _section(body: VBoxContainer, heading: String, text: String) -> void:
	body.add_child(UI.label(heading, "JoineryTitle"))
	body.add_child(UI.label(text, "", true))


func _go(action: Callable) -> void:
	hide()
	queue_free()
	action.call()
