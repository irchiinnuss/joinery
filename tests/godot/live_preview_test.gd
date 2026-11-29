extends SceneTree
## An asset as it is made (ADR 0096): the host's "asset_progress" frames join the running
## call's line on the request's card. The newest frame shows on the live line with its step and
## a filmstrip of every frame; pressing a frame shows it; with Reduce motion the frames swap
## without a crossfade; the card stays within a narrow sidebar; everything is named for screen
## readers. Once the call ends the preview rests on its last frame, and when the next call
## starts it leaves the live line (the opened record keeps it). The Review panel's "How it was
## made" replays an item's frames.
## With JOINERY_ASSET_CAPTURE (a path prefix) it also saves <prefix>-live.png and
## <prefix>-review.png (a windowed run, JOINERY_BACKGROUND=1).

const LIVE := preload("res://addons/joinery/sidebar_live_preview.gd")
const MADE := preload("res://addons/joinery/review_made.gd")
const PANEL := preload("res://addons/joinery/review_panel.gd")
const UI_THEME := preload("res://addons/joinery/ui_theme.gd")
## Sidebar widths: the usual and a narrow one.
const WIDE := 480
const NARROW := 300
const STEPS := ["Opening the document", "Bevel the handle", "Add the rim", "Join the handle"]

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


## A frame on disk, as the relay leaves it in the session folder: a mug-ish shape that grows,
## or with JOINERY_LIVE_FRAMES (a folder of real frames, c1-0000.png …) a real Blender frame.
func _frame(index: int) -> String:
	var real := OS.get_environment("JOINERY_LIVE_FRAMES").path_join("c1-%04d.png" % index)
	if not OS.get_environment("JOINERY_LIVE_FRAMES").is_empty() and FileAccess.file_exists(real):
		return real
	var folder := OS.get_user_data_dir().path_join("live_preview_frames")
	DirAccess.make_dir_recursive_absolute(folder)
	var image := Image.create(96, 96, false, Image.FORMAT_RGBA8)
	image.fill(Color(0, 0, 0, 0))
	var body := Rect2i(28, 30 - index * 2, 34, 40 + index * 4)
	image.fill_rect(body, Color(0.82, 0.55, 0.32))
	if index >= 2:
		image.fill_rect(Rect2i(24, 26 - index * 2, 42, 5), Color(0.9, 0.7, 0.45))
	if index >= 3:
		image.fill_rect(Rect2i(62, 42, 12, 18), Color(0.75, 0.5, 0.3))
	var path := folder.path_join("call1-%04d.png" % index)
	image.save_png(path)
	return path


func _event(index: int) -> Dictionary:
	return {
		"kind": "asset_progress",
		"call": "call1",
		"tool": "blender",
		"app": "Blender",
		"step": STEPS[index],
		"index": index,
		"image": _frame(index),
		"source": "art/sources/mug.blend",
		"transaction_id": "tx1",
	}


func _theme() -> void:
	var theme := OS.get_environment("JOINERY_PARTS_THEME")
	if theme.is_empty():
		return
	var config := OS.get_user_data_dir().path_join("live-preview-test-ui.cfg")
	var file := ConfigFile.new()
	file.set_value("appearance", "theme", theme)
	file.save(config)
	Engine.set_meta("joinery_ui_config", config)


func _capture(state: String) -> void:
	var prefix := OS.get_environment("JOINERY_ASSET_CAPTURE")
	if prefix.is_empty() or DisplayServer.get_name() == "headless":
		return
	for _i: int in 4:
		await process_frame
	root.get_texture().get_image().save_png("%s-%s.png" % [prefix, state])


