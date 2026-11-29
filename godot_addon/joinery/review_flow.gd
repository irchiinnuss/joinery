@tool
extends Node
## Puts Journeyman's change in front of the user when Joinery says it passed its checks.
##
## The chat host sends file_preview when a submitted change passes, turn_state as the turn
## moves (working, submitting, in_review, decided, idle) and review_media when the before and
## after renders arrive. A live scene edit shows in the viewport at once, but its Accept and
## Discard wait here until the change is in review; a turn that drops its change drops the
## preview too.
##
## Once Journeyman's own request is idle, a parallel task may make the live edit (ADR 0036): its
## preview is followed through that task's turn instead, and its review never opens over a
## file review of the main request; it opens after it, or from the task card's Review link.
##
## A change Joinery kept without asking (`[agents] auto_accept`, ADR 0085) never opens a review:
## its file_decision says auto_accepted, the request's card shows "Accepted automatically" with
## Undo, and the files it wrote are rescanned like any accepted change's. When live scene edits
## come with it, only the editor can keep them: Joinery sends the change with an auto_accept
## hint and the flow runs the editor's own Accept (plugin.gd's, the one the button runs) without
## opening the review: the files first, then the live edits, rolled back if the preview went
## stale. Undo takes the live edits back through the scene's undo history, then reverts the
## files.

## Reasons a turn ends without its change ("idle" with one of these): the preview goes.
const DROPPED := ["failed", "cancelled", "stopped", "needs_user"]
const AUTO_ACCEPTED := "Accepted automatically"
const GAMEPLAY_HELP := preload("gameplay_help.gd")
const PLAYED_WATCH := preload("played_watch.gd")
const REMOTE_RELAY := preload("remote_relay.gd")

## The undo history of a scene (UndoRedo for [param root]), for tests; empty asks the editor.
var history_for := Callable()
## The plugin (plugin.gd): its review panel, sidebar and live preview.
var _plugin: Object
var _chat: Node
var _tuning: Node
var _gameplay_help: AcceptDialog
## The parallel-task panel's own play-preview service, bound to its transaction.
var _task_play: Node
var _live_summary := ""
var _live_waiting := false
## The task whose live edit is on screen ("" for Journeyman's own request).
var _live_owner := ""
## The change whose files the flow accepted on its own, waiting for their decision.
var _auto_files := ""
## Undo for the live edits kept last (see _live_undo).
var _undo_live := Callable()


## Follow [param chat] (chat_bridge.gd) for [param plugin].
func setup(plugin: Object, chat: Node) -> void:
	_plugin = plugin
	_chat = chat
	var links := {
		"file_preview": _on_file_preview,
		"turn_state": _on_turn_state,
		"review_media": _on_review_media,
		"task_event": _on_task_event,
		"task_review": _on_task_review,
		"review_notes": _on_review_notes,
		"file_decision": _on_file_decision,
	}
	for signal_name: String in links:
		if chat.has_signal(signal_name):
			chat.connect(signal_name, links[signal_name])
	# Not yet played by you: the editor hears a person's run and each decision says the state.
	if plugin is EditorPlugin and chat.has_signal("file_decision"):
		var watch := PLAYED_WATCH.install(plugin as EditorPlugin)
		chat.connect("file_decision", watch.on_decision)
		watch.connect("moment_captured", _on_capture)
		var dock: Control = plugin.get("_dock")
		var slash: Object = dock.get("_slash")
		_tuning = preload("gameplay_tuning.gd").new()
		_tuning.dock = dock
		_tuning.chat = chat
		add_child(_tuning)
		plugin.call("add_command", "Play & Test…", _open_gameplay_help)
		dock.get("_composer").capture_action_requested.connect(_capture_action)
		slash.connect("requested", func(command: String) -> void:
			if command == "/tune":
				_tuning.open()
			elif command == "/play-tools":
				_open_gameplay_help()
		)
		slash.connect("keep_replay_requested", _keep_capture)
	var panel := _panel()
	if panel != null and panel.has_signal("revise_requested"):
		panel.connect("revise_requested", _on_revise)
	if panel != null and panel.has_signal("fix_replay_requested"):
		panel.connect("fix_replay_requested", _on_fix_replay)
	var tab: Variant = _plugin.get("_review_tab")
	var tasks: Variant = tab.get("_tasks") if tab is Object else null
	if tasks is Object and tasks.get("panel") is Control:
		var task_panel: Control = tasks.get("panel")
		task_panel.connect("fix_replay_requested", _on_fix_replay)
		task_panel.connect("revise_requested", _on_task_panel_revise.bind(tasks))
		if plugin is EditorPlugin:
			_task_play = load("res://addons/joinery/review_play.gd").install(
				plugin as EditorPlugin, task_panel
			)
			tasks.call("set_play_service", _task_play)
	# A paired phone's send, Stop, Go, Accept and Discard, done here as if clicked (ADR 0093).
	REMOTE_RELAY.attach(self, plugin, chat)


