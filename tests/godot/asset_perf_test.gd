extends SceneTree
## The Assets view stays responsive with a big project, headless: a listing of 750 models
## (or the one JOINERY_ASSET_PERF_JSON names, a saved `joinery workspace` output) is parsed
## off the main thread and its rows are built a few per frame over many frames, so no frame
## holds the editor while the list fills, and choosing assets never blocks. Prints the time
## to the first rows, the total, the longest frame and the slowest press.

const WORKSPACE := preload("res://addons/joinery/tool_workspace.gd")
## Longest a main-thread frame may take while the list loads or an asset is chosen (ms).
## Shared CI machines vary a lot, so the default only catches a list built in one go (that
## took seconds); JOINERY_ASSET_PERF_BUDGET_MS sets a tighter one for a measuring run.
const BUDGET_MS := 250.0

var _failed := false


func _initialize() -> void:
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _synthetic(count: int) -> String:
	var families := ["hat", "hair", "beard", "tree", "bush", "pool", "garden", "robot"]
	var assets: Array = []
	for index: int in count:
		var family: String = families[index % families.size()]
		var folder: Array = ["kits"] if index % 5 == 0 else []
		var path := "art/sources/%s%s_%d.blend" % ["kits/" if folder else "", family, index]
		var model := "art/models/%s_%d.glb" % [family, index]
		var option := {"tool": "blender", "name": "Blender", "path": path, "available": true}
		(
			assets
			. append(
				{
					"path": path,
					"tool": "blender",
					"origin": "tool-created",
					"integrity": "in sync",
					"kind": "model",
					"parts": [model],
					"part_of": "",
					"pending": "",
					"open_options": [option],
					"previews": [],
					"folder": folder,
					"family": family,
					"tags": ["prop", family, "blender"],
				}
			)
		)
		(
			assets
			. append(
				{
					"path": model,
					"tool": "blender",
					"kind": "model",
					"parts": [],
					"part_of": path,
					"pending": "",
					"open_options": [],
					"previews": [],
				}
			)
		)
	var tool := {"id": "blender", "name": "Blender", "enabled": true, "status": "ready"}
	return JSON.stringify({"tools": [tool], "assets": assets, "issues": [], "stamp": "s1"})


func _run() -> void:
	root.size = Vector2i(1200, 800)
	var source := OS.get_environment("JOINERY_ASSET_PERF_JSON")
	var text := FileAccess.get_file_as_string(source) if not source.is_empty() else ""
	if text.is_empty():
		text = _synthetic(750)
	var budget := BUDGET_MS
	if not OS.get_environment("JOINERY_ASSET_PERF_BUDGET_MS").is_empty():
		budget = OS.get_environment("JOINERY_ASSET_PERF_BUDGET_MS").to_float()
	var workspace: WORKSPACE = WORKSPACE.new()
	root.add_child(workspace)
	workspace.set_anchors_and_offsets_preset(Control.PRESET_FULL_RECT)
	await process_frame
	# Only the listing handed in below: no workspace command.
	workspace.set("_refresh_elapsed", -1.0e9)
	var started := Time.get_ticks_usec()
	var first_rows := -1.0
	var longest := 0.0
	var last := started
	workspace.receive_listing(text)
	var frames := 0
	while frames < 2000:
		await process_frame
		frames += 1
		var now := Time.get_ticks_usec()
		longest = maxf(longest, (now - last) / 1000.0)
		last = now
		if first_rows < 0.0 and workspace._assets.item_count > 0:
			first_rows = (now - started) / 1000.0
		if workspace.is_listing_ready():
			break
	var total := (Time.get_ticks_usec() - started) / 1000.0
	print(
		(
			"assets perf: %d rows, first rows %.0f ms, total %.0f ms, longest frame %.1f ms"
			% [workspace._assets.item_count, first_rows, total, longest]
		)
	)
	_check(workspace.is_listing_ready(), "The list finished filling")
	_check(workspace._assets.item_count > 0, "Rows were built")
	_check(frames > 3, "The rows fill over several frames, not one: %d" % frames)
	_check(longest <= budget, "Longest frame %.1f ms is over %.0f ms" % [longest, budget])

	# Choosing assets: each press returns quickly; a model loads in the background.
	var slowest := 0.0
	for index: int in mini(10, workspace._rows.size()):
		var before := Time.get_ticks_usec()
		workspace._select(index)
		slowest = maxf(slowest, (Time.get_ticks_usec() - before) / 1000.0)
		await process_frame
	print("assets perf: slowest press %.1f ms" % slowest)
	_check(slowest <= budget, "Pressing an asset took %.1f ms" % slowest)
	workspace.queue_free()
	await process_frame
	print("assets perf: ", "FAILED" if _failed else "ok")
	quit(1 if _failed else 0)
