@tool
extends ScrollContainer
## The Chats page, shown in place of the conversation like Settings: every saved chat of this
## project, grouped by Needs review, Working, Done, Stopped and a quiet Other for incomplete
## state. Each group counts its visible chats and keeps them most recent first. Search and
## lightweight state chips narrow the list without hiding how a chat is grouped. New chat is
## the compose icon beside the title (not a filled button: this view has no accent action).
## A row is one line: the chat's title on one line, ellipsized, and its last-active time at the
## trailing edge in faint tabular figures. Every row has the same height and padding in every
## state: the open chat is a background highlight, and the pencil shows in the time's place on
## the row pointed at. State, provider and time are told to screen readers; only a cut title has
## a tooltip, so no tooltip covers the next row needlessly. Choosing a row opens that chat. The
## pencil (or a double click, or F2) renames it in place: Enter or leaving the field saves, Esc
## cancels. A live working dot stays in the time's place ([method set_activity]). A triage strip
## above the rows counts review/done chats and prints its keys: J/K move, A accepts into Done, S
## skips or unskips. Decisions last for this page's session, are announced by name, and undo.

signal closed
signal chosen(chat_id: String)
signal new_chat_requested
signal rename_requested(chat_id: String, title: String)

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const STYLE := preload("sidebar_style.gd")
const STORE := preload("chat_store.gd")
const AGENT_ICON := preload("agent_icon.gd")
const _SELF := preload("chats_page.gd")
const MONTHS := ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const NEEDS_REVIEW := "needs_review"
const WORKING := "working"
const DONE := "done"
const STOPPED := "stopped"
const OTHER := "other"
const GROUPS := [NEEDS_REVIEW, WORKING, DONE, STOPPED, OTHER]
const STATE_NAMES := {
	"all": "All",
	"needs_review": "Needs review",
	"working": "Working",
	"done": "Done",
	"stopped": "Stopped",
	"other": "Other",
}
const STATE_ROLES := {
	"all": "accent",
	"needs_review": "danger",
	"working": "accent",
	"done": "success",
	"stopped": "text_muted",
	"other": "text_faint",
}
const TRIAGE_KEYS := "J/K move · A accept · S skip"
const SKIPPED_TEXT := "Skipped"

var _body: VBoxContainer
var _list: VBoxContainer
var _empty: Label
var _no_matches: Label
var _new: Button
var _search: LineEdit
var _filters: HFlowContainer
var _filter_buttons: Dictionary = {}
var _filter_group: ButtonGroup
var _filter := "all"
var _query := ""
var _chats: Array[Dictionary] = []
var _states: Dictionary = {}
var _busy := PackedStringArray()
var _reviewing := PackedStringArray()
var _current := ""
var _now := -1
var _providers := false
## chat id -> its visible row (a ChatRow); group/header key -> its visible rows/header.
var _rows: Dictionary = {}
var _groups: Dictionary = {}
var _headers: Dictionary = {}
var _triage: PanelContainer
var _triage_counts: Label
var _status: Label
var _undo: Button
## Triage decisions live for this page's session: id -> accepted/skipped. They never rewrite a
## chat's saved metadata; a later state refresh keeps them until the page is rebuilt.
var _accepted: Dictionary = {}
var _skipped: Dictionary = {}
var _selected := ""
var _last: Dictionary = {}


