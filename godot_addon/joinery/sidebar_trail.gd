@tool
extends VBoxContainer
## Journeyman's work trail on a request's card (sidebar_change_card.gd): what it is doing, as
## it happens. Every agent's tool calls arrive as the host's "trail" events (bridge/trail.py),
## so the lines read the same whichever agent runs: "Reading level.gd", "Searching the code for
## Spawn", "Modelling the mug in Blender: bevel, 2 segments". Joinery's own progress
## ("Checking the change…") is a line of its own, or, while a call runs, the quiet line under it.
## A test run (joinery/test_progress.py) is one line that says the test it checks now, then the
## run's summary, with every result under it.
##
## While the work runs, the trail is ONE live line that replaces itself: the current step with
## its breathing dot (the card puts its clock at the end), and under it, faint, the call's
## progress or the agent's newest short thought, also replaced. Nothing stacks up.
##
## The whole record is kept: when the card's fold is opened ([method show_all]), every line
## shows, newest first, each with its tick or its error, an edit's +/− line count, a picture
## that landed and a test run's results. A saved chat put back keeps its finished lines as
## records until then ([method fold_replay], sidebar_trail_fold.gd), so long trails cost
## nothing to switch to or scroll past.
##
## While Journeyman makes an asset in its tool, the frames it renders join the call's line
## ([method add_frame], sidebar_live_preview.gd, ADR 0096).
##
## A line that names a project file shows its name as a link (sidebar_trail_link.gd), on the
## live line and in the opened record alike; pressing it emits [signal file_opened] with the
## res:// path, and the sidebar opens it where it belongs (sidebar_file_open.gd).

## A file named on a line was pressed ([param path] is res://).
signal file_opened(path: String)

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const STYLE := preload("sidebar_style.gd")
const RESULTS := preload("sidebar_trail_results.gd")
const LINK := preload("sidebar_trail_link.gd")
const LIVE := preload("sidebar_live_preview.gd")
const FOLD := preload("sidebar_trail_fold.gd")
## How a line ends -> [icon, tint role].
const ENDS := {
	"success": ["success", "success"],
	"stopped": ["stop", "text_muted"],
	"error": ["error", "danger"],
}
## Progress that only repeats what the live call already says ("Modelling … in Blender").
const ECHOES := ["Working in ", "Using "]
## Step verbs whose past tense is not "-ed".
const IRREGULAR := {
	"beginning": "began",
	"bringing": "brought",
	"building": "built",
	"choosing": "chose",
	"cutting": "cut",
	"drawing": "drew",
	"finding": "found",
	"getting": "got",
	"growing": "grew",
	"giving": "gave",
	"holding": "held",
	"keeping": "kept",
	"laying": "laid",
	"leaving": "left",
	"making": "made",
	"putting": "put",
	"reading": "read",
	"running": "ran",
	"seeing": "saw",
	"sending": "sent",
	"setting": "set",
	"splitting": "split",
	"taking": "took",
	"thinking": "thought",
	"writing": "wrote",
}
## Height of a picture that landed, in units.
const PICTURE_UNITS := 40.0
## Milliseconds a frame spends building folded rows once the fold opens.
const UNFOLD_BUDGET_MS := 8

## The one live line while the work runs.
var _live: VBoxContainer
## Every line, newest first: shown when the fold is opened.
var _history: VBoxContainer
var _all := false
## What the live line said last ([row, words, note]), so only a real change fades in.
var _said: Array = []
## The asset being made, on the live line (a copy of its row's preview), and that row.
var _live_frames: LIVE
var _live_frames_row: Control
## A saved chat's finished lines, kept as records until they show (sidebar_trail_fold.gd).
var _fold := FOLD.new()
## Folded records still to be built after the fold opened, newest first.
var _unfolding: Array = []


func _init() -> void:
	name = "Trail"
	theme_type_variation = "JoineryTight"
	accessibility_name = "What Journeyman is doing"
	_live = _build_live()
	add_child(_live)
	_history = VBoxContainer.new()
	_history.name = "History"
	_history.theme_type_variation = "JoineryTight"
	_history.hide()
	add_child(_history)


## A progress line from Joinery or the agent: the step before it gets its tick and this one
## is the live line. [param detail] is the whole text on hover.
func add_line(text: String, detail := "") -> void:
	if _fold.on:
		_fold.push(FOLD.record("step", text, detail))
		return
	_settle_kind("step", "success")
	var row := _add_row("step", text, detail)
	_set_live(row, true)
	_sync_live()


