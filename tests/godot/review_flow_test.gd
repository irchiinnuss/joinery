extends SceneTree
## review_flow.gd: a live edit's review waits for Joinery's in_review, a dropped turn drops
## the preview, a file review opens on file_preview, and renders reach the panel and card. A
## parallel task's live edit follows that task's turn and never opens over the main request's.
## A change kept without asking opens no review: its card says so, with Undo. With live scene
## edits the flow runs the editor's own Accept, and Undo takes them back from the undo history.

const FLOW := preload("res://addons/joinery/review_flow.gd")
const CARD := preload("res://addons/joinery/sidebar_change_card.gd")

var _failed := false


## The chat's signals the flow follows (chat_bridge.gd).
class FakeChat:
	extends Node
	signal file_preview(event: Dictionary)
	signal turn_state(event: Dictionary)
	signal review_media(event: Dictionary)
	signal task_event(event: Dictionary)
	signal task_review(transaction_id: String)
	signal file_decision(event: Dictionary)
	var live: Array[bool] = []
	var decided: Array = []
	var rolled_back: Array[String] = []
	var started: Array[Dictionary] = []

	func start_task(_text: String, _targets: Array, extra: Dictionary) -> bool:
		started.append(extra)
		return true

	func decide_files(id: String, accept: bool, auto := false) -> void:
		decided.append([id, accept, auto])

	func rollback_files(id: String) -> void:
		rolled_back.append(id)

	func finish_live_review(accepted := true) -> void:
		live.append(accepted)


## The live preview's pending state (scene_edits.gd).
class FakeEdits:
	extends RefCounted
	var waiting := true
	var root: Node = null
	var stale := false

	func prepare_accept() -> Dictionary:
		return {"success": not stale}

	func pending() -> bool:
		return waiting

	func reject() -> void:
		waiting = false


## The request's card in the sidebar (sidebar_change_card.gd).
class FakeCard:
	extends RefCounted
	var state := "ready"
	var media: Array = []
	var done: Array = []
	var departures: Array = []
	var transaction_id := ""
	var outcome: Array = []
	var undo_live := Callable()

	func set_outcome(kind: String, text: String) -> void:
		outcome = [kind, text]

	func set_ready(items: Array) -> void:
		media = items

	func set_done(items: Array) -> void:
		done = items

	func set_departures(guessed: Array, not_as_asked: Array) -> void:
		departures = [guessed, not_as_asked]


## The sidebar (journeyman_dock.gd).
class FakeDock:
	extends RefCounted
	var card := FakeCard.new()
	var revertible_asked := 0
	var targets: Array[Dictionary] = []
	var resource_target := ""
	var draft := ""
	var status := ""
	var _prompt: TextEdit
	var _review_pending := true
	var _chats: Object

	func target_snapshot() -> Array[Dictionary]:
		return targets

	func _set_targets(values: Array[Dictionary]) -> void:
		targets = values

	func fill_composer(value: String) -> void:
		draft = value

	func set_resource_target(path: String, _type := "Resource", _source := "") -> void:
		resource_target = path

	func show_status(value: String, _seconds := 5.0) -> void:
		status = value


	func _card() -> Object:
		return card

	func refresh_revertible() -> void:
		revertible_asked += 1


## Saved chats: Ask for changes opens the chat that owns a chat task.
class FakeSessions:
	extends RefCounted
	var current := "main"
	var opened: Array[String] = []

	func current_id() -> String:
		return current

	func open_chat(chat_id: String) -> void:
		opened.append(chat_id)
		current = chat_id


## The review panel (review_panel.gd).
class FakePanel:
	extends RefCounted
	var media: Array = []

	func update_media(items: Array) -> void:
		media = items


## A task panel's outward signals (review_tasks.gd forwards the asset and transaction).
class FakeTaskPanel:
	extends Control
	signal revise_requested(path: String)
	signal fix_replay_requested(trace: Dictionary)
	signal play_requested


class FakeTasks:
	extends RefCounted
	signal revise_requested(transaction_id: String, path: String)
	var panel := FakeTaskPanel.new()
	var showing := ""
	var data: Dictionary = {}

	func preview(_id: String) -> Dictionary:
		return data


## The Review tab (review_tab.gd).
class FakeTab:
	extends RefCounted
	var panel := FakePanel.new()
	var _tasks: Object

	func detail() -> Object:
		return panel


