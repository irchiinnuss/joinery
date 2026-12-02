@tool
extends EditorPlugin

var _failed := false
## Set once the editor's first file scan has ended. The editor restores its dock layout in
## that same step, pumping frames while it does, so a check that runs earlier sees the
## bottom panel reordered under it.
var _layout_ready := false


func _enter_tree() -> void:
	# Connected after the editor's own handler, so this runs once the layout is restored.
	EditorInterface.get_resource_filesystem().sources_changed.connect(
		func(_exist: bool) -> void: _layout_ready = true, CONNECT_ONE_SHOT
	)
	_run.call_deferred()


func _check(condition: bool, message: String) -> void:
	if not condition:
		push_error(message)
		_failed = true


func _event(plugin: EditorPlugin, payload: Dictionary, targets: Array = []) -> Dictionary:
	var selection: Array = []
	for id: String in targets:
		selection.append({"id": id})
	return {"payload": payload, "context": plugin._editor_context(selection), "targets": targets}


func _run() -> void:
	var deadline := Time.get_ticks_msec() + 180000
	while not _layout_ready and Time.get_ticks_msec() < deadline:
		await get_tree().process_frame
	_check(_layout_ready, "The editor finishes loading its layout")
	await get_tree().create_timer(1.0).timeout
	var plugin: EditorPlugin
	for node: Node in get_tree().root.find_children("*", "EditorPlugin", true, false):
		if node.get_script() == load("res://addons/joinery/plugin.gd"):
			plugin = node as EditorPlugin
	_check(plugin != null, "Joinery plugin must load")
	if plugin == null:
		get_tree().quit(1)
		return
	_capture_handoff(plugin)
	_part_picking(plugin)
	await _review_layout(plugin)
	await _accepted_model_preview(plugin)
	var box := {
		"summary": "Create a one metre box",
		"operations": [{"operation": "create_box", "name": "ReviewBox", "size": [1, 1, 1]}]
	}
	if OS.get_environment("JOINERY_EMPTY_SCENE") == "1":
		await _empty_scene(plugin, box)
	else:
		await _play_staged_script(plugin)
		await _existing_scene(plugin, box)
		await _scene_2d_editor(plugin)
	# This fixture exits the SceneTree directly rather than using the editor's
	# window-close flow. Drain owned preview viewports before renderer shutdown.
	plugin._workspace._clear_preview()
	plugin._close_review("", "info")
	plugin._chat.close()
	await get_tree().process_frame
	await get_tree().process_frame
	RenderingServer.force_draw()
	print("editor scene edits: ", "FAILED" if _failed else "ok")
	get_tree().quit(1 if _failed else 0)


func _capture_handoff(plugin: EditorPlugin) -> void:
	var watch := plugin.get_node("JoineryPlayed")
	var listener: EditorDebuggerPlugin = watch.get("_listener")
	var dock: Control = plugin._dock
	var prompt: TextEdit = dock.get("_prompt")
	prompt.text = "Draft before play"
	_check(listener.call("_has_capture", "joinery"), "The editor hears Joinery gameplay messages")
	_check(listener.call("_capture", "joinery:moment", [{
		"id": "fixture-moment", "scene": "res://main.tscn", "frame": 120,
	}], 0), "The debugger routes a captured moment")
	var targets: Array = dock.call("target_snapshot")
	_check(
		prompt.text == "Draft before play" and not targets.is_empty()
		and targets[0].get("replay") == "capture:fixture-moment",
		"The debugger attaches evidence to the existing editor draft"
	)
	var composer: Control = dock.get("_composer")
	var action: Button = composer.get("capture_action")
	_check(
		action.visible and action.text == "How to record a replay test", "Ordinary capture links to help"
	)
	action.pressed.emit()
	var flow: Node = plugin.get("_flow")
	var guide: AcceptDialog = flow.get("_gameplay_help")
	_check(
		guide != null and guide.visible and guide.title == "Play & Test",
		"The help link opens Play & Test"
	)
	if guide != null:
		guide.hide()
		guide.queue_free()
	listener.call("_capture", "joinery:moment", [{
		"id": "recorded-fixture", "scene": "res://main.tscn", "frame": 120, "recorded": true,
	}], 0)
	_check(
		action.visible and action.text == "Save as replay test",
		"The recorded capture keeps its test action"
	)
	prompt.clear()
	var none: Array[Dictionary] = []
	dock.call("_set_targets", none)
	_check(not action.visible, "The action leaves with the capture")


## Alt+click part picking listens to every 3D view event, so it must pass everything else
## through: plain clicks, and Alt+clicks with no model selected. It never claims an object
## (that would switch the editor to the Tools screen).
func _part_picking(plugin: EditorPlugin) -> void:
	var camera := EditorInterface.get_editor_viewport_3d(0).get_camera_3d()
	var click := InputEventMouseButton.new()
	click.button_index = MOUSE_BUTTON_LEFT
	click.pressed = true
	click.position = Vector2(40, 40)
	EditorInterface.get_selection().clear()
	_check(plugin._forward_3d_gui_input(camera, click) == AFTER_GUI_INPUT_PASS, "Plain click")
	click.alt_pressed = true
	_check(
		plugin._forward_3d_gui_input(camera, click) == AFTER_GUI_INPUT_PASS,
		"Alt+click with no model selected passes through"
	)
	var probe := Node3D.new()
	_check(not plugin._handles(probe), "Part picking never claims an object")
	probe.free()


