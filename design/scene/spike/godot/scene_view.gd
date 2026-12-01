extends SceneTree
## Spike: a Godot process that draws one scene of the project into an offscreen
## SubViewport and answers over a local TCP socket. Not product code.
##
##   godot --path <project> --audio-driver Dummy --disable-vsync --resolution 64x64 \
##         --script scene_view.gd -- --port=47110 --mode=authored|run
##
## authored: scripts that are not @tool are taken off the nodes before the scene
##           enters the tree and the project's autoloads are freed, so the picture
##           is what the Godot editor's own viewport shows.
## run:      autoloads stay and every _ready runs; after SETTLE frames the scene is
##           frozen. Shows what scripts build, with their side effects.
##
## One request per line (JSON); one reply: a JSON line, then `bytes` of payload.
##   {"op":"open","scene":"res://game/level.tscn"}
##   {"op":"frame","w":1280,"h":800,"yaw":35,"pitch":-25,"dist":1.0,"fmt":"jpg|png|webp|raw","pass":"color|id"}
##   {"op":"tree"}   {"op":"quit"}

const SETTLE := 4

var _server := TCPServer.new()
var _peer: StreamPeerTCP
var _buffer := ""
var _mode := "authored"
var _viewport: SubViewport
var _camera: Camera3D
var _scene: Node
var _kind := ""
var _bounds := AABB()
var _whole := AABB()
var _rect := Rect2()
var _extras: Array[Node] = []
var _id_nodes: Array[Node] = []
var _busy := false


func _initialize() -> void:
	var port := 47110
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--port="):
			port = int(arg.trim_prefix("--port="))
		elif arg.begins_with("--mode="):
			_mode = arg.trim_prefix("--mode=")
	if _mode == "authored":
		# Before the root enters the tree: no autoload ever runs its _ready.
		for child: Node in root.get_children():
			root.remove_child(child)
			child.free()
	# The process needs a window to have a renderer; keep it off every screen. With
	# JOINERY_BACKGROUND=1 it is also at desktop level, never key, and has no Dock icon.
	_hide_window.call_deferred()
	# Idle, the loop only polls the socket (about 250 times a second) and draws nothing.
	OS.low_processor_usage_mode = true
	OS.low_processor_usage_mode_sleep_usec = 4000
	_viewport = SubViewport.new()
	_viewport.own_world_3d = true
	_viewport.render_target_update_mode = SubViewport.UPDATE_DISABLED
	_viewport.render_target_clear_mode = SubViewport.CLEAR_MODE_ALWAYS
	root.add_child.call_deferred(_viewport)
	_server.listen(port, "127.0.0.1")
	process_frame.connect(_poll)
	print("scene_view ready port=%d mode=%s display=%s renderer=%s" % [port, _mode, DisplayServer.get_name(), RenderingServer.get_current_rendering_method()])


func _hide_window() -> void:
	DisplayServer.window_set_flag(DisplayServer.WINDOW_FLAG_BORDERLESS, true)
	DisplayServer.window_set_flag(DisplayServer.WINDOW_FLAG_NO_FOCUS, true)
	DisplayServer.window_set_flag(DisplayServer.WINDOW_FLAG_MOUSE_PASSTHROUGH, true)
	DisplayServer.window_set_size(Vector2i(16, 16))
	DisplayServer.window_set_position(Vector2i(-30000, -30000))


func _poll() -> void:
	if Input.mouse_mode != Input.MOUSE_MODE_VISIBLE:
		Input.mouse_mode = Input.MOUSE_MODE_VISIBLE  # a viewed scene never takes the pointer
	if _peer == null:
		if _server.is_connection_available():
			_peer = _server.take_connection()
			_peer.set_no_delay(true)
		return
	_peer.poll()
	if _peer.get_status() != StreamPeerTCP.STATUS_CONNECTED:
		_peer = null
		return
	if _busy:
		return
	var available := _peer.get_available_bytes()
	if available > 0:
		_buffer += _peer.get_utf8_string(available)
	var newline := _buffer.find("\n")
	if newline < 0:
		return
	var line := _buffer.substr(0, newline)
	_buffer = _buffer.substr(newline + 1)
	var request: Variant = JSON.parse_string(line)
	if request is Dictionary:
		_busy = true
		await _handle(request)
		_busy = false


func _reply(head: Dictionary, payload := PackedByteArray()) -> void:
	head["bytes"] = payload.size()
	_peer.put_data((JSON.stringify(head) + "\n").to_utf8_buffer())
	if not payload.is_empty():
		_peer.put_data(payload)


