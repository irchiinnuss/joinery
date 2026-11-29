extends SceneTree
## Review opens the exact checkpoint evidence for done-when and held replay regressions.

const PANEL := preload("res://addons/joinery/review_panel.gd")

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _run() -> void:
	root.size = Vector2i(900, 520)
	var panel: PANEL = PANEL.new()
	root.add_child(panel)
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	await _check_replay_trace(panel)
	print("review replay trace: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


func _check_replay_trace(panel: PANEL) -> void:
	panel.show_file_review("Vault changes", "", [], [{"path": "game/door.gd"}])
	var trace := {
		"name": "vault", "frame": 60, "seconds": 1.0, "reference": "Recording",
		"states": [{"field": "vault", "expected": "locked", "actual": "open"}],
		"last_press": {"frame": 5, "event": "ui_accept pressed"},
		"logs": [{"frame": 5, "kind": "print", "message": "Vault opened."}],
		"probe": [{"frame": 60, "grounded": false, "vertical_velocity": -300,
			"jump_pressed": true, "jump_accepted": true}],
	}
	var attached: Array[Dictionary] = []
	panel.fix_replay_requested.connect(func(moment: Dictionary) -> void: attached.append(moment))
	panel.show_glance({"done_when": [
		{"text": "Vault requires the key", "status": "fail", "evidence": "Diverged", "trace": trace}
	]})
	await process_frame
	var button := panel.find_child("ReplayTrace", true, false) as Button
	_check(button != null and button.text.contains("frame 60"), "Review links to the failed frame")
	if button == null:
		return
	button.pressed.emit()
	await process_frame
	var dialog := panel.find_child("ReplayCheckpoint", true, false) as AcceptDialog
	var evidence := dialog.get_node_or_null("ReplayEvidence") as TextEdit if dialog else null
	_check(
		evidence != null and "locked" in evidence.text and "open" in evidence.text
		and "[5] ui_accept pressed" in evidence.text and "Vault opened." in evidence.text
		and "jump accepted" in evidence.text,
		"The replay dialog shows both states, the input and the game log"
	)
	if dialog != null:
		dialog.custom_action.emit(&"fix")
	_check(attached == [trace], "Fix this moment passes the exact checkpoint to the composer")
	panel.show_file_review("Held replay regression", "", [], [{"path": "game/door.gd"}])
	panel.show_glance({"replay_traces": [trace]})
	await process_frame
	_check(panel.find_child("ReplayTrace", true, false) != null, "Held checks show a trace link")