## While a saved chat is put back ([param on]), its finished lines are kept as records rather
## than rows (sidebar_trail_fold.gd); off again, the newest becomes the live line's row. The rest
## are built when the fold is opened ([method show_all]).
func fold_replay(on: bool) -> void:
	if on:
		_fold.on = _rows().is_empty() and not _fold.has_any()
		return
	_flush()
	_sync_live()


## The host's trail event: {id, text, state: running|done|failed|skipped, note: tool|thought,
## file, added, removed, picture, path}. [code]path[/code] is the res:// file the line names: a
## link when the file is in the project, or when the call edits it (a change not yet accepted
## has it only in review).
func add_call(event: Dictionary) -> void:
	var text := str(event.get("text", "")).strip_edges()
	if _fold.on and _folds(event, text):
		return
	_flush()
	if str(event.get("note", "")) == "thought":
		if not text.is_empty():
			_add_row("thought", text, text)
			_sync_live()
		return
	var id := str(event.get("id", ""))
	var row := _find(id)
	var state := str(event.get("state", "running"))
	if row == null:
		if text.is_empty():
			return
		# A call says it started; steps before it are done.
		_settle_kind("step", "success")
		row = _add_row("call", text, text)
		row.set_meta("trail_id", id)
		_set_live(row, true)
		_show_size(
			row,
			str(event.get("file", "")),
			int(event.get("added", 0)),
			int(event.get("removed", 0))
		)
		var path := str(event.get("path", ""))
		var edits := not str(event.get("file", "")).is_empty()
		if path.begins_with("res://") and (edits or FileAccess.file_exists(path)):
			row.set_meta("path", path)
			LINK.render(_words(row), path, file_opened.emit)
	if state == "skipped":
		_skip(row, text)
	elif state in ["done", "failed"]:
		_end(row, "success" if state == "done" else "error")
		_show_picture(row, str(event.get("picture", "")))
	_sync_live()


## The agent's own permission layer skipped the call on [param row] (it needed approval nobody
## can give here): its line says so in faint words behind the muted stop mark. Not the project's
## gate, so the card counts no refusal.
func _skip(row: Control, text: String) -> void:
	_set_live(row, true)
	row.set_meta("said", text)
	if row.has_meta("path"):
		row.remove_meta("path")
	var words := _words(row)
	words.text = text
	words.tooltip_text = text
	words.theme_type_variation = "JoineryFaint"
	_end(row, "stopped")


## A test run's event ({id, label, now, total, results, done, summary}): its line says the test
## it checks now ("Checking mower starts on lawn") with how far it is and any failure by name
## under it; done, the line is the summary, ticked, or marked when a test failed.
func add_tests(event: Dictionary) -> void:
	_flush()
	var id := str(event.get("id", ""))
	var label := str(event.get("label", "Running the tests"))
	var results: Array = event.get("results", []) if event.get("results") is Array else []
	var row := _find(id)
	if row == null:
		_settle_kind("step", "success")
		row = _add_row("call", label, label)
		row.set_meta("trail_id", id)
		row.set_meta("tests", true)
		_set_live(row, true)
	var failed := results.filter(
		func(each: Variant) -> bool: return not bool((each as Dictionary).get("passed", true))
	)
	var words := _words(row)
	var note := row.find_child("Note", true, false) as Label
	if bool(event.get("done", false)):
		words.text = str(event.get("summary", label))
		words.tooltip_text = words.text
		_end(row, "error" if not failed.is_empty() else "success")
	elif bool(row.get_meta("live", false)):
		var now := str(event.get("now", ""))
		words.text = now if not now.is_empty() else label
		words.tooltip_text = words.text
		var far := "%d of %d done" % [results.size(), int(event.get("total", 0))]
		if not failed.is_empty():
			var last: Dictionary = failed[-1]
			far += " · %d failed: %s" % [failed.size(), str(last.get("name", ""))]
		note.text = far
		note.tooltip_text = far
		note.show()
		(row.get_node("Under") as Control).show()
	var box := row.find_child("Results", true, false) as RESULTS
	if box == null and not results.is_empty():
		box = RESULTS.new()
		note.get_parent().add_child(box)
	if box != null:
		box.show_results(results)
		(row.get_node("Under") as Control).visible = note.visible or box.visible
	_sync_live()


