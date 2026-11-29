@tool
extends RefCounted
## "Remember this" on a chat reply (ADR 0077). A reply's right-click menu (Copy, Select All)
## gets one more item; it puts "/remember " and the selected words, or the reply's first line,
## in the message box, where the user can trim it before sending. Sent, it becomes one line
## in JOURNEYMAN.md as a change they review (sidebar_memory.gd).

## The menu item's id, clear of RichTextLabel's own (Copy 0, Select All 1).
const MENU_ID := 77
## A remembered line is one short line (joinery.memory.ENTRY_LIMIT).
const LIMIT := 300


## Add "Remember this" to [param label]'s menu; choosing it emits [param chosen] with the text.
## The menu (a popup window) is made only when it is about to open: a long chat has hundreds of
## replies, and making each one's menu up front was a millisecond per reply.
static func offer(label: RichTextLabel, chosen: Signal) -> void:
	label.context_menu_enabled = true
	# gui_input is emitted before the label's own handling, which then opens the menu.
	label.gui_input.connect(
		func(event: InputEvent) -> void:
			var click := event as InputEventMouseButton
			var opens := click != null and click.pressed and click.button_index == MOUSE_BUTTON_RIGHT
			if opens or event.is_action_pressed("ui_menu", false, true):
				prepare(label, chosen)
	)


## Put "Remember this" on [param label]'s menu now, once.
static func prepare(label: RichTextLabel, chosen: Signal) -> void:
	var menu := label.get_menu()
	if menu.get_item_index(MENU_ID) >= 0:
		return
	menu.add_separator()
	menu.add_item("Remember this", MENU_ID)
	menu.id_pressed.connect(
		func(id: int) -> void:
			if id == MENU_ID:
				chosen.emit(words(label.get_selected_text(), label.get_parsed_text()))
	)


## What to remember: the selection, else the reply's first non-empty line, kept short.
static func words(selected: String, whole: String) -> String:
	var source := selected.strip_edges()
	if source.is_empty():
		for line: String in whole.split("\n", false):
			if not line.strip_edges().is_empty():
				source = line.strip_edges()
				break
	var line := " ".join(source.replace("\n", " ").replace("\t", " ").split(" ", false))
	return line.left(LIMIT).strip_edges()
