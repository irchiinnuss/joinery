extends SceneTree
## Hunk marks in the text diff, headless: one named, focusable button per hunk, a decided
## tally in the diff and the rail, H and S scoped to the focused diff (never while typing or
## behind a modal), reset on a new diff, in both layouts, and never a transaction decision.

const PANEL := preload("res://addons/joinery/review_panel.gd")
const DIFF := preload("res://addons/joinery/review_diff.gd")
const UI_THEME := preload("res://addons/joinery/ui_theme.gd")
const UI_MOTION := preload("res://addons/joinery/ui_motion.gd")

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
	_cache = OS.get_cache_dir().path_join("joinery-review-hunk-test")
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
	await _check_marks(panel)
	panel.clear()
	_host.queue_free()
	Engine.remove_meta("joinery_ui_config")
	Engine.remove_meta("joinery_ui_prefs")
	await _frames()
	print("review hunk: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


func _key_event(code: Key) -> InputEventKey:
	var event := InputEventKey.new()
	event.keycode = code
	event.physical_keycode = code
	event.pressed = true
	return event


func _key(code: Key) -> void:
	root.push_input(_key_event(code))
	var up := _key_event(code)
	up.pressed = false
	root.push_input(up)


func _check_marks(panel: PANEL) -> void:
	var diff := "\n".join([
		"--- scripts/door.gd",
		"+++ scripts/door.gd",
		"@@ -1,3 +1,3 @@",
		" keep",
		"-var speed := 1",
		"+var speed := 2",
		"@@ -10,3 +10,3 @@",
		" tail",
		"-var scale := 1",
		"+var scale := 2",
	])
	var listed: Array = [{"path": "scripts/door.gd", "change": "modified"}]
	panel.show_file_review("Tune the door", diff, [], listed)
	await _frames(4)
	var view: DIFF = panel._media.diff_view()
	var bar: Control = view._hunks
	var buttons: Array[Button] = bar._buttons
	var accepted: Array[int] = [0]
	var rejected: Array[int] = [0]
	var verdicts: Array[Dictionary] = []
	panel.accept_pressed.connect(func() -> void: accepted[0] += 1)
	panel.reject_pressed.connect(func() -> void: rejected[0] += 1)
	view.hunk_verdict_changed.connect(
		func(decision: Dictionary) -> void: verdicts.append(decision)
	)
	_check(view.hunk_decisions().size() == 2, "One decision per hunk: %s" % [view.hunk_decisions()])
	_check(buttons.size() == 2 and bar.visible, "Every hunk has a real button")
	_check(str(view.hunk_decisions()[0]["path"]) == "scripts/door.gd", "A hunk names its file")
	_check(str(view.hunk_decisions()[0]["line_range"]) == "L2", "A hunk names its line range")
	_check(int(view.hunk_decisions()[1]["hunk_index"]) == 1, "The second hunk has its own index")
	_check(bar._tally.text == "0 of 2 decided", "The tally starts undecided: " + bar._tally.text)
	_check(
		panel._summary.hunk_tally_text() == "0 of 2 hunks decided",
		"The rail repeats the tally: " + panel._summary.hunk_tally_text()
	)
	for index: int in buttons.size():
		_check(buttons[index].focus_mode == Control.FOCUS_ALL, "A hunk button takes the focus")
		_check(buttons[index].accessibility_name.contains("door.gd"), "Its name has the file")
		_check(
			buttons[index].accessibility_name.contains("L%d" % [index * 9 + 2]),
			"Its name has the lines: " + buttons[index].accessibility_name
		)
		_check(buttons[index].get_theme_stylebox("focus") != null, "Its focus has a ring")
	buttons[0].pressed.emit()
	await _frames()
	_check(str(view.hunk_decisions()[0]["verdict"]) == "accepted", "A click accepts one hunk")
	_check(buttons[0].text == "Accepted", "The button says Accepted, not just a colour")
	_check(bar._tally.text == "1 of 2 decided", "The tally follows the mark: " + bar._tally.text)
	_check(
		panel._summary.hunk_tally_text() == "1 of 2 hunks decided",
		"The rail follows the mark: " + panel._summary.hunk_tally_text()
	)
	_check(
		verdicts.size() == 1 and str(verdicts[0]["verdict"]) == "accepted",
		"A verdict change is signalled"
	)
	buttons[0].pressed.emit()
	_check(str(view.hunk_decisions()[0]["verdict"]) == "skipped", "Another click skips the hunk")
	_check(buttons[0].text == "Skipped — stays in Details", "Skipping says it stays in Details")
	buttons[0].pressed.emit()
	_check(str(view.hunk_decisions()[0]["verdict"]) == "undecided", "A third click clears the mark")
	buttons[1].grab_focus()
	_key(KEY_H)
	await _frames()
	_check(str(view.hunk_decisions()[1]["verdict"]) == "accepted", "H accepts the focused hunk")
	_key(KEY_S)
	await _frames()
	_check(str(view.hunk_decisions()[1]["verdict"]) == "skipped", "S skips the focused hunk")
	var marked := str(view.hunk_decisions()[1]["verdict"])
	for code: Key in [KEY_ENTER, KEY_SPACE, KEY_ESCAPE, KEY_BACKSPACE]:
		view._input(_key_event(code))
	await _frames()
	_check(
		str(view.hunk_decisions()[1]["verdict"]) == marked,
		"Hunk keys leave Enter, Space, Escape and Backspace alone"
	)
	var field := LineEdit.new()
	_host.add_child(field)
	field.grab_focus()
	view._input(_key_event(KEY_H))
	await _frames()
	_check(
		str(view.hunk_decisions()[1]["verdict"]) == marked,
		"H never marks a hunk while typing elsewhere"
	)
	field.queue_free()
	var modal := Window.new()
	modal.exclusive = true
	root.add_child(modal)
	modal.show()
	await _frames()
	_check(view._hunks._modal_open(), "An exclusive window is a modal")
	view._input(_key_event(KEY_H))
	await _frames()
	_check(
		str(view.hunk_decisions()[1]["verdict"]) == marked,
		"A modal blocks hunk keys"
	)
	modal.hide()
	root.remove_child(modal)
	modal.queue_free()
	_check(accepted[0] == 0 and rejected[0] == 0, "Hunk marks never decide the transaction")
	_check(panel.pending and panel._state == "review", "The review stays pending")
	view.show_diff(diff)
	await _frames(2)
	_check(str(view.hunk_decisions()[1]["verdict"]) == "skipped", "Showing the same diff keeps marks")
	var other := "\n".join([
		"--- scripts/window.gd",
		"+++ scripts/window.gd",
		"@@ -5 +5 @@",
		"-var width := 1",
		"+var width := 2",
	])
	panel.show_file_review("Resize the window", other, [], listed)
	await _frames(3)
	_check(view.hunk_decisions().size() == 1, "A new diff replaces the hunk strip")
	_check(str(view.hunk_decisions()[0]["verdict"]) == "undecided", "A new diff forgets the marks")
	_check(bar._tally.text == "0 of 1 decided", "The tally resets with the diff")
	root.size = Vector2i(1280, 720)
	_host.size = Vector2(1280, 720)
	await _frames(6)
	_check(view.mode() == "split", "A wide diff opens split")
	_check(view._hunks.is_visible_in_tree(), "Hunk buttons stay beside a split diff")
	view._hunks._buttons[0].grab_focus()
	UI_MOTION.set_enabled(true)
	UI_THEME.set_pref("reduce_motion", "on")
	_key(KEY_H)
	await _frames()
	_check(
		str(view.hunk_decisions()[0]["verdict"]) == "accepted",
		"H works in split with reduced motion"
	)
	_check(view._hunks._buttons[0].text == "Accepted", "The split button reads Accepted")
	UI_THEME.set_pref("reduce_motion", "off")
	UI_MOTION.set_enabled(false)
	root.size = Vector2i(900, 560)
	_host.size = Vector2(900, 560)
	await _frames(4)