func _ready() -> void:
	horizontal_scroll_mode = ScrollContainer.SCROLL_MODE_DISABLED
	size_flags_vertical = Control.SIZE_EXPAND_FILL
	accessibility_name = "Chats"
	UI_THEME.watch(self)
	UI_MOTION.rubber_band(self)
	_body = VBoxContainer.new()
	_body.theme_type_variation = "JoinerySections"
	_body.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	add_child(_body)
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryRow"
	_body.add_child(row)
	var back := UI.icon_button("back", "Back to chat")
	back.accessibility_name = "Close chats and return to the conversation"
	var escape := InputEventKey.new()
	escape.keycode = KEY_ESCAPE
	back.shortcut = Shortcut.new()
	back.shortcut.events = [escape]
	back.shortcut_in_tooltip = false
	back.pressed.connect(func() -> void: closed.emit())
	row.add_child(back)
	var title := UI.label("Chats", "JoineryTitle")
	title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	row.add_child(title)
	_new = UI.icon_button("compose", "New chat")
	_new.accessibility_name = "Start a new chat"
	_new.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_new.pressed.connect(func() -> void: new_chat_requested.emit())
	row.add_child(_new)
	_search = LineEdit.new()
	_search.name = "ChatSearch"
	_search.accessibility_name = "Search chats"
	_search.placeholder_text = "Search chats"
	_search.clear_button_enabled = true
	_search.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_search.text_changed.connect(_on_search)
	UI.bind_height(_search, "md", false)
	_body.add_child(_search)
	_filters = HFlowContainer.new()
	_filters.name = "ChatFilters"
	_filters.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	STYLE.on_theme_overrides(
		_filters,
		func() -> void:
			var gap := UI_THEME.space(_filters, 2)
			_filters.add_theme_constant_override("h_separation", gap)
			_filters.add_theme_constant_override("v_separation", gap)
	)
	_body.add_child(_filters)
	_build_triage()
	_filter_group = ButtonGroup.new()
	for state: String in ["all"] + GROUPS:
		var button := Button.new()
		button.text = str(STATE_NAMES[state])
		button.theme_type_variation = "JoineryActionChip"
		button.toggle_mode = true
		button.size_flags_horizontal = Control.SIZE_SHRINK_BEGIN
		button.accessibility_name = _filter_description(state)
		button.tooltip_text = _filter_description(state)
		button.set_pressed_no_signal(state == "all")
		button.button_group = _filter_group
		UI.bind_height(button, "sm", false)
		UI_MOTION.press_feedback(button)
		STYLE.on_theme(button, _filter_fill.bind(button, state))
		button.toggled.connect(func(_on: bool) -> void: _filter_fill(button, state))
		button.pressed.connect(_choose_filter.bind(state))
		_filter_buttons[state] = button
		_filters.add_child(button)
		_filter_fill(button, state)
	_list = VBoxContainer.new()
	_list.theme_type_variation = "JoineryFlush"
	_body.add_child(_list)
	_empty = UI.label(
		"No saved chats yet. Each conversation is saved here as you go.", "JoineryCaption", true
	)
	var inset := MarginContainer.new()
	inset.theme_type_variation = "JoineryInset"
	inset.add_child(_empty)
	_body.add_child(inset)
	_no_matches = UI.label("", "JoineryCaption", true)
	var no_matches_inset := MarginContainer.new()
	no_matches_inset.theme_type_variation = "JoineryInset"
	no_matches_inset.add_child(_no_matches)
	no_matches_inset.hide()
	_body.add_child(no_matches_inset)
	STYLE.page_edges(self, _body)


## The triage strip: a focusable card that carries the visible counts, the keys, the last
## announcement and an Undo for the last decision. Focus is its own visible state, so the keys
## have a home on the page without taking one from a row.
func _build_triage() -> void:
	_triage = PanelContainer.new()
	_triage.name = "ChatTriage"
	_triage.theme_type_variation = "JoineryCard"
	_triage.focus_mode = Control.FOCUS_ALL
	_triage.focus_entered.connect(_triage_focus.bind(true))
	_triage.focus_exited.connect(_triage_focus.bind(false))
	_triage.gui_input.connect(_triage_click)
	var stack := VBoxContainer.new()
	stack.theme_type_variation = "JoineryTight"
	_triage.add_child(stack)
	var counts_row := HBoxContainer.new()
	counts_row.theme_type_variation = "JoineryRowTight"
	stack.add_child(counts_row)
	_triage_counts = UI.label("", "JoineryCaption")
	_triage_counts.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	counts_row.add_child(_triage_counts)
	_undo = Button.new()
	_undo.theme_type_variation = "JoineryQuietButton"
	_undo.text = "Undo"
	_undo.tooltip_text = "Reverse the last triage decision"
	_undo.accessibility_name = "Undo the last triage decision"
	UI.bind_height(_undo, "sm", false)
	_undo.pressed.connect(_undo_triage)
	_undo.hide()
	counts_row.add_child(_undo)
	stack.add_child(UI.label(TRIAGE_KEYS, "JoineryFaint"))
	_status = UI.label("", "JoineryCaption", true)
	stack.add_child(_status)
	_body.add_child(_triage)
	_update_strip()


func _triage_focus(on: bool) -> void:
	_triage.theme_type_variation = "JoineryCardSelected" if on else "JoineryCard"


func _triage_click(event: InputEvent) -> void:
	var click := event as InputEventMouseButton
	if click != null and click.pressed and click.button_index == MOUSE_BUTTON_LEFT:
		_triage.grab_focus()


## The counts follow the same filter/search as the group headers; the spoken name carries the
## keys and the latest decision so a screen reader hears what changed without leaving the strip.
func _update_strip() -> void:
	var review_count: int = _groups.get(NEEDS_REVIEW, []).size()
	var done_count: int = _groups.get(DONE, []).size()
	_triage_counts.text = "Needs review %d · Done %d" % [review_count, done_count]
	var spoken := "Chat triage: %d need review, %d done. %s. %s"
	_triage.accessibility_name = spoken % [review_count, done_count, TRIAGE_KEYS, _status.text]
	_undo.visible = not _last.is_empty()


