extends SceneTree
## A short, narrow Review panel (the bottom panel of a 1024 × 768 editor) stacks the rail
## under the stage and still keeps Accept and Discard inside the panel, for a long diff and
## for a model picture, and for a model with many textures in its file list. The stage gives up
## height; the actions never do.

const PANEL := preload("res://addons/joinery/review_panel.gd")
const DIFF := preload("res://addons/joinery/review_diff.gd")

var _failed := false
var _host: Control


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _frames(count := 6) -> void:
	for index: int in count:
		await process_frame


func _button(root: Node, prefix: String) -> Button:
	for node: Node in root.find_children("*", "Button", true, false):
		if (node as Button).text.begins_with(prefix) and (node as Button).is_visible_in_tree():
			return node as Button
	return null


func _key(code: Key) -> void:
	var event := InputEventKey.new()
	event.keycode = code
	event.physical_keycode = code
	event.pressed = true
	root.push_input(event)
	var up := event.duplicate() as InputEventKey
	up.pressed = false
	root.push_input(up)


func _run() -> void:
	var cache := OS.get_cache_dir().path_join("joinery-review-stacked-test")
	DirAccess.make_dir_recursive_absolute(cache)
	Engine.set_meta("joinery_ui_config", cache.path_join("journeyman.cfg"))
	root.size = Vector2i(1024, 768)
	_host = Control.new()
	root.add_child(_host)
	var panel: PANEL = PANEL.new()
	panel.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	_host.add_child(panel)
	var still := Image.create(320, 320, false, Image.FORMAT_RGBA8)
	still.fill(Color(0.35, 0.37, 0.4))
	var still_path := cache.path_join("hammer.png")
	still.save_png(still_path)
	var lines := PackedStringArray()
	for index: int in 250:
		lines.append("+ Long reviewed scene change %d with properties and source context" % index)
	var textures: Array = [
		{"path": "art/models/crate.glb", "media": "image", "after": still_path},
	]
	for index: int in 16:
		(
			textures
			. append(
				{
					"path": "art/textures/agedgreytrim_albedo_%02d.png" % index,
					"media": "image",
					"before": still_path,
					"after": still_path,
				}
			)
		)
	var cases := [
		["long diff", "Large technical fixture import", "\n".join(lines), [], []],
		[
			"model preview",
			"Create a low-poly hammer",
			"",
			[{"path": "art/models/hammer.glb", "media": "image", "after": still_path}],
			[
				{"path": "art/models/hammer.glb", "change": "created"},
				{"path": "recipes/hammer.toml", "change": "created"},
			],
		],
		["model with textures", "Weather the crate", "", textures, []],
	]
	for size: Vector2 in [Vector2(580, 460), Vector2(580, 380), Vector2(420, 340)]:
		_host.size = size
		for case: Array in cases:
			panel.show_file_review(case[1], case[2], case[3], case[4])
			await _frames()
			var where := "%s at %s" % [case[0], size]
			var bounds := _host.get_global_rect().grow(0.5)
			for prefix: String in ["Accept", "Discard"]:
				var button := _button(panel, prefix)
				_check(button != null, "%s is shown: %s" % [prefix, where])
				if button != null:
					_check(
						bounds.encloses(button.get_global_rect()),
						(
							"%s stays inside the panel: %s (%s in %s)"
							% [prefix, where, button.get_global_rect(), bounds]
						)
					)
			_check(
				panel.size.y <= size.y + 0.5,
				"The review fits the panel: %s (%s tall)" % [where, panel.size.y]
			)
			_check(panel._body.narrow, "The rail stacks under the stage: " + where)
			var stage: float = panel._stage_area.size.y
			_check(
				stage >= size.y * 0.4,
				"The stage keeps most of the height: %s (%s of %s)" % [where, stage, size.y]
			)
			panel._details_button.button_pressed = true
			await _frames(3)
			var sheet := panel._drawer.get_global_rect()
			if case[0] == "long diff":
				_check(
					absf(panel._drawer.size.y - panel._stage_area.size.y) <= 1.0,
					"%s: a long diff grows the sheet to the stage" % where
				)
				_check(
					panel._details_scroll.get_v_scroll_bar().max_value > panel._details_scroll.size.y,
					"%s: the long diff scrolls inside the sheet" % where
				)
			elif case[0] == "model preview" and panel._stage_area.size.y >= 200.0:
				_check(
					panel._drawer.size.y < panel._stage_area.size.y,
					(
						"%s: two short rows fit the sheet (%s of %s)"
						% [where, panel._drawer.size.y, panel._stage_area.size.y]
					)
				)
			for action: Button in [panel._accept, panel._reject]:
				_check(
					not sheet.intersects(action.get_global_rect()),
					"%s: Details stay off %s" % [where, action.text]
				)
			panel._details_button.button_pressed = false
	_check_wide(panel)
	panel.clear()
	_host.queue_free()
	Engine.remove_meta("joinery_ui_config")
	await _frames()
	print("review stacked: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)


## At 1280 × 720 the split diff and its controls share the stage; the decision foot remains
## outside it and inside the window.
func _check_wide(panel: PANEL) -> void:
	root.size = Vector2i(1280, 720)
	_host.size = Vector2(1280, 720)
	var parts := ["--- scripts/room.gd", "+++ scripts/room.gd", "@@ -1,117 +1,117 @@"]
	for index: int in 8:
		parts.append(" unchanged_%d" % index)
	parts.append("-var height := 1.0")
	parts.append("+var height := 2.0")
	for index: int in 8:
		parts.append(" tail_%d" % index)
	for index: int in 100:
		parts.append("+var extra_%d := %d" % [index, index])
	panel.show_file_review("Raise the room", "\n".join(parts), [], [])
	await _frames(8)
	var view: DIFF = panel._media.diff_view()
	_check(not panel._body.narrow, "The wide review keeps the rail beside the stage")
	_check(view.mode() == "split", "The wide diff opens split")
	_check(view.mode_button("split").is_visible_in_tree(), "The layout toggle is visible")
	var bounds := _host.get_global_rect().grow(0.5)
	for part: Control in [
		panel._accept,
		panel._reject,
		panel._details_button,
		view.mode_button("unified"),
		view.mode_button("split"),
		view.fold_button(),
		view.density_button(),
		view._before_gutter,
		view._after_gutter,
	]:
		_check(part.is_visible_in_tree(), "%s is visible at 1280 × 720" % part.name)
		_check(bounds.encloses(part.get_global_rect()), "%s stays on screen" % part.name)
	_check(panel.size.y <= 720.5, "The review fits the 720 px window")
	_check(
		view._before.get_global_rect().end.x <= view._after.get_global_rect().position.x + 1.0,
		"Before and After fit side by side"
	)
	view.mode_button("unified").pressed.emit()
	await _frames(3)
	_check(view._unified_gutter.is_visible_in_tree(), "The unified gutter is visible in unified mode")
	_check(
		bounds.encloses(view._unified_gutter.get_global_rect()),
		"The unified gutter stays on screen"
	)
	var density := view.density_button()
	_check(
		density.toggle_mode and density.focus_mode == Control.FOCUS_ALL,
		"Density is a focusable toggle"
	)
	_check(
		density.accessibility_name == "Tighten line spacing" and not density.tooltip_text.is_empty(),
		"Density is named and hinted"
	)
	_check(
		view._unified_gutter.accessibility_name == "Unified diff line numbers, source line numbers",
		"The gutter is named as context, not diff content"
	)
	# Compact/Comfortable in split, through a re-render and a mode change, reset on a new diff.
	density.grab_focus()
	_key(KEY_ENTER)
	await _frames(2)
	_check(view.compact() and density.button_pressed, "Enter activates Compact in split")
	_check(
		view._before.get_theme_constant("line_separation") == DIFF.COMPACT_LINE_SEPARATION
		and view._before_gutter.get_theme_constant("line_separation") == DIFF.COMPACT_LINE_SEPARATION,
		"Compact tightens both split readers and their gutters"
	)
	view.mode_button("unified").pressed.emit()
	await _frames(2)
	_check(view.compact(), "Density carries into unified")
	panel.show_file_review("Raise the room", "\n".join(parts), [], [])
	await _frames(3)
	_check(view.compact(), "Density survives a re-render of the same diff")
	view.mode_button("split").pressed.emit()
	await _frames(2)
	_check(
		view._after.get_theme_constant("line_separation") == DIFF.COMPACT_LINE_SEPARATION,
		"Compact still tightens the split view"
	)
	panel.show_file_review("Change the room instead", "\n".join(parts) + "\n+var later := 1", [], [])
	await _frames(3)
	_check(not view.compact(), "A new diff resets density like mode and fold")
	density.pressed.emit()
	await _frames(2)
	_check(
		view.compact()
		and view._text.get_theme_constant("line_separation") == DIFF.COMPACT_LINE_SEPARATION,
		"Compact tightens the unified reader"
	)
	density.pressed.emit()
	await _frames(2)
	_check(not view.compact(), "Toggling again restores Comfortable")
	_check(view._text.get_theme_constant("line_separation") > 0, "Comfortable restores line spacing")
	var loose := "\n".join(["--- scripts/room.gd", "+++ scripts/room.gd", "+var height := 3.0"])
	panel.show_file_review("No hunk", loose, [], [])
	await _frames(3)
	var blank_numbers := view.line_numbers("unified")
	_check(
		not blank_numbers.is_empty()
		and blank_numbers.all(func(line: String) -> bool: return line.is_empty()),
		"Without a hunk the gutter is blank, never invented numbers: %s" % [blank_numbers]
	)
