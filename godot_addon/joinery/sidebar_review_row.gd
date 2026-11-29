@tool
extends PanelContainer
## A draft change in its chat card, as a launchpad for the bottom Review panel. A small change
## settles to ONE line ("Draft · Door model · Review ›"): pressing that line reveals the preview
## and the one "Review changes" action, and it settles back when the panel takes over. A change
## with several assets, a reviewer warning or variants keeps the concise Draft / tally / preview
## card. The panel owns Details, Ask for changes, other ways, Discard and Accept; none are
## duplicated here while it can be shown, whether it is open or not. Only when the panel cannot
## be shown does the card keep a compact direct-decision fallback.

## The degraded fallback could not reach the Review panel.
signal accept_requested
## The degraded fallback could not reach the Review panel.
signal reject_requested
## "Try other ways" in the degraded fallback: compare this change with a few other versions.
signal other_ways_pressed

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const UI := preload("ui_components.gd")
const STYLE := preload("sidebar_style.gd")
const GLANCE := preload("review_glance.gd")
const OWNERS := preload("review_owners.gd")
const NOTE := preload("sidebar_preview_note.gd")
## The preview is 16:9 and at most this tall (logical px), so a wide sidebar stays a glance.
const PREVIEW_MAX_H := 160
const PREVIEW_RATIO := 9.0 / 16.0

## "Try other ways", only in the degraded fallback.
var ways: Button
## True while the card's change waits for a decision: the panel's later updates (another
## change's review) never bring a decided row back.
var waiting := false
## The collapsed one-line handoff of a small change: a focusable toggle naming the change.
var handoff_line: Button
var _review: Object
var _status_row: HBoxContainer
var _status: Label
var _tally: Label
var _frame: PanelContainer
var _thumb: TextureRect
## The before picture, left of the after one, shown only when the change has one.
var _before: Control
var _before_thumb: TextureRect
## "After" on the after picture, shown only beside a before one.
var _after_tag: Control
var _title: Label
var _line: Label
var _decision: HBoxContainer
## The fallback's quiet buttons: the note's Preview and Ask for changes, then "Try other ways".
var _quiet: HFlowContainer
var _launch: HBoxContainer
var _actions: HBoxContainer
var _discard: Button
var _accept: Button
var _open: Button
## The fallback's asset headline; its Preview and Ask for changes join _quiet.
var _note: NOTE
## The title and facts, one tight group.
var _facts: VBoxContainer
## What the line reveals: status, preview, facts and the one Review action.
var _detail: VBoxContainer
## The line's words: the state, the change (clipped to the sidebar) and the cue.
var _line_row: HBoxContainer
var _line_status: Label
var _line_name: Label
var _line_cue: Label
## True while a small change's handoff is expanded.
var _expanded := false
## True while this row uses the one-line handoff instead of the full card.
var _collapsible := false