## The Review panel lives in the bottom panel, first tab, and keeps Accept and Discard on
## screen for a long diff and for a large media preview. Its inner layout (details, media
## sizing) is covered by review_panel_test.gd.
func _review_layout(plugin: EditorPlugin) -> void:
	var dock: Control = plugin._dock
	var review: Control = plugin._review_panel
	_check(not dock.is_ancestor_of(review), "Review controls live outside the chat")
	var lines := PackedStringArray()
	for index: int in 250:
		lines.append("+ Long reviewed scene change %d with properties and source context" % index)
	(
		plugin
		. _chat
		. file_preview
		. emit(
			{
				"transaction_id": "layout",
				"summary": "Large technical fixture import",
				"diff": "\n".join(lines),
				"media": [],
				"changes": [],
			}
		)
	)
	for index: int in 6:
		await get_tree().process_frame
	_check(plugin._review_open, "A file review opens the Review panel")
	var tab: Control = plugin._review_tab
	var tabs := tab.get_parent().get_parent() as TabContainer
	if tabs != null:
		_check(tabs.get_tab_idx_from_control(tab.get_parent()) == 0, "Review is the first tab")
	_check(review.is_visible_in_tree(), "A file review opens on its full before and after")
	_check_choices(plugin, "long diff")
	await _capture("joinery-scroll-review.png")
	# A model preview fills the panel; Accept and Discard stay below it.
	var still := Image.create(320, 320, false, Image.FORMAT_RGBA8)
	still.fill(Color(0.35, 0.37, 0.4))
	# An isolated home has no cache folder until something makes it.
	DirAccess.make_dir_recursive_absolute(OS.get_cache_dir())
	var still_path := OS.get_cache_dir().path_join("joinery-review-still.png")
	still.save_png(still_path)
	(
		plugin
		. _chat
		. file_preview
		. emit(
			{
				"transaction_id": "layout",
				"summary": "Create a low-poly hammer",
				"diff": "+ art/sources/hammer.blend\n+ recipes/hammer.toml",
				"media": [{"path": "art/models/hammer.glb", "media": "image", "after": still_path}],
				"changes": [{"path": "art/models/hammer.glb", "change": "created"}],
			}
		)
	)
	for index: int in 6:
		await get_tree().process_frame
	_check_choices(plugin, "model preview")
	await _capture("joinery-model-review.png")
	plugin._file_review.clear()
	plugin._close_review("", "info")
	await get_tree().process_frame
	_check(not plugin._review_open, "Closing the review hides the Review panel")


func _check_choices(plugin: EditorPlugin, context: String) -> void:
	var dock: Control = plugin._dock
	var bottom := dock.get_viewport_rect().end.y
	for prefix: String in ["Accept", "Discard"]:
		var button := _button_starting(plugin._review_panel, prefix)
		_check(button != null and button.is_visible_in_tree(), prefix + " is shown: " + context)
		if button != null:
			_check(
				button.get_global_rect().end.y <= bottom, prefix + " stays on screen: " + context
			)


func _button_starting(root: Node, prefix: String) -> Button:
	for node: Node in root.find_children("*", "Button", true, false):
		if (node as Button).text.begins_with(prefix):
			return node as Button
	return null


func _accepted_model_preview(plugin: EditorPlugin) -> void:
	var filesystem := EditorInterface.get_resource_filesystem()
	var imported_paths: Array[String] = []
	var imported_listener := func(paths: PackedStringArray) -> void:
		for path: String in paths:
			imported_paths.append(path)
	filesystem.resources_reimported.connect(imported_listener)
	var model := Node3D.new()
	var mesh := MeshInstance3D.new()
	mesh.mesh = BoxMesh.new()
	model.add_child(mesh)
	mesh.owner = model
	var document := GLTFDocument.new()
	var state := GLTFState.new()
	_check(document.append_from_scene(model, state) == OK, "Export technical model fixture")
	DirAccess.make_dir_recursive_absolute("res://art/models")
	_check(
		document.write_to_filesystem(state, "res://art/models/accepted.glb") == OK,
		"Write portable fixture"
	)
	model.free()
	plugin._file_review = {"transaction_id": "accepted-model"}
	await plugin._on_file_decision(
		{
			"transaction_id": "accepted-model",
			"accepted": true,
			"changes": [{"path": "art/models/accepted.glb", "change": "created"}]
		}
	)
	var deadline := Time.get_ticks_msec() + 10000
	while (
		(
			not imported_paths.has("res://art/models/accepted.glb")
			or plugin._workspace._current.get("path") != "art/models/accepted.glb"
			or (
				plugin
				. _workspace
				. _preview
				. find_children("*", "SubViewportContainer", true, false)
				. is_empty()
			)
		)
		and Time.get_ticks_msec() < deadline
	):
		await get_tree().process_frame
	_check(
		imported_paths.has("res://art/models/accepted.glb"),
		"Observe native model import completion before using its preview"
	)
	_check(plugin._workspace.visible, "Accepted model opens the main asset viewer")
	_check(
		(
			not plugin._workspace._status.visible
			or not plugin._workspace._status.text.begins_with("Could not")
		),
		"Accepted-model catalog must load: " + plugin._workspace._status.tooltip_text
	)
	_check(
		plugin._workspace._selected_path == "art/models/accepted.glb",
		"Accepted model is selected for preview"
	)
	_check(
		plugin._workspace._current.get("path") == "art/models/accepted.glb",
		"Accepted model must resolve to a loaded asset catalog entry"
	)
	_check(
		not (
			plugin
			. _workspace
			. _preview
			. find_children("*", "SubViewportContainer", true, false)
			. is_empty()
		),
		"Accepted model has visible 3D geometry preview"
	)
	# Finish any queued import/index invalidation before testing an unchanged
	# stamped refresh. Initial import completion may legitimately rebuild a view.
	deadline = Time.get_ticks_msec() + 10000
	while (
		(
			plugin._workspace._command_job != null
			or plugin._workspace._invalidated
			or plugin._workspace._stamp.is_empty()
			or plugin._workspace._preview_import_changed
			or filesystem.is_scanning()
			or filesystem.is_importing()
		)
		and Time.get_ticks_msec() < deadline
	):
		await get_tree().process_frame
	for index: int in 2:
		await get_tree().process_frame
	filesystem.resources_reimported.disconnect(imported_listener)
	var viewers: Array[Node] = plugin._workspace._preview.find_children(
		"*", "SubViewportContainer", true, false
	)
	if not viewers.is_empty():
		var viewer: SubViewportContainer = viewers[0]
		var viewport: SubViewport = viewer.get_child(0)
		var camera := viewport.get_camera_3d()
		camera.position.z *= 0.8
		var camera_transform := camera.transform
		_check(not plugin._workspace._stamp.is_empty(), "Catalog returns a nonempty refresh stamp")
		for invalidated: bool in [true, false]:
			var stamp: String = plugin._workspace._stamp
			if invalidated:
				plugin._workspace.invalidate()
			_check(plugin._workspace._stamp == stamp, "Invalidation retains the confirmed revision")
			plugin._workspace.refresh()
			deadline = Time.get_ticks_msec() + 10000
			while plugin._workspace._command_job != null and Time.get_ticks_msec() < deadline:
				await get_tree().process_frame
			_check(plugin._workspace._command_job == null, "Stamped catalog refresh completes")
			_check(
				(
					is_instance_valid(viewer)
					and is_instance_valid(camera)
					and camera.transform == camera_transform
				),
				"Unchanged catalog refresh preserves the imported model and camera"
			)
		if is_instance_valid(viewer):
			await _reimport_selected_model(plugin, viewer.get_instance_id())
	await _capture("joinery-accepted-model.png")
	EditorInterface.set_main_screen_editor("3D")