## The plugin's review entry points (plugin.gd).
class FakePlugin:
	extends RefCounted
	var calls: Array = []
	## The scene's undo history, and the mug its Accept moves; refuse: a stale preview.
	var history := UndoRedo.new()
	var mug: Node3D
	var refuse := false
	var _file_review: Dictionary = {}
	var _edits := FakeEdits.new()
	var _dock := FakeDock.new()
	var _review_tab := FakeTab.new()

	func _open_review(summary: String) -> void:
		calls.append(["open", summary])

	func _reject_scene_edit(message: String, kind: String) -> void:
		_edits.waiting = false
		calls.append(["reject", message, kind])

	func _call_dock(method: String, args: Array) -> void:
		calls.append([method, args[0]])

	func _show_edit_review_panel() -> void:
		calls.append(["panel"])

	func _on_review_row_applied(id: String, paths: PackedStringArray, _changes: Array) -> void:
		calls.append(["applied", id, paths])

	## The Accept button's live path (plugin.gd): one step in the scene's undo history.
	func _accept_scene_edit(quiet := false) -> void:
		calls.append(["accept", quiet])
		if refuse:
			return
		history.create_action("Put the mug on the table")
		history.add_do_property(mug, "position", Vector3(0, 1, 0))
		history.add_undo_property(mug, "position", Vector3.ZERO)
		history.commit_action(false)
		_edits.waiting = false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _run() -> void:
	var chat := FakeChat.new()
	root.add_child(chat)
	var plugin := FakePlugin.new()
	var tasks := FakeTasks.new()
	plugin._review_tab._tasks = tasks
	root.add_child(tasks.panel)
	var flow: Node = FLOW.new()
	root.add_child(flow)
	flow.setup(plugin, chat)
	var prompt := TextEdit.new()
	prompt.text = "Keep my draft"
	plugin._dock._prompt = prompt
	plugin._dock.targets.assign([{"id": "res://game/door.tscn::Door"}])
	flow._on_fix_replay({"name": "vault", "frame": 60, "scene": "res://game/door.tscn"})
	_check(
		plugin._dock.targets.size() == 2 and plugin._dock.targets[0].get("replay") == "vault"
		and plugin._dock.targets[0].get("frame") == "60",
		"The handoff attaches the checkpoint and keeps the selected node"
	)
	_check(plugin._dock.draft == "Keep my draft", "The handoff keeps the user's draft")
	_check(not plugin._dock.status.is_empty(), "A pending review explains the queue")
	flow._on_capture({
		"id": "test-123", "scene": "res://game/door.tscn", "frame": 17, "note": "A note",
		"recorded": true,
	})
	_check(
		plugin._dock.draft == "Keep my draft" and plugin._dock.targets[0].replay == "capture:test-123",
		"Capture attaches evidence and preserves the user's draft"
	)
	_check(plugin._dock.targets[0].recorded == "true", "The draft marks a testable recording")
	flow._keep_capture("")
	_check(
		chat.started == [{"kind": "keep_capture", "id": "test-123"}],
		"The explicit regression action requests review"
	)
	prompt.text = "  "
	flow._on_capture({"id": "second", "note": "Jump missed"})
	_check(plugin._dock.draft == "Jump missed", "The capture note fills an empty draft")
	_check(plugin._dock.targets[0].recorded == "false", "Ordinary play still attaches evidence")
	_check_task_revision(plugin, tasks)
	prompt.free()

	flow.live_ready("Rename the lamp")
	_check(flow.live_waiting(), "The live edit waits for its review")
	chat.turn_state.emit({"state": "working"})
	chat.turn_state.emit({"state": "submitting"})
	_check(plugin.calls.is_empty(), "Nothing opens before the change is in review")
	var parts := ["Made the lamp in Blender", "Put it on Desk"]
	chat.turn_state.emit(
		{"state": "in_review", "done": parts, "guessed": ["Made it brass"], "not_as_asked": []}
	)
	_check(plugin.calls == [["open", "Rename the lamp"]], "in_review opens the live review")
	_check(not flow.live_waiting(), "Opened once")
	_check(plugin._dock.card.done == parts, "The card lists what was done for each part")
	_check(
		plugin._dock.card.departures == [["Made it brass"], []],
		"The card says what was guessed and what isn't as asked"
	)

	plugin.calls.clear()
	plugin._edits.waiting = true
	flow.live_ready("Add a chair")
	chat.turn_state.emit({"state": "idle", "reason": "failed"})
	_check(plugin.calls == [["reject", "", "info"]], "A failed turn drops the live preview")

	plugin.calls.clear()
	chat.turn_state.emit({"state": "in_review"})
	_check(plugin.calls.is_empty(), "No stale review opens later")

	plugin._edits.waiting = true
	flow.live_ready("Rename the lamp")
	var media := [{"path": "art/crate.blend", "media": "image", "after": "/x/after.png"}]
	chat.file_preview.emit(
		{"transaction_id": "t1", "summary": "Crate", "media": media, "media_pending": true}
	)
	_check(plugin._file_review.get("transaction_id") == "t1", "The file review is held")
	# The sidebar opens the panel itself, once the user isn't typing (review_opener.gd).
	_check(plugin.calls == [["show_file_review", "Crate"]], "The file review opens at once")
	plugin.calls.clear()
	chat.turn_state.emit({"state": "in_review", "transaction_id": "t1"})
	_check(plugin.calls.is_empty(), "With a file review, the live edit rides along with it")

	var rendered := [{"path": "art/crate.blend", "media": "image", "after": "/x/done.png"}]
	chat.review_media.emit({"transaction_id": "other", "media": []})
	_check(plugin._review_tab.panel.media.is_empty(), "Renders of another change are ignored")
	chat.review_media.emit({"transaction_id": "t1", "media": rendered})
	_check(plugin._review_tab.panel.media == rendered, "The panel takes the renders")
	_check(plugin._dock.card.media == rendered, "The card takes its thumbnail")
	_check(plugin._file_review["media"] == rendered, "The held review has them too")

	# A review opens before its renders exist: the card keeps its one decision surface, but
	# shows no empty picture frame while the render is still running.
	var card: VBoxContainer = CARD.new("Weather the crate")
	root.add_child(card)
	card.set_ready([{"path": "art/crate.blend", "media": "image", "after": "/x/not_yet.png"}])
	_check(card.review_row().thumbnail() == null, "No thumbnail before the render exists")
	_check(
		card.review_row().panel_available() or card.review_row().decidable(),
		"A waiting card offers one decision surface before its render exists"
	)
	card.queue_free()

	# A task's live edit, once the main request is idle: its own turn moves its review.
	plugin.calls.clear()
	plugin._file_review = {}
	plugin._edits.waiting = true
	flow.live_ready("Move the lamp", "t1")
	chat.turn_state.emit({"state": "in_review"})
	_check(plugin.calls.is_empty(), "The main request's turn doesn't move a task's preview")
	chat.task_event.emit({"kind": "turn_state", "task_id": "t2", "state": "in_review"})
	_check(plugin.calls.is_empty(), "Nor does another task's")
	plugin._file_review = {"transaction_id": "m1"}
	chat.task_event.emit({"kind": "turn_state", "task_id": "t1", "state": "in_review"})
	_check(plugin.calls.is_empty(), "It never opens over the main request's file review")
	_check(not flow.owns_live(), "The main request's files are decided without it")
	plugin._file_review = {}
	flow.reopen_live()
	_check(plugin.calls == [["open", "Move the lamp"]], "It opens once that review is decided")
	plugin.calls.clear()
	chat.task_review.emit("")
	_check(plugin.calls == [["open", "Move the lamp"]], "Or from the task card's Review link")
	plugin.calls.clear()
	flow.live_ready("Move the rug", "t1")
	plugin._file_review = {"transaction_id": "m1"}
	var stopped := {"kind": "turn_state", "task_id": "t1", "state": "idle", "reason": "stopped"}
	chat.task_event.emit(stopped)
	_check(plugin.calls.is_empty(), "A stopped task leaves the main request's review alone")
	_check(not plugin._edits.waiting, "Its own preview goes")
	_check(chat.live == [false], "The host hears it was dropped")
	_check(flow.owns_live(), "The scene is free again")

	_check_auto_accepted(chat, plugin)
	_check_live_kept(chat, plugin, flow)

	flow.queue_free()
	chat.queue_free()
	await process_frame
	print("review flow: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


## A task's Ask for changes opens its own chat before attaching the asset; a plain parallel
## task stays in the chat already on screen.
func _check_task_revision(plugin: FakePlugin, tasks: FakeTasks) -> void:
	var sessions := FakeSessions.new()
	plugin._dock._chats = sessions
	tasks.data = {"chat_id": "task-chat"}
	tasks.showing = "t1"
	tasks.panel.revise_requested.emit("art/lamp.glb")
	_check(sessions.opened == ["task-chat"], "The owning task chat opens: %s" % [sessions.opened])
	_check(
		plugin._dock.resource_target == "res://art/lamp.glb",
		"The task's changed asset is attached: " + plugin._dock.resource_target
	)
	tasks.data = {}
	tasks.showing = "t2"
	tasks.panel.revise_requested.emit("scripts/door.gd")
	_check(sessions.current == "task-chat", "A plain task uses the current chat")
	_check(
		plugin._dock.resource_target == "res://scripts/door.gd",
		"The plain task's asset is attached"
	)


## A change kept without asking (`[agents] auto_accept`): no review opens, the card takes the
## quiet line with Undo, and the files are rescanned as after an Accept.
func _check_auto_accepted(chat: FakeChat, plugin: FakePlugin) -> void:
	plugin.calls.clear()
	plugin._file_review = {}
	chat.file_decision.emit({"transaction_id": "a1", "accepted": true, "changes": []})
	_check(plugin.calls.is_empty(), "A user's own decision is the plugin's to show")
	var decision := {
		"transaction_id": "a1",
		"accepted": true,
		"auto_accepted": true,
		"message": "Accepted automatically",
		"changes": [{"path": "game/door.gd", "change": "modified"}],
	}
	chat.file_decision.emit(decision)
	var card: FakeCard = plugin._dock.card
	_check(card.transaction_id == "a1", "The card knows its change, for Undo")
	_check(card.outcome == ["auto", "Accepted automatically"], "The card says it was kept")
	_check(
		plugin.calls == [["applied", "a1", PackedStringArray(["game/door.gd"])]],
		"The files are picked up, and no review opens"
	)
	_check(plugin._dock.revertible_asked == 1, "Undo's availability is asked for")
	plugin.calls.clear()
	chat.file_decision.emit(decision.merged({"task_id": "t9"}))
	_check(plugin.calls.is_empty(), "A task's change is its own card's")
	var noted := decision.merged({"notes": ["Note: no texture painted yet (art/door.kra)"]})
	_check(
		(
			FLOW.auto_text(noted)
			== "Accepted automatically\nNote: no texture painted yet (art/door.kra)"
		),
		"What the reviewer noted shows under the kept change's line"
	)
	_check(FLOW.auto_text(decision) == "Accepted automatically", "No notes, the line alone")

	var real: VBoxContainer = CARD.new("Make the door open")
	root.add_child(real)
	real.transaction_id = "a1"
	real.set_outcome("auto", "Accepted automatically")
	_check(real.state == "accepted", "Kept is accepted")
	var undo: Button = real.get("_revert")
	_check(undo.visible and undo.text == "Undo", "One action: Undo")
	var asked: Array[String] = []
	real.revert_requested.connect(func(id: String) -> void: asked.append(id))
	undo.pressed.emit()
	var question: Control = real.get("_line").asking()
	_check(
		question != null and question.get("text").text.begins_with("Undo “Make the door open”?"),
		"Undo asks first, in its own word"
	)
	question.get("action").pressed.emit()
	_check(asked == ["a1"], "Undo is the change's own revert")
	real.revert_finished(true)
	_check(real.state == "reverted", "And it reads Reverted after")
	real.set_outcome("success", "Change accepted")
	_check(undo.text == "Revert", "A change the user accepted keeps Revert")
	real.queue_free()


## Live scene edits Joinery said may be kept (auto_accept hint): the flow runs the editor's own
## Accept without opening a review, alone or after the files; Undo is the scene's undo step.
func _check_live_kept(chat: FakeChat, plugin: FakePlugin, flow: Node) -> void:
	var mug := Node3D.new()
	root.add_child(mug)
	mug.position = Vector3(0, 1, 0)  # the preview on screen
	plugin.mug = mug
	plugin._edits.root = mug
	flow.set("history_for", func(_root: Variant) -> UndoRedo: return plugin.history)
	var card: FakeCard = plugin._dock.card
	card.outcome = []

	# Live edits alone.
	plugin.calls.clear()
	plugin._file_review = {}
	plugin._edits.waiting = true
	flow.live_ready("Put the mug on the table")
	chat.turn_state.emit({"state": "in_review", "auto_accept": true})
	_check(
		plugin.calls == [["accept", true]],
		"The editor's own Accept runs, quietly: %s" % [plugin.calls]
	)
	_check(card.outcome == ["auto", "Accepted automatically"], "The card says it was kept")
	_check(card.undo_live.is_valid(), "With Undo for the live edits")
	_check(str(card.undo_live.call()).is_empty(), "Undo goes through")
	_check(mug.position == Vector3.ZERO, "Undo puts the scene back")
	_check(not str(card.undo_live.call()).is_empty(), "Only once: the history moved on")

	# Without the hint the review opens as before.
	plugin.calls.clear()
	plugin._edits.waiting = true
	flow.live_ready("Put the mug on the table")
	chat.turn_state.emit({"state": "in_review"})
	_check(plugin.calls == [["open", "Put the mug on the table"]], "No hint: the review opens")

	# Files and live edits: the files are accepted first, as the Accept button does.
	plugin.calls.clear()
	plugin._edits.waiting = true
	mug.position = Vector3(0, 1, 0)
	flow.live_ready("Put a new mug on the table")
	var preview := {"transaction_id": "f1", "summary": "Mug", "auto_accept": true}
	chat.file_preview.emit(preview)
	_check(chat.decided == [["f1", true, true]], "Its files are accepted: %s" % [chat.decided])
	_check(plugin._file_review.is_empty() and plugin.calls.is_empty(), "No review opens")
	chat.turn_state.emit({"state": "in_review", "auto_accept": true})
	_check(plugin.calls.is_empty(), "The live edits wait for their files")
	var decision := {
		"transaction_id": "f1",
		"accepted": true,
		"auto_accepted": true,
		"message": "Accepted automatically",
		"changes": [{"path": "art/mug.glb", "change": "created"}],
	}
	chat.file_decision.emit(decision)
	_check(plugin.calls[0] == ["accept", true], "Then the live edits are kept")
	_check(plugin.calls[1][0] == "applied", "And the files picked up")
	_check(card.transaction_id == "f1" and card.undo_live.is_valid(), "Undo covers both")

	# The preview went stale before its files were decided: the review opens instead.
	plugin.calls.clear()
	chat.decided.clear()
	plugin._edits.waiting = true
	plugin._edits.stale = true
	flow.live_ready("Put a new mug on the table")
	chat.file_preview.emit(preview.merged({"transaction_id": "f2"}, true))
	_check(chat.decided.is_empty(), "Nothing is accepted")
	_check(plugin._file_review.get("transaction_id") == "f2", "The review opens as usual")
	plugin._edits.stale = false
	plugin._file_review = {}

	# Or it is refused once the files are in: they go back and the scene review opens.
	plugin.calls.clear()
	plugin._edits.waiting = true
	plugin.refuse = true
	flow.live_ready("Put a new mug on the table")
	chat.file_preview.emit(preview.merged({"transaction_id": "f3"}, true))
	chat.file_decision.emit(decision.merged({"transaction_id": "f3"}, true))
	_check(chat.rolled_back == ["f3"], "The files go back")
	_check(plugin.calls.has(["open", "Put a new mug on the table"]), "The scene review opens")
	plugin.refuse = false

	# The real card: Undo for live edits alone, with no files to revert.
	var real: VBoxContainer = CARD.new("Put the mug on the table")
	root.add_child(real)
	var undone: Array[bool] = []
	real.undo_live = func() -> String:
		undone.append(true)
		return ""
	real.set_outcome("auto", "Accepted automatically")
	var undo: Button = real.get("_revert")
	_check(undo.visible and undo.text == "Undo", "Undo shows for live edits alone")
	var asked: Array[String] = []
	real.revert_requested.connect(func(id: String) -> void: asked.append(id))
	undo.pressed.emit()
	real.get("_line").asking().get("action").pressed.emit()
	_check(undone == [true] and asked.is_empty(), "Undo takes the live edits back, no file revert")
	_check(real.state == "reverted", "And it reads Reverted")
	real.queue_free()
	mug.queue_free()
	plugin.history.free()