func _init() -> void:
	theme_type_variation = "JoineryChangeCard"
	size_flags_horizontal = Control.SIZE_EXPAND_FILL
	accessibility_name = "Draft change waiting for review"
	STYLE.boxed(self, "JoineryChangeCard", 3)
	var column := VBoxContainer.new()
	column.theme_type_variation = "JoineryRow"
	add_child(column)
	# The line is a real toggle button: click, Enter and Space all open the handoff, and the
	# theme's focus ring draws round it. Its words carry the state, not a colour alone.
	handoff_line = UI.quiet_link("")
	handoff_line.name = "HandoffLine"
	handoff_line.toggle_mode = true
	handoff_line.alignment = HORIZONTAL_ALIGNMENT_LEFT
	handoff_line.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	handoff_line.toggled.connect(_on_handoff_toggled)
	UI.bind_height(handoff_line, "sm")
	column.add_child(handoff_line)
	# The words sit inside the button as clipped labels, so a long title never widens the
	# sidebar while the button itself keeps a small minimum size and a visible focus ring.
	_line_row = HBoxContainer.new()
	_line_row.name = "Line"
	_line_row.theme_type_variation = "JoineryRowTight"
	_line_row.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_line_row.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	handoff_line.add_child(_line_row)
	_line_status = UI.label("Draft", "JoineryAccentCaption")
	_line_status.name = "Status"
	_line_status.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_line_row.add_child(_line_status)
	_line_name = UI.label("", "JoineryBodyLarge")
	_line_name.name = "Name"
	_line_name.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_line_name.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_line_name.clip_text = false
	_line_name.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_line_row.add_child(_line_name)
	_line_cue = UI.label("Review ›", "JoineryCaption")
	_line_cue.name = "Cue"
	_line_cue.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_line_row.add_child(_line_cue)
	_detail = VBoxContainer.new()
	_detail.name = "HandoffDetail"
	_detail.theme_type_variation = "JoineryStack"
	column.add_child(_detail)
	_status_row = HBoxContainer.new()
	_status_row.name = "Status"
	_status_row.theme_type_variation = "JoineryRowTight"
	_detail.add_child(_status_row)
	_status = UI.label("Draft", "JoineryCaption")
	_status.name = "Draft"
	_status.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_status.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_status.accessibility_name = "Draft status"
	_status_row.add_child(_status)
	_tally = UI.label("", "JoineryNumeric")
	_tally.name = "Tally"
	_tally.size_flags_horizontal = Control.SIZE_SHRINK_END
	_tally.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_tally.accessibility_name = "Change tally"
	_status_row.add_child(_tally)
	_frame = PanelContainer.new()
	_frame.name = "Preview"
	_frame.clip_children = CanvasItem.CLIP_CHILDREN_AND_DRAW
	_frame.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_detail.add_child(_frame)
	var sides := HBoxContainer.new()
	sides.name = "Sides"
	sides.mouse_filter = Control.MOUSE_FILTER_IGNORE
	STYLE.on_theme_overrides(
		sides,
		func() -> void:
			sides.add_theme_constant_override("separation", maxi(1, roundi(UI_THEME.unit(sides))))
	)
	_frame.add_child(sides)
	var before := _side("Before")
	_before = before[0]
	_before_thumb = before[1]
	_before.name = "Before"
	_before.hide()
	sides.add_child(_before)
	var after := _side("After")
	_thumb = after[1]
	_after_tag = after[2]
	_after_tag.hide()
	sides.add_child(after[0])
	STYLE.on_theme_overrides(
		_frame,
		func() -> void:
			var box := StyleBoxFlat.new()
			# The picture's own ground fills the 16:9 frame around it, so it reads as one image.
			var tone := GLANCE.ground(_thumb.texture)
			box.bg_color = (
				tone if tone.a > 0.0 else _frame.get_theme_color("surface_sunken", "Joinery")
			)
			# Nested in the card: its radius less the card's padding.
			var outer := float(UI_THEME.radius(_frame, "lg"))
			var inner := UI_THEME.nested(outer, float(UI_THEME.space(_frame, 3)))
			box.set_corner_radius_all(roundi(maxf(inner, float(UI_THEME.radius(_frame, "xs")))))
			box.anti_aliasing = true
			_frame.add_theme_stylebox_override("panel", box)
	)
	_frame.resized.connect(_fit_preview)
	# The title and one facts line are the whole written summary; Details live in the panel.
	_facts = VBoxContainer.new()
	_facts.theme_type_variation = "JoineryTight"
	_detail.add_child(_facts)
	_title = UI.label("", "JoineryBodyLarge", true)
	_title.name = "Title"
	_title.max_lines_visible = 2
	_title.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_title.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_title.mouse_filter = Control.MOUSE_FILTER_PASS
	_title.accessibility_name = "Change title"
	_facts.add_child(_title)
	_line = UI.label("", "JoineryCaption", true)
	_line.name = "Facts"
	_line.max_lines_visible = 2
	_line.text_overrun_behavior = TextServer.OVERRUN_TRIM_ELLIPSIS
	_line.size_flags_vertical = Control.SIZE_SHRINK_CENTER
	_line.mouse_filter = Control.MOUSE_FILTER_PASS
	_line.accessibility_name = "Change facts"
	_facts.add_child(_line)
	_note = NOTE.new()
	_note.preview_requested.connect(
		func(path: String) -> void:
			if is_instance_valid(_review) and _review.has_method("preview"):
				_review.call("preview", path)
	)
	_note.fix_requested.connect(
		func(path: String) -> void:
			if is_instance_valid(_review) and _review.has_method("ask_to_fix"):
				_review.call("ask_to_fix", path)
	)
	# The fallback's asset headline and links; the normal launchpad uses _title instead.
	_facts.add_child(_note)
	_quiet = HFlowContainer.new()
	_quiet.name = "QuietActions"
	STYLE.on_theme_overrides(
		_quiet,
		func() -> void:
			_quiet.add_theme_constant_override("h_separation", UI_THEME.space(_quiet, 1))
			_quiet.add_theme_constant_override("v_separation", UI_THEME.space(_quiet, 1))
	)
	_detail.add_child(_quiet)
	# The note's buttons join this row, so all of them look and line up alike.
	_note.links.reparent(_quiet, false)
	ways = UI.quiet("Try other ways")
	ways.accessibility_name = "Try other ways of this change"
	ways.tooltip_text = "Make a few other versions side by side and keep the one you like"
	ways.pressed.connect(func() -> void: other_ways_pressed.emit())
	UI.bind_height(ways, "xs")
	_quiet.add_child(ways)
	_launch = HBoxContainer.new()
	_launch.name = "ReviewHandoff"
	_launch.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_detail.add_child(_launch)
	_decision = HBoxContainer.new()
	_decision.name = "Decision"
	_decision.theme_type_variation = "JoineryRow"
	_decision.alignment = BoxContainer.ALIGNMENT_END
	_detail.add_child(_decision)
	_actions = HBoxContainer.new()
	_actions.name = "Actions"
	_actions.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	STYLE.on_theme_overrides(
		_actions,
		func() -> void:
			_actions.add_theme_constant_override("separation", UI_THEME.space(_actions, 2))
	)
	_decision.add_child(_actions)
	_discard = UI.secondary("Discard")
	_discard.name = "Discard"
	_discard.accessibility_name = "Discard this change"
	_discard.tooltip_text = "Throw this change away. Your files stay as they are. (⌘⌫)"
	_discard.pressed.connect(_decide.bind(false))
	STYLE.on_card(_discard)
	_accept = UI.primary("Accept")
	_accept.name = "Accept"
	_accept.accessibility_name = "Accept this change"
	_accept.tooltip_text = "Keep this change (⌘↩)"
	_accept.pressed.connect(_decide.bind(true))
	# The one action while the panel can be shown: a full-width handoff, never a second decision.
	_open = UI.primary("Review changes")
	_open.name = "ReviewChanges"
	_open.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	_open.accessibility_name = "Open the Review panel"
	_open.tooltip_text = "Inspect and decide this draft in the Review panel"
	_open.pressed.connect(_show_panel)
	var ordered := (
		[_accept, _discard] if DisplayServer.get_swap_cancel_ok() else [_discard, _accept]
	)
	for button: Button in ordered:
		UI.bind_height(button, "md")
		_actions.add_child(button)
	UI.bind_height(_open, "md")
	_launch.add_child(_open)
	hide()


