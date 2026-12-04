class_name FireEffects
extends Node3D
## What a fire looks like: the FireField makes one as its child (Effects).
## Every REFRESH s the burning cells are shown with a pool of MAX_FLAMES flame
## emitters (one per cell; past MAX_FLAMES cells an even spread of them), a
## grey smoke column per cluster of burning cells (CLUSTER_SIZE m buckets, at
## most MAX_SMOKE) and up to MAX_LIGHTS warm OmniLights on the biggest
## clusters. The lights flicker smoothly (FLICKER_HZ, never a hard flash) and
## stay steady while Accessibility.flashes_reduced(). When a fire starts, and
## every CAPTION_EVERY s while it burns, the caption "[fire crackling]" goes
## through Subtitles. A looping crackle (Crackle0..3) plays on the biggest
## MAX_CRACKLE clusters, louder the more cells burn in the cluster, fading in
## and out at CRACKLE_FADE_DB dB/s.
##
## Flames and smoke are drawn from sprite sheets painted in Krita:
## FLAME_SHEET, 4x4 frames of a flame tongue (warm sunlight core, brick edge)
## that loop, drawn additive; SMOKE_SHEET, 2x2 soft concrete-grey puffs, one
## per particle. The static helpers below give the same look to every fire
## and smoke effect in the game (blasts, steam, cigarettes).

const MAX_FLAMES := 48
const FLAME_PARTICLES := 12
const FLAME_LIFE := 0.6
const MAX_SMOKE := 6
const SMOKE_PARTICLES := 24
const SMOKE_LIFE := 2.0
const MAX_LIGHTS := 4
const CLUSTER_SIZE := 3.0
const REFRESH := 0.25
const LIGHT_ENERGY := 1.5
const LIGHT_RANGE := 6.0
const LIGHT_HEIGHT := 0.8
const FLICKER_HZ := 2.5
const FLICKER_DEPTH := 0.3
const CAPTION := "[fire crackling]"
const CAPTION_EVERY := 10.0
const MAX_CRACKLE := 4
const CRACKLE_SOUND := preload("res://audio/sfx/loops/fire_crackle_loop.wav")
## A lone burning cell crackles at CRACKLE_QUIET_DB; a cluster of
## CRACKLE_FULL_CELLS or more at CRACKLE_LOUD_DB.
const CRACKLE_QUIET_DB := -16.0
const CRACKLE_LOUD_DB := -4.0
const CRACKLE_FULL_CELLS := 16.0
const CRACKLE_FADE_DB := 40.0
const SILENT_DB := -60.0
const FLAME_SHEET := "res://art/textures/fire/fire_flame_sheet.png"
const SMOKE_SHEET := "res://art/textures/fire/fire_smoke_sheet.png"
const FLAME_FRAMES := 4
const SMOKE_FRAMES := 2
## The flame sheet carries the warm sunlight to brick colours; the ramp
## keeps them, then cools and fades the tips as they rise.
const FLAME_START := Color(1.0, 1.0, 1.0, 0.95)
const FLAME_MID := Color(1.0, 0.88, 0.78, 0.85)
const FLAME_END := Color(0.95, 0.7, 0.6, 0.0)
## Darkens the smoke sheet's concrete grey #B9B4AA to about a third: sooty smoke.
const SMOKE_COLOUR := Color(0.46, 0.45, 0.43, 0.6)
const LIGHT_COLOUR := Color(1.0, 0.69, 0.376)

var _field: Node = null
var _flames: Array[GPUParticles3D] = []
## Flame emitter index per burning cell it shows.
var _flame_of: Dictionary = {}
var _smoke: Array[GPUParticles3D] = []
var _lights: Array[OmniLight3D] = []
var _noise: FastNoiseLite
var _clock: float = 0.0
var _time: float = 0.0
var _caption_wait: float = 0.0
var _was_burning: bool = false
var _captions: int = 0
var _crackle: Array[AudioStreamPlayer3D] = []
var _crackle_target: Array[float] = []


