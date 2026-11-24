@tool
extends MarginContainer
## The console errors Joinery is watching (ADR 0075): Joinery's "Errors" panel, opened from its
## icon on the editor's rail like Godot's own panels (godot_panels.gd), in the bottom panel; on
## an editor without the rail, its tab there. Never a card in the conversation. The rail's icon
## carries a count of the live errors ([signal badge_changed]): red, accent while a fix works,
## green once a fix waits for review, none when nothing is live; it pulses when a new error
## comes or a fix lands. The tab's title says the count too ("Errors 3").
##
## One compact row per distinct error (same message, same place): a short title
## ("window.cpp:2138 — !is_inside_tree()", the whole message on hover) and one caption line
## with what is happening to it: fixing (the fix's current step and a quiet timer), waiting for
## a free agent, a fix ready for review, stopped after two tries. Settled rows (fixed, no fix
## needed, not a game error, a Joinery bug, ignored) wait under "Settled (N)", closed until
## opened, never mixed with the live ones; its "Clear" takes them off the list. The cause a
## debugger found sits behind the row's disclosure, never inline. Ignore on a row sets one
## error aside; "Dismiss all" takes every error off the list and the icon's count and closes
## the panel, until a new error comes (a fix waiting for review stays in the Review list). The
## bottom panel's own × and Esc close it.
## "Fix" on a row, or "Fix all" when the project asks first ([agents] fix_errors = "ask"),
## starts the debugger and a worker; the fix is a normal change the user reviews. The host sends
## the whole list each time it changes (chat_bridge.gd's errors_event, through sidebar_debug.gd);
## the fix task's own events come here too ([method track]), so it needs no card of its own.
## While the project asks first, "Always fix errors like this" under the rows turns on fixing
## them without asking; the conversation never offers an error this panel lists.

signal fix_requested(ids: Array)
## "Always fix errors like this": [param id] is the error to start with.
signal always_fix_requested(id: String)
signal ignore_requested(id: String, ignore: bool)
signal review_requested(transaction_id: String)
signal stop_requested(task_id: String)
## The rail icon's count: [param text] ("3", "" for none) in [param state] ("errors",
## "fixing", "ready" or "" for none).
signal badge_changed(text: String, state: String)
## A new error came, or a fix landed: the rail icon pulses once.
signal pulse_requested
## "Dismiss all": the panel closes.
signal close_requested

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const STYLE := preload("sidebar_style.gd")
const INDICATOR := preload("activity_indicator.gd")
const SELF_PATH := "res://addons/joinery/errors_card.gd"
## The group the panel joins, so the sidebar's watcher (sidebar_debug.gd) finds it.
const GROUP := &"joinery_errors"
## The panel's title, and its stable layout key.
const TITLE := "Errors"
## status -> its row's status icon (ui_components.gd STATUS_ICONS); the rest show "failed".
const MARKS := {
	"in_review": "done",
	"fixed": "done",
	"explained": "stopped",
	"editor": "stopped",
	"joinery": "warning",
	"ignored": "stopped",
	"from_change": "warning",
}
## status -> what the row says about it.
const WORDS := {
	"open": "",
	"queued": "Waiting for a free agent",
	"fixing": "Fixing…",
	"in_review": "Fix ready for review",
	"fixed": "Fixed",
	"explained": "No fix needed",
	"editor": "Not a game error",
	"joinery": "Joinery bug",
	"stopped": "Stopped after 2 tries",
	"from_change": "Came with a change in review",
	"ignored": "Ignored",
}
## States that are settled: listed under "Settled (N)", not counted as errors to deal with.
const SETTLED := ["fixed", "explained", "editor", "joinery", "ignored"]