## Follow [param review] (review_panel.gd), or keep the one followed when null, and show
## [param media]'s first picture until the panel has its own.
func show_for(media: Array, review: Object = null) -> void:
	if review != null and review != _review:
		if _review is Control:
			if _review.has_signal("glance_changed") and _review.is_connected("glance_changed", refresh):
				_review.disconnect("glance_changed", refresh)
			if _review.is_connected("visibility_changed", refresh):
				_review.disconnect("visibility_changed", refresh)
		_review = review
		if _review.has_signal("glance_changed"):
			_review.connect("glance_changed", refresh)
		if _review is Control:
			_review.visibility_changed.connect(refresh)
	refresh(media)


## Read the panel again. A small change with a showable panel settles to one line until that
## line is pressed; a bigger change keeps the concise card. Only a missing panel brings back
## the direct-decision fallback.
func refresh(media: Array = []) -> void:
	var glance: Dictionary = {}
	if is_instance_valid(_review) and _review.has_method("glance"):
		glance = _review.call("glance") as Dictionary
	var picture: Texture2D = glance.get("thumbnail") as Texture2D
	if picture == null:
		picture = first_picture(media)
	if _thumb.texture != picture:
		_thumb.texture = picture
		_frame.theme_changed.emit()
	var old: Texture2D = glance.get("before") as Texture2D
	_before_thumb.texture = old
	_before.visible = old != null and picture != null
	_after_tag.visible = _before.visible
	var owned: Array = glance.get("owned", []) if not glance.is_empty() else []
	var title := str(glance.get("title", ""))
	if title.is_empty():
		title = OWNERS.line(owned)
	_title.text = title
	_title.tooltip_text = title
	_title.visible = not title.is_empty()
	_line.text = str(glance.get("line", ""))
	if _line.text.is_empty() and not media.is_empty():
		_line.text = GLANCE.facts_line({"changes": media})
	_line.tooltip_text = _line.text
	_line.visible = not _line.text.is_empty()
	var count := int(glance.get("count", 0))
	if count == 0:
		count = _media_count(media)
	_tally.text = _tally_text(count)
	_tally.visible = not _tally.text.is_empty()
	var has_change := (
		not glance.is_empty()
		or picture != null
		or not title.is_empty()
		or not _line.text.is_empty()
	)
	var panel_available := _panel_available()
	var panel_open := _panel_open()
	_status.text = "Draft"
	var collapsible := (
		waiting and has_change and panel_available and _is_small(glance, media)
	)
	if collapsible:
		if not _collapsible:
			_expanded = false
			handoff_line.set_pressed_no_signal(false)
		_collapsible = true
		_line_status.text = _status.text
		_line_name.text = title
		if not _tally.text.is_empty():
			_line_name.text += " · " + _tally.text
		_line_name.tooltip_text = _line_name.text
		_line_cue.text = "Review ›" if not _expanded else "Review ⌄"
		handoff_line.accessibility_name = (
			"Review handoff for %s, %s"
			% [
				title if not title.is_empty() else "this change",
				"expanded" if _expanded else "collapsed",
			]
		)
		handoff_line.tooltip_text = (
			"Collapse this handoff" if _expanded else "Show the preview and Review action"
		)
		_status_row.visible = _expanded
		_frame.visible = _expanded and picture != null
		_facts.visible = _expanded and (_title.visible or _line.visible)
		_launch.visible = _expanded
		_open.visible = _expanded
		_decision.visible = false
		_discard.visible = false
		_accept.visible = false
		# The panel owns preview, revise and variants. The line never carries them.
		ways.visible = false
		_quiet.visible = false
		_note.hide()
		_note.links.hide()
		_detail.visible = _expanded
	else:
		if _collapsible:
			_expanded = false
			handoff_line.set_pressed_no_signal(false)
		_collapsible = false
		_status_row.visible = has_change
		_frame.visible = picture != null
		_facts.visible = _title.visible or _line.visible
		_open.visible = waiting and has_change and panel_available
		_launch.visible = _open.visible
		_decision.visible = waiting and has_change and not panel_available
		_discard.visible = _decision.visible
		_accept.visible = _decision.visible
		_note.hide()
		_note.links.hide()
		if not panel_available:
			_note.show_items(owned, bool(glance.get("can_fix", false)))
			_note.hide()
		ways.visible = waiting and has_change and not panel_available
		_quiet.visible = ways.visible or _note.links.visible
		_detail.visible = true
	handoff_line.visible = collapsible
	_open.accessibility_name = "Focus the Review panel" if panel_open else "Open the Review panel"
	_open.tooltip_text = (
		"Bring the Review panel back into view"
		if panel_open
		else "Inspect and decide this draft in the Review panel"
	)
	var was := visible
	visible = waiting and has_change
	if not visible:
		_expanded = false
		handoff_line.set_pressed_no_signal(false)
	if visible and not was:
		UI_MOTION.reveal(self)