## A live edit is on screen in the viewport ([param summary] names it; [param owner] is the
## task that made it, "" for Journeyman's own request). Its review opens once the change is in
## review.
func live_ready(summary: String, owner := "") -> void:
	_live_summary = summary
	_live_waiting = true
	_live_owner = owner


## True when the live preview on screen, if any, belongs to Journeyman's own request, so it is
## decided together with that request's files.
func owns_live() -> bool:
	return _live_owner.is_empty() or not _pending()


## Open a task's live edit for review, unless the main request's file review is on screen.
func reopen_live() -> void:
	if _live_owner.is_empty() or _live_waiting or not _pending():
		return
	if (_plugin.get("_file_review") as Dictionary).is_empty():
		_plugin.call("_open_review", _live_summary)


## True while a live edit waits for its change to reach review.
func live_waiting() -> bool:
	return _live_waiting


func _on_turn_state(event: Dictionary) -> void:
	if str(event.get("state", "")) == "in_review":
		if event.get("done") is Array:
			_show_done(event["done"])
		if event.has("guessed") or event.has("not_as_asked"):
			_show_departures(event)
	if _live_owner.is_empty():
		_follow(event)


## The request's card lists what was done for each part of it (submit_for_review's done).
func _show_done(items: Array) -> void:
	var card: Variant = _request_card()
	if card is Object and (card as Object).has_method("set_done"):
		(card as Object).call("set_done", items)


## The request's card says what the agent guessed and where it didn't do as asked.
func _show_departures(event: Dictionary) -> void:
	var card: Variant = _request_card()
	if card is Object and (card as Object).has_method("set_departures"):
		var guessed: Variant = event.get("guessed", [])
		var differs: Variant = event.get("not_as_asked", [])
		(card as Object).call(
			"set_departures",
			guessed if guessed is Array else [],
			differs if differs is Array else []
		)


func _request_card() -> Variant:
	var dock: Variant = _plugin.get("_dock")
	return (dock as Object).call("_card") if dock is Object else null


## A task's events: the turn of the task whose live edit is on screen moves its review.
func _on_task_event(event: Dictionary) -> void:
	if str(event.get("kind", "")) != "turn_state" or _live_owner.is_empty():
		return
	if str(event.get("task_id", "")) == _live_owner:
		_follow(event)


## A task card's Review link; a live edit has no transaction ("").
func _on_task_review(transaction_id: String) -> void:
	if transaction_id.is_empty():
		reopen_live()


func _follow(event: Dictionary) -> void:
	if not _live_waiting:
		return
	var state := str(event.get("state", ""))
	if state == "in_review":
		_live_waiting = false
		if not _auto_files.is_empty():
			return  # Its files are being kept; the live edits follow their decision.
		# Kept without asking: the editor's own Accept, with no review opened.
		if bool(event.get("auto_accept", false)) and _live_owner.is_empty() and _keep_live(""):
			return
		# A file review shows the live edit with it; otherwise the scene review opens.
		if _pending() and (_plugin.get("_file_review") as Dictionary).is_empty():
			_plugin.call("_open_review", _live_summary)
	elif state == "idle" and str(event.get("reason", "")) in DROPPED:
		_live_waiting = false
		if owns_live() or (_plugin.get("_file_review") as Dictionary).is_empty():
			_plugin.call("_reject_scene_edit", "", "info")
		else:
			# Only the task's preview goes; the main request's files stay in review.
			(_plugin.get("_edits") as Object).call("reject")
			_chat.call("finish_live_review", false)