func _ready() -> void:
	_field = get_parent()
	var flame_draw: QuadMesh = flame_quad(0.5)
	var flame_motion: ParticleProcessMaterial = _flame_motion()
	for i: int in MAX_FLAMES:
		var flame: GPUParticles3D = _emitter("Flame%d" % i, FLAME_PARTICLES, FLAME_LIFE, flame_motion, flame_draw)
		flame.visibility_aabb = AABB(Vector3(-0.6, -0.2, -0.6), Vector3(1.2, 1.6, 1.2))
		_flames.append(flame)
	var smoke_draw: QuadMesh = smoke_quad(0.9)
	var smoke_motion: ParticleProcessMaterial = _smoke_motion()
	for i: int in MAX_SMOKE:
		var smoke: GPUParticles3D = _emitter("Smoke%d" % i, SMOKE_PARTICLES, SMOKE_LIFE, smoke_motion, smoke_draw)
		smoke.visibility_aabb = AABB(Vector3(-3.0, -0.5, -3.0), Vector3(6.0, 8.0, 6.0))
		_smoke.append(smoke)
	for i: int in MAX_LIGHTS:
		var light := OmniLight3D.new()
		light.name = "Glow%d" % i
		light.light_color = LIGHT_COLOUR
		light.light_energy = LIGHT_ENERGY
		light.omni_range = LIGHT_RANGE
		light.shadow_enabled = false
		light.top_level = true
		light.visible = false
		add_child(light)
		_lights.append(light)
	_noise = FastNoiseLite.new()
	_noise.noise_type = FastNoiseLite.TYPE_SIMPLEX_SMOOTH
	_noise.frequency = 1.0
	_noise.seed = 7
	var loop: AudioStream = _looping(CRACKLE_SOUND)
	for i: int in MAX_CRACKLE:
		var player := AudioStreamPlayer3D.new()
		player.name = "Crackle%d" % i
		player.stream = loop
		player.bus = &"SFX"
		player.unit_size = 5.0
		player.max_distance = 40.0
		player.volume_db = SILENT_DB
		player.top_level = true
		add_child(player)
		_crackle.append(player)
		_crackle_target.append(SILENT_DB)


func _process(delta: float) -> void:
	_time += delta
	_clock += delta
	if _clock >= REFRESH:
		_clock = 0.0
		refresh()
	_flicker()
	_fade_crackle(delta)
	_caption_wait = maxf(_caption_wait - delta, 0.0)
	if _was_burning and _caption_wait <= 0.0:
		_say_caption()


## An additive flame quad `side` m across that plays through FLAME_SHEET.
static func flame_quad(side: float) -> QuadMesh:
	var look: StandardMaterial3D = _sheet_material(FLAME_SHEET, FLAME_FRAMES, true)
	look.blend_mode = BaseMaterial3D.BLEND_MODE_ADD
	return _sheet_quad(look, side)


## A smoke quad `side` m across showing one puff of SMOKE_SHEET.
static func smoke_quad(side: float) -> QuadMesh:
	return _sheet_quad(smoke_material(), side)


## The smoke look on its own (for CPUParticles3D meshes).
static func smoke_material() -> StandardMaterial3D:
	return _sheet_material(SMOKE_SHEET, SMOKE_FRAMES, false)


## Plays the flame sheet about `loops` times per particle life, each
## particle from its own frame, tilted at most 8 degrees.
static func animate_flame(motion: ParticleProcessMaterial, loops: float = 1.0) -> void:
	motion.anim_speed_min = loops * 0.8
	motion.anim_speed_max = loops * 1.2
	motion.anim_offset_min = 0.0
	motion.anim_offset_max = 1.0
	motion.angle_min = -8.0
	motion.angle_max = 8.0


## One random puff per particle, turned at random and rolling up to `spin`
## degrees a second.
static func vary_smoke(motion: ParticleProcessMaterial, spin: float = 20.0) -> void:
	motion.anim_speed_min = 0.0
	motion.anim_speed_max = 0.0
	motion.anim_offset_min = 0.0
	motion.anim_offset_max = 0.999
	motion.angle_min = -180.0
	motion.angle_max = 180.0
	motion.angular_velocity_min = -spin
	motion.angular_velocity_max = spin


## The same for CPUParticles3D.
static func vary_smoke_cpu(particles: CPUParticles3D, spin: float = 20.0) -> void:
	particles.anim_speed_min = 0.0
	particles.anim_speed_max = 0.0
	particles.anim_offset_min = 0.0
	particles.anim_offset_max = 0.999
	particles.angle_min = -180.0
	particles.angle_max = 180.0
	particles.angular_velocity_min = -spin
	particles.angular_velocity_max = spin


## Flame emitters in use now.
func flames_shown() -> int:
	return _flame_of.size()


## Smoke columns in use now.
func smoke_shown() -> int:
	var count: int = 0
	for smoke: GPUParticles3D in _smoke:
		if smoke.emitting:
			count += 1
	return count


## Glow lights on now.
func lights_shown() -> int:
	var count: int = 0
	for light: OmniLight3D in _lights:
		if light.visible:
			count += 1
	return count


## How many times the crackle caption has gone out.
func captions_said() -> int:
	return _captions


## A light's energy now (for checking the flicker).
func light_energy(index: int) -> float:
	return _lights[index].light_energy if index >= 0 and index < _lights.size() else 0.0


## Places flames, smoke and lights on the field's burning cells now.
func refresh() -> void:
	if _field == null or not _field.has_method(&"burning_cells"):
		return
	var burning: Array[Vector2i] = _field.call(&"burning_cells")
	var now_burning: bool = not burning.is_empty()
	if now_burning and not _was_burning:
		_say_caption()
	_was_burning = now_burning
	_place_flames(burning)
	_place_clusters(burning)


