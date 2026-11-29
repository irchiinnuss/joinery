@tool
extends RefCounted
## The evidence attached to the first divergent replay checkpoint.

const UI := preload("ui_components.gd")
const UI_THEME := preload("ui_theme.gd")


static func button(parent: Control, trace: Dictionary, fix: Callable) -> Button:
	var frame := int(trace.get("frame", 0))
	var link := UI.quiet("Inspect %s at frame %d" % [str(trace.get("name", "replay")), frame])
	link.name = "ReplayTrace"
	link.alignment = HORIZONTAL_ALIGNMENT_LEFT
	link.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	link.tooltip_text = link.text
	UI.bind_height(link, "sm")
	link.pressed.connect(_open.bind(parent, trace, fix))
	return link


static func _open(parent: Control, trace: Dictionary, fix: Callable) -> void:
	var dialog := AcceptDialog.new()
	dialog.name = "ReplayCheckpoint"
	dialog.title = "Replay checkpoint"
	dialog.ok_button_text = "Close"
	var evidence := TextEdit.new()
	evidence.name = "ReplayEvidence"
	evidence.accessibility_name = "Replay input, expected and actual state, and game log"
	evidence.editable = false
	evidence.wrap_mode = TextEdit.LINE_WRAPPING_BOUNDARY
	evidence.text = _text(trace)
	dialog.add_child(evidence)
	var action := dialog.add_button("Draft a fix", true, "fix")
	action.theme_type_variation = "JoineryPrimaryButton"
	action.tooltip_text = "Attach this replay checkpoint to a draft you can edit and send"
	dialog.custom_action.connect(
		func(command: StringName) -> void:
			if command == &"fix":
				dialog.hide()
				dialog.queue_free()
				fix.call(trace)
	)
	dialog.confirmed.connect(dialog.queue_free)
	dialog.canceled.connect(dialog.queue_free)
	parent.add_child(dialog)
	dialog.popup_centered(UI_THEME.dialog_size(parent, "doc"))


static func _text(trace: Dictionary) -> String:
	var lines := PackedStringArray([
		"%s · Frame %d · %.2f s" % [
			str(trace.get("name", "Replay")), int(trace.get("frame", 0)),
			float(trace.get("seconds", 0.0)),
		],
		str(trace.get("scene", "")),
	])
	var states: Array = trace.get("states", [])
	if not states.is_empty():
		lines.append("\nCheckpoint state")
		lines.append("Expected values from %s" % str(trace.get("reference", "Recording")).to_lower())
	for row: Dictionary in states:
		lines.append("%s\n  Expected  %s\n  Actual       %s" % [
			row.get("field", ""), row.get("expected", ""), row.get("actual", ""),
		])
	var press: Dictionary = trace.get("last_press", {})
	if not press.is_empty():
		lines.append("\nLast press before checkpoint")
		lines.append(_input(press))
	lines.append("\nInputs before checkpoint")
	var inputs: Array = trace.get("inputs", [])
	for row: Dictionary in inputs:
		lines.append(_input(row))
	if inputs.is_empty():
		lines.append("No input was recorded before this checkpoint.")
	_probe(lines, trace.get("baseline_probe", []), "Controller before the change")
	_probe(lines, trace.get("probe", []), "Controller in the staged game")
	lines.append("\nNearby game logs")
	var logs: Array = trace.get("logs", [])
	for row: Dictionary in logs:
		var location := str(row.get("where", ""))
		lines.append("[%d] %s  %s%s" % [
			int(row.get("frame", 0)), str(row.get("kind", "")), str(row.get("message", "")),
			" (%s)" % location if not location.is_empty() else "",
		])
	if logs.is_empty():
		lines.append("No nearby logs were captured.")
	return "\n".join(lines)


static func _probe(lines: PackedStringArray, samples: Array, title: String) -> void:
	if samples.is_empty():
		return
	lines.append("\n" + title)
	for sample: Dictionary in samples:
		var line := "[%d] %s · vertical velocity %s" % [
			int(sample.get("frame", 0)),
			"grounded" if sample.get("grounded", false) else "airborne",
			str(sample.get("vertical_velocity", "")),
		]
		if sample.get("jump_pressed", false):
			line += " · jump pressed"
		if sample.get("jump_accepted", false):
			line += " · jump accepted"
		lines.append(line)


static func _input(row: Dictionary) -> String:
	return "[%d] %s" % [int(row.get("frame", 0)), str(row.get("event", ""))]