func _reimport_selected_model(plugin: EditorPlugin, old_viewer_id: int) -> void:
	# Import settings are deliberately absent from the workspace's asset stamp.
	# This proves a genuine selected-resource reimport still reloads geometry
	# when the raw file and the complete catalog payload remain unchanged.
	var path := "res://art/models/accepted.glb"
	var original := FileAccess.get_file_as_bytes(path)
	var catalog: Dictionary = plugin._workspace._data.duplicate(true)
	var settings := ConfigFile.new()
	_check(settings.load(path + ".import") == OK, "Load real GLB import settings")
	settings.set_value("params", "nodes/root_scale", 2.0)
	_check(settings.save(path + ".import") == OK, "Change native model import scale")
	EditorInterface.get_resource_filesystem().reimport_files(PackedStringArray([path]))
	var deadline := Time.get_ticks_msec() + 10000
	var updated := false
	while not updated and Time.get_ticks_msec() < deadline:
		var viewers: Array[Node] = plugin._workspace._preview.find_children(
			"*", "SubViewportContainer", true, false
		)
		if not viewers.is_empty() and viewers[0].get_instance_id() != old_viewer_id:
			for node: Node in viewers[0].find_children("*", "MeshInstance3D", true, false):
				var mesh := node as MeshInstance3D
				var bounds: AABB = mesh.global_transform * mesh.get_aabb()
				if is_equal_approx(bounds.size.x, 2.0):
					updated = true
		if not updated:
			await get_tree().process_frame
	_check(updated, "Real selected-model reimport reloads changed geometry")
	_check(FileAccess.get_file_as_bytes(path) == original, "Reimport leaves raw GLB unchanged")
	_check(plugin._workspace._data == catalog, "Reimport works with an identical catalog payload")
	_check(
		plugin._workspace._selected_path == "art/models/accepted.glb",
		"Reimport preserves the selected asset"
	)


func _play_staged_script(plugin: EditorPlugin) -> void:
	var id := "fedcba9876543210fedcba9876543210"
	var stage := "res://.joinery/transactions".path_join(id).path_join("stage")
	DirAccess.make_dir_recursive_absolute(stage)
	var config := FileAccess.open(stage.path_join("project.godot"), FileAccess.WRITE)
	config.store_string(
		'config_version=5\n[application]\nrun/main_scene="res://main.tscn"\n'
		+ '[rendering]\nrenderer/rendering_method="gl_compatibility"\n'
	)
	config.close()
	DirAccess.copy_absolute("res://main.tscn", stage.path_join("main.tscn"))
	var script := FileAccess.get_file_as_string("res://preview_probe.gd")
	var file := FileAccess.open(stage.path_join("preview_probe.gd"), FileAccess.WRITE)
	var replaced := script.replace('"played" if has_node("ReviewBox") else "missing box"', '"staged"')
	file.store_string(replaced)
	file.close()
	plugin._chat.file_preview.emit({
		"transaction_id": id,
		"summary": "Adjust the game controller",
		"changes": [{"path": "preview_probe.gd", "change": "modified"}],
	})
	await get_tree().process_frame
	var button := _button_starting(plugin._review_panel, "Play preview")
	_check(button != null and button.visible, "A script-only review offers a playable preview")
	if button != null:
		button.pressed.emit()
		var marker := OS.get_environment("JOINERY_PREVIEW_TEST_MARKER")
		var deadline := Time.get_ticks_msec() + 20000
		while not FileAccess.file_exists(marker) and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		_check(FileAccess.get_file_as_string(marker) == "staged", "Preview used the staged script")
		DirAccess.remove_absolute(marker)
	_check(FileAccess.get_file_as_string("res://preview_probe.gd") == script, "Source stayed intact")
	plugin._file_review.clear()
	plugin._close_review("", "info")
	await get_tree().process_frame