func _place_flames(burning: Array[Vector2i]) -> void:
	var wanted: Dictionary = {}
	if burning.size() <= MAX_FLAMES:
		for cell: Vector2i in burning:
			wanted[cell] = true
	else:
		var step: float = float(burning.size()) / float(MAX_FLAMES)
		for i: int in MAX_FLAMES:
			wanted[burning[floori(i * step)]] = true
	var free: Array[int] = []
	for cell: Vector2i in _flame_of.keys():
		if not wanted.has(cell):
			var index: int = _flame_of[cell]
			_flames[index].emitting = false
			_flame_of.erase(cell)
	var used: Dictionary = {}
	for index: int in _flame_of.values():
		used[index] = true
	for i: int in _flames.size():
		if not used.has(i):
			free.append(i)
	for cell: Vector2i in wanted.keys():
		if _flame_of.has(cell):
			continue
		if free.is_empty():
			break
		var index: int = free.pop_back()
		var flame: GPUParticles3D = _flames[index]
		flame.global_position = _field.call(&"cell_center", cell)
		flame.emitting = true
		_flame_of[cell] = index
	for cell: Vector2i in _flame_of.keys():
		var heat: float = float(_field.call(&"intensity", cell))
		_flames[_flame_of[cell]].amount_ratio = clampf(heat / 1.2, 0.4, 1.0)


## Groups burning cells into CLUSTER_SIZE buckets: smoke on the biggest
## MAX_SMOKE, lights on the biggest MAX_LIGHTS.
func _place_clusters(burning: Array[Vector2i]) -> void:
	var buckets: Dictionary = {}
	for cell: Vector2i in burning:
		var at: Vector3 = _field.call(&"cell_center", cell)
		var key := Vector2i(floori(at.x / CLUSTER_SIZE), floori(at.z / CLUSTER_SIZE))
		if not buckets.has(key):
			buckets[key] = {"sum": Vector3.ZERO, "count": 0}
		buckets[key]["sum"] += at
		buckets[key]["count"] += 1
	var clusters: Array = buckets.values()
	clusters.sort_custom(func(a: Dictionary, b: Dictionary) -> bool: return int(a["count"]) > int(b["count"]))
	for i: int in _smoke.size():
		var smoke: GPUParticles3D = _smoke[i]
		if i < clusters.size():
			smoke.global_position = clusters[i]["sum"] / float(clusters[i]["count"])
			smoke.amount_ratio = clampf(float(clusters[i]["count"]) / 12.0, 0.35, 1.0)
			smoke.emitting = true
		else:
			smoke.emitting = false
	for i: int in _lights.size():
		var light: OmniLight3D = _lights[i]
		if i < clusters.size():
			light.global_position = clusters[i]["sum"] / float(clusters[i]["count"]) + Vector3.UP * LIGHT_HEIGHT
			light.visible = true
		else:
			light.visible = false
	for i: int in _crackle.size():
		var player: AudioStreamPlayer3D = _crackle[i]
		if i < clusters.size():
			var count: float = float(clusters[i]["count"])
			player.global_position = clusters[i]["sum"] / count
			_crackle_target[i] = lerpf(CRACKLE_QUIET_DB, CRACKLE_LOUD_DB, clampf((count - 1.0) / (CRACKLE_FULL_CELLS - 1.0), 0.0, 1.0))
			if not player.playing:
				player.volume_db = SILENT_DB
				# Each voice starts at its own place in the loop, so they never phase.
				player.play(fmod(float(i) * 2.1, CRACKLE_SOUND.get_length()))
		else:
			_crackle_target[i] = SILENT_DB


## Crackle voices playing now.
func crackles_playing() -> int:
	var count: int = 0
	for player: AudioStreamPlayer3D in _crackle:
		if player.playing:
			count += 1
	return count


## The volume (dB) crackle voice `index` is heading for.
func crackle_target_db(index: int) -> float:
	return _crackle_target[index] if index >= 0 and index < _crackle_target.size() else SILENT_DB


func _fade_crackle(delta: float) -> void:
	for i: int in _crackle.size():
		var player: AudioStreamPlayer3D = _crackle[i]
		if not player.playing:
			continue
		player.volume_db = move_toward(player.volume_db, _crackle_target[i], CRACKLE_FADE_DB * delta)
		if _crackle_target[i] <= SILENT_DB and player.volume_db <= SILENT_DB + 0.5:
			player.stop()


## A copy of `stream` that loops end to end.
static func _looping(stream: AudioStream) -> AudioStream:
	var wav: AudioStreamWAV = stream as AudioStreamWAV
	if wav == null:
		return stream
	var copy: AudioStreamWAV = wav.duplicate() as AudioStreamWAV
	copy.loop_mode = AudioStreamWAV.LOOP_FORWARD
	copy.loop_begin = 0
	copy.loop_end = roundi(wav.get_length() * wav.mix_rate)
	return copy