func _say(message: String) -> void:
	_status.text = message
	_status.accessibility_name = message
	_update_strip()


## Show [param chats] (chat_store.gd's list, each with a derived [param state]); [param current]
## is the open chat's id. [param working] is one id or an Array of ids at work; [param reviewing]
## is the same for chats with a change waiting. [param now] fixes the clock for tests (-1: real
## time). Search and the chosen filter survive live state refreshes.
func show_chats(
	chats: Array[Dictionary], current: String, now := -1, working: Variant = "",
	reviewing: Variant = ""
) -> void:
	_chats = chats.duplicate()
	_current = current
	_now = now if now >= 0 else int(Time.get_unix_time_from_system())
	_busy = _ids(working)
	_reviewing = _ids(reviewing)
	_states.clear()
	var providers := {}
	for chat: Dictionary in _chats:
		_states[str(chat["id"])] = _state_key(str(chat.get("state", "")))
		providers[str(chat.get("provider", ""))] = true
	_providers = providers.size() > 1
	_rebuild(true)


## Rebuild only the rows: the search field and filter buttons keep focus and their state.
func _rebuild(animate: bool) -> void:
	for child: Node in _list.get_children():
		_list.remove_child(child)
		child.queue_free()
	_rows.clear()
	_groups.clear()
	_headers.clear()
	_empty.get_parent().visible = _chats.is_empty()
	var ordered: Array[Dictionary] = _chats.duplicate()
	ordered.sort_custom(_recent)
	var query := _query.strip_edges().to_lower()
	var visible := 0
	for chat: Dictionary in ordered:
		var id := str(chat["id"])
		var state := _effective_state(id)
		if _filter != "all" and state != _filter:
			continue
		if not query.is_empty() and not _matches(chat, query):
			continue
		if not _groups.has(state):
			_groups[state] = []
		_groups[state].append(chat)
		visible += 1
	var rows: Array = []
	for state: String in GROUPS:
		var members: Array = _groups.get(state, [])
		if members.is_empty():
			continue
		var header := _header(state, members.size(), _list.get_child_count() > 0)
		_headers[state] = header
		_list.add_child(header)
		for chat: Dictionary in members:
			var id := str(chat["id"])
			var row := ChatRow.new(chat, id == _current, _now, _providers, state)
			row.set_working(_busy.has(id))
			row.set_skipped(_skipped.has(id))
			row.pressed.connect(func() -> void: chosen.emit(id))
			row.focused.connect(func() -> void: _selected = id)
			row.title_changed.connect(
				func(title: String) -> void: rename_requested.emit(id, title)
			)
			_list.add_child(row)
			_rows[id] = row
			rows.append(row)
	_update_strip()
	_no_matches.get_parent().visible = not _chats.is_empty() and visible == 0
	if _no_matches.get_parent().visible:
		_no_matches.text = (
			"No chats match this filter." if query.is_empty()
			else "No chats match “%s”." % _query.strip_edges()
		)
	if animate:
		UI_MOTION.stagger(rows)


func _effective_state(chat_id: String) -> String:
	var state := str(_states.get(chat_id, OTHER))
	# A decision made from the list wins over a waiting change until it is undone.
	if _accepted.has(chat_id) and (state == NEEDS_REVIEW or _reviewing.has(chat_id)):
		return DONE
	# A waiting decision stays findable even while a follow-up runs. Otherwise live work is
	# more current than the last saved outcome; incomplete records never become Working.
	if state == NEEDS_REVIEW or _reviewing.has(chat_id):
		return NEEDS_REVIEW
	if _busy.has(chat_id):
		return WORKING
	return state


func _matches(chat: Dictionary, query: String) -> bool:
	var provider := STORE.provider_name(str(chat.get("provider", "")))
	return str(chat.get("title", "")).to_lower().contains(query) or provider.to_lower().contains(query)


static func _recent(a: Dictionary, b: Dictionary) -> bool:
	var left := int(a.get("updated", 0))
	var right := int(b.get("updated", 0))
	return left > right if left != right else str(a.get("id", "")) < str(b.get("id", ""))


static func _state_key(value: String) -> String:
	var state := value.to_lower().replace(" ", "_")
	if state == "review":
		return NEEDS_REVIEW
	if state == "cancelled":
		return STOPPED
	return state if state in GROUPS else OTHER


