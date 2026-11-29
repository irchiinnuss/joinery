extends SceneTree
## The header's context ring: hidden until the provider reports usage, then filled with the
## share of the context window in use. Today's payload has no category counts, so the ring stays
## a single used/left arc and its card says "not reported". Only a complete provider-reported
## breakdown draws segments. Names, tooltips, contrast and reduced motion are covered too.

const UI_THEME := preload("res://addons/joinery/ui_theme.gd")
const UI_MOTION := preload("res://addons/joinery/ui_motion.gd")
const CATEGORY_IDS := ["instructions", "project_map", "transcript", "tool_results"]

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _texts(node: Node) -> String:
	var parts: Array[String] = []
	for label: Node in node.find_children("", "Label", true, false):
		parts.append((label as Label).text)
	return " | ".join(parts)


func _rows(card: Control) -> Dictionary:
	var rows := {}
	var grid := card.get_child(1) as GridContainer
	for index: int in range(0, grid.get_child_count(), 2):
		rows[(grid.get_child(index) as Label).text] = (grid.get_child(index + 1) as Label).text
	return rows


func _luminance(value: Color) -> float:
	var channels: Array[float] = []
	for channel: float in [value.r, value.g, value.b]:
		channels.append(
			channel / 12.92 if channel <= 0.04045 else pow((channel + 0.055) / 1.055, 2.4)
		)
	return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2]


func _contrast(a: Color, b: Color) -> float:
	var la := _luminance(a)
	var lb := _luminance(b)
	return (maxf(la, lb) + 0.05) / (minf(la, lb) + 0.05)


func _reported_categories() -> Dictionary:
	return {"instructions": 2_000, "project_map": 3_000, "transcript": 10_000, "tool_results": 16_200}


