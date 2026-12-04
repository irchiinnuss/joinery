class_name Flammable
extends Node3D
## One thing in the yard a grass fire beside it can catch. The FireField makes
## one per thing when the level is set up (children of its Flammables node,
## so the things' own scenes stay as they are):
## - KIND_WOOD: a wooden thing, a fence panel, the gate or the bench (groups
##   repairable, paintable);
## - KIND_HEDGE: a HEDGE_SECTION m stretch of a hedge (group hedge);
## - KIND_SCRUB: a woody scrub clump while it stands (group woody_growth);
## - KIND_BED: a garden bed's mulch and flowers (group garden_bed);
## - KIND_TREE: a tree's lower trunk or a stump (groups yard_tree, dead_tree,
##   tree_stump) while it stands.
## The FireField decides when it catches and goes out (on the server only);
## this node keeps its state, shows flames and smoke (FireEffects' sheets)
## while it burns and leaves the damage when it burns out. Nothing is ever
## removed: the thing is only damaged, and the damage is mess to fix:
## - wood: broken again and its paint stripped (FireField.char_thing), with
##   a char mark (a Decal) until it is fixed with the hammer again;
## - hedge: the section's meshes char (CHAR_COLOR overlay) and its overgrowth
##   there burns off as clippings to clean up;
## - scrub: burnt down to its stubs (cut), with a char mark;
## - bed: its mulch and flowers burn (to mulch and plant again), with a char
##   mark until the bed is whole again;
## - tree: a char mark on its lower trunk, nothing else.
## A thing that stops burning (burnt out or put out with water) can't catch
## again for the FireField's relight_seconds.

const KIND_WOOD := &"wood"
const KIND_HEDGE := &"hedge"
const KIND_SCRUB := &"scrub"
const KIND_BED := &"bed"
const KIND_TREE := &"tree"
## Charred hedge: overlay colour (alpha = how much it covers).
const CHAR_COLOR := Color(0.14, 0.11, 0.08, 0.82)
## The char mark: its darkest alpha, and how far (m) it reaches past the thing.
const MARK_ALPHA := 0.85
const MARK_MARGIN := 0.1
## Hedge overgrowth burns off at these heights (m) over the section's foot,
## every HEDGE_STEP m along it, HEDGE_RADIUS m round each point.
const HEDGE_HEIGHTS: Array[float] = [0.3, 0.8, 1.3, 1.8]
const HEDGE_STEP := 0.5
const HEDGE_RADIUS := 0.5
## A hedge mesh chars when its box overlaps the section shrunk by this (m),
## so the meshes of the sections beside it stay green.
const HEDGE_INSET := 0.15
## A bed is whole again (its char mark goes) at this percent fixed.
const BED_WHOLE := 99.9
const FLAME_PARTICLES := 16
const SMOKE_PARTICLES := 12
const EFFECTS := preload("res://game/fire/fire_effects.gd")

static var _char_material: StandardMaterial3D
static var _mark_texture: GradientTexture2D

## The FireField this belongs to, and the thing that burns.
var field: Node3D = null
var target: Node3D = null
var kind: StringName = KIND_WOOD
## Its name in saves and online changes: the target's path from the field,
## with "#section" for a hedge section.
var key: String = ""
## The part that burns, in world space.
var box: AABB = AABB()
## FireField cell indices under it, and those plus their neighbours.
var cells: PackedInt32Array = PackedInt32Array()
var ring: PackedInt32Array = PackedInt32Array()
## How easily it catches (x the field's thing_catch_per_second) and how long
## it burns (s).
var catch: float = 1.0
var burn_seconds: float = 3.0
var burning: bool = false
## Seconds of burning left, and burnt so far.
var left: float = 0.0
var burnt_for: float = 0.0
## Seconds until it can catch again.
var cooldown: float = 0.0
var charred: bool = false
## The fire (FireField fire id) it burns in; 0 on clients.
var fire: int = 0
## Seconds of water on it in a row, and whether water reached it this tick.
var soak: float = 0.0
var soaked: bool = false

var _flame: GPUParticles3D = null
var _smoke: GPUParticles3D = null
var _mark: Decal = null
var _overlaid: Array[MeshInstance3D] = []


