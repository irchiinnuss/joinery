@tool
extends RefCounted
## The folded part of a work trail (sidebar_trail.gd) while a saved chat is put back: its steps
## are finished and the card shows only the newest, so each one is kept as a small record
## instead of a row of controls. The newest record is built as a row when the replay ends; the
## rest only when the card's fold is opened. A chat of hundreds of steps then switches and
## scrolls without building rows nobody sees.
##
## A record: {kind: "step"|"call"|"thought", text, detail, end, skipped}. [code]end[/code] is
## how the line ended ("success", "error", "stopped") or "" while it still counts as running.

## True while records are taken instead of rows.
var on := false
## Records older than the tail, oldest first.
var records: Array = []
## The newest record; {} when none.
var tail: Dictionary = {}


## [param record] is the newest line now; the step before it is done, as a new line settles it.
func push(record: Dictionary) -> void:
	if not tail.is_empty():
		if str(tail["end"]).is_empty() and record["kind"] != "thought" and tail["kind"] == "step":
			tail["end"] = "success"
		records.append(tail)
	tail = record


## A record of a line that says [param text].
static func record(
	kind: String, text: String, detail := "", end := "", skipped := false
) -> Dictionary:
	return {"kind": kind, "text": text, "detail": detail, "end": end, "skipped": skipped}


## Every line still running ends as [param kind] (the request finished).
func settle(kind: String) -> void:
	if not tail.is_empty() and str(tail["end"]).is_empty() and tail["kind"] != "thought":
		tail["end"] = kind


## The tail, taken out to be built as a row.
func take_tail() -> Dictionary:
	var taken := tail
	tail = {}
	return taken


## The records, newest first, taken out to be built as rows.
func take_records() -> Array:
	var taken := records.duplicate()
	taken.reverse()
	records.clear()
	return taken


## True when any line is folded.
func has_any() -> bool:
	return not tail.is_empty() or not records.is_empty()


## The folded lines that are steps or calls (thoughts aside).
func step_count() -> int:
	var count := 0
	for each: Dictionary in records + ([tail] if not tail.is_empty() else []):
		if each["kind"] != "thought":
			count += 1
	return count
