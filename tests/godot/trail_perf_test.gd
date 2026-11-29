extends SceneTree
## How long a saved chat takes to show (a chat switch) and to build one older request when
## scrolled up to it, with long work trails: requests of 60 steps each and one of 366 (a long
## modelling session). Prints the numbers; fails only when a request's trail stops being folded
## (every step built as its own row before the fold is opened).
## JOINERY_TRAIL_PERF_JSON (a path) also saves the numbers.

const DOCK_PATH := "res://addons/joinery/journeyman_dock.gd"
const STEPS := 60
const LONG := 366
const OLDER := 4

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _group(index: int, steps: int) -> Array:
	var group: Array = [{"type": "user", "text": "Request %d" % index}]
	for step: int in steps:
		group.append({"type": "step", "text": "Modelling part %d of the mug in Blender" % step})
	group.append({"type": "agent", "text": "Done with request %d." % index})
	group.append({"type": "turn", "outcome": "done", "total_ms": 9000})
	return group


func _entries() -> Array:
	var entries: Array = []
	# Older requests (built on scroll-up), the long one among them, then six newest.
	for index: int in OLDER:
		entries.append_array(_group(index, LONG if index == OLDER - 1 else STEPS))
	for index: int in 6:
		entries.append_array(_group(OLDER + index, LONG if index == 5 else STEPS))
	return entries


func _run() -> void:
	var chat: Control = load(DOCK_PATH).new()
	root.size = Vector2i(480, 900)
	root.add_child(chat)
	chat.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	await process_frame
	var sessions: Node = chat.get("_chats")
	var transcript: Control = chat.get("_transcript")
	var entries := _entries()
	var timings := {}
	# A chat switch: the six newest requests are built at once.
	var started := Time.get_ticks_usec()
	sessions.call("render", entries)
	timings["chat_switch_ms"] = (Time.get_ticks_usec() - started) / 1000.0
	await process_frame
	var card: Control = transcript.call("current_card")
	var trail: Node = card.get("_steps")
	var built: int = trail.get_node("History").get_child_count()
	timings["rows_built_newest"] = built
	_check(built < 10, "A finished request's steps stay folded until opened: %d rows" % built)
	_check(
		trail.call("step_count") == LONG, "Every step still counts: %d" % trail.call("step_count")
	)
	# Scrolled up to the long older request: one request built in one frame.
	started = Time.get_ticks_usec()
	transcript.call("_prepend", 1)
	timings["scroll_up_long_ms"] = (Time.get_ticks_usec() - started) / 1000.0
	started = Time.get_ticks_usec()
	transcript.call("_prepend", 1)
	timings["scroll_up_short_ms"] = (Time.get_ticks_usec() - started) / 1000.0
	# Opening the long request's fold builds its steps (the user asked for them).
	started = Time.get_ticks_usec()
	card.call("_show_all_steps", true)
	timings["open_fold_ms"] = (Time.get_ticks_usec() - started) / 1000.0
	await process_frame
	_check(
		trail.call("texts").size() == LONG,
		"Opened, every step shows: %d" % trail.call("texts").size()
	)
	print("trail perf: ", JSON.stringify(timings))
	var out := OS.get_environment("JOINERY_TRAIL_PERF_JSON")
	if not out.is_empty():
		var file := FileAccess.open(out, FileAccess.WRITE)
		file.store_string(JSON.stringify(timings))
		file.close()
	if _failed:
		quit(1)
		return
	print("trail perf: ok")
	quit(0)