## Sets it up for `thing` (its burning part `part`, cells under and round it).
func setup(owner_field: Node3D, thing: Node3D, thing_kind: StringName, thing_key: String, part: AABB, under: PackedInt32Array, round: PackedInt32Array, fuel: Array) -> void:
	field = owner_field
	target = thing
	kind = thing_kind
	key = thing_key
	box = part
	cells = under
	ring = round
	catch = float(fuel[0])
	burn_seconds = float(fuel[1])
	name = "Flammable%s" % key.validate_node_name().replace("/", "_").replace("#", "_")


## True when fire beside it may light it now: standing, not burning and not
## cooling down after its last fire.
func can_catch() -> bool:
	if burning or cooldown > 0.0 or target == null or not is_instance_valid(target) or not target.is_inside_tree():
		return false
	if not target.is_visible_in_tree():
		return false
	match kind:
		KIND_SCRUB:
			return not bool(target.get(&"is_cut"))
		KIND_TREE:
			if target.has_method(&"is_standing"):
				return bool(target.call(&"is_standing"))
			if target.has_method(&"can_grind"):
				return bool(target.call(&"can_grind"))
	return true


## Starts burning for `seconds` (burn_seconds when negative) in fire `fire_id`.
func light(fire_id: int, seconds: float = -1.0) -> void:
	burning = true
	left = burn_seconds if seconds < 0.0 else seconds
	burnt_for = 0.0
	soak = 0.0
	soaked = false
	fire = fire_id
	_show_flames(true)


## One step of `delta` s while burning. Returns true when it burnt out.
func step(delta: float) -> bool:
	if not burning:
		cooldown = maxf(cooldown - delta, 0.0)
		return false
	left -= delta
	burnt_for += delta
	return left <= 0.0


## Stops burning (cooling down for `relight` s). `damage`: it chars; `work`
## false (a client showing the server's fire, a loaded save) only shows it,
## since the damage to the thing itself comes with the thing's own state.
func go_out(damage: bool, work: bool, relight: float) -> void:
	burning = false
	left = 0.0
	soak = 0.0
	fire = 0
	cooldown = relight
	_show_flames(false)
	if damage:
		scorch(work)


## Chars it: the look always, and when `work` the damage to the thing.
func scorch(work: bool) -> void:
	charred = true
	if kind == KIND_HEDGE:
		_char_meshes()
	else:
		_show_mark(true)
	if not work or target == null or not is_instance_valid(target):
		return
	match kind:
		KIND_WOOD:
			if field != null and field.has_method(&"char_thing"):
				field.call(&"char_thing", target)
		KIND_HEDGE:
			_burn_growth()
		KIND_SCRUB:
			if target.has_method(&"cut"):
				target.call(&"cut", INF)
		KIND_BED:
			_burn_bed()


## True once what the fire did is fixed: a wooden thing hammered whole
## again, a bed mulched and planted again. Hedges, scrub and trees keep their
## char (the clippings and stubs are the mess there).
func fixed_again() -> bool:
	if target == null or not is_instance_valid(target):
		return false
	match kind:
		KIND_WOOD:
			if "is_fixed" in target:
				return bool(target.get(&"is_fixed"))
		KIND_BED:
			if target.has_method(&"percent_fixed"):
				return float(target.call(&"percent_fixed")) >= BED_WHOLE
	return false


## Takes the char look off (the thing was fixed, or the field reset).
func clear_char() -> void:
	charred = false
	_show_mark(false)
	for mesh: MeshInstance3D in _overlaid:
		if is_instance_valid(mesh) and mesh.material_overlay == _char_material:
			mesh.material_overlay = null
	_overlaid.clear()


## Out, uncharred and ready to catch again.
func reset() -> void:
	burning = false
	left = 0.0
	burnt_for = 0.0
	cooldown = 0.0
	soak = 0.0
	fire = 0
	_show_flames(false)
	clear_char()


## True when water landing at `world` within `radius` m reaches it.
func touches(world: Vector3, radius: float, reach: float) -> bool:
	return box.grow(maxf(radius, 0.0) + reach).has_point(world)


## The middle of the part that burns, at its foot.
func foot() -> Vector3:
	var centre: Vector3 = box.get_center()
	return Vector3(centre.x, box.position.y, centre.z)


