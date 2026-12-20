extends SceneTree
## The scene view's renderer (app/src-tauri/src/scene_view.rs starts it): a Godot process
## nobody sees that draws scenes of the project into offscreen viewports and answers on a
## local socket. It never takes focus, shows no window and makes no sound: the app starts
## it with JOINERY_BACKGROUND=1 and --audio-driver Dummy, and its window sits off every screen.
##
##   godot --path <project> --audio-driver Dummy --disable-vsync --script scene_view.gd -- --port=N --mode=saved|run
##
## saved: scripts that are not @tool are taken off the nodes before a scene enters the tree
##        and the project's autoloads never start: the picture is what Godot's own editor
##        shows, and no game code runs.
## run:   autoloads stay and every _ready runs; after SETTLE frames the scene is frozen.
##
## One request per line (JSON); one reply: a JSON line, then `bytes` of payload. Scenes
## live in named slots ("main", "before", "thumb"), each with a viewport of its own.
##
## An edit is drawn in the same trip that makes it: a frame request may carry `edits`
## (set, drag, props), applied before the picture is drawn, and ask for the picked node's
## place (`get`) and its Inspector (`inspect`) in the frame's head.

const SETTLE := 4
const FOV := 50.0
## How long the loop sleeps between polls: short while the app is asking, long when idle.
const SLEEP_BUSY := 500
const SLEEP_IDLE := 4000
## The longest value text the Inspector is sent; longer ones are summed up and shown only.
const VALUE_MAX := 2000
## Properties the Inspector leaves out: the script is the header's, a path is the file's own.
const HIDDEN := ["script", "resource_path", "resource_scene_unique_id"]
## The layer grids: the project's names for them and how many there are.
const LAYERS := {
	PROPERTY_HINT_LAYERS_2D_RENDER: ["2d_render", 20], PROPERTY_HINT_LAYERS_2D_PHYSICS: ["2d_physics", 32],
	PROPERTY_HINT_LAYERS_2D_NAVIGATION: ["2d_navigation", 32], PROPERTY_HINT_LAYERS_3D_RENDER: ["3d_render", 20],
	PROPERTY_HINT_LAYERS_3D_PHYSICS: ["3d_physics", 32], PROPERTY_HINT_LAYERS_3D_NAVIGATION: ["3d_navigation", 32],
	PROPERTY_HINT_LAYERS_AVOIDANCE: ["avoidance", 32],
}

class Slot:
	var viewport: SubViewport
	var scene: Node
	## The scene as Godot read its file: what the file sets, and what it inherits from.
	var packed: PackedScene
	var kind := ""
	var bounds := AABB()
	var whole := AABB()
	var rect := Rect2()
	var ui_size := Vector2i()
	var camera: Camera3D
	var extras: Array[Node] = []
	## Scripts taken off as saved, by node id: the script and the values the file gave it.
	var scripts: Dictionary = {}
	## The scene's own built-in resources the Inspector has shown, by their id in the file.
	var subs: Dictionary = {}

var _server := TCPServer.new()
var _peer: StreamPeerTCP
var _buffer := PackedByteArray()
var _mode := "saved"
var _slots: Dictionary = {}
var _busy := false
var _asked := 0
## Placed scenes' own states, by path, with the file's time when read: what a placed scene's
## root is when nothing overrides it.
var _states: Dictionary = {}
## A resource file's type, by path and time: the pickers' list is read once.
var _types: Dictionary = {}
## Every resource file of the project as [path, type], and when it was read.
var _catalogue: Array = []
var _catalogued := 0


func _initialize() -> void:
	var port := 0
	for arg: String in OS.get_cmdline_user_args():
		if arg.begins_with("--port="):
			port = int(arg.trim_prefix("--port="))
		elif arg.begins_with("--mode="):
			_mode = arg.trim_prefix("--mode=")
	if _mode != "run":
		# Before the root enters the tree: no autoload ever runs its _ready.
		for child: Node in root.get_children():
			root.remove_child(child)
			child.free()
	_hide_window.call_deferred()
	# Idle, the loop only polls the socket and draws nothing.
	OS.low_processor_usage_mode = true
	OS.low_processor_usage_mode_sleep_usec = 4000
	if _server.listen(port, "127.0.0.1") != OK:
		quit(2)
		return
	process_frame.connect(_poll)
	print("scene_view ready port=%d mode=%s display=%s" % [port, _mode, DisplayServer.get_name()])


## The process needs a window to have a renderer; it stays off every screen.
func _hide_window() -> void:
	if DisplayServer.get_name() == "headless":
		return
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
			_buffer.clear()
		return
	if Time.get_ticks_msec() - _asked > 1500:
		OS.low_processor_usage_mode_sleep_usec = SLEEP_IDLE
	_peer.poll()
	if _peer.get_status() != StreamPeerTCP.STATUS_CONNECTED:
		# The app went away: nothing left to draw for.
		quit()
		return
	if _busy:
		return
	var available := _peer.get_available_bytes()
	if available > 0:
		_buffer.append_array(_peer.get_data(available)[1])
	var newline := _buffer.find(10)
	if newline < 0:
		return
	var line := _buffer.slice(0, newline).get_string_from_utf8()
	_buffer = _buffer.slice(newline + 1)
	var request: Variant = JSON.parse_string(line)
	# Asked something: answer the next ones without the idle sleep in between.
	_asked = Time.get_ticks_msec()
	OS.low_processor_usage_mode_sleep_usec = SLEEP_BUSY
	if request is Dictionary:
		_busy = true
		await _handle(request)
		_busy = false
	else:
		_reply({"ok": false, "error": "not a request"})


func _reply(head: Dictionary, payload := PackedByteArray()) -> void:
	head["bytes"] = payload.size()
	_peer.put_data((JSON.stringify(head) + "\n").to_utf8_buffer())
	if not payload.is_empty():
		_peer.put_data(payload)


func _handle(request: Dictionary) -> void:
	var op := str(request.get("op", ""))
	match op:
		"ping":
			_reply({"ok": true, "mode": _mode, "display": DisplayServer.get_name(), "version": Engine.get_version_info().get("string", "")})
		"open":
			await _open(request)
		"close":
			_close(str(request.get("slot", "main")))
			_reply({"ok": true})
		"quit":
			_reply({"ok": true})
			quit()
		"resources":
			_reply(_resources(request))
		"frame", "pick", "get", "set", "drag", "inspect", "props":
			var slot := _slots.get(str(request.get("slot", "main"))) as Slot
			if slot == null or slot.scene == null:
				_reply({"ok": false, "error": "no scene"})
			elif op == "frame":
				await _frame(slot, request)
			elif op == "pick":
				await _pick(slot, request)
			elif op == "get":
				_reply(_describe(slot, _node(slot, request)))
			elif op == "inspect":
				_reply(_inspect(slot, _node(slot, request), _open_of(request)))
			else:
				var done := _apply(slot, request)
				if bool(request.get("inspect", false)) and done.get("ok", false):
					done["inspected"] = _inspect(slot, _node(slot, request), _open_of(request))
				_reply(done)
		_:
			_reply({"ok": false, "error": "unknown op"})


