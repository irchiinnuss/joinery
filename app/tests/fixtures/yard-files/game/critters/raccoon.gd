class_name Raccoon
extends StaticBody3D
## A rake raccoon in a little gardening hat. It follows a player on open lawn
## at FOLLOW_SPEED m/s and the trimmed grass it walks over grows back behind
## it (GrassMask.regrow). A hand tool lying on the ground within LURE_RANGE m
## draws it off for LURE_PAUSE s: it sniffs at the tool, then follows again.
## A kick or a shot stuns it for STUN_TIME s; it tips over, recovers and
## carries on. The server runs the chase and sends state rows, so every peer
## sees the same raccoon. Model: art/props/raccoon.glb (a static mesh: the
## walk bob and stun tilt are posed in code). Positions are in the parent
## spawner's space. Groups: critter, raccoon.

signal finished
## It just went stiff from a kick or a shot.
signal stunned
## This many lawn cells grew back on `mask`.
signal regrew(cells: int, mask: Node3D)

const MODE_IDLE := 0
const MODE_FOLLOW := 1
const MODE_LURE := 2
const MODE_STUNNED := 3

const WORLD_MASK := 1
const SYNC_RATE := 10.0
const FOLLOW_SPEED := 3.2
const IDLE_SPEED := 1.1
const SPOT_RANGE := 12.0
const GIVE_UP_RANGE := 18.0
const MAX_FOLLOW := 22.0
const LURE_RANGE := 9.0
const LURE_PAUSE := 3.0
const STUN_TIME := 4.0
const MAX_STEP := 0.4
const REGROW_RADIUS := 0.55
const REGROW_HEIGHT := 1.0
const VISIT_TIME := 50.0
const BOB_RATE := 9.0
const BOB_HEIGHT := 0.035
const STUN_TILT := 0.9
const MAX_TOOL_SIZE := 1.9

@export var follow_speed: float = FOLLOW_SPEED
@export var lure_range: float = LURE_RANGE
@export var regrow_radius: float = REGROW_RADIUS
@export var visit_time: float = VISIT_TIME

var raccoon_seed: int = 0
var age: float = 0.0
## Position and yaw in the spawner's space.
var pos: Vector3 = Vector3.ZERO
var yaw: float = 0.0
var mode: int = MODE_IDLE
var mode_time: float = 0.0
var stun_left: float = 0.0
var lure_tool: Node3D = null
var lure_at: Vector3 = Vector3.ZERO
var lure_left: float = 0.0
var wander_at: Vector3 = Vector3.ZERO

var _net_pos: Vector3 = Vector3.ZERO
var _net_yaw: float = 0.0
var _net_mode: int = MODE_IDLE
var _has_net: bool = false
var _sync_left: float = 0.0
var _last_cell: Vector2i = Vector2i(-1, -1)
var _model: Node3D = null
var _model_base: Transform3D = Transform3D.IDENTITY
var _wander_rng: RandomNumberGenerator = null
var _done: bool = false
var _shot_frame: int = -1


## Puts it at `from` in the spawner's space, facing `to` (where it first
## wanders). The rest of its visit is driven by the server from its seed.
func setup(seed_value: int, from: Vector3, to: Vector3) -> void:
	raccoon_seed = seed_value
	pos = from
	wander_at = to
	var ahead: Vector3 = to - from
	ahead.y = 0.0
	if ahead.length_squared() > 1e-4:
		yaw = atan2(-ahead.x, -ahead.z)
	mode = MODE_IDLE
	mode_time = 0.0
	stun_left = 0.0
	lure_tool = null
	lure_at = Vector3.ZERO
	lure_left = 0.0
	age = 0.0
	_done = false
	_last_cell = Vector2i(-1, -1)
	_has_net = false
	_wander_rng = RandomNumberGenerator.new()
	_wander_rng.seed = seed_value ^ 0x7A11
	_place()


## Jumps to `seconds` into the visit (a save or a late join).
func set_age(seconds: float) -> void:
	age = seconds
	_last_cell = Vector2i(-1, -1)
	_place()


## [seed, age, mode, x, y, z, yaw, stun left, tool path (spawner-relative),
## lure x, y, z, lure left, wander x, y, z]. Older rows stop after stun left.
func state_row() -> Array:
	var path: String = ""
	var parent: Node = get_parent()
	if is_instance_valid(lure_tool) and lure_tool.is_inside_tree() and parent != null and parent.is_ancestor_of(lure_tool):
		path = str(parent.get_path_to(lure_tool))
	return [raccoon_seed, age, mode, pos.x, pos.y, pos.z, yaw, stun_left,
		path, lure_at.x, lure_at.y, lure_at.z, lure_left,
		wander_at.x, wander_at.y, wander_at.z]


