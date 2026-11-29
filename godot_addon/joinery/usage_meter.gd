@tool
# gdlint: disable=max-public-methods
extends Control
## A quiet ring in the sidebar header that fills with the context Journeyman's conversation
## holds. Hovering shows a card: context used of the model's window, this session's tokens
## (input with the cached part, output) and the model. It shows only what the provider reports
## (Codex token usage, Claude Code's stream-json usage, ACP agents that send usage) and stays
## hidden while nothing is reported. It never polls: [method show_usage] is fed by the chat
## bridge's usage events.
##
## The bridge's current payload has no category breakdown, so its ring is one honest used/left
## arc. A provider may add `context_categories` with integer token counts for the four keys in
## [constant CATEGORIES]. Only a complete, consistent breakdown draws segments; partial,
## estimated or mismatched counts never become coloured slices. The card says "not reported"
## for every category it does not know.
##
## The ring is muted; its track turns the danger colour from 90% full, when the conversation is
## close to the model's limit. Fill changes ease out over UI_MOTION's "base" duration.
##
## [member detailed] is the header switch's view of this same data: detailed draws a complete
## report's segments and exact card counts; plain draws one used/left arc and leaves category rows
## "not reported". It changes presentation only, never the event recorded or sent by the bridge.
##
## An optional forecast ([method set_forecast]) adds one quiet line under the ring and one card row.
## It is always labelled as an estimate from the change's diff, never as a provider count, uses a
## rough count that claims no precision, and is forgotten on the next usage event. It never adds
## category segments or changes what either view says about reported counts.

## The header's Details/Plain switch changed the view. Presentation only.
signal detail_mode_changed(detailed: bool)

const UI_THEME := preload("ui_theme.gd")
const UI_MOTION := preload("ui_motion.gd")
const STYLE := preload("sidebar_style.gd")
## From this share of the window the ring warns.
const NEAR_FULL := 0.9
## The deliberately rough rule behind [method estimate_from_diff], stated in the forecast label.
const FORECAST_CHARS_PER_TOKEN := 4
const FORECAST_RULE := "roughly 4 characters per token"
## Used when a caller does not name a more specific source for its estimate.
const FORECAST_SOURCE := "this change's diff"
## Room for the quiet caption, so it wraps as a line instead of a narrow column under the ring.
const FORECAST_LABEL_WIDTH := 220.0
## The only category slices Joinery can name. The roles are theme colours with at least 4.5:1
## contrast on every sidebar surface; the card and accessible description identify them without
## relying on colour alone.
const CATEGORIES := [
	{"id": "instructions", "label": "Instructions", "role": "accent"},
	{"id": "project_map", "label": "Project map", "role": "success"},
	{"id": "transcript", "label": "Transcript", "role": "text"},
	{"id": "tool_results", "label": "Tool results", "role": "text_muted"},
]

## The latest usage event ({} = none reported).
var usage: Dictionary = {}
## Detailed draws a complete report's segments and exact counts; plain draws one arc and leaves
## every category row "not reported". Missing data stays unknown in either view.
var detailed := true
var _shown := 0.0
var _tween: Tween
var _category_counts := {}
var _breakdown_complete := false
## The forecast is separate from [member usage]: it is an estimate, not a provider report.
var _forecast_set := false
var _forecast_tokens := 0
var _forecast_source := ""
var _forecast_label: Label


func _init() -> void:
	hide()
	mouse_filter = Control.MOUSE_FILTER_STOP
	focus_mode = Control.FOCUS_NONE
	size_flags_vertical = Control.SIZE_SHRINK_CENTER
	accessibility_name = "Context used"
	_forecast_label = _text("", "JoineryCaption")
	# The compact figure lives under the ring, inside its square: no wider than the ring itself.
	_forecast_label.add_theme_font_size_override("font_size", UI_THEME.font_size(self, "caption") - 2)
	_forecast_label.mouse_filter = Control.MOUSE_FILTER_IGNORE
	_forecast_label.horizontal_alignment = HORIZONTAL_ALIGNMENT_CENTER
	_forecast_label.autowrap_mode = TextServer.AUTOWRAP_WORD_SMART
	_forecast_label.hide()
	add_child(_forecast_label)
	resized.connect(_position_forecast)
	STYLE.on_theme(
		self,
		func() -> void:
			_apply_size()
			queue_redraw()
	)


