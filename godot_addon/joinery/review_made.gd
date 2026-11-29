@tool
extends VBoxContainer
## "How it was made" under the Review panel's preview (review_panel.gd, ADR 0096): the live
## frames the owning tool
## rendered while Journeyman made the asset (an item's [code]made[/code] list, each
## {image, step, tool}), replayed in order with each step's words, and a filmstrip to pick any
## frame. Folded until asked for; Replay plays it again from the first frame, two frames a
## second. With Reduce motion it never plays by itself: it shows the last frame and the
## filmstrip steps through them. The frames are session files: once they are gone it hides.

const UI_MOTION := preload("ui_motion.gd")
const LIVE := preload("sidebar_live_preview.gd")
## Seconds each frame shows while it plays.
const STEP_SECONDS := 0.5

var _key := ""
## [{texture, step}] oldest first.
var _frames: Array = []
var _shown := -1
var _toggle: Button
var _body: VBoxContainer
var _replay: Button
var _player: LIVE
var _timer: Timer


func _init() -> void:
	name = "HowItWasMade"
	theme_type_variation = "JoineryTight"
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	hide()
	var head := HBoxContainer.new()
	head.theme_type_variation = "JoineryRowTight"
	add_child(head)
	_toggle = Button.new()
	_toggle.text = "How it was made"
	_toggle.flat = true
	_toggle.toggle_mode = true
	_toggle.focus_mode = Control.FOCUS_ALL
	_toggle.accessibility_name = "How it was made: replay the frames the tool rendered"
	_toggle.toggled.connect(_on_toggled)
	head.add_child(_toggle)
	_replay = Button.new()
	_replay.text = "Replay"
	_replay.flat = true
	_replay.focus_mode = Control.FOCUS_ALL
	_replay.accessibility_name = "Replay how it was made"
	_replay.pressed.connect(play)
	_replay.hide()
	head.add_child(_replay)
	_body = VBoxContainer.new()
	_body.theme_type_variation = "JoineryTight"
	_body.hide()
	add_child(_body)
	_player = LIVE.new()
	_player.name = "Replay"
	_body.add_child(_player)
	_timer = Timer.new()
	_timer.wait_time = STEP_SECONDS
	_timer.timeout.connect(_advance)
	add_child(_timer)


## The frames of a review's media items: the first item that carries [code]made[/code] (the
## model or source the frames show; textures of it come after it).
static func frames_in(media: Array) -> Array:
	for item: Variant in media:
		if item is Dictionary and (item as Dictionary).get("made") is Array:
			return (item as Dictionary)["made"]
	return []


## The item's frames ([code]made[/code]); hidden when there are none it can still read. The
## same frames again keep where it was.
func show_frames(made: Array) -> void:
	var images := PackedStringArray()
	for each: Variant in made:
		if each is Dictionary:
			images.append(str((each as Dictionary).get("image", "")))
	var key := ",".join(images)
	if key == _key:
		return
	_key = key
	_frames.clear()
	_timer.stop()
	for each: Variant in made:
		if not each is Dictionary:
			continue
		var frame := each as Dictionary
		var texture := LIVE.load_texture(str(frame.get("image", "")))
		if texture != null:
			_frames.append(
				{
					"texture": texture,
					"step": str(frame.get("step", "")),
					"app": _app(str(frame.get("tool", "")))
				}
			)
	_body.remove_child(_player)
	_player.queue_free()
	_player = LIVE.new()
	_player.name = "Replay"
	_body.add_child(_player)
	_shown = -1
	visible = not _frames.is_empty()
	_toggle.text = "How it was made · %d steps" % _frames.size()
	_toggle.set_pressed_no_signal(false)
	_body.hide()
	_replay.hide()


## Play the frames again from the first (with Reduce motion: show the last).
func play() -> void:
	if _frames.is_empty():
		return
	if not UI_MOTION.is_enabled():
		_timer.stop()
		_feed_to(_frames.size() - 1)
		return
	_reset_player()
	_shown = -1
	_advance()
	_timer.start()


## Frames it can replay.
func frame_count() -> int:
	return _frames.size()


## The frame on show (-1 before the first).
func shown_index() -> int:
	return _player.shown_index()


## True while it plays by itself.
func playing() -> bool:
	return not _timer.is_stopped()


func _on_toggled(on: bool) -> void:
	_body.visible = on
	_replay.visible = on
	if on:
		play()
	else:
		_timer.stop()


func _advance() -> void:
	if _shown + 1 >= _frames.size():
		_timer.stop()
		_player.settle()
		return
	_shown += 1
	var frame: Dictionary = _frames[_shown]
	_player.add_frame({"step": frame["step"], "app": frame["app"], "image": ""}, frame["texture"])


## Every frame up to [param last] at once, resting on it.
func _feed_to(last: int) -> void:
	_reset_player()
	_shown = -1
	while _shown < last:
		_advance()
	_player.settle()


func _reset_player() -> void:
	if _player.frame_count() == 0:
		return
	_body.remove_child(_player)
	_player.queue_free()
	_player = LIVE.new()
	_player.name = "Replay"
	_body.add_child(_player)


static func _app(tool: String) -> String:
	return {"blender": "Blender", "krita": "Krita", "material-maker": "Material Maker"}.get(
		tool, tool.capitalize()
	)