## [key, seconds left (-1 when not burning), cooldown, charred, burnt for],
## or [] when there is nothing to keep.
func save() -> Array:
	if not burning and not charred and cooldown <= 0.0:
		return []
	return [key, snappedf(left, 0.01) if burning else -1.0, snappedf(cooldown, 0.01), charred, snappedf(burnt_for, 0.01)]


## Puts a save() back (the look only; the thing keeps its own damage).
func restore(saved: Array) -> void:
	reset()
	if saved.size() < 5:
		return
	if bool(saved[3]):
		scorch(false)
	cooldown = maxf(float(saved[2]), 0.0)
	if float(saved[1]) > 0.0:
		light(0, float(saved[1]))
		burnt_for = float(saved[4])


func _show_flames(on: bool) -> void:
	if on and _flame == null:
		_make_effects()
	if _flame != null:
		_flame.emitting = on
		_smoke.emitting = on


## A flame emitter over the burning part and a smoke column over it.
func _make_effects() -> void:
	var size: Vector3 = box.size
	var centre: Vector3 = box.get_center()
	var motion := ParticleProcessMaterial.new()
	motion.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	motion.emission_box_extents = Vector3(clampf(size.x * 0.5, 0.1, 1.0), clampf(size.y * 0.3, 0.05, 0.5), clampf(size.z * 0.5, 0.1, 1.0))
	motion.direction = Vector3.UP
	motion.spread = 12.0
	motion.initial_velocity_min = 0.8
	motion.initial_velocity_max = 1.4
	motion.gravity = Vector3(0.0, 0.6, 0.0)
	motion.scale_min = 0.7
	motion.scale_max = 1.2
	var ramp := Gradient.new()
	ramp.set_color(0, EFFECTS.FLAME_START)
	ramp.set_color(1, EFFECTS.FLAME_END)
	ramp.add_point(0.45, EFFECTS.FLAME_MID)
	var ramp_tex := GradientTexture1D.new()
	ramp_tex.gradient = ramp
	motion.color_ramp = ramp_tex
	EFFECTS.animate_flame(motion, 1.0)
	_flame = _emitter("Flame", FLAME_PARTICLES, EFFECTS.FLAME_LIFE, motion, EFFECTS.flame_quad(0.5))
	_flame.global_position = centre - Vector3(0.0, size.y * 0.2, 0.0)
	_flame.visibility_aabb = AABB(-size * 0.5 - Vector3(0.6, 0.2, 0.6), size + Vector3(1.2, 1.8, 1.2))
	var rise := ParticleProcessMaterial.new()
	rise.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	rise.emission_sphere_radius = 0.3
	rise.direction = Vector3.UP
	rise.spread = 10.0
	rise.initial_velocity_min = 1.0
	rise.initial_velocity_max = 1.5
	rise.gravity = Vector3(0.15, 0.4, 0.0)
	var fade := Gradient.new()
	fade.set_color(0, Color(EFFECTS.SMOKE_COLOUR, 0.0))
	fade.set_color(1, Color(EFFECTS.SMOKE_COLOUR, 0.0))
	fade.add_point(0.15, EFFECTS.SMOKE_COLOUR)
	var fade_tex := GradientTexture1D.new()
	fade_tex.gradient = fade
	rise.color_ramp = fade_tex
	EFFECTS.vary_smoke(rise, 25.0)
	_smoke = _emitter("Smoke", SMOKE_PARTICLES, EFFECTS.SMOKE_LIFE, rise, EFFECTS.smoke_quad(0.8))
	_smoke.global_position = Vector3(centre.x, box.end.y, centre.z)
	_smoke.visibility_aabb = AABB(Vector3(-2.0, -0.5, -2.0), Vector3(4.0, 6.0, 4.0))


func _emitter(node_name: String, amount: int, life: float, motion: ParticleProcessMaterial, draw: Mesh) -> GPUParticles3D:
	var emitter := GPUParticles3D.new()
	emitter.name = node_name
	emitter.amount = amount
	emitter.lifetime = life
	emitter.local_coords = false
	emitter.emitting = false
	emitter.process_material = motion
	emitter.draw_pass_1 = draw
	emitter.top_level = true
	emitter.cast_shadow = GeometryInstance3D.SHADOW_CASTING_SETTING_OFF
	add_child(emitter)
	return emitter


