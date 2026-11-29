extends SceneTree
## Provider-reported options, progress, cancellation, change cards and light/dark layout.

const TARGET := preload("res://addons/joinery/target_chip.gd")

var _failed := false
var _selection: Dictionary = {}


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _count(node: Node, script_path: String) -> int:
	var found := 0
	for child: Node in node.find_children("*", "", true, false):
		var script := child.get_script() as Script
		if script != null and script.resource_path.ends_with(script_path):
			found += 1
	return found


static func _has_replay(targets: Array) -> bool:
	for target: Variant in targets:
		if target is Dictionary and target.get("kind") == "Replay":
			return true
	return false


func _texts(node: Node) -> PackedStringArray:
	var texts := PackedStringArray()
	for child: Node in node.find_children("*", "Label", true, false):
		if (child as Label).is_visible_in_tree():
			texts.append((child as Label).text)
	return texts


func _capture(name: String) -> void:
	var capture := OS.get_environment("JOINERY_CAPTURE_DIR")
	if capture.is_empty() or DisplayServer.get_name() == "headless":
		return
	await process_frame
	await process_frame
	RenderingServer.force_draw()
	var image := root.get_texture().get_image()
	_check(image.save_png(capture.path_join(name)) == OK, "Save " + name)


## The ring is square and quiet, and it never consumes the header buttons' room. The Details /
## Plain switch is a visible, keyboard-reachable button on a quiet line under the ring, and both
## views stay inside the header at every width and in both themes.
func _check_usage_header(chat: Control, width: int, detailed := true) -> void:
	var meter: Control = chat._header.usage
	_check(meter.is_visible_in_tree(), "The context ring shows at %d px" % width)
	_check(
		meter.size.x <= chat.get_theme_default_font_size() * 2.0 + 1.0
			and is_equal_approx(meter.size.x, meter.size.y),
		"The context ring stays small and square at %d px" % width
	)
	var dock := chat.get_global_rect()
	var buttons: Array[Control] = []
	for child: Node in chat._header.row.get_children():
		var control := child as Control
		if control == null or not control.is_visible_in_tree():
			continue
		var rect := control.get_global_rect()
		_check(
			rect.position.x >= dock.position.x - 0.5 and rect.end.x <= dock.end.x + 0.5,
			"A header control stays on screen at %d px: %s" % [width, control.name]
		)
		if control is Button:
			buttons.append(control)
	_check(buttons.size() >= 3, "The header keeps its chats, new-chat and settings buttons")
	if not buttons.is_empty():
		_check(
			meter.get_global_rect().end.x <= buttons[0].get_global_rect().position.x + 0.5,
			"The context ring leaves the header buttons their room at %d px" % width
		)
	var switch: Button = chat._header.detail_switch
	_check(switch.is_visible_in_tree(), "The detail switch shows at %d px" % width)
	_check(
		switch.text == ("Details" if detailed else "Plain"),
		"The switch names its state at %d px: %s" % [width, switch.text]
	)
	_check(
		switch.focus_mode == Control.FOCUS_ALL and not switch.disabled,
		"The switch is keyboard reachable at %d px" % width
	)
	_check(
		not switch.accessibility_name.is_empty() and not switch.tooltip_text.is_empty(),
		"The switch has an accessible name and tooltip at %d px" % width
	)
	var rect := switch.get_global_rect()
	_check(
		rect.position.x >= dock.position.x - 0.5
			and rect.end.x <= dock.end.x + 0.5
			and rect.position.y >= dock.position.y - 0.5
			and rect.end.y <= dock.end.y + 0.5,
		"The detail switch stays inside the header at %d px" % width
	)
	_check(
		rect.position.y >= meter.get_global_rect().end.y - 0.5,
		"The switch sits just under the ring at %d px" % width
	)
	if not detailed:
		_check(meter.call("segments").is_empty(), "Plain view never segments at %d px" % width)


