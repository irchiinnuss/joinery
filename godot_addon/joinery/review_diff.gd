# gdlint: disable=max-public-methods
@tool
extends PanelContainer
## A text change in one column: a unified diff with a little context, or Before and After in
## two columns when there is room. Replaced characters are highlighted inside their lines.
## Fold context collapses long unchanged runs but keeps two lines on either side of a change.
## The full diff always stays in Details. Each hunk can be marked Accepted or Skipped;
## those marks are notes for the user, never a decision on the transaction.

## A hunk's mark changed. The dictionary has {path, hunk_index, line_range, verdict}.
signal hunk_verdict_changed(decision: Dictionary)
## The marks changed (a verdict, a new diff or a clear).
signal hunk_decisions_changed

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const DETAILS := preload("review_details.gd")
const HUNKS := preload("review_hunk_bar.gd")
## Diff lines shown at most; the rest are counted.
const MAX_LINES := 120
## Below this width, in em, only the unified diff fits beside a file list.
const SPLIT_MIN_EM := 52.0
## Unchanged lines kept on each side of a change when context is folded.
const CONTEXT_LINES := 2
## A density step removes the theme's line separation so more lines fit at once.
const COMPACT_LINE_SEPARATION := 0

var _hunks: HUNKS
var _text: RichTextLabel
var _unified_gutter: RichTextLabel
var _unified_row: HBoxContainer
var _before: RichTextLabel
var _before_gutter: RichTextLabel
var _after: RichTextLabel
var _after_gutter: RichTextLabel
var _toolbar: HBoxContainer
var _mode_box: HBoxContainer
var _modes := ButtonGroup.new()
var _unified_button: Button
var _split_button: Button
var _fold: Button
var _density: Button
var _split_view: HBoxContainer
var _room: Control
var _diff := ""
var _files: Array = []
var _mode := "unified"
## The user's choice survives a narrow spell; empty means follow the available width.
var _wanted_mode := ""
var _folded := false
var _can_fold := false
var _compact := false
var _highlights: Array[String] = []


func _init() -> void:
	theme_type_variation = "JoineryMediaFrame"
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	clip_contents = true
	accessibility_name = "Text changes"
	var inset := MarginContainer.new()
	inset.theme_type_variation = "JoineryInset"
	add_child(inset)
	var stack := VBoxContainer.new()
	stack.theme_type_variation = "JoineryTight"
	stack.mouse_filter = Control.MOUSE_FILTER_PASS
	inset.add_child(stack)
	_toolbar = HBoxContainer.new()
	_toolbar.theme_type_variation = "JoineryRowTight"
	_toolbar.accessibility_name = "Diff controls"
	stack.add_child(_toolbar)
	_mode_box = HBoxContainer.new()
	_mode_box.theme_type_variation = "JoineryRowTight"
	_mode_box.accessibility_name = "Diff layout"
	_modes.allow_unpress = false
	_unified_button = _mode_button("unified", "Unified", "Show one unified diff")
	_split_button = _mode_button("split", "Split", "Show Before and After side by side")
	_mode_box.add_child(_unified_button)
	_mode_box.add_child(_split_button)
	_toolbar.add_child(_mode_box)
	var spacer := Control.new()
	spacer.mouse_filter = Control.MOUSE_FILTER_IGNORE
	spacer.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_toolbar.add_child(spacer)
	_fold = UI.quiet_link("Fold context")
	_fold.toggle_mode = true
	_fold.icon_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	_fold.pressed.connect(_on_fold_pressed)
	_toolbar.add_child(_fold)
	_density = UI.quiet_link("Compact")
	_density.toggle_mode = true
	_density.pressed.connect(_on_density_pressed)
	_toolbar.add_child(_density)
	_hunks = HUNKS.new(self)
	_hunks.verdict_changed.connect(hunk_verdict_changed.emit)
	_hunks.decisions_changed.connect(hunk_decisions_changed.emit)
	stack.add_child(_hunks)
	_text = _reader("Unified diff")
	_unified_gutter = _gutter("Unified diff line numbers")
	_text.get_v_scroll_bar().value_changed.connect(_unified_gutter.get_v_scroll_bar().set_value)
	_unified_row = HBoxContainer.new()
	_unified_row.theme_type_variation = "JoineryFlush"
	_unified_row.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_unified_row.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_unified_row.add_child(_unified_gutter)
	_unified_row.add_child(_text)
	stack.add_child(_unified_row)
	_split_view = HBoxContainer.new()
	_split_view.theme_type_variation = "JoineryRow"
	_split_view.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_split_view.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_split_view.accessibility_name = "Before and After diff"
	stack.add_child(_split_view)
	_before = _reader("Before diff")
	_after = _reader("After diff")
	_before_gutter = _gutter("Before diff line numbers")
	_after_gutter = _gutter("After diff line numbers")
	_before.get_v_scroll_bar().value_changed.connect(_after.get_v_scroll_bar().set_value)
	_after.get_v_scroll_bar().value_changed.connect(_before.get_v_scroll_bar().set_value)
	_before.get_v_scroll_bar().value_changed.connect(_before_gutter.get_v_scroll_bar().set_value)
	_after.get_v_scroll_bar().value_changed.connect(_after_gutter.get_v_scroll_bar().set_value)
	_split_view.add_child(_side("Before", _before, _before_gutter))
	_split_view.add_child(_side("After", _after, _after_gutter))
	_split_view.hide()
	resized.connect(_fit_controls)
	_sync_buttons()
	_sync_density()
	_apply_density()


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		_fit_controls()