func _existing_scene(plugin: EditorPlugin, box: Dictionary) -> void:
	var scene := EditorInterface.get_edited_scene_root() as Node3D
	_check(scene != null, "Test scene must be open")
	if scene == null:
		return
	var bytes := FileAccess.get_file_as_bytes(scene.scene_file_path)
	var result: Dictionary = plugin._preview_scene_edit(_event(plugin, box))
	_check(result["success"], "Create box in the live editor")
	var node := scene.get_node_or_null("ReviewBox") as MeshInstance3D
	_check(node != null and node.mesh.size == Vector3.ONE, "One metre native BoxMesh")
	_check(not plugin._review_open, "Accept/Reject wait until the change is submitted")
	plugin._chat.turn_state.emit({"turn_id": "t", "state": "in_review"})
	_check(plugin._review_open, "Show Accept/Reject once the change is in review")
	_check(
		FileAccess.get_file_as_bytes(scene.scene_file_path) == bytes,
		"A preview must not write the scene file"
	)

	var play := _button_starting(plugin._review_panel, "Play preview")
	_check(play != null and play.is_visible_in_tree(), "Review offers to play the changed scene")
	if play != null:
		play.pressed.emit()
		var marker := OS.get_environment("JOINERY_PREVIEW_TEST_MARKER")
		var deadline := Time.get_ticks_msec() + 20000
		while not FileAccess.file_exists(marker) and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		_check(FileAccess.get_file_as_string(marker) == "played", "The game ran with the pending box")
		_check(plugin._edits.pending(), "Playing leaves the change undecided")
		_check(
			FileAccess.get_file_as_bytes(scene.scene_file_path) == bytes,
			"Playing preserves working scene bytes"
		)
	plugin._dock.reject_edit_requested.emit()
	_check(not scene.has_node("ReviewBox"), "Reject removes preview geometry")
	_check(not plugin._edits.pending(), "Reject clears the transaction")
	result = plugin._preview_scene_edit(_event(plugin, box))
	_check(result["success"], "Create a second preview")
	plugin._dock.accept_edit_requested.emit()
	_check(not plugin._edits.pending(), "Accept commits the preview")
	_check(scene.has_node("ReviewBox"), "Accepted box remains in the scene")
	var packed := PackedScene.new()
	_check(packed.pack(scene) == OK, "Accepted changes serialize as a normal Godot scene")
	var reloaded := packed.instantiate()
	_check(
		reloaded.get_node("ReviewBox").mesh.size == Vector3.ONE,
		"Native scene round-trip preserves the one metre box"
	)
	reloaded.free()
	_check(_history(plugin).undo(), "Accepted creation supports editor undo")
	_check(not scene.has_node("ReviewBox"), "Undo removes the accepted box")
	_check(_history(plugin).redo(), "Accepted creation supports redo")
	_check(scene.has_node("ReviewBox"), "Redo restores the box")
	_history(plugin).undo()
	var target := scene.get_node("Existing") as Node3D
	var before := target.transform
	var id := scene.scene_file_path + "::Existing"
	var move := {
		"summary": "Move left and double width",
		"operations":
		[
			{
				"operation": "set_transform",
				"target": id,
				"relative": true,
				"position": [-1, 0, 0],
				"scale": [2, 1, 1]
			}
		]
	}
	result = plugin._preview_scene_edit(_event(plugin, move, [id]))
	_check(result["success"], "Selected-object transform previews")
	_check(target.position == Vector3(1, 3, 4), "Target moved left by one metre")
	_check(target.scale == Vector3(2, 1, 1), "Target doubled in width")
	plugin._dock.accept_edit_requested.emit()
	_check(_history(plugin).undo(), "Transform supports undo")
	_check(target.transform == before, "Undo restores exact transform")
	_history(plugin).redo()
	_check(target.position == Vector3(1, 3, 4), "Redo reapplies transform")
	_history(plugin).undo()
	var removal := {
		"summary": "Delete selected object",
		"operations": [{"operation": "delete_node", "target": id}]
	}
	result = plugin._preview_scene_edit(_event(plugin, removal, [id]))
	_check(result["success"], "Deletion previews through the shared editor operation family")
	_check(not scene.has_node("Existing"), "Deletion preview removes the original object")
	plugin._dock.reject_edit_requested.emit()
	_check(scene.get_node("Existing") == target, "Reject restores original object identity")
	_check(target.owner == scene, "Reject restores serialization ownership")
	result = plugin._preview_scene_edit(_event(plugin, removal, [id]))
	_check(result["success"], "Deletion can be requested again")
	plugin._dock.accept_edit_requested.emit()
	_check(not scene.has_node("Existing"), "Accepted deletion keeps the object removed")
	_check(_history(plugin).undo(), "Delete supports editor undo")
	_check(scene.get_node("Existing") == target, "Undo deletion restores original object")
	_check(target.owner == scene, "Undo deletion restores ownership")
	_check(_history(plugin).redo(), "Delete supports editor redo")
	_check(not scene.has_node("Existing"), "Redo removes the object again")
	_history(plugin).undo()
	var renamed := {
		"summary": "Rename selected object",
		"operations": [{"operation": "rename_node", "target": id, "name": "Renamed"}]
	}
	result = plugin._preview_scene_edit(_event(plugin, renamed, [id]))
	_check(result["success"] and scene.has_node("Renamed"), "Rename previews")
	plugin._dock.accept_edit_requested.emit()
	_history(plugin).undo()
	_check(scene.get_node("Existing") == target, "Rename undo restores its original name")
	_native_families(plugin, scene, target, id)
	_instanced_scene(plugin, scene)
	await _staged_model(plugin, scene)
	_combined_accept_conflict(plugin, target, move, id)
	var stale := _event(plugin, box)
	plugin._scene_revision += 1
	_check(not plugin._preview_scene_edit(stale)["success"], "Reject cancelled request")
	var identity := _event(plugin, move, [id])
	scene.remove_child(target)
	var replacement := Node3D.new()
	replacement.name = "Existing"
	scene.add_child(replacement)
	_check(
		not plugin._preview_scene_edit(identity)["success"],
		"Never modify a replacement object with the same path"
	)
	scene.remove_child(replacement)
	replacement.free()
	scene.add_child(target)
	target.owner = scene
	result = plugin._preview_scene_edit(_event(plugin, box))
	_check(result["success"], "Preview before save")
	plugin._apply_changes()
	_check(not scene.has_node("ReviewBox"), "Pending previews are removed before saving")
	_check(
		FileAccess.get_file_as_bytes(scene.scene_file_path) == bytes,
		"Original disk file is unchanged after previews and undo"
	)
	_check(
		DirAccess.dir_exists_absolute("res://.joinery/transactions"),
		"Accepted edits have native-operation records"
	)
	await get_tree().process_frame
	if OS.get_environment("JOINERY_SCENE_EDIT_LIVE_CRUD") == "1":
		await _live_crud(plugin, scene, target)