## Show [param event] (chat_bridge.gd's usage event); {} or an event with nothing reported
## hides the ring. Token totals without a context window leave a neutral ring and explicitly say
## that context is not reported, rather than drawing a fake zero percent.
func show_usage(event: Dictionary) -> void:
	# The estimate belonged to the pending diff before this event; it must not outlive it.
	clear_forecast()
	usage = event.duplicate()
	var reported := (
		_count("context_used") > 0 or _count("input_tokens") > 0 or _count("output_tokens") > 0
	)
	if not reported:
		usage = {}
		_category_counts = {}
		_breakdown_complete = false
		accessibility_name = "Context used"
		tooltip_text = ""
		hide()
		return
	_read_categories()
	accessibility_name = description()
	tooltip_text = description()
	var target := fraction()
	if not visible:
		_shown = target
		UI_MOTION.enter(self)
		queue_redraw()
		return
	if _tween != null and _tween.is_valid():
		_tween.kill()
	if not UI_MOTION.is_enabled() or not is_inside_tree():
		_shown = target
		queue_redraw()
		return
	_tween = create_tween().set_trans(Tween.TRANS_CUBIC).set_ease(Tween.EASE_OUT)
	_tween.tween_method(_set_shown, _shown, target, UI_MOTION.duration("base"))


## Switch how the same event is shown: [param value] false is plain (one arc, category rows not
## shown). No animation and no change to [member usage]; the choice survives later events and
## theme rebuilds because it lives on this control.
func set_detailed(value: bool) -> void:
	if detailed == value:
		return
	detailed = value
	if not usage.is_empty():
		accessibility_name = description()
		tooltip_text = accessibility_name
	queue_redraw()
	detail_mode_changed.emit(detailed)


## Show an optional estimate of the tokens left after the pending change. The meter cannot see
## the diff, so [param estimated_tokens] comes from the caller and [param source] names where it
## came from (shown on the line and in the card). A non-positive number means no estimate: nothing
## is shown, never a fake zero. A later [method show_usage] forgets the estimate.
func set_forecast(estimated_tokens: int, source: String) -> void:
	if estimated_tokens <= 0:
		clear_forecast()
		return
	_forecast_set = true
	_forecast_tokens = estimated_tokens
	_forecast_source = source
	_refresh_forecast()


## Remove the estimate: its line, its card row and the space it took all go away.
func clear_forecast() -> void:
	if not _forecast_set and _forecast_tokens == 0 and _forecast_source.is_empty():
		return
	_forecast_set = false
	_forecast_tokens = 0
	_forecast_source = ""
	_refresh_forecast()


## True only while an estimate is available. No estimate means no line and no card row.
func has_forecast() -> bool:
	return _forecast_set


## The one forecast line, for the quiet label under the ring, the card and screen readers. It
## plainly says the number is an estimate from the change's diff, not a provider count.
func forecast_line() -> String:
	if not has_forecast():
		return ""
	var source := _forecast_source if not _forecast_source.is_empty() else FORECAST_SOURCE
	return "After this change ≈ %s tokens left — estimate from %s (%s), not a provider count." % [
		compact(_forecast_tokens), source, FORECAST_RULE
	]


## A caller that has the pending diff text can turn it into a deliberately rough estimate with
## this documented rule: ceil(characters / FORECAST_CHARS_PER_TOKEN). It is never a provider count.
static func estimate_from_diff(diff_text: String) -> int:
	return ceili(float(diff_text.length()) / float(FORECAST_CHARS_PER_TOKEN))


## The share of the context window in use, 0 when the window is not reported.
func fraction() -> float:
	var window := _count("context_window")
	return clampf(float(_count("context_used")) / window, 0.0, 1.0) if window > 0 else 0.0


## One line for the hover card. A missing context count is not a measured zero.
func summary() -> String:
	if _count("context_window") > 0 and _count("context_used") > 0:
		return "Context %d%% used" % roundi(fraction() * 100.0)
	if _count("context_window") > 0:
		return "Context not reported"
	if _count("context_used") > 0:
		return "Context %s tokens; window not reported" % compact(_count("context_used"))
	return "Context not reported"


## The same facts for the tooltip and screen readers, including each category or an explicit
## unavailable state. No locally estimated shares are included.
func description() -> String:
	var text := summary()
	if not detailed:
		var state := "not reported" if not _breakdown_complete else "not shown"
		text += ". Category breakdown " + state
	elif not _breakdown_complete:
		text += ". Category breakdown not reported"
	else:
		var parts := PackedStringArray()
		for category: Dictionary in CATEGORIES:
			parts.append("%s %s" % [category["label"], exact(_category_counts[category["id"]])])
		text += ". " + "; ".join(parts)
	# The estimate is added equally in both views: a view change never changes its meaning.
	if has_forecast():
		text += ". " + forecast_line()
	return text