func _run() -> void:
	_theme()
	# Reduce motion: frames swap at once, never a crossfade.
	load("res://addons/joinery/ui_motion.gd").call("set_enabled", false)
	var chat: Control = load("res://addons/joinery/journeyman_dock.gd").new()
	root.size = Vector2i(WIDE, 900)
	root.add_child(chat)
	chat.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	await process_frame
	chat.connect("prompt_submitted", func(_text: String, _targets: Array) -> void: pass)
	chat.set_chat_state("connected", "")
	chat.call("_on_submit", "Model a mug with a handle")
	chat.set_chat_busy(true)
	chat.call("_on_sent")
	var card: Control = chat.get("_transcript").call("current_card")
	var trail: Node = card.get("_steps")

	chat.add_trail({"id": "b", "text": "Modelling the mug in Blender"})
	# How wide the card is in a narrow sidebar before any frame: frames never widen it.
	root.size = Vector2i(NARROW, 900)
	await process_frame
	await process_frame
	var narrow_card := card.size.x
	root.size = Vector2i(WIDE, 900)
	await process_frame
	for index: int in 3:
		chat.add_trail(_event(index))
		await process_frame
	var preview: LIVE = trail.call("live_preview")
	_check(preview != null, "The asset shows on the live line while its call runs")
	if preview == null:
		_finish()
		return
	_check(preview.frame_count() == 3, "Every frame joins: %d" % preview.frame_count())
	_check(preview.shown_step() == "Add the rim", "The newest shows: " + preview.shown_step())
	_check(preview.caption() == "Add the rim…", "Its step, still going: " + preview.caption())
	_check(preview.is_live(), "Live while the call runs")
	var frame := preview.get_node("Frame") as Control
	_check(
		frame.accessibility_name == "Preview live from Blender: Add the rim",
		"Named for screen readers: " + frame.accessibility_name
	)
	var shown := frame.get_children().filter(
		func(n: Node) -> bool: return (n as CanvasItem).visible
	)
	_check(shown.size() == 1, "Reduce motion: one picture, no crossfade (%d)" % shown.size())
	var strip := preview.get_node("Filmstrip").get_child(0)
	_check(strip.get_child_count() == 3, "The filmstrip holds each frame")
	var first := strip.get_child(0) as Button
	_check(first.accessibility_name == "Step 1: Opening the document", first.accessibility_name)
	_check(first.focus_mode == Control.FOCUS_ALL, "Frames are keyboard reachable")
	_check(_record_preview(trail) != null, "The opened record keeps it too")
	await _capture("live")

	# Pressing a frame shows it; the next frame that lands takes over.
	first.pressed.emit()
	_check(preview.shown_step() == "Opening the document", "A pressed frame shows")
	chat.add_trail(_event(3))
	await process_frame
	_check(preview.shown_step() == "Join the handle", "The newest takes over again")

	# A narrow sidebar: the card never widens past it.
	root.size = Vector2i(NARROW, 900)
	await process_frame
	await process_frame
	_check(
		preview.get_combined_minimum_size().x <= NARROW,
		"Fits a narrow sidebar: %s" % preview.get_combined_minimum_size()
	)
	_check(
		card.size.x <= narrow_card + 1,
		"Frames never widen the card: %s, %.0f before" % [card.size, narrow_card]
	)
	root.size = Vector2i(WIDE, 900)

	# The call ends: the preview rests on its last frame.
	chat.add_trail({"id": "b", "text": "Modelling the mug in Blender", "state": "done"})
	await process_frame
	_check(not preview.is_live(), "Settled once the call ends")
	_check(preview.caption() == "Join the handle", "No ellipsis once made: " + preview.caption())
	_check(trail.call("live_preview") == preview, "It stays while that call is the newest step")
	chat.add_trail({"id": "s", "text": "Handing the change over"})
	await process_frame
	_check(trail.call("live_preview") == null, "The next step takes the live line")
	_check(_record_preview(trail).frame_count() == 4, "The record keeps every frame")

	chat.queue_free()
	await process_frame
	await _check_review()
	_finish()


func _record_preview(trail: Node) -> LIVE:
	var history := trail.get_node("History")
	return history.find_child("LivePreview", true, false) as LIVE


func _check_review() -> void:
	var made: Array = []
	for index: int in 4:
		made.append({"image": _frame(index), "step": STEPS[index], "tool": "blender"})
	var replay: MADE = MADE.new()
	root.add_child(replay)
	replay.show_frames(made)
	await process_frame
	_check(replay.visible and replay.frame_count() == 4, "The review can replay four frames")
	var toggle := replay.get_child(0).get_child(0) as Button
	_check(toggle.text == "How it was made · 4 steps", toggle.text)
	toggle.button_pressed = true
	await process_frame
	_check(not replay.playing(), "Reduce motion: it never plays by itself")
	_check(replay.shown_index() == 3, "It rests on the last frame: %d" % replay.shown_index())
	replay.show_frames([{"image": "/no/such/frame.png", "step": "Gone"}])
	_check(not replay.visible, "Frames gone with the session: it hides")
	replay.queue_free()

	# In the Review panel: the item that names the model carries its frames.
	var backdrop := Panel.new()
	root.add_child(backdrop)
	backdrop.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var box := StyleBoxFlat.new()
	box.bg_color = UI_THEME.color(backdrop, "surface")
	backdrop.add_theme_stylebox_override("panel", box)
	var panel: PANEL = PANEL.new()
	backdrop.add_child(panel)
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var item := {"path": "art/models/mug.glb", "media": "image", "after": made[3]["image"]}
	item["made"] = made
	panel.show_file_review(
		"Model a mug", "", [item], [{"path": "art/models/mug.glb", "change": "added"}]
	)
	await process_frame
	var inside := panel.find_child("HowItWasMade", true, false) as MADE
	_check(inside != null and inside.visible, "The Review panel offers how it was made")
	_check(inside != null and inside.frame_count() == 4, "With every frame of the model")
	if inside != null:
		(inside.get_child(0).get_child(0) as Button).button_pressed = true
	await _capture("review")
	backdrop.queue_free()


func _finish() -> void:
	if _failed:
		quit(1)
		return
	print("live preview: ok")
	quit(0)