func _instanced_scene(plugin: EditorPlugin, scene: Node3D) -> void:
	var native := Node3D.new()
	native.name = "NativeSource"
	var child := MeshInstance3D.new()
	child.name = "SourcePart"
	child.mesh = BoxMesh.new()
	native.add_child(child)
	child.owner = native
	var packed := PackedScene.new()
	_check(packed.pack(native) == OK, "Pack technical source scene")
	_check(ResourceSaver.save(packed, "res://source.tscn") == OK, "Save source scene")
	native.free()
	var edit := {
		"summary": "Place source instance",
		"operations":
		[
			{
				"operation": "instantiate_scene",
				"resource_path": "res://source.tscn",
				"name": "PlacedSource"
			}
		]
	}
	var result: Dictionary = plugin._preview_scene_edit(_event(plugin, edit))
	_check(result["success"], "Instantiate an existing source scene in the live editor")
	var instance := scene.get_node_or_null("PlacedSource")
	_check(instance != null and instance.has_node("SourcePart"), "Instance retains source parts")
	plugin._accept_scene_edit()
	_check(
		_history(plugin).undo() and not scene.has_node("PlacedSource"), "Instance placement undo"
	)
	_history(plugin).redo()
	_check(
		scene.get_node("PlacedSource").owner == scene, "Instance placement redo retains ownership"
	)
	packed = PackedScene.new()
	_check(packed.pack(scene) == OK, "Scene with source instance serializes")
	var reopened := packed.instantiate()
	_check(
		reopened.has_node("PlacedSource/SourcePart"), "Source instance survives scene round trip"
	)
	reopened.free()
	_history(plugin).undo()


func _box_part(owner: Node, parent: Node, size: Vector3, height: float) -> void:
	var part := MeshInstance3D.new()
	var mesh := BoxMesh.new()
	mesh.size = size
	part.mesh = mesh
	part.position.y = height
	parent.add_child(part)
	part.owner = owner