func _pending() -> bool:
	var edits: Variant = _plugin.get("_edits")
	return edits is Object and bool((edits as Object).call("pending"))


func _on_file_preview(event: Dictionary) -> void:
	if bool(event.get("auto_accept", false)) and _accept_files(event):
		return
	_plugin.set("_file_review", event.duplicate(true))
	(
		_plugin
		. call(
			"_call_dock",
			"show_file_review",
			[
				str(event.get("summary", "File changes")),
				str(event.get("diff", "")),
				event.get("media", []),
				event.get("changes", []),
			]
		)
	)
	# The sidebar opens the review itself once the user isn't typing (review_opener.gd).
	_glance(event)
	var player: Variant = _plugin.get("_review_play") if _plugin is EditorPlugin else null
	if player is Node:
		player.call("show_change", event, _pending() and owns_live())


## The review panel (review_panel.gd) held by the Review tab, or null.
func _panel() -> Object:
	var tab: Variant = _plugin.get("_review_tab")
	var panel: Variant = (tab as Object).call("detail") if tab is Object else null
	return panel as Object if panel is Object else null


## The event's facts, checks and reviewer notes join the review on show.
func _glance(event: Dictionary) -> void:
	var panel := _panel()
	if panel != null and panel.has_method("show_glance"):
		panel.call("show_glance", event)


func _open_gameplay_help() -> void:
	if is_instance_valid(_gameplay_help) and not _gameplay_help.is_queued_for_deletion():
		_gameplay_help.grab_focus()
		return
	_gameplay_help = GAMEPLAY_HELP.new()
	_gameplay_help.open(_plugin.get("_dock"), Callable(_tuning, "open"))


func _capture_action(id: String, recorded: bool) -> void:
	if recorded:
		_keep_capture(id)
	else:
		_open_gameplay_help()


## Attach a replay checkpoint and focus the current draft, preserving its text.
func _on_capture(moment: Dictionary) -> void:
	var id := str(moment.get("id", ""))
	if id.is_empty():
		return
	var dock: Variant = _plugin.get("_dock")
	if not dock is Object:
		return
	var prompt := dock.get("_prompt") as TextEdit
	if prompt != null and prompt.text.strip_edges().is_empty():
		var note := str(moment.get("note", "")).strip_edges()
		prompt.text = note if not note.is_empty() else "Look at this captured moment."
	_on_fix_replay({
		"name": "capture:" + id, "scene": moment.get("scene", ""),
		"frame": moment.get("frame", 0), "capture": id,
		"recorded": bool(moment.get("recorded", false)),
	})


func _keep_capture(id: String) -> void:
	var dock: Variant = _plugin.get("_dock")
	if id.is_empty():
		for target: Dictionary in dock.call("target_snapshot"):
			id = str(target.get("capture", ""))
			if not id.is_empty():
				if target.get("recorded") != "true":
					dock.call(
						"show_status", "Start with Record gameplay to save a replay test."
					)
					return
				break
	if id.is_empty():
		dock.call("show_status", "Attach a recording or enter /keep-replay with its capture ID.")
	elif _chat.call("start_task", "", [], {"kind": "keep_capture", "id": id.trim_prefix("capture:")}):
		dock.call("show_status", "Verifying the replay before Review.")
	else:
		dock.call("show_status", "Connect Journeyman to keep this replay.")