## Expand or collapse the one-line handoff. A change that keeps the full card ignores this.
func set_expanded(on: bool) -> void:
	if not _collapsible or _expanded == on:
		return
	handoff_line.set_pressed_no_signal(on)
	_on_handoff_toggled(on)


func _on_handoff_toggled(on: bool) -> void:
	if not _collapsible:
		handoff_line.set_pressed_no_signal(false)
		return
	_expanded = on
	# Re-read the panel so the revealed children get their own visibility back.
	refresh()
	if on:
		UI_MOTION.reveal(_detail)


## A change small enough to settle in one line: the panel's own answer when it has one,
## otherwise the same test on the facts in hand. Variants always keep the full card.
func _is_small(glance: Dictionary, media: Array) -> bool:
	if _has_variants(glance.get("variants", false)):
		return false
	if glance.has("simple"):
		return bool(glance["simple"])
	var assets := int(glance.get("count", 0))
	if assets == 0:
		assets = _media_count(media)
	return GLANCE.is_simple({}, assets, GLANCE.sorted_notes(glance.get("notes", [])))


static func _has_variants(value: Variant) -> bool:
	if value is bool:
		return value as bool
	if value is int or value is float:
		return float(value) > 0.0
	if value is Array:
		return not (value as Array).is_empty()
	if value is Dictionary:
		return not (value as Dictionary).is_empty()
	return false


