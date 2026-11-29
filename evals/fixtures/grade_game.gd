extends SceneTree
## Benchmark assertions live outside the game the agent can edit.

const RESULT := "JOINERY_GRADE "


func _initialize() -> void:
	_grade.call_deferred()


func _grade() -> void:
	var case := OS.get_cmdline_user_args()[0]
	var checks: Array[String] = []
	match case:
		"script-fix":
			checks = await _door_toggle()
		"make-and-place":
			checks = _mug_placement()
		"animation-tweak":
			checks = _animation()
		"ui-text":
			checks = _hud()
	print(RESULT + JSON.stringify({"requested": checks[0], "preserved": checks[1]}))
	quit(0)


func _door_toggle() -> Array[String]:
	var script := load("res://game/door_toggle.gd") as GDScript
	if script == null or not script.can_instantiate():
		return ["The door script cannot be loaded.", "The opening interaction could not run."]
	var door := Node3D.new()
	door.set_script(script)
	var player := AnimationPlayer.new()
	player.name = "AnimationPlayer"
	door.add_child(player)
	var library := AnimationLibrary.new()
	var opening := Animation.new()
	opening.length = 0.2
	var track := opening.add_track(Animation.TYPE_VALUE)
	opening.track_set_path(track, NodePath(".:rotation:y"))
	opening.track_insert_key(track, 0.0, 0.0)
	opening.track_insert_key(track, opening.length, 1.0)
	library.add_animation("open", opening)
	player.add_animation_library("", library)
	door.set("animation", player)
	root.add_child(door)
	await process_frame
	await _press_interact()
	player.advance(0.3)
	var opened := is_equal_approx(door.rotation.y, 1.0)
	await _press_interact()
	player.advance(0.3)
	var closed := is_zero_approx(door.rotation.y)
	door.free()
	return [
		"" if closed else "The second interaction did not close the door.",
		"" if opened else "The first interaction did not open the door.",
	]


func _press_interact() -> void:
	var event := InputEventAction.new()
	event.action = &"ui_accept"
	event.pressed = true
	Input.parse_input_event(event)
	await process_frame
	var release := InputEventAction.new()
	release.action = event.action
	Input.parse_input_event(release)
	await process_frame


func _mug_placement() -> Array[String]:
	var kitchen := _scene("res://game/kitchen.tscn")
	if kitchen == null:
		return ["The kitchen scene could not be loaded.", "The original table could not load."]
	var tabletop := kitchen.get_node_or_null("Table/Top") as MeshInstance3D
	var mug := _model(kitchen, "mug")
	var detail := "The kitchen needs the table and a mug model instanced from art/."
	var surface := (
		tabletop.global_transform * tabletop.get_aabb() if tabletop != null else AABB()
	)
	var original := AABB(Vector3(0.9, 0.0, -1.35), Vector3(1.2, 0.8, 0.7))
	var preserved := surface.is_equal_approx(original)
	if surface.has_volume() and mug != null:
		var mug_box := _geometry(mug)
		var bottom := mug_box.position
		if not mug_box.has_volume():
			detail = "The table and mug need visible geometry."
		elif absf(bottom.y - surface.end.y) > 0.02:
			detail = "The mug's bottom must rest on the tabletop (within 2 cm)."
		elif (
			bottom.x < surface.position.x or mug_box.end.x > surface.end.x
			or bottom.z < surface.position.z or mug_box.end.z > surface.end.z
		):
			detail = "The mug must sit inside the tabletop footprint."
		else:
			detail = ""
			print("JOINERY_MODEL " + mug.scene_file_path.trim_prefix("res://"))
	kitchen.free()
	return [detail, "" if preserved else "The original table moved or changed size."]


func _scene(path: String) -> Node:
	var packed := load(path) as PackedScene
	if packed == null:
		return null
	var scene := packed.instantiate()
	root.add_child(scene)
	return scene


func _model(node: Node, word: String) -> Node3D:
	var path := node.scene_file_path.to_lower()
	if (
		node is Node3D and path.begins_with("res://art/")
		and path.get_extension() in ["glb", "gltf", "blend"]
	):
		if word in (str(node.name) + " " + path).to_lower():
			return node
	for child: Node in node.get_children():
		var found := _model(child, word)
		if found != null:
			return found
	return null


func _geometry(node: Node) -> AABB:
	var bounds := AABB()
	if node is MeshInstance3D and node.mesh != null:
		bounds = node.global_transform * node.get_aabb()
	for child: Node in node.get_children():
		var child_bounds := _geometry(child)
		if child_bounds.has_volume():
			bounds = bounds.merge(child_bounds) if bounds.has_volume() else child_bounds
	return bounds


func _animation() -> Array[String]:
	var scene := _scene("res://game/door_swing.tscn")
	if scene == null:
		return ["The door swing scene could not load.", "The original door motion could not run."]
	var player := scene.get_node_or_null("AnimationPlayer") as AnimationPlayer
	var timing := false
	var motion := false
	if player != null and player.has_animation("open"):
		var length := player.get_animation("open").length
		timing = is_equal_approx(length, 0.6)
		player.play("open")
		player.advance(0.0)
		var hinge := scene.get_node_or_null("Hinge") as Node3D
		if hinge != null:
			var starts_closed := is_zero_approx(hinge.rotation.y)
			player.advance(length)
			motion = starts_closed and absf(hinge.rotation.y + PI / 2.0) < 0.02
	scene.free()
	return [
		"" if timing else "The opening animation must last 0.6 s.",
		"" if motion else "The hinge must still move from closed to 90 degrees open.",
	]


func _hud() -> Array[String]:
	var scene := _scene("res://ui/hud.tscn")
	if scene == null:
		return ["The HUD scene could not load.", "The original HUD layout could not load."]
	var prompt := scene.get_node_or_null("Prompt") as Label
	var matches := prompt != null and prompt.text == "Press E to open the door"
	var same_layout := (
		scene is CanvasLayer and prompt != null and prompt.visible
		and prompt.position.is_equal_approx(Vector2(24.0, 24.0))
		and prompt.size.is_equal_approx(Vector2(216.0, 24.0))
	)
	scene.free()
	return [
		"" if matches else "The HUD prompt does not show the requested text.",
		"" if same_layout else "The prompt must stay visible in its original HUD bounds.",
	]