## The preview's rectangle beside the file list. Its width, not the panel's, decides whether
## two readable columns fit.
func set_room(room: Control) -> void:
	if _room == room:
		return
	if _room != null and _room.resized.is_connected(_fit_controls):
		_room.resized.disconnect(_fit_controls)
	_room = room
	if _room != null:
		_room.resized.connect(_fit_controls)
	_fit_controls()


## Show the changed lines and context of a unified [param diff]. A new diff follows the width;
## showing the same diff again (for example after a render update) keeps the user's controls.
func show_diff(diff: String) -> void:
	if diff != _diff:
		_diff = diff
		_files = _parse_diff(diff)
		_wanted_mode = ""
		_folded = false
		_compact = false
		_can_fold = _files.any(func(file: Dictionary) -> bool: return _has_long_context(file))
		_hunks.build(_files)
	_sync_fold()
	_sync_density()
	_apply_density()
	_fit_controls()
	_render()
	show()


## Forget the diff and its controls, so the next review starts from its width again.
func clear() -> void:
	_diff = ""
	_files = []
	_wanted_mode = ""
	_folded = false
	_compact = false
	_can_fold = false
	_mode = "unified"
	_hunks.build([])
	_sync_fold()
	_sync_density()
	_apply_density()
	_fit_controls()
	_render()
	hide()


## "unified" or "split".
func mode() -> String:
	return _mode


func mode_button(key: String) -> Button:
	return _unified_button if key == "unified" else _split_button


func fold_button() -> Button:
	return _fold


func density_button() -> Button:
	return _density


## True when lines are shown with tight spacing.
func compact() -> bool:
	return _compact


## The line-number gutter of a view ("unified", "before" or "after"), one entry per shown line.
## Blank entries have no usable hunk header; they are never invented counters.
func line_numbers(side: String) -> Array[String]:
	var gutter := _unified_gutter if side == "unified" else (
		_before_gutter if side == "before" else _after_gutter
	)
	var result: Array[String] = []
	for line: String in gutter.get_parsed_text().split("\n"):
		result.append(line.strip_edges())
	return result


func context_folded() -> bool:
	return _folded


## One entry per hunk: {path, hunk_index, line_range, verdict}. Notes only; the Review panel's
## Accept and Discard remain the only way the change is applied.
func hunk_decisions() -> Array[Dictionary]:
	return _hunks.decisions()


## H and S belong to the focused diff; every other key stays with its own control.
func _input(event: InputEvent) -> void:
	if _hunks.handle(event):
		get_viewport().set_input_as_handled()


## The exact changed substrings highlighted in the view, for tests and assistive checks.
func highlighted_chars() -> Array[String]:
	return _highlights.duplicate()


## The plain text on show (for tests).
func shown_text() -> String:
	if _mode == "split":
		return _before.get_parsed_text() + "\n---\n" + _after.get_parsed_text()
	return _text.get_parsed_text()


