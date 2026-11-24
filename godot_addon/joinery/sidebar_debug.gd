@tool
extends Node
## Debugging from the sidebar: "/debug", and the console errors the chat host watches (ADR 0075).
## Debug sends the error line, the Output text around it and the tail of the game's log to the
## chat host (chat_bridge.gd's start_debug). A debugger agent finds the cause (read-only,
## offline) and a worker stages the fix; the user sees a "Debugging: <error>" card
## (sidebar_tasks.gd) and then a normal review. A fix the host starts for a console error is
## followed on its row in the errors list instead ([method track]).
##
## Every second the editor's Output panel and, while the editor runs the game, that run's log
## are read ([method _game_log_since]: never a log another run of the project wrote, such as a
## headless test run), and what they gained goes to the host, which groups the errors (same
## message and place: one row with a count), drops Joinery's own and known noise, and sends
## back the list. The list is the editor's Errors panel (errors_card.gd), opened from its
## icon on the rail, never a card in the conversation. With [agents] fix_errors = "ask" (the
## default) each new error is offered once, in one place: its row in that panel (Fix, and
## "Always fix errors like this"), or, while the panel counts no live error (an editor without
## it), one line in the conversation ("Godot reported an error: … Fix / Always fix errors like
## this / Dismiss"). With "auto" the host starts the fixes itself, and each is still a change
## the user reviews.

## Seconds between reads of the Output panel.
const POLL := 1.0
## Output lines sent with an error.
const CONTEXT_LINES := 120
## Characters of the game's log sent with an error.
const LOG_CHARS := 8000
const LOG_PATH := "user://logs/godot.log"
const NO_ERROR := "No error to debug yet. Run the game, or say what goes wrong after /debug."
const ERRORS_CARD := preload("errors_card.gd")
const FILE_SETTLE := preload("file_settle.gd")
## Seconds an error naming a file still being imported is held before it is checked again.
const HOLD := 1.0
## Seconds before a file that was imported again for a held error may be imported again.
const REIMPORT_AGAIN := 60.0
## What Output puts around a line's label besides plain spaces: its icon's stand-in and the
## thin space before "ERROR:" (editor_log.cpp). strip_edges() and the regex's \s miss them.
const WIDE_SPACES := ["\u2009", "\u00a0", "\u200b", "\ufffc", "\ufeff"]
## Characters of new console text sent at once; a flood keeps its newest part.
const SEND_CHARS := 60000
## Seconds the game's log is still read after the editor's run ends, for its last lines.
const RUN_GRACE := 3.0
## Characters at the top of a log read to tell whose it is, and the lines searched in them.
const HEAD_CHARS := 4096
const HEADER_LINES := 40

## The sidebar (journeyman_dock.gd) this serves.
var dock: Control
## The task list (sidebar_tasks.gd): its bridge is the chat's.
var tasks: Object
## Returns the Output panel's text; tests replace it. Empty: the editor's own Output panel.
var output_source := Callable()
## Returns the game's log tail; tests replace it.
var log_source := Callable()
## Returns the game's whole log as it stands; tests replace it. Empty: user://logs/godot.log.
var game_log_source := Callable()
## Returns when the log in [member game_log_source] was last written (unix seconds); tests set
## it with that source.
var game_log_modified := Callable()
## Returns the run the editor started now, {playing, scene}; tests replace it. Empty: the
## editor's own (EditorInterface.is_playing_scene, get_playing_scene).
var run_source := Callable()
## Imports files again (a PackedStringArray of res:// paths); tests replace it. Empty: the
## editor's own reimport (file_settle.gd).
var reimport := Callable()
## The Errors panel (errors_card.gd), once the host has sent a list.
var card: Control
## The host's [agents] fix_errors: "ask", "auto" or "off".
var mode := "ask"
var _regex := RegEx.create_from_string(
	"^\\s*(SCRIPT ERROR|ERROR|Parse Error|USER ERROR|E \\d+:\\d+:\\d+)"
)
var _prefix := RegEx.create_from_string("^(SCRIPT ERROR|USER ERROR|ERROR|Parse Error):\\s*")
var _read := -1
var _wait := 0.0
var _offer: Control
var _offered: Dictionary = {}
var _last_error := ""
var _context: PackedStringArray = []
var _output: RichTextLabel
var _log_read := -1
## The renderer's line at the top of a windowed run's log ("Metal 3.2 - Forward+ - Using
## Device #0: …", "OpenGL API 4.1 … - Compatibility - Using Device: …").
var _device := RegEx.create_from_string("^\\S.* - Using Device")
## A place in the project ("res://tests/test_fire.gd").
var _place := RegEx.create_from_string("res://[^\\s:()]+")
## The editor's latest run, whose log alone is read: {scene, started (unix s), ended (msec;
## -1 while it runs), log: "waiting" until its own log shows, then "following"}; {} before any.
var _run: Dictionary = {}
## The list kept out of sight when the editor has no Errors panel.
var _orphan: Control
var _listening: Object
## Fix tasks' events that came before the Errors card did.
var _early: Array[Dictionary] = []
## Errors that name a file still being imported (file_settle.gd): {"text", "paths", "since"}.
## Once imports settle, those whose files now load are dropped; for the rest each file is
## imported again once, and only what still doesn't load is reported.
var _held: Array[Dictionary] = []
## Files imported again for a held error: res:// path -> when (msec).
var _reimported: Dictionary = {}