func _on_fix_replay(trace: Dictionary) -> void:
	var dock: Variant = _plugin.get("_dock")
	var replay := str(trace.get("name", ""))
	if not dock is Object or replay.is_empty():
		return
	var frame := str(int(trace.get("frame", 0)))
	var scene := str(trace.get("scene", ""))
	var targets: Array[Dictionary] = [{
		"id": "replay:" + replay + ":" + frame,
		"label": "%s · frame %s" % [
			"Capture" if trace.has("capture") else replay, frame,
		],
		"kind": "Replay",
		"replay": replay,
		"frame": frame,
		"resource": scene,
	}]
	if trace.has("capture"):
		targets[0]["capture"] = str(trace["capture"])
		targets[0]["recorded"] = "true" if trace.get("recorded") else "false"
	var states: Array = trace.get("states", [])
	if not states.is_empty():
		var first: Dictionary = states[0]
		targets[0]["finding"] = "%s · expected %s · actual %s" % [
			first.get("field", ""), first.get("expected", ""), first.get("actual", ""),
		]
	if not (trace.get("probe", []) as Array).is_empty():
		targets[0]["probe"] = "true"
	for target: Dictionary in dock.call("target_snapshot"):
		if trace.has("capture") and str(target.get("kind", "")) != "Replay":
			targets.append(target)
		elif not scene.is_empty() and str(target.get("id", "")).begins_with(scene + "::"):
			targets.append(target)
	dock.call("_set_targets", targets)
	if _plugin is EditorPlugin and dock is Control and not dock.is_visible_in_tree():
		var focus: Variant = _plugin.get("_focus")
		if focus is Object and focus.call("is_active"):
			_plugin.call("_on_toggle_focus")
		var tabs := dock.get_parent() as TabContainer
		if tabs != null:
			tabs.current_tab = tabs.get_tab_idx_from_control(dock)
	var prompt := dock.get("_prompt") as TextEdit
	var draft := prompt.text if prompt != null else ""
	var text := "Fix the behavior at this recorded moment."
	dock.call("fill_composer", text if draft.strip_edges().is_empty() else draft)
	if bool(dock.get("_review_pending")):
		dock.call("show_status", "This request can run once the current review is decided.", 5.0)
	elif trace.has("capture"):
		dock.call(
			"show_status", "Moment attached. Describe what you expected, then send the draft.", 6.0
		)


## Ask for changes with the asset attached to the draft.
func _on_revise(path: String) -> void:
	var dock: Variant = _plugin.get("_dock")
	if not dock is Object:
		return
	if not path.is_empty():
		(dock as Object).call("set_resource_target", "res://" + path.trim_prefix("res://"))
	var prompt: Variant = (dock as Object).get("_prompt")
	if prompt is Control and (prompt as Control).is_visible_in_tree():
		(prompt as Control).grab_focus()


## A task's Ask for changes uses the same composer handoff, in the chat that owns the task when
## it came from another chat. A plain parallel task belongs to the chat already on screen.
func _on_task_panel_revise(path: String, tasks: Object) -> void:
	var transaction_id := str(tasks.get("showing"))
	if tasks.has_method("preview"):
		var preview: Dictionary = tasks.call("preview", transaction_id)
		if not _open_task_chat(str(preview.get("chat_id", ""))):
			return
	_on_revise(path)


func _open_task_chat(chat_id: String) -> bool:
	if chat_id.is_empty():
		return true
	var dock: Variant = _plugin.get("_dock")
	if not dock is Object:
		return false
	var sessions: Variant = (dock as Object).get("_chats")
	if not sessions is Object or not sessions.has_method("open_chat"):
		return true
	if str(sessions.call("current_id")) == chat_id:
		return true
	sessions.call("open_chat", chat_id)
	if str(sessions.call("current_id")) != chat_id:
		(dock as Object).call(
			"show_status", "Open the task's chat to ask for changes.", 6.0
		)
		return false
	return true


## Journeyman's own change was kept without asking: no review opened for it, so the card takes
## the quiet outcome line and the editor picks up the files, as after an Accept. Live edits that
## came with it are kept now, after their files, as the Accept button does.
func _on_file_decision(event: Dictionary) -> void:
	if not bool(event.get("auto_accepted", false)) or event.has("task_id"):
		return
	var id := str(event.get("transaction_id", ""))
	var undo := Callable()
	if id == _auto_files:
		_auto_files = ""
		if not _keep_live(id):
			# The preview changed before it was kept: the files go back, the scene waits.
			_chat.call("rollback_files", id)
			if _pending():
				_plugin.call("_open_review", _live_summary)
			return
		undo = _undo_live
	var dock: Variant = _plugin.get("_dock")
	var card: Variant = (dock as Object).call("_card") if dock is Object else null
	if card is Object:
		(card as Object).set("transaction_id", id)
		(card as Object).set("undo_live", undo)
		(card as Object).call("set_outcome", "auto", auto_text(event))
	var paths := PackedStringArray()
	for change: Variant in event.get("changes", []):
		paths.append(str((change as Dictionary).get("path", "")))
	if _plugin.has_method("_on_review_row_applied"):
		_plugin.call("_on_review_row_applied", id, paths, event.get("changes", []))
	if dock is Object and (dock as Object).has_method("refresh_revertible"):
		(dock as Object).call("refresh_revertible")