## A state header: coloured text with its visible count in tabular figures. The accessible name
## says both in words; Other is deliberately faint rather than alarming.
func _header(state: String, count: int, gap: bool) -> MarginContainer:
	var holder := MarginContainer.new()
	holder.name = state
	holder.accessibility_name = "%s, %d %s" % [
		STATE_NAMES[state], count, "chat" if count == 1 else "chats"
	]
	STYLE.on_theme_overrides(
		holder,
		func() -> void:
			var top := UI_THEME.space(holder, 5) if gap else 0
			holder.add_theme_constant_override("margin_top", top)
			holder.add_theme_constant_override("margin_bottom", UI_THEME.space(holder, 2))
			holder.add_theme_constant_override("margin_left", UI_THEME.space(holder, 2))
	)
	var row := HBoxContainer.new()
	row.theme_type_variation = "JoineryRowTight"
	holder.add_child(row)
	var caption := UI.label(str(STATE_NAMES[state]), "JoinerySection")
	caption.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	STYLE.on_theme_overrides(
		caption, func() -> void: caption.add_theme_color_override(
			"font_color", _role_color(caption, state)
		)
	)
	row.add_child(caption)
	var number := UI.label(str(count), "JoineryNumeric")
	number.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	number.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	STYLE.on_theme_overrides(number, func() -> void: number.add_theme_font_override(
		"font", UI_THEME.numeric_font(number)
	))
	row.add_child(number)
	return holder


## The state colour is read from the live theme whenever it changes.
static func _role_color(caption: Label, state: String) -> Color:
	return UI_THEME.color(caption, str(STATE_ROLES[state]))


static func _filter_description(state: String) -> String:
	var descriptions := {
		"all": "Show all chats",
		"needs_review": "Show chats needing review",
		"working": "Show working chats",
		"done": "Show completed chats",
		"stopped": "Show stopped chats",
	}
	return str(descriptions.get(state, "Show chats"))


func _choose_filter(state: String) -> void:
	set_filter(state)


func _on_search(text: String) -> void:
	_query = text
	_rebuild(false)


## Choose a state chip ("all" or one of [constant GROUPS]) without emitting a row selection.
func set_filter(state: String) -> void:
	var key := "all" if state == "all" else _state_key(state)
	if key != "all" and key not in GROUPS:
		key = "all"
	_filter = key
	for each: String in _filter_buttons:
		var button: Button = _filter_buttons[each]
		button.set_pressed_no_signal(each == key)
		_filter_fill(button, each)
	_rebuild(false)


## Set the search text, preserving the chosen state filter.
func set_search(text: String) -> void:
	_query = text
	if _search.text != text:
		_search.text = text
	_rebuild(false)


# --- Triage keys ------------------------------------------------------------------------------


## J/K/A/S act only with the focus on this page and not in a field. Escape and Backspace keep
## their own meanings; no other modifier or key is taken.
func _input(event: InputEvent) -> void:
	var key := event as InputEventKey
	if key == null or not key.pressed or key.echo:
		return
	if key.ctrl_pressed or key.alt_pressed or key.meta_pressed or key.shift_pressed:
		return
	if not _has_focus_inside() or not _on_key(key.keycode):
		return
	get_viewport().set_input_as_handled()


func _on_key(code: Key) -> bool:
	match code:
		KEY_J:
			_step(1)
		KEY_K:
			_step(-1)
		KEY_A:
			_accept_selected()
		KEY_S:
			_skip_selected()
		_:
			return false
	return true


## True when the focus is on the page (a row or the strip), not in any text field, and no modal
## window has taken over. A modal dialog moves the focus itself, but the extra check keeps a
## stray A/S from acting while one is open.
func _has_focus_inside() -> bool:
	if not is_visible_in_tree():
		return false
	var focused := get_viewport().gui_get_focus_owner()
	if focused == null or not (focused == self or is_ancestor_of(focused)):
		return false
	if focused is LineEdit or focused is TextEdit:
		return false
	return not _modal_open()


func _modal_open() -> bool:
	var tree := get_tree()
	if tree == null:
		return false
	for node: Node in tree.root.find_children("*", "Window", true, false):
		var window := node as Window
		if window != tree.root and window.visible and window.is_exclusive():
			return true
	return false


func _step(delta: int) -> void:
	var ids := _row_ids()
	if ids.is_empty():
		_say("No chats to move through.")
		return
	var index := ids.find(_selected)
	if index < 0:
		index = 0 if delta > 0 else ids.size() - 1
	else:
		index = wrapi(index + delta, 0, ids.size())
	_selected = ids[index]
	var row: ChatRow = _rows[_selected]
	row.get("_open").grab_focus.call_deferred()
	_say("%s, %s" % [_title(_selected), str(STATE_NAMES[_effective_state(_selected)])])


func _row_ids() -> PackedStringArray:
	var ids := PackedStringArray()
	for child: Node in _list.get_children():
		if child is ChatRow:
			ids.append((child as ChatRow).chat_id)
	return ids