static func attach(sidebar: Control, list: Object) -> Node:
	var watcher: Node = load("res://addons/joinery/sidebar_debug.gd").new()
	watcher.set("dock", sidebar)
	watcher.set("tasks", list)
	(list as Node).add_child(watcher)
	var slash: Object = sidebar.get("_slash")
	if slash != null and slash.has_signal("debug_requested"):
		slash.connect("debug_requested", watcher.debug)
	return watcher


func _init() -> void:
	name = "Debugging"


func _process(delta: float) -> void:
	_wait -= delta
	if _wait > 0.0:
		return
	_wait = POLL
	poll()
	release_held()


## Hear the host's console error list ([param bridge]'s errors_event).
func listen(bridge: Object) -> void:
	if _listening == bridge or bridge == null or not bridge.has_signal("errors_event"):
		return
	_listening = bridge
	bridge.connect("errors_event", on_errors)


## Read what Output and the game's log gained since the last read; the first read of Output
## only sets where to start.
func poll() -> void:
	var text := _output_text()
	if _read < 0 or text.length() < _read:
		# The first read, or Output was cleared: start from here.
		_read = text.length()
	else:
		var added := text.substr(_read)
		_read = text.length()
		if not added.is_empty():
			take_output(added)
	_follow_run()
	var more := _game_log_since()
	if not more.is_empty():
		_report("game", more)


## The run the editor started (Play, Play Scene): {playing, scene}. Only its log is read.
func _editor_run() -> Dictionary:
	if run_source.is_valid():
		return run_source.call()
	if not Engine.is_editor_hint():
		return {}
	return {
		"playing": EditorInterface.is_playing_scene(),
		"scene": EditorInterface.get_playing_scene(),
	}


## Notes when the editor starts and stops a run: its log is the one written after it started.
func _follow_run() -> void:
	var now := _editor_run()
	var playing := bool(now.get("playing", false))
	var scene := str(now.get("scene", ""))
	var running := not _run.is_empty() and int(_run["ended"]) < 0
	if playing and not running:
		_run = {
			"scene": scene,
			"started": int(Time.get_unix_time_from_system()),
			"ended": -1,
			"log": "waiting",
		}
		_log_read = 0
	elif running and not playing:
		_run["ended"] = Time.get_ticks_msec()
	elif running and not scene.is_empty():
		_run["scene"] = scene


## What the editor's run added to the game's log since the last read. The project's log
## (user://logs/godot.log) is also written by every other run of the project: tests, CI-like
## scripts, agents' and playtests' headless runs. So it is read only while the editor runs the
## game (and RUN_GRACE seconds after, for its last lines), and only once it is that run's: written
## since the run started, by a windowed run (its renderer's "Using Device" line, which a headless
## or --script run never prints, is near the top). A log that starts over meanwhile is checked
## again the same way. Errors in the project's tests/ folder are left out unless the run is a
## scene from there.
func _game_log_since() -> String:
	if _run.is_empty():
		return ""
	var ended := int(_run["ended"])
	if ended >= 0 and Time.get_ticks_msec() - ended > RUN_GRACE * 1000.0:
		return ""
	var state := _log_state()
	if state.is_empty():
		return ""
	var length := int(state["length"])
	if str(_run["log"]) == "following" and length < _log_read:
		# Another run started a log of its own: it is the editor's only if it passes again.
		_run["log"] = "waiting"
	if str(_run["log"]) == "waiting":
		if int(state["modified"]) < int(_run["started"]) or not is_run_log(str(state["head"])):
			return ""
		_run["log"] = "following"
		_log_read = 0
	if length <= _log_read:
		return ""
	var text := _log_from(_log_read, length)
	_log_read = length
	return without_test_errors(text, str(_run["scene"]))