## A live frame of an asset being made (the host's "asset_progress" event: {call, tool, app,
## step, index, image}, ADR 0096). It joins the call that makes it: the running call's line,
## where the newest frame shows under the words with a filmstrip of the steps, on the live
## line while that call is the current step and in the opened record for good.
func add_frame(event: Dictionary) -> void:
	_flush()
	var texture := LIVE.load_texture(str(event.get("image", "")))
	if texture == null:
		return
	var call := str(event.get("call", ""))
	var row := _frames_row(call, str(event.get("app", "")))
	var preview := row.find_child("LivePreview", true, false) as LIVE
	if preview == null:
		preview = LIVE.new()
		var note := row.find_child("Note", true, false) as Label
		note.get_parent().add_child(preview)
		row.set_meta("frames_call", call)
	preview.add_frame(event, texture)
	(row.get_node("Under") as Control).show()
	if _live_frames_row != row:
		_live_frames_row = row
		if _live_frames != null:
			_live_frames.queue_free()
		_live_frames = LIVE.new()
		_live_frames.name = "Frames"
		_live.add_child(_live_frames)
	_live_frames.add_frame(event, texture)
	if not bool(row.get_meta("live", false)):
		preview.settle()
		_live_frames.settle()
	_sync_live()


## The live line's preview of the asset being made; null while none shows.
func live_preview() -> LIVE:
	if _live_frames == null or not _live_frames.visible or not _live.visible:
		return null
	return _live_frames


## The line a frame of [param call] joins: the line that already has its frames, else the
## running call, else the newest call; when there is none, a line of its own.
func _frames_row(call: String, app: String) -> Control:
	var newest: Control = null
	for row: Node in _rows():
		if not call.is_empty() and str(row.get_meta("frames_call", "")) == call:
			return row as Control
	var running := _newest_live()
	if running != null and str(running.get_meta("kind")) == "call":
		return running
	for row: Node in _rows():
		if str(row.get_meta("kind", "")) == "call":
			newest = row as Control
			break
	if newest != null:
		return newest
	_settle_kind("step", "success")
	var said := "Making it in %s…" % (app if not app.is_empty() else "its tool")
	var made := _add_row("call", said, said)
	_set_live(made, true)
	return made


## The project's gate refused the call [param id]: running or already ended, its line ends
## with the stop mark and its own words (never "Opened …" with a tick). The card says why.
func refuse(id: String) -> void:
	_flush()
	var row := _find(id)
	if row == null:
		return
	_set_live(row, true)
	_end(row, "stopped")
	_words(row).text = settled(str(row.get_meta("said", "")))
	_sync_live()


## Progress while a call runs goes under its line ("Importing the result into Godot"). False
## when no call is live, so [param text] becomes a line of its own.
func on_progress(text: String) -> bool:
	if _fold.on:
		return false  # Folded lines are finished: none is a call still running.
	var row := _newest_live()
	if row == null or str(row.get_meta("kind")) != "call":
		return false
	# A test run says its own progress; the ticking "Running scene tests: 3 of 8" repeats it.
	if row.has_meta("tests"):
		return true
	for echo: String in ECHOES:
		if text.begins_with(echo):
			return true
	var note := row.find_child("Note", true, false) as Label
	note.text = text
	note.tooltip_text = text
	note.show()
	(row.get_node("Under") as Control).show()
	_sync_live()
	return true


## Every live line ends as [param kind] ("success", "stopped" or "error"); the art gate's line
## keeps waiting.
func settle(kind: String) -> void:
	_fold.settle(kind)
	for row: Node in _rows():
		if str(row.get_meta("kind", "")) != "gate":
			_end(row as Control, kind)
	_sync_live()


## The whole record ([param all], when the card's fold is opened), or the one live line.
func show_all(all: bool) -> void:
	if all:
		_unfold_all()
	_all = all
	_history.visible = all
	for row: Node in _rows():
		(row as Control).visible = true
	if all:
		UI_MOTION.stagger(_rows())
	_sync_live()


## The live line's top row, where the card's clock rides while the work runs.
func live_line() -> HBoxContainer:
	return _live.get_node("Line") as HBoxContainer if _live.visible else null


