@tool
extends VBoxContainer
## The review rail's glance under the title: what changed in plain words ("Door 20% wider ·
## wood darker · 2 files", up to two lines), the checks as small chips ("Checks passed",
## "Reviewer checking…", "1 warning"), and the reviewer's worst note as one quiet line when
## there are any ("· 2 more"). The full texts are in tooltips and in Details ([method info]).
##
## A request with a to-do (ADR 0060) adds what "done" meant, checked: a chip "2 of 3 done" and
## one row per item, Pass, Fail or Inconclusive with the evidence under its words.

signal fix_replay_requested(trace: Dictionary)

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const GLANCE := preload("review_glance.gd")
const REPLAY_TRACE := preload("review_replay_trace.gd")
## Severity -> [icon, tint role, word].
const NOTE_LOOK := {
	0: ["", "text_muted", "note"],
	1: ["warning", "text_muted", "warning"],
	2: ["error", "danger", "blocker"],
}
## Lines the facts take at most before they end in an ellipsis.
const FACT_LINES := 2
## Done-when status -> [glyph (ui_components.gd status_icon), word].
const DONE_LOOK := {
	"pass": ["done", "Pass"],
	"fail": ["failed", "Fail"],
	"inconclusive": ["warning", "Inconclusive"],
}

var _review: Dictionary = {}
var _measured: Array = []
var _notes: Array[Dictionary] = []
var _reviewer := ""
var _facts: Label
var _facts_line := ""
var _chips: HFlowContainer
var _status: PanelContainer
var _status_icon: TextureRect
var _status_text: Label
var _reviewer_chip: PanelContainer
var _reviewer_text: Label
## One chip per note severity present: {severity: chip}.
var _note_chips := {}
var _notes_row: HBoxContainer
var _notes_text: Label
var _info: VBoxContainer
var _info_checks: Label
var _info_notes: VBoxContainer
## The to-do's done-when results ({id, text, status, evidence}), and where they show.
var _done: Array[Dictionary] = []
var _replay_traces: Array = []
var _done_chip: Array
var _done_rows: VBoxContainer
## Advisory hunk marks from the diff, reported but never applied here.
var _hunk_chip: Array
var _hunk_decided := 0
var _hunk_total := 0


func _init() -> void:
	theme_type_variation = "JoineryStack"
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	accessibility_name = "What changed"
	_facts = UI.label("", "", true)
	_facts.max_lines_visible = FACT_LINES
	_facts.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_facts.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_facts.mouse_filter = Control.MOUSE_FILTER_PASS
	_facts.accessibility_name = "What changed"
	add_child(_facts)
	_chips = HFlowContainer.new()
	_chips.name = "Checks"
	_chips.accessibility_name = "Checks"
	add_child(_chips)
	var status := _chip("success", "success")
	_status = status[0]
	_status_icon = status[1]
	_status_text = status[2]
	var reviewer := _chip("", "text_muted")
	_reviewer_chip = reviewer[0]
	_reviewer_text = reviewer[2]
	_reviewer_chip.hide()
	_done_chip = _chip("success", "success")
	(_done_chip[0] as Control).hide()
	_hunk_chip = _chip("", "text_muted")
	(_hunk_chip[0] as Control).hide()
	for severity: int in [2, 1, 0]:
		var look: Array = NOTE_LOOK[severity]
		var made := _chip(look[0], look[1])
		(made[0] as Control).hide()
		_note_chips[severity] = made
	_done_rows = VBoxContainer.new()
	_done_rows.name = "DoneWhen"
	_done_rows.theme_type_variation = "JoineryTight"
	_done_rows.accessibility_name = "Check evidence"
	_done_rows.hide()
	add_child(_done_rows)
	_notes_row = HBoxContainer.new()
	_notes_row.theme_type_variation = "JoineryRowTight"
	_notes_row.accessibility_name = "Reviewer notes"
	add_child(_notes_row)
	# The chips carry the severity; the line only says what the worst note is.
	_notes_text = UI.label("", "JoineryCaption", true)
	_notes_text.max_lines_visible = FACT_LINES
	_notes_text.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_notes_text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_notes_text.mouse_filter = Control.MOUSE_FILTER_PASS
	_notes_row.add_child(_notes_text)
	_notes_row.hide()
	_info = VBoxContainer.new()
	_info.theme_type_variation = "JoineryTight"
	_info.accessibility_name = "Checks and notes"
	_info_checks = UI.label("", "JoineryCaption", true)
	_info.add_child(_info_checks)
	_info_notes = VBoxContainer.new()
	_info_notes.theme_type_variation = "JoineryTight"
	_info.add_child(_info_notes)


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		_tint()
	elif what == NOTIFICATION_PREDELETE and is_instance_valid(_info) and _info.get_parent() == null:
		_info.free()