## The preview note's words ("" when it doesn't show).
func note_text() -> String:
	return _note.text()


## The status word on show ("Draft").
func status_text() -> String:
	return _status.text if visible else ""


## The compact tally on show: assets when counted, otherwise one proposed change. Still
## reported while the handoff is collapsed, where the tally is folded into the one line.
func tally_text() -> String:
	return _tally.text if visible else ""


## The review title on show ("" without one), folded into the line while collapsed.
func title_text() -> String:
	return _title.text if visible else ""


## The line of facts on show ("" without one).
func line_text() -> String:
	return _line.text


## The thumbnail on show (null without one), held even while the line is collapsed.
func thumbnail() -> Texture2D:
	return _thumb.texture


## True when Accept and Discard are offered here as the degraded fallback.
func decidable() -> bool:
	return visible and _decision.visible and _accept.visible


## True when the card can hand this draft to a Review panel, whether it is open or closed.
func panel_available() -> bool:
	return _panel_available()


func _panel_available() -> bool:
	return is_instance_valid(_review) and _review.has_method("request_show")


func _panel_open() -> bool:
	return is_instance_valid(_review) and _review.has_method("is_visible_in_tree") and bool(
		_review.call("is_visible_in_tree")
	)


static func _media_count(media: Array) -> int:
	var paths: Array[String] = []
	for item: Variant in media:
		if not item is Dictionary:
			continue
		var path := str((item as Dictionary).get("path", ""))
		if not path.is_empty() and not path in paths:
			paths.append(path)
	return paths.size()


static func _tally_text(count: int) -> String:
	if count == 1:
		return "1 asset"
	if count > 1:
		return "%d assets" % count
	return "1 change"