## A model made earlier in the same change exists only in that change's stage until the user
## accepts: the editor gets the stage's imported copy and places it under the project path,
## replacing a placeholder in its place and at its size, in one review with the model.
func _staged_model(plugin: EditorPlugin, scene: Node3D) -> void:
	var model := Node3D.new()
	model.name = "crt_tv"
	_box_part(model, model, Vector3(0.5, 0.4, 0.4), 0.2)
	var packed := PackedScene.new()
	_check(packed.pack(model) == OK, "Pack the model as Godot imports it")
	model.free()
	var stage := "res://.joinery/transactions/0123456789abcdef0123456789abcdef/stage"
	var imported := stage.path_join(".godot/imported")
	DirAccess.make_dir_recursive_absolute(imported)
	var copy := imported.path_join("crt_tv.glb-00112233445566778899aabbccddeeff.scn")
	# Written as Godot's import in the offline worker writes it: a file the editor never saved.
	var scratch := OS.get_cache_dir().path_join("joinery-staged-model.scn")
	_check(ResourceSaver.save(packed, scratch) == OK, "Write the imported model")
	_check(
		DirAccess.copy_absolute(scratch, ProjectSettings.globalize_path(copy)) == OK,
		"Put the imported model in the stage"
	)
	var path := "res://art/models/crt_tv.glb"
	_check(not FileAccess.file_exists(path), "The model isn't in the project yet")
	var placeholder := Node3D.new()
	placeholder.name = "TV"
	scene.add_child(placeholder)
	placeholder.owner = scene
	placeholder.position = Vector3(1, 0, -2)
	placeholder.rotation_degrees = Vector3(0, 30, 0)
	_box_part(scene, placeholder, Vector3(1, 0.6, 0.8), 0.3)
	_box_part(scene, placeholder, Vector3(0.6, 0.2, 0.6), 0.7)
	var index := placeholder.get_index()
	var id := scene.scene_file_path + "::TV"
	var edit := {
		"summary": "Replace the placeholder TV with the CRT model",
		"operations":
		[{"operation": "instantiate_scene", "resource_path": path, "replace": id, "fit_size": true}]
	}
	var refused: Dictionary = plugin._preview_scene_edit(_event(plugin, edit, [id]))
	_check(not refused["success"], "A file nobody made can't be placed")
	_check(
		str(refused.get("message", "")).contains("doesn't exist"),
		"Missing file is said plainly: " + str(refused.get("message", ""))
	)
	_check(placeholder.is_inside_tree(), "A refused edit leaves the placeholder")
	var staged := {path: ProjectSettings.globalize_path(copy)}
	var event := _event(plugin, edit, [id])
	event["staged"] = staged
	var result: Dictionary = plugin._preview_scene_edit(event)
	_check(result["success"], "Place a model made in the same change: " + str(result))
	var placed := scene.get_node_or_null("TV") as Node3D
	_check(placed != null and placed != placeholder, "The model takes the placeholder's name")
	if placed == null or placed == placeholder:
		plugin._reject_scene_edit()
		return
	_check(not placeholder.is_inside_tree(), "The placeholder is replaced, not left beside it")
	_check(placed.scene_file_path == path, "The scene keeps the project path")
	_check(placed.get_index() == index, "The model takes the placeholder's place in the tree")
	_check(placed.position.is_equal_approx(Vector3(1, 0, -2)), "The model stands where it stood")
	_check(
		is_equal_approx(placed.rotation_degrees.y, 30.0), "The model keeps the placeholder's turn"
	)
	_check(placed.scale.is_equal_approx(Vector3(2, 2, 2)), "Fitted to the placeholder's size")
	plugin._reject_scene_edit()
	_check(placeholder.get_parent() == scene, "Reject puts the placeholder back")
	_check(placeholder.get_index() == index, "Reject keeps the placeholder's place")
	_check(
		not is_instance_valid(placed) or not placed.is_inside_tree(),
		"Reject removes the placed model"
	)
	result = plugin._preview_scene_edit(_event(plugin, edit, [id]).merged({"staged": staged}))
	_check(result["success"], "Place it again")
	# Accepting the change moves the model into the project; the editor then imports it.
	var document := GLTFDocument.new()
	var state := GLTFState.new()
	var source := Node3D.new()
	_box_part(source, source, Vector3(0.5, 0.4, 0.4), 0.2)
	_check(document.append_from_scene(source, state) == OK, "Export the model fixture")
	source.free()
	DirAccess.make_dir_recursive_absolute("res://art/models")
	_check(document.write_to_filesystem(state, path) == OK, "The accepted model lands")
	# Opening a created model in the Tools view is _accepted_model_preview's check; here the
	# decision only carries the file, so this check stays on the scene.
	var change := {"path": "art/models/crt_tv.glb", "change": "modified"}
	var filesystem := EditorInterface.get_resource_filesystem()
	var imported_paths: Array[String] = []
	var listener := func(paths: PackedStringArray) -> void: imported_paths.append_array(paths)
	filesystem.resources_reimported.connect(listener)
	plugin._file_review = {"transaction_id": "placed", "changes": [change]}
	plugin._file_accept_live_id = plugin._edits.transaction_id
	await plugin._on_file_decision(
		{"transaction_id": "placed", "accepted": true, "changes": [change]}
	)
	var deadline := Time.get_ticks_msec() + 15000
	while (
		(not imported_paths.has(path) or filesystem.is_scanning() or filesystem.is_importing())
		and Time.get_ticks_msec() < deadline
	):
		await get_tree().process_frame
	filesystem.resources_reimported.disconnect(listener)
	_check(imported_paths.has(path), "The editor imports the accepted model")
	_check(not plugin._edits.pending(), "One Accept takes the model and its placement")
	placed = scene.get_node_or_null("TV") as Node3D
	_check(placed != null and placed.scene_file_path == path, "The placed model stays after Accept")
	_check(not placeholder.is_inside_tree(), "The placeholder stays replaced after Accept")
	var saved := PackedScene.new()
	_check(saved.pack(scene) == OK, "The scene with the placed model serializes")
	var reopened := saved.instantiate()
	var again := reopened.get_node_or_null("TV")
	_check(again != null and again.scene_file_path == path, "The saved scene points at the model")
	reopened.free()
	_check(_history(plugin).undo(), "Placement supports undo")
	_check(placeholder.get_parent() == scene, "Undo brings the placeholder back")
	EditorInterface.set_main_screen_editor("3D")


func _combined_accept_conflict(
	plugin: EditorPlugin, target: Node3D, move: Dictionary, id: String
) -> void:
	var result: Dictionary = plugin._preview_scene_edit(_event(plugin, move, [id]))
	_check(result["success"], "Combined review has a live preview")
	plugin._file_review = {"transaction_id": "fixture", "changes": []}
	plugin._file_accept_live_id = plugin._edits.transaction_id
	target.position.x += 5.0
	var connected: bool = plugin._chat._connected
	plugin._chat._connected = false
	plugin._on_file_decision({"transaction_id": "fixture", "accepted": true})
	plugin._chat._connected = connected
	_check(plugin._edits.pending(), "Stale live preview cannot be accepted with file changes")
	_check(not plugin._file_review.is_empty(), "File review waits for compensating restoration")
	plugin._on_file_decision({"transaction_id": "fixture", "accepted": false})
	_check(plugin._review_open, "User can still reject the stale live preview")
	plugin._reject_scene_edit()