## Show [param review] ({facts?, changes?, diff?, scene_count?, checks?, review_notes?,
## reviewer_status?}). Measured facts are cleared until [method set_measured].
func show_review(review: Dictionary) -> void:
	_review = review.duplicate()
	_measured = []
	_notes = GLANCE.sorted_notes(review.get("review_notes", []))
	_reviewer = _status_of(review)
	_done = _results(review.get("done_when", []))
	_replay_traces = review.get("replay_traces", [])
	_sync()


## Add what the media measured (an image darker, a sound shorter) to the facts line.
func set_measured(facts: Array) -> void:
	if facts == _measured:
		return
	_measured = facts.duplicate()
	_sync()


## Take extra fields of the review event: the agent's facts, the checks, the reviewer's notes
## and status. Missing keys keep what is shown.
func update(extra: Dictionary) -> void:
	for key: String in ["facts", "checks"]:
		if extra.has(key):
			_review[key] = extra[key]
	if extra.has("checks") and not extra.has("failed_checks"):
		_review.erase("failed_checks")
	if extra.has("failed_checks"):
		_review["failed_checks"] = extra["failed_checks"]
	var fresh := false
	if extra.has("review_notes"):
		var arrived := GLANCE.sorted_notes(extra["review_notes"])
		fresh = arrived.size() > _notes.size()
		_notes = arrived
	var status := _status_of(extra)
	if not status.is_empty() or extra.has("reviewer_status"):
		_reviewer = status
	if extra.has("done_when"):
		_done = _results(extra["done_when"])
	if extra.has("replay_traces"):
		_replay_traces = extra["replay_traces"]
	_sync()
	if fresh and is_inside_tree():
		UI_MOTION.fade_in(_notes_row)
		for chip: Array in _note_chips.values():
			if (chip[0] as Control).visible:
				UI_MOTION.fade_in(chip[0])


## Forget the review.
func clear() -> void:
	show_review({})


## The facts line as shown.
func facts_text() -> String:
	return _facts_line


## The checks as shown, chip by chip ("Checks passed", "Checks passed · Reviewer checking…").
func status_text() -> String:
	if _reviewer_chip.visible:
		return _status_text.text + " · " + _reviewer_text.text
	return _status_text.text


## The notes line as shown ("" without notes).
func notes_text() -> String:
	return _notes_text.text if _notes_row.visible else ""


## The note chips as shown, worst first ("1 warning", "2 notes").
func note_chips() -> Array[String]:
	var words: Array[String] = []
	for severity: int in [2, 1, 0]:
		var chip: Array = _note_chips[severity]
		if (chip[0] as Control).visible:
			words.append((chip[2] as Label).text)
	return words


## The done-when chip as shown ("" without a to-do): "2 of 3 done".
func done_text() -> String:
	return (_done_chip[2] as Label).text if (_done_chip[0] as Control).visible else ""


## The diff's hunk marks, as a chip in the checks row. They are notes; only the panel's
## Accept and Discard apply the change.
func set_hunk_tally(decided: int, total: int) -> void:
	_hunk_decided = decided
	_hunk_total = total
	_sync()


## The hunk tally as shown ("" when the diff has no hunks).
func hunk_tally_text() -> String:
	return (_hunk_chip[2] as Label).text if (_hunk_chip[0] as Control).visible else ""


## The done-when rows as shown: [{text, status, evidence}].
func done_rows() -> Array[Dictionary]:
	var found: Array[Dictionary] = []
	for row: Node in _done_rows.get_children():
		if row.is_queued_for_deletion():
			continue
		(
			found
			. append(
				{
					"text": (row.find_child("Words", true, false) as Label).text,
					"status": str(row.get_meta("status", "")),
					"evidence": (row.find_child("Evidence", true, false) as Label).text,
				}
			)
		)
	return found


## The reviewer's notes, worst first.
func notes() -> Array[Dictionary]:
	return _notes.duplicate()


## True when the change is small enough to decide from the chat card.
func simple(assets: int) -> bool:
	# A done-when item that failed is worth opening the panel for.
	for result: Dictionary in _done:
		if str(result.get("status", "")) == "fail":
			return false
	return GLANCE.is_simple(_review, assets, _notes)


