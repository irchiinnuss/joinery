extends SceneTree
## Journeyman sidebar states for the visual suite, light and dark, narrow and wide.
## Run with --path <project with addons/joinery> --script; captures go to
## JOINERY_CAPTURE_DIR as sidebar-<state>-<theme>-<width>.png. Each theme and width gets a
## fresh dock, and the request states start from a real submit.

## 340 is the narrowest the sidebar is docked at; 480 its usual width; 1000 a wide dock.
const WIDTHS: Array[int] = [340, 480, 1000]
## The width the accent and Reduce motion captures are taken at.
const NARROW := 480
const HEIGHT := 760
## Extra captures at the narrow width only: each accent, and Reduce motion on.
const ACCENTS: Array[String] = ["brass", "blue", "green", "violet"]
const REQUEST := "Make the door a little wider and darken the wood."
const BIBLE := """# Art Bible — Harbour Keeper

## 1. Vision
Calm, a little lonely, handmade. Never glossy or busy.

## 2. Pillars
**Worn**: every edge is chipped. **Hushed**: music only in safe rooms.

## 6. Visual style
- Overall look: stylised PBR, chunky bevels, soft rim light

## 7. Palette (checked)
Warm wood, sea blue accent, no pure black.

## 9. Materials and texel density (checked)
Roughness 0.4–0.95; metallic 0 or 1, only on metal named so.

## 10. 3D rules (checked)
Metres, +Y up; door 2.1 m; prop ≤ 3 000 triangles.

## 16. Audio
- Overall: soft synths, wooden foley

## 19. Never (hard bans)
- Neon, photo-real faces, lens flares
"""
## The look's palette roles, as the bridge sends them.
const PALETTE := [
	{"role": "Wood", "hex": "#8a5a3b", "use": "doors, piers, crates"},
	{"role": "Sea", "hex": "#2e86ab", "use": "water and the accent on interactables"},
	{"role": "Sand", "hex": "#e9d8a6", "use": "stone and paths"},
	{"role": "Shadow", "hex": "#2b2d42", "use": "shadow tint"},
	{"role": "Lamp", "hex": "#f2a541", "use": "lamp light only"},
]
const BRIEF := """# Harbour Keeper

## Pitch
Keep the harbour lights burning through one long winter night.

## Core loop
Walk the pier, refill the lamps, fix what the storm breaks.

## Online
None. One player.
"""
const TRAIL := preload("visual_trail.gd")
const FEEDBACK := preload("visual_feedback.gd")

var _checks: GDScript
var _theme: GDScript
var _motion: GDScript
var _todo: GDScript
var _cards: GDScript
var _failed := false
## The width being captured; below the dock's own minimum it is the shared (classic) column.
var _width := 0


func _initialize() -> void:
	_checks = load(get_script().resource_path.get_base_dir().path_join("ui_checks.gd"))
	_theme = load("res://addons/joinery/ui_theme.gd")
	_todo = load(get_script().resource_path.get_base_dir().path_join("visual_todo.gd"))
	_cards = load(get_script().resource_path.get_base_dir().path_join("visual_checks.gd"))
	# Windowed runs animate; captures must show end states.
	_motion = load("res://addons/joinery/ui_motion.gd")
	_motion.set_enabled(false)
	_theme.set_pref("theme", "match")
	_theme.set_pref("accent", "brass")
	_theme.set_pref("reduce_motion", "off")
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _frames(count: int = 3) -> void:
	for index: int in count:
		await process_frame