## One side of the preview: the picture filling its half, and a small tag ("Before",
## "After") on its lower-left corner. Returns [side, picture, tag].
func _side(words: String) -> Array:
	var side := Control.new()
	side.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	side.mouse_filter = Control.MOUSE_FILTER_IGNORE
	var picture := TextureRect.new()
	picture.expand_mode = TextureRect.EXPAND_IGNORE_SIZE
	picture.stretch_mode = TextureRect.STRETCH_KEEP_ASPECT_CENTERED
	picture.mouse_filter = Control.MOUSE_FILTER_IGNORE
	picture.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	side.add_child(picture)
	var tag := PanelContainer.new()
	tag.name = words
	tag.mouse_filter = Control.MOUSE_FILTER_IGNORE
	tag.set_anchors_and_offsets_preset(Control.PRESET_BOTTOM_LEFT)
	tag.grow_vertical = Control.GROW_DIRECTION_BEGIN
	side.add_child(tag)
	var text := UI.label(words, "JoineryCaption")
	text.mouse_filter = Control.MOUSE_FILTER_IGNORE
	tag.add_child(text)
	STYLE.on_theme_overrides(
		tag,
		func() -> void:
			# A dark chip over the picture, whatever the theme: it sits on the render.
			var box := StyleBoxFlat.new()
			box.bg_color = Color(0.08, 0.08, 0.09, 0.72)
			box.set_corner_radius_all(UI_THEME.radius(tag, "full"))
			box.content_margin_left = UI_THEME.space(tag, 2)
			box.content_margin_right = UI_THEME.space(tag, 2)
			tag.add_theme_stylebox_override("panel", box)
			var inset := float(UI_THEME.space(tag, 2))
			tag.offset_left = inset
			tag.offset_bottom = -inset
			text.add_theme_color_override("font_color", Color("eeede8"))
	)
	return [side, picture, tag]


## The first "after" image of [param media] whose file exists, as a texture.
static func first_picture(media: Array) -> Texture2D:
	for item: Variant in media:
		if not item is Dictionary:
			continue
		var entry := item as Dictionary
		# A render still running has no file yet; review_media brings it.
		if (
			entry.get("media") == "image"
			and entry.has("after")
			and FileAccess.file_exists(str(entry["after"]))
		):
			var image := Image.load_from_file(str(entry["after"]))
			if image != null and not image.is_empty():
				return ImageTexture.create_from_image(image)
	return null


## ⌘↩ accepts and ⌘⌫ discards only in the fallback, unless something is being typed.
func _input(event: InputEvent) -> void:
	var key := event as InputEventKey
	if key == null or not key.pressed or key.echo or not key.is_command_or_control_pressed():
		return
	if not (is_visible_in_tree() and _decision.visible and _accept.visible and waiting):
		return
	var accept := key.keycode in [KEY_ENTER, KEY_KP_ENTER]
	if not accept and key.keycode != KEY_BACKSPACE:
		return
	if _typing():
		return
	get_viewport().set_input_as_handled()
	if accept:
		UI_MOTION.press_feedback(_accept)
	_decide(accept)


## True while the focus is in a text field that holds text (the message box being written).
func _typing() -> bool:
	var focus := get_viewport().gui_get_focus_owner() if is_inside_tree() else null
	if focus is TextEdit:
		return not (focus as TextEdit).text.strip_edges().is_empty()
	if focus is LineEdit:
		return not (focus as LineEdit).text.strip_edges().is_empty()
	return false


func _decide(accepted: bool) -> void:
	if not (waiting and _decision.visible):
		return
	if is_instance_valid(_review) and _review.has_method("decide"):
		if accepted:
			UI_MOTION.pulse(self)
		_review.call("decide", accepted)
	elif accepted:
		accept_requested.emit()
	else:
		reject_requested.emit()


func _show_panel() -> void:
	if _panel_available():
		# The panel has the change now: the chat goes back to its one settled line.
		if _expanded:
			set_expanded(false)
		_review.call("request_show")


## 16:9 across the card, at most PREVIEW_MAX_H tall including the frame's own insets.
func _fit_preview() -> void:
	var box := _frame.get_theme_stylebox("panel")
	var inset := float(box.get_margin(SIDE_TOP) + box.get_margin(SIDE_BOTTOM))
	var ceiling := maxf(0.0, float(PREVIEW_MAX_H) * UI_THEME.unit(_frame) - inset)
	var tall := maxf(0.0, minf(roundf(_frame.size.x * PREVIEW_RATIO), ceiling) - inset)
	if absf(_frame.custom_minimum_size.y - tall) >= 1.0:
		_frame.custom_minimum_size.y = tall