## True when [param head], the top of a log, is a windowed run's: it names the renderer's
## device. Headless and --script runs (tests, CI, agents) print none.
func is_run_log(head: String) -> bool:
	var lines := head.split("\n", false)
	for line: String in lines.slice(0, HEADER_LINES):
		if _device.search(line.strip_edges()) != null:
			return true
	return false


## [param text] without the errors that happen in the project's tests/ folder, unless
## [param scene] (the run's) is in it: the user ran a test from the editor. An error's own
## indented lines ("at:", its backtrace) go with it.
func without_test_errors(text: String, scene: String) -> String:
	if _in_tests(scene):
		return text
	var lines := text.split("\n")
	var kept := PackedStringArray()
	var dropping := false
	for at: int in lines.size():
		var line := lines[at]
		if _regex.search(plain(line)) != null:
			dropping = _in_tests(_error_place(lines, at))
		elif not _indented(line):
			dropping = false
		if not dropping:
			kept.append(line)
	return "\n".join(kept)


## Where the error at [param at] in [param lines] happened: the first res:// path on its line
## or on its own indented lines under it ("" when it names none).
func _error_place(lines: PackedStringArray, at: int) -> String:
	for index: int in range(at, lines.size()):
		if index > at and not _indented(lines[index]):
			break
		var found := _place.search(lines[index])
		if found != null:
			return found.get_string()
	return ""


static func _indented(line: String) -> bool:
	return line.begins_with(" ") or line.begins_with("\t")


static func _in_tests(path: String) -> bool:
	return path.begins_with("res://tests/") or path.begins_with("res://test/")


## The game's log as it stands: {length, head (its first lines), modified (unix s)}; {} when
## there is none. Tests replace the file with [member game_log_source].
func _log_state() -> Dictionary:
	if game_log_source.is_valid():
		var whole := str(game_log_source.call())
		var modified := int(game_log_modified.call()) if game_log_modified.is_valid() else 0
		return {"length": whole.length(), "head": whole.left(HEAD_CHARS), "modified": modified}
	if not Engine.is_editor_hint() or not FileAccess.file_exists(LOG_PATH):
		return {}
	var file := FileAccess.open(LOG_PATH, FileAccess.READ)
	if file == null:
		return {}
	var length := file.get_length()
	var head := file.get_buffer(mini(length, HEAD_CHARS)).get_string_from_utf8()
	return {"length": length, "head": head, "modified": FileAccess.get_modified_time(LOG_PATH)}


## The game's log from [param from] to [param length]; a flood keeps its newest part, as
## Output's does.
func _log_from(from: int, length: int) -> String:
	if game_log_source.is_valid():
		return str(game_log_source.call()).substr(from, length - from)
	var file := FileAccess.open(LOG_PATH, FileAccess.READ)
	if file == null:
		return ""
	from = maxi(from, length - SEND_CHARS * 4)
	file.seek(from)
	return file.get_buffer(length - from).get_string_from_utf8()


## New Output text: remember its errors for /debug, and send it to the host to group. An
## error naming a file that is still being imported (a change's new model, say) is held until
## the import ends: it is never a game error when the file then loads.
func take_output(added: String) -> void:
	var found := ""
	var kept := PackedStringArray()
	var held: Dictionary = {}
	for raw: String in added.split("\n", false):
		_context.append(raw)
		var line := plain(raw)
		var error := _regex.search(line) != null
		if not held.is_empty() and not error and raw.begins_with(" "):
			# An error's own "at:" lines stay with it.
			held["text"] += "\n" + raw
			continue
		held = {}
		var noise: Array[String] = []
		if error:
			noise = FILE_SETTLE.import_noise(line)
		if not noise.is_empty():
			held = {"text": raw, "paths": noise, "since": Time.get_ticks_msec()}
			_held.append(held)
			continue
		kept.append(raw)
		if error and not line.contains("addons/joinery"):
			found = line
	if _context.size() > CONTEXT_LINES:
		_context = _context.slice(_context.size() - CONTEXT_LINES)
	if not kept.is_empty():
		_report("output", "\n".join(kept) + "\n")
	if not found.is_empty():
		_last_error = found


## [param raw] without the spaces Output puts around it, wide ones too.
static func plain(raw: String) -> String:
	var line := raw
	for space: String in WIDE_SPACES:
		line = line.replace(space, " ")
	return line.strip_edges()