func before_text() -> String:
	return _before.get_parsed_text()


func after_text() -> String:
	return _after.get_parsed_text()


## The changed lines per file: [[path, [lines]]], files with no changed lines left out.
static func changed(diff: String) -> Array:
	var found: Array = []
	for file: Dictionary in _parse_diff(diff):
		var lines: Array[String] = []
		for row: Dictionary in file["rows"]:
			if row["kind"] != "change":
				continue
			for line: String in row["removed"]:
				lines.append("-" + line)
			for line: String in row["added"]:
				lines.append("+" + line)
		if not lines.is_empty():
			found.append([file["path"], lines])
	return found


func _mode_button(key: String, word: String, hint: String) -> Button:
	var button := Button.new()
	button.theme_type_variation = "JoinerySegment"
	button.button_group = _modes
	button.toggle_mode = true
	button.focus_mode = Control.FOCUS_ALL
	button.text = word
	button.tooltip_text = hint
	button.accessibility_name = hint
	UI.bind_height(button, "sm")
	UI_MOTION.press_feedback(button)
	button.pressed.connect(_on_mode_pressed.bind(key))
	return button


func _reader(label: String) -> RichTextLabel:
	var reader := RichTextLabel.new()
	reader.scroll_active = true
	reader.selection_enabled = true
	reader.autowrap_mode = TextServer.AUTOWRAP_OFF
	reader.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	reader.size_flags_vertical = Control.SIZE_EXPAND_FILL
	reader.accessibility_name = label
	reader.add_theme_constant_override("paragraph_separation", 0)
	reader.theme_changed.connect(_render)
	return reader


## A narrow, non-selectable column of source line numbers beside a reader. It scrolls with the
## reader but never enters the diff's own text, so selection and shown_text stay about the diff.
func _gutter(label: String) -> RichTextLabel:
	var gutter := RichTextLabel.new()
	gutter.scroll_active = true
	gutter.selection_enabled = false
	gutter.autowrap_mode = TextServer.AUTOWRAP_OFF
	gutter.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	gutter.size_flags_vertical = Control.SIZE_EXPAND_FILL
	gutter.mouse_filter = Control.MOUSE_FILTER_IGNORE
	gutter.accessibility_name = label + ", source line numbers"
	gutter.add_theme_constant_override("paragraph_separation", 0)
	# RichTextLabel re-shows its own bar; keep it transparent so the gutter stays a quiet column.
	gutter.get_v_scroll_bar().modulate.a = 0.0
	gutter.theme_changed.connect(_render)
	return gutter


func _side(word: String, reader: RichTextLabel, gutter: RichTextLabel) -> VBoxContainer:
	var column := VBoxContainer.new()
	column.theme_type_variation = "JoineryTight"
	column.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	column.accessibility_name = word + " changes"
	var heading := UI.label(word, "JoineryCaption")
	heading.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	heading.mouse_filter = Control.MOUSE_FILTER_IGNORE
	column.add_child(heading)
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryFlush"
	row.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.size_flags_vertical = Control.SIZE_EXPAND_FILL
	row.add_child(gutter)
	row.add_child(reader)
	column.add_child(row)
	return column


func _fit_controls() -> void:
	if _text == null:
		return
	_sync_fold()
	var width := size.x
	if _room != null and _room.size.x > 0.0:
		width = _room.size.x
	var needed := _mode_box.get_combined_minimum_size().x
	for control: Control in [_fold, _density]:
		if control.visible:
			needed += control.get_combined_minimum_size().x + UI_THEME.space(self, 2)
	var least := maxf(SPLIT_MIN_EM * _em(), needed)
	var enough := not _files.is_empty() and width >= least
	_mode_box.visible = enough
	if not enough:
		_change_mode("unified", false)
	elif _wanted_mode.is_empty():
		_change_mode("split", false)
	else:
		_change_mode(_wanted_mode, false)


func _em() -> float:
	return float(UI_THEME.font_size(self, "body")) if is_inside_tree() else 14.0


func _on_mode_pressed(key: String) -> void:
	_wanted_mode = key
	_change_mode(key, true)