var mode := "ask"
var headline: Label
var fix_all: Button
## "Always fix errors like this", while the project asks first and an error waits.
var always: Button
## "Clear" beside "Settled (N)": the settled rows leave the list.
var clear_settled: Button
## "Dismiss all": every error leaves the list and the icon's count until a new one comes.
var dismiss_all: Button
## The rail icon's count and state as last sent ([signal badge_changed]).
var badge_text := ""
var badge_state := ""
## The plugin that installed the panel: its rail and its bottom panel.
var _plugin: EditorPlugin
var _head: HBoxContainer
var _scroll: ScrollContainer
var _empty: Control
var _rows: VBoxContainer
var _settled_head: HBoxContainer
var _settled_toggle: Button
var _settled: VBoxContainer
var _settled_open := false
## The host's last list, and what of it is listed ([method _listed]).
var _received: Array = []
var _groups: Array = []
## Each group's status in the last list: a new error or a fix that lands pulses the icon.
var _statuses: Dictionary = {}
## Rows already on screen: only a new one enters with motion.
var _shown: Dictionary = {}
## Rows whose cause is open, by group id: a new list keeps them open.
var _expanded: Dictionary = {}
## Fix tasks' progress, by task id: {step, started (msec)}.
var _tasks: Dictionary = {}
## Fixing rows' captions, by task id, so the step and timer change in place.
var _live: Dictionary = {}
var _last_second := -1
## Errors the user dismissed: off the list until they are no longer in the host's.
var _dismissed: Dictionary = {}
## Settled rows the user cleared, by group id: listed again only if they come back to life.
var _cleared: Dictionary = {}


func _init() -> void:
	name = TITLE
	accessibility_name = "Console errors"
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	add_to_group(GROUP)
	STYLE.on_theme_overrides(
		self,
		func() -> void:
			var pad := UI_THEME.space(self, 3)
			for side: String in ["left", "right", "top", "bottom"]:
				add_theme_constant_override("margin_" + side, pad)
	)
	var stack := VBoxContainer.new()
	stack.theme_type_variation = "JoineryRow"
	add_child(stack)
	_head = HBoxContainer.new()
	_head.theme_type_variation = "JoineryRow"
	stack.add_child(_head)
	headline = STYLE.card_title("")
	headline.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	headline.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	headline.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	headline.tooltip_text = "Errors from Output and the game you run from the editor"
	_head.add_child(headline)
	fix_all = UI.secondary("Fix all")
	fix_all.accessibility_name = "Fix all console errors"
	UI.bind_height(fix_all, "sm")
	fix_all.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	UI_MOTION.press_feedback(fix_all)
	fix_all.pressed.connect(_on_fix_all)
	_head.add_child(fix_all)
	dismiss_all = UI.quiet_link("Dismiss all")
	dismiss_all.name = "DismissAll"
	dismiss_all.tooltip_text = (
		"Take these errors off the list until a new one comes; fixes stay in Review"
	)
	dismiss_all.accessibility_name = "Dismiss all console errors until a new one comes"
	UI.bind_height(dismiss_all, "sm")
	dismiss_all.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	UI_MOTION.press_feedback(dismiss_all)
	dismiss_all.pressed.connect(dismiss)
	_head.add_child(dismiss_all)
	_scroll = ScrollContainer.new()
	_scroll.horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	# No bar beside the rows (it would shift them off the header's edge); wheel, touchpad and
	# keyboard focus scroll them.
	_scroll.vertical_scroll_mode = ScrollContainer.SCROLL_MODE_SHOW_NEVER
	_scroll.follow_focus = true
	_scroll.size_flags_vertical = Control.SIZE_EXPAND_FILL
	_scroll.add_theme_stylebox_override("panel", StyleBoxEmpty.new())
	stack.add_child(_scroll)
	var body := VBoxContainer.new()
	body.theme_type_variation = "JoineryRow"
	body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_scroll.add_child(body)
	_rows = VBoxContainer.new()
	_rows.theme_type_variation = "JoineryRow"
	body.add_child(_rows)
	always = UI.quiet_link("Always fix errors like this")
	always.name = "AlwaysFix"
	always.tooltip_text = "Fix new console errors without asking; each fix is still yours to review"
	UI.bind_height(always, "xs")
	always.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
	STYLE.hug_left(always)
	always.pressed.connect(_on_always)
	always.hide()
	body.add_child(always)
	# "Settled (N)" with "Clear" on its line.
	_settled_head = HBoxContainer.new()
	_settled_head.theme_type_variation = "JoineryRow"
	_settled_head.hide()
	body.add_child(_settled_head)
	_settled_toggle = UI.disclosure("Settled")
	_settled_toggle.name = "SettledToggle"
	_settled_toggle.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	UI.bind_height(_settled_toggle, "sm")
	_settled_toggle.toggled.connect(_on_settled_toggled)
	_settled_head.add_child(_settled_toggle)
	clear_settled = UI.quiet_link("Clear settled")
	clear_settled.name = "ClearSettled"
	clear_settled.tooltip_text = "Take the settled errors off this list"
	UI.bind_height(clear_settled, "xs")
	clear_settled.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	UI_MOTION.press_feedback(clear_settled)
	clear_settled.pressed.connect(clear)
	_settled_head.add_child(clear_settled)
	_settled = VBoxContainer.new()
	_settled.name = "Settled"
	_settled.theme_type_variation = "JoineryRow"
	_settled.hide()
	body.add_child(_settled)
	# The rows keep the chat's column in a wide panel, so a row's action stays near its words.
	STYLE.centered_column(_scroll, "column")
	STYLE.centered_column(_head, "column")
	_empty = UI.empty_state(
		"success", "No console errors", "Errors from Output and the game you run show here."
	)
	_empty.name = "Empty"
	_empty.size_flags_vertical = Control.SIZE_EXPAND_FILL
	stack.add_child(_empty)
	set_process(false)
	_render()


