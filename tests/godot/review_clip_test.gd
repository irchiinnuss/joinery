extends SceneTree
## An animation in review (review_media.gd with review_clip.gd): Blender's before and after
## strips play as two clips side by side in sync, the Before and After tags on them dim the
## other clip, a new action shows alone tagged New, the filmstrip tile is a frame of the clip,
## and the facts line says "Run: 0.8 s loop, bounce +30%". One play/pause and scrub bar drives
## both clips, and Left/Right step a frame. The strips are made here, frame by frame, as PNGs.

const MEDIA := preload("res://addons/joinery/review_media.gd")
const CLIP := preload("res://addons/joinery/review_clip.gd")

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


## A strip of [param frames] square frames, each a bar that rises with the frame, saved as PNG.
static func strip(path: String, frames: int, tone: Color, side := 48) -> String:
	var image := Image.create(side * frames, side, false, Image.FORMAT_RGBA8)
	image.fill(Color("1f1f1f"))
	for index: int in frames:
		var height := int(side * (0.3 + 0.6 * index / maxf(frames - 1, 1)))
		image.fill_rect(Rect2i(index * side + side / 3, side - height, side / 3, height), tone)
	image.save_png(path)
	return path


static func clip_item(folder: String, new := false) -> Dictionary:
	var item := {
		"path": "art/sources/hero.blend",
		"media": "clip",
		"part": "res://art/models/hero.glb#object=HeroRig&action=run",
		"label": "run",
		"after": strip(folder.path_join("run-after.png"), 8, Color("e0a040")),
		"after_clip": {"frames": 8, "fps": 10.0, "seconds": 0.8, "loop": true, "bounce": 0.13},
	}
	if not new:
		item["before"] = strip(folder.path_join("run-before.png"), 10, Color("7090c0"))
		item["before_clip"] = {
			"frames": 10, "fps": 10.0, "seconds": 0.8, "loop": true, "bounce": 0.1
		}
	return item