func _accept_selected() -> void:
	var id := _selected
	if id.is_empty() or not _rows.has(id) and not _accepted.has(id):
		_say("Select a chat with J or K first.")
		return
	var state := _effective_state(id)
	if state == DONE and _accepted.has(id):
		_accepted.erase(id)
		_last.clear()
		_after_triage(id)
		_say("Returned %s to Needs review." % _title(id))
		return
	if state != NEEDS_REVIEW:
		var why := "%s is %s; only a Needs review chat can be accepted."
		_say(why % [_title(id), str(STATE_NAMES[state])])
		return
	_accepted[id] = true
	_last = {"action": "accept", "id": id}
	_after_triage(id)
	_say("Accepted %s; moved to Done." % _title(id))


func _skip_selected() -> void:
	var id := _selected
	if id.is_empty() or not _rows.has(id):
		_say("Select a chat with J or K first.")
		return
	var state := _effective_state(id)
	if state != NEEDS_REVIEW:
		var why := "%s is %s; only a Needs review chat can be skipped."
		_say(why % [_title(id), str(STATE_NAMES[state])])
		return
	if _skipped.has(id):
		_skipped.erase(id)
		_last.clear()
		_say("Unskipped %s." % _title(id))
	else:
		_skipped[id] = true
		_last = {"action": "skip", "id": id}
		_say("Skipped %s; press S again to unskip." % _title(id))
	var row: ChatRow = _rows[id]
	row.set_skipped(_skipped.has(id))
	row.get("_open").grab_focus.call_deferred()
	_update_strip()


## Rebuild after a group change, then keep the decision's row (or its nearest neighbour) selected.
func _after_triage(id: String) -> void:
	var before := _row_ids()
	var index := before.find(id)
	_rebuild(false)
	var after := _row_ids()
	if _rows.has(id):
		_selected = id
	elif not after.is_empty():
		_selected = after[clampi(index, 0, after.size() - 1)]
	else:
		_selected = ""
	if _rows.has(_selected):
		var row: ChatRow = _rows[_selected]
		row.get("_open").grab_focus.call_deferred()


func _undo_triage() -> void:
	var action := str(_last.get("action", ""))
	var id := str(_last.get("id", ""))
	if action.is_empty():
		return
	if action == "accept":
		_accepted.erase(id)
	else:
		_skipped.erase(id)
	_last.clear()
	_after_triage(id)
	_say("Undid %s of %s." % [action, _title(id)])


func _title(chat_id: String) -> String:
	for chat: Dictionary in _chats:
		if str(chat["id"]) == chat_id:
			return str(chat.get("title", ""))
	return ""


## When a chat was last active, short: "now", "5m", "3h", "4d", then "Nov 4" (and the year
## when it is not this one).
static func short_when(unix: int, now: int) -> String:
	var seconds := maxi(0, now - unix)
	if seconds < 60:
		return "now"
	if seconds < 3600:
		return "%dm" % floori(seconds / 60.0)
	if seconds < 86400:
		return "%dh" % floori(seconds / 3600.0)
	if seconds < 7 * 86400:
		return "%dd" % floori(seconds / 86400.0)
	var date := Time.get_datetime_dict_from_unix_time(unix)
	var label := "%s %d" % [MONTHS[int(date["month"]) - 1], int(date["day"])]
	if int(date["year"]) != int(Time.get_datetime_dict_from_unix_time(now)["year"]):
		label += ", %d" % int(date["year"])
	return label


## The visible row of [param chat_id], or null when a filter/search hides it.
func row_for(chat_id: String) -> ChatRow:
	return _rows.get(chat_id)


## The visible rows in [param state], most recent first.
func group_rows(state: String) -> Array:
	return _groups.get(_state_key(state), [])


## The visible header for [param state], or null when that group is empty.
func group_header(state: String) -> Control:
	return _headers.get(_state_key(state))


## Mark one id or an Array of ids as working, preserving any live review set.
func set_working(chat_id: Variant) -> void:
	_busy = _ids(chat_id)
	_rebuild(false)


## Live work and review can change a group without reopening the page or losing search/filter.
func set_activity(working: Variant, reviewing: Variant) -> void:
	_busy = _ids(working)
	_reviewing = _ids(reviewing)
	_rebuild(false)