## The link on the live line, else on the newest line that has one; null when none shows.
func link() -> Button:
	if _live.visible:
		return LINK.link_of(_live_words())
	for row: Node in _rows():
		var found := LINK.link_of(_words(row))
		if found != null:
			return found
	return null


## The words on show: the live line, or every line newest first when opened.
func texts() -> PackedStringArray:
	var shown := PackedStringArray()
	if _live.visible:
		shown.append(_live_words().text)
	elif _history.visible:
		_unfold_some(-1)
		for row: Node in _rows():
			shown.append(_words(row).text)
	return shown


## The faint line under the live line ("" when none shows).
func live_note() -> String:
	var note := _live.get_node("Under/Note") as Label
	return note.text if _live.visible and note.visible else ""


## True once the trail has any line.
func has_lines() -> bool:
	return _fold.has_any() or not _unfolding.is_empty() or not _rows().is_empty()


## Lines that are steps or calls (thoughts aside), for "5 steps"; folded ones count too.
func step_count() -> int:
	var count := _fold.step_count()
	for record: Dictionary in _unfolding:
		count += 0 if record["kind"] == "thought" else 1
	for row: Node in _rows():
		if str(row.get_meta("kind", "")) != "thought":
			count += 1
	return count


## True while [param text] is on show as the live line or the quiet line under it.
func shows(text: String) -> bool:
	if _newest_live() == null:
		return false
	return _live.visible and (_live_words().text == text or live_note() == text)


## The art gate's line ("Waiting for the look"); it pulses until [method end_gate].
func add_gate(text: String) -> Control:
	_flush()
	var row := _add_row("gate", text, text)
	row.name = "GateStep"
	_set_live(row, true)
	_sync_live()
	return row


## The gate's line is done: [param text] with its tick.
func end_gate(row: Control, text: String) -> void:
	row.set_meta("kind", "step")
	_end(row, "success")
	_words(row).text = text
	LINK.render(_words(row), "", file_opened.emit)
	_sync_live()


func _rows() -> Array:
	return _history.get_children().filter(func(row: Node) -> bool: return not _gone(row))


## A finished call or a thought that is only words is kept as a record while folding; true
## when [param event] was. Anything with more to show (a picture, a size, a link) is built.
func _folds(event: Dictionary, text: String) -> bool:
	var state := str(event.get("state", "running"))
	if text.is_empty() or _find(str(event.get("id", ""))) != null:
		return false
	if str(event.get("note", "")) == "thought":
		_fold.push(FOLD.record("thought", text, text))
		return true
	for key: String in ["picture", "file", "path"]:
		if not str(event.get(key, "")).is_empty():
			return false
	if not state in ["skipped", "done", "failed"]:
		return false
	var ends := {"skipped": "stopped", "done": "success", "failed": "error"}
	_fold.push(FOLD.record("call", text, text, ends[state], state == "skipped"))
	return true


## Folding ends: the newest record becomes a row. The older ones stay folded (they are older
## than anything built from now on) until [method show_all] opens them.
func _flush() -> void:
	if not _fold.on and _fold.tail.is_empty():
		return
	_fold.on = false
	var record := _fold.take_tail()
	if not record.is_empty():
		_build_record(record, false)


## A row for a folded [param record], newest ([param at_end] false) or oldest of all.
func _build_record(record: Dictionary, at_end: bool) -> Control:
	var kind := str(record["kind"])
	var row := _add_row(kind, str(record["text"]), str(record["detail"]))
	if at_end:
		_history.move_child(row, -1)
	if kind == "thought":
		return row
	_set_live(row, true)
	var end := str(record["end"])
	if bool(record["skipped"]):
		_skip(row, str(record["text"]))
	elif not end.is_empty():
		_end(row, end)
	return row


## Every folded line as a row, under the ones built (the fold is opened): the newest at once,
## the rest a frame's budget at a time, so opening a long trail never stalls a frame.
func _unfold_all() -> void:
	_flush()
	var waiting := _unfolding.is_empty()
	_unfolding.append_array(_fold.take_records())
	_unfold_some(UNFOLD_BUDGET_MS)
	if waiting and not _unfolding.is_empty():
		_unfold_later()