func _run() -> void:
	UI_THEME.set_pref("reduce_motion", "off")
	UI_MOTION.set_enabled(false)
	var meter_script: GDScript = load("res://addons/joinery/usage_meter.gd")
	_check(meter_script.compact(999) == "999", "Small counts stay compact")
	_check(meter_script.compact(1234) == "1.2k", "Thousands")
	_check(meter_script.compact(31_200) == "31k", "Tens of thousands")
	_check(meter_script.compact(272_000) == "272k", "Context windows")
	_check(meter_script.compact(1_000_000) == "1M", "Millions")
	_check(meter_script.exact(31_200) == "31,200", "Reported counts keep exact digits")
	_check(meter_script.exact(999) == "999", "Small exact counts need no separator")

	var host := Control.new()
	host.size = Vector2(480, 400)
	host.theme = UI_THEME.build(root)
	root.add_child(host)
	var meter: Control = meter_script.new()
	host.add_child(meter)
	var backend: Node = load("res://addons/joinery/chat_bridge.gd").new()
	host.add_child(backend)
	backend.usage_received.connect(meter.show_usage)
	await process_frame
	_check(not meter.visible, "Nothing reported, no ring")
	_check(meter.accessibility_name == "Context used", "The hidden ring still has a plain name")

	backend.call("_handle", {"kind": "execution", "model": "sol", "name": "GPT-6.1 Sol"})
	backend.call(
		"_handle",
		{
			"kind": "usage",
			"model": "sol",
			"context_used": 31_200,
			"context_window": 272_000,
			"input_tokens": 90_000,
			"output_tokens": 4_000,
			"cached_tokens": 60_000,
			"context_categories": _reported_categories(),
		}
	)
	_check(meter.visible, "Reported usage shows the ring")
	_check(is_equal_approx(meter.call("fraction"), 31_200.0 / 272_000.0), "It fills with context")
	_check(meter.tooltip_text.begins_with("Context 11% used"), "Its tooltip names the share")
	var slices: Array[Dictionary] = meter.call("segments")
	_check(slices.size() == 4, "A complete report has four category slices")
	var ids: Array[String] = []
	var shares := 0.0
	var roles: Array[String] = []
	for slice: Dictionary in slices:
		ids.append(slice["id"])
		shares += float(slice["share"])
		roles.append(slice["role"])
	_check(ids == CATEGORY_IDS, "Only Joinery's known categories, in a stable order: " + str(ids))
	_check(is_equal_approx(shares, 1.0), "The slices account for the reported context")
	_check(
		is_equal_approx(float(slices[0]["share"]), 2_000.0 / 31_200.0)
			and is_equal_approx(float(slices[3]["share"]), 16_200.0 / 31_200.0),
		"Segment values come from the reported counts"
	)
	_check(
		meter.tooltip_text.contains("Instructions 2,000")
			and meter.tooltip_text.contains("Project map 3,000")
			and meter.tooltip_text.contains("Transcript 10,000")
			and meter.tooltip_text.contains("Tool results 16,200"),
		"The tooltip names every reported segment: " + meter.tooltip_text
	)
	_check(
		meter.accessibility_name == meter.tooltip_text
			and not meter.tooltip_text.contains("not reported"),
		"Screen readers get the same complete, colour-independent description"
	)
	var card: Control = meter.call("_make_custom_tooltip", meter.tooltip_text)
	var rows := _rows(card)
	_check(rows.get("Context", "") == "31,200 of 272,000", "The card shows exact context of window")
	_check(rows.get("Window left", "") == "240,800", "The card shows the reported window's remainder")
	_check(rows.get("Instructions", "") == "2,000", "Instructions keep their reported value")
	_check(rows.get("Project map", "") == "3,000", "Project map keeps its reported value")
	_check(rows.get("Transcript", "") == "10,000", "Transcript keeps its reported value")
	_check(rows.get("Tool results", "") == "16,200", "Tool results keep their reported value")
	_check(
		rows.get("Input this session", "") == "90,000 (60,000 cached)",
		"Input with its cached part"
	)
	_check(rows.get("Output this session", "") == "4,000", "Output keeps its reported value")
	_check(rows.get("Model", "") == "GPT-6.1 Sol", "The model by name")
	card.free()

	# Details/Plain is a view of the same event, not a new report: plain drops segments and
	# category figures but keeps every real context, session and model row.
	var recorded: Dictionary = meter.get("usage").duplicate()
	meter.call("set_detailed", false)
	_check(meter.call("segments").is_empty(), "Plain view draws one arc, never category slices")
	card = meter.call("card")
	rows = _rows(card)
	for label: String in ["Instructions", "Project map", "Transcript", "Tool results"]:
		_check(rows.get(label, "") == "not reported", label + " is not shown in plain view")
	_check(rows.get("Context", "") == "31,200 of 272,000", "Plain keeps the exact context")
	_check(rows.get("Window left", "") == "240,800", "Plain keeps the reported remainder")
	_check(
		rows.get("Input this session", "") == "90,000 (60,000 cached)",
		"Plain keeps the session's input"
	)
	_check(rows.get("Output this session", "") == "4,000", "Plain keeps the session's output")
	_check(rows.get("Model", "") == "GPT-6.1 Sol", "Plain keeps the model")
	_check(not meter.tooltip_text.contains("2,000"), "Plain tooltip uses no category count")
	_check(meter.get("usage") == recorded, "Toggling does not change the recorded event")
	card.free()
	meter.call("set_detailed", true)
	_check(meter.call("segments").size() == 4, "Details restores the reported segments")
	card = meter.call("card")
	_check(_rows(card).get("Instructions", "") == "2,000", "Details restores exact counts")
	card.free()

	# Every segment colour and the undimmed track clear the non-text 3:1 threshold in both themes.
	for mode: String in ["dark", "light"]:
		UI_THEME.set_pref("theme", mode)
		var colors := UI_THEME.palette(meter)
		for role: String in roles + ["border_strong", "text", "danger"]:
			var ratio := _contrast(colors[role], colors["surface"])
			_check(ratio >= 3.0, "%s %s reads on surface at %.2f:1" % [mode, role, ratio])
		_check(colors["border_strong"].a == 1.0, "%s track is not dimmed below contrast" % mode)
	UI_THEME.set_pref("theme", "match")

	# The real bridge payload has no category report: one honest arc, four explicit unknowns.
	backend.call(
		"_handle",
		{
			"kind": "usage",
			"context_used": 31_200,
			"context_window": 272_000,
			"input_tokens": 90_000,
			"output_tokens": 4_000,
			"cached_tokens": 60_000,
		}
	)
	_check(meter.call("segments").is_empty(), "No category report means no fabricated segments")
	_check(
		is_equal_approx(meter.call("fraction"), 31_200.0 / 272_000.0),
		"The total still fills the single ring"
	)
	_check(
		meter.tooltip_text == "Context 11% used. Category breakdown not reported"
			and meter.accessibility_name == meter.tooltip_text,
		"An unavailable breakdown is named for tooltip and screen reader"
	)
	card = meter.call("_make_custom_tooltip", meter.tooltip_text)
	rows = _rows(card)
	for label: String in ["Instructions", "Project map", "Transcript", "Tool results"]:
		_check(rows.get(label, "") == "not reported", label + " is honestly not reported")
	card.free()
	for mode: bool in [true, false]:
		meter.call("set_detailed", mode)
		_check(meter.call("segments").is_empty(), "No report means no slices in either view")
		card = meter.call("card")
		rows = _rows(card)
		for label: String in ["Instructions", "Project map", "Transcript", "Tool results"]:
			_check(rows.get(label, "") == "not reported", label + " stays unknown in both views")
		_check(
			meter.tooltip_text.contains("Category breakdown not reported"),
			"A missing breakdown stays not reported in both views"
		)
		card.free()
	meter.call("set_detailed", true)

	# A partial report may show its known row, but cannot colour a partial ring.
	backend.call(
		"_handle",
		{
			"kind": "usage",
			"context_used": 100,
			"context_window": 1_000,
			"context_categories": {"instructions": 10},
		}
	)
	_check(meter.call("segments").is_empty(), "A partial category report does not segment the ring")
	card = meter.call("_make_custom_tooltip", meter.tooltip_text)
	rows = _rows(card)
	_check(rows.get("Instructions", "") == "10", "A reported category keeps its own value")
	_check(rows.get("Transcript", "") == "not reported", "Missing categories stay unknown")
	card.free()
	meter.call("set_detailed", false)
	_check(meter.call("segments").is_empty(), "A partial report never colours the plain ring")
	card = meter.call("card")
	_check(_rows(card).get("Instructions", "") == "not reported", "Plain hides known partial rows")
	card.free()
	meter.call("set_detailed", true)

	# Counts that disagree with the total are not a safe breakdown either.
	backend.call(
		"_handle",
		{
			"kind": "usage",
			"context_used": 100,
			"context_window": 1_000,
			"context_categories": {
				"instructions": 10, "project_map": 20, "transcript": 30, "tool_results": 30
			},
		}
	)
	_check(meter.call("segments").is_empty(), "Mismatched category totals do not segment the ring")

	# Later usage events keep the choice; switching itself never animates (reduced motion or not).
	meter.call("set_detailed", false)
	backend.call(
		"_handle",
		{
			"kind": "usage",
			"context_used": 31_200,
			"context_window": 100_000,
			"context_categories": _reported_categories(),
		}
	)
	_check(not meter.get("detailed"), "A new event keeps the plain view")
	_check(meter.call("segments").is_empty(), "A complete report stays plain after the choice")
	_check(meter.get("_tween") == null, "Toggling the view creates no fill tween")
	meter.call("set_detailed", true)
	_check(meter.call("segments").size() == 4, "Details still works after later events")

	# Unknown keys never become slices, and an explicit zero is a reported value, not a blank.
	backend.call(
		"_handle",
		{
			"kind": "usage",
			"context_used": 100,
			"context_window": 1_000,
			"context_categories": {
				"instructions": 0,
				"project_map": 20,
				"transcript": 30,
				"tool_results": 50,
				"memories": 900,
			},
		}
	)
	slices = meter.call("segments")
	_check(slices.size() == 4, "Unknown category keys never become slices")
	_check(
		int(slices[0]["tokens"]) == 0 and is_equal_approx(float(slices[0]["share"]), 0.0),
		"An explicit zero keeps its reported value"
	)
	card = meter.call("_make_custom_tooltip", meter.tooltip_text)
	_check(_rows(card).get("Instructions", "") == "0", "Zero is not shown as not reported")
	card.free()

	# Tokens without a context window: a neutral ring, never a measured zero percent.
	backend.call("_handle", {"kind": "usage", "input_tokens": 500, "output_tokens": 20})
	_check(meter.visible and meter.call("fraction") == 0.0, "No window, no fill")
	_check(
		meter.tooltip_text.begins_with("Context not reported")
			and meter.accessibility_name == meter.tooltip_text,
		"Token-only reports say context is not reported"
	)
	backend.call("_handle", {"kind": "usage", "context_used": 500})
	_check(
		meter.tooltip_text.begins_with("Context 500 tokens; window not reported"),
		"A context count without its window says exactly that"
	)
	backend.call("_handle", {"kind": "usage", "context_window": 100_000, "input_tokens": 1})
	_check(meter.tooltip_text.begins_with("Context not reported"), "A missing used count is not 0%")

	# Near the limit the ring warns (danger colour from 90%).
	backend.call("_handle", {"kind": "usage", "context_used": 95, "context_window": 100})
	_check(meter.call("fraction") >= meter.get("NEAR_FULL"), "Near the limit")

	# Reduce motion wins even when a caller explicitly enabled motion: no tween, final value now.
	UI_THEME.set_pref("reduce_motion", "on")
	UI_MOTION.set_enabled(true)
	backend.call("_handle", {"kind": "usage", "context_used": 25, "context_window": 100})
	backend.call("_handle", {"kind": "usage", "context_used": 50, "context_window": 100})
	_check(not UI_MOTION.is_enabled(), "The reduced-motion preference disables animation")
	_check(
		is_equal_approx(float(meter.get("_shown")), 0.5),
		"Reduced motion jumps to the reported fill"
	)
	_check(meter.get("_tween") == null, "Reduced motion creates no fill tween")
	UI_THEME.set_pref("reduce_motion", "off")
	UI_MOTION.set_enabled(false)

	# A report with nothing in it, or a new session, hides it and forgets its categories.
	backend.call("_handle", {"kind": "usage"})
	_check(not meter.visible, "An empty report hides the ring")
	_check(meter.call("segments").is_empty(), "An empty report clears old segments")
	backend.call("_handle", {"kind": "usage", "context_used": 10, "context_window": 100})
	backend.call("start", "", "", "", "")
	_check(not meter.visible, "A new session starts over")

	# T4: an optional budget forecast. It is absent until a caller supplies an estimate, and
	# the number is never dressed up as provider-reported data.
	backend.call("_handle", {"kind": "usage", "context_used": 31_200, "context_window": 272_000})
	var forecast_label: Label = meter.get("_forecast_label")
	var square: float = UI_THEME.control_h(meter, "sm")
	_check(not meter.call("has_forecast"), "No estimate is available by default")
	_check(meter.call("forecast_line") == "", "No estimate means no line text")
	_check(not forecast_label.visible, "The forecast line is hidden by default")
	_check(
		is_equal_approx(meter.custom_minimum_size.y, square),
		"With no forecast the ring keeps its square"
	)
	card = meter.call("card")
	_check(not _rows(card).has("After this change"), "No forecast row by default")
	card.free()
	_check(not meter.tooltip_text.contains("estimate"), "No estimate in the default tooltip")

	# The rough rule is documented and deliberately approximate: ceil(characters / 4).
	_check(meter_script.estimate_from_diff("") == 0, "An empty diff estimates no tokens")
	_check(meter_script.estimate_from_diff("abcd") == 1, "Four characters, one token")
	_check(meter_script.estimate_from_diff("abcde") == 2, "The rule rounds up")
	_check(meter_script.estimate_from_diff("abcdefgh") == 2, "Eight characters, two tokens")

	var estimate := 49_800
	meter.call("set_forecast", estimate, "this change's diff")
	var line: String = meter.call("forecast_line")
	_check(meter.call("has_forecast"), "A supplied estimate is available")
	_check(
		forecast_label.visible and forecast_label.text == "≈" + meter_script.compact(estimate)
			and forecast_label.tooltip_text == line,
		"A compact figure sits under the ring; the full labelled line is its tooltip"
	)
	_check(
		line.begins_with("After this change ≈ " + meter_script.compact(estimate) + " tokens left"),
		"The line names the rough number of tokens left: " + line
	)
	_check(
		line.contains("estimate")
			and line.contains("not a provider count")
			and line.contains("this change's diff")
			and line.contains("roughly 4 characters per token"),
		"The line says estimate from the diff, not a provider count: " + line
	)
	_check(
		meter.tooltip_text.contains(line) and meter.accessibility_name == meter.tooltip_text,
		"Screen readers get the same labelled estimate"
	)
	_check(
		meter.custom_minimum_size.y > square,
		"The forecast reserves its own quiet line under the ring"
	)
	card = meter.call("card")
	_check(_rows(card).get("After this change", "") == line, "The card carries the same estimate")
	card.free()

	# A new usage event forgets the old estimate; it belongs to that pending diff only.
	backend.call(
		"_handle",
		{
			"kind": "usage",
			"context_used": 31_200,
			"context_window": 272_000,
			"context_categories": _reported_categories(),
		}
	)
	_check(not meter.call("has_forecast"), "A new usage event forgets the previous estimate")
	_check(not forecast_label.visible and meter.call("forecast_line") == "", "No stale line remains")
	meter.call("set_forecast", estimate, "this change's diff")

	# The forecast changes no report: Plain draws no slices, Details draws only the reported
	# four, and neither view changes the estimate's wording.
	meter.call("set_detailed", false)
	_check(meter.call("segments").is_empty(), "Plain draws no category slices with a forecast")
	card = meter.call("card")
	rows = _rows(card)
	for label: String in ["Instructions", "Project map", "Transcript", "Tool results"]:
		_check(rows.get(label, "") == "not reported", label + " stays unknown in Plain with a forecast")
	_check(rows.get("After this change", "") == line, "Plain keeps the labelled forecast row")
	_check(meter.tooltip_text.contains(line), "Plain keeps the forecast wording")
	card.free()
	meter.call("set_detailed", true)
	_check(meter.call("segments").size() == 4, "Details still draws the four reported segments")
	card = meter.call("card")
	rows = _rows(card)
	_check(rows.get("Instructions", "") == "2,000", "The reported count is unchanged")
	_check(rows.get("After this change", "") == line, "Details keeps the same forecast row")
	card.free()

	# Clearing, a zero estimate or a negative one never leave a fake number behind.
	meter.call("clear_forecast")
	_check(
		not meter.call("has_forecast") and not forecast_label.visible,
		"clear_forecast hides the line"
	)
	_check(meter.call("forecast_line") == "", "A cleared forecast has no text")
	card = meter.call("card")
	_check(not _rows(card).has("After this change"), "A cleared forecast has no card row")
	card.free()
	_check(not meter.tooltip_text.contains("estimate"), "A cleared forecast leaves no estimate text")
	_check(
		is_equal_approx(meter.custom_minimum_size.y, square),
		"Clearing the forecast restores the ring's square"
	)
	meter.call("set_forecast", 0, "this change's diff")
	_check(not meter.call("has_forecast") and not forecast_label.visible, "Zero is never shown")
	meter.call("set_forecast", -5, "this change's diff")
	_check(not meter.call("has_forecast"), "A negative estimate is ignored")

	# Both themes and a narrow header keep the same honest label and the same reported ring.
	meter.call("set_forecast", estimate, "")
	_check(
		meter.call("forecast_line").contains("this change's diff"),
		"An unnamed source still says the change's diff"
	)
	for mode: String in ["dark", "light"]:
		UI_THEME.set_pref("theme", mode)
		await process_frame
		_check(
			forecast_label.visible and forecast_label.tooltip_text == meter.call("forecast_line"),
			mode + " theme keeps the labelled estimate"
		)
	UI_THEME.set_pref("theme", "match")
	host.size = Vector2(340, 400)
	await process_frame
	_check(forecast_label.visible, "A narrow header keeps the forecast line")
	_check(meter.call("segments").size() == 4, "A narrow header invents no category segments")
	host.size = Vector2(480, 400)
	await process_frame

	# Reduced motion still shows the label; the forecast never starts a fill tween.
	UI_THEME.set_pref("reduce_motion", "on")
	UI_MOTION.set_enabled(true)
	backend.call("_handle", {"kind": "usage", "context_used": 31_200, "context_window": 272_000})
	meter.call("set_forecast", estimate, "this change's diff")
	_check(forecast_label.visible and meter.call("forecast_line") == line, "Reduced motion keeps it")
	_check(meter.get("_tween") == null, "The forecast creates no fill tween")
	UI_THEME.set_pref("reduce_motion", "off")
	UI_MOTION.set_enabled(false)

	# Under a reply, the timing details say about how many tokens this turn used, as a
	# separate quiet line from the model/effort route. Sparse session totals stay approximate.
	var transcript: Control = load("res://addons/joinery/chat_history.gd").new()
	host.add_child(transcript)
	transcript.size = Vector2(480, 400)
	await process_frame
	transcript.call("note_usage", {"input_tokens": 1000, "output_tokens": 100})
	transcript.call("start_usage")
	transcript.call("note_usage", {"input_tokens": 4500, "output_tokens": 600})
	transcript.call("add_message", "Journeyman", "Done.")
	transcript.call(
		"show_timing",
		{
			"outcome": "done",
			"total_ms": 10000,
			"model": "sol",
			"mode": "auto",
			"effort": "high",
			"phases_ms": {"precheck": 1000},
		}
	)
	var details: Label = transcript.get("_messages")[-1]["details"]
	var lines: PackedStringArray = details.text.split("\n")
	_check(lines.has("About 4k tokens this turn"), "Turn tokens from the totals: " + details.text)
	_check(
		details.text.count("High") == 1,
		"Effort is said once, not repeated by the token line: " + details.text
	)

	transcript.queue_free()
	backend.queue_free()
	host.queue_free()
	await process_frame
	print("usage meter: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)