## Takes on a state row from the server or a save.
func apply_state(row: Array) -> void:
	if row.size() < 8:
		return
	_net_pos = Vector3(float(row[3]), float(row[4]), float(row[5]))
	_net_yaw = float(row[6])
	_net_mode = int(row[2])
	stun_left = maxf(float(row[7]), 0.0)
	if row.size() >= 13:
		lure_at = Vector3(float(row[9]), float(row[10]), float(row[11]))
		lure_left = maxf(float(row[12]), 0.0)
		var path: String = str(row[8])
		var parent: Node = get_parent()
		lure_tool = parent.get_node_or_null(NodePath(path)) as Node3D if parent != null and not path.is_empty() else null
	if row.size() >= 16:
		wander_at = Vector3(float(row[13]), float(row[14]), float(row[15]))
	if _decides():
		pos = _net_pos
		yaw = _net_yaw
		mode = _net_mode
	else:
		_has_net = true


## Hit by a shot or a kick: it goes stiff on the server, for STUN_TIME s.
func shot(_point: Vector3 = Vector3.ZERO) -> void:
	if mode == MODE_STUNNED or _done or _shot_frame == Engine.get_physics_frames():
		return
	_shot_frame = Engine.get_physics_frames()
	if _decides():
		stun(STUN_TIME)
	else:
		_shot_on_server.rpc_id(1)


## Server: stuns it now, dropping any tool lure.
func stun(seconds: float = STUN_TIME) -> void:
	if _done or not _decides():
		return
	mode = MODE_STUNNED
	mode_time = 0.0
	stun_left = maxf(seconds, 0.1)
	lure_left = 0.0
	lure_tool = null
	stunned.emit()
	_send_sync(true)
	var parent: Node = get_parent()
	if parent != null:
		GameEvents.world_changed.emit(parent)


func is_stunned() -> bool:
	return mode == MODE_STUNNED and stun_left > 0.0


func is_done() -> bool:
	return _done


func _ready() -> void:
	add_to_group(&"raccoon")
	add_to_group(&"critter")
	_model = get_node_or_null(^"Model") as Node3D
	if _model != null:
		_model_base = _model.transform
	_place()


func _physics_process(delta: float) -> void:
	age += delta
	if _done:
		return
	if mode == MODE_STUNNED:
		stun_left = maxf(stun_left - delta, 0.0)
		if stun_left <= 0.0 and _decides():
			_wake()
	if _decides():
		_think(delta)
		# Only the server grows the lawn; MessSync carries the cells to peers.
		if mode != MODE_STUNNED:
			_regrow()
		_sync_left -= delta
		if _sync_left <= 0.0:
			_sync_left = 1.0 / SYNC_RATE
			_send_sync(false)
	else:
		_follow_net(delta)
	_place()
	if age >= visit_time:
		_done = true
		finished.emit()


func _wake() -> void:
	if mode != MODE_STUNNED:
		return
	mode = MODE_IDLE
	mode_time = 0.0
	stun_left = 0.0
	_send_sync(true)
	var parent: Node = get_parent()
	if parent != null:
		GameEvents.world_changed.emit(parent)


## Server: follows a player, or sniffs at a dropped tool, or potters about.
func _think(delta: float) -> void:
	if mode == MODE_STUNNED:
		return
	mode_time += delta
	if mode == MODE_LURE:
		if not is_instance_valid(lure_tool) or not lure_tool.is_inside_tree():
			_end_lure()
			return
		var target: Vector3 = _local(lure_tool.global_position)
		if _flat(pos, target).length() < 0.9:
			lure_left = maxf(lure_left - delta, 0.0)
			if lure_left <= 0.0:
				_end_lure()
				return
		else:
			_move_toward(target, follow_speed * 0.8, delta)
		return
	var player := _prey(SPOT_RANGE)
	if player != null:
		if mode != MODE_FOLLOW:
			mode = MODE_FOLLOW
			mode_time = 0.0
			_send_sync(true)
		if mode_time >= MAX_FOLLOW:
			mode = MODE_IDLE
			mode_time = 0.0
			_send_sync(true)
			return
		_move_toward(_local(player.global_position), follow_speed, delta)
		return
	if mode == MODE_FOLLOW:
		mode = MODE_IDLE
		mode_time = 0.0
		_send_sync(true)
	var tool := _find_tool()
	if tool != null:
		_lure(tool)
		return
	_move_toward(wander_at, IDLE_SPEED, delta)
	if _flat(pos, wander_at).length() < 0.8:
		wander_at = _pick_wander()