## Normalised slices for a complete provider-reported breakdown, in [constant CATEGORIES] order.
## Empty means the ring must stay a single used/left arc.
func segments() -> Array[Dictionary]:
	if not detailed or not _breakdown_complete:
		return []
	var result: Array[Dictionary] = []
	for category: Dictionary in CATEGORIES:
		var count := int(_category_counts[category["id"]])
		result.append(
			{
				"id": category["id"],
				"label": category["label"],
				"role": category["role"],
				"tokens": count,
				"share": float(count) / float(_count("context_used")),
			}
		)
	return result


## The hover card: context, category reports, this session's tokens and the model, as label and
## value rows. Counts that are absent stay "not reported", including all four with today's bridge.
func card() -> Control:
	var column := VBoxContainer.new()
	column.theme_type_variation = "JoineryTight"
	# A tooltip lives in its own window: carry the sidebar's theme along.
	var owner_control := get_parent_control()
	while owner_control != null and owner_control.theme == null:
		owner_control = owner_control.get_parent_control()
	if owner_control != null:
		column.theme = owner_control.theme
	column.add_child(_text(summary(), ""))
	var rows := GridContainer.new()
	rows.columns = 2
	rows.add_theme_constant_override("h_separation", UI_THEME.space(self, 4))
	column.add_child(rows)
	if _count("context_used") > 0:
		var context := exact(_count("context_used"))
		if _count("context_window") > 0:
			context += " of " + exact(_count("context_window"))
			_row(rows, "Window left", exact(maxi(0, _count("context_window") - _count("context_used"))))
		_row(rows, "Context", context)
	for category: Dictionary in CATEGORIES:
		var value := "not reported"
		if detailed:
			var count := int(_category_counts.get(category["id"], -1))
			if count >= 0:
				value = exact(count)
		_row(rows, category["label"], value)
	if _count("input_tokens") > 0:
		var input := exact(_count("input_tokens"))
		if _count("cached_tokens") > 0:
			input += " (%s cached)" % exact(_count("cached_tokens"))
		_row(rows, "Input this session", input)
	if _count("output_tokens") > 0:
		_row(rows, "Output this session", exact(_count("output_tokens")))
	var model := str(usage.get("model_name", ""))
	if model.is_empty():
		model = str(usage.get("model", ""))
	if not model.is_empty():
		_row(rows, "Model", model)
	if has_forecast():
		_row(rows, "After this change", forecast_line())
	return column


func _make_custom_tooltip(_for_text: String) -> Object:
	return card()


## Read only explicit provider counts. Presence makes zero a reported category; absent or invalid
## values do not. A slice needs the whole breakdown to add up to the reported context and fit the
## reported window, so there is no invented remainder and no misleading overflow.
func _read_categories() -> void:
	_category_counts = {}
	_breakdown_complete = false
	var raw: Variant = usage.get("context_categories", {})
	if not raw is Dictionary:
		return
	var total := 0
	for category: Dictionary in CATEGORIES:
		var key: String = category["id"]
		if not raw.has(key):
			return
		var value: Variant = raw[key]
		if typeof(value) not in [TYPE_INT, TYPE_FLOAT]:
			return
		var number := float(value)
		if number < 0.0 or not is_equal_approx(number, roundf(number)):
			return
		var count := int(number)
		_category_counts[key] = count
		total += count
	var used := _count("context_used")
	var window := _count("context_window")
	_breakdown_complete = (
		used > 0
		and window > 0
		and used <= window
		and total == used
		and _category_counts.size() == CATEGORIES.size()
	)


## 1234 -> "1.2k", 272000 -> "272k", 1000000 -> "1M".
static func compact(count: int) -> String:
	if count >= 1_000_000:
		return _trim("%.1f" % (count / 1_000_000.0)) + "M"
	if count >= 10_000:
		return "%dk" % roundi(count / 1000.0)
	if count >= 1000:
		return _trim("%.1f" % (count / 1000.0)) + "k"
	return str(count)


## Exact reported counts keep their digits, grouped for reading.
static func exact(count: int) -> String:
	var digits := str(count)
	var grouped := ""
	for index: int in digits.length():
		if index > 0 and (digits.length() - index) % 3 == 0:
			grouped += ","
		grouped += digits[index]
	return grouped