func _handle(request: Dictionary) -> void:
	match str(request.get("op", "")):
		"open":
			await _open(str(request.get("scene", "")))
		"frame":
			await _frame(request)
		"tree":
			_reply({"ok": true, "nodes": _tree()})
		"quit":
			_reply({"ok": true})
			quit()
		_:
			_reply({"ok": false, "error": "unknown op"})


# --- opening -----------------------------------------------------------------------------

func _open(path: String) -> void:
	var started := Time.get_ticks_usec()
	for extra: Node in _extras:
		extra.queue_free()
	_extras.clear()
	if _scene != null:
		_scene.queue_free()
		_scene = null
		await process_frame
	_camera = null
	var packed := ResourceLoader.load(path, "PackedScene") as PackedScene
	if packed == null:
		_reply({"ok": false, "error": "can't load"})
		return
	var loaded := Time.get_ticks_usec()
	var scene := packed.instantiate()
	if scene == null:
		_reply({"ok": false, "error": "can't instantiate"})
		return
	var stripped := 0
	if _mode == "authored":
		stripped = _strip(scene)
	_scene = scene
	_kind = _kind_of(scene)
	_viewport.add_child(scene)
	for frame: int in SETTLE:
		await process_frame
	if _mode == "run":
		scene.process_mode = Node.PROCESS_MODE_DISABLED
	var added := {}
	if _kind == "3d":
		_whole = _bounds_3d(scene)
		_bounds = _content_3d(scene, _whole)
		_camera = Camera3D.new()
		_camera.fov = 50.0
		_viewport.add_child(_camera)
		_extras.append(_camera)
		added = _stage_3d(scene)
	else:
		_rect = _bounds_2d(scene)
	var inherits := ""
	var state := packed.get_state()
	if state.get_node_count() > 0 and state.get_node_instance(0) != null:
		inherits = state.get_node_instance(0).resource_path
	_reply({
		"ok": true, "scene": path, "kind": _kind, "root": scene.get_class(), "inherits": inherits,
		"nodes": _count(scene), "visuals": _visuals(scene), "scripts_stripped": stripped,
		"bounds": [_bounds.position.x, _bounds.position.y, _bounds.position.z, _bounds.size.x, _bounds.size.y, _bounds.size.z],
		"whole": [_whole.position.x, _whole.position.y, _whole.position.z, _whole.size.x, _whole.size.y, _whole.size.z],
		"rect": [_rect.position.x, _rect.position.y, _rect.size.x, _rect.size.y],
		"added": added,
		"load_ms": (loaded - started) / 1000.0, "open_ms": (Time.get_ticks_usec() - started) / 1000.0,
	})


## Take every script that is not @tool off the tree; how many were taken.
func _strip(node: Node) -> int:
	var count := 0
	var script := node.get_script() as Script
	if script != null and not script.is_tool():
		node.set_script(null)
		count += 1
	for child: Node in node.get_children(true):
		count += _strip(child)
	return count


func _count(node: Node) -> int:
	var count := 1
	for child: Node in node.get_children():
		count += _count(child)
	return count


## Nodes that draw something: geometry in 3D, visible canvas items in 2D and UI.
func _visuals(scene: Node) -> int:
	var count := 0
	for node: Node in _all(scene):
		if node is GeometryInstance3D and (node as GeometryInstance3D).is_visible_in_tree():
			count += 1
		elif node is CanvasItem and (node as CanvasItem).is_visible_in_tree() and not (node is Node2D and node.get_class() == "Node2D"):
			count += 1
	return count


## "3d", "2d" or "ui": by the root, else by what the tree mostly holds.
func _kind_of(scene: Node) -> String:
	if scene is Node3D:
		return "3d"
	if scene is Control:
		return "ui"
	if scene is Node2D:
		return "2d"
	var tally := {"3d": 0, "2d": 0, "ui": 0}
	_tally(scene, tally)
	if tally["3d"] >= tally["2d"] and tally["3d"] >= tally["ui"] and tally["3d"] > 0:
		return "3d"
	if tally["2d"] > tally["ui"]:
		return "2d"
	return "ui"


func _tally(node: Node, tally: Dictionary) -> void:
	if node is Node3D:
		tally["3d"] += 1
	elif node is Control:
		tally["ui"] += 1
	elif node is Node2D:
		tally["2d"] += 1
	for child: Node in node.get_children():
		_tally(child, tally)


