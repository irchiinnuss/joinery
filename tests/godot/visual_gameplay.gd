extends RefCounted
## The visual suite's Play & Test dialogs: Tune gameplay, the Play & Test guide and a replay
## checkpoint. Copied beside visual_editor_test.gd by run_visual_suite.py; [param suite] is that
## test, whose `_shot`, `_check`, `_frames` and `_plugin` these use.

const TUNING := preload("res://addons/joinery/gameplay_tuning.gd")
const GUIDE := preload("res://addons/joinery/gameplay_help.gd")
const TRACE := preload("res://addons/joinery/review_replay_trace.gd")


## Open each dialog through its real entry path and capture it at the editor's current size.
static func screens(suite: Variant) -> void:
	var plugin: EditorPlugin = suite._plugin
	var dock: Control = plugin.get("_dock")
	var flow: Node = plugin.get("_flow")
	var tuning: Node = flow.get("_tuning") if flow != null else null
	if tuning == null:
		tuning = TUNING.new()
		tuning.dock = dock
		tuning.chat = plugin.get("_chat")
		plugin.add_child(tuning)
	tuning.open()
	var ready := false
	for _index in 600:
		await dock.get_tree().process_frame
		if tuning._controls.size() == 3 and tuning._job == null:
			ready = true
			break
	await suite._frames()
	suite._check(ready, "Tune gameplay must load its controller fields")
	var dialog: AcceptDialog = tuning._dialog
	if dialog != null:
		var window := dock.get_tree().root
		suite._check(
			dialog.position.x >= 0.0
			and dialog.position.y >= 0.0
			and dialog.position.x + dialog.size.x <= window.size.x
			and dialog.position.y + dialog.size.y <= window.size.y,
			"Tune gameplay must fit inside the editor window",
		)
		suite._check(
			tuning._controls.jump_velocity.value == 300.0,
			"Tune gameplay must show the controller's real jump speed",
		)
		await suite._shot("tune-gameplay", [dialog], dialog)
		tuning._close()
		await suite._frames()

	ProjectSettings.set_setting("autoload/BugReports", "*res://game/player/player.gd")
	ProjectSettings.set_setting("game/bug_reports/enabled", true)
	var guide := GUIDE.new()
	guide.open(dock, Callable())
	await suite._frames(8)
	await suite._shot("play-test-help", [guide], guide)
	guide.hide()
	guide.queue_free()
	await suite._frames()

	var host := Control.new()
	dock.add_child(host)
	var trace := {
		"name": "Yard Day replay",
		"frame": 128,
		"seconds": 2.13,
		"scene": "res://game/levels/yard.tscn",
		"states": [{"field": "vertical_velocity", "expected": "-420.0", "actual": "0.0"}],
		"last_press": {"frame": 126, "event": "jump pressed"},
		"inputs": [{"frame": 120, "event": "move right"}, {"frame": 126, "event": "jump pressed"}],
		"logs": [
			{"frame": 128, "kind": "ERROR", "message": "Fixture checkpoint divergence", "where": "player.gd"}
		],
	}
	var link := TRACE.button(host, trace, Callable())
	host.add_child(link)
	link.pressed.emit()
	await suite._frames(8)
	var checkpoint := host.find_child("ReplayCheckpoint", true, false) as AcceptDialog
	suite._check(checkpoint != null, "Replay evidence must open its checkpoint dialog")
	if checkpoint != null:
		await suite._shot("replay-checkpoint", [checkpoint], checkpoint)
		checkpoint.hide()
		checkpoint.queue_free()
	host.queue_free()
	await suite._frames()