## Smooth noise on each light's energy, under 3 swings a second; steady
## while flashes are reduced.
func _flicker() -> void:
	var steady: bool = _flashes_reduced()
	for i: int in _lights.size():
		var light: OmniLight3D = _lights[i]
		if not light.visible:
			continue
		if steady:
			light.light_energy = LIGHT_ENERGY
		else:
			var wobble: float = _noise.get_noise_2d(_time * FLICKER_HZ, float(i) * 17.0)
			light.light_energy = LIGHT_ENERGY * (1.0 + FLICKER_DEPTH * wobble)


func _flashes_reduced() -> bool:
	var access: Node = get_node_or_null(^"/root/Accessibility")
	return access != null and access.has_method(&"flashes_reduced") and bool(access.call(&"flashes_reduced"))


func _say_caption() -> void:
	_caption_wait = CAPTION_EVERY
	_captions += 1
	var subtitles: Node = get_node_or_null(^"/root/Subtitles")
	if subtitles != null and subtitles.has_method(&"caption"):
		subtitles.call(&"caption", CAPTION, 2.5)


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


static func _sheet_material(sheet_path: String, frames: int, loop: bool) -> StandardMaterial3D:
	var look := StandardMaterial3D.new()
	look.shading_mode = BaseMaterial3D.SHADING_MODE_UNSHADED
	look.transparency = BaseMaterial3D.TRANSPARENCY_ALPHA
	look.billboard_mode = BaseMaterial3D.BILLBOARD_PARTICLES
	look.vertex_color_use_as_albedo = true
	look.albedo_color = Color.WHITE
	look.albedo_texture = load(sheet_path) as Texture2D
	look.particles_anim_h_frames = frames
	look.particles_anim_v_frames = frames
	look.particles_anim_loop = loop
	return look


static func _sheet_quad(look: StandardMaterial3D, side: float) -> QuadMesh:
	var quad := QuadMesh.new()
	quad.size = Vector2(side, side)
	quad.material = look
	return quad


## Flame tongues lick up from the cell, flicker through the sheet, swell,
## then shrink and fade.
func _flame_motion() -> ParticleProcessMaterial:
	var motion := ParticleProcessMaterial.new()
	motion.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_BOX
	motion.emission_box_extents = Vector3(0.2, 0.02, 0.2)
	motion.direction = Vector3.UP
	motion.spread = 12.0
	motion.initial_velocity_min = 0.8
	motion.initial_velocity_max = 1.5
	motion.gravity = Vector3(0.0, 0.6, 0.0)
	motion.scale_min = 0.7
	motion.scale_max = 1.2
	var shrink := Curve.new()
	shrink.add_point(Vector2(0.0, 0.6))
	shrink.add_point(Vector2(0.3, 1.0))
	shrink.add_point(Vector2(1.0, 0.35))
	var shrink_tex := CurveTexture.new()
	shrink_tex.curve = shrink
	motion.scale_curve = shrink_tex
	var ramp := Gradient.new()
	ramp.set_color(0, FLAME_START)
	ramp.set_color(1, FLAME_END)
	ramp.add_point(0.45, FLAME_MID)
	var ramp_tex := GradientTexture1D.new()
	ramp_tex.gradient = ramp
	motion.color_ramp = ramp_tex
	animate_flame(motion, 1.0)
	return motion


## Rises slowly into a column, spreads, grows, rolls and fades.
func _smoke_motion() -> ParticleProcessMaterial:
	var motion := ParticleProcessMaterial.new()
	motion.emission_shape = ParticleProcessMaterial.EMISSION_SHAPE_SPHERE
	motion.emission_sphere_radius = 0.4
	motion.direction = Vector3.UP
	motion.spread = 10.0
	motion.initial_velocity_min = 1.0
	motion.initial_velocity_max = 1.6
	motion.gravity = Vector3(0.15, 0.4, 0.0)
	motion.damping_min = 0.1
	motion.damping_max = 0.3
	var grow := Curve.new()
	grow.add_point(Vector2(0.0, 0.5))
	grow.add_point(Vector2(1.0, 2.4))
	var grow_tex := CurveTexture.new()
	grow_tex.curve = grow
	motion.scale_curve = grow_tex
	var fade := Gradient.new()
	fade.set_color(0, Color(SMOKE_COLOUR, 0.0))
	fade.set_color(1, Color(SMOKE_COLOUR, 0.0))
	fade.add_point(0.15, SMOKE_COLOUR)
	var fade_tex := GradientTexture1D.new()
	fade_tex.gradient = fade
	motion.color_ramp = fade_tex
	vary_smoke(motion, 25.0)
	return motion
