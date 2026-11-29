extends SceneTree
## The Chats list (chats_page.gd), headless: stable one-line rows, truthful state groups with
## visible counts and recency, working/review updates, filters, search, selection and a wrapping
## but contained filter row at 340/480/1000 px.

const PAGE := preload("res://addons/joinery/chats_page.gd")
const NOW := 1_800_000_000
const LONG := "add two coffe mugs with textures on top of table and a saucer under each one"

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


## What a row looks like: its height, where its title starts, how wide it is, its lines.
func _geometry(row: Control) -> Dictionary:
	var title: Label = row.get("title")
	return {
		"height": row.size.y,
		"x": title.global_position.x - row.global_position.x,
		"width": title.size.x,
		"lines": title.get_visible_line_count(),
	}


func _label(node: Node, text: String) -> Label:
	for child: Node in node.find_children("*", "Label", true, false):
		if (child as Label).text == text:
			return child as Label
	return null


func _header_count(page: PAGE, state: String) -> String:
	var header: Control = page.call("group_header", state)
	if header == null:
		return ""
	for child: Node in header.find_children("*", "Label", true, false):
		if (child as Label).text.is_valid_int():
			return (child as Label).text
	return ""


func _group_order(page: PAGE) -> PackedStringArray:
	var order := PackedStringArray()
	var list: VBoxContainer = page.get("_list")
	for child: Node in list.get_children():
		if child is MarginContainer and str(child.name) in PAGE.GROUPS:
			order.append(str(child.name))
	return order


func _contained(control: Control, parent: Control) -> bool:
	var rect := control.get_global_rect()
	var outer := parent.get_global_rect()
	return rect.position.x >= outer.position.x - 1.0 and rect.end.x <= outer.end.x + 1.0


func _key(code: Key) -> InputEventKey:
	var key := InputEventKey.new()
	key.keycode = code
	key.pressed = true
	return key


func _press(page: PAGE, code: Key) -> void:
	page._input(_key(code))