## Add the panel to [param plugin]'s bottom panel, where the rail's Errors icon opens it
## (godot_panels.gd lists it with Joinery's own docks); it leaves with the plugin.
static func install(plugin: EditorPlugin) -> Control:
	var tab: Control = load(SELF_PATH).new()
	tab.set("_plugin", plugin)
	plugin.add_control_to_bottom_panel(tab, TITLE)
	plugin.tree_exiting.connect(
		func() -> void:
			if is_instance_valid(tab):
				plugin.remove_control_from_bottom_panel(tab)
				tab.queue_free(),
		CONNECT_ONE_SHOT
	)
	return tab


func _ready() -> void:
	_show_title()
	_tell_rail.call_deferred()


## The rail's Errors icon (tool_rail.gd) follows the count, once the plugin has a rail.
func _tell_rail(pulse := false) -> void:
	var rail: Object = _plugin.get("_rail") if is_instance_valid(_plugin) else null
	if rail == null or not rail.has_method("set_panel_badge"):
		return
	rail.call("set_panel_badge", TITLE, badge_text, badge_state)
	if pulse:
		rail.call("pulse_panel", TITLE)


## The host's list: {mode, groups: [{id, title, label, message, count, status, cause, …}]}.
func apply(event: Dictionary) -> void:
	mode = str(event.get("mode", mode))
	var groups: Variant = event.get("groups", [])
	_received = groups if groups is Array else []
	# Dismissed errors the host no longer lists can come back as new ones.
	var listed: Dictionary = {}
	for group: Dictionary in _received:
		listed[str(group.get("id", ""))] = true
	for id: String in _dismissed.keys():
		if not listed.has(id):
			_dismissed.erase(id)
	_groups = _listed()
	var news := false
	var now: Dictionary = {}
	for group: Dictionary in _groups:
		var id := str(group.get("id", ""))
		var status := str(group.get("status", "open"))
		var before := str(_statuses.get(id, ""))
		now[id] = status
		if before.is_empty() and not status in SETTLED:
			news = true
		elif not before in ["in_review", "fixed"] and status in ["in_review", "fixed"]:
			news = true
	var first := _statuses.is_empty()
	_statuses = now
	_render()
	if news and not first:
		pulse_requested.emit()
		_tell_rail(true)


## A console fix task's event (chat_bridge.gd's task_event, "console": true): its step and
## timer go on the rows it fixes.
func track(event: Dictionary) -> void:
	var id := str(event.get("task_id", ""))
	if id.is_empty():
		return
	var entry: Dictionary = _tasks.get(id, {"step": "", "started": Time.get_ticks_msec()})
	if event.has("elapsed_s") and not _tasks.has(id):
		entry["started"] = Time.get_ticks_msec() - int(event["elapsed_s"]) * 1000
	var step := str(event.get("step", event.get("text", "")))
	if not step.is_empty():
		entry["step"] = step
	_tasks[id] = entry
	if str(event.get("kind", "task")) == "task" and str(event.get("state", "working")) != "working":
		_tasks.erase(id)
	_refresh_live()