# --- opening -----------------------------------------------------------------------------

func _close(name: String) -> void:
	var slot := _slots.get(name) as Slot
	if slot == null:
		return
	_slots.erase(name)
	if is_instance_valid(slot.viewport):
		slot.viewport.queue_free()


func _open(request: Dictionary) -> void:
	var started := Time.get_ticks_usec()
	var name := str(request.get("slot", "main"))
	var path := str(request.get("scene", ""))
	_close(name)
	await process_frame
	var packed := ResourceLoader.load(path, "PackedScene", ResourceLoader.CACHE_MODE_REPLACE if bool(request.get("fresh", false)) else ResourceLoader.CACHE_MODE_REUSE) as PackedScene
	if packed == null:
		_reply({"ok": false, "error": "Godot couldn't load this scene."})
		return
	var scene := packed.instantiate()
	if scene == null:
		_reply({"ok": false, "error": "Godot couldn't build this scene."})
		return
	var slot := Slot.new()
	slot.packed = packed
	# A scene opened (again) may be after a save of a scene it places: read those afresh too.
	_states.clear()
	var stripped := 0
	if _mode != "run":
		stripped = _strip(scene, slot.scripts)
	slot.scene = scene
	slot.kind = _kind_of(scene)
	slot.viewport = SubViewport.new()
	slot.viewport.own_world_3d = true
	slot.viewport.render_target_update_mode = SubViewport.UPDATE_DISABLED
	slot.viewport.render_target_clear_mode = SubViewport.CLEAR_MODE_ALWAYS
	slot.viewport.size = Vector2i(64, 64)
	root.add_child(slot.viewport)
	slot.viewport.add_child(scene)
	_slots[name] = slot
	for frame: int in SETTLE:
		await process_frame
	if _mode == "run":
		scene.process_mode = Node.PROCESS_MODE_DISABLED
	var added := {}
	var cameras: Array[String] = []
	if slot.kind == "3d":
		slot.whole = _bounds_3d(scene)
		slot.bounds = _content_3d(scene, slot.whole, str(request.get("frame", "")))
		slot.camera = Camera3D.new()
		slot.camera.fov = FOV
		slot.viewport.add_child(slot.camera)
		slot.extras.append(slot.camera)
		added = _stage_3d(slot)
		for node: Node in _all(scene):
			if node is Camera3D:
				cameras.append(str(scene.get_path_to(node)))
	else:
		slot.rect = _bounds_2d(scene)
		if scene is SubViewport:
			slot.ui_size = (scene as SubViewport).size
		else:
			slot.ui_size = Vector2i(int(ProjectSettings.get_setting("display/window/size/viewport_width", 1152)), int(ProjectSettings.get_setting("display/window/size/viewport_height", 648)))
	_reply({
		"ok": true, "slot": name, "kind": slot.kind, "root": scene.get_class(),
		"nodes": _count(scene), "visuals": _visuals(scene), "scripts_stripped": stripped,
		"bounds": _aabb(slot.bounds), "whole": _aabb(slot.whole),
		"rect": [slot.rect.position.x, slot.rect.position.y, slot.rect.size.x, slot.rect.size.y],
		"ui_size": [slot.ui_size.x, slot.ui_size.y], "added": added, "cameras": cameras,
		"open_ms": (Time.get_ticks_usec() - started) / 1000.0,
	})


func _aabb(box: AABB) -> Array:
	return [box.position.x, box.position.y, box.position.z, box.size.x, box.size.y, box.size.z]


## Take every script that is not @tool off the tree; how many were taken. What the file
## gave each script's own variables is kept (`kept`, by node id) for the Inspector.
func _strip(node: Node, kept: Dictionary) -> int:
	var count := 0
	var script := node.get_script() as Script
	if script != null and not script.is_tool():
		var values := {}
		for info: Dictionary in script.get_script_property_list():
			var name := str(info.get("name", ""))
			if int(info.get("usage", 0)) & PROPERTY_USAGE_STORAGE and not name.is_empty():
				values[name] = node.get(name)
		kept[node.get_instance_id()] = {"script": script, "values": values}
		node.set_script(null)
		count += 1
	for child: Node in node.get_children(true):
		count += _strip(child, kept)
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
		elif node is CanvasItem and (node as CanvasItem).is_visible_in_tree() and node.get_class() != "Node2D" and node.get_class() != "Control":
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
	for node: Node in _all(scene):
		if node is Node3D:
			tally["3d"] += 1
		elif node is Control:
			tally["ui"] += 1
		elif node is Node2D:
			tally["2d"] += 1
	if tally["3d"] >= tally["2d"] and tally["3d"] >= tally["ui"] and tally["3d"] > 0:
		return "3d"
	if tally["2d"] > tally["ui"]:
		return "2d"
	return "ui"


func _all(node: Node) -> Array[Node]:
	var out: Array[Node] = [node]
	for child: Node in node.get_children(true):
		out.append_array(_all(child))
	return out


## The box around everything a node draws, in the world; `found` false when it draws nothing.
func _box_of(node: Node) -> Dictionary:
	var box := AABB()
	var first := true
	for inner: Node in _all(node):
		var visual := inner as VisualInstance3D
		if visual == null or not visual.is_visible_in_tree() or visual is Light3D:
			continue
		var local := visual.get_aabb()
		if local.size == Vector3.ZERO:
			continue
		var world := visual.global_transform * local
		box = world if first else box.merge(world)
		first = false
	return {"box": box, "found": not first}


func _bounds_3d(scene: Node) -> AABB:
	var got := _box_of(scene)
	return got["box"] if got["found"] else AABB(Vector3(-1, 0, -1), Vector3(2, 2, 2))


## What the camera frames. A level ("level"): the middle 90% of what it places, so one
## huge ground plane or sky dome doesn't shrink everything else to a dot. A single object
## ("object"): all of it. Not said: a level's framing once there are many things to place.
func _content_3d(scene: Node, whole: AABB, frame := "") -> AABB:
	if frame == "object":
		return whole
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
	if centres.size() < (2 if frame == "level" else 24):
		return whole
	var xs: Array[float] = []
	var zs: Array[float] = []
	for centre: Vector3 in centres:
		xs.append(centre.x)
		zs.append(centre.z)
	xs.sort()
	zs.sort()
	var low := int(floor(xs.size() * 0.05))
	var high := maxi(low, int(ceil(xs.size() * 0.95)) - 1)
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


func _item_rect(node: Node) -> Rect2:
	if node is Control:
		return (node as Control).get_global_rect()
	if node is Sprite2D:
		var sprite := node as Sprite2D
		return sprite.global_transform * sprite.get_rect()
	if node is Polygon2D:
		var polygon := node as Polygon2D
		var rect := Rect2()
		var first := true
		for point: Vector2 in polygon.polygon:
			var at := polygon.global_transform * point
			rect = Rect2(at, Vector2.ZERO) if first else rect.expand(at)
			first = false
		return rect
	return Rect2()


func _bounds_2d(scene: Node) -> Rect2:
	var rect := Rect2()
	var first := true
	for node: Node in _all(scene):
		var item := _item_rect(node)
		if item.size == Vector2.ZERO:
			continue
		rect = item if first else rect.merge(item)
		first = false
	return rect