func _native_families(plugin: EditorPlugin, scene: Node3D, target: Node3D, id: String) -> void:
	var duplicate := {
		"summary": "Duplicate",
		"operations": [{"operation": "duplicate_node", "target": id, "name": "Copy"}]
	}
	var result: Dictionary = plugin._preview_scene_edit(_event(plugin, duplicate, [id]))
	_check(result["success"] and scene.has_node("Copy"), "Generic duplication previews")
	plugin._accept_scene_edit()
	_check(_history(plugin).undo() and not scene.has_node("Copy"), "Duplicate undo")
	_history(plugin).redo()
	_check(scene.get_node("Copy").owner == scene, "Duplicate redo preserves owner")
	_history(plugin).undo()
	var parent := Node3D.new()
	parent.name = "Destination"
	scene.add_child(parent)
	parent.owner = scene
	parent.position = Vector3(7.125, 2.75, -1.5)
	var parent_id := scene.scene_file_path + "::Destination"
	var transform := target.transform
	var global := target.global_transform
	var move := {
		"summary": "Reparent",
		"operations": [{"operation": "reparent_node", "target": id, "parent": parent_id}]
	}
	result = plugin._preview_scene_edit(_event(plugin, move, [id, parent_id]))
	_check(result["success"] and target.get_parent() == parent, "Reparent previews")
	_check(target.global_transform.is_equal_approx(global), "Reparent preserves global transform")
	plugin._reject_scene_edit()
	_check(
		target.get_parent() == scene and target.transform == transform,
		"Reparent rejection restores exact local transform"
	)
	var script_file := FileAccess.open("res://receiver.gd", FileAccess.WRITE)
	script_file.store_string("@tool\nextends Node3D\nfunc receive() -> void:\n\tpass\n")
	script_file.close()
	var attach := {
		"summary": "Attach script",
		"operations":
		[{"operation": "attach_script", "target": id, "script_path": "res://receiver.gd"}]
	}
	result = plugin._preview_scene_edit(_event(plugin, attach, [id]))
	_check(result["success"] and target.get_script() != null, "Attach compiled project script")
	plugin._accept_scene_edit()
	_check(
		_history(plugin).undo() and target.get_script() == null, "Script attachment supports undo"
	)
	_history(plugin).redo()
	var root_id := scene.scene_file_path + "::."
	var connect_op := {
		"summary": "Connect signal",
		"operations":
		[
			{
				"operation": "connect_signal",
				"target": root_id,
				"receiver": id,
				"signal_name": "renamed",
				"method_name": "receive"
			}
		]
	}
	result = plugin._preview_scene_edit(_event(plugin, connect_op, [root_id, id]))
	var callback := Callable(target, "receive")
	_check(
		result["success"] and scene.is_connected("renamed", callback),
		"Persistent signal connection previews"
	)
	plugin._accept_scene_edit()
	var packed := PackedScene.new()
	_check(
		packed.pack(scene) == OK and packed.get_state().get_connection_count() > 0,
		"Signal connections serialize in normal scenes"
	)
	_check(
		_history(plugin).undo() and not scene.is_connected("renamed", callback),
		"Signal connection undo"
	)
	parent.free()


func _live_crud(plugin: EditorPlugin, scene: Node3D, target: Node3D) -> void:
	var deadline := Time.get_ticks_msec() + 20000
	while not plugin._chat._connected and Time.get_ticks_msec() < deadline:
		await get_tree().process_frame
	_check(plugin._chat._connected, "Live CRUD agent connects")
	plugin._dock._on_submit(
		"Delete Existing from the live scene. Use the editor tool and leave a review preview."
	)
	deadline = Time.get_ticks_msec() + 90000
	while (not plugin._edits.pending() or plugin._dock._busy) and Time.get_ticks_msec() < deadline:
		await get_tree().process_frame
	_check(
		plugin._edits.pending() and not scene.has_node("Existing"),
		"Natural-language deletion invokes live operation"
	)
	if plugin._edits.pending():
		plugin._reject_scene_edit()
	_check(
		scene.get_node_or_null("Existing") == target, "Reject real agent deletion restores identity"
	)
	print(plugin._dock._transcript.get_parsed_text())


func _empty_scene(plugin: EditorPlugin, box: Dictionary) -> void:
	_check(EditorInterface.get_edited_scene_root() == null, "Start with a truly empty editor")
	var result: Dictionary
	if OS.get_environment("JOINERY_SCENE_EDIT_LIVE") == "1":
		var deadline := Time.get_ticks_msec() + 15000
		while not plugin._chat._connected and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		_check(plugin._chat._connected, "Codex must connect")
		plugin._dock._on_submit("create box 1 by 1 matre")
		deadline = Time.get_ticks_msec() + 90000
		while not plugin._edits.pending() and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		_check(plugin._edits.pending(), "The actual model must invoke the scene-edit tool")
		if not plugin._edits.pending():
			print(plugin._dock._transcript.get_parsed_text())
			return
		var mesh := plugin._edits.root.get_child(0) as MeshInstance3D
		_check(
			mesh != null and mesh.mesh.size == Vector3.ONE, "Actual request makes a one metre box"
		)
		deadline = Time.get_ticks_msec() + 30000
		while plugin._dock._busy and Time.get_ticks_msec() < deadline:
			await get_tree().process_frame
		_check(not plugin._dock._busy, "Codex must finish the turn after the tool responds")
		await get_tree().create_timer(1.0).timeout
		await _capture()
		plugin._reject_scene_edit()
	else:
		result = plugin._preview_scene_edit(_event(plugin, box))
		_check(result["success"], "Preview in an editor with no scene root")
		_check(
			EditorInterface.get_edited_scene_root() == null,
			"Preview must not install a scene root before acceptance"
		)
		_check(plugin._edits.root.has_node("ReviewBox"), "Empty-editor preview has geometry")
		plugin._dock.reject_edit_requested.emit()
	_check(EditorInterface.get_edited_scene_root() == null, "Reject restores the empty editor")
	result = plugin._preview_scene_edit(_event(plugin, box))
	_check(result["success"], "Preview again after rejecting")
	plugin._dock.accept_edit_requested.emit()
	var scene := EditorInterface.get_edited_scene_root() as Node3D
	_check(scene != null and scene.has_node("ReviewBox"), "Accept adopts a normal Godot scene")
	_check(not plugin._edits.pending(), "Empty-scene acceptance completes")
	_check(_history(plugin).undo(), "Undo creation in new scene")
	_check(not scene.has_node("ReviewBox"), "Undo removes geometry from new scene")
	_check(_history(plugin).redo(), "Redo creation in new scene")
	_check(scene.has_node("ReviewBox"), "Redo restores geometry in new scene")
	await get_tree().process_frame