## Rows that count as errors still to deal with (settled and ignored ones are listed, not
## counted).
func open_count() -> int:
	var count := 0
	for group: Dictionary in _groups:
		if not str(group.get("status", "")) in SETTLED:
			count += 1
	return count


## {open, fixing, ready, fixed, explained} among the listed rows.
func counts() -> Dictionary:
	var result := {"open": 0, "fixing": 0, "ready": 0, "fixed": 0, "explained": 0}
	for group: Dictionary in _groups:
		var status := str(group.get("status", "open"))
		if not status in SETTLED:
			result["open"] += 1
		if status == "fixing":
			result["fixing"] += 1
		elif status == "in_review":
			result["ready"] += 1
		elif status in ["fixed", "explained"]:
			result[status] += 1
	return result


## True while the list has rows to show.
func has_rows() -> bool:
	return not _groups.is_empty() and mode != "off"


## True while the rail icon counts live errors: the list is where they are acted on, so the
## conversation offers none of them.
func shown() -> bool:
	return not badge_state.is_empty()


## "Dismiss all": every error leaves the list and the icon's count, and the panel closes,
## until a new error comes. A fix waiting for review stays in the Review list.
func dismiss() -> void:
	for group: Dictionary in _received:
		_dismissed[str(group.get("id", ""))] = true
	_groups = _listed()
	_render()
	close_requested.emit()
	if is_instance_valid(_plugin) and is_visible_in_tree():
		_plugin.hide_bottom_panel()


## "Clear settled": the settled rows leave the list. One that comes back to life (the error
## happens again) is listed again.
func clear() -> void:
	for group: Dictionary in _groups:
		if str(group.get("status", "")) in SETTLED:
			_cleared[str(group.get("id", ""))] = true
	_groups = _listed()
	_render()


## True when the user dismissed or cleared the error [param id] from the list.
func set_aside(id: String) -> bool:
	return _dismissed.has(id) or _cleared.has(id)


## The host's groups without the ones the user dismissed, or cleared once settled.
func _listed() -> Array:
	var listed: Array = []
	for group: Dictionary in _received:
		var id := str(group.get("id", ""))
		if _dismissed.has(id):
			continue
		if not str(group.get("status", "")) in SETTLED:
			_cleared.erase(id)
		elif _cleared.has(id):
			continue
		listed.append(group)
	return listed


## The rows' titles as shown, live then settled, for tests.
func row_texts() -> PackedStringArray:
	var texts := PackedStringArray()
	for row: Node in _all_rows():
		texts.append(str(row.get_meta("joinery_error", "")))
	return texts


## The rows' captions as shown ("Fixing… · 0:09", "Not a game error"), for tests.
func caption_texts() -> PackedStringArray:
	var texts := PackedStringArray()
	for row: Node in _all_rows():
		var caption: Label = row.get_meta("joinery_caption", null)
		texts.append(caption.text if caption != null else "")
	return texts


## "Settled (2)" ("" when there are none), for tests.
func settled_text() -> String:
	return _settled_toggle.text if _settled_head.visible else ""


## Open or close the settled rows.
func show_settled(on: bool) -> void:
	_settled_toggle.button_pressed = on


func _all_rows() -> Array[Node]:
	var rows: Array[Node] = []
	for row: Node in _rows.get_children() + _settled.get_children():
		if not row.is_queued_for_deletion():
			rows.append(row)
	return rows