## Build waiting folded rows for up to [param budget_ms] (all of them when negative).
func _unfold_some(budget_ms: int) -> void:
	var started := Time.get_ticks_msec()
	while not _unfolding.is_empty():
		if budget_ms >= 0 and Time.get_ticks_msec() - started >= budget_ms:
			return
		_build_record(_unfolding.pop_front(), true)


func _unfold_later() -> void:
	while not _unfolding.is_empty() and is_inside_tree():
		await get_tree().process_frame
		_unfold_some(UNFOLD_BUDGET_MS)


func _build_live() -> VBoxContainer:
	var live := VBoxContainer.new()
	live.name = "Live"
	live.theme_type_variation = "JoineryFlush"
	live.hide()
	var line := HBoxContainer.new()
	line.name = "Line"
	line.theme_type_variation = "JoineryRowTight"
	live.add_child(line)
	var cell := _cell()
	cell.name = "Cell"
	line.add_child(cell)
	var dot := UI.status_dot("working")
	dot.name = "Dot"
	cell.add_child(dot)
	var mark := STYLE.glyph("success")
	mark.name = "Mark"
	mark.hide()
	cell.add_child(mark)
	var words := UI.label("", "JoineryCaption")
	words.name = "Words"
	words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	words.mouse_filter = Control.MOUSE_FILTER_PASS
	line.add_child(words)
	var under := HBoxContainer.new()
	under.name = "Under"
	under.theme_type_variation = "JoineryRowTight"
	under.hide()
	live.add_child(under)
	under.add_child(_cell())
	var note := UI.label("", "JoineryFaint")
	note.name = "Note"
	note.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	note.mouse_filter = Control.MOUSE_FILTER_PASS
	under.add_child(note)
	return live


## The live line follows the newest step: its words, its dot (breathing while it runs) or
## its end mark, an edit's +/− lines; under it the call's progress, or a thought newer than
## the step. Only a real change fades in, so a steady line stays still.
func _sync_live() -> void:
	var step: Control = null
	var thought: Control = null
	for row: Node in _rows():
		if str(row.get_meta("kind", "")) == "thought":
			if thought == null:
				thought = row as Control
		else:
			step = row as Control
			break
	_live.visible = not _all and (step != null or thought != null)
	if _live_frames != null:
		# The asset shows while the call that makes it is the current step.
		_live_frames.visible = step != null and step == _live_frames_row
	if not _live.visible:
		_stop_dot()
		return
	var words := _live_words()
	var cell := _live.get_node("Line/Cell") as Control
	var dot := cell.get_node("Dot") as CanvasItem
	var mark := cell.get_node("Mark") as TextureRect
	var said := ""
	var under := ""
	if step == null:
		# Before the first step, the agent's thought is the line, from the trail's own edge.
		said = _words(thought).text
		words.theme_type_variation = "JoineryFaint"
		cell.hide()
	else:
		said = _words(step).text
		words.theme_type_variation = "JoineryCaption"
		cell.show()
		var running := bool(step.get_meta("live", false))
		dot.visible = running
		mark.visible = not running
		if running:
			if not dot.has_meta("breathing"):
				dot.set_meta("breathing", true)
				UI_MOTION.breathe(dot)
		else:
			_stop_dot()
			var spec: Array = ENDS.get(str(step.get_meta("end", "success")), ENDS["success"])
			STYLE.set_glyph(mark, spec[0], spec[1])
		var note := step.find_child("Note", true, false) as Label
		if note.visible and not note.text.is_empty() and running:
			under = note.text
		elif thought != null:
			under = _words(thought).text
	_sync_size(step)
	words.text = said
	words.tooltip_text = said
	if step != null and step.has_meta("path"):
		LINK.render(words, str(step.get_meta("path")), file_opened.emit)
	else:
		LINK.clear(words)
	var note_label := _live.get_node("Under/Note") as Label
	note_label.text = under
	note_label.tooltip_text = under
	var under_row := _live.get_node("Under") as Control
	var was := _said.duplicate()
	_said = [step, said, under]
	under_row.visible = not under.is_empty()
	if was.is_empty():
		UI_MOTION.fade_in(_live)
		return
	if was[0] != step or str(was[1]) != said:
		UI_MOTION.fade_in(words if words.visible else LINK.shown(words))
	if under_row.visible and str(was[2]) != under:
		UI_MOTION.fade_in(under_row)