## Held import errors, once imports settle: dropped when their files load now. A file that
## still doesn't load is imported again, once, and checked after that import; what still
## fails then goes to the host in one report, which makes one finding per file of it.
func release_held() -> void:
	if _held.is_empty() or FILE_SETTLE.settling():
		return
	var now := Time.get_ticks_msec()
	var waiting: Array[Dictionary] = []
	var again := PackedStringArray()
	var failed := PackedStringArray()
	for held: Dictionary in _held:
		var paths: Array[String] = held["paths"]
		if now - int(held["since"]) < HOLD * 1000.0:
			waiting.append(held)
			continue
		if FILE_SETTLE.loads(paths):
			for path: String in FILE_SETTLE.sources(paths):
				_reimported.erase(path)
			continue
		var fresh := PackedStringArray()
		for path: String in FILE_SETTLE.sources(paths):
			var last := int(_reimported.get(path, -1))
			if again.has(path) or last < 0 or now - last > REIMPORT_AGAIN * 1000.0:
				fresh.append(path)
		if not fresh.is_empty():
			for path: String in fresh:
				if not again.has(path):
					again.append(path)
				_reimported[path] = now
			held["since"] = now
			waiting.append(held)
			continue
		failed.append(str(held["text"]))
	_held = waiting
	if not again.is_empty():
		if reimport.is_valid():
			reimport.call(again)
		else:
			FILE_SETTLE.reimport(again)
	if not failed.is_empty():
		_report("output", "\n".join(failed) + "\n")
		_last_error = plain(failed[0].split("\n")[0])


func _report(source: String, text: String) -> void:
	if mode == "off":
		return
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge != null and bridge.has_method("report_errors"):
		bridge.call("report_errors", source, text.right(SEND_CHARS))


## The host's list of console errors: the Errors panel follows it, and in "ask" a new error
## is offered once.
func on_errors(event: Dictionary) -> void:
	mode = str(event.get("mode", mode))
	_show_card(event)
	# One place to act on an error: while the Errors panel counts it, its row's Fix is the
	# offer. Without the editor's panel, the conversation's offer is the one place.
	var listed := is_instance_valid(card) and card != _orphan and bool(card.call("shown"))
	var offer: Variant = event.get("offer", {})
	# An error the user dismissed or cleared from the list is never offered in the chat.
	if offer is Dictionary and is_instance_valid(card):
		if bool(card.call("set_aside", str((offer as Dictionary).get("id", "")))):
			offer = {}
	if (
		mode == "ask"
		and not listed
		and offer is Dictionary
		and not (offer as Dictionary).is_empty()
	):
		_offer_debug(offer)
	elif mode != "ask" or listed:
		_drop_offer()


## The error the next Debug sends ("" when there is none).
func last_error() -> String:
	return _last_error


## "/debug [what goes wrong]", "/debug report <id>" (a player's bug report, read by
## `joinery reports`), or Fix on the offer ([param group] is the offered error).
func debug(details := "", group: Dictionary = {}) -> void:
	var words := details.strip_edges().split(" ", false)
	if words.size() == 2 and words[0] == "report":
		debug_report(words[1])
		return
	var error := _last_error if not _last_error.is_empty() else details.strip_edges()
	if not group.is_empty():
		error = str(group.get("line", group.get("message", error)))
	var transcript: Object = dock.get("_transcript") if dock != null else null
	if error.is_empty():
		if transcript != null:
			transcript.call("add_notice", NO_ERROR, "info")
		return
	_drop_offer()
	var output := "\n".join(_context)
	if not details.strip_edges().is_empty() and error != details.strip_edges():
		output += "\nThe user says: " + details.strip_edges()
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge == null or not bridge.has_method("start_debug"):
		return
	var group_id := str(group.get("id", ""))
	if not bridge.call("start_debug", error, output, _log_tail(), "", group_id):
		dock.call("show_status", "Journeyman isn't connected.", 3.0)
		return
	_offered[error] = true
	dock.call("show_status", "Debugging…", 2.0)


## Hands a player's bug report to the debugger: the chat host reads its note, log and
## replay, and a worker stages the fix for review like any other.
func debug_report(report_id: String) -> void:
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge == null or not bridge.has_method("start_debug_report"):
		return
	if not bridge.call("start_debug_report", report_id):
		dock.call("show_status", "Journeyman isn't connected.", 3.0)
		return
	dock.call("show_status", "Debugging report %s…" % report_id, 2.0)


func offer_text() -> String:
	return str(_offer.get_meta("joinery_offer", "")) if is_instance_valid(_offer) else ""