func _capture(filename: String = "joinery-live-box-preview.png") -> void:
	var directory := OS.get_environment("JOINERY_CAPTURE_DIR")
	if directory.is_empty():
		directory = OS.get_cache_dir().path_join("joinery-native-captures")
	var error := DirAccess.make_dir_recursive_absolute(directory)
	_check(error == OK, "Create screenshot directory: " + directory)
	if error != OK:
		return
	RenderingServer.force_draw()
	var image := EditorInterface.get_base_control().get_viewport().get_texture().get_image()
	_check(image != null and not image.is_empty(), "Capture a rendered editor framebuffer")
	if image == null or image.is_empty():
		return
	var path := directory.path_join(filename)
	_check(image.save_png(path) == OK, "Save native editor screenshot: " + path)


## A 2D scene in the real editor: an agent-style Node2D transform previews, accepts, and
## undo/redo restores the exact Transform2D; the change is offered on the 2D view.
func _scene_2d_editor(plugin: EditorPlugin) -> void:
	var path := "res://scene2d.tscn"
	FileAccess.open(path, FileAccess.WRITE).store_string(
		'[gd_scene format=3]\n[node name="Pond" type="Node2D"]\n[node name="Lily" type="Node2D" parent="."]\nposition=Vector2(250, 120)\n'
	)
	EditorInterface.open_scene_from_path(path)
	await get_tree().process_frame
	await get_tree().process_frame
	var scene := EditorInterface.get_edited_scene_root()
	_check(scene is Node2D, "A 2D scene opens")
	if scene == null or not scene is Node2D:
		return
	var lily := scene.get_node_or_null("Lily") as Node2D
	_check(lily != null, "The 2D child is in the scene")
	if lily == null:
		return
	var before: Transform2D = lily.transform
	var id := path + "::Lily"
	var move := {
		"summary": "Move and turn the lily pad",
		"operations": [
			{
				"operation": "set_transform",
				"target": id,
				"relative": true,
				"position": [10, 0],
				"rotation_degrees": 30.0,
				"scale": [2, 1]
			}
		]
	}
	var result: Dictionary = plugin._preview_scene_edit(_event(plugin, move, [id]))
	_check(result["success"], "An agent 2D change previews in real Godot: " + str(result))
	_check(lily.position == Vector2(260, 120), "A 2D preview moves in pixels")
	_check(is_equal_approx(lily.rotation_degrees, 30.0), "A 2D preview turns in scalar degrees")
	_check(lily.scale == Vector2(2, 1), "A 2D preview scales on x and y")
	_check(plugin._edits.pending(), "An agent 2D change waits for review")
	_check(
		FileAccess.get_file_as_string(path).contains("Vector2(250, 120)"),
		"A 2D preview must not write the scene file"
	)
	plugin._dock.accept_edit_requested.emit()
	_check(not plugin._edits.pending(), "Accepting a 2D change commits it")
	_check(lily.position == Vector2(260, 120), "Accepted 2D position stays")
	_check(is_equal_approx(lily.rotation_degrees, 30.0), "Accepted 2D rotation stays")
	_check(lily.scale == Vector2(2, 1), "Accepted 2D scale stays")
	_check(_history(plugin).undo(), "A 2D change supports editor undo")
	_check(lily.transform == before, "Undo restores the exact original Transform2D")
	_check(_history(plugin).redo(), "A 2D change supports redo")
	_check(lily.position == Vector2(260, 120), "Redo reapplies 2D movement")
	_check(is_equal_approx(lily.rotation_degrees, 30.0), "Redo reapplies 2D rotation")
	_check(lily.scale == Vector2(2, 1), "Redo reapplies 2D scale")
	_history(plugin).undo()
	var packed := PackedScene.new()
	_check(packed.pack(scene) == OK, "Accepted 2D changes serialize")
	var reloaded := packed.instantiate()
	var reread := reloaded.get_node_or_null("Lily") as Node2D
	_check(reread != null and reread.position == Vector2(250, 120), "Round trip keeps the 2D scene")
	reloaded.free()


func _history(plugin: EditorPlugin) -> UndoRedo:
	var manager := plugin.get_undo_redo()
	return manager.get_history_undo_redo(
		manager.get_object_history_id(EditorInterface.get_edited_scene_root())
	)
