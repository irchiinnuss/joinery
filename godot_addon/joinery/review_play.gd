@tool
extends Node
## Play the visible review without saving the open editor scene or deciding the change.

const RUNNER := preload("review_play.gd")
const COMMAND := preload("command_job.gd")
const SNAPSHOTS := "res://.joinery/review-play"

var _editor: EditorPlugin
var _panel: Control
var _scene := ""
var _change := ""
var _live := false
var _job: RefCounted
var _snapshot_path := ""
## The last preview's result (code, output, error), kept for [method describe].
var _last: Dictionary = {}


static func install(editor: EditorPlugin, panel: Control) -> Node:
	var player := RUNNER.new()
	player._editor = editor
	player._panel = panel
	panel.connect("play_requested", player._play)
	editor.add_child(player)
	player.set_process(false)
	return player


func show_change(review: Dictionary, live: bool) -> void:
	stop()
	_change = str(review.get("transaction_id", ""))
	_scene = ""
	_live = live
	if live:
		var edits: RefCounted = _editor.get("_edits")
		_scene = edits.root.scene_file_path
		if _scene.is_empty():
			_scene = "res://joinery_review_scene.tscn"
	else:
		for item: Dictionary in review.get("changes", []):
			var path := str(item.get("path", ""))
			if path.get_extension() in ["tscn", "scn"] and str(item.get("change")) != "deleted":
				_scene = "res://" + path
				break
			if path == "project.godot" or (
				path.get_extension() in ["gd", "cs", "gdshader", "tres"]
				and not str(ProjectSettings.get_setting("application/run/main_scene", "")).is_empty()
			):
				_scene = "main"
	_panel.call("_set_play_available", not _scene.is_empty())


func stop() -> void:
	if _job != null:
		_job.call("close_pipes")
		_job = null
	set_process(false)
	_remove_snapshot()


func _exit_tree() -> void:
	stop()


func _process(_delta: float) -> void:
	if _job == null:
		set_process(false)
		return
	var result: Dictionary = _job.call("poll")
	if result.is_empty():
		return
	_last = result
	stop()
	if int(result["code"]) != 0:
		var detail := str(result.get("error", ""))
		_editor.call("_status", "Play preview failed. " + detail.get_slice("\n", 0))


func _play() -> void:
	if _scene.is_empty() or not bool(_panel.get("pending")):
		return
	if _job != null:
		_editor.call("_status", "The play preview is already running.")
		return
	var snapshot := ""
	if _live:
		var edits: RefCounted = _editor.get("_edits")
		if not edits.pending():
			return
		snapshot = Crypto.new().generate_random_bytes(16).hex_encode()
		_snapshot_path = SNAPSHOTS.path_join(snapshot + ".tscn")
		var error: Error = edits.save_play_snapshot(_snapshot_path)
		if error != OK:
			_remove_snapshot()
			_editor.call("_status", "Could not pack the changed scene for play.")
			return
	_job = COMMAND.joinery(
		PackedStringArray(),
		[
			"review-play",
			"--project", ProjectSettings.globalize_path("res://"),
			"--godot", OS.get_executable_path(),
			"--scene", _scene,
			"--change", _change,
			"--snapshot", snapshot,
		]
	)
	if _job == null:
		_remove_snapshot()
		_editor.call("_status", "Could not start the play preview.")
		return
	_last = {}
	_editor.call("_status", "Opening the preview in a separate game window…")
	set_process(true)


## How the last play preview went, with everything it printed: why a game never opened.
func describe() -> String:
	if _job != null:
		var lines: PackedStringArray = _job.call("take_lines")
		var rest: PackedByteArray = _job.get("_stdout")
		var errors: PackedByteArray = _job.get("_stderr")
		return "Still running.\n%s\n%s\n%s" % [
			"\n".join(lines), rest.get_string_from_utf8(), errors.get_string_from_utf8()
		]
	if _last.is_empty():
		return "No preview ran."
	return "Exited with %d.\n%s\n%s" % [int(_last["code"]), _last["output"], _last["error"]]


func _remove_snapshot() -> void:
	if not _snapshot_path.is_empty():
		DirAccess.remove_absolute(_snapshot_path)
		_snapshot_path = ""