func _bounds_3d(scene: Node) -> AABB:
	var box := AABB()
	var first := true
	for node: Node in _all(scene):
		var visual := node as VisualInstance3D
		if visual == null or not visual.is_visible_in_tree() or visual is Light3D:
			continue
		var local := visual.get_aabb()
		if local.size == Vector3.ZERO:
			continue
		var world := visual.global_transform * local
		box = world if first else box.merge(world)
		first = false
	if first:
		box = AABB(Vector3(-1, 0, -1), Vector3(2, 2, 2))
	return box


## Where a level's things are: the middle 90% of what it places, so one huge ground
## plane or sky dome doesn't shrink everything else to a dot. Small scenes: all of it.
func _content_3d(scene: Node, whole: AABB) -> AABB:
	var centres: Array[Vector3] = []
	var boxes: Array[AABB] = []
	for node: Node in _all(scene):
		var visual := node as GeometryInstance3D
		if visual == null or not visual.is_visible_in_tree():
			continue
		var world := visual.global_transform * visual.get_aabb()
		if world.size == Vector3.ZERO:
			continue
		centres.append(world.get_center())
		boxes.append(world)
	if centres.size() < 24:
		return whole
	var xs: Array[float] = []
	var zs: Array[float] = []
	for centre: Vector3 in centres:
		xs.append(centre.x)
		zs.append(centre.z)
	xs.sort()
	zs.sort()
	var low := int(xs.size() * 0.05)
	var high := int(xs.size() * 0.95) - 1
	var area := Rect2(xs[low], zs[low], xs[high] - xs[low], zs[high] - zs[low]).grow(1.0)
	var limit: float = maxf(area.size.x, area.size.y) * 0.5
	var box := AABB()
	var first := true
	for index: int in boxes.size():
		var centre := centres[index]
		if not area.has_point(Vector2(centre.x, centre.z)) or boxes[index].get_longest_axis_size() > limit:
			continue
		box = boxes[index] if first else box.merge(boxes[index])
		first = false
	return whole if first else box


## The rectangle a node covers in the picture ([x, y, w, h] in pixels), or [] when it is out of view.
func _screen_rect(path: String, size: Vector2i) -> Array:
	var node := _scene.get_node_or_null(NodePath(path))
	var camera := _viewport.get_camera_3d()
	if node == null or camera == null:
		return []
	var box := AABB()
	var first := true
	for inner: Node in _all(node):
		var visual := inner as GeometryInstance3D
		if visual == null or not visual.is_visible_in_tree():
			continue
		var world := visual.global_transform * visual.get_aabb()
		box = world if first else box.merge(world)
		first = false
	if first:
		return []
	var rect := Rect2()
	for corner: int in 8:
		var point := box.get_endpoint(corner)
		if camera.is_position_behind(point):
			return []
		var at := camera.unproject_position(point)
		rect = Rect2(at, Vector2.ZERO) if corner == 0 else rect.expand(at)
	rect = rect.intersection(Rect2(Vector2.ZERO, Vector2(size)))
	return [rect.position.x, rect.position.y, rect.size.x, rect.size.y]


func _bounds_2d(scene: Node) -> Rect2:
	var rect := Rect2()
	var first := true
	for node: Node in _all(scene):
		var item_rect := Rect2()
		if node is Control:
			item_rect = (node as Control).get_global_rect()
		elif node is Sprite2D:
			var sprite := node as Sprite2D
			item_rect = sprite.global_transform * sprite.get_rect()
		elif node is Polygon2D:
			var polygon := node as Polygon2D
			for point: Vector2 in polygon.polygon:
				var at := polygon.global_transform * point
				item_rect = Rect2(at, Vector2.ZERO) if item_rect == Rect2() else item_rect.expand(at)
		else:
			continue
		if item_rect.size == Vector2.ZERO:
			continue
		rect = item_rect if first else rect.merge(item_rect)
		first = false
	return rect


func _all(node: Node) -> Array[Node]:
	var out: Array[Node] = [node]
	for child: Node in node.get_children(true):
		out.append_array(_all(child))
	return out