## A light and a plain backdrop when the scene brings none (an object scene usually doesn't).
func _stage_3d(slot: Slot) -> Dictionary:
	var has_light := false
	var has_environment := false
	for node: Node in _all(slot.scene):
		if node is Light3D:
			has_light = true
		if node is WorldEnvironment:
			has_environment = true
	if not has_light:
		var sun := DirectionalLight3D.new()
		sun.rotation_degrees = Vector3(-50, 35, 0)
		sun.shadow_enabled = true
		slot.viewport.add_child(sun)
		slot.extras.append(sun)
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
		slot.viewport.add_child(world)
		slot.extras.append(world)
	return {"light": not has_light, "environment": not has_environment}


# --- frames -------------------------------------------------------------------------------

func _target(slot: Slot) -> SubViewport:
	return slot.scene as SubViewport if slot.scene is SubViewport else slot.viewport


func _size(slot: Slot, request: Dictionary) -> Vector2i:
	if slot.kind == "ui":
		return slot.ui_size
	return Vector2i(clampi(int(request.get("w", 1280)), 16, 4096), clampi(int(request.get("h", 800)), 16, 4096))


func _frame(slot: Slot, request: Dictionary) -> void:
	var started := Time.get_ticks_usec()
	var size := _size(slot, request)
	var target := _target(slot)
	if target.size != size and not slot.scene is SubViewport:
		target.size = size
	var head := {"ok": true, "kind": slot.kind}
	# The edits it carries first, so this very picture shows them.
	var edits: Array = request.get("edits", [])
	if not edits.is_empty():
		var done: Array = []
		for edit: Variant in edits:
			done.append(_apply(slot, edit) if edit is Dictionary else {"ok": false, "error": "not an edit"})
		head["edits"] = done
	if slot.kind == "3d":
		head.merge(_aim(slot, request, size))
	elif slot.kind == "2d":
		head.merge(_aim_2d(slot, request, size))
	target.render_target_update_mode = SubViewport.UPDATE_ONCE
	await RenderingServer.frame_post_draw
	var image := target.get_texture().get_image()
	var payload := image.save_png_to_buffer() if str(request.get("fmt", "jpg")) == "png" else image.save_jpg_to_buffer(clampf(float(request.get("quality", 0.85)), 0.3, 1.0))
	head["w"] = image.get_width()
	head["h"] = image.get_height()
	head["ms"] = (Time.get_ticks_usec() - started) / 1000.0
	var picked := _node(slot, request, "select")
	if picked != null:
		head["select"] = _screen_rect(slot, picked, size)
		if slot.kind == "3d" and picked is Node3D:
			head["gizmo"] = _gizmo(slot, picked as Node3D, str(request.get("space", "world")))
		elif slot.kind == "2d" and picked is Node2D:
			head["gizmo"] = _gizmo_2d(slot, picked as Node2D, str(request.get("space", "world")))
		if bool(request.get("get", false)) or not edits.is_empty():
			head["placed"] = _describe(slot, picked)
		if bool(request.get("inspect", false)):
			head["inspected"] = _inspect(slot, picked, _open_of(request))
	_reply(head, payload)


## Point the slot's camera: an orbit around the framed box, or one of the scene's own cameras.
func _aim(slot: Slot, request: Dictionary, size: Vector2i) -> Dictionary:
	var named := str(request.get("camera", ""))
	if not named.is_empty():
		var own := slot.scene.get_node_or_null(NodePath(named)) as Camera3D
		if own != null:
			own.make_current()
			return {"own_camera": true}
	var box := slot.bounds
	var focus := _node(slot, request, "focus")
	if focus != null:
		var got := _box_of(focus)
		if got["found"]:
			box = got["box"]
	var pan: Array = request.get("pan", [0, 0, 0])
	var centre := box.get_center() + Vector3(float(pan[0]), float(pan[1]), float(pan[2]))
	var radius: float = maxf(box.size.length() * 0.5, 0.05)
	var yaw := deg_to_rad(float(request.get("yaw", 35.0)))
	var pitch := deg_to_rad(clampf(float(request.get("pitch", -25.0)), -89.0, 89.0))
	var aspect := float(size.x) / float(size.y)
	var half := deg_to_rad(FOV * 0.5)
	if aspect < 1.0:
		half = atan(tan(half) * aspect)
	var distance: float = radius / sin(half) * clampf(float(request.get("dist", 1.0)), 0.02, 50.0)
	var direction := Vector3(sin(yaw) * cos(pitch), -sin(pitch), cos(yaw) * cos(pitch))
	var camera := slot.camera
	camera.near = maxf(distance * 0.01, 0.01)
	camera.far = distance * 4.0 + radius * 8.0 + slot.whole.size.length()
	camera.look_at_from_position(centre + direction * distance, centre, Vector3.UP)
	camera.make_current()
	var basis := camera.global_basis
	return {
		"right": [basis.x.x, basis.x.y, basis.x.z], "up": [basis.y.x, basis.y.y, basis.y.z],
		# How many metres one pixel covers at the point the camera looks at (for panning).
		"metres_per_px": 2.0 * distance * tan(deg_to_rad(FOV * 0.5)) / float(size.y),
	}


func _aim_2d(slot: Slot, request: Dictionary, size: Vector2i) -> Dictionary:
	var fit := 1.0
	var centre := Vector2.ZERO
	if slot.rect.size != Vector2.ZERO:
		fit = minf(size.x / slot.rect.size.x, size.y / slot.rect.size.y) * 0.9
		centre = slot.rect.get_center()
	var zoom: float = fit * clampf(float(request.get("zoom", 1.0)), 0.05, 64.0)
	var pan: Array = request.get("pan", [0, 0])
	centre += Vector2(float(pan[0]), float(pan[1]))
	slot.viewport.canvas_transform = Transform2D(0.0, Vector2(zoom, zoom), 0.0, Vector2(size) * 0.5 - centre * zoom)
	return {"units_per_px": 1.0 / zoom}


func _node(slot: Slot, request: Dictionary, key := "node") -> Node:
	var path := str(request.get(key, ""))
	if path.is_empty():
		return null
	return slot.scene if path == "." else slot.scene.get_node_or_null(NodePath(path))


## The rectangle a node covers in the picture ([x, y, w, h] in pixels), or [] when out of view.
func _screen_rect(slot: Slot, node: Node, size: Vector2i) -> Array:
	var rect := Rect2()
	if slot.kind == "3d":
		var camera := slot.viewport.get_camera_3d()
		var got := _box_of(node)
		if camera == null or not got["found"]:
			return []
		var box: AABB = got["box"]
		for corner: int in 8:
			var point := box.get_endpoint(corner)
			if camera.is_position_behind(point):
				return []
			var at := camera.unproject_position(point)
			rect = Rect2(at, Vector2.ZERO) if corner == 0 else rect.expand(at)
	else:
		var first := true
		for inner: Node in _all(node):
			var item := _item_rect(inner)
			if item.size == Vector2.ZERO:
				continue
			rect = item if first else rect.merge(item)
			first = false
		if first:
			return []
		if slot.kind == "2d":
			rect = slot.viewport.canvas_transform * rect
	rect = rect.intersection(Rect2(Vector2.ZERO, Vector2(size)))
	if rect.size == Vector2.ZERO:
		return []
	return [rect.position.x, rect.position.y, rect.size.x, rect.size.y]