func _change_mode(value: String, animate: bool) -> void:
	_unified_row.visible = value == "unified"
	_split_view.visible = value == "split"
	if value == _mode:
		_sync_buttons()
		return
	_mode = value
	_sync_buttons()
	_render()
	if animate:
		UI_MOTION.fade_in(_unified_row if value == "unified" else _split_view)


func _sync_buttons() -> void:
	if _unified_button == null:
		return
	_unified_button.set_pressed_no_signal(_mode == "unified")
	_split_button.set_pressed_no_signal(_mode == "split")


func _on_fold_pressed() -> void:
	_folded = not _folded
	_sync_fold()
	_render()
	UI_MOTION.fade_in(_unified_row if _mode == "unified" else _split_view)


func _on_density_pressed() -> void:
	_compact = _density.button_pressed
	_sync_density()
	_apply_density()
	UI_MOTION.fade_in(_unified_row if _mode == "unified" else _split_view)


func _sync_density() -> void:
	if _density == null:
		return
	_density.set_pressed_no_signal(_compact)
	_density.text = "Comfortable" if _compact else "Compact"
	_density.accessibility_name = (
		"Restore comfortable line spacing" if _compact else "Tighten line spacing"
	)
	_density.tooltip_text = (
		"Restore the usual line spacing"
		if _compact
		else "Show more lines by tightening the line spacing"
	)


func _apply_density() -> void:
	if _text == null:
		return
	for reader: RichTextLabel in [
		_text,
		_unified_gutter,
		_before,
		_before_gutter,
		_after,
		_after_gutter,
	]:
		if _compact:
			reader.add_theme_constant_override("line_separation", COMPACT_LINE_SEPARATION)
		else:
			reader.remove_theme_constant_override("line_separation")


func _sync_fold() -> void:
	if _fold == null:
		return
	_fold.visible = _can_fold
	_fold.set_pressed_no_signal(_folded)
	_fold.text = "Show context" if _folded else "Fold context"
	_fold.accessibility_name = "Show unchanged context" if _folded else "Fold unchanged context"
	_fold.tooltip_text = (
		"Show all unchanged lines"
		if _folded
		else "Collapse unchanged lines, keeping %d around each change" % CONTEXT_LINES
	)
	UI.bind_icon(_fold, "disclosure_closed" if _folded else "disclosure_open")


func _render() -> void:
	if _text == null:
		return
	_highlights.clear()
	if _mode == "split":
		_render_split()
	else:
		_render_unified()


func _render_unified() -> void:
	_text.clear()
	_unified_gutter.clear()
	var shown := 0
	var hidden := 0
	var width := _number_width()
	_unified_gutter.custom_minimum_size.x = _gutter_width(width)
	_text.push_mono()
	_unified_gutter.push_mono()
	for index: int in _files.size():
		var file: Dictionary = _files[index]
		if _files.size() > 1:
			if index > 0:
				_text.newline()
				_add_blank(_unified_gutter)
			_add_plain(_text, str(file["path"]).get_file(), "text_faint")
			_text.newline()
			_add_blank(_unified_gutter)
		for row: Dictionary in _display_rows(file):
			var weight := _row_weight(row)
			if shown >= MAX_LINES:
				hidden += weight
				continue
			match str(row["kind"]):
				"context":
					_add_unified(" ", row["text"], {}, "text_muted")
					_add_number(_unified_gutter, _row_number(row, "new", "old"), width)
					shown += 1
				"change":
					var pairs: Array = row["spans"]
					for side: String in ["removed", "added"]:
						var lines: Array = row[side]
						for line_index: int in lines.size():
							if shown >= MAX_LINES:
								hidden += 1
								continue
							var key := "before" if side == "removed" else "after"
							var span: Dictionary = pairs[line_index].get(key, {})
							_add_unified(
								"-" if side == "removed" else "+",
								lines[line_index],
								span,
								"danger" if side == "removed" else "success"
							)
							_add_number(
								_unified_gutter,
								_row_change_number(row, side, line_index),
								width
							)
							shown += 1
				"fold":
					_add_unified("", _fold_text(row["hidden"]), {}, "text_faint")
					_add_blank(_unified_gutter)
					shown += 1
				"gap":
					_add_unified("", "⋯", {}, "text_faint")
					_add_blank(_unified_gutter)
					shown += 1
	_text.pop()
	_unified_gutter.pop()
	if hidden > 0:
		_add_plain(_text, "%s more in Details" % DETAILS.plural(hidden, "line"), "text_muted")
		_add_blank(_unified_gutter)