## The live line's "+12 −3", copied from its step.
func _sync_size(step: Control) -> void:
	var line := _live.get_node("Line") as HBoxContainer
	var old := line.get_node_or_null("Size")
	if old != null:
		line.remove_child(old)
		old.queue_free()
	if step == null or not step.has_meta("size"):
		return
	var counts: Array = step.get_meta("size")
	var size_row := _size_row(str(step.get_meta("file", "")), int(counts[0]), int(counts[1]))
	line.add_child(size_row)
	# The clock (the card's) stays last.
	for child: Node in line.get_children():
		if child is Label and child.name != "Words" and child != size_row:
			line.move_child(child, -1)


func _stop_dot() -> void:
	var dot := _live.get_node("Line/Cell/Dot") as CanvasItem
	if dot.has_meta("breathing"):
		dot.remove_meta("breathing")
		UI_MOTION.stop(dot)


func _live_words() -> Label:
	return _live.get_node("Line/Words") as Label


func _add_row(kind: String, text: String, detail: String) -> VBoxContainer:
	var row := VBoxContainer.new()
	row.theme_type_variation = "JoineryFlush"
	row.set_meta("kind", kind)
	row.set_meta("said", text)
	row.mouse_filter = Control.MOUSE_FILTER_PASS
	var line := HBoxContainer.new()
	line.name = "Line"
	line.theme_type_variation = "JoineryRowTight"
	row.add_child(line)
	var cell := _cell()
	cell.name = "Cell"
	line.add_child(cell)
	if kind == "thought":
		# A thought reads as narration: from the trail's own edge, no dot.
		cell.hide()
	else:
		cell.add_child(UI.status_dot("working"))
	var words := UI.label(text, "JoineryFaint" if kind == "thought" else "JoineryCaption")
	words.name = "Words"
	words.tooltip_text = detail if not detail.is_empty() else text
	words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	words.mouse_filter = Control.MOUSE_FILTER_PASS
	line.add_child(words)
	# Under the line, after the dot's column: the call's progress, a picture it made, a test
	# run's results.
	var under := HBoxContainer.new()
	under.name = "Under"
	under.theme_type_variation = "JoineryRowTight"
	under.hide()
	row.add_child(under)
	under.add_child(_cell())
	var body := VBoxContainer.new()
	body.theme_type_variation = "JoineryFlush"
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	under.add_child(body)
	var note := UI.label("", "JoineryFaint")
	note.name = "Note"
	note.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	note.mouse_filter = Control.MOUSE_FILTER_PASS
	note.hide()
	body.add_child(note)
	_history.add_child(row)
	_history.move_child(row, 0)
	return row


## The dot's column: as wide as a caption line is tall.
func _cell() -> CenterContainer:
	var cell := CenterContainer.new()
	STYLE.on_theme(
		cell,
		func() -> void:
			var side := float(UI_THEME.space(cell, 4))
			cell.custom_minimum_size = Vector2(side, side)
	)
	return cell


## "+12 −3" after an edit's words: what it added in the success colour, what it took out in
## the danger colour, in tabular digits.
func _show_size(row: Control, file: String, added: int, removed: int) -> void:
	if added == 0 and removed == 0:
		return
	var line := row.get_node("Line") as HBoxContainer
	line.add_child(_size_row(file, added, removed))
	row.set_meta("size", [added, removed])
	row.set_meta("file", file)


func _size_row(file: String, added: int, removed: int) -> HBoxContainer:
	var size_row := HBoxContainer.new()
	size_row.name = "Size"
	size_row.theme_type_variation = "JoineryRowTight"
	size_row.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	size_row.tooltip_text = "%s: %d lines added, %d removed" % [file, added, removed]
	size_row.mouse_filter = Control.MOUSE_FILTER_PASS
	for part: Array in [
		["+%d" % added, "JoineryAddedNumeric", added],
		["−%d" % removed, "JoineryRemovedNumeric", removed],
	]:
		if int(part[2]) == 0:
			continue
		var count := UI.label(str(part[0]), str(part[1]))
		count.text_overrun_behavior = TextServer.OVERRUN_NO_TRIMMING
		size_row.add_child(count)
	return size_row