func _filter_fill(button: Button, state: String) -> void:
	if button.has_meta("_joinery_restyling"):
		return
	button.set_meta("_joinery_restyling", true)
	var selected := button.button_pressed
	var ink := UI_THEME.color(button, str(STATE_ROLES[state]))
	button.add_theme_font_size_override("font_size", UI_THEME.font_size(button, "caption"))
	for name: String in [
		"font_color", "font_hover_color", "font_pressed_color", "font_hover_pressed_color",
		"font_focus_color", "icon_normal_color", "icon_hover_color", "icon_pressed_color",
		"icon_focus_color"
	]:
		button.add_theme_color_override(name, ink)
	for name: String in ["normal", "hover", "pressed", "hover_pressed"]:
		button.remove_theme_stylebox_override(name)
		var source := button.get_theme_stylebox(name, button.theme_type_variation)
		if source == null:
			continue
		var box := source.duplicate() as StyleBoxFlat
		if box == null:
			continue
		var accent := UI_THEME.color(button, "accent")
		if selected:
			box.bg_color = UI_THEME.color(button, "accent_tint")
			if name.begins_with("hover"):
				box.bg_color = box.bg_color.lerp(accent, 0.08)
			box.border_color = accent
		else:
			box.bg_color = (
				UI_THEME.color(button, "surface_raised") if name.begins_with("hover")
				else Color.TRANSPARENT
			)
			box.border_color = UI_THEME.color(button, "border_subtle")
		box.set_border_width_all(1)
		box.content_margin_left = UI_THEME.space(button, 2)
		box.content_margin_right = UI_THEME.space(button, 2)
		button.add_theme_stylebox_override(name, box)
	button.remove_meta("_joinery_restyling")


## The ids in [param value]: one id ("" for none) or an Array of them.
static func _ids(value: Variant) -> PackedStringArray:
	var ids := PackedStringArray()
	if value is Array or value is PackedStringArray:
		for each: Variant in value:
			if not str(each).is_empty():
				ids.append(str(each))
	elif not str(value).is_empty():
		ids.append(str(value))
	return ids


## Show or hide the page in place of the conversation, restoring what was there.
func set_open(open: bool) -> void:
	if get_parent() == null:
		visible = open
		return
	STYLE.hold_parts(self, open, "chats")
	if open:
		scroll_vertical = 0