## A light and a sky when the scene brings none (an object scene usually doesn't).
func _stage_3d(scene: Node) -> Dictionary:
	var has_light := false
	var has_environment := false
	for node: Node in _all(scene):
		if node is Light3D:
			has_light = true
		if node is WorldEnvironment:
			has_environment = true
	if not has_light:
		var sun := DirectionalLight3D.new()
		sun.rotation_degrees = Vector3(-50, 35, 0)
		sun.shadow_enabled = true
		_viewport.add_child(sun)
		_extras.append(sun)
	if not has_environment:
		var environment := Environment.new()
		environment.background_mode = Environment.BG_COLOR
		environment.background_color = Color("2e3034")
		environment.ambient_light_source = Environment.AMBIENT_SOURCE_COLOR
		environment.ambient_light_color = Color(0.75, 0.78, 0.82)
		environment.ambient_light_energy = 0.7
		environment.tonemap_mode = Environment.TONE_MAPPER_FILMIC
		var world := WorldEnvironment.new()
		world.environment = environment
		_viewport.add_child(world)
		_extras.append(world)
	return {"light": not has_light, "environment": not has_environment}


# --- frames -------------------------------------------------------------------------------

func _frame(request: Dictionary) -> void:
	if _scene == null:
		_reply({"ok": false, "error": "no scene"})
		return
	var started := Time.get_ticks_usec()
	var size := Vector2i(int(request.get("w", 1280)), int(request.get("h", 800)))
	var id_pass := str(request.get("pass", "color")) == "id"
	if _kind == "ui":
		var width := int(ProjectSettings.get_setting("display/window/size/viewport_width", 1152))
		var height := int(ProjectSettings.get_setting("display/window/size/viewport_height", 648))
		size = Vector2i(int(request.get("ui_w", width)), int(request.get("ui_h", height)))
	if _viewport.size != size:
		_viewport.size = size
	if _kind == "3d":
		_aim(request, size)
	elif _kind == "2d":
		_aim_2d(request, size)
	var restore: Array = []
	if id_pass:
		restore = _id_on()
	var target := _scene as SubViewport if _scene is SubViewport else _viewport
	target.render_target_update_mode = SubViewport.UPDATE_ONCE
	await RenderingServer.frame_post_draw
	var drawn := Time.get_ticks_usec()
	var image := target.get_texture().get_image()
	var read := Time.get_ticks_usec()
	if id_pass:
		_id_off(restore)
	var payload := PackedByteArray()
	var format := str(request.get("fmt", "raw" if id_pass else "jpg"))
	match format:
		"png":
			payload = image.save_png_to_buffer()
		"webp":
			payload = image.save_webp_to_buffer(true, 0.85)
		"raw":
			image.convert(Image.FORMAT_RGBA8)
			payload = image.get_data()
		_:
			payload = image.save_jpg_to_buffer(float(request.get("quality", 0.85)))
	var encoded := Time.get_ticks_usec()
	var head := {
		"ok": true, "w": image.get_width(), "h": image.get_height(), "fmt": format,
		"draw_ms": (drawn - started) / 1000.0, "read_ms": (read - drawn) / 1000.0, "encode_ms": (encoded - read) / 1000.0,
	}
	if _kind == "3d" and request.has("select"):
		head["select"] = _screen_rect(str(request["select"]), size)
	if id_pass:
		var paths: Array[String] = []
		for node: Node in _id_nodes:
			paths.append(str(_scene.get_path_to(node)))
		head["ids"] = paths
	_reply(head, payload)


func _aim(request: Dictionary, size: Vector2i) -> void:
	var named := str(request.get("camera", ""))
	if not named.is_empty():
		var own := _scene.get_node_or_null(NodePath(named)) as Camera3D
		if own != null:
			own.make_current()
			return
	var frame_box := _bounds
	if request.has("focus"):  # frame one node of the scene, not all of it
		var focus := _scene.get_node_or_null(NodePath(str(request["focus"])))
		if focus != null:
			var box := AABB()
			var first := true
			for inner: Node in _all(focus):
				var visual := inner as GeometryInstance3D
				if visual == null or not visual.is_visible_in_tree():
					continue
				var world := visual.global_transform * visual.get_aabb()
				box = world if first else box.merge(world)
				first = false
			if not first:
				frame_box = box
	var centre := frame_box.get_center()
	var radius: float = maxf(frame_box.size.length() * 0.5, 0.05)
	var yaw := deg_to_rad(float(request.get("yaw", 35.0)))
	var pitch := deg_to_rad(float(request.get("pitch", -25.0)))
	var aspect := float(size.x) / float(size.y)
	var half := deg_to_rad(_camera.fov * 0.5)
	if aspect < 1.0:
		half = atan(tan(half) * aspect)
	var distance: float = radius / sin(half) * float(request.get("dist", 1.0))
	var direction := Vector3(sin(yaw) * cos(pitch), -sin(pitch), cos(yaw) * cos(pitch))
	_camera.near = maxf(distance * 0.01, 0.01)
	_camera.far = distance * 4.0 + radius * 4.0
	_camera.look_at_from_position(centre + direction * distance, centre, Vector3.UP)
	_camera.make_current()


