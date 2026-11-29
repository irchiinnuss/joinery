extends RefCounted
## The visual suite's adaptive text-diff states: split columns and folded context in the Review
## panel. Copied beside visual_editor_test.gd by run_visual_suite.py; [param suite] is that test.


static func states(suite: Variant, panel: Control, dock: Control) -> void:
	var diff_view: Control = panel.get("_media").call("diff_view")
	if diff_view == null or not diff_view.has_method("mode_button"):
		return
	diff_view.call("mode_button", "split").pressed.emit()
	await suite._frames(4)
	var split: Control = diff_view.get("_split_view")
	suite._check(
		split.get_global_rect().size.y > 40.0
		and diff_view.get("_before").get_global_rect().size.y > 20.0,
		"Split diff readers fill the review column"
	)
	await suite._shot("review-text-split", [panel, dock])
	diff_view.call("fold_button").pressed.emit()
	await suite._frames(4)
	await suite._shot("review-text-folded", [panel, dock])
	var density: Button = diff_view.call("density_button")
	if density != null:
		density.set_pressed(not density.button_pressed)
		await suite._frames(4)
		await suite._shot("review-text-dense", [panel, dock])
		density.set_pressed(not density.button_pressed)
	diff_view.call("mode_button", "unified").pressed.emit()
	diff_view.call("fold_button").pressed.emit()