func _add_unified(prefix: String, value: String, span: Dictionary, role: String) -> void:
	_text.push_color(_role(role))
	_text.add_text(prefix)
	_add_highlighted(_text, value, span)
	_text.pop()
	_text.newline()


func _render_split() -> void:
	_before.clear()
	_after.clear()
	_before_gutter.clear()
	_after_gutter.clear()
	var shown := 0
	var hidden := 0
	var width := _number_width()
	var gutter_width := _gutter_width(width)
	_before_gutter.custom_minimum_size.x = gutter_width
	_after_gutter.custom_minimum_size.x = gutter_width
	_before.push_mono()
	_after.push_mono()
	_before_gutter.push_mono()
	_after_gutter.push_mono()
	for index: int in _files.size():
		var file: Dictionary = _files[index]
		if _files.size() > 1:
			if index > 0:
				_before.newline()
				_after.newline()
				_add_blank(_before_gutter)
				_add_blank(_after_gutter)
			# Name a file once; the blank line keeps the two columns aligned.
			_add_plain(_before, str(file["path"]).get_file(), "text_faint")
			_before.newline()
			_after.newline()
			_add_blank(_before_gutter)
			_add_blank(_after_gutter)
		for row: Dictionary in _display_rows(file):
			var weight := _row_weight(row)
			if shown >= MAX_LINES:
				hidden += weight
				continue
			match str(row["kind"]):
				"context":
					_add_split(row["text"], "before", "text_muted", {})
					_add_split(row["text"], "after", "text_muted", {})
					_add_number(_before_gutter, _row_number(row, "old", "new"), width)
					_add_number(_after_gutter, _row_number(row, "new", "old"), width)
				"change":
					var pairs: Array = row["spans"]
					var count := maxi(row["removed"].size(), row["added"].size())
					for line_index: int in count:
						if shown + line_index >= MAX_LINES:
							hidden += count - line_index
							break
						var old: String = row["removed"][line_index] if line_index < row["removed"].size() else ""
						var new: String = row["added"][line_index] if line_index < row["added"].size() else ""
						_add_split(
							old,
							"before",
							"danger" if not old.is_empty() else "text_muted",
							pairs[line_index].get("before", {})
						)
						_add_split(
							new,
							"after",
							"success" if not new.is_empty() else "text_muted",
							pairs[line_index].get("after", {})
						)
						_add_number(_before_gutter, _row_change_number(row, "removed", line_index), width)
						_add_number(_after_gutter, _row_change_number(row, "added", line_index), width)
				"fold":
					_add_split(_fold_text(row["hidden"]), "before", "text_faint", {})
					_add_split(_fold_text(row["hidden"]), "after", "text_faint", {})
					_add_blank(_before_gutter)
					_add_blank(_after_gutter)
				"gap":
					_add_split("⋯", "before", "text_faint", {})
					_add_split("⋯", "after", "text_faint", {})
					_add_blank(_before_gutter)
					_add_blank(_after_gutter)
			shown += mini(weight, MAX_LINES - shown)
	_before.pop()
	_after.pop()
	_before_gutter.pop()
	_after_gutter.pop()
	if hidden > 0:
		_add_plain(_before, "%s more in Details" % DETAILS.plural(hidden, "line"), "text_muted")
		_add_plain(_after, "%s more in Details" % DETAILS.plural(hidden, "line"), "text_muted")
		_add_blank(_before_gutter)
		_add_blank(_after_gutter)


func _add_split(value: String, side: String, role: String, span: Dictionary) -> void:
	var reader := _before if side == "before" else _after
	reader.push_color(_role(role))
	_add_highlighted(reader, value, span)
	reader.pop()
	reader.newline()


func _add_highlighted(reader: RichTextLabel, value: String, span: Dictionary) -> void:
	var start := int(span.get("start", 0))
	var end := int(span.get("end", start))
	if end <= start:
		reader.add_text(value)
		return
	reader.add_text(value.substr(0, start))
	reader.push_bgcolor(_role("accent_tint"))
	reader.add_text(value.substr(start, end - start))
	reader.pop()
	_highlights.append(value.substr(start, end - start))
	reader.add_text(value.substr(end))