## Where the move, turn and size handles of a node sit in the picture.
func _gizmo(slot: Slot, node: Node3D, space: String) -> Dictionary:
	var camera := slot.viewport.get_camera_3d()
	var origin := node.global_position
	if camera == null or camera.is_position_behind(origin):
		return {"visible": false}
	var length := camera.global_position.distance_to(origin) * 0.16
	var basis := node.global_basis.orthonormalized() if space == "local" else Basis.IDENTITY
	var at := camera.unproject_position(origin)
	var tips: Array = []
	var facing: Array = []
	var toward := (camera.global_position - origin).normalized()
	for axis: Vector3 in [basis.x, basis.y, basis.z]:
		var tip := origin + axis * length
		var point := at if camera.is_position_behind(tip) else camera.unproject_position(tip)
		tips.append([point.x, point.y])
		facing.append(axis.dot(toward))
	return {"visible": true, "origin": [at.x, at.y], "tips": tips, "facing": facing, "length": length}


## A 2D node's handles: two arms, X and Y, a fixed 64 pixels long on screen. `facing` -1
## says a turn on screen is the node's own (the canvas's y runs down, like the screen's).
func _gizmo_2d(slot: Slot, node: Node2D, space: String) -> Dictionary:
	var canvas := slot.viewport.canvas_transform
	var at := canvas * node.global_position
	var basis := node.global_transform.orthonormalized() if space == "local" else Transform2D.IDENTITY
	var zoom := canvas.get_scale().x
	var tips: Array = []
	for axis: Vector2 in [basis.x, basis.y]:
		var tip := at + axis.normalized() * 64.0
		tips.append([tip.x, tip.y])
	return {"visible": true, "origin": [at.x, at.y], "tips": tips, "facing": [-1, -1], "length": 64.0 / zoom}


# --- picking: every drawn node in a flat colour of its own --------------------------------------

func _pick(slot: Slot, request: Dictionary) -> void:
	var size := _size(slot, request)
	var at := Vector2(float(request.get("x", 0)), float(request.get("y", 0)))
	var found: Node = null
	if slot.kind == "3d":
		_aim(slot, request, size)
		var nodes: Array[Node] = []
		var restore := _id_on(slot, nodes)
		slot.viewport.size = size
		slot.viewport.render_target_update_mode = SubViewport.UPDATE_ONCE
		await RenderingServer.frame_post_draw
		var image := slot.viewport.get_texture().get_image()
		_id_off(restore)
		var cx := int(round(at.x))
		var cy := int(round(at.y))
		var w := image.get_width()
		var h := image.get_height()
		# Check the exact pixel first, then a tight expanding ring (up to 4 px) so thin/small
		# meshes and edges are forgiving to click. Each channel uses 4-step buckets (+2 center),
		# so integer division by 4 tolerates ±1 sRGB/tonemap rounding without mixing IDs.
		var offsets: Array[Vector2i] = [Vector2i(0, 0)]
		for rad: int in range(1, 5):
			for dy: int in range(-rad, rad + 1):
				for dx: int in range(-rad, rad + 1):
					if absi(dx) == rad or absi(dy) == rad:
						offsets.append(Vector2i(dx, dy))
		for off: Vector2i in offsets:
			var px := cx + off.x
			var py := cy + off.y
			if px < 0 or py < 0 or px >= w or py >= h:
				continue
			var colour := image.get_pixel(px, py)
			var r := roundi(colour.r * 255.0)
			var g := roundi(colour.g * 255.0)
			var b := roundi(colour.b * 255.0)
			if r + g + b <= 3:
				continue
			var index := (r / 4) | ((g / 4) << 6) | ((b / 4) << 12)
			if index >= 1 and index <= nodes.size():
				found = nodes[index - 1]
				break
	else:
		var point := at
		if slot.kind == "2d":
			point = slot.viewport.canvas_transform.affine_inverse() * at
		var every := _all(slot.scene)
		every.reverse()  # what is drawn last is on top
		for node: Node in every:
			if node is CanvasItem and not (node as CanvasItem).is_visible_in_tree():
				continue
			var item := _item_rect(node)
			if item.size != Vector2.ZERO and item.has_point(point) and node != slot.scene:
				found = node
				break
	if found == null:
		_reply({"ok": true, "node": "", "inner": ""})
		return
	# A placed scene is picked as one thing: climb to the node the open scene holds itself.
	var owned := found
	while owned != slot.scene and owned.owner != slot.scene:
		owned = owned.get_parent()
	_reply({"ok": true, "node": str(slot.scene.get_path_to(owned)), "inner": str(slot.scene.get_path_to(found))})


func _id_on(slot: Slot, nodes: Array[Node]) -> Array:
	var restore: Array = []
	for node: Node in _all(slot.scene):
		if node is GeometryInstance3D:
			var geometry := node as GeometryInstance3D
			nodes.append(node)
			var material := StandardMaterial3D.new()
			material.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
			material.albedo_color = _id_colour(nodes.size())
			material.cull_mode = BaseMaterial3D.CULL_DISABLED
			restore.append([geometry, "material_override", geometry.material_override])
			geometry.material_override = material
		elif node is Light3D or node is GPUParticles3D or node is Decal or node is FogVolume:
			restore.append([node, "visible", node.get("visible")])
			node.set("visible", false)
		elif node is WorldEnvironment:
			restore.append([node, "environment", (node as WorldEnvironment).environment])
			(node as WorldEnvironment).environment = null
	for extra: Node in slot.extras:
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
	var current := slot.viewport.get_camera_3d()
	if current != null:
		restore.append([current, "environment", current.environment])
		current.environment = flat
	for setting: String in ["msaa_3d", "screen_space_aa", "use_taa", "use_debanding"]:
		restore.append([slot.viewport, setting, slot.viewport.get(setting)])
	slot.viewport.msaa_3d = Viewport.MSAA_DISABLED
	slot.viewport.screen_space_aa = Viewport.SCREEN_SPACE_AA_DISABLED
	slot.viewport.use_taa = false
	slot.viewport.use_debanding = false
	return restore


func _id_off(restore: Array) -> void:
	restore.reverse()
	for entry: Array in restore:
		if is_instance_valid(entry[0]):
			(entry[0] as Object).set(entry[1], entry[2])


## 6 bits a channel (steps of 4), so rounding through the linear buffer can't mix two ids.
func _id_colour(id: int) -> Color:
	return Color8((id & 63) * 4 + 2, ((id >> 6) & 63) * 4 + 2, ((id >> 12) & 63) * 4 + 2)


# --- a node's place, read and changed -----------------------------------------------------------

func _floats(transform: Transform3D) -> Array:
	var b := transform.basis
	var o := transform.origin
	# Row by row, then the origin: the order Godot writes a Transform3D in a scene file.
	return [b.x.x, b.y.x, b.z.x, b.x.y, b.y.y, b.z.y, b.x.z, b.y.z, b.z.z, o.x, o.y, o.z]