func _aim_2d(request: Dictionary, size: Vector2i) -> void:
	if _rect.size == Vector2.ZERO:
		_viewport.canvas_transform = Transform2D(0.0, Vector2(size) * 0.5)
		return
	var zoom: float = minf(size.x / _rect.size.x, size.y / _rect.size.y) * 0.9 * float(request.get("zoom", 1.0))
	var centre := _rect.get_center()
	_viewport.canvas_transform = Transform2D(0.0, Vector2(zoom, zoom), 0.0, Vector2(size) * 0.5 - centre * zoom)


# --- the ID pass: every drawn node in a flat colour of its own -----------------------------

func _id_on() -> Array:
	var restore: Array = []
	_id_nodes.clear()
	for node: Node in _all(_scene):
		if node is GeometryInstance3D:
			var geometry := node as GeometryInstance3D
			_id_nodes.append(node)
			var material := StandardMaterial3D.new()
			material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
			material.albedo_color = _id_colour(_id_nodes.size())
			material.cull_mode = BaseMaterial3D.CULL_DISABLED
			restore.append([geometry, "material_override", geometry.material_override])
			geometry.material_override = material
		elif node is Light3D or node is WorldEnvironment or node is GPUParticles3D or node is Decal or node is FogVolume:
			restore.append([node, "visible", node.get("visible")])
			if node is WorldEnvironment:
				restore.append([node, "environment", (node as WorldEnvironment).environment])
				(node as WorldEnvironment).environment = null
			else:
				node.set("visible", false)
	for extra: Node in _extras:
		if extra is Light3D:
			restore.append([extra, "visible", true])
			(extra as Light3D).visible = false
		elif extra is WorldEnvironment:
			restore.append([extra, "environment", (extra as WorldEnvironment).environment])
			(extra as WorldEnvironment).environment = null
	var flat := Environment.new()
	flat.background_mode = Environment.BG_COLOR
	flat.background_color = Color.BLACK
	flat.ambient_light_source = Environment.AMBIENT_SOURCE_DISABLED
	flat.tonemap_mode = Environment.TONE_MAPPER_LINEAR
	var current := _viewport.get_camera_3d()
	if current != null:
		restore.append([current, "environment", current.environment])
		current.environment = flat
	restore.append([_viewport, "msaa_3d", _viewport.msaa_3d])
	restore.append([_viewport, "screen_space_aa", _viewport.screen_space_aa])
	restore.append([_viewport, "use_taa", _viewport.use_taa])
	restore.append([_viewport, "use_debanding", _viewport.use_debanding])
	_viewport.msaa_3d = Viewport.MSAA_DISABLED
	_viewport.screen_space_aa = Viewport.SCREEN_SPACE_AA_DISABLED
	_viewport.use_taa = false
	_viewport.use_debanding = false
	return restore


func _id_off(restore: Array) -> void:
	restore.reverse()
	for entry: Array in restore:
		if is_instance_valid(entry[0]):
			(entry[0] as Object).set(entry[1], entry[2])


## 6 bits a channel (steps of 4), so rounding through the linear buffer can't mix two ids.
func _id_colour(id: int) -> Color:
	return Color8((id & 63) * 4 + 2, ((id >> 6) & 63) * 4 + 2, ((id >> 12) & 63) * 4 + 2)


# --- the tree ------------------------------------------------------------------------------

func _tree() -> Array:
	var out: Array = []
	if _scene != null:
		_tree_into(_scene, out)
	return out


func _tree_into(node: Node, out: Array) -> void:
	var entry := {
		"path": str(_scene.get_path_to(node)), "type": node.get_class(),
		"scene": node.scene_file_path, "owned": node == _scene or node.owner == _scene,
	}
	var script := node.get_script() as Script
	if script != null:
		entry["script"] = script.resource_path
	if node is Camera3D:
		entry["camera"] = true
	out.append(entry)
	for child: Node in node.get_children():
		_tree_into(child, out)