func _add_plain(reader: RichTextLabel, value: String, role: String) -> void:
	reader.push_color(_role(role))
	reader.add_text(value)
	reader.pop()


func _add_blank(gutter: RichTextLabel) -> void:
	gutter.newline()


## One number, right-aligned in the mono gutter. A missing hunk leaves the line empty; the
## faint role keeps the number legible in both themes without competing with the diff.
func _add_number(gutter: RichTextLabel, value: int, width: int) -> void:
	gutter.push_color(_role("text_faint"))
	if value > 0:
		gutter.add_text(" ".repeat(maxi(0, width - str(value).length())) + str(value))
	gutter.pop()
	gutter.newline()


func _gutter_width(width: int) -> float:
	return _em() * 0.65 * float(width + 1)


func _number_width() -> int:
	var widest := 1
	for file: Dictionary in _files:
		for row: Dictionary in file["rows"]:
			widest = maxi(widest, _row_number_width(row))
	return widest


static func _row_number_width(row: Dictionary) -> int:
	match str(row["kind"]):
		"context":
			return maxi(_digits(int(row.get("old", -1))), _digits(int(row.get("new", -1))))
		"change":
			var widest := 1
			for value: int in row.get("old_nums", []):
				widest = maxi(widest, _digits(value))
			for value: int in row.get("new_nums", []):
				widest = maxi(widest, _digits(value))
			return widest
		_:
			return 1


static func _digits(value: int) -> int:
	return len(str(maxi(value, 0)))


static func _row_number(row: Dictionary, first: String, second: String) -> int:
	var value := int(row.get(first, -1))
	if value < 1:
		value = int(row.get(second, -1))
	return value


static func _row_change_number(row: Dictionary, side: String, index: int) -> int:
	var key := "old_nums" if side == "removed" else "new_nums"
	var numbers: Array = row.get(key, [])
	return int(numbers[index]) if index < numbers.size() else -1


func _display_rows(file: Dictionary) -> Array:
	var rows: Array = file["rows"]
	if not _folded:
		return rows
	var shown: Array = []
	var index := 0
	while index < rows.size():
		var row: Dictionary = rows[index]
		if row["kind"] != "context":
			shown.append(row)
			index += 1
			continue
		var end := index + 1
		while end < rows.size() and rows[end]["kind"] == "context":
			end += 1
		var count := end - index
		if count <= CONTEXT_LINES * 2 + 1:
			shown.append_array(rows.slice(index, end))
		else:
			shown.append_array(rows.slice(index, index + CONTEXT_LINES))
			shown.append({"kind": "fold", "hidden": count - CONTEXT_LINES * 2})
			shown.append_array(rows.slice(end - CONTEXT_LINES, end))
		index = end
	return shown


static func _has_long_context(file: Dictionary) -> bool:
	var run := 0
	for row: Dictionary in file["rows"]:
		if row["kind"] == "context":
			run += 1
			if run > CONTEXT_LINES * 2 + 1:
				return true
		else:
			run = 0
	return false


static func _row_weight(row: Dictionary) -> int:
	match str(row["kind"]):
		"change":
			return maxi(row["removed"].size(), row["added"].size())
		_:
			return 1


static func _fold_text(count: int) -> String:
	return "⋯ %s ⋯" % DETAILS.plural(count, "unchanged line")


static func _parse_diff(diff: String) -> Array:
	var found: Array = []
	var sections := DETAILS.split_diff(diff)
	for path: String in sections:
		var rows := _parse_lines(sections[path])
		if rows.any(func(row: Dictionary) -> bool: return row["kind"] == "change"):
			found.append({"path": path, "rows": rows})
	return found