## A Transform2D as six numbers: the x axis, the y axis, the origin.
func _floats_2d(transform: Transform2D) -> Array:
	return [transform.x.x, transform.x.y, transform.y.x, transform.y.y, transform.origin.x, transform.origin.y]


func _transform_2d(values: Array) -> Transform2D:
	var v: Array[float] = []
	for value: Variant in values:
		v.append(float(value))
	return Transform2D(Vector2(v[0], v[1]), Vector2(v[2], v[3]), Vector2(v[4], v[5]))


func _transform(values: Array) -> Transform3D:
	var v: Array[float] = []
	for value: Variant in values:
		v.append(float(value))
	return Transform3D(Basis(Vector3(v[0], v[3], v[6]), Vector3(v[1], v[4], v[7]), Vector3(v[2], v[5], v[8])), Vector3(v[9], v[10], v[11]))


## What the app shows and saves for a node: its numbers, and the text Godot writes for
## them in a scene file (null: the property is at its default and has no line).
func _describe(slot: Slot, node: Node) -> Dictionary:
	if node == null:
		return {"ok": false, "error": "no such node"}
	var out := {"ok": true, "node": str(slot.scene.get_path_to(node)), "type": node.get_class(), "owned": node == slot.scene or node.owner == slot.scene}
	if node is Node3D:
		var spatial := node as Node3D
		var rotation := spatial.rotation_degrees
		var scale := spatial.scale
		out.merge({
			"dim": "3d", "transform": _floats(spatial.transform),
			"position": [spatial.position.x, spatial.position.y, spatial.position.z],
			"rotation": [rotation.x, rotation.y, rotation.z], "scale": [scale.x, scale.y, scale.z],
			"props": {"transform": _line(slot, node, "transform", spatial.transform)},
		})
	elif node is Node2D:
		var flat := node as Node2D
		out.merge({
			"dim": "2d", "transform": _floats_2d(flat.transform),
			"position": [flat.position.x, flat.position.y], "rotation": [flat.rotation_degrees], "scale": [flat.scale.x, flat.scale.y],
			"props": {
				"position": _line(slot, node, "position", flat.position),
				"rotation": _line(slot, node, "rotation", flat.rotation),
				"scale": _line(slot, node, "scale", flat.scale),
			},
		})
	else:
		out["dim"] = "ui" if node is Control else ""
	return out


## A place's line as the scene file holds it: Godot's text, or null when it is what the node
## is without a line (the class's default, or what the scene it comes from sets).
func _line(slot: Slot, node: Node, name: String, value: Variant) -> Variant:
	return null if _same(value, _default(slot, node, name)) else var_to_str(value)


# --- edits --------------------------------------------------------------------------------

## One edit by op: "set" (a place from numbers), "drag" (a handle) or "props" (the Inspector).
func _apply(slot: Slot, edit: Dictionary) -> Dictionary:
	match str(edit.get("op", "")):
		"set":
			return _place(slot, edit)
		"drag":
			return _drag(slot, edit)
		"props":
			return _set_props(slot, edit)
	return {"ok": false, "error": "not an edit"}


## The open built-in resources a request names (`open`: property paths, each a list).
func _open_of(request: Dictionary) -> Array:
	var open: Variant = request.get("open", [])
	return open if open is Array else []


# --- the inspector ------------------------------------------------------------------------

## A node's properties as Godot's own Inspector lists them (get_property_list, the ones it
## shows in the editor), in its sections (one per class, the node's own first, as Godot
## shows them) and groups. Each value is Godot's own text (var_to_str). A built-in resource
## (a BoxMesh, a material, a collision shape) can be opened in place: `open` names the
## property paths whose own properties come along. As saved, a script that was taken off
## still shows its exported variables, as the file sets them.
func _inspect(slot: Slot, node: Node, open: Array = []) -> Dictionary:
	if node == null:
		return {"ok": false, "error": "no such node"}
	var out := {
		"ok": true, "node": str(slot.scene.get_path_to(node)), "type": node.get_class(), "name": str(node.name),
		"owned": node == slot.scene or node.owner == slot.scene, "sections": _sections(slot, node, [], open),
	}
	var script := _script_of(slot, node)
	if script != null:
		out["script"] = script.resource_path
	if node != slot.scene and not node.scene_file_path.is_empty():
		out["scene"] = node.scene_file_path
	return out


func _sections(slot: Slot, object: Object, path: Array, open: Array) -> Array:
	var sections: Array = []
	var section := {}
	var group := ""
	var prefix := ""
	var subgroup := ""
	var sub_prefix := ""
	for info: Dictionary in _property_list(slot, object):
		var usage := int(info.get("usage", 0))
		var name := str(info.get("name", ""))
		if usage & PROPERTY_USAGE_CATEGORY:
			section = {"category": name, "props": []}
			sections.append(section)
			group = ""
			prefix = ""
			subgroup = ""
			sub_prefix = ""
			continue
		if usage & PROPERTY_USAGE_GROUP:
			group = name
			prefix = str(info.get("hint_string", ""))
			subgroup = ""
			sub_prefix = ""
			continue
		if usage & PROPERTY_USAGE_SUBGROUP:
			subgroup = name
			sub_prefix = str(info.get("hint_string", ""))
			continue
		if not (usage & PROPERTY_USAGE_EDITOR) or usage & PROPERTY_USAGE_INTERNAL or name in HIDDEN:
			continue
		if not sub_prefix.is_empty() and not name.begins_with(sub_prefix):
			subgroup = ""
			sub_prefix = ""
		if not prefix.is_empty() and not name.begins_with(prefix):
			group = ""
			prefix = ""
			subgroup = ""
			sub_prefix = ""
		if section.is_empty():
			section = {"category": object.get_class(), "props": []}
			sections.append(section)
		var shown := name
		if not sub_prefix.is_empty() and shown.begins_with(sub_prefix):
			shown = shown.substr(sub_prefix.length())
		elif not prefix.is_empty() and shown.begins_with(prefix):
			shown = shown.substr(prefix.length())
		var hint := int(info.get("hint", 0))
		var entry := {
			"name": name, "label": shown.capitalize(), "type": int(info.get("type", TYPE_NIL)),
			"hint": hint, "hint_string": str(info.get("hint_string", "")),
			"group": group, "subgroup": subgroup, "read_only": usage & PROPERTY_USAGE_READ_ONLY != 0,
		}
		var value: Variant = _get_value(slot, object, name)
		var fallback: Variant = _default(slot, object, name)
		entry["changed"] = not _same(value, fallback)
		if value is Object or entry["type"] == TYPE_OBJECT:
			_object_entry(slot, object, entry, value, path + [name], open)
			entry["default"] = "null" if fallback == null else _text(slot, fallback)
		else:
			var text := var_to_str(value)
			if text.length() > VALUE_MAX:
				# A long list or table is shown by its size; it is changed in Godot.
				entry["value"] = _summary(value)
				entry["read_only"] = true
				entry["big"] = true
			else:
				entry["value"] = text
				entry["default"] = var_to_str(fallback)
		if LAYERS.has(hint):
			entry["layers"] = _layer_names(hint)
		section["props"].append(entry)
	# Godot shows the object's own class first and Object's last.
	sections.reverse()
	return sections