## One quiet offer for a new error group: Fix, Always fix errors like this, or Dismiss.
func _offer_debug(group: Dictionary) -> void:
	var id := str(group.get("id", ""))
	if _offered.has(id) or is_instance_valid(_offer):
		return
	var transcript: Object = dock.get("_transcript") if dock != null else null
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if transcript == null or bridge == null or not bool(bridge.get("_connected")):
		return
	_offered[id] = true
	var words := _prefix.sub(str(group.get("label", group.get("message", ""))), "")
	var short := words if words.length() <= 90 else words.left(89) + "…"
	var kind := "a warning" if str(group.get("kind", "")) == "warning" else "an error"
	_offer = (
		transcript
		. call(
			"add_offer",
			"Godot reported %s: %s" % [kind, short],
			[
				["Fix", debug.bind("", group)],
				["Always fix errors like this", _always_fix.bind(group)],
				["Dismiss", _drop_offer],
			]
		)
	)


## "Always fix errors like this": the project switches to fixing console errors on its own
## ([agents] fix_errors = "auto"), starting with this one.
func _always_fix(group: Dictionary) -> void:
	_drop_offer()
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge == null or not bridge.call("set_fix_errors", "auto", str(group.get("id", ""))):
		dock.call("show_status", "Journeyman isn't connected.", 3.0)
		return
	mode = "auto"
	dock.call("show_status", "Fixing console errors automatically", 3.0)


func _drop_offer() -> void:
	var transcript: Object = dock.get("_transcript") if dock != null else null
	if transcript != null and is_instance_valid(_offer):
		transcript.call("remove_offer", _offer)
	_offer = null


func _show_card(event: Dictionary) -> void:
	_find_card()
	if is_instance_valid(card):
		card.call("apply", event)
		return
	var groups: Variant = event.get("groups", [])
	if not groups is Array or (groups as Array).is_empty():
		return
	# No Errors panel in the editor (a bare sidebar): the list is kept, out of sight.
	_wire(ERRORS_CARD.new())
	_orphan = card
	card.call("apply", event)


## The editor's Errors panel (errors_card.gd, added to the bottom panel by plugin.gd), never a
## card in the conversation: found by its group, and wired once.
func _find_card() -> void:
	if not is_inside_tree():
		return
	var panel := get_tree().get_first_node_in_group(ERRORS_CARD.GROUP) as Control
	if panel == null or panel == card:
		return
	if is_instance_valid(_orphan):
		_orphan.free()
	_orphan = null
	_wire(panel)


func _wire(panel: Control) -> void:
	card = panel
	card.connect("fix_requested", _fix)
	card.connect("always_fix_requested", func(id: String) -> void: _always_fix({"id": id}))
	card.connect("ignore_requested", _ignore)
	card.connect("review_requested", _review)
	card.connect("stop_requested", _stop)
	tasks.set("errors_card", card)
	for early: Dictionary in _early:
		card.call("track", early)
	_early.clear()


func _notification(what: int) -> void:
	if what == NOTIFICATION_PREDELETE and is_instance_valid(_orphan):
		_orphan.free()


## A console error fix's own events (sidebar_tasks.gd): its rows show its step and timer.
## Events that come before the host's first list wait for the card.
func track(event: Dictionary) -> void:
	_find_card()
	if is_instance_valid(card):
		card.call("track", event)
	else:
		_early.append(event)


func _stop(task_id: String) -> void:
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge != null and bridge.has_method("cancel_task"):
		bridge.call("cancel_task", task_id)


func _fix(ids: Array) -> void:
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge == null or not bridge.call("fix_errors", ids):
		dock.call("show_status", "Journeyman isn't connected.", 3.0)


func _ignore(id: String, ignore: bool) -> void:
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge != null:
		bridge.call("ignore_error", id, ignore)


func _review(transaction_id: String) -> void:
	var bridge: Object = tasks.get("bridge") if tasks != null else null
	if bridge != null and bridge.has_method("show_task_review"):
		bridge.call("show_task_review", transaction_id)


func _output_text() -> String:
	if output_source.is_valid():
		return str(output_source.call())
	if not Engine.is_editor_hint():
		return ""
	if not is_instance_valid(_output):
		var base := EditorInterface.get_base_control()
		for panel: Node in base.find_children("*", "EditorLog", true, false):
			for found: Node in panel.find_children("*", "RichTextLabel", true, false):
				_output = found as RichTextLabel
				break
		if not is_instance_valid(_output):
			return ""
	return _output.get_parsed_text()


func _log_tail() -> String:
	if log_source.is_valid():
		return str(log_source.call())
	# Only the editor's own run's log: a test run's would send the debugger after its noise.
	if str(_run.get("log", "")) != "following" or not FileAccess.file_exists(LOG_PATH):
		return ""
	var text := FileAccess.get_file_as_string(LOG_PATH)
	return text.right(LOG_CHARS)