## The kept change's outcome line, with what the reviewer noted and a routine brief edit under
## it, one per line (ADR 0085): nothing held the change, but the user still sees them.
static func auto_text(event: Dictionary) -> String:
	var lines := PackedStringArray([str(event.get("message", AUTO_ACCEPTED))])
	for note: Variant in event.get("notes", []):
		lines.append(str(note))
	return "\n".join(lines)


## A change with live edits that Joinery said may be kept: accept its files the way the Accept
## button does (the live preview checked first), with no review opened. False when the preview
## can't be kept as it is, so the review opens as usual.
func _accept_files(event: Dictionary) -> bool:
	var edits: Variant = _plugin.get("_edits")
	if not _live_owner.is_empty() or not _pending():
		return false
	if not bool(((edits as Object).call("prepare_accept") as Dictionary).get("success", false)):
		return false
	_auto_files = str(event.get("transaction_id", ""))
	_live_waiting = false
	_chat.call("decide_files", _auto_files, true, true)
	return true


## Keep the live edits on screen with the editor's own Accept (quiet: no review, no notice).
## Returns false when it refused (the preview went stale), leaving them pending. A change with
## no files ([param transaction_id] "") shows its card's line here.
func _keep_live(transaction_id: String) -> bool:
	if not _pending():
		return false
	var root: Variant = (_plugin.get("_edits") as Object).get("root")
	_plugin.call("_accept_scene_edit", true)
	if _pending():
		return false
	_undo_live = _live_undo(root)
	if transaction_id.is_empty():
		var dock: Variant = _plugin.get("_dock")
		var card: Variant = (dock as Object).call("_card") if dock is Object else null
		if card is Object:
			(card as Object).set("undo_live", _undo_live)
			(card as Object).call("set_outcome", "auto", AUTO_ACCEPTED)
	return true


## Undo for the live edits just kept in [param root]'s scene: their own step in its undo history,
## taken back while nothing was done after it. Returns "" or why it can't.
func _live_undo(root: Variant) -> Callable:
	var history := _history(root)
	if history == null:
		return Callable()
	var version := history.get_version()
	return func() -> String:
		if not is_instance_valid(history) or history.get_version() != version:
			return "The scene changed since. Use Edit > Undo in the scene."
		history.undo()
		return ""


func _history(root: Variant) -> UndoRedo:
	if history_for.is_valid():
		return history_for.call(root) as UndoRedo
	if not root is Object or not is_instance_valid(root) or not _plugin.has_method("get_undo_redo"):
		return null
	var manager: Object = _plugin.call("get_undo_redo")
	var id: int = manager.call("get_object_history_id", root)
	return manager.call("get_history_undo_redo", id) as UndoRedo


## The reviewer's notes arrived after the review opened.
func _on_review_notes(event: Dictionary) -> void:
	var review: Dictionary = _plugin.get("_file_review")
	if review.get("transaction_id") != event.get("transaction_id"):
		return
	for key: String in ["review_notes", "reviewer_status", "reviewer"]:
		if event.has(key):
			review[key] = event[key]
	_glance(event)


## The renders finished: the review panel and the request's card take the pictures.
func _on_review_media(event: Dictionary) -> void:
	var review: Dictionary = _plugin.get("_file_review")
	if review.get("transaction_id") != event.get("transaction_id"):
		return
	var media: Array = event.get("media", [])
	review["media"] = media
	var panel := _panel()
	if panel != null and panel.has_method("update_media"):
		panel.call("update_media", media)
	_glance(event)
	var dock: Variant = _plugin.get("_dock")
	var card: Variant = (
		(dock as Object).call("_card")
		if dock is Object and (dock as Object).has_method("_card")
		else null
	)
	if card is Object and (card as Object).get("state") == "ready":
		(card as Object).call("set_ready", media)