func _render() -> void:
	var count := open_count()
	headline.text = (
		_settled_headline()
		if count == 0
		else "1 console error" if count == 1 else "%d console errors" % count
	)
	var fixable := 0
	for group: Dictionary in _groups:
		if str(group.get("status", "")) in ["open", "stopped"]:
			fixable += 1
	fix_all.visible = mode == "ask" and fixable > 1
	always.visible = mode == "ask" and fixable > 0
	for row: Node in _rows.get_children() + _settled.get_children():
		row.queue_free()
	_live.clear()
	var entering: Array = []
	var now: Dictionary = {}
	var settled := 0
	for group: Dictionary in _groups:
		var row := _row(group)
		var id := str(group.get("id", ""))
		if str(group.get("status", "")) in SETTLED:
			_settled.add_child(row)
			settled += 1
		else:
			_rows.add_child(row)
		now[id] = true
		if not _shown.has(id):
			entering.append(row)
	_shown = now
	_rows.visible = count > 0
	_settled_head.visible = settled > 0
	_settled_toggle.text = "Settled (%d)" % settled
	_settled_toggle.accessibility_name = "Settled errors: %d" % settled
	# Nothing live: the settled rows are the list, open.
	var open_settled := settled > 0 and (_settled_open or count == 0)
	_settled_toggle.set_pressed_no_signal(open_settled)
	UI.bind_icon(_settled_toggle, "disclosure_open" if open_settled else "disclosure_closed")
	_settled.visible = open_settled
	var any := has_rows()
	_head.get_parent_control().visible = any
	_scroll.visible = any
	_empty.visible = not any
	if not entering.is_empty() and is_visible_in_tree():
		UI_MOTION.stagger(entering)
	_refresh_live()
	_send_badge()
	_show_title()


## The rail icon's count: live errors only; its colour says whether a fix works or waits.
func _send_badge() -> void:
	var tally := counts()
	var state := ""
	if mode == "off" or int(tally["open"]) == 0:
		state = ""
	elif int(tally["fixing"]) > 0:
		state = "fixing"
	elif int(tally["ready"]) > 0:
		state = "ready"
	else:
		state = "errors"
	var text := str(tally["open"]) if not state.is_empty() else ""
	if text == badge_text and state == badge_state:
		return
	badge_text = text
	badge_state = state
	badge_changed.emit(text, state)
	_tell_rail()


## The tab reads "Errors 3" while three are live; the rail names the panel from it.
func _show_title() -> void:
	var title := TITLE if badge_text.is_empty() else "%s %s" % [TITLE, badge_text]
	var dock := get_parent() as Control
	if dock != null and dock.is_class("EditorDock"):
		if str(dock.get("layout_key")) != TITLE:
			dock.set("layout_key", TITLE)
		dock.set("title", title)
	elif dock is TabContainer:
		var index := (dock as TabContainer).get_tab_idx_from_control(self)
		if index >= 0:
			(dock as TabContainer).set_tab_title(index, title)


func _on_settled_toggled(on: bool) -> void:
	_settled_open = on
	if on:
		_settled.show()
		UI_MOTION.reveal(_settled)
	else:
		_settled.hide()


## The headline once nothing is left to deal with, saying what happened to the rows under it:
## "Fixed 1 error", "Fixed 2 of 3 errors", or "Nothing left to fix" when none needed a fix.
func _settled_headline() -> String:
	var fixed := 0
	for group: Dictionary in _groups:
		if str(group.get("status", "")) == "fixed":
			fixed += 1
	if fixed == 0:
		return "Nothing left to fix" if not _groups.is_empty() else "Nothing to fix"
	var noun := "error" if _groups.size() == 1 else "errors"
	if fixed == _groups.size():
		return "Fixed %d %s" % [fixed, noun]
	return "Fixed %d of %d %s" % [fixed, _groups.size(), noun]


## True when every row is fixed: the headline says so ("Fixed 2 errors").
func _all_fixed() -> bool:
	for group: Dictionary in _groups:
		if str(group.get("status", "")) != "fixed":
			return false
	return not _groups.is_empty()


