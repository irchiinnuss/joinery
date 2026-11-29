@tool
extends HFlowContainer
## The diff's hunk strip: one real Button per hunk, reading Undecided, Accepted or
## Skipped — stays in Details, beside a "n of m decided" tally. H accepts and S skips the
## focused hunk. A mark is advisory UI state: nothing here applies or writes the change.

signal verdict_changed(decision: Dictionary)
signal decisions_changed

const UI_THEME := preload("ui_theme.gd")
const UI := preload("ui_components.gd")
## The three states, as words so colour is never the only cue.
const VERDICTS := {
	"undecided": "Undecided",
	"accepted": "Accepted",
	"skipped": "Skipped — stays in Details",
}

var _host: Control
var _tally: Label
var _buttons: Array[Button] = []
var _decisions: Array[Dictionary] = []
var _focused := -1


func _init(host: Control) -> void:
	_host = host
	name = "HunkDecisions"
	theme_type_variation = "JoineryRowTight"
	accessibility_name = "Decide each hunk"
	hide()
	_tally = UI.label("", "JoineryCaption")
	_tally.accessibility_name = "Hunk decisions tally"
	add_child(_tally)


func _notification(what: int) -> void:
	if what == NOTIFICATION_THEME_CHANGED:
		for button: Button in _buttons:
			var ring := button.get_theme_stylebox("focus") as StyleBoxFlat
			if ring != null:
				ring.border_color = UI_THEME.color(button, "accent")


## Rebuild from a diff's parsed files. A different diff forgets every earlier mark.
func build(files: Array) -> void:
	for button: Button in _buttons:
		remove_child(button)
		button.queue_free()
	_buttons.clear()
	_decisions.clear()
	_focused = -1
	for file: Dictionary in files:
		var index := 0
		var first := -1
		var last := -1
		for row: Dictionary in file["rows"]:
			if row["kind"] == "gap":
				_add(file, index, first, last)
				index += 1
				first = -1
				last = -1
			elif row["kind"] == "change":
				for value: int in row.get("new_nums", []) + row.get("old_nums", []):
					if value > 0:
						first = value if first < 0 else mini(first, value)
						last = maxi(last, value)
		_add(file, index, first, last)
	visible = not _decisions.is_empty()
	sync()
	decisions_changed.emit()


func _add(file: Dictionary, index: int, first: int, last: int) -> void:
	var lines := ""
	if first > 0:
		lines = "L%d" % first if first == last else "L%d–%d" % [first, last]
	_decisions.append({
		"path": str(file["path"]),
		"hunk_index": index,
		"line_range": lines,
		"verdict": "undecided",
	})
	var button := _button(_decisions.size() - 1)
	add_child(button)
	_buttons.append(button)


func _button(index: int) -> Button:
	var button := UI.quiet_link("Undecided")
	button.focus_mode = Control.FOCUS_ALL
	button.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	button.focus_entered.connect(_on_focus.bind(index))
	button.pressed.connect(_on_pressed.bind(index))
	# Link-style buttons have no guaranteed ring in every theme, so draw one explicitly.
	var ring := StyleBoxFlat.new()
	ring.bg_color = Color.TRANSPARENT
	ring.border_color = UI_THEME.color(button, "accent")
	ring.set_border_width_all(maxi(2, roundi(2.0 * UI_THEME.unit(button))))
	button.add_theme_stylebox_override("focus", ring)
	return button


## Copies, so a caller can read a mark without changing it.
func decisions() -> Array[Dictionary]:
	var found: Array[Dictionary] = []
	for decision: Dictionary in _decisions:
		found.append(decision.duplicate())
	return found


func sync() -> void:
	var decided := 0
	for index: int in _decisions.size():
		var decision := _decisions[index]
		var verdict := str(decision["verdict"])
		decided += int(verdict != "undecided")
		var word := str(VERDICTS[verdict])
		var lines := str(decision["line_range"])
		var where := "%s, %s, hunk %d" % [
			decision["path"], "unknown lines" if lines.is_empty() else lines,
			int(decision["hunk_index"]) + 1
		]
		var button := _buttons[index]
		button.text = word
		button.accessibility_name = "%s: %s. H accepts, S skips." % [where, word]
		button.tooltip_text = "%s · %s. Only the panel applies the change." % [where, word]
	_tally.text = "%d of %d decided" % [decided, _decisions.size()]


func _on_focus(index: int) -> void:
	_focused = index


## A click cycles Undecided → Accepted → Skipped → Undecided; H and S set a state directly.
func _on_pressed(index: int) -> void:
	if index < 0 or index >= _decisions.size():
		return
	var verdict := str(_decisions[index]["verdict"])
	var next := "undecided" if verdict == "skipped" else (
		"accepted" if verdict == "undecided" else "skipped"
	)
	set_verdict(index, next)


func set_verdict(index: int, verdict: String) -> void:
	if index < 0 or index >= _decisions.size() or not VERDICTS.has(verdict):
		return
	if _decisions[index]["verdict"] == verdict:
		return
	_decisions[index]["verdict"] = verdict
	sync()
	verdict_changed.emit(_decisions[index].duplicate())
	decisions_changed.emit()


## True when [param event] was a hunk key. Enter, Space, Escape and Backspace stay untouched.
func handle(event: InputEvent) -> bool:
	var key := event as InputEventKey
	if key == null or not key.pressed or key.echo or _decisions.is_empty():
		return false
	if key.ctrl_pressed or key.alt_pressed or key.meta_pressed or key.shift_pressed:
		return false
	if key.keycode != KEY_H and key.keycode != KEY_S:
		return false
	var focused := _host.get_viewport().gui_get_focus_owner()
	if focused == null or not (focused == _host or _host.is_ancestor_of(focused)):
		return false
	var index := _target()
	if focused is LineEdit or focused is TextEdit or _modal_open() or index < 0:
		return false
	set_verdict(index, "accepted" if key.keycode == KEY_H else "skipped")
	return true


## The marked hunk takes the key; without one, the first hunk still waiting does.
func _target() -> int:
	if _focused >= 0 and _focused < _decisions.size():
		return _focused
	for index: int in _decisions.size():
		if _decisions[index]["verdict"] == "undecided":
			return index
	return -1


func _modal_open() -> bool:
	var tree := get_tree()
	if tree == null:
		return false
	for node: Node in tree.root.find_children("*", "Window", true, false):
		var window := node as Window
		if window != tree.root and window.visible and window.is_exclusive():
			return true
	return false