func _run() -> void:
	for light: bool in [false, true]:
		for width: int in WIDTHS:
			await _states(light, width)
	print("visual sidebar: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


func _build(light: bool) -> Array:
	var host := Control.new()
	host.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	host.theme = Theme.new()
	host.theme.set_color("base_color", "Editor", Color("f7f6f3") if light else Color("202123"))
	# Paint the editor ground the sidebar sits on, so captures match the dock.
	var ground := ColorRect.new()
	ground.color = Color("f7f6f3") if light else Color("202123")
	ground.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	ground.mouse_filter = Control.MOUSE_FILTER_IGNORE
	host.add_child(ground)
	root.add_child(host)
	var chat: Control = load("res://addons/joinery/journeyman_dock.gd").new()
	# 340 px is below the dock's own minimum: the narrower column it gets below the Inspector.
	if _width < NARROW:
		chat.min_em = chat.SHARED_MIN_EM
	host.add_child(chat)
	chat.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	# Stand in for the chat bridge, so a submit becomes a request in flight.
	chat.prompt_submitted.connect(func(_text: String, _targets: Array) -> void: pass)
	return [host, chat]


func _shot(state: String, light: bool, width: int, chat: Control) -> void:
	await _frames()
	# A TextEdit settles its height one frame later than everything else.
	await _frames(2)
	var screen := "sidebar-%s-%s-%d" % [state, "light" if light else "dark", width]
	_check(_checks.snapshot(screen, root, [chat]), "Capture " + screen)


func _thumbnail(before := false) -> String:
	DirAccess.make_dir_recursive_absolute(OS.get_cache_dir())
	var path := OS.get_cache_dir().path_join("joinery-visual-door%s.png" % int(before))
	var image := Image.create(320, 240, false, Image.FORMAT_RGBA8)
	image.fill(Color("3a3d42"))
	var wide := 80 if before else 100
	image.fill_rect(Rect2i(160 - wide / 2, 30, wide, 190), Color("8a5a33" if before else "6b4423"))
	image.fill_rect(Rect2i(160 + wide / 2 - 24, 120, 12, 12), Color("c9a14a"))
	_check(image.save_png(path) == OK, "Save the review thumbnail fixture")
	return path


## A stand-in for the editor's 3D viewport: a floor, a crate and a door frame against the sky.
func _shared_view() -> Dictionary:
	var image := Image.create(640, 360, false, Image.FORMAT_RGBA8)
	image.fill(Color("4b5d6e"))
	image.fill_rect(Rect2i(0, 230, 640, 130), Color("5a5246"))
	image.fill_rect(Rect2i(140, 150, 110, 100), Color("8a6a3c"))
	image.fill_rect(Rect2i(380, 70, 90, 170), Color("6b4423"))
	image.fill_rect(Rect2i(450, 150, 10, 10), Color("c9a14a"))
	var entry: Dictionary = load("res://addons/joinery/chat_attachments.gd").save(
		image, "3D view", "view"
	)
	return {"success": not entry.is_empty(), "entry": entry}


func _states(light: bool, width: int) -> void:
	root.size = Vector2i(width, HEIGHT)
	_width = width
	var built := _build(light)
	var host: Control = built[0]
	var chat: Control = built[1]
	await _frames()
	var header: Node = chat.get("_header")
	var footer: Node = chat.get("_footer")

	# Connection states before Journeyman is ready.
	chat.set_chat_agent("codex")
	chat.set_chat_state("connecting", "")
	_check(str(header.get("_name").text) == "Connecting…", "Connecting names nobody")
	await _shot("connecting", light, width, chat)
	chat.set_chat_agent("")
	chat.set_chat_state("error", "Journeyman isn't connected.")
	_check(chat.get("connection_state") == "none", "No agent reads as none")
	await _shot("no-agent", light, width, chat)

	chat.set_chat_agent("codex")
	chat.set_chat_state("connected", "Codex connected")
	(
		chat
		. set_model_options(
			[
				{"id": "fixture-sol", "name": "GPT-6.1 Sol", "efforts": ["low", "medium", "high"]},
				{"id": "fixture-luna", "name": "GPT-6 Luna", "efforts": ["low", "high"]},
			]
		)
	)
	_check(not (footer as CanvasItem).visible, "The footer is hidden while idle")
	_check(str(header.get("_name").text).is_empty(), "A healthy header shows no name")
	_check(not str(footer.call("text")).contains("Ready"), "The sidebar never says Ready")
	await _shot("empty", light, width, chat)
	# Something selected: the start names it and offers requests for its kind.
	var door := {"label": "Door", "kind": "Object", "node_type": "MeshInstance3D"}
	chat.get("_transcript").call("set_start_context", [door], "visual.tscn")
	await _shot("empty-selected", light, width, chat)
	chat.get("_transcript").call("set_start_context", [], "visual.tscn")
	await _shot("empty-scene", light, width, chat)

	chat.set_resource_target("res://art/props/door_with_long_descriptive_name.glb", "PackedScene")
	await _shot("chips", light, width, chat)

	# "Share my view": the viewport goes with the next message as a thumbnail.
	var composer: Control = chat.get("_composer")
	composer.set("view_provider", _shared_view)
	composer.call("share_view")
	await _shot("shared-view", light, width, chat)
	composer.get("attachments").call("clear")

	var prompt: TextEdit = chat.get("_prompt")
	prompt.text = "/"
	chat.call("_update_commands", "/")
	await _frames(4)
	await _shot("commands", light, width, chat)
	prompt.text = ""
	chat.call("_update_commands", "")

	# A real submit: the request shows at once in its sending state (optimistic).
	chat.call("_on_submit", REQUEST)
	var transcript: Node = chat.get("_transcript")
	var card: Control = transcript.call("current_card")
	_check(card != null and card.get("state") == "sending", "A submit shows a sending card")
	await _shot("sending", light, width, chat)

	chat.set_chat_busy(true)
	chat.show_execution({"name": "GPT-6.1 Sol", "mode": "fast", "effort": "low"})
	chat.set_chat_state("working", "Opening door.blend in Blender")
	chat.set_chat_state("working", "Widening the door")
	chat.set_chat_state("working", "Exporting the model…")
	# Fourteen seconds in, so the card's timer is showing.
	card.call("set_elapsed", 14)
	var timer: Label = card.get("_timer")
	_check(timer.visible and timer.text == "0:14", "A working card shows its timer")
	await _shot("working", light, width, chat)
	# Journeyman handed its change over: Joinery checks it, one quiet status line.
	chat.set_chat_state("working", "Checking the change…")
	await _shot("submitting", light, width, chat)
	# It passed: the reviewer agent reads it before the user sees it.
	chat.set_chat_state("working", "Reviewing the change…")
	await _shot("reviewing", light, width, chat)

	# Messages sent while Journeyman works wait at the end of the transcript.
	chat.call("_on_submit", "Then add a brass handle on the left side.")
	chat.call("_on_submit", "/feature add controller")
	var queue: Node = transcript.get("queue")
	_check(queue.call("texts").size() == 2, "Messages sent while working are queued")
	await _shot("queued", light, width, chat)
	# After a stopped turn the queue waits for the user.
	queue.call("pause")
	await _shot("queued-paused", light, width, chat)
	for index: int in 2:
		queue.call("remove", queue.call("first"))
	await _parallel(light, width, chat)
	await _playtest(light, width, chat)
	await _todo.shots(self, light, width, chat)
	await _cards.match_shots(self, light, width, chat)
	await _cards.check_cards(self, light, width, chat)
	await _cards.design(self, light, width, chat)
	await _cards.tidy(self, light, width, chat)
	await _cards.brief_and_cut(self, light, width, chat)
	await _cards.sound_pass(self, light, width, chat)

	chat.append_agent_text("I widened **Door** by 20% in Blender and darkened the wood.", true)
	chat.finish_agent_response(true)
	chat.set_chat_busy(false)
	var still := _thumbnail()
	# A bigger change (several assets) offers Review on the card; a small one Accept.
	(
		chat
		. show_file_review(
			"Widen the door and add a creak",
			"",
			[
				{"path": "art/props/door.glb", "media": "image", "after": still},
				{"path": "audio/sfx/door_creak.wav", "media": "audio", "after": still},
			],
			[
				{"path": "art/props/door.glb", "change": "modified"},
				{"path": "audio/sfx/door_creak.wav", "change": "created"},
			],
		)
	)
	await _shot("review-waiting-big", light, width, chat)
	await TRAIL.preview_note(self, light, width, chat)
	(
		chat
		. show_file_review(
			"Widen the door",
			"~ art/props/door.blend\n~ art/props/door.glb",
			[
				{
					"path": "art/props/door.glb",
					"media": "image",
					"before": _thumbnail(true),
					"after": still,
				}
			],
		)
	)
	_check(
		str(footer.call("text")).is_empty(), "The card's own row offers the review, not the footer"
	)
	await _shot("review-waiting", light, width, chat)
	await FEEDBACK.handoff_focus(self, light, width, chat)

	chat.call("_on_accept")
	chat.hide_edit_review("Change accepted", "success")
	chat.show_timing({"outcome": "done", "total_ms": 72000, "first_response_ms": 250})
	await _cards.accepted_shots(self, light, width, chat)

	chat.show_agent_message("The **Door** is 20% wider and the `Wood` material is darker.")
	await _shot("conversation", light, width, chat)

	# Joinery's own lines: a fresh session from a summary, and a change that didn't pass.
	(
		chat
		. call(
			"_on_notice",
			"New session · summary carried over",
			"divider",
		)
	)
	await _shot("compacted", light, width, chat)
	(
		chat
		. call(
			"_on_notice",
			(
				"Change not applied · scenes/room.tscn uses art/models/lamp.glb, which isn't "
				+ "in the project or in this change\nScenes/room.tscn uses art/models/lamp.glb, "
				+ "which isn't in the project or in this change. Nothing was changed."
			),
			"error",
		)
	)
	await _shot("check-failed", light, width, chat)

	# A request that never reached Journeyman says so in place, with Retry.
	chat.call("_on_submit", "Now add a brass handle on the left side.")
	card = transcript.call("current_card")
	if card != null:
		card.call("set_failed", "Lost connection to Codex.")
	await _shot("not-sent", light, width, chat)

	chat.set_chat_state("error", "Lost connection to Codex.")
	_check((header.get("_banner") as CanvasItem).visible, "A lost connection shows the banner")
	await _shot("error", light, width, chat)
	chat.set_chat_state("connected", "Codex connected")
	host.queue_free()
	await _frames(2)
	await _images(light, width)
	await _changes(light, width)
	await _saved_chats(light, width)
	await _variants(light, width)
	await TRAIL.finished_long(self, light, width)
	built = _build(light)
	host = built[0]
	chat = built[1]
	await _frames()
	chat.set_chat_state("connected", "Codex connected")

	if width == NARROW:
		for accent: String in ACCENTS:
			_check(_theme.set_pref("accent", accent) == OK, "Save accent " + accent)
			await _frames(2)
			await _shot("accent-" + accent, light, width, chat)
		_theme.set_pref("accent", "brass")

	var settings: Node = chat.get("_settings")
	settings.call("set_open", true)
	await _shot("settings", light, width, chat)
	settings.call("_ask_compact", true)
	await _frames()
	(settings as ScrollContainer).ensure_control_visible(settings.get("_compact_confirm"))
	await _shot("settings-compact", light, width, chat)
	settings.call("_ask_compact", false)
	# Older versions: a smaller choice says what it removes; Custom asks for two numbers.
	var saved := {"keep": 50, "max_mb": 2048, "preset": "keep-50", "label": "Last 50 changes"}
	settings.set("_policy", saved)
	(settings.get("_policy_picker") as OptionButton).select(2)
	settings.set("_pending_policy", {"keep": 1, "max_mb": 1024})
	settings.call("_policy_checked", {"pruned": 3, "freed_bytes": 120_000_000})
	await _frames()
	(settings as ScrollContainer).scroll_vertical = 0
	await _shot("settings-policy", light, width, chat)
	(settings.get("_policy_picker") as OptionButton).select(3)
	settings.call("_choose_policy", 3)
	await _frames()
	(settings as ScrollContainer).scroll_vertical = 0
	await _shot("settings-policy-custom", light, width, chat)
	settings.call("_close_policy")
	# Notifications: desktop notifications on, "Only when you're needed" off (the defaults).
	var notify: Node = settings.find_child("NotificationsGroup", true, false)
	_check(notify != null, "Settings shows Notifications")
	if notify != null:
		(settings as ScrollContainer).ensure_control_visible(notify as Control)
		await _shot("settings-notify", light, width, chat)
		(settings as ScrollContainer).scroll_vertical = 0
	# Under Advanced: the Reviewer agent and Complex models in Blender.
	settings.find_child("Advanced", true, false).call("set_open", true)
	var models: Node = settings.find_child("ComplexModelsSetting", true, false)
	_check(models != null, "Settings shows Complex models in Blender")
	if models != null:
		models.call("apply_status", {"complex_models": "blender", "blender": true})
	await _frames()
	(settings as ScrollContainer).ensure_control_visible(models as Control)
	await _shot("settings-models", light, width, chat)
	settings.find_child("Advanced", true, false).call("set_open", false)
	(settings as ScrollContainer).scroll_vertical = 0
	if width == NARROW:
		_theme.set_pref("reduce_motion", "on")
		await _shot("reduce-motion", light, width, chat)
		_theme.set_pref("reduce_motion", "off")
		_motion.set_enabled(false)
	settings.call("set_open", false)

	host.queue_free()
	await _frames(2)


## Images with a message: the shared view, a pasted screenshot and a chosen file in the
## composer, then on the sent request's card.
## Agents working alongside Journeyman: a card per task, the header's count, Run alongside in
## the composer, and Stop asking whether to stop the tasks too.
func _parallel(light: bool, width: int, chat: Control) -> void:
	var tasks: Node = chat.get("_tasks")
	var backend: Node = load("res://addons/joinery/chat_bridge.gd").new()
	backend.set("parallel", 4)
	tasks.set("bridge", backend)
	# A task just started: its card names the provider until its first step.
	var starting := {"kind": "task", "task_id": "t0", "title": "Make a side table"}
	starting["state"] = "working"
	starting["step"] = "Starting Codex CLI…"
	tasks.call("on_event", starting)
	await _shot("parallel-starting", light, width, chat)
	tasks.call("_remove", "t0")
	var lamp := {"kind": "task", "task_id": "t1", "title": "Make a desk lamp", "state": "working"}
	lamp["apps"] = ["blender"]
	tasks.call("on_event", lamp)
	tasks.call(
		"on_event",
		{"kind": "progress", "task_id": "t1", "text": "Bevelling the lamp shade in Blender"}
	)
	tasks.call("card", "t1").call("set_elapsed", 38)
	var rug := {"kind": "task", "task_id": "t2", "title": "Paint a rug texture", "state": "working"}
	rug["apps"] = ["krita"]
	tasks.call("on_event", rug)
	rug["state"] = "in_review"
	rug["transaction_id"] = "fixture"
	tasks.call("on_event", rug)
	var prompt: TextEdit = chat.get("_prompt")
	prompt.text = "Add a small side table"
	prompt.text_changed.emit()
	var header: Node = chat.get("_header")
	_check(header.call("agents_text") == "2 agents working", "The header counts the agents")
	var alongside: Button = chat.get("_composer").get("alongside_button")
	_check(alongside.visible, "Run alongside is offered while Journeyman works")
	await _shot("parallel", light, width, chat)
	chat.call("_request_cancel")
	await _shot("parallel-stop", light, width, chat)
	prompt.text = ""
	tasks.call("_drop_offer")
	await _debugging(light, width, chat, tasks, backend)
	for id: String in ["t1", "t2"]:
		tasks.call("_remove", id)
	tasks.set("bridge", null)
	backend.free()
	var composer: Node = chat.get("_composer")
	composer.get("stop").disabled = false


## Debugging: without the editor's Errors panel, a new error's one quiet offer in the chat;
## then fixes running on their own, which leave the conversation clear (their rows are in the
## Errors panel, visual_errors.gd).
func _debugging(light: bool, width: int, chat: Control, tasks: Node, backend: Node) -> void:
	for id: String in ["t1", "t2"]:
		tasks.call("_remove", id)
	backend.set("_connected", true)
	var watcher: Node = tasks.find_child("Debugging", false, false)
	var error := "SCRIPT" + " ERROR: Invalid call. Nonexistent function 'jump' in base 'Player'."
	watcher.call("take_output", error + "\n   at: _physics_process (res://player.gd:42)\n")
	var jump := _error_row("g1", "player.gd:42 — Nonexistent function 'jump'", error)
	jump["count"] = 3
	var score := _error_row("g2", 'hud.gd:7 — Node not found: "Score"', "Node not found")
	watcher.call("on_errors", {"kind": "errors", "mode": "ask", "groups": [jump, score]})
	watcher.call(
		"on_errors", {"kind": "errors", "mode": "ask", "groups": [jump, score], "offer": jump}
	)
	await _shot("debugging", light, width, chat)
	watcher.call("_drop_offer")
	# Automatic: one fix works on two errors; an editor message never reached an agent.
	jump.merge({"status": "fixing", "task_id": "c1"}, true)
	score.merge({"status": "fixing", "task_id": "c1"}, true)
	var window := _error_row("g3", "window.cpp:2138 — !is_inside_tree()", "", "editor")
	var health := _error_row("g4", "enemy.gd:18 — Invalid get index 'health'", "", "fixed")
	var gpu := _error_row("g5", "lamp.gdshader:3 — Shader compilation failed", "", "explained")
	gpu["cause"] = "The GPU driver rejects this shader; nothing in the project causes it."
	var groups := [jump, score, window, health, gpu]
	var fix := {"kind": "task", "task_id": "c1", "console": true, "state": "working"}
	fix.merge({"step": "Reading the error…", "elapsed_s": 21})
	tasks.call("on_event", fix)
	watcher.call("on_errors", {"kind": "errors", "mode": "auto", "groups": groups})
	_check(tasks.call("card", "c1") == null, "A console fix has no card of its own")
	_check(not chat.is_ancestor_of(tasks.get("errors_card")), "The errors list is not in the chat")
	await _shot("errors-auto", light, width, chat)
	watcher.call("on_errors", {"kind": "errors", "mode": "ask", "groups": []})
	tasks.call("on_event", fix.merged({"state": "failed"}, true))
	backend.set("_connected", false)


func _error_row(id: String, title: String, message := "", status := "open") -> Dictionary:
	var words := message if not message.is_empty() else title
	return {"id": id, "kind": "error", "message": words, "title": title, "status": status}


## The playtester: its card while the bot plays, then the findings with one opened.
func _playtest(light: bool, width: int, chat: Control) -> void:
	var tasks: Node = chat.get("_tasks")
	var fixture: GDScript = load(get_script().resource_path.get_base_dir() + "/playtest_fixture.gd")
	var event := {"kind": "playtest", "playtest_id": "pt", "state": "playing", "seconds": 120}
	event["elapsed"] = 42.0
	tasks.call("on_playtest", event)
	await _shot("playtest", light, width, chat)
	event["state"] = "done"
	event["report"] = fixture.call("report", _thumbnail())
	tasks.call("on_playtest", event)
	var card: Control = tasks.get("playtest")
	var first: Control = (card.call("item_rows") as Array)[0]
	(first.find_children("", "Button", true, false)[0] as Button).button_pressed = true
	await _shot("playtest-report", light, width, chat)
	card.free()
	# The last five runs' heat on the same map, time spent on too.
	tasks.set("playtest", null)
	event["report"]["heatmap"] = fixture.call("heat")
	tasks.call("on_playtest", event)
	card = tasks.get("playtest")
	card.call("show_layer", "time", true)
	await _shot("playtest-heat", light, width, chat)
	card.free()
	tasks.set("playtest", null)
	var yard := {"kind": "playtest", "playtest_id": "yard", "state": "done", "seconds": 180}
	yard["report"] = fixture.call("yard", OS.get_cache_dir().path_join("joinery-visual-yard.png"))
	tasks.call("on_playtest", yard)
	await _shot("playtest-yard", light, width, chat)
	# The cards' own scroll at its end: the whole map.
	(chat.find_child("TaskScroll", true, false) as ScrollContainer).scroll_vertical = 100000
	await _shot("playtest-yard-map", light, width, chat)
	(tasks.get("playtest") as Node).free()
	tasks.set("playtest", null)
	tasks.hide()


## A request tried three ways: the strip while the ways work (one waiting for an agent), then
## side by side with Use this, Mix and Discard all, then the line once one is kept.
func _variants(light: bool, width: int) -> void:
	var built := _build(light)
	var host: Control = built[0]
	var chat: Control = built[1]
	await _frames()
	chat.set_chat_agent("codex")
	chat.set_chat_state("connected", "Codex connected")
	chat.call("_on_submit", "/variants 3 A wooden door for the cabin")
	var tasks: Node = chat.get("_tasks")
	var notes := ["chunky and worn", "slim and clean", "ornate and detailed"]
	var group := {"kind": "variants", "group_id": "g", "title": "A wooden door", "ways": []}
	group["state"] = "working"
	var variants: Node = tasks.get("variants")
	for index: int in 3:
		var way := {"task_id": "v%d" % index, "variant": index + 1, "direction": notes[index]}
		way["state"] = "queued" if index == 2 else "working"
		group["ways"].append(way)
	variants.call("on_group", group)
	var steps := ["Bevelling the frame in Blender", "Starting Codex CLI…"]
	for index: int in 2:
		var event := {"kind": "task", "task_id": "v%d" % index, "variant_group": "g"}
		event.merge({"state": "working", "step": steps[index]})
		tasks.call("on_event", event)
	await _shot("variants-working", light, width, chat)
	var shapes := [
		[70, 180, Color("5a3a22")], [40, 200, Color("8a6a4a")], [60, 190, Color("6b4423")]
	]
	for index: int in 3:
		var image := Image.create(320, 240, false, Image.FORMAT_RGBA8)
		image.fill(Color("3a3d42"))
		var shape: Array = shapes[index]
		var door := Rect2i(160 - int(shape[0]), 30, int(shape[0]) * 2, int(shape[1]))
		image.fill_rect(door, shape[2])
		if index == 2:
			image.fill_rect(door.grow(-14), Color("7d5230"))
		var path := OS.get_cache_dir().path_join("joinery-visual-way-%d.png" % index)
		image.save_png(path)
		group["ways"][index]["state"] = "in_review"
		group["ways"][index]["transaction_id"] = "w%d" % index
		var preview := {
			"kind": "file_preview", "task_id": "v%d" % index, "transaction_id": "w%d" % index
		}
		preview["media"] = [{"path": "art/props/door.glb", "media": "image", "after": path}]
		preview["facts"] = [["door 40% wider", "door 20% narrower", "carved panels"][index]]
		preview["changes"] = [{"path": "art/props/door.glb", "change": "modified"}]
		tasks.call("on_event", preview)
	variants.call("on_group", group)
	await _shot("variants", light, width, chat)
	group["state"] = "picked"
	group["picked"] = "v1"
	variants.call("on_group", group)
	await _shot("variants-picked", light, width, chat)
	host.queue_free()
	await _frames(2)


func _images(light: bool, width: int) -> void:
	var built := _build(light)
	var host: Control = built[0]
	var chat: Control = built[1]
	await _frames()
	chat.set_chat_agent("codex")
	chat.set_chat_state("connected", "Codex connected")
	var composer: Control = chat.get("_composer")
	composer.set("view_provider", _shared_view)
	composer.call("share_view")
	var screenshot := Image.create(480, 300, false, Image.FORMAT_RGBA8)
	screenshot.fill(Color("2b2d30"))
	screenshot.fill_rect(Rect2i(40, 40, 400, 220), Color("6cc38a"))
	composer.get("prompt").call("paste_clipboard", "", screenshot)
	composer.call("attach_files", PackedStringArray([_thumbnail()]))
	var prompt: TextEdit = chat.get("_prompt")
	prompt.text = "Match the door to my sketch and keep this lighting."
	await _shot("attachments", light, width, chat)
	prompt.text_submitted.emit(prompt.text)
	chat.set_chat_busy(true)
	chat.set_chat_state("working", "Looking at your view")
	await _shot("image-sent", light, width, chat)

	# The context ring in the header, and its hover card as the tooltip shows it.
	chat.append_agent_text("The door now matches your sketch.", true)
	chat.finish_agent_response(true)
	chat.set_chat_busy(false)
	var meter: Control = chat.get("_header").get("usage")
	(
		meter
		. call(
			"show_usage",
			{
				"model_name": "GPT-6.1 Sol",
				"context_used": 61_400,
				"context_window": 272_000,
				"input_tokens": 182_000,
				"output_tokens": 6_300,
				"cached_tokens": 140_000,
			}
		)
	)
	await _frames()
	var card := PanelContainer.new()
	card.theme_type_variation = "JoineryHoverCard"
	card.theme = chat.theme
	card.add_child(meter.call("card"))
	host.add_child(card)
	await _frames()
	card.size = card.get_combined_minimum_size()
	var corner := meter.get_global_rect()
	card.global_position = Vector2(
		maxf(8.0, corner.end.x - card.get_combined_minimum_size().x), corner.end.y + 4.0
	)
	await _shot("usage", light, width, chat)
	await FEEDBACK.usage_segmented(self, light, width, chat, host)
	card.queue_free()
	meter.call("show_usage", {})
	await _frames()
	await _shot("usage-unreported", light, width, chat)
	host.queue_free()
	await _frames(2)


## Change history and the sidebar's offers: a feature plan, the art gate, "Too old to
## revert", "Reverting…", a discard, the app readiness line, an offer and the caption.
func _changes(light: bool, width: int) -> void:
	var built := _build(light)
	var host: Control = built[0]
	var chat: Control = built[1]
	await _frames()
	chat.set_chat_agent("codex")
	chat.set_chat_state("connected", "Codex connected")
	(
		chat
		. call(
			"_on_readiness",
			{
				"tools":
				[
					{
						"name": "Blender",
						"status": "needs_docker",
						"summary": "Blender runs offline in Docker.",
						"action": {"id": "start_docker", "label": "Start Docker"},
					}
				]
			}
		)
	)
	(
		chat
		. get("_suggestions")
		. call(
			"take",
			[
				{
					"text": "The brief says online play, but online play is not added.",
					"command": "/feature add online-play",
				}
			]
		)
	)
	(
		chat
		. call(
			"_on_feature_planned",
			{
				"action": "add",
				"feature": "controller",
				"changes":
				[
					"features/controller/bindings.gd",
					"features/controller/controller.gd",
					"features/controller/controls_page.gd",
					"joinery.toml",
					"project.godot",
					"tests/features/controller/controller_test.gd",
				],
				"config_edits":
				[
					{"section": "autoload", "key": "Controller", "before": null, "after": "x"},
					{"section": "input", "key": "move_left", "before": "a", "after": "b"},
					{"section": "input", "key": "move_right", "before": "a", "after": "b"},
				],
				"notes": [],
				"conflicts": [],
			}
		)
	)
	await _shot("feature-plan", light, width, chat)

	var transcript: Node = chat.get("_transcript")
	# An old accepted change, a revert on its way, and a discard.
	for item: Array in [["Darken the floor", "tx-old"], ["Widen the door", "tx-new"]]:
		chat.call("_on_submit", item[0])
		chat.set_chat_busy(true)
		chat.show_file_review(item[0], "", [], [], item[1])
		chat.set_chat_busy(false)
		chat.call("_on_accept")
		chat.hide_edit_review("Change accepted", "success")
	chat.call("_on_revertible", {"tx-old": false, "tx-new": true})
	var newest: Control = transcript.call("current_card")
	_check(newest.get("_revert").visible, "A recent change offers Revert")
	newest.get("_revert").pressed.emit()
	# Revert asks first, in place under the line.
	await _shot("revert-ask", light, width, chat)
	newest.get("_line").asking().get("action").pressed.emit()
	chat.call("_on_submit", "Add a creak to the door")
	chat.set_chat_busy(true)
	chat.show_file_review("Add a creak", "", [], [], "tx-creak")
	chat.set_chat_busy(false)
	chat.call("_on_reject")
	chat.hide_edit_review("Change rejected. Original restored.", "rejected")
	await _shot("history", light, width, chat)

	chat.call("_on_submit", "Make the door look older")
	chat.set_chat_busy(true)
	chat.set_chat_state("working", "Opening door.blend in Blender")
	var sketch := "art/reference/door_sketch.png"
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://art/reference"))
	DirAccess.copy_absolute(_thumbnail(), ProjectSettings.globalize_path("res://" + sketch))
	var look := {
		"palette": PALETTE,
		"references": [{"reference": "my door sketch", "kind": "sketch", "file": sketch}],
	}
	chat.call("_on_art_gate", {"needs_art_approval": true, "look": look})
	chat.set_chat_busy(false)
	await _shot("art-gate", light, width, chat)
	chat.show_status("")
	await _documents(light, width, chat)
	host.queue_free()
	await _frames(2)


## The look at every width: the moodboard (palette, references, feel, Never, Sound), further
## down with the checked rules open, a reference opened full width, a look still mostly open,
## an approved one, the skeleton while the bridge reads it; and the game brief on the same page.
func _documents(light: bool, width: int, chat: Control) -> void:
	var dialogs: GDScript = load("res://addons/joinery/art_review_dialog.gd")
	var pages: GDScript = load("res://addons/joinery/art_page.gd")
	var picture := _thumbnail()
	var reference := "art/reference/door_sketch.png"
	DirAccess.make_dir_recursive_absolute(ProjectSettings.globalize_path("res://art/reference"))
	DirAccess.copy_absolute(picture, ProjectSettings.globalize_path("res://" + reference))
	var event := {
		"text": BIBLE,
		"sha256": "harbour",
		"approved": false,
		"version": 2,
		"palette": PALETTE,
		"references":
		[
			{
				"id": "R1",
				"reference": "my door sketch",
				"kind": "sketch",
				"take": "the brass handle",
				"avoid": "the heavy frame",
				"file": reference,
			},
			{
				"id": "R2",
				"reference": "Hob",
				"kind": "game",
				"take": "chunky silhouettes",
				"avoid": "its saturated greens",
				"file": "",
			},
			{
				"id": "R3",
				"reference": "Harbour at dusk",
				"kind": "place",
				"take": "lamp light on wet stone",
				"avoid": "the fog",
				"file": "",
			},
		],
		"gaps": [{"section": "audio", "heading": "Audio", "required": false}],
		"suggestions": ["When adding sound: the audio section is open. Ask about it."],
	}
	var page: Control = pages.attach(chat)
	_check(page != null, "The look opens as a sidebar page")
	pages.present(chat, event, func() -> void: pass)
	await _shot("art-direction", light, width, chat)
	# Further down, with the checked rules open.
	var scroll := page.find_children("*", "ScrollContainer", true, false)[0] as ScrollContainer
	page.find_child("Technical", true, false).call("set_open", true)
	await _frames(2)
	scroll.scroll_vertical = int(page.find_child("Feel", true, false).position.y)
	await _shot("art-board", light, width, chat)
	# A reference opened full width.
	(
		page
		. call(
			"_expand",
			{
				"title": "my door sketch",
				"image": "res://" + reference,
				"take": "the brass handle",
				"not": "the heavy frame",
			}
		)
	)
	await _shot("art-reference", light, width, chat)
	page.call("set_open", false)
	var open := {
		"text": BIBLE.get_slice("## 6.", 0) + "## 19. Never\n- Neon\n",
		"version": 2,
		"gaps": [{"section": "palette", "heading": "Palette", "required": true}],
	}
	pages.present(chat, open, func() -> void: pass)
	await _shot("art-direction-open", light, width, chat)
	page.call("set_open", false)
	var approved := event.duplicate(true)
	approved["approved"] = true
	approved["approved_on"] = "2026-11-12"
	pages.present(chat, approved, func() -> void: pass)
	await _shot("art-approved", light, width, chat)
	page.call("set_open", false)
	page.call("open_waiting")
	page.call("_skeleton_in")
	await _shot("art-loading", light, width, chat)
	page.call("set_open", false)
	await _frames(2)
	# The game brief on the same page.
	dialogs.show_document(chat, "Game brief", BRIEF, "Change the game brief: ")
	await _shot("brief", light, width, chat)
	page.call("set_open", false)
	await _frames(2)


## A saved chat, written as the chat host writes it ([param seconds_ago]: its last turn).
func _save_chat(chat_id: String, meta: Dictionary, entries: Array, seconds_ago: int) -> void:
	var folder := ProjectSettings.globalize_path("res://.joinery/chats")
	DirAccess.make_dir_recursive_absolute(folder)
	var updated := Time.get_datetime_string_from_unix_time(
		int(Time.get_unix_time_from_system()) - seconds_ago
	)
	var lines := PackedStringArray(
		[JSON.stringify(meta.merged({"type": "chat", "id": chat_id, "updated": updated}))]
	)
	for entry: Dictionary in entries:
		lines.append(JSON.stringify(entry))
	var file := FileAccess.open(folder.path_join(chat_id + ".jsonl"), FileAccess.WRITE)
	file.store_string("\n".join(lines) + "\n")
	file.close()


## Saved chats: the latest one back after the editor reopened, the Chats list (and renaming a
## chat in it), and an older chat open read-only with Continue.
func _saved_chats(light: bool, width: int) -> void:
	var accepted := "a".repeat(32)
	var reverted := "b".repeat(32)
	_save_chat(
		"20261110-090000-aaaaaa",
		{"title": REQUEST, "provider": "codex", "handle": "thread-1"},
		[
			{"type": "user", "text": REQUEST},
			{"type": "step", "text": "Opening door.blend in Blender"},
			{"type": "step", "text": "Exporting the model…"},
			{
				"type": "agent",
				"text": "I widened **Door** by 20% in Blender and darkened the wood."
			},
			{"type": "change", "transaction_id": accepted, "state": "accepted"},
			{"type": "turn", "outcome": "done", "total_ms": 72000},
			{"type": "user", "text": "Then add a brass handle on the left side."},
			{"type": "agent", "text": "The handle is on the left, in brass."},
			{"type": "change", "transaction_id": reverted, "state": "accepted"},
			{"type": "turn", "outcome": "done", "total_ms": 41000},
		],
		7200
	)
	_save_chat(
		"20261107-090000-bbbbbb",
		{"title": "Make the harbour lamps flicker in the wind", "provider": "claude"},
		[
			{"type": "user", "text": "Make the harbour lamps flicker in the wind"},
			{"type": "agent", "text": "The lamps flicker now, faster when the wind rises."},
			{"type": "change", "transaction_id": "c".repeat(32), "state": "accepted"},
			{"type": "turn", "outcome": "done", "total_ms": 38000},
		],
		3 * 86400
	)
	_save_chat(
		"20261101-090000-cccccc",
		{"title": "Rope coils for the pier", "provider": "gemini"},
		[{"type": "user", "text": "Rope coils for the pier"}],
		9 * 86400
	)
	var built := _build(light)
	var host: Control = built[0]
	var chat: Control = built[1]
	await _frames()
	chat.set_chat_agent("codex")
	chat.set_chat_state("connected", "Codex connected")
	var sessions: Node = chat.get("_chats")
	# Nothing runs in the background; the states come from here.
	sessions.set("runner", func(_args: PackedStringArray, _done: Callable) -> void: pass)
	sessions.call("restore_latest")
	(
		sessions
		. call(
			"show_states",
			{
				"transactions":
				[
					{"id": accepted, "state": "accepted", "revertible": true},
					{"id": reverted, "state": "reverted", "revertible": false},
				]
			}
		)
	)
	_check(sessions.call("current_id") == "20261110-090000-aaaaaa", "The latest chat is back")
	await _shot("chat-restored", light, width, chat)
	var chats: GDScript = load(
		get_script().resource_path.get_base_dir().path_join("visual_chats.gd")
	)
	var header: Rect2 = chats.header_rect(chat)
	sessions.call("open_list")
	var page: Node = sessions.get("page")
	page.call("row_for", "20261110-090000-aaaaaa").call("set_pointed", true)  # Open, pointed at.
	await _shot("chats", light, width, chat)
	await chats.aligned(self, chat, header)
	var row: Node = page.call("row_for", "20261107-090000-bbbbbb")
	row.call("begin_rename")
	await _shot("chats-rename", light, width, chat)
	row.get("_field").call("hide")
	row.get("title").call("show")
	sessions.call("open_chat", "20261107-090000-bbbbbb")
	sessions.call("show_states", {"transactions": []})
	_check(sessions.get("viewing"), "An older chat opens read-only")
	await _shot("chat-earlier", light, width, chat)
	var rewind: GDScript = load(
		get_script().resource_path.get_base_dir().path_join("visual_rewind.gd")
	)
	await rewind.shots(self, light, width, chat)
	await chats.grouped(self, light, width, chat)
	await chats.working(self, light, width, chat)
	host.queue_free()
	await _frames(2)
	var folder := ProjectSettings.globalize_path("res://.joinery/chats")
	for file_name: String in DirAccess.get_files_at(folder):
		DirAccess.remove_absolute(folder.path_join(file_name))