## One error: [mark] title / caption · action [›], and the cause under it when open.
func _row(group: Dictionary) -> Control:
	var id := str(group.get("id", ""))
	var status := str(group.get("status", "open"))
	var title := str(group.get("title", group.get("label", "")))
	var holder := VBoxContainer.new()
	holder.theme_type_variation = "JoineryTight"
	holder.set_meta("joinery_error", title)
	holder.accessibility_name = "Error: " + title
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryRowTight"
	holder.add_child(row)
	var mark: Control
	if status in ["fixing", "queued"]:
		mark = INDICATOR.new()
		mark.set("running", status == "fixing")
	else:
		mark = UI.status_icon(str(MARKS.get(status, "failed")))
	mark.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
	row.add_child(mark)
	var text := VBoxContainer.new()
	text.theme_type_variation = "JoineryTight"
	text.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(text)
	# One line: the short title, the whole message on hover.
	var name_label := UI.label(title)
	name_label.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	name_label.tooltip_text = str(group.get("message", title))
	name_label.mouse_filter = Control.MOUSE_FILTER_PASS
	if status in SETTLED:
		name_label.theme_type_variation = "JoineryCaption"
	text.add_child(name_label)
	# What is happening, then what can be done about it, on one line under the title: the
	# action ends on the trailing edge, the words give way first.
	var meta := HBoxContainer.new()
	meta.theme_type_variation = "JoineryRow"
	text.add_child(meta)
	var caption := UI.label(_caption(group), "JoineryCaption", false)
	caption.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	caption.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	caption.mouse_filter = Control.MOUSE_FILTER_PASS
	var note := str(group.get("note", ""))
	caption.tooltip_text = note if not note.is_empty() else caption.text
	meta.add_child(caption)
	holder.set_meta("joinery_caption", caption)
	var task := str(group.get("task_id", ""))
	if status == "fixing" and not task.is_empty():
		caption.set_meta("joinery_group", group)
		var captions: Array = _live.get(task, [])
		captions.append(caption)
		_live[task] = captions
	var action := _action(group)
	if action != null:
		action.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		meta.add_child(action)
	var cause := str(group.get("cause", ""))
	if not cause.is_empty():
		meta.add_child(_disclosure(text, id, cause))
	# Nothing to say: the title takes the caption's place, so its action ends the title's line
	# instead of sitting alone on one of its own.
	if caption.text.is_empty():
		caption.hide()
		name_label.reparent(meta, false)
		meta.move_child(name_label, 0)
		STYLE.first_line(meta, mark, name_label)
	var corner := _corner(group, row)
	if corner != null:
		row.add_child(corner)
	return holder


## The cause behind a ›, under the row's words: closed by default, kept open across new lists.
func _disclosure(holder: VBoxContainer, id: String, cause: String) -> Button:
	var more := UI.icon_button("disclosure_closed", "Why")
	more.toggle_mode = true
	more.flat = true
	more.accessibility_name = "Show the cause"
	more.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	STYLE.on_theme_overrides(
		more,
		func() -> void:
			var side := float(UI_THEME.control_h(more, "xs"))
			more.custom_minimum_size = Vector2(side, side)
	)
	var detail := UI.label(cause, "JoineryCaption", true)
	detail.name = "Cause"
	detail.visible = _expanded.has(id)
	holder.add_child(detail)
	more.set_pressed_no_signal(detail.visible)
	UI.bind_icon(more, "disclosure_open" if detail.visible else "disclosure_closed")
	more.toggled.connect(
		func(open: bool) -> void:
			UI.bind_icon(more, "disclosure_open" if open else "disclosure_closed")
			if open:
				_expanded[id] = true
				UI_MOTION.reveal(detail)
			else:
				_expanded.erase(id)
				detail.hide()
	)
	return more


## Ignore on a row that waits, Stop on one being fixed: an icon on the row's trailing edge.
func _corner(group: Dictionary, row: Control) -> Button:
	var id := str(group.get("id", ""))
	var status := str(group.get("status", "open"))
	var label := str(group.get("title", group.get("label", "")))
	var button: Button
	if status in ["open", "stopped", "from_change"]:
		button = UI.icon_button("close", "Ignore this error")
		button.accessibility_name = "Ignore: " + label
		button.pressed.connect(_on_ignore.bind(id, row.get_parent()))
		STYLE.reveal_on_hover(row, button)
	elif status == "fixing" and (_live.get(str(group.get("task_id", "")), []) as Array).size() == 1:
		# One Stop per fix: a fix working on several errors has it on its first row.
		button = UI.icon_button("stop", "Stop this fix")
		# Framed like the composer's Stop, so it reads as a button.
		button.theme_type_variation = "JoineryStopButton"
		button.accessibility_name = "Stop fixing: " + label
		var task := str(group.get("task_id", ""))
		button.pressed.connect(
			func() -> void:
				button.disabled = true
				stop_requested.emit(task)
		)
	else:
		return null
	button.size_flags_vertical = Control.SIZE_SHRINK_BEGIN
	STYLE.on_theme_overrides(
		button,
		func() -> void:
			var side := float(UI_THEME.control_h(button, "sm"))
			button.custom_minimum_size = Vector2(side, side)
	)
	return button