static func _parse_lines(lines: Array) -> Array:
	var rows: Array = []
	var context: Array[String] = []
	var context_old: Array[int] = []
	var context_new: Array[int] = []
	var removed: Array[String] = []
	var removed_nums: Array[int] = []
	var added: Array[String] = []
	var added_nums: Array[int] = []
	var old_line := -1
	var new_line := -1
	for line: String in lines:
		if line.begins_with("@@"):
			var start := _hunk_numbers(line)
			old_line = start[0]
			new_line = start[1]
			_flush_context(context, context_old, context_new, rows)
			_flush_change(removed, removed_nums, added, added_nums, rows)
			if not rows.is_empty() and rows[-1]["kind"] != "gap":
				rows.append({"kind": "gap"})
			continue
		if line.begins_with("\\ No newline"):
			continue
		if line.begins_with("-"):
			if removed.is_empty() and added.is_empty():
				_flush_context(context, context_old, context_new, rows)
			elif not added.is_empty():
				_flush_change(removed, removed_nums, added, added_nums, rows)
			removed.append(line.substr(1))
			removed_nums.append(old_line)
			if old_line >= 0:
				old_line += 1
			continue
		if line.begins_with("+"):
			if removed.is_empty() and added.is_empty():
				_flush_context(context, context_old, context_new, rows)
			added.append(line.substr(1))
			added_nums.append(new_line)
			if new_line >= 0:
				new_line += 1
			continue
		_flush_change(removed, removed_nums, added, added_nums, rows)
		context.append(line.substr(1) if line.begins_with(" ") else line)
		context_old.append(old_line)
		context_new.append(new_line)
		if old_line >= 0:
			old_line += 1
		if new_line >= 0:
			new_line += 1
	_flush_context(context, context_old, context_new, rows)
	_flush_change(removed, removed_nums, added, added_nums, rows)
	return rows


## The old and new starting lines of a "@@ -12,3 +20,4 @@" header, or -1 when unusable.
static func _hunk_numbers(header: String) -> Array[int]:
	var old_start := -1
	var new_start := -1
	for token: String in header.split(" ", false):
		if token.begins_with("-") and old_start < 0:
			old_start = _range_start(token.substr(1))
		elif token.begins_with("+") and new_start < 0:
			new_start = _range_start(token.substr(1))
	return [old_start, new_start]


static func _range_start(range_text: String) -> int:
	var value := range_text.split(",", false)[0]
	return int(value) if value.is_valid_int() else -1


static func _flush_context(
	context: Array[String], old_nums: Array[int], new_nums: Array[int], rows: Array
) -> void:
	for index: int in context.size():
		rows.append({
			"kind": "context",
			"text": context[index],
			"old": old_nums[index],
			"new": new_nums[index],
		})
	context.clear()
	old_nums.clear()
	new_nums.clear()


static func _flush_change(
	removed: Array[String], removed_nums: Array[int],
	added: Array[String], added_nums: Array[int], rows: Array
) -> void:
	if not removed.is_empty() or not added.is_empty():
		rows.append({
			"kind": "change",
			"removed": removed.duplicate(),
			"added": added.duplicate(),
			"old_nums": removed_nums.duplicate(),
			"new_nums": added_nums.duplicate(),
			"spans": _pair_spans(removed, added),
		})
	removed.clear()
	removed_nums.clear()
	added.clear()
	added_nums.clear()


## Pair replaced lines and mark only their common prefix and suffix apart. A one-character
## replacement therefore highlights one character, not the whole line.
static func _pair_spans(removed: Array[String], added: Array[String]) -> Array:
	var pairs: Array = []
	for index: int in maxi(removed.size(), added.size()):
		if index >= removed.size() or index >= added.size():
			pairs.append({"before": {}, "after": {}})
			continue
		var old := removed[index]
		var new := added[index]
		var limit := mini(old.length(), new.length())
		var prefix := 0
		while prefix < limit and old[prefix] == new[prefix]:
			prefix += 1
		var suffix := 0
		while (
			suffix < limit - prefix
			and old[old.length() - 1 - suffix] == new[new.length() - 1 - suffix]
		):
			suffix += 1
		var old_end := old.length() - suffix
		var new_end := new.length() - suffix
		pairs.append({
			"before": {"start": prefix, "end": old_end} if old_end > prefix else {},
			"after": {"start": prefix, "end": new_end} if new_end > prefix else {},
		})
	return pairs


func _role(role: String) -> Color:
	if _text.has_theme_color(role, "Joinery"):
		return _text.get_theme_color(role, "Joinery")
	return UI_THEME.color(_text, role)