## One saved chat on one line, the same in every state: its title (one line, ellipsized), then
## when ("3h") in a slot at the trailing edge. The open chat is a background highlight; pointed
## at, the pencil takes the time's place in that slot, so nothing on the row moves. The whole
## row opens it; the pencil, F2 or a double click renames.
class ChatRow:
	extends HBoxContainer

	signal pressed
	signal title_changed(title: String)
	signal focused

	var title: Label
	## When it was last active ("now", "3d", "Nov 4").
	var caption: Label
	## The chat this row belongs to, for keyboard triage.
	var chat_id := ""
	## A skipped Needs review chat says so in words, never by colour alone.
	var skipped_label: Label
	## True for the open chat: its row is highlighted.
	var current := false
	## True while Journeyman works in this chat: a dot stands in the time's place.
	var working := false
	var state := _SELF.OTHER
	var _state_name := str(_SELF.STATE_NAMES[_SELF.OTHER])
	var _who := ""
	var _when := ""
	var _dot: Control
	var _open: Button
	var _field: LineEdit
	var _rename: Button
	## The time's space at the trailing edge, as wide as the time or the pencil, whichever is
	## wider, whether or not the pencil shows: the title's width never changes.
	var _slot: MarginContainer
	var _pointed := false

	func _init(
		chat: Dictionary, is_current: bool, now: int, marked := false, chat_state := "other"
	) -> void:
		theme_type_variation = "JoineryRowTight"
		chat_id = str(chat.get("id", ""))
		current = is_current
		_open = UI.row_button("", "")
		_open.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		_open.accessibility_name = "Open chat: " + str(chat.get("title", ""))
		_open.pressed.connect(func() -> void: pressed.emit())
		_open.focus_entered.connect(focused.emit)
		_open.gui_input.connect(_on_open_input)
		var provider := str(chat.get("provider", ""))
		_who = STORE.provider_name(provider) if not provider.is_empty() else ""
		_when = STORE.when(int(chat.get("updated", 0)), now)
		# State, who and when are told to screen readers, not in a tooltip over the next row;
		# the only tooltip is a cut title's full text (_tip).
		add_child(_open)
		STYLE.on_theme_overrides(_open, _fills)
		var inset := MarginContainer.new()
		inset.theme_type_variation = "JoineryInset"
		inset.mouse_filter = Control.MOUSE_FILTER_IGNORE
		inset.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		_open.add_child(inset)
		var lines := HBoxContainer.new()
		lines.theme_type_variation = "JoineryRow"
		lines.mouse_filter = Control.MOUSE_FILTER_IGNORE
		inset.add_child(lines)
		if marked and AGENT_ICON.FILES.has(provider):
			lines.add_child(_mark(provider))
		title = UI.label(str(chat.get("title", "")))
		title.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		title.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		title.mouse_filter = Control.MOUSE_FILTER_IGNORE
		title.resized.connect(_tip)
		lines.add_child(title)
		set_state(chat_state)
		_field = LineEdit.new()
		_field.accessibility_name = "Chat name"
		_field.max_length = 80
		_field.select_all_on_focus = true
		_field.size_flags_horizontal = Control.SIZE_EXPAND_FILL
		_field.hide()
		_field.text_submitted.connect(func(_text: String) -> void: _commit())
		_field.focus_exited.connect(_commit)
		_field.gui_input.connect(_on_field_input)
		lines.add_child(_field)
		_slot = MarginContainer.new()
		_slot.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_slot.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		lines.add_child(_slot)
		caption = UI.label(_SELF.short_when(int(chat.get("updated", 0)), now), "JoineryNumeric")
		caption.mouse_filter = Control.MOUSE_FILTER_IGNORE
		caption.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
		caption.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		_slot.add_child(caption)
		_dot = UI.status_dot("working")
		_dot.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_dot.size_flags_horizontal = Control.SIZE_SHRINK_END
		_dot.hide()
		_slot.add_child(_dot)
		_rename = Button.new()
		_rename.theme_type_variation = "JoineryIconButton"
		_rename.tooltip_text = "Rename (F2)"
		_rename.accessibility_name = "Rename chat: " + title.text
		_rename.size_flags_horizontal = Control.SIZE_SHRINK_END
		_rename.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		UI.bind_icon(_rename, "rename")
		_rename.pressed.connect(begin_rename)
		_slot.add_child(_rename)
		STYLE.on_theme_overrides(_rename, _small_pencil)
		skipped_label = UI.label(_SELF.SKIPPED_TEXT, "JoineryDangerCaption")
		skipped_label.accessibility_name = _SELF.SKIPPED_TEXT
		skipped_label.mouse_filter = Control.MOUSE_FILTER_IGNORE
		skipped_label.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		skipped_label.hide()
		lines.add_child(skipped_label)
		STYLE.on_theme_overrides(
			inset,
			func() -> void:
				var side := UI_THEME.control_h(inset, "xs")
				# SPACE.2 inside the fill on both sides, in every state (the date captions
				# share the left one, so titles and captions line up).
				inset.add_theme_constant_override("margin_left", UI_THEME.space(inset, 2))
				inset.add_theme_constant_override("margin_right", UI_THEME.space(inset, 2))
				# SPACE.2 above and below the text line, less what the pencil already adds:
				# every row is as tall as a row of text with its padding.
				var font := title.get_theme_font("font")
				var line := font.get_height(title.get_theme_font_size("font_size"))
				var pad := maxi(
					UI_THEME.space(inset, 1), UI_THEME.space(inset, 2) - ceili((side - line) / 2.0)
				)
				inset.add_theme_constant_override("margin_top", pad)
				inset.add_theme_constant_override("margin_bottom", pad)
		)
		# The row is as tall as its line and the inset around it.
		lines.minimum_size_changed.connect(_fit)
		set_pointed(false)
		mouse_filter = Control.MOUSE_FILTER_PASS
		mouse_entered.connect(_hover)
		mouse_exited.connect(_hover)
		_open.mouse_entered.connect(_hover)
		_open.mouse_exited.connect(_hover)
		_fit.call_deferred()

	## The pencil in a CONTROL_H.xs square, its glyph centred there: the icon button's own
	## padding would hold it at md, taller than the line, and the row would grow.
	func _small_pencil() -> void:
		var side := float(UI_THEME.control_h(_rename, "xs"))
		_rename.custom_minimum_size = Vector2(side, side)
		for state: String in ["normal", "hover", "pressed", "hover_pressed", "disabled", "focus"]:
			_rename.remove_theme_stylebox_override(state)
			var source := _rename.get_theme_stylebox(state, _rename.theme_type_variation)
			if source != null:
				var box := source.duplicate() as StyleBox
				box.set_content_margin_all(0.0)
				_rename.add_theme_stylebox_override(state, box)

	## The open chat rests in the pointed-at fill: selection is a fill and nothing else.
	func _fills() -> void:
		_open.remove_theme_stylebox_override("normal")
		if current:
			var hover := _open.get_theme_stylebox("hover", _open.theme_type_variation)
			_open.add_theme_stylebox_override("normal", hover)

	## A 16 px agent mark at the leading edge, in grey, for chats with different agents: it
	## tells them apart without three brand colours in one list.
	func _mark(provider: String) -> TextureRect:
		var mark := TextureRect.new()
		mark.mouse_filter = Control.MOUSE_FILTER_IGNORE
		mark.stretch_mode = TextureRect.STRETCH_KEEP_CENTERED
		mark.size_flags_vertical = Control.SIZE_SHRINK_CENTER
		var script: Resource = UI_THEME
		var directory := script.resource_path.get_base_dir()
		STYLE.on_theme(
			mark,
			func() -> void:
				var side := UI_THEME.icon_px(mark, "sm")
				mark.texture = AGENT_ICON.monochrome(AGENT_ICON.texture(provider, side, directory))
				mark.self_modulate = UI_THEME.color(mark, "text_muted")
				mark.custom_minimum_size = Vector2(side, side)
		)
		return mark

	## The group state is spoken as well as shown by its header; colour is never the only cue.
	func set_state(value: String) -> void:
		state = _SELF._state_key(value)
		_state_name = str(_SELF.STATE_NAMES[state])
		_open.accessibility_name = "Open chat: %s (%s)" % [title.text, _state_name]
		_describe()

	func _describe() -> void:
		var parts := _parts(_who, _when)
		parts.append(_state_name)
		if working and _state_name != "Working":
			parts.append("Working")
		if skipped_label != null and skipped_label.visible:
			parts.append(_SELF.SKIPPED_TEXT)
		_open.accessibility_description = " · ".join(parts)

	## Skipped: a visible word beside the state, and the same word for screen readers. Pressing
	## S again clears it; the row stays in Needs review either way.
	func set_skipped(on: bool) -> void:
		skipped_label.visible = on
		_describe()

	## Working: the accent dot in the time's place, and screen readers hear it.
	func set_working(on: bool) -> void:
		working = on
		_dot.visible = on
		caption.visible = not on
		_describe()
		_dot.tooltip_text = "Journeyman is working in this chat" if on else ""

	## Pointed at: the pencil fades in over the time, in the same slot; otherwise the time.
	func set_pointed(pointed: bool) -> void:
		_pointed = pointed and not _field.visible
		_rename.mouse_filter = (
			Control.MOUSE_FILTER_STOP if _pointed else Control.MOUSE_FILTER_IGNORE
		)
		_rename.focus_mode = Control.FOCUS_ALL if _pointed else Control.FOCUS_NONE
		var shown := 1.0 if _pointed else 0.0
		if is_inside_tree():
			UI_MOTION.tween_to(self, _rename, "modulate:a", shown)
			UI_MOTION.tween_to(self, caption, "modulate:a", 1.0 - shown)
			UI_MOTION.tween_to(self, _dot, "modulate:a", 1.0 - shown)
		else:
			_rename.modulate.a = shown
			caption.modulate.a = 1.0 - shown
			_dot.modulate.a = 1.0 - shown

	func _hover() -> void:
		if is_inside_tree():
			set_pointed(get_global_rect().has_point(get_global_mouse_position()))

	func _on_open_input(event: InputEvent) -> void:
		var click := event as InputEventMouseButton
		var key := event as InputEventKey
		if click != null and click.double_click and click.button_index == MOUSE_BUTTON_LEFT:
			begin_rename()
		elif key != null and key.pressed and key.keycode == KEY_F2:
			begin_rename()
			_open.accept_event()

	static func _parts(who: String, when: String) -> PackedStringArray:
		var parts := PackedStringArray()
		if not who.is_empty():
			parts.append(who)
		parts.append(when)
		return parts

	## A title cut by the ellipsis has its full text as the tooltip; a whole one has none.
	func _tip() -> void:
		var font := title.get_theme_font("font")
		var size := title.get_theme_font_size("font_size")
		var needs := font.get_string_size(title.text, HORIZONTAL_ALIGNMENT_LEFT, -1, size).x
		_open.tooltip_text = title.text if needs > title.size.x + 0.5 else ""

	func _fit() -> void:
		if is_instance_valid(_open) and _open.get_child_count() > 0:
			var inset := _open.get_child(0) as Control
			_open.custom_minimum_size.y = inset.get_combined_minimum_size().y

	## Put the title in an editable field, selected.
	func begin_rename() -> void:
		_field.text = title.text
		title.hide()
		_field.show()
		set_pointed(false)
		_open.mouse_filter = Control.MOUSE_FILTER_IGNORE
		_field.grab_focus.call_deferred()

	func _commit() -> void:
		if not _field.visible:
			return
		var text := " ".join(_field.text.strip_edges().split(" ", false))
		_end_rename()
		if not text.is_empty() and text != title.text:
			title.text = text
			_open.accessibility_name = "Open chat: %s (%s)" % [title.text, _state_name]
			_rename.accessibility_name = "Rename chat: " + title.text
			_tip()
			title_changed.emit(text)

	func _end_rename() -> void:
		_field.hide()
		title.show()
		_open.mouse_filter = Control.MOUSE_FILTER_STOP

	func _on_field_input(event: InputEvent) -> void:
		var key := event as InputEventKey
		if key != null and key.pressed and key.keycode == KEY_ESCAPE:
			_end_rename()
			_field.accept_event()
