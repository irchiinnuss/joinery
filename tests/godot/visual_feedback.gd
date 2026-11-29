extends RefCounted
## Second-round visual states for the implemented handoff (P1) and truthful context ring (P4).
## Copied beside visual_sidebar_test.gd by run_visual_suite.py; [param suite] is that test.


## The card's one handoff action with the keyboard focus: no duplicate decision controls.
static func handoff_focus(suite: Variant, light: bool, width: int, chat: Control) -> void:
	var card: Control = chat.get("_transcript").call("current_card")
	if card == null:
		return
	var row: Control = card.call("review_row")
	if row.has_method("set_expanded"):
		row.call("set_expanded", true)
		await suite._frames(3)
		await suite._shot("review-handoff-expanded", light, width, chat)
	var action: Control = row.get("_open")
	if action == null or not action.visible:
		return
	action.grab_focus()
	await suite._frames(2)
	await suite._shot("review-handoff-focus", light, width, chat)
	action.release_focus()


## A truthful segmented ring: all four categories are reported and their counts add to context.
static func usage_segmented(
	suite: Variant, light: bool, width: int, chat: Control, host: Control
) -> void:
	var meter: Control = chat.get("_header").get("usage")
	meter.call("show_usage", {
		"model_name": "GPT-6.1 Sol",
		"context_used": 61400,
		"context_window": 272000,
		"context_categories": {
			"instructions": 4200,
			"project_map": 8300,
			"transcript": 32100,
			"tool_results": 16800,
		},
		"input_tokens": 182000,
		"output_tokens": 6300,
		"cached_tokens": 140000,
	})
	await suite._frames(4)
	var card := PanelContainer.new()
	card.theme_type_variation = "JoineryHoverCard"
	card.theme = chat.theme
	card.add_child(meter.call("card"))
	host.add_child(card)
	await suite._frames()
	card.size = card.get_combined_minimum_size()
	var corner := meter.get_global_rect()
	card.global_position = Vector2(
		maxf(8.0, corner.end.x - card.get_combined_minimum_size().x), corner.end.y + 4.0
	)
	await suite._shot("usage-segmented", light, width, chat)
	# The forecast is an estimate from the pending diff, never a provider count.
	meter.call("set_forecast", 49800, "this change's diff")
	await suite._frames(3)
	await suite._shot("usage-forecast", light, width, chat)
	meter.call("clear_forecast")
	# The Plain switch is a view of the same event: no segments and no invented numbers.
	var switch: Button = chat.get("_header").get("detail_switch")
	if switch != null:
		switch.set_pressed(not switch.button_pressed)
		await suite._frames(4)
		await suite._shot("usage-plain", light, width, chat)
		switch.set_pressed(not switch.button_pressed)
		await suite._frames(2)
	card.queue_free()
	meter.call("show_usage", {})
	await suite._frames(2)
