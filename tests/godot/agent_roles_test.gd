extends SceneTree
## Reviewer and debugger agents in the editor: the reviewer's notes reach the review's notes
## line, "/debug" and the offer after a new error in Output, a debugging
## task's card, and the Reviewer agent switch in settings.

const DOCK_PATH := "res://addons/joinery/journeyman_dock.gd"
const JOB_SOURCE := """extends RefCounted
var lines: Array[Dictionary] = []
func send_line(line: String) -> void:
	lines.append(JSON.parse_string(line))
func take_lines() -> Array:
	return []
func poll() -> Dictionary:
	return {}
func close_pipes() -> void:
	pass
"""
## An error as Godot's Output shows it; built here so this test's own output has none.
var _error := "SCRIPT" + " ERROR: Invalid call. Nonexistent function 'jump' in base 'Node2D'."
var _failed := false
var _output := ""


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _button(node: Node, text: String) -> Button:
	for found: Node in node.find_children("", "Button", true, false):
		if (found as Button).text == text and (found as Button).is_visible_in_tree():
			return found as Button
	return null


func _sent(job: RefCounted, kind: String) -> Dictionary:
	var lines: Array[Dictionary] = job.get("lines")
	for index in range(lines.size() - 1, -1, -1):
		if str(lines[index].get("kind", "")) == kind:
			return lines[index]
	return {}