## "Fixing · Reading the error… · 0:09", "3 times · Fix ready for review", "Not a game error".
func _caption(group: Dictionary, step := "", seconds := -1) -> String:
	var parts := PackedStringArray()
	var status := str(group.get("status", "open"))
	var words := str(WORDS.get(status, ""))
	if status == "open" and bool(group.get("declined", false)):
		words = "Fix discarded"
	if status == "fixing" and not step.is_empty():
		words = step
	# "Fixed 2 errors" over the rows already says it, and each row's tick shows it.
	if status == "fixed" and _all_fixed():
		words = ""
	var count := int(group.get("count", 1))
	if count > 1:
		parts.append("%d times" % count)
	if not words.is_empty():
		parts.append(words)
	if seconds >= 3:
		parts.append(UI_MOTION.format_clock(seconds))
	return " · ".join(parts)


## The fixing rows' captions follow their task: its step, then its timer, each second.
func _refresh_live() -> void:
	for task: String in _live:
		var entry: Dictionary = _tasks.get(task, {})
		var seconds := -1
		if not entry.is_empty():
			seconds = int((Time.get_ticks_msec() - int(entry["started"])) / 1000.0)
		for caption: Label in _live[task]:
			if is_instance_valid(caption):
				var group: Dictionary = caption.get_meta("joinery_group")
				caption.text = _caption(group, str(entry.get("step", "")), seconds)
	set_process(not _live.is_empty() and not _tasks.is_empty())


func _process(_delta: float) -> void:
	var second := int(Time.get_ticks_msec() / 1000.0)
	if second != _last_second:
		_last_second = second
		_refresh_live()


func _action(group: Dictionary) -> Button:
	var id := str(group.get("id", ""))
	var label := str(group.get("title", group.get("label", "")))
	var button: Button
	match str(group.get("status", "open")):
		"open", "stopped":
			# The row's way forward: an accent link, like Retry in the chat.
			button = UI.link("Fix" if str(group.get("status")) == "open" else "Try again")
			button.accessibility_name = "Fix: " + label
			button.pressed.connect(_on_fix.bind(id, button))
		"in_review":
			button = UI.link("Review")
			button.accessibility_name = "Review the fix for: " + label
			var transaction := str(group.get("transaction_id", ""))
			button.pressed.connect(func() -> void: review_requested.emit(transaction))
		"ignored":
			button = UI.quiet_link("Restore")
			button.accessibility_name = "Stop ignoring: " + label
			button.pressed.connect(func() -> void: ignore_requested.emit(id, false))
		_:
			return null
	UI.bind_height(button, "xs")
	# A short word ("Fix") is still a full target.
	UI.bind_width(button, "xs")
	UI_MOTION.press_feedback(button)
	return button


## Optimistic: the row says it is waiting at once; the host's next list confirms it.
func _on_fix(id: String, button: Button) -> void:
	button.disabled = true
	button.text = "Starting…"
	fix_requested.emit([id])


func _on_fix_all() -> void:
	fix_all.disabled = true
	var ids: Array = []
	for group: Dictionary in _groups:
		if str(group.get("status", "")) in ["open", "stopped"]:
			ids.append(str(group.get("id", "")))
	fix_requested.emit(ids)
	if is_inside_tree():
		get_tree().create_timer(1.0).timeout.connect(func() -> void: fix_all.disabled = false)


## Starts with the first error still waiting for a fix.
func _on_always() -> void:
	for group: Dictionary in _groups:
		if str(group.get("status", "")) in ["open", "stopped"]:
			always_fix_requested.emit(str(group.get("id", "")))
			return


func _on_ignore(id: String, row: Control) -> void:
	UI_MOTION.exit(row, null, func() -> void: row.hide())
	ignore_requested.emit(id, true)


## Controls whose text follows the transcript text size, as [control, TYPE step] pairs.
func scalables() -> Array:
	return [[headline, "body"]]