## The checks and notes in full, for Details. The panel places it.
func info() -> Control:
	return _info


## True when Details have checks or notes to show.
func has_info() -> bool:
	return not _info_checks.text.is_empty() or _info_notes.get_child_count() > 0


func _sync() -> void:
	var line := GLANCE.facts_line(_review, _measured)
	_facts_line = line
	# A wrapped line never starts with its separator: the dot stays with the fact before it.
	_facts.text = line.replace(" · ", "\u00a0· ")
	var paths := PackedStringArray()
	for change: Variant in _review.get("changes", []):
		if change is Dictionary:
			var path := str((change as Dictionary).get("path", "")).strip_edges()
			if not path.is_empty() and not path in paths:
				paths.append(path)
	_facts.tooltip_text = line if paths.is_empty() else line + "\n" + "\n".join(paths)
	_facts.visible = not line.is_empty()
	var checks := GLANCE.checks_text(_review)
	_status_text.text = checks
	var detail := GLANCE.checks_detail(_review)
	_status.tooltip_text = detail
	if detail.is_empty() and checks == "Not checked":
		_status.tooltip_text = "No check results were recorded."
	_status_icon.visible = checks != "Not checked"
	if checks == "Checks failed":
		UI.bind_icon(_status_icon, "error", "texture")
		_status_icon.set_meta("role", "danger")
	else:
		UI.bind_icon(_status_icon, "success", "texture")
		_status_icon.set_meta("role", "success")
	_status.visible = not _review.is_empty()
	var reviewer := GLANCE.reviewer_text(_reviewer)
	_reviewer_text.text = reviewer
	_reviewer_chip.visible = not reviewer.is_empty() and not _review.is_empty()
	_reviewer_chip.tooltip_text = "The reviewer agent reads the change before you decide"
	var counts := {0: 0, 1: 0, 2: 0}
	for note: Dictionary in _notes:
		counts[GLANCE.severity(note)] += 1
	var words := PackedStringArray()
	for note: Dictionary in _notes:
		words.append(_note_words(note))
	for severity: int in [2, 1, 0]:
		var chip: Array = _note_chips[severity]
		var count: int = counts[severity]
		(chip[0] as Control).visible = count > 0
		var word: String = NOTE_LOOK[severity][2]
		(chip[2] as Label).text = "%d %s%s" % [count, word, "" if count == 1 else "s"]
		(chip[0] as Control).tooltip_text = "\n".join(words)
	_sync_done()
	var hunk_chip := _hunk_chip[0] as Control
	hunk_chip.visible = _hunk_total > 0 and not _review.is_empty()
	(_hunk_chip[2] as Label).text = "%d of %d hunks decided" % [_hunk_decided, _hunk_total]
	hunk_chip.tooltip_text = (
		"Your marks in the diff are notes. Only Accept or Discard applies the change."
	)
	_chips.visible = (
		_status.visible or _reviewer_chip.visible or not _notes.is_empty() or hunk_chip.visible
	)
	var summary := GLANCE.notes_line(_notes)
	_notes_text.text = summary
	_notes_text.tooltip_text = "\n".join(words)
	_notes_row.visible = not summary.is_empty()
	_info_checks.text = detail
	_info_checks.visible = not detail.is_empty()
	for child: Node in _info_notes.get_children():
		_info_notes.remove_child(child)
		child.queue_free()
	for note: Dictionary in _notes:
		var row := HBoxContainer.new()
		row.theme_type_variation = "JoineryRowTight"
		_info_notes.add_child(row)
		var look: Array = NOTE_LOOK[GLANCE.severity(note)]
		var icon := _glyph(look[0] if not str(look[0]).is_empty() else "chats")
		icon.set_meta("role", look[1])
		row.add_child(icon)
		var text := UI.label(_note_words(note), "JoineryCaption", true)
		text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		row.add_child(text)
	_tint()