func _run() -> void:
	root.size = Vector2i(900, 600)
	var folder := OS.get_user_data_dir().path_join("review-clip-test")
	DirAccess.make_dir_recursive_absolute(folder)
	_check_facts()
	var media: MEDIA = MEDIA.new()
	root.add_child(media)
	media.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	var item := clip_item(folder)
	media.show_media([item])
	await process_frame
	await process_frame
	var clip: CLIP = media.clip()
	var sides := media.sides()
	_check(media.current_kind() == "clip", "A clip item: " + media.current_kind())
	_check(clip.visible, "The clips show")
	_check(clip.side_at(0).visible and clip.side_at(1).visible, "Before and After side by side")
	_check(sides.tag("before").text == "Before", sides.tag("before").text)
	_check(sides.tag("after").text == "After", sides.tag("after").text)
	_check(sides.both_shown, "Each tag sits under its own clip")
	_check(media.transport().visible, "Animations get one play/pause and scrub bar")
	_check(
		media.transport().play_button.focus_mode == Control.FOCUS_ALL
		and media.transport().bar.focus_mode == Control.FOCUS_ALL,
		"Play and scrub are keyboard reachable"
	)
	_check(clip.side_at(0).frames == 10 and clip.side_at(1).frames == 8, "Frames per strip")
	_check(media.side == "compare", "Both alike to start: " + media.side)
	_check(
		media.frame_ground().to_html(false) == "1f1f1f",
		"The frame takes the clips' background: %s" % media.frame_ground().to_html(false)
	)
	await _check_fills(media, clip)
	clip.clock = 0.0  # the frames the sizing waited for played the clips on
	clip._process(0.35)
	_check(clip.frames_shown() == [3, 3], "In sync at 0.35 s: %s" % [clip.frames_shown()])
	clip._process(0.5)
	_check(clip.frames_shown() == [8, 0], "Each loops its own strip: %s" % [clip.frames_shown()])
	var region := (clip.side_at(1).picture.texture as AtlasTexture).region
	_check(region == Rect2(0, 0, 48, 48), "After shows its first frame again: %s" % region)
	await _check_playback(media, clip)
	media.set_side("before")
	_check(clip.side_at(1).picture.modulate.a < 0.5, "Before dims the change")
	_check(clip.side_at(0).picture.modulate.a == 1.0, "and keeps the original")
	media.set_side("after")
	_check(clip.side_at(0).picture.modulate.a < 0.5, "After dims the original")
	_check(clip.visible and clip.side_at(0).visible, "Neither clip is hidden")
	# Clicking a clip focuses it; clicking it again shows both alike.
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	clip.side_at(0).gui_input.emit(click)
	_check(media.side == "before", "Clicking the original's clip focuses it: " + media.side)
	clip.side_at(0).gui_input.emit(click)
	_check(media.side == "compare", "Clicking it again shows both alike: " + media.side)
	sides.tag("after").pressed.emit()
	_check(media.side == "after", "The After tag focuses the change")
	var facts := media.measured_facts()
	_check(facts == ["Run: 0.8 s loop, bounce +30%"], "Facts: %s" % [facts])
	var tile := media.thumbnail() as AtlasTexture
	_check(tile != null and tile.region == Rect2(4 * 48, 0, 48, 48), "Tile is the middle frame")
	# A new action: After alone, marked New.
	media.show_media([clip_item(folder, true)])
	await process_frame
	await process_frame
	_check(not clip.side_at(0).visible and clip.side_at(1).visible, "Only the new clip")
	_check(sides.tag("after").text == "New", sides.tag("after").text)
	_check(not sides.tag("before").is_visible_in_tree(), "No Before tag for a new action")
	_check(media.current_is_new(), "Reads as new")
	facts = media.measured_facts()
	_check(facts == ["Run: new, 0.8 s loop"], "New facts: %s" % [facts])
	# Rendering: waits for the strips, then plays them.
	var pending := clip_item(folder)
	pending["after"] = folder.path_join("not-yet.png")
	DirAccess.remove_absolute(pending["after"])
	media.show_media([pending])
	await process_frame
	_check(media.is_loading() and not clip.is_visible_in_tree(), "Waits for the render")
	strip(pending["after"], 8, Color("e0a040"))
	media._waited = 0.0
	media._process(1.0)
	_check(not media.is_loading() and clip.is_visible_in_tree(), "Plays once rendered")
	# Other kinds hide the clips.
	media.show_media([{"path": "scripts/a.gd", "media": "text", "diff": "+a\n-b"}])
	_check(not clip.visible, "Text hides the clips")
	_check(not media.transport().visible, "Text has no playback bar")
	media.queue_free()
	await process_frame
	print("review clip: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


## The clips fill the review frame like a picture: as tall as the frame when it is wide (the
## short bottom-panel layout), sharing its width when it is narrow; captions sit over them.
func _check_fills(media: MEDIA, clip: CLIP) -> void:
	for spec: Array in [[Vector2(900, 260), "short"], [Vector2(300, 600), "narrow"]]:
		media.set_anchors_preset(Control.PRESET_TOP_LEFT)
		media.size = spec[0]
		await process_frame
		await process_frame
		var frame := clip.size
		var gap := float(clip.get_theme_constant("separation"))
		var total := 0.0
		for index: int in 2:
			var side := clip.side_at(index)
			var shown := side.drawn()
			total += shown.size.x
			_check(is_equal_approx(shown.size.x, shown.size.y), "%s: square frames" % spec[1])
			var tag := media.sides().tag_rects()[index]
			var drawn := clip.drawn_rects()[index]
			drawn.position += clip.position
			_check(
				drawn.grow(1.0).encloses(tag),
				"%s: the tag sits on its clip (%s in %s)" % [spec[1], tag, drawn]
			)
			if spec[1] == "short":
				_check(
					absf(shown.size.y - frame.y) <= 1.0,
					"short: a clip is as tall as the frame (%s of %s)" % [shown.size.y, frame.y]
				)
		_check(total + gap <= frame.x + 1.0, "%s: both clips fit across" % spec[1])
		if spec[1] == "narrow":
			_check(total + gap >= frame.x - 2.0, "narrow: the clips share the full width")
	media.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	await process_frame


## Play/pause, the scrub bar and frame steps move both clips together.
func _check_playback(media: MEDIA, clip: CLIP) -> void:
	var bar := media.transport()
	bar.toggle_play()
	_check(not clip.playing and not bar.is_playing(), "Pause stops both clips")
	var held := clip.frames_shown()
	clip._process(0.5)
	_check(clip.frames_shown() == held, "Paused clips hold their frame")
	bar.scrubbed.emit(0.5)
	_check(clip.frames_shown() == [5, 5], "Scrubbing to the middle: %s" % [clip.frames_shown()])
	_check(is_equal_approx(bar.bar.value, 0.5), "The bar follows: %s" % bar.bar.value)
	var right := InputEventKey.new()
	right.keycode = KEY_RIGHT
	right.pressed = true
	clip.key_pressed.emit(right)
	_check(clip.frames_shown() == [6, 6], "Right steps a frame: %s" % [clip.frames_shown()])
	var left := right.duplicate() as InputEventKey
	left.keycode = KEY_LEFT
	clip.key_pressed.emit(left)
	clip.key_pressed.emit(left)
	_check(clip.frames_shown() == [4, 4], "Left steps back: %s" % [clip.frames_shown()])
	var space := right.duplicate() as InputEventKey
	space.keycode = KEY_SPACE
	clip.key_pressed.emit(space)
	_check(clip.playing and bar.is_playing(), "Space plays again")
	_check(clip.focus_mode == Control.FOCUS_CLICK, "The clips take focus only when clicked")
	var press := func(code: Key) -> void:
		var event := InputEventKey.new()
		event.keycode = code
		event.physical_keycode = code
		event.pressed = true
		root.push_input(event)
		var release := event.duplicate() as InputEventKey
		release.pressed = false
		root.push_input(release)
	media.overlay()._show_bar(false)
	bar.play_button.grab_focus()
	_check(
		media.overlay().bar.modulate.a == 1.0 and media.overlay()._shown,
		"Keyboard focus brings the faded transport back"
	)
	press.call(KEY_SPACE)
	_check(not clip.playing, "Focused Play handles Space once")
	press.call(KEY_SPACE)
	_check(clip.playing and bar.is_playing(), "Focused Play handles the second Space once")
	bar.bar.grab_focus()
	clip.seek(0.4)
	press.call(KEY_RIGHT)
	_check(clip.frames_shown() == [5, 5], "Focused scrub keeps Right as a frame step")
	press.call(KEY_LEFT)
	_check(clip.frames_shown() == [4, 4], "Focused scrub keeps Left as a frame step")
	_check(bar.bar.has_focus(), "The scrub bar keeps native focus")
	_check(
		bar.play_button.has_theme_stylebox("focus") and bar.bar.has_theme_stylebox("focus"),
		"Native focus is visible on both transport controls"
	)


func _check_facts() -> void:
	var before := {"seconds": 1.0, "loop": true, "bounce": 0.1}
	var after := {"seconds": 0.8, "loop": true, "bounce": 0.102}
	var line := CLIP.clip_fact("jump_air", before, after)
	_check(line == "Jump Air: 0.8 s loop (was 1.0 s)", line)
	line = CLIP.clip_fact("land", {"seconds": 0.4}, {"seconds": 0.41})
	_check(line == "Land: 0.4 s", line)
	line = CLIP.clip_fact("wave", {"seconds": 1.2}, {})
	_check(line == "Wave: removed", line)