## The triage strip: J/K selection, A into Done with counts, S skip/unskip with words, and no
## keys at all while a text field has the focus.
func _triage(page: PAGE, grouped: Array[Dictionary]) -> void:
	page.set_search("")
	page.set_filter("all")
	page.show_chats(grouped, "review-new", NOW)
	await process_frame
	await process_frame
	var strip: Control = page.get("_triage")
	_check(strip.focus_mode == Control.FOCUS_ALL, "The triage strip is keyboard reachable")
	var printed := ""
	for child: Node in strip.find_children("*", "Label", true, false):
		printed += (child as Label).text + " "
	_check(
		printed.contains("Needs review") and printed.contains("Done")
		and printed.contains("J/K") and printed.contains("A accept")
		and printed.contains("S skip"),
		"The strip prints counts and keys: %s" % printed
	)
	_check(
		strip.accessibility_name.contains("need review")
		and strip.accessibility_name.contains("J/K move"),
		"The strip speaks its counts and keys: %s" % strip.accessibility_name
	)
	strip.grab_focus()
	await process_frame
	var status: Label = page.get("_status")
	_press(page, KEY_J)
	await process_frame
	_check(
		page.get("_selected") == "review-new",
		"J selects the first row: %s" % page.get("_selected")
	)
	_check(
		root.gui_get_focus_owner() == page.row_for("review-new").get("_open"),
		"The selection is visible as the row's focus"
	)
	_check(status.text.contains("New door"), "The selection is announced by name")
	_press(page, KEY_J)
	await process_frame
	_check(page.get("_selected") == "review-old", "J moves to the next row")
	_press(page, KEY_K)
	await process_frame
	_check(page.get("_selected") == "review-new", "K moves back")

	_press(page, KEY_A)
	await process_frame
	var accepted: Dictionary = page.get("_accepted")
	_check(accepted.has("review-new"), "A accepts the selected Needs review chat")
	_check(page.call("group_rows", "needs_review").size() == 1, "Needs review loses that row")
	_check(page.call("group_rows", "done").size() == 3, "Done gains it")
	_check(_header_count(page, "done") == "3", "The Done count follows")
	_check(
		(page.get("_triage_counts") as Label).text == "Needs review 1 · Done 3",
		"The strip counts follow too"
	)
	_check(
		status.text.contains("New door") and status.text.contains("Done"),
		"Accept names the chat and where it went: %s" % status.text
	)
	_check((page.get("_undo") as Button).visible, "Undo is offered")
	_press(page, KEY_A)
	await process_frame
	_check(not accepted.has("review-new"), "A again reverses the accept")
	_check(page.call("group_rows", "needs_review").size() == 2, "Needs review is restored")
	_check(
		status.text.contains("Returned") and status.text.contains("New door"),
		"The undo is announced: %s" % status.text
	)
	page.set("_selected", "done-new")
	_press(page, KEY_A)
	await process_frame
	_check(not accepted.has("done-new"), "A leaves a Done chat alone")
	_check(
		status.text.contains("Done")
		and status.text.contains("only a Needs review chat"),
		"A non-review accept says why: %s" % status.text
	)

	page.set("_selected", "review-new")
	_press(page, KEY_S)
	await process_frame
	var row: Control = page.row_for("review-new")
	var skipped: Label = row.get("skipped_label")
	_check(skipped.visible and skipped.text == "Skipped", "S marks the row with a text label")
	_check(
		row.get("_open").accessibility_description.contains("Skipped"),
		"Screen readers hear the skip: %s" % row.get("_open").accessibility_description
	)
	_check(
		status.text.contains("Skipped") and status.text.contains("New door"),
		"Skip is announced by name: %s" % status.text
	)
	_press(page, KEY_S)
	await process_frame
	_check(not skipped.visible, "S again unskips")
	_check(status.text.contains("Unskipped"), "And says so")

	# No single-key verb reaches the strip while any text field owns the focus.
	var before_review: int = page.call("group_rows", "needs_review").size()
	var before_selected: String = page.get("_selected")
	var search: LineEdit = page.get("_search")
	search.grab_focus()
	await process_frame
	_press(page, KEY_A)
	_press(page, KEY_S)
	_press(page, KEY_J)
	await process_frame
	_check(page.get("_selected") == before_selected, "Keys do not move from the search field")
	_check(not accepted.has("review-new") and not skipped_any(page), "A/S stay quiet in search")
	_check(page.call("group_rows", "needs_review").size() == before_review, "Counts stay put")
	var old: Control = page.row_for("review-old")
	old.call("begin_rename")
	await process_frame
	var field: LineEdit = old.get("_field")
	_check(field.has_focus(), "The rename field holds the focus")
	_press(page, KEY_A)
	_press(page, KEY_S)
	await process_frame
	_check(not accepted.has("review-old") and not skipped_any(page), "A/S stay quiet while renaming")
	field.text = "  Renamed door  "
	old.call("_commit")
	_check((old.get("title") as Label).text == "Renamed door", "Rename still commits its title")
	var words := TextEdit.new()
	page.get("_body").add_child(words)
	words.grab_focus()
	await process_frame
	_press(page, KEY_A)
	_press(page, KEY_S)
	await process_frame
	_check(not accepted.has("review-new") and not skipped_any(page), "A/S stay quiet in any text area")
	words.queue_free()


func skipped_any(page: PAGE) -> bool:
	var skipped: Dictionary = page.get("_skipped")
	return not skipped.is_empty()