## What "done" meant, checked: the chip ("2 of 3 done", its glyph the worst result) and a
## row per item with its result and evidence.
func _sync_done() -> void:
	for child: Node in _done_rows.get_children():
		_done_rows.remove_child(child)
		child.queue_free()
	var chip := _done_chip[0] as Control
	chip.visible = not _done.is_empty() and not _review.is_empty()
	_done_rows.visible = chip.visible or not _replay_traces.is_empty()
	for trace: Dictionary in _replay_traces:
		_done_rows.add_child(REPLAY_TRACE.button(self, trace, fix_replay_requested.emit))
	if not chip.visible:
		return
	var passed := 0
	var worst := "done"
	for result: Dictionary in _done:
		var status := str(result.get("status", ""))
		if status == "pass":
			passed += 1
		elif status == "fail":
			worst = "failed"
		elif worst == "done":
			worst = "warning"
	(_done_chip[2] as Label).text = "%d of %d done" % [passed, _done.size()]
	chip.tooltip_text = "What done means for this request, checked after Joinery's checks"
	# The chip's glyph follows the worst result, tinted like the status icons.
	var glyph := _done_chip[1] as TextureRect
	var spec: Array = UI.STATUS_ICONS[worst]
	UI.bind_icon(glyph, str(spec[0]), "texture")
	glyph.set_meta("role", str(spec[1]))
	for result: Dictionary in _done:
		_done_rows.add_child(_done_row(result))


func _done_row(result: Dictionary) -> HBoxContainer:
	var status := str(result.get("status", "inconclusive"))
	var look: Array = DONE_LOOK.get(status, DONE_LOOK["inconclusive"])
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryRowTight"
	row.set_meta("status", status)
	var icon := UI.status_icon(str(look[0]))
	icon.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
	icon.tooltip_text = str(look[1])
	row.add_child(icon)
	var words := VBoxContainer.new()
	words.theme_type_variation = "JoineryTight"
	words.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(words)
	var text := UI.label(str(result.get("text", "")), "", true)
	text.name = "Words"
	text.accessibility_name = "%s: %s" % [str(result.get("text", "")), str(look[1])]
	words.add_child(text)
	var evidence := UI.label(str(result.get("evidence", "")), "JoineryCaption", true)
	evidence.name = "Evidence"
	words.add_child(evidence)
	if result.get("trace") is Dictionary and not result["trace"].is_empty():
		words.add_child(REPLAY_TRACE.button(self, result["trace"], fix_replay_requested.emit))
	return row


static func _results(value: Variant) -> Array[Dictionary]:
	var found: Array[Dictionary] = []
	if value is Array:
		for item: Variant in value:
			if item is Dictionary and not str((item as Dictionary).get("text", "")).is_empty():
				found.append(item as Dictionary)
	return found


static func _note_words(note: Dictionary) -> String:
	var text := str(note.get("text", "")).strip_edges()
	var file := str(note.get("file", ""))
	return text if file.is_empty() else "%s · %s" % [text, file.get_file()]


## The reviewer's status from an event: "reviewer_status", or "reviewer": {status}.
static func _status_of(event: Dictionary) -> String:
	var reviewer: Variant = event.get("reviewer", {})
	if reviewer is Dictionary and (reviewer as Dictionary).has("status"):
		return str((reviewer as Dictionary)["status"])
	return str(event.get("reviewer_status", ""))


func _tint() -> void:
	if not is_inside_tree():
		return
	var icons: Array = _info_notes.find_children("*", "TextureRect", true, false)
	icons.append_array(_chips.find_children("*", "TextureRect", true, false))
	for icon: Node in icons:
		var role := str(icon.get_meta("role", "text_muted"))
		(icon as TextureRect).self_modulate = UI_THEME.color(self, role)


## A status chip in the checks row: [the chip, its icon (or null), its label].
func _chip(icon_name: String, role: String) -> Array:
	var chip := PanelContainer.new()
	chip.theme_type_variation = "JoineryStatusChip"
	chip.mouse_filter = Control.MOUSE_FILTER_PASS
	_chips.add_child(chip)
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryRowTight"
	row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	chip.add_child(row)
	var icon: TextureRect = null
	if not icon_name.is_empty():
		icon = _glyph(icon_name)
		icon.set_meta("role", role)
		row.add_child(icon)
	var words := UI.label("", "JoineryCaption")
	words.text_overrun_behavior = TextServer.OVERRUN_NO_TRIMMING
	words.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	words.mouse_filter = Control.MOUSE_FILTER_IGNORE
	row.add_child(words)
	return [chip, icon, words]


func _glyph(icon_name: String) -> TextureRect:
	var icon := TextureRect.new()
	icon.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
	icon.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	icon.mouse_filter = Control.MOUSE_FILTER_IGNORE
	UI.bind_icon(icon, icon_name, "texture")
	return icon