func _lure(tool: Node3D) -> void:
	lure_tool = tool
	lure_at = _local(tool.global_position)
	lure_left = LURE_PAUSE
	mode = MODE_LURE
	mode_time = 0.0
	_send_sync(true)
	var parent: Node = get_parent()
	if parent != null:
		GameEvents.world_changed.emit(parent)


func _end_lure() -> void:
	lure_tool = null
	lure_left = 0.0
	mode = MODE_IDLE
	mode_time = 0.0
	_send_sync(true)
	var parent: Node = get_parent()
	if parent != null:
		GameEvents.world_changed.emit(parent)


## The nearest small hand tool lying on the open lawn with no holder.
func _find_tool() -> Node3D:
	if not is_inside_tree():
		return null
	var home: Node = get_tree().get_first_node_in_group(&"tool_home")
	var best: Node3D = null
	var best_d: float = lure_range
	for node: Node in get_tree().get_nodes_in_group(&"tool"):
		var tool: Node3D = node as Node3D
		if tool == null or not tool.is_inside_tree() or tool.has_meta(&"pigeon_carry"):
			continue
		var holder: Variant = tool.get(&"holder")
		if holder != null and is_instance_valid(holder):
			continue
		if home != null and not bool(home.call(&"is_inside", tool.global_position)):
			continue
		var box: AABB = Pigeon.tool_bounds(tool)
		if box.size[box.get_longest_axis_index()] > MAX_TOOL_SIZE:
			continue
		var local: Vector3 = _local(tool.global_position)
		if local.y < -0.4 or local.y > 0.8:
			continue
		var d: float = _flat(pos, local).length()
		if d < best_d:
			best_d = d
			best = tool
	return best


## The nearest living player standing on open lawn within `reach` m.
func _prey(reach: float) -> Node3D:
	if not is_inside_tree():
		return null
	var spawner: Node = get_parent()
	var best: Node3D = null
	var best_d: float = reach
	for node: Node in get_tree().get_nodes_in_group(&"player"):
		var player: Node3D = node as Node3D
		if player == null or not player.is_inside_tree():
			continue
		if player.has_method(&"is_dead") and bool(player.call(&"is_dead")):
			continue
		var at: Vector3 = _local(player.global_position)
		if spawner != null and spawner.has_method(&"is_open") and not bool(spawner.call(&"is_open", Vector2(at.x, at.z))):
			continue
		if absf(at.y - pos.y) > 1.5:
			continue
		var d: float = _flat(pos, at).length()
		if d < best_d:
			best_d = d
			best = player
	return best


## Walk `dist` m toward `goal`, sliding off keep_off rects and steep steps.
func _move_toward(goal: Vector3, speed: float, delta: float) -> void:
	var flat: Vector3 = _flat(pos, goal)
	if flat.length_squared() < 1e-4:
		return
	var dir: Vector3 = flat.normalized()
	for way: Vector3 in [dir, Vector3(signf(dir.x), 0.0, 0.0), Vector3(0.0, 0.0, signf(dir.z))]:
		if way.length_squared() < 1e-4:
			continue
		var next: Vector3 = pos + way * speed * delta
		if not _clear(pos, next):
			continue
		var ground: float = _ground_at(next)
		if absf(ground - pos.y) > MAX_STEP:
			continue
		next.y = ground
		pos = next
		yaw = lerp_angle(yaw, atan2(-way.x, -way.z), clampf(delta * 8.0, 0.0, 1.0))
		return


func _pick_wander() -> Vector3:
	if _wander_rng == null:
		return wander_at
	var spawner: Node = get_parent()
	for i: int in 16:
		var at := Vector2(wander_at.x + _wander_rng.randf_range(-3.0, 3.0), wander_at.z + _wander_rng.randf_range(-3.0, 3.0))
		if spawner != null and spawner.has_method(&"is_open") and not bool(spawner.call(&"is_open", at)):
			continue
		if not _clear(wander_at, Vector3(at.x, wander_at.y, at.y)):
			continue
		return Vector3(at.x, wander_at.y, at.y)
	return wander_at