func _run() -> void:
	load("res://addons/joinery/ui_motion.gd").call("set_enabled", false)
	root.size = Vector2i(340, 760)
	var page: PAGE = PAGE.new()
	page.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	root.add_child(page)
	var chats: Array[Dictionary] = [
		{"id": "open", "title": LONG, "provider": "codex", "updated": NOW - 86400},
		{"id": "other", "title": LONG, "provider": "codex", "updated": NOW - 86400},
		{"id": "short", "title": "Rope coils", "provider": "codex", "updated": NOW - 3 * 86400},
	]
	page.show_chats(chats, "open", NOW)
	for _frame in 6:
		await process_frame
	var open: Control = page.row_for("open")
	var other: Control = page.row_for("other")
	var short: Control = page.row_for("short")
	var plain := _geometry(other)
	_check(plain["lines"] == 1, "A long title is one line, ellipsized: %s" % [plain])
	var selected := _geometry(open)
	_check(selected == plain, "The open chat looks the same: %s vs %s" % [selected, plain])
	_check(_geometry(short)["height"] == plain["height"], "Short or long, one row height")
	_check(open.get("current") and not other.get("current"), "The open chat is known")
	var open_button: Button = open.get("_open")
	var other_button: Button = other.get("_open")
	_check(
		open_button.get_theme_stylebox("normal") != other_button.get_theme_stylebox("normal"),
		"The open chat is a background highlight"
	)
	# Its text keeps its padding inside the fill, and lines up with the state header.
	_check(plain["x"] >= 4.0, "Padding before the title: %s" % [plain])
	var header: Control = page.call("group_header", "other")
	var caption: Label = _label(header, "Other")
	_check(caption != null, "Missing state metadata has a quiet Other group")
	_check(
		is_equal_approx(caption.global_position.x, (other.get("title") as Control).global_position.x),
		"The header and the titles share one left edge"
	)
	_check(_header_count(page, "other") == "3", "Other counts all three legacy rows")
	_check((open.get("caption") as Label).modulate.a > 0.5, "And keeps its time")
	_check(open_button.tooltip_text == LONG, "A cut title's tooltip is its full text, nothing else")
	var whole: Button = short.get("_open")
	_check(whole.tooltip_text.is_empty(), "A whole title has no tooltip over the next row")
	_check(
		open_button.accessibility_description.contains("Codex")
		and open_button.accessibility_description.contains("Other"),
		"Who and state are still told: " + open_button.accessibility_description
	)
	_check(
		open_button.accessibility_name == "Open chat: %s (Other)" % LONG,
		"The accessible row name includes its state"
	)
	# Pointed at: the pencil in the time's place, nothing else moves.
	for row: Control in [other, open]:
		row.call("set_pointed", true)
		await process_frame
		await process_frame
		var pointed := _geometry(row)
		_check(pointed == plain, "Pointing at a row moves nothing: %s vs %s" % [pointed, plain])
		var pencil: Button = row.get("_rename")
		var time: Label = row.get("caption")
		_check(pencil.modulate.a > 0.5 and time.modulate.a < 0.5, "The pencil shows")
		var slot := (row.get("_slot") as Control).get_global_rect()
		_check(
			slot.encloses(pencil.get_global_rect()) and slot.encloses(time.get_global_rect()),
			"In the time's own space: %s, %s" % [pencil.get_global_rect(), slot]
		)
		row.call("set_pointed", false)
		await process_frame
		_check(pencil.modulate.a < 0.5 and time.modulate.a > 0.5, "And the time is back")
		_check(
			pencil.focus_mode == Control.FOCUS_NONE or pencil.modulate.a > 0.5, "Unseen, unfocused"
		)

	var grouped: Array[Dictionary] = [
		{
			"id": "review-old", "title": "Old door", "provider": "codex",
			"updated": NOW - 4000, "state": "needs_review",
		},
		{
			"id": "done-old", "title": "Old lamps", "provider": "claude",
			"updated": NOW - 5000, "state": "done",
		},
		{
			"id": "working", "title": "Live pier", "provider": "codex",
			"updated": NOW - 100, "state": "other",
		},
		{
			"id": "review-new", "title": "New door", "provider": "codex",
			"updated": NOW - 200, "state": "needs_review",
		},
		{
			"id": "stopped", "title": "Stopped rain", "provider": "claude",
			"updated": NOW - 300, "state": "stopped",
		},
		{
			"id": "missing", "title": "Legacy chat", "provider": "",
			"updated": NOW - 600, "state": "",
		},
		{
			"id": "done-new", "title": "New lamps", "provider": "claude",
			"updated": NOW - 50, "state": "done",
		},
		{
			"id": "failed", "title": "Failed roof", "provider": "codex",
			"updated": NOW - 700, "state": "failed",
		},
	]
	page.show_chats(grouped, "review-new", NOW, ["working"])
	for _frame in 4:
		await process_frame
	_check(
		_group_order(page) == PackedStringArray([
			"needs_review", "working", "done", "stopped", "other"
		]),
		"Groups keep the review-queue order: " + str(_group_order(page))
	)
	_check(_header_count(page, "needs_review") == "2", "Needs review has a visible count")
	_check(_header_count(page, "working") == "1", "Working has a visible count")
	_check(_header_count(page, "done") == "2", "Done has a visible count")
	_check(_header_count(page, "stopped") == "1", "Stopped has a visible count")
	_check(_header_count(page, "other") == "2", "Missing and failed states stay in Other")
	var reviews: Array = page.call("group_rows", "needs_review")
	_check(
		reviews.size() == 2 and reviews[0]["id"] == "review-new"
		and reviews[1]["id"] == "review-old",
		"Recency is kept inside a group: %s" % [reviews]
	)
	_check(
		page.call("group_header", "needs_review").accessibility_name == "Needs review, 2 chats",
		"The count is accessible in words"
	)
	var working_dot: Control = page.row_for("working").get("_dot")
	_check(working_dot.visible, "The live working dot remains in the time slot")
	_check(
		page.row_for("working").get("_open").accessibility_description.ends_with("Working"),
		"A live row speaks its working state once"
	)

	# State chips and search compose, and choosing a filtered row still emits its real id.
	page.set_filter("needs_review")
	_check(page.call("group_rows", "needs_review").size() == 2, "The review chip filters rows")
	_check(page.call("group_header", "done") == null, "Other groups leave the filtered list")
	page.set_search("OLD")
	_check(page.call("group_rows", "needs_review").size() == 1, "Search narrows the chosen state")
	_check(page.row_for("review-old") != null, "Search is case-insensitive")
	_check(_header_count(page, "needs_review") == "1", "The count follows search results")
	page.set_search("")
	page.set_filter("done")
	var chosen: Array[String] = []
	page.chosen.connect(func(id: String) -> void: chosen.append(id))
	var done_rows: Array = page.call("group_rows", "done")
	_check(
		done_rows.size() == 2 and done_rows[0]["id"] == "done-new",
		"Done is also most recent first"
	)
	page.row_for("done-new").get("_open").pressed.emit()
	_check(chosen == ["done-new"], "A filtered row selects and opens its own chat: %s" % [chosen])
	page.set_search("nothing matches this")
	_check(page.row_for("done-new") == null, "A non-match hides the row")
	var no_matches: Label = page.get("_no_matches")
	_check(no_matches.get_parent().visible, "An empty result says why")
	page.set_search("")
	page.set_filter("all")

	# Live events move rows between groups without losing the user's filter or search.
	page.set_activity(["review-new", "done-new"], [])
	_check(
		page.row_for("review-new").get("state") == "needs_review",
		"Review still outranks a live follow-up"
	)
	_check(page.row_for("review-new").get("working"), "The live dot remains on that review row")
	_check(
		page.call("group_rows", "working").size() == 1
		and page.call("group_rows", "working")[0]["id"] == "done-new",
		"A newly working chat moves to Working"
	)
	page.set_activity([], ["done-old"])
	_check(
		page.call("group_rows", "needs_review").size() == 3
		and page.row_for("done-old").get("state") == "needs_review",
		"A live review event moves the chat to Needs review"
	)
	page.set_filter("stopped")
	page.set_search("rain")
	page.show_chats(grouped, "review-new", NOW)
	_check(page.row_for("stopped") != null, "A state refresh preserves filter and search")
	var search: LineEdit = page.get("_search")
	_check(search.text == "rain", "The search field keeps its text")
	page.set_search("")
	page.set_filter("all")

	# Narrow wraps; normal and wide stay calm. No control may escape the page horizontally.
	var filters: HFlowContainer = page.get("_filters")
	var filter_buttons: Dictionary = page.get("_filter_buttons")
	var visible_rows: Dictionary = page.get("_rows")
	for width: int in [340, 480, 1000]:
		root.size = Vector2i(width, 760)
		for _frame in 4:
			await process_frame
		_check(_contained(search, page), "Search fits at %d px" % width)
		for state: String in filter_buttons:
			var button: Button = filter_buttons[state]
			_check(_contained(button, page), "%s filter fits at %d px" % [state, width])
		for state: String in PAGE.GROUPS:
			var group_header: Control = page.call("group_header", state)
			if group_header != null:
				_check(_contained(group_header, page), "%s header fits at %d px" % [state, width])
		for id: String in visible_rows:
			_check(_contained(page.row_for(id), page), "Chat row fits at %d px" % width)
		_check(page.scroll_horizontal == 0, "The list never scrolls sideways at %d px" % width)
		if width == 340:
			var tallest := 0.0
			for state: String in filter_buttons:
				var button: Button = filter_buttons[state]
				tallest = maxf(tallest, button.size.y)
			_check(filters.size.y > tallest, "Filter chips wrap at 340 px")
		else:
			var tallest := 0.0
			for state: String in filter_buttons:
				var button: Button = filter_buttons[state]
				tallest = maxf(tallest, button.size.y)
			_check(filters.size.y <= tallest + 1.0, "Filter chips stay one row at %d px" % width)

	root.size = Vector2i(480, 760)
	await _triage(page, grouped)

	page.queue_free()
	print("chats page: ok" if not _failed else "chats page: FAILED")
	quit(1 if _failed else 0)