## A render or texture the call made, small under its line. A picture that won't load shows
## nothing.
func _show_picture(row: Control, path: String) -> void:
	if path.is_empty() or row.find_child("Picture", true, false) != null:
		return
	var file := ProjectSettings.globalize_path(path) if path.begins_with("res://") else path
	if not FileAccess.file_exists(file):
		return
	var image := Image.load_from_file(file)
	if image == null or image.is_empty():
		return
	var picture := TextureRect.new()
	picture.name = "Picture"
	picture.texture = ImageTexture.create_from_image(image)
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT
	picture.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	picture.tooltip_text = path.get_file()
	picture.accessibility_name = "Picture: " + path.get_file()
	var ratio := float(image.get_width()) / maxf(1.0, float(image.get_height()))
	STYLE.on_theme(
		picture,
		func() -> void:
			var tall := UI_THEME.unit(picture) * PICTURE_UNITS
			picture.custom_minimum_size = Vector2(tall * ratio, tall)
	)
	var note := row.find_child("Note", true, false) as Label
	note.hide()
	note.get_parent().add_child(picture)
	(row.get_node("Under") as Control).show()


func _find(id: String) -> Control:
	if id.is_empty():
		return null
	for row: Node in _rows():
		if str(row.get_meta("trail_id", "")) == id:
			return row as Control
	return null


func _newest_live() -> Control:
	for row: Node in _rows():
		if bool(row.get_meta("live", false)):
			return row as Control
	return null


func _set_live(row: Control, on: bool) -> void:
	row.set_meta("live", on)


## Every live line of [param kind] ends as [param end].
func _settle_kind(kind: String, end: String) -> void:
	for row: Node in _rows():
		if str(row.get_meta("kind", "")) == kind:
			_end(row as Control, end)


## A live line ends: its dot becomes the tick (or the stop, or the error), and its words read
## as done: past tense on success, never a trailing ellipsis.
func _end(row: Control, kind: String) -> void:
	if not bool(row.get_meta("live", false)):
		return
	_set_live(row, false)
	row.set_meta("end", kind)
	var cell := row.get_node("Line/Cell") as CenterContainer
	for dot: Node in cell.get_children():
		cell.remove_child(dot)
		dot.queue_free()
	var spec: Array = ENDS.get(kind, ENDS["success"])
	var picture := STYLE.glyph(spec[1])
	STYLE.set_glyph(picture, spec[0], spec[1])
	cell.add_child(picture)
	var words := _words(row)
	words.text = past_tense(words.text) if kind == "success" else settled(words.text)
	words.tooltip_text = words.text if words.tooltip_text.is_empty() else words.tooltip_text
	LINK.render(words, "", file_opened.emit)
	# The progress under a finished call has said its piece; a picture, the asset it made
	# and results stay. The asset's preview rests on its last frame.
	(row.find_child("Note", true, false) as Control).hide()
	var preview := row.find_child("LivePreview", true, false) as LIVE
	if preview != null:
		preview.settle()
		if row == _live_frames_row and _live_frames != null:
			_live_frames.settle()
	var keeps := (
		row.find_child("Picture", true, false) != null
		or row.find_child("Results", true, false) != null
		or preview != null
	)
	(row.get_node("Under") as Control).visible = keeps


static func _words(row: Node) -> Label:
	return row.get_node("Line/Words") as Label


static func _gone(row: Node) -> bool:
	return row.is_queued_for_deletion()


## "Exporting the model…" -> "Exported the model". Lines that don't start with a verb in
## "-ing" only lose their trailing ellipsis.
static func past_tense(text: String) -> String:
	var line := settled(text)
	var space := line.find(" ")
	var word := line if space < 0 else line.substr(0, space)
	var lower := word.to_lower()
	var stem := lower.trim_suffix("ing")
	if stem == lower or stem.length() < 2 or not RegEx.create_from_string("[aeiouy]").search(stem):
		return line
	var done: String = IRREGULAR.get(lower, "")
	if done.is_empty():
		if stem.ends_with("y") and not "aeiou".contains(stem[-2]):
			done = stem.left(-1) + "ied"
		elif stem.ends_with("e"):
			done = stem + "d"
		else:
			done = stem + "ed"
	if word[0] != lower[0]:
		done = done[0].to_upper() + done.substr(1)
	return done + line.substr(word.length())


## [param text] without its trailing ellipsis.
static func settled(text: String) -> String:
	var line := text.strip_edges()
	for tail: String in ["…", "..."]:
		line = line.trim_suffix(tail)
	return line.strip_edges()