## Grows back the cut cells under it, once per cell crossed.
func _regrow() -> void:
	if not is_inside_tree():
		return
	var here: Vector3 = _world(pos)
	var mask: Node3D = null
	var cell := Vector2i(-1, -1)
	for node: Node in get_tree().get_nodes_in_group(&"grass_mask"):
		var candidate: Node3D = node as Node3D
		if candidate == null or not candidate.has_method(&"cell_at") or not candidate.has_method(&"regrow"):
			continue
		var at: Vector2i = candidate.call(&"cell_at", here)
		if at.x < 0:
			continue
		mask = candidate
		cell = at
		break
	if mask == null or cell == _last_cell:
		return
	_last_cell = cell
	var grown: int = int(mask.call(&"regrow", here, regrow_radius, REGROW_HEIGHT))
	if grown > 0:
		regrew.emit(grown, mask)
		var parent: Node = get_parent()
		if parent != null:
			GameEvents.world_changed.emit(mask)


func _clear(from: Vector3, to: Vector3) -> bool:
	var spawner: Node = get_parent()
	if spawner == null or not spawner.has_method(&"path_clear"):
		return true
	return bool(spawner.call(&"path_clear", Vector2(from.x, from.z), Vector2(to.x, to.z)))


## Ground height under `at` (spawner space), or its own height when none.
func _ground_at(at: Vector3) -> float:
	if not is_inside_tree():
		return at.y
	var query := PhysicsRayQueryParameters3D.create(_world(at + Vector3.UP * 0.8), _world(at + Vector3.DOWN * 1.5), WORLD_MASK)
	query.exclude = [get_rid()]
	var hit: Dictionary = get_world_3d().direct_space_state.intersect_ray(query)
	if hit.is_empty() or hit["collider"] is CharacterBody3D:
		return at.y
	return _local(hit["position"]).y


func _local(world: Vector3) -> Vector3:
	var parent: Node3D = get_parent() as Node3D
	return parent.to_local(world) if parent != null and parent.is_inside_tree() else world


func _world(local: Vector3) -> Vector3:
	var parent: Node3D = get_parent() as Node3D
	return parent.to_global(local) if parent != null and parent.is_inside_tree() else local


static func _flat(a: Vector3, b: Vector3) -> Vector3:
	return Vector3(b.x - a.x, 0.0, b.z - a.z)


## Client: eases to the server's last position and yaw.
func _follow_net(delta: float) -> void:
	if not _has_net:
		return
	pos = pos.lerp(_net_pos, clampf(delta * 12.0, 0.0, 1.0))
	yaw = lerp_angle(yaw, _net_yaw, clampf(delta * 12.0, 0.0, 1.0))
	mode = _net_mode
	if lure_left > 0.0:
		lure_left = maxf(lure_left - delta, 0.0)


func _send_sync(important: bool) -> void:
	if not multiplayer.has_multiplayer_peer() or not is_inside_tree():
		return
	if important:
		_state_sync.rpc(state_row())
	else:
		_move_sync.rpc(state_row())


@rpc("authority", "call_remote", "reliable")
func _state_sync(row: Array) -> void:
	apply_state(row)


@rpc("authority", "call_remote", "unreliable_ordered")
func _move_sync(row: Array) -> void:
	apply_state(row)


@rpc("any_peer", "call_remote", "reliable")
func _shot_on_server() -> void:
	if _decides():
		stun(STUN_TIME)


## Poses the static model: walk bob, sniff dip when at a tool, stiff tilt when
## stunned. There are no animation clips in raccoon.glb.
func _place() -> void:
	position = pos
	rotation = Vector3(0.0, yaw, 0.0)
	if _model == null:
		return
	var tilt: float = STUN_TILT if mode == MODE_STUNNED else 0.0
	var bob: float = 0.0
	if mode == MODE_FOLLOW or mode == MODE_LURE or mode == MODE_IDLE:
		bob = sin(age * BOB_RATE) * BOB_HEIGHT
	if mode == MODE_LURE and lure_left > 0.0:
		bob -= 0.06
	_model.transform = _model_base * Transform3D(Basis(Vector3.RIGHT, tilt), Vector3.UP * bob)


func _decides() -> bool:
	return not multiplayer.has_multiplayer_peer() or multiplayer.is_server()