static func _trim(number: String) -> String:
	return number.trim_suffix(".0")


func _row(grid: GridContainer, name: String, value: String) -> void:
	grid.add_child(_text(name, "JoineryCaption"))
	var figure := _text(value, "JoineryNumeric")
	figure.horizontal_alignment = HORIZONTAL_ALIGNMENT_RIGHT
	figure.size_flags_horizontal = Control.SIZE_EXPAND_FILL
	grid.add_child(figure)


## A card label at its full width: the card sizes to its text, nothing ellipsizes.
static func _text(value: String, variation: String) -> Label:
	var label := Label.new()
	label.text = value
	label.theme_type_variation = variation
	return label


func _count(key: String) -> int:
	return maxi(0, int(usage.get(key, 0)))


## Keep the forecast's meaning in one place: the label, the card row and the accessible text all
## come from forecast_line(). Toggling Detail/Plain emits the same line either way.
func _refresh_forecast() -> void:
	_forecast_label.text = forecast_line()
	_forecast_label.visible = has_forecast()
	if not usage.is_empty():
		accessibility_name = description()
		tooltip_text = accessibility_name
	_apply_size()


## The ring keeps its square at the top; the forecast adds a wrapped caption below it. The
## caption gets enough width to read as a line rather than a narrow column; with no estimate the
## control keeps its original square and the caption takes no room at all.
func _apply_size() -> void:
	var side := float(UI_THEME.control_h(self, "sm"))
	# Only height may grow: a caption that widened the meter would widen the whole dock.
	custom_minimum_size = Vector2(
		side, side + (float(UI_THEME.control_h(self, "xs")) if has_forecast() else 0.0)
	)
	_position_forecast()
	queue_redraw()


func _forecast_height(width: float) -> float:
	var font := _forecast_label.get_theme_font("font")
	if font == null:
		return float(UI_THEME.control_h(self, "xs"))
	var font_size := _forecast_label.get_theme_font_size("font_size")
	return font.get_string_size(forecast_line(), HORIZONTAL_ALIGNMENT_LEFT, roundi(width), font_size).y


func _position_forecast() -> void:
	if not has_forecast():
		return
	var side := float(UI_THEME.control_h(self, "sm"))
	_forecast_label.position = Vector2(0.0, side)
	_forecast_label.size = Vector2(size.x, maxf(0.0, size.y - side))
	_forecast_label.text = "≈%s" % compact(_forecast_tokens)
	_forecast_label.tooltip_text = forecast_line()


func _set_shown(value: float) -> void:
	_shown = value
	queue_redraw()


func _draw() -> void:
	var unit := UI_THEME.unit(self)
	var width := maxf(1.5, roundf(unit * 2.0))
	var side := float(UI_THEME.control_h(self, "sm"))
	var radius := minf(size.x, side) * 0.32
	# With a forecast the caption lives below the ring, so the ring stays in the top-right square.
	var center := Vector2(size.x - side / 2.0, side / 2.0) if has_forecast() else size / 2.0
	# A full, clearly drawn track: the ring reads as a gauge filling up, never as a spinner.
	# border_strong is tested at 3:1 on every surface; dimming it with alpha would lose that.
	var track := UI_THEME.color(self, "danger" if _shown >= NEAR_FULL else "border_strong")
	draw_arc(center, radius, 0.0, TAU, 48, track, width, true)
	if _shown <= 0.0:
		return
	var slices := segments()
	if slices.is_empty():
		var role := "danger" if _shown >= NEAR_FULL else "text"
		var start := -PI / 2.0
		draw_arc(
			center, radius, start, start + TAU * _shown, 48, UI_THEME.color(self, role), width, true
		)
		return
	# Small breaks make the categories visible without turning the gauge into a pie chart. The
	# accessible description carries the exact boundaries for slices too small to see.
	var gap := minf(0.035, TAU / float(slices.size() * 8))
	var start := -PI / 2.0
	var remaining := TAU * _shown
	for segment: Dictionary in slices:
		var sweep := minf(TAU * float(segment["share"]), maxf(0.0, remaining))
		if sweep > gap * 2.0:
			draw_arc(
				center,
				radius,
				start + gap,
				start + sweep - gap,
				maxi(3, ceili(sweep * 8.0)),
				UI_THEME.color(self, str(segment["role"])),
				width,
				true
			)
		start += TAU * float(segment["share"])
		remaining -= TAU * float(segment["share"])