## A dark char mark (a Decal) over the burnt part, cast across its thinnest
## side when it stands tall (a fence panel's boards), else from above.
func _show_mark(on: bool) -> void:
	if not on:
		if _mark != null:
			_mark.visible = false
		return
	if _mark == null:
		_mark = Decal.new()
		_mark.name = "CharMark"
		_mark.top_level = true
		_mark.texture_albedo = _mark_texture_shared()
		_mark.normal_fade = 0.0
		_mark.upper_fade = 0.05
		_mark.lower_fade = 0.05
		add_child(_mark)
		var size: Vector3 = box.size + Vector3.ONE * MARK_MARGIN * 2.0
		var turn := Vector3.ZERO
		var extent: Vector3 = size
		if size.y > minf(size.x, size.z):
			if size.x < size.z:
				# Local +Y along world X: local X is up, local Z stays along Z.
				turn = Vector3(0.0, 0.0, PI * 0.5)
				extent = Vector3(size.y, size.x, size.z)
			else:
				# Local +Y along world Z: local X stays along X, local Z is up.
				turn = Vector3(PI * 0.5, 0.0, 0.0)
				extent = Vector3(size.x, size.z, size.y)
		_mark.global_position = box.get_center()
		_mark.global_rotation = turn
		_mark.size = extent
	_mark.visible = true


static func _mark_texture_shared() -> GradientTexture2D:
	if _mark_texture == null:
		var shade := Gradient.new()
		shade.set_color(0, Color(CHAR_COLOR, MARK_ALPHA))
		shade.set_color(1, Color(CHAR_COLOR, 0.0))
		shade.add_point(0.55, Color(CHAR_COLOR, MARK_ALPHA * 0.8))
		_mark_texture = GradientTexture2D.new()
		_mark_texture.gradient = shade
		_mark_texture.fill = GradientTexture2D.FILL_RADIAL
		_mark_texture.fill_from = Vector2(0.5, 0.5)
		_mark_texture.fill_to = Vector2(1.0, 0.5)
		_mark_texture.width = 64
		_mark_texture.height = 64
	return _mark_texture


## The hedge's meshes in this section take the dark CHAR_COLOR overlay.
func _char_meshes() -> void:
	if target == null or not is_instance_valid(target):
		return
	if _char_material == null:
		_char_material = StandardMaterial3D.new()
		_char_material.albedo_color = CHAR_COLOR
		_char_material.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
		_char_material.roughness = 1.0
	var inner: AABB = box.grow(-HEDGE_INSET)
	inner.position.y = box.position.y - 1.0
	inner.size.y = box.size.y + 2.0
	for child: Node in target.find_children("*", "MeshInstance3D", true, false):
		var mesh: MeshInstance3D = child as MeshInstance3D
		if mesh.mesh == null or mesh.material_overlay == _char_material:
			continue
		if (mesh.global_transform * mesh.get_aabb()).intersects(inner):
			mesh.material_overlay = _char_material
			_overlaid.append(mesh)


## The section's overgrowth burns off (HedgeVolume.cut), so it falls as
## clippings to clean up.
func _burn_growth() -> void:
	var along_x: bool = box.size.x >= box.size.z
	var length: float = box.size.x if along_x else box.size.z
	var centre: Vector3 = box.get_center()
	var steps: int = maxi(1, floori(length / HEDGE_STEP))
	for node: Node in target.find_children("*", "", true, false):
		if not node.is_in_group(&"hedge_volume") or not node.has_method(&"cut"):
			continue
		for i: int in steps:
			var offset: float = -length * 0.5 + (float(i) + 0.5) * length / float(steps)
			var point := Vector3(centre.x + (offset if along_x else 0.0), box.position.y, centre.z + (0.0 if along_x else offset))
			for height: float in HEDGE_HEIGHTS:
				node.call(&"cut", point + Vector3.UP * height, HEDGE_RADIUS)


## A garden bed's mulch and flowers burn: it needs mulching and planting again.
func _burn_bed() -> void:
	if not target.has_method(&"save_state") or not target.has_method(&"load_state"):
		return
	var state: Dictionary = target.call(&"save_state")
	var mulch: String = str(state.get("mulch", ""))
	state["mulch"] = "0".repeat(mulch.length())
	state["planted"] = {}
	target.call(&"load_state", state)
	var events: Node = get_node_or_null(^"/root/GameEvents")
	if events != null and events.has_signal(&"world_changed"):
		events.emit_signal(&"world_changed", target)