## What an object value shows: a resource by its file (or as built in, openable in place),
## a node by its path from the one inspected.
func _object_entry(slot: Slot, owner_object: Object, entry: Dictionary, value: Variant, at: Array, open: Array) -> void:
	if value == null:
		entry["value"] = "null"
		return
	if value is Node:
		var from := owner_object as Node
		entry["value"] = var_to_str(from.get_path_to(value as Node)) if from != null and (value as Node).is_inside_tree() else ""
		entry["node_ref"] = true
		entry["read_only"] = true
		return
	var resource := value as Resource
	if resource == null:
		entry["value"] = ""
		entry["read_only"] = true
		return
	var path := resource.resource_path
	var builtin := path.is_empty() or path.contains("::")
	var res := {"class": resource.get_class(), "name": resource.resource_name, "builtin": builtin}
	if builtin:
		entry["value"] = _text(slot, resource)
		# One of this scene's own: its properties are in the scene file and can be changed here.
		var scene_path := slot.scene.scene_file_path
		res["own"] = not scene_path.is_empty() and path.begins_with(scene_path + "::")
		if open.has(at):
			res["sections"] = _sections(slot, resource, at, open)
	else:
		entry["value"] = 'Resource("%s")' % path
		res["path"] = path
	entry["res"] = res


func _summary(value: Variant) -> String:
	if value is Array or typeof(value) >= TYPE_PACKED_BYTE_ARRAY:
		return "%d items" % value.size()
	if value is Dictionary:
		return "%d entries" % (value as Dictionary).size()
	return type_string(typeof(value))


## A layer grid's names the project gave, by layer number ("1"…).
func _layer_names(hint: int) -> Dictionary:
	var kind: Array = LAYERS[hint]
	var names := {}
	for layer: int in range(1, int(kind[1]) + 1):
		var name := str(ProjectSettings.get_setting("layer_names/%s/layer_%d" % [kind[0], layer], ""))
		if not name.is_empty():
			names[str(layer)] = name
	return {"count": kind[1], "names": names}


## The script on a node: the one it runs, or, as saved, the one taken off it.
func _script_of(slot: Slot, object: Object) -> Script:
	var kept := _kept(slot, object)
	return kept["script"] as Script if not kept.is_empty() else object.get_script() as Script


func _kept(slot: Slot, object: Object) -> Dictionary:
	return slot.scripts.get(object.get_instance_id(), {}) if object is Node else {}


## The object's properties, with a taken-off script's own after its classes' (where
## Godot lists a running script's).
func _property_list(slot: Slot, object: Object) -> Array[Dictionary]:
	var list: Array[Dictionary] = object.get_property_list()
	var kept := _kept(slot, object)
	if not kept.is_empty():
		var script := kept["script"] as Script
		var own: Array[Dictionary] = script.get_script_property_list()
		if own.is_empty() or not (int(own[0].get("usage", 0)) & PROPERTY_USAGE_CATEGORY):
			var title := str(script.get_global_name())
			own.push_front({"name": title if not title.is_empty() else script.resource_path.get_file(), "type": TYPE_NIL, "usage": PROPERTY_USAGE_CATEGORY})
		list.append_array(own)
	return list


func _get_value(slot: Slot, object: Object, name: String) -> Variant:
	var kept := _kept(slot, object)
	if not kept.is_empty() and (kept["values"] as Dictionary).has(name):
		return kept["values"][name]
	return object.get(name)


func _set_value(slot: Slot, object: Object, name: String, value: Variant) -> void:
	var kept := _kept(slot, object)
	if not kept.is_empty() and (kept["values"] as Dictionary).has(name):
		kept["values"][name] = value
		return
	object.set(name, value)


## What a property is when the scene file has no line for it: for a node an inherited scene
## holds from its base (or its root), what the base sets; for a placed scene's root, what
## that scene sets; else the script's default, else the class's.
func _default(slot: Slot, object: Object, name: String) -> Variant:
	var node := object as Node
	if node != null and (node == slot.scene or node.owner == slot.scene) and slot.packed != null:
		var base := slot.packed.get_state().get_base_scene_state()
		while base != null:
			var found := _set_in(base, _path_in(slot, node), name)
			if not found.is_empty():
				return found[0]
			base = base.get_base_scene_state()
	if node != null and node != slot.scene and not node.scene_file_path.is_empty():
		var state := _state_of(node.scene_file_path)
		if state != null and state.get_node_count() > 0:
			for index: int in state.get_node_property_count(0):
				if state.get_node_property_name(0, index) == name:
					return state.get_node_property_value(0, index)
	var script := _script_of(slot, object)
	if script != null:
		for info: Dictionary in script.get_script_property_list():
			if str(info.get("name", "")) == name:
				return script.get_property_default_value(name)
	return ClassDB.class_get_property_default_value(object.get_class(), name)


## A node's path from the scene's root as a SceneState writes it ("." or "./Body/Inner").
func _path_in(slot: Slot, node: Node) -> String:
	return "." if node == slot.scene else "./" + str(slot.scene.get_path_to(node))


## What a scene state sets for one property of the node at `path`: [value], or [] when it sets none.
func _set_in(state: SceneState, path: String, name: String) -> Array:
	for index: int in state.get_node_count():
		if str(state.get_node_path(index)) != path:
			continue
		for at: int in state.get_node_property_count(index):
			if state.get_node_property_name(index, at) == name:
				return [state.get_node_property_value(index, at)]
		return []
	return []


## A placed scene's own state, read again once its file changes (a save in another tab). A
## scene file is read from disk, not from Godot's cache, which can still hold it as it was;
## an imported model is the importer's and is taken as cached.
func _state_of(path: String) -> SceneState:
	var stamp := FileAccess.get_modified_time(path)
	var known: Array = _states.get(path, [])
	if known.is_empty() or int(known[0]) != stamp:
		var fresh := path.get_extension() in ["tscn", "scn"]
		var packed := ResourceLoader.load(path, "PackedScene", ResourceLoader.CACHE_MODE_IGNORE if fresh else ResourceLoader.CACHE_MODE_REUSE) as PackedScene
		known = [stamp, packed.get_state() if packed != null else null]
		_states[path] = known
	return known[1] as SceneState


func _same(a: Variant, b: Variant) -> bool:
	if typeof(a) == TYPE_FLOAT and typeof(b) in [TYPE_FLOAT, TYPE_INT]:
		return is_equal_approx(float(a), float(b))
	if typeof(a) != typeof(b):
		return false
	if a is Vector2 or a is Vector3 or a is Vector4 or a is Color or a is Quaternion or a is Basis or a is Transform3D or a is Transform2D or a is Rect2 or a is AABB or a is Plane:
		return a.is_equal_approx(b)
	return a == b