func _run() -> void:
	load("res://addons/joinery/ui_motion.gd").call("set_enabled", false)
	await _debugging()
	_reviewer_setting()
	await process_frame
	print("agent roles: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


## A reviewer note from the host's file_preview (joinery/turn.py) reaches the review panel's
## notes line; a skipped reviewer joins its status.
func _review_notes(backend: Node) -> void:
	var tab: Control = load("res://addons/joinery/review_tab.gd").new()
	tab.set("cli_enabled", false)
	root.add_child(tab)
	tab.call("follow", backend)
	var preview := {
		"kind": "file_preview",
		"task_id": "t9",
		"transaction_id": "rv",
		"summary": "A lamp",
		"diff": "+lamp",
		"changes": [{"path": "lamp.tscn", "change": "created"}],
		"checks": {"ran": ["references"], "skipped": []},
		"review_notes":
		[
			{"severity": "info", "text": "Scale matches the bible."},
			{
				"severity": "warn",
				"text": "The shade is brighter than the palette.",
				"file": "lamp.tscn"
			},
		],
		"reviewer": {"status": "reviewed", "rounds": 1, "elapsed_s": 31.0},
		"reviewer_status": "reviewed",
	}
	backend.call("_handle", preview)
	tab.call("show_task", "rv")
	await process_frame
	var tasks: Object = tab.get("_tasks")
	var panel: Object = tasks.get("panel")
	var summary: Object = panel.get("_summary")
	_check(
		str(summary.call("notes_text")).begins_with("The shade is brighter than the palette."),
		"The reviewer's worst note is the panel's line: %s" % summary.call("notes_text")
	)
	_check(not (panel.get("_accept") as Button).disabled, "The user still decides")
	preview["transaction_id"] = "rv2"
	preview["review_notes"] = []
	preview["reviewer"] = {"status": "timeout", "rounds": 0, "elapsed_s": 105.0}
	preview["reviewer_status"] = "timeout"
	backend.call("_handle", preview)
	tab.call("show_task", "rv2")
	await process_frame
	_check(
		str(summary.call("status_text")).contains("Reviewer ran out of time"),
		"A timed-out reviewer says so: %s" % summary.call("status_text")
	)
	tab.queue_free()
	await process_frame


func _debugging() -> void:
	var dock: Control = load(DOCK_PATH).new()
	root.add_child(dock)
	dock.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	await process_frame
	var backend: Node = load("res://addons/joinery/chat_bridge.gd").new()
	dock.add_child(backend)
	var fake := GDScript.new()
	fake.source_code = JOB_SOURCE
	fake.reload()
	var job: RefCounted = fake.new()
	backend.set("_job", job)
	backend.call("_handle", {"kind": "connection", "state": "connected", "parallel": 3})
	backend.set("_job", job)
	dock.call("set_chat_state", "connected", "")
	await _review_notes(backend)
	var tasks: Control = dock.get("_tasks")
	var watcher: Node = tasks.find_child("Debugging", false, false)
	_check(watcher != null, "The sidebar watches Output for errors")
	if watcher == null:
		return
	watcher.set("output_source", func() -> String: return _output)
	watcher.set("log_source", func() -> String: return "game log tail")
	# As when the sidebar opens: what Output already shows is where reading starts.
	watcher.set("_read", -1)
	var transcript: Object = dock.get("_transcript")

	# "/debug" with nothing reported yet says so.
	dock.call("run_command", "/debug")
	_check(str(transcript.get("_log")).contains("No error to debug yet"), "/debug needs an error")
	_check(_sent(job, "debug_start").is_empty(), "…and starts nothing")

	# Errors already in Output when the sidebar opened are not sent or offered.
	_output = "Godot Engine v4.7\n" + _error + "\n"
	watcher.call("poll")
	_check(_sent(job, "errors_seen").is_empty(), "Old errors aren't sent")
	_check(str(watcher.call("offer_text")).is_empty(), "Old errors aren't offered")

	# New Output goes to the host, which groups it; nothing is offered before it answers.
	_output += "Running the game\n" + _error + "\n   at: _process (res://player.gd:12)\n"
	watcher.call("poll")
	var seen := _sent(job, "errors_seen")
	_check(
		(
			str(seen.get("source", "")) == "output"
			and str(seen.get("text", "")).contains("player.gd:12")
		),
		"New Output goes to the host: %s" % seen
	)
	_check(str(watcher.call("offer_text")).is_empty(), "The host decides what is offered")

	await _game_log(watcher, job)

	# The host's list: the editor's Errors panel (from its rail icon), never a card in the
	# conversation. Here it stands where the plugin would put it.
	var panel: Control = load("res://addons/joinery/errors_card.gd").new()
	root.add_child(panel)
	panel.size = Vector2(800, 600)
	var group := {
		"id": "g1",
		"kind": "error",
		"message": "Invalid call. Nonexistent function 'jump' in base 'Node2D'.",
		"label": "Invalid call. Nonexistent function 'jump' in base 'Node2D'. (player.gd:12)",
		"place": "player.gd:12",
		"count": 2,
		"status": "open",
		"line": _error,
	}
	var listed := {"kind": "errors", "mode": "ask", "groups": [group], "offer": group}
	backend.call("_handle", listed)
	backend.call("_handle", listed)
	var list_card: Control = tasks.get("errors_card")
	_check(list_card == panel and bool(panel.call("shown")), "The Errors panel lists it")
	_check(not dock.is_ancestor_of(panel), "Not a card in the sidebar")
	var badge := [panel.get("badge_text"), panel.get("badge_state")]
	_check(badge == ["1", "errors"], "The rail icon counts it: %s" % [badge])
	if list_card != null:
		_check((list_card.call("row_texts") as PackedStringArray).size() == 1, "One row per error")
		_check(str(list_card.get("headline").text) == "1 console error", "Its headline counts")
		_check(_button(list_card, "Fix") != null, "Its row offers Fix")
	# One place to act on it: the card. The conversation offers nothing beside it.
	_check(str(watcher.call("offer_text")).is_empty(), "Listed, the error is not offered twice")
	_check(
		(transcript.call("offer_texts") as PackedStringArray).is_empty(), "No second offer in chat"
	)
	_check(_button(dock, "Debug") == null, "One verb for it: Fix, never Debug")
	_check(_button(panel, "Always fix errors like this") != null, "The panel can turn on auto")
	# /debug sends the error with what is around it.
	watcher.call("debug", "", group)
	var started := _sent(job, "debug_start")
	_check(str(started.get("error", "")) == _error, "The error line goes to the host")
	_check(str(started.get("group_id", "")) == "g1", "With the error it fixes")
	_check(
		str(started.get("output", "")).contains("res://player.gd:12"), "With the Output around it"
	)
	_check(str(started.get("log", "")) == "game log tail", "And the game's log")

	# "Always fix errors like this": the project switches to auto, starting with the first that
	# waits.
	var second := group.duplicate()
	second.merge({"id": "g2", "label": "Node not found (hud.gd:7)", "place": "hud.gd:7"}, true)
	backend.call(
		"_handle", {"kind": "errors", "mode": "ask", "groups": [group, second], "offer": second}
	)
	var always := _button(panel, "Always fix errors like this")
	_check(always != null and always.is_visible_in_tree(), "Ask: the panel offers auto")
	if always != null:
		always.pressed.emit()
	var mode := _sent(job, "errors_mode")
	_check(
		str(mode.get("mode", "")) == "auto" and str(mode.get("group_id", "")) == "g1",
		"Auto is saved and this error fixed: %s" % mode
	)
	# In auto nothing is offered; Fix on a row, Ignore and Fix all go to the host.
	second["status"] = "fixing"
	var third := group.duplicate()
	third.merge({"id": "g3", "label": "Out of ammo", "place": "", "status": "open"}, true)
	backend.call(
		"_handle",
		{"kind": "errors", "mode": "auto", "groups": [second, group, third], "offer": third}
	)
	_check(str(watcher.call("offer_text")).is_empty(), "Auto offers nothing")
	if list_card != null:
		badge = [panel.get("badge_text"), panel.get("badge_state")]
		_check(badge == ["3", "fixing"], "A fix at work: %s" % [badge])
		_check(not (list_card.get("fix_all") as Button).visible, "Fix all is for ask")
		_check(str(list_card.get("headline").text) == "3 console errors", "Three rows")
		var fix := _button(list_card, "Fix")
		if fix != null:
			fix.pressed.emit()
		_check(_sent(job, "errors_fix").get("ids", []) == ["g1"], "Fix sends its row")
		backend.call("_handle", {"kind": "errors", "mode": "ask", "groups": [group, third]})
		var all := list_card.get("fix_all") as Button
		_check(all.visible, "Ask: Fix all with two to fix")
		all.pressed.emit()
		_check(
			_sent(job, "errors_fix").get("ids", []) == ["g1", "g3"], "Fix all sends the open ones"
		)
		var ignore: Button = null
		for found: Node in list_card.find_children("", "Button", true, false):
			if (found as Button).tooltip_text == "Ignore this error":
				ignore = found as Button
				break
		_check(ignore != null, "Each open row can be ignored")
		if ignore != null:
			ignore.pressed.emit()
		var ignored := _sent(job, "errors_ignore")
		_check(str(ignored.get("id", "")) == "g1" and bool(ignored.get("ignore")), "Ignore goes")
		backend.call("_handle", {"kind": "errors", "mode": "ask", "groups": []})
		_check(not bool(list_card.call("shown")), "No errors: no count on the icon")
		_check(not list_card.call("has_rows"), "…and an empty list")

	# "/debug what goes wrong" sends the last error with the user's words.
	dock.call("run_command", "/debug the player can't jump")
	started = _sent(job, "debug_start")
	_check(str(started.get("output", "")).contains("The user says: the player can't jump"), "Words")

	# "/debug report <id>" hands a player's bug report to the host, nothing else.
	dock.call("run_command", "/debug report 20261112-153012-a3f9")
	started = _sent(job, "debug_start")
	_check(str(started.get("report", "")) == "20261112-153012-a3f9", "A report goes by its id")
	_check(not started.has("error"), "…without the last Output error")

	# "/record" runs the game once with a fixed frame rate and recording on, keeping the
	# user's own run arguments on both sides of "--".
	var record: Script = load("res://addons/joinery/replay_record.gd")
	_check(
		str(record.call("run_args", "", 60)) == "--fixed-fps 60 -- --joinery-record --joinery-pace",
		"Recording arguments: %s" % record.call("run_args", "", 60)
	)
	_check(
		(
			str(record.call("run_args", "--verbose -- --autostart", 120))
			== "--verbose --fixed-fps 120 -- --autostart --joinery-record --joinery-pace"
		),
		"The user's arguments stay: %s" % record.call("run_args", "--verbose -- --autostart", 120)
	)

	# The host's debugging task: a card titled with the error, then the cause.
	var title := "Debugging: " + _error.left(60)
	(
		backend
		. call(
			"_handle",
			{
				"kind": "task",
				"task_id": "d1",
				"title": title,
				"origin": "debug",
				"role": "debugger",
				"error": _error,
				"state": "working",
				"step": "Reading the error…",
			}
		)
	)
	var card: Control = tasks.call("card", "d1")
	_check(card != null, "Debugging has its own card")
	if card != null:
		_check(str(card.get("role")) == "debugger", "Its debugger reads first")
		_check((card.get("title_label") as Label).tooltip_text == _error, "The error on hover")
		(
			backend
			. call(
				"_handle",
				{
					"kind": "progress",
					"task_id": "d1",
					"text": "Reproducing the error offline…",
				}
			)
		)
		_check(card.call("step_text") == "Reproducing the error offline…", "Its step shows")
	(
		backend
		. call(
			"_handle",
			{
				"kind": "task",
				"task_id": "d1",
				"title": title,
				"role": "debugger",
				"state": "done",
				"cause": "The GPU driver crashed.",
				"message": "Cause: The GPU driver crashed.",
			}
		)
	)
	var lines: Array = transcript.get("_log")
	_check(
		"\n".join(lines).contains(title + ": Cause: The GPU driver crashed."),
		"A cause with nothing to fix is one line"
	)
	await _console_fix(backend, tasks, transcript, group)
	backend.queue_free()
	dock.queue_free()
	panel.queue_free()
	await process_frame


func _count(job: RefCounted, kind: String) -> int:
	var count := 0
	for line: Dictionary in job.get("lines"):
		if str(line.get("kind", "")) == kind:
			count += 1
	return count


## The game's log (user://logs/godot.log) is written by every run of the project: headless test
## runs, CI-like scripts, agents' runs. Only the run the editor started is read: while it plays,
## from the log it wrote (after it started, windowed), and without errors in tests/ unless the
## user ran a test scene from the editor.
func _game_log(watcher: Node, job: RefCounted) -> void:
	var started := int(Time.get_unix_time_from_system())
	var run := {"playing": false, "scene": ""}
	var written: Array[int] = [started - 600]
	var device := "Metal 3.2 - Forward+ - Using Device #0: Apple - Apple M2\n"
	var steam := "SCRIPT ERROR: Singleton already exists\n   at: _ready (res://steam_test.gd:443)\n"
	var fire := (
		"SCRIPT ERROR: Invalid call. Nonexistent function 'catch'.\n"
		+ "   at: test_catch (res://tests/test_fire_catch.gd:73)\n"
		+ "   GDScript backtrace (most recent call first):\n"
		+ "       [0] test_catch (res://tests/test_fire_catch.gd:73)\n"
	)
	var game_log: Array[String] = ["Godot Engine v4.7\n", device, "USER ERROR: Old run\n"]
	watcher.set("run_source", func() -> Dictionary: return run)
	watcher.set("game_log_modified", func() -> int: return written[0])
	watcher.set("game_log_source", func() -> String: return "".join(PackedStringArray(game_log)))
	var before := _count(job, "errors_seen")
	# No run from the editor: a headless test run writes the log, and nothing is read.
	game_log.assign(["Godot Engine v4.7\n", steam, fire])
	written[0] = started
	watcher.call("poll")
	_check(_count(job, "errors_seen") == before, "A test run's log is never read")
	# The user presses Play; the log is still the old one, or a headless run's.
	run.merge({"playing": true, "scene": "res://main.tscn"}, true)
	written[0] = started - 600
	game_log.assign(["Godot Engine v4.7\n", device, "USER ERROR: Before this run\n"])
	watcher.call("poll")
	_check(_count(job, "errors_seen") == before, "A log from before the run isn't read")
	written[0] = started + 1
	game_log.assign(["Godot Engine v4.7\n", "SCRIPT ERROR: Save failed\n", steam])
	watcher.call("poll")
	_check(_count(job, "errors_seen") == before, "A headless run's log isn't read while playing")
	# The editor's run writes its own log: windowed, since it started. Its errors are read,
	# without the ones in tests/.
	game_log.assign(["Godot Engine v4.7\n", device, "USER ERROR: Out of ammo\n", fire])
	watcher.call("poll")
	var seen := _sent(job, "errors_seen")
	var text := str(seen.get("text", ""))
	_check(
		str(seen.get("source", "")) == "game" and text.contains("USER ERROR: Out of ammo"),
		"The editor's run's errors are read: %s" % seen
	)
	_check(not text.contains("test_fire_catch"), "…without errors in tests/: %s" % text)
	game_log.append("USER ERROR: Out of fuel\n")
	watcher.call("poll")
	seen = _sent(job, "errors_seen")
	_check(
		str(seen.get("text", "")) == "USER ERROR: Out of fuel\n",
		"Only what the game's log gained: %s" % seen
	)
	# The run ends: its last lines are read for a moment, then the log is let go.
	run["playing"] = false
	watcher.call("poll")
	var run_state: Dictionary = watcher.get("_run")
	run_state["ended"] = Time.get_ticks_msec() - 10000
	before = _count(job, "errors_seen")
	game_log.assign(["Godot Engine v4.7\n", steam])
	watcher.call("poll")
	_check(_count(job, "errors_seen") == before, "After the run, its log is let go")
	# A test scene the user runs from the editor: its errors in tests/ are the point.
	run.merge({"playing": true, "scene": "res://tests/test_fire.tscn"}, true)
	written[0] = int(Time.get_unix_time_from_system()) + 1
	game_log.assign(["Godot Engine v4.7\n", device, fire])
	watcher.call("poll")
	_check(
		str(_sent(job, "errors_seen").get("text", "")).contains("test_fire_catch.gd:73"),
		"A test the user runs from the editor counts"
	)
	run["playing"] = false
	watcher.call("poll")
	await process_frame


## A console error fix the host started: no card of its own and no transcript lines. Its row
## in the Errors list is the one place it shows: a short title, its step and timer while it
## works, then what it came to, with the cause behind a disclosure. An editor message the host
## set aside says so and isn't counted.
func _console_fix(backend: Node, tasks: Control, transcript: Object, group: Dictionary) -> void:
	var editor := {
		"id": "e1",
		"kind": "error",
		"message": 'scene/main/window.cpp:2138 - Condition "!is_inside_tree()" is true.',
		"title": "window.cpp:2138 — !is_inside_tree()",
		"count": 1,
		"status": "editor",
		"note": "Editor message, not a game error.",
	}
	var fixing := group.duplicate()
	fixing.merge(
		{"status": "fixing", "task_id": "c1", "title": "player.gd:12 — Invalid call"}, true
	)
	var lines_before := (transcript.get("_log") as Array).size()
	var task := {
		"kind": "task",
		"task_id": "c1",
		"title": "Fixing: Invalid call (player.gd:12)",
		"origin": "debug",
		"role": "debugger",
		"console": true,
		"state": "working",
		"step": "Reading the error…",
		"elapsed_s": 9,
	}
	# The task's first event comes before the list that links it, as from the host.
	backend.call("_handle", task)
	backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [fixing, editor]})
	_check(tasks.call("card", "c1") == null, "A console fix has no card of its own")
	var card: Control = tasks.get("errors_card")
	_check(card != null and bool(card.call("shown")), "The Errors panel lists it")
	if card == null:
		return
	_check(card.get("badge_state") == "fixing", "The icon says a fix works")
	# Settled rows wait under their own heading, closed, apart from the live ones.
	_check(card.call("settled_text") == "Settled (1)", "Settled: %s" % card.call("settled_text"))
	var settled: Control = card.find_child("Settled", true, false)
	_check(settled != null and not settled.visible, "The settled rows start closed")
	var titles: PackedStringArray = card.call("row_texts")
	_check(titles[0] == "player.gd:12 — Invalid call", "A short title: %s" % titles)
	var captions: PackedStringArray = card.call("caption_texts")
	_check(
		captions[0] == "2 times · Reading the error… · 0:09", "Its step and timer: %s" % captions
	)
	_check(captions[1] == "Not a game error", "An editor message says so: %s" % captions)
	_check(str(card.get("headline").text) == "1 console error", "…and isn't counted")
	backend.call("_handle", {"kind": "progress", "task_id": "c1", "text": "Making the fix…"})
	captions = card.call("caption_texts")
	_check(captions[0].begins_with("2 times · Making the fix…"), "The newest step: %s" % captions)
	task.merge({"state": "done", "cause": "The GPU driver crashed.", "message": "Cause: …"}, true)
	backend.call("_handle", task)
	fixing.merge({"status": "explained", "task_id": "", "cause": "The GPU driver crashed."}, true)
	backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [fixing, editor]})
	_check(
		(transcript.get("_log") as Array).size() == lines_before,
		"A console fix leaves no transcript lines"
	)
	captions = card.call("caption_texts")
	_check(captions[0] == "2 times · No fix needed", "What it came to: %s" % captions)
	_check(not bool(card.call("shown")), "Settled only: no count on the icon")
	_check(settled != null and settled.visible, "Nothing live: the settled rows are the list")
	var why: Button = null
	for found: Node in card.find_children("", "Button", true, false):
		if (found as Button).tooltip_text == "Why" and (found as Button).is_visible_in_tree():
			why = found as Button
	var cause := card.find_child("Cause", true, false) as Label
	_check(why != null and cause != null and not cause.visible, "The cause waits behind a ›")
	if why != null and cause != null:
		why.button_pressed = true
		_check(cause.visible and cause.text == "The GPU driver crashed.", "› opens the cause")
		# A new list keeps it open.
		backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [fixing, editor]})
		await process_frame
		var again := card.find_child("Cause", true, false) as Label
		_check(again != null and again.visible, "The cause stays open across lists")
	# "Clear settled" takes the settled rows off the list.
	var clear := card.get("clear_settled") as Button
	_check(clear != null and clear.is_visible_in_tree(), "Settled rows can be cleared")
	clear.pressed.emit()
	_check((card.call("row_texts") as PackedStringArray).is_empty(), "Cleared: no rows")
	_check(not bool(card.call("has_rows")), "…and an empty panel")
	backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [fixing, editor]})
	_check(not bool(card.call("has_rows")), "Cleared rows stay off the list")
	# "Dismiss all" takes every error off until a new one comes.
	var open := group.duplicate()
	open.merge({"id": "g-open", "title": "hud.gd:7 — Node not found", "status": "open"}, true)
	backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [open, editor]})
	_check(bool(card.call("shown")), "A live error counts again")
	var dismiss := card.get("dismiss_all") as Button
	_check(dismiss != null and dismiss.is_visible_in_tree(), "The list offers Dismiss all")
	if dismiss != null:
		dismiss.pressed.emit()
		_check(not bool(card.call("shown")), "Dismiss all takes the count off the icon")
		_check(not bool(card.call("has_rows")), "…and the rows off the list")
		backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [open, editor]})
		_check(not bool(card.call("shown")), "The same errors don't bring it back")
		var fresh := editor.duplicate()
		fresh.merge({"id": "g-new", "title": "player.gd:9 — Oops", "status": "open"}, true)
		backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [open, fresh]})
		_check(bool(card.call("shown")), "A new error brings it back")
	# Only messages set aside (an editor message): listed, but no count on the icon.
	backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": [editor]})
	_check(not bool(card.call("shown")), "Only set-aside messages: no count")
	backend.call("_handle", {"kind": "errors", "mode": "auto", "groups": []})


func _reviewer_setting() -> void:
	var setting: Control = load("res://addons/joinery/reviewer_setting.gd").new()
	var row: Object = setting.get("row")
	var model_row: Control = setting.get("model_row")
	var model: LineEdit = setting.get("model")
	_check((row.get("switch_button") as CheckButton).disabled, "Unknown until the project answers")
	setting.call("apply_status", {"enabled": true, "model": "gpt-5.2-codex"})
	_check(bool(row.call("is_on")), "The reviewer is on")
	_check(model.text == "gpt-5.2-codex" and model_row.visible, "Its model shows")
	setting.call("apply_status", {"enabled": false, "model": ""})
	_check(not bool(row.call("is_on")) and not model_row.visible, "Off: no model to choose")
	setting.call("apply_status", {"error": "joinery.toml can't be read"})
	_check((row.get("reason") as Label).visible, "A failure says why")
	setting.free()
