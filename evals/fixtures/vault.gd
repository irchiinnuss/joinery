extends Node

var save_id := "vault"
var key := false
var opened := false
var tick := 0
var recording := false

func _ready() -> void:
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--joinery-record="):
			recording = true

func _physics_process(_delta: float) -> void:
	if not recording:
		return
	tick += 1
	if tick == 5 or tick == 165:
		_press(&"ui_accept")
	if tick == 85:
		_press(&"ui_select")

func _press(action: StringName) -> void:
	var press := InputEventAction.new()
	press.action = action
	press.pressed = true
	Input.parse_input_event(press)
	var release := InputEventAction.new()
	release.action = action
	Input.parse_input_event(release)

func _input(event: InputEvent) -> void:
	if event.is_action_pressed(&"ui_select"):
		key = true
	if event.is_action_pressed(&"ui_accept") and key:
		print("Vault opened.")
		opened = true

func save_state() -> Dictionary:
	return {"key": key, "open": opened}