## Godot's text for a value as a scene file holds it: a resource file as Resource("res://…"),
## one of this scene's own built-in resources as SubResource("id"); "" when it has none.
func _text(slot: Slot, value: Variant) -> String:
	if value is Object:
		var resource := value as Resource
		if resource == null:
			return ""
		var path := resource.resource_path
		if path.contains("::"):
			var scene_path := slot.scene.scene_file_path
			if scene_path.is_empty() or not path.begins_with(scene_path + "::"):
				return ""
			var id := path.get_slice("::", 1)
			slot.subs[id] = resource
			return 'SubResource("%s")' % id
		return 'Resource("%s")' % path if path.begins_with("res://") else ""
	return var_to_str(value)


## A value from Godot's text: a resource file by its path, a built-in one by its id.
func _value_of(slot: Slot, text: String) -> Variant:
	if text.begins_with('Resource("') and text.ends_with('")'):
		var path := text.substr(10, text.length() - 12)
		return ResourceLoader.load(path) if ResourceLoader.exists(path) else null
	if text.begins_with('SubResource("') and text.ends_with('")'):
		return slot.subs.get(text.substr(13, text.length() - 15))
	if text.begins_with("Object("):
		return null
	return str_to_var(text)


## The values a scene file keeps for an object (its storage properties): what an edit
## changed is told by comparing them before and after.
func _stored(slot: Slot, object: Object) -> Dictionary:
	var out := {}
	for info: Dictionary in _property_list(slot, object):
		var usage := int(info.get("usage", 0))
		var name := str(info.get("name", ""))
		if usage & PROPERTY_USAGE_STORAGE and not (usage & (PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP)) and not name in HIDDEN:
			out[name] = _get_value(slot, object, name)
	return out


## The scene file's lines an edit changed: each as [before, after], Godot's text or null
## (the value is its default: no line). A value the file can't hold here goes in `refused`.
func _lines_changed(slot: Slot, object: Object, was: Dictionary, refused: Array) -> Dictionary:
	var out := {}
	var now := _stored(slot, object)
	for name: String in now:
		if was.has(name) and _same(was[name], now[name]):
			continue
		var fallback: Variant = _default(slot, object, name)
		var lines: Array = []
		for value: Variant in [was.get(name), now[name]]:
			lines.append(null if _same(value, fallback) else _text(slot, value))
		if typeof(lines[0]) == TYPE_STRING and lines[0] == "":
			# What was there has no text of its own (a resource made for this one scene as it
			# opened, "local to scene"): the file's own line says what it was.
			lines[0] = _file_text(slot, object, name)
		if (typeof(lines[0]) == TYPE_STRING and lines[0] == "") or (typeof(lines[1]) == TYPE_STRING and lines[1] == ""):
			refused.append(name)
		elif lines[0] != lines[1]:
			out[name] = lines
	return out


## The scene file's own text for a node's property as Godot read it on opening (null: no line),
## or "" when it can't be told (a property of a resource, not of a node).
func _file_text(slot: Slot, object: Object, name: String) -> Variant:
	var node := object as Node
	if node == null or slot.packed == null or not (node == slot.scene or node.owner == slot.scene):
		return ""
	var found := _set_in(slot.packed.get_state(), _path_in(slot, node), name)
	return null if found.is_empty() else _text(slot, found[0])


## The order Godot writes an object's lines in a scene file: its classes' properties, then
## `script`, then the script's own variables (as saved, the taken-off script's). The writer
## puts a new line where Godot would (scene_tscn.rs `place`): a line above the one it
## depends on would be dropped as the scene loads.
func _order(slot: Slot, object: Object) -> Array:
	var out: Array = []
	var kept := _kept(slot, object)
	for info: Dictionary in object.get_property_list():
		var usage := int(info.get("usage", 0))
		if not (usage & PROPERTY_USAGE_STORAGE) or usage & (PROPERTY_USAGE_CATEGORY | PROPERTY_USAGE_GROUP | PROPERTY_USAGE_SUBGROUP):
			continue
		var name := str(info.get("name", ""))
		out.append(name)
		if name == "script" and not kept.is_empty():
			for own: Dictionary in (kept["script"] as Script).get_script_property_list():
				if int(own.get("usage", 0)) & PROPERTY_USAGE_STORAGE and not str(own.get("name", "")).is_empty():
					out.append(str(own["name"]))
	return out


## Set properties from Godot's text (null: back to the default) on a node or on one of its
## built-in resources (`sub`: the property path to it). The reply says which of the scene
## file's lines changed (`stored`), so what is saved is what Godot itself would write, and
## Godot's order for them (`order`). A change the file can't hold is put back and said so.
func _set_props(slot: Slot, request: Dictionary) -> Dictionary:
	var node := _node(slot, request)
	if node == null:
		return {"ok": false, "error": "no such node"}
	var target: Object = node
	var sub: Array = request.get("sub", [])
	for step: Variant in sub:
		var inner: Variant = _get_value(slot, target, str(step))
		target = inner as Resource
		if target == null:
			return {"ok": false, "error": "no such resource"}
	var was := _stored(slot, target)
	var props: Dictionary = request.get("props", {})
	for key: Variant in props:
		var name := str(key)
		var text: Variant = props[key]
		var value: Variant = _default(slot, target, name) if text == null else _value_of(slot, str(text))
		_set_value(slot, target, name, value)
	var refused: Array = []
	var stored := _lines_changed(slot, target, was, refused)
	if not refused.is_empty():
		for key: Variant in props:
			if was.has(str(key)):
				_set_value(slot, target, str(key), was[str(key)])
		var label := str(refused[0]).replace("/", " ").capitalize()
		return {"ok": false, "error": "%s can't be saved in this scene from here, so it was left as it was. Change it in Godot." % label}
	return {"ok": true, "node": str(slot.scene.get_path_to(node)), "sub": sub, "stored": stored, "order": _order(slot, target)}


# --- the files a resource property can take -----------------------------------------------

## Project files of the types a resource property takes (`types`: its hint, "Mesh,Material"),
## each with its own type, by path. Read from the files' headers and import settings.
func _resources(request: Dictionary) -> Dictionary:
	var types: Array[String] = []
	for base: String in str(request.get("types", "Resource")).split(",", false):
		types.append(base.strip_edges())
	# The project's files are walked once a while (a picker opened again is instant).
	if _catalogue.is_empty() or bool(request.get("fresh", false)) or Time.get_ticks_msec() - _catalogued > 20000:
		_catalogue.clear()
		_walk("res://", _catalogue)
		_catalogued = Time.get_ticks_msec()
	var found: Array = []
	for item: Array in _catalogue:
		var type := str(item[1])
		for base: String in types:
			if type == base or (ClassDB.class_exists(type) and ClassDB.class_exists(base) and ClassDB.is_parent_class(type, base)):
				found.append({"path": item[0], "type": type})
				break
	return {"ok": true, "files": found}


## Every resource file under `dir` as [path, type], in path order.
func _walk(dir: String, into: Array) -> void:
	var access := DirAccess.open(dir)
	if access == null or access.file_exists(".gdignore") or into.size() >= 20000:
		return
	for file: String in access.get_files():
		if file.ends_with(".import") or file.ends_with(".uid"):
			continue
		var path := dir.path_join(file)
		var type := _type_of(path, access.file_exists(file + ".import"))
		if not type.is_empty():
			into.append([path, type])
	for sub: String in access.get_directories():
		if not sub.begins_with("."):
			_walk(dir.path_join(sub), into)