func _run() -> void:
	# Captures run in a window, where motion would otherwise be on: keep states deterministic.
	load("res://addons/joinery/ui_motion.gd").set_enabled(false)
	root.size = Vector2i(1000, 760)
	for light: bool in [false, true]:
		var theme_name := "light" if light else "dark"
		var host := Control.new()
		host.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		host.theme = Theme.new()
		host.theme.set_color("base_color", "Editor", Color.WHITE if light else Color.BLACK)
		root.add_child(host)
		var chat: Control = load("res://addons/joinery/journeyman_dock.gd").new()
		host.add_child(chat)
		chat.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		chat.selection_options_changed.connect(func(value: Dictionary) -> void: _selection = value)
		await process_frame
		_check(not chat._footer.visible, "The footer is hidden when idle")
		_check(not "Ready" in _texts(chat), "The sidebar never says Ready")
		_check(chat._transcript._empty.visible, "An empty chat shows what to do first")
		(
			chat
			. set_model_options(
				[
					{
						"id": "fixture-sol",
						"name": "GPT-6.1 Sol",
						"efforts": ["low", "medium", "high"]
					},
					{"id": "fixture-luna", "name": "GPT-6 Luna", "efforts": ["low", "high"]},
				]
			)
		)
		_check(
			(
				_count(chat._composer, "composer_options.gd") == 1
				and chat._composer.find_children("*", "OptionButton", true, false).is_empty()
			),
			"Exactly one options picker in the composer"
		)
		_check(
			chat._options.model_items() == ["Automatic", "GPT-6.1 Sol", "GPT-6 Luna"],
			"Offer only reported models plus Automatic"
		)
		chat._options._on_model(1)
		_check(_selection.get("model") == "fixture-sol", "Choosing a model reports it")
		_check(_selection.get("effort") == "", "Effort starts Automatic: the mode decides")
		var labels: Array[String] = []
		var popup: PopupMenu = chat._options.get_popup()
		for index: int in popup.item_count:
			labels.append(popup.get_item_text(index))
		_check(labels.has("Model: GPT-6.1 Sol"), "The menu names the chosen model")
		_check(
			labels.find("Effort: Automatic") == labels.find("Model: GPT-6.1 Sol") + 1,
			"The Effort submenu follows Model: %s" % [labels]
		)
		_check(
			chat._options.effort_items() == ["Automatic", "Low", "Medium", "High"],
			"Effort offers Automatic, then the model's levels: %s" % [chat._options.effort_items()]
		)
		chat._options.choose_effort("high")
		_check(_selection.get("effort") == "high", "Choosing an effort reports it")
		_check(chat._options.text == "Auto · GPT-6.1 Sol", "The closed picker leaves effort out")
		_check(chat._options.tooltip_text.contains("Effort: High."), "The tooltip names the effort")
		chat.restore_selection_options({"mode": "fast", "model": "fixture-sol", "effort": "ultra"})
		_check(chat._options.selection()["effort"] == "ultra", "A saved effort is kept")
		_check(
			chat._options.effort_items()[-1] == "Unavailable: Ultra",
			"A saved effort the model lacks reads Unavailable"
		)
		chat._options.choose_effort("")
		_check(chat._options.selection()["effort"] == "", "Automatic clears the effort")
		chat.restore_selection_options({"mode": "fast", "model": "fixture-sol"})
		_check(chat._options.selection()["effort"] == "", "A choice saved without effort loads")
		_check(chat._options.text == "Fast · GPT-6.1 Sol", "The closed picker names mode and model")
		_check(chat._options.tooltip_text.contains("GPT-6.1 Sol"), "The tooltip names the model")
		chat._options._on_mode(2)
		_check(
			_selection["model"] == "fixture-sol" and _selection["mode"] == "thorough",
			"Send explicit model/mode"
		)
		chat.set_chat_agent("codex")
		chat.set_chat_state("connected", "Codex connected")
		_check(chat._header._name.text.is_empty(), "A healthy header names nobody")
		_check(not chat._header._banner.visible, "No banner while connected")
		chat.min_em = chat.SHARED_MIN_EM
		chat._header.usage.show_usage(
			{
				"context_used": 50,
				"context_window": 100,
				"context_categories": {
					"instructions": 5, "project_map": 10, "transcript": 20, "tool_results": 15
				},
			}
		)
		for width: int in [340, 480, 1000]:
			root.size = Vector2i(width, 760)
			await process_frame
			await process_frame
			for detailed: bool in [true, false]:
				chat._header.usage.call("set_detailed", detailed)
				await process_frame
				_check_usage_header(chat, width, detailed)
		chat._header.usage.call("set_detailed", true)
		chat._header.usage.show_usage({"context_used": 50, "context_window": 100})
		await process_frame
		_check(
			chat._header.usage.tooltip_text.contains("Category breakdown not reported"),
			"The real unreported category state stays visible in the header"
		)
		var replay := {
			"id": "replay:capture-fixture:120",
			"label": "Capture · frame 120",
			"kind": "Replay",
			"replay": "capture-fixture",
			"frame": "120",
			"resource": "res://main.tscn",
			"capture": "capture:fixture-moment",
			"recorded": "true",
		}
		var replay_targets: Array[Dictionary] = [replay]
		chat._set_targets(replay_targets)
		var action: Button = chat._composer.get("capture_action")
		_check(action.visible, "A capture offers its replay action")
		_check(action.theme_type_variation == "JoineryQuietLink", "Capture action uses quiet styling")
		_check(
			action.get_theme_color("font_color").is_equal_approx(
				chat.get_theme_color("text_muted", "Joinery")
			),
			"Capture action is muted rather than accent-colored"
		)
		_check(
			action.accessibility_name == action.text and not action.tooltip_text.is_empty(),
			"Capture action keeps its accessible name and tooltip"
		)
		var capture_requests: Array = []
		chat._composer.capture_action_requested.connect(
			func(id: String, recorded: bool) -> void: capture_requests.append([id, recorded])
		)
		action.pressed.emit()
		_check(
			capture_requests.size() == 1
			and capture_requests[0][0] == "capture:fixture-moment"
			and capture_requests[0][1],
			"The quiet capture action still performs its action"
		)

		chat._prompt.text = "/help"
		chat._composer.call("_on_enter", chat._prompt.text)
		_check(chat._prompt.text.is_empty(), "A local command clears its text")
		_check(_has_replay(chat.target_snapshot()), "/help preserves replay context")
		_check(action.visible, "/help keeps the capture action available")
		chat._command_popup.close()
		var arts: Array[String] = []
		chat.art_review_requested.connect(func() -> void: arts.append("/art"))
		chat._prompt.text = "/art"
		chat._composer.call("_on_enter", chat._prompt.text)
		_check(arts == ["/art"], "/art still runs as a local command")
		_check(_has_replay(chat.target_snapshot()), "/art preserves replay context")

		var resource: Dictionary = TARGET.for_resource("res://models/assembly.glb", "PackedScene")
		replay_targets.append(resource)
		chat._set_targets(replay_targets)
		var submitted := {"count": 0, "text": "", "targets": []}
		chat.prompt_submitted.connect(
			func(message: String, targets: Array) -> void:
				submitted["count"] += 1
				submitted["text"] = message
				submitted["targets"] = targets
		)
		chat._prompt.text = "Make this assembly a little wider"
		chat._composer.call("_on_enter", chat._prompt.text)
		await process_frame
		var card: Control = chat._transcript.current_card()
		_check(card != null and card.state == "sending", "A request shows at once, sending")
		_check(
			submitted["count"] == 1
			and submitted["targets"].size() == 2
			and _has_replay(submitted["targets"]),
			"The request goes out once with its replay and selected resource"
		)
		var remaining: Array = chat.target_snapshot()
		_check(
			remaining.size() == 1 and remaining[0]["id"] == resource["id"],
			"Normal send consumes replay but keeps the selected resource"
		)
		_check(not action.visible, "Normal send clears the capture action with its replay")
		_check(not chat._transcript._empty.visible, "The empty state leaves after a message")
		chat.set_chat_busy(true)
		chat.show_execution({"name": "GPT-6.1 Sol", "mode": "fast", "effort": "low"})
		_check(card.state == "working", "The request resolves when the assistant starts")
		_check(
			chat._options.tooltip_text.contains("Last reply: GPT-6.1 Sol · Fast · Low"),
			"The last reply names its effort: " + chat._options.tooltip_text
		)
		var before: String = chat._transcript.get_parsed_text()
		chat.set_chat_state("working", "Opening assembly.blend in Blender")
		chat.set_chat_state("working", "Exporting the model…")
		_check(chat._transcript.get_parsed_text() == before, "Progress must stay out of chat")
		_check(card._steps.get_child_count() == 2, "Steps list under the request")
		_check(card._seen_apps == ["Blender"], "The card names the app at work")
		_check(card.shows_step("Exporting the model…"), "The card says what is happening")
		_check(chat._footer.text().is_empty(), "The footer leaves the live step to the card")
		_check(chat._options.disabled, "Options wait while the assistant works")
		chat.show_agent_message("The selected assembly is ready to edit.")
		chat._prompt.text = "First line"
		chat._prompt.caret_column = chat._prompt.text.length()
		var newline := InputEventKey.new()
		newline.keycode = KEY_ENTER
		newline.pressed = true
		newline.shift_pressed = true
		chat._prompt.grab_focus()
		root.push_input(newline)
		await process_frame
		_check(chat._prompt.text == "First line\n", "Shift+Enter inserts a new line")
		_check(chat._prompt.editable, "The field stays editable while the assistant works")
		chat._on_submit("Another request")
		_check(submitted["count"] == 1, "Enter waits while the assistant works")
		chat._prompt.clear()
		for width: int in [480, 1000]:
			root.size = Vector2i(width, 760)
			await process_frame
			await process_frame
			_check(chat._stop.is_visible_in_tree() and not chat._send.visible, "Stop replaces Send")
			_check(chat._stop.get_parent() == chat._send.get_parent(), "Stop sits in Send's slot")
			_check(
				chat._stop.size.is_equal_approx(chat._send.get_combined_minimum_size()),
				"Stop has Send's size and place"
			)
			_check(
				chat._options.get_global_rect().end.x <= chat.get_global_rect().end.x + 1,
				"Options must fit the sidebar"
			)
			_check(
				chat._prompt.get_global_rect().end.y <= chat.get_global_rect().end.y + 1,
				"Composer must remain on screen"
			)
			_check(chat._composer.is_ancestor_of(chat._options), "Keep options in the composer")
			var records: Array[Dictionary] = chat._transcript._messages
			_check(records[0]["panel"] == card, "Requests are change cards")
			_check(records[1]["panel"] == null, "Assistant replies use the plain chat surface")
			_check(not records[1].has("copy"), "Replies stay uncluttered: text is selectable")
			chat._settings.set_open(true)
			_check(chat._settings.visible, "Settings open from the sidebar")
			_check(not chat._transcript.visible, "Settings take the place of the chat")
			_check(
				not chat._composer.is_visible_in_tree(), "The composer is hidden while in settings"
			)
			chat._settings.set_open(false)
			_check(chat._transcript.visible and chat._composer.visible, "Back restores the chat")
			chat._transcript.set_text_scale(1.15)
			var size: int = records[1]["label"].get_theme_font_size("normal_font_size")
			_check(size > chat.get_theme_default_font_size(), "Text size applies to replies")
			chat._transcript.set_text_scale(1.0)
			var opened: Array[String] = []
			chat.target_opened.connect(func(path: String) -> void: opened.append(path))
			var chip: Control = chat._chips.get_child(0)
			var click := InputEventMouseButton.new()
			click.button_index = MOUSE_BUTTON_LEFT
			click.pressed = true
			chip.gui_input.emit(click)
			_check(opened.size() == 1 and opened[0].ends_with(".glb"), "A chip opens its asset")
			_check(chip.label.text == "assembly.glb", "A file chip shows the file name")
			_check(
				chip.label.size.x >= chip.label.get_minimum_size().x, "Chip names are not cut short"
			)
			_check(
				chip.size.y <= chat.get_theme_default_font_size() * 2.25,
				"Selected resources must remain compact above the message"
			)
			await _capture("working-assistant-%s-%d.png" % [theme_name, width])
		chat.show_timing(
			{
				"outcome": "cancelled",
				"total_ms": 1530,
				"first_response_ms": 250,
				"phases_ms": {"tools": 800}
			}
		)
		chat.set_chat_busy(false)
		_check(not chat._footer.visible, "The footer hides when the turn ends")
		_check(
			chat._transcript._messages[1]["summary"].text == "Stopped after 0:01",
			"Show actual completion timing on the reply"
		)
		_check(chat._send.visible and not chat._stop.visible, "Send returns after the turn")
		for width: int in [480, 1000]:
			root.size = Vector2i(width, 760)
			await _capture("assistant-%s-%d.png" % [theme_name, width])
		var send_style: StyleBoxFlat = chat._send.get_theme_stylebox("normal")
		_check(
			not chat._send.flat and send_style.bg_color.a == 1.0,
			"Send must have a visible filled background"
		)
		_check(
			chat._send.get_global_rect().end.x <= chat._composer.get_global_rect().end.x,
			"Send must fit inside the composer"
		)
		# A change: the card offers the review, the decision is optimistic, and accepted file
		# changes can be reverted.
		chat._on_submit("Widen the selected assembly")
		chat.set_chat_busy(true)
		var change: Control = chat._transcript.current_card()
		chat.append_agent_text("Widened it.", true)
		chat.show_file_review("Widen the assembly", "+ a\n- b", [], [], "tx-1")
		_check(change.state == "ready", "The card offers the review")
		chat.set_chat_busy(false)
		_check(
			change.review_row().visible and chat._footer.text().is_empty(),
			"The card offers the review; the footer doesn't say it again"
		)
		_check(change.review_row().status_text() == "Draft", "The change card says Draft")
		_check(change.review_row().tally_text() == "1 change", "A text-only draft has a tally")
		_check(
			change.review_row().handoff_line.visible and not change.review_row()._detail.visible,
			"A small text-only change settles to one line"
		)
		change.review_row().set_expanded(true)
		_check(
			change.review_row()._open.visible and change.review_row()._open.text == "Review changes",
			"The line opens onto one Review changes handoff"
		)
		_check(
			not change.review_row()._decision.visible and not change.review_row()._quiet.visible,
			"The sidebar does not duplicate the Review panel's controls"
		)
		var handed_off: Array[int] = [0]
		chat.review_requested.connect(func() -> void: handed_off[0] += 1)
		change.review_row()._open.pressed.emit()
		_check(handed_off == [1], "Review changes opens the bottom Review panel")
		_check(
			not change.review_row()._detail.visible,
			"The handoff settles back to one line after the panel opens"
		)
		_check(chat._prompt.editable, "The composer stays open to queue a message")
		_check(
			chat._prompt.placeholder_text == "Next message…", "Say how to continue during review"
		)
		chat._on_accept()
		_check(change.state == "accepted", "Accept updates the card at once")
		_check(not change._revert.visible, "Revert waits until the accept is confirmed")
		chat.show_review_error("Blender is still busy.")
		_check(change.state == "ready", "A failed accept rolls the card back")
		chat._on_accept()
		chat.hide_edit_review("Change accepted", "success")
		_check(change.state == "accepted" and change._revert.visible, "Accepted changes can revert")
		_check(
			chat._transcript.notice_texts().count("Change accepted") == 1,
			"One accepted notice per decision"
		)
		_check(chat._prompt.editable and not chat._footer.visible, "Back to idle after review")
		var reverted: Array[String] = []
		chat._transcript.revert_requested.connect(func(id: String) -> void: reverted.append(id))
		change._revert.pressed.emit()
		_check(reverted.is_empty(), "Revert asks first")
		change._line.asking().get("action").pressed.emit()
		_check(
			reverted == ["tx-1"] and change.state == "accepted" and change.reverting(),
			"Revert waits for Joinery: Reverting…"
		)
		change.revert_finished(false, "files changed since")
		_check(
			change.state == "accepted" and change._error.visible and change._revert.visible,
			"A failed revert says why and offers Revert again"
		)
		chat._slash.cancel()
		chat.restore_selection_options({"mode": "thorough", "model": "missing", "effort": ""})
		chat.set_model_options([])
		_check(
			(
				chat._options.model_items()[-1] == "Unavailable: missing"
				and chat._options.tooltip_text.contains("missing")
			),
			"Stale model preference must be visible"
		)
		var menu_labels := func() -> Array[String]:
			var found: Array[String] = []
			var options_popup: PopupMenu = chat._options.get_popup()
			for index: int in options_popup.item_count:
				found.append(options_popup.get_item_text(index))
			return found
		_check(
			not menu_labels.call().any(func(label: String) -> bool: return label.begins_with("Effort")),
			"No levels, no Effort submenu: %s" % [menu_labels.call()]
		)
		chat.restore_selection_options({"mode": "auto", "model": "", "effort": ""})
		chat.set_model_options(
			[
				{
					"id": "neon",
					"name": "Neon",
					"efforts": ["xhigh", "low", "high", "medium"],
					"is_default": true
				},
				{"id": "argon", "name": "Argon", "efforts": ["low", "medium", "high"]},
			]
		)
		_check(
			chat._options.effort_items() == ["Automatic", "Low", "Medium", "High", "Extra high"],
			"Automatic shows the default model's levels in order: %s" % [chat._options.effort_items()]
		)
		chat._options.choose_effort("xhigh")
		_check(menu_labels.call().has("Effort: Extra high"), "The menu names the chosen effort")
		# The provider's list changed (Argon is current now and lacks Extra high).
		chat.set_model_options(
			[
				{"id": "neon", "name": "Neon", "efforts": ["low", "medium", "high"]},
				{"id": "argon", "name": "Argon", "efforts": ["low", "medium", "high"]},
			]
		)
		_check(
			(
				chat._options.selection()["effort"] == "xhigh"
				and chat._options.effort_items()[-1] == "Unavailable: Extra high"
				and chat._options.tooltip_text.contains("Effort: Extra high.")
			),
			"An effort the list lost reads Unavailable: %s" % [chat._options.effort_items()]
		)
		chat._options.choose_effort("")
		chat.set_model_options([])
		chat._transcript.add_message("Codex", "**Strong** and `code`, literal [color=red] markup")
		await process_frame
		await process_frame
		var last: Dictionary = chat._transcript._messages[-1]
		_check(
			last["label"].get_parsed_text() == "Strong and code, literal [color=red] markup",
			"Render formatting and escape injected BBCode"
		)
		for index: int in 30:
			chat._transcript.add_message(
				"Codex", "Earlier reply %d\nMore detail\nMore detail" % index
			)
		for frame: int in 4:
			await process_frame
		chat._transcript.scroll_vertical = 0
		await process_frame
		chat._transcript.append_delta("Codex", "New streamed text", false)
		await process_frame
		await process_frame
		_check(
			chat._transcript.scroll_vertical == 0,
			"Streaming must not move readers away from earlier messages"
		)
		_check(not "Ready" in _texts(chat), "The sidebar never says Ready")
		# The grouped Chats page uses the same native theme in light and dark, and its search,
		# filter chips, headers and one-line rows stay inside 340/480/1000 px columns.
		var chats_page: Control = load("res://addons/joinery/chats_page.gd").new()
		chat.add_child(chats_page)
		chats_page.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
		var chat_fixtures: Array[Dictionary] = [
			{
				"id": "review", "title": "Review the harbour door", "provider": "codex",
				"updated": 1_800_000_000, "state": "needs_review",
			},
			{
				"id": "working", "title": "Working on the lamps", "provider": "claude",
				"updated": 1_800_000_001, "state": "working",
			},
			{
				"id": "done", "title": "Finished the pier", "provider": "codex",
				"updated": 1_800_000_002, "state": "done",
			},
			{
				"id": "stopped", "title": "Stopped the rain", "provider": "claude",
				"updated": 1_800_000_003, "state": "stopped",
			},
			{
				"id": "other", "title": "Legacy conversation", "provider": "",
				"updated": 1_800_000_004, "state": "",
			},
		]
		chats_page.show_chats(chat_fixtures, "review", 1_800_000_005)
		var search: LineEdit = chats_page.get("_search")
		var filter_buttons: Dictionary = chats_page.get("_filter_buttons")
		var chat_rows: Dictionary = chats_page.get("_rows")
		for width: int in [340, 480, 1000]:
			root.size = Vector2i(width, 760)
			for _frame in 4:
				await process_frame
			var outer := chats_page.get_global_rect()
			_check(
				search.get_global_rect().end.x <= outer.end.x + 1.0,
				"Chat search fits in %s at %d px" % [theme_name, width]
			)
			for state: String in filter_buttons:
				var button: Button = filter_buttons[state]
				var rect := button.get_global_rect()
				_check(
					rect.position.x >= outer.position.x - 1.0 and rect.end.x <= outer.end.x + 1.0,
					"%s chat filter fits in %s at %d px" % [state, theme_name, width]
				)
				_check(
					button.get_theme_color("font_color") != Color.MAGENTA,
					"%s chat filter has a real theme colour" % state
				)
			for state: String in ["needs_review", "working", "done", "stopped", "other"]:
				var header: Control = chats_page.call("group_header", state)
				_check(header != null, "%s group is present in %s" % [state, theme_name])
				if header != null:
					_check(
						header.get_global_rect().end.x <= outer.end.x + 1.0,
						"%s group header fits in %s at %d px" % [state, theme_name, width]
					)
			for id: String in chat_rows:
				var row: Control = chats_page.call("row_for", id)
				var title: Label = row.get("title")
				_check(title.get_visible_line_count() == 1, "Chat titles stay one line in %s" % theme_name)
				_check(row.get_global_rect().end.x <= outer.end.x + 1.0, "Chat row fits in %s" % theme_name)
		chats_page.queue_free()
		chat.queue_free()
		host.queue_free()
		await process_frame
	print("responsive assistant: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)