## A file's resource type: a .tres says it in its first line, an imported file in its
## import settings; scenes, scripts and shaders by their kind.
func _type_of(path: String, imported: bool) -> String:
	var source := path + ".import" if imported else path
	var stamp := FileAccess.get_modified_time(source)
	var known: Array = _types.get(path, [])
	if not known.is_empty() and int(known[0]) == stamp:
		return str(known[1])
	var type := ""
	match path.get_extension().to_lower():
		"tres":
			type = _header(path, "gd_resource", ["script_class", "type"])
		"tscn", "scn":
			type = "PackedScene"
		"gd":
			type = "GDScript"
		"gdshader":
			type = "Shader"
		_:
			if imported:
				type = _header(source, "", ["type"])
	_types[path] = [stamp, type]
	return type


## A `key="value"` from a file's first lines (`tag`: only on the line that starts with it).
func _header(path: String, tag: String, keys: Array) -> String:
	var file := FileAccess.open(path, FileAccess.READ)
	if file == null:
		return ""
	for index: int in 24:
		if file.eof_reached():
			break
		var line := file.get_line()
		if not tag.is_empty() and not line.begins_with("[" + tag):
			continue
		for key: String in keys:
			var at := line.find(key + "=\"")
			if at >= 0 and (at == 0 or line[at - 1] == " "):
				var start := at + key.length() + 2
				return line.substr(start, line.find("\"", start) - start)
		if not tag.is_empty():
			break
	return ""




## Set a node's place from numbers: a whole transform, or position / rotation (degrees) / scale.
func _place(slot: Slot, request: Dictionary) -> Dictionary:
	var node := _node(slot, request)
	if node is Node3D:
		var spatial := node as Node3D
		if request.has("transform"):
			spatial.transform = _transform(request["transform"])
		else:
			var p: Array = request.get("position", [spatial.position.x, spatial.position.y, spatial.position.z])
			var r: Array = request.get("rotation", [spatial.rotation_degrees.x, spatial.rotation_degrees.y, spatial.rotation_degrees.z])
			var s: Array = request.get("scale", [spatial.scale.x, spatial.scale.y, spatial.scale.z])
			var scale := Vector3(float(s[0]), float(s[1]), float(s[2]))
			if is_zero_approx(scale.x) or is_zero_approx(scale.y) or is_zero_approx(scale.z):
				return {"ok": false, "error": "A size of zero can't be undone by hand."}
			spatial.position = Vector3(float(p[0]), float(p[1]), float(p[2]))
			spatial.rotation_degrees = Vector3(float(r[0]), float(r[1]), float(r[2]))
			spatial.scale = scale
	elif node is Node2D and request.has("transform"):
		(node as Node2D).transform = _transform_2d(request["transform"])
	elif node is Node2D:
		var flat := node as Node2D
		var s2: Array = request.get("scale", [flat.scale.x, flat.scale.y])
		if is_zero_approx(float(s2[0])) or is_zero_approx(float(s2[1])):
			return {"ok": false, "error": "A size of zero can't be undone by hand."}
		var p: Array = request.get("position", [flat.position.x, flat.position.y])
		var r: Array = request.get("rotation", [flat.rotation_degrees])
		var s: Array = request.get("scale", [flat.scale.x, flat.scale.y])
		flat.position = Vector2(float(p[0]), float(p[1]))
		flat.rotation_degrees = float(r[0])
		flat.scale = Vector2(float(s[0]), float(s[1]))
	return _describe(slot, node)


## A handle being dragged: the node's place is its place when the drag began (`start`),
## moved along, turned about or sized along one axis by `amount`.
func _drag(slot: Slot, request: Dictionary) -> Dictionary:
	if _node(slot, request) is Node2D:
		return _drag_2d(slot, request)
	var node := _node(slot, request) as Node3D
	if node == null:
		return {"ok": false, "error": "no such node"}
	var start := _transform(request.get("start", _floats(node.transform)))
	var parent := node.get_parent_node_3d()
	var above := parent.global_transform if parent != null else Transform3D.IDENTITY
	var world := above * start
	var axis := int(request.get("axis", 0))
	var local := str(request.get("space", "world")) == "local"
	var amount := float(request.get("amount", 0.0))
	var snap := float(request.get("snap", 0.0))
	var kind := str(request.get("kind", "move"))
	var along := Vector3.ZERO
	if axis >= 0 and axis < 3:
		along = world.basis.orthonormalized()[axis] if local else Basis.IDENTITY[axis]
	if kind == "move":
		if snap > 0.0:
			amount = snappedf(amount, snap)
		world.origin += along * amount
		node.transform = above.affine_inverse() * world
	elif kind == "turn":
		if snap > 0.0:
			amount = snappedf(amount, deg_to_rad(snap))
		world.basis = Basis(along, amount) * world.basis
		node.transform = above.affine_inverse() * world
	else:
		# Size is always along the node's own axes, or all three together (axis 3).
		if snap > 0.0:
			amount = snappedf(amount, snap)
		amount = maxf(amount, 0.01)
		var basis := start.basis
		for index: int in 3:
			if axis == 3 or axis == index:
				basis[index] = basis[index] * amount
		node.transform = Transform3D(basis, start.origin)
	return _describe(slot, node)


## The same for a 2D node: moved along X or Y (axis 0, 1; world or its own), turned in the
## plane (any axis; `amount` in radians, clockwise on screen), sized along its own X, Y or
## both (axis 3). Units are the canvas's (pixels), snaps likewise.
func _drag_2d(slot: Slot, request: Dictionary) -> Dictionary:
	var node := _node(slot, request) as Node2D
	var start := _transform_2d(request.get("start", _floats_2d(node.transform)))
	var parent := node.get_parent() as CanvasItem
	var above := parent.get_global_transform() if parent != null else Transform2D.IDENTITY
	var world := above * start
	var axis := int(request.get("axis", 0))
	var local := str(request.get("space", "world")) == "local"
	var amount := float(request.get("amount", 0.0))
	var snap := float(request.get("snap", 0.0))
	var kind := str(request.get("kind", "move"))
	if kind == "move":
		if snap > 0.0:
			amount = snappedf(amount, snap)
		var frame := world.orthonormalized() if local else Transform2D.IDENTITY
		var along: Vector2 = frame.x if axis == 0 else frame.y
		world.origin += along.normalized() * amount
		node.transform = above.affine_inverse() * world
	elif kind == "turn":
		if snap > 0.0:
			amount = snappedf(amount, deg_to_rad(snap))
		node.transform = start
		node.rotation = start.get_rotation() + amount
	else:
		if snap > 0.0:
			amount = snappedf(amount, snap)
		amount = maxf(amount, 0.01)
		var scale := start.get_scale()
		node.transform = start
		node.scale = Vector2(scale.x * (amount if axis != 1 else 1.0), scale.y * (amount if axis != 0 else 1.0))
	return _describe(slot, node)
